import { describe, expect, it, vi } from 'vitest';
import { ComponentRegistry, CustomizationEngine, commandBatchSchema, pageDocumentSchema, validateCommandBatch, validateJsonInput, validatePageDocument, type CommandBatch, type ComponentManifest, type EngineOptions, type Operation, type PageDocument, type PageNode } from '../../packages/core/src';

const manifest: ComponentManifest = {
  type: 'chart', version: '1.0.0', label: 'Chart', description: 'A registered test chart', aliases: ['diagram'], minHeight: 120,
  propsSchema: { type: 'object', additionalProperties: false, required: ['mode'], properties: { mode: { type: 'string', enum: ['bar', 'line'] }, caption: { type: 'string', maxLength: 100 } } },
  defaultProps: { mode: 'bar' },
};

function registry(): ComponentRegistry { return new ComponentRegistry().register(manifest); }
function node(id = 'chart-one', regionId = 'left', order = 0): PageNode {
  return { id, type: 'chart', componentVersion: '1.0.0', title: 'Chart one', regionId, order, visible: true, props: { mode: 'bar' }, style: { minHeight: 160 }, binding: { sourceId: 'revenue' } };
}
function page(): PageDocument {
  return { schemaVersion: 1, id: 'dashboard', title: 'Dashboard', revision: 0, regions: [{ id: 'left', title: 'Left', weight: 1, gap: 16 }, { id: 'right', title: 'Right', weight: 1, gap: 16 }], nodes: [node(), node('chart-two', 'right')] };
}
function engine(options: EngineOptions = {}): CustomizationEngine {
  return new CustomizationEngine(page(), registry(), { dataSources: [{ id: 'revenue', label: 'Revenue', fields: [{ name: 'value', type: 'number' }], allowedTypes: ['chart'] }], ...options });
}
let nextCommand = 0;
function run(instance: CustomizationEngine, operations: Operation[], override: Partial<CommandBatch> = {}) {
  const batch: CommandBatch = { id: `command-${++nextCommand}`, pageId: instance.getSnapshot().id, baseRevision: instance.getSnapshot().revision, operations, ...override };
  return { batch, result: instance.execute(batch) };
}

describe('component registration and full props validation', () => {
  it('registers explicit versions and freezes independent metadata', () => {
    const original = structuredClone(manifest);
    const book = new ComponentRegistry().register(original);
    original.defaultProps.mode = 'line';
    expect(book.get('chart', '1.0.0')?.defaultProps.mode).toBe('bar');
    expect(Object.isFrozen(book.get('chart')?.propsSchema)).toBe(true);
    book.register({ ...manifest, version: '2.0.0' });
    expect(book.get('chart')?.version).toBe('2.0.0');
    expect(book.list()).toHaveLength(2);
    expect(() => book.register(manifest)).toThrow('already registered');
  });

  it('rejects unsafe metadata, open props contracts and invalid defaults', () => {
    expect(() => registry().register({ ...manifest, version: '3.0.0', defaultProps: { mode: 'pie' } })).toThrow('Invalid default');
    expect(() => new ComponentRegistry().register({ ...manifest, propsSchema: { type: 'object' } })).toThrow('additionalProperties');
    expect(() => new ComponentRegistry().register({ ...manifest, minHeight: 20 })).toThrow('minimum height');
    expect(() => new ComponentRegistry().register({ ...manifest, propsSchema: { ...manifest.propsSchema, $ref: 'https://untrusted.example/schema' } })).toThrow();
  });

  it('validates missing, unexpected and wrong-type props without coercion', () => {
    const book = registry();
    expect(book.validateProps('chart', '1.0.0', {}).valid).toBe(false);
    expect(book.validateProps('chart', '1.0.0', { mode: 'bar', secret: 3 }).valid).toBe(false);
    expect(book.validateProps('chart', '1.0.0', { mode: 1 }).valid).toBe(false);
    expect(book.validateProps('missing', '1.0.0', {}).valid).toBe(false);
  });

  it('rejects asynchronous props validators instead of treating a Promise as approval', () => {
    expect(() => new ComponentRegistry().register({ ...manifest, propsSchema: { ...manifest.propsSchema, $async: true } })).toThrow('Async props');
  });
});

describe('strict JSON and document boundaries', () => {
  it('exports portable serializable schemas', () => {
    expect(JSON.parse(JSON.stringify(commandBatchSchema))).toEqual(commandBatchSchema);
    expect(JSON.parse(JSON.stringify(pageDocumentSchema))).toEqual(pageDocumentSchema);
    expect(validatePageDocument(page(), registry(), [{ id: 'revenue', label: 'Revenue' }]).valid).toBe(true);
  });

  it.each(['__proto__', 'constructor', 'prototype'])('rejects prototype-related key %s at every nesting level', key => {
    const unsafe = JSON.parse(`{"nested":{"${key}":{"polluted":true}}}`);
    expect(validateJsonInput(unsafe).valid).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects cycles, custom prototypes, getters, symbols, holes and nonfinite values', () => {
    const cycle: Record<string, unknown> = {}; cycle.self = cycle;
    const getter = vi.fn(); const accessor = Object.defineProperty({}, 'value', { enumerable: true, get: getter });
    const symbolic = { [Symbol('hidden')]: 1 };
    for (const value of [cycle, new Date(), Object.create({ inherited: 1 }), accessor, symbolic, [,,], NaN, Infinity, undefined, () => 1]) expect(validateJsonInput(value).valid).toBe(false);
    expect(getter).not.toHaveBeenCalled();
    const shared = { value: 1 };
    expect(validateJsonInput({ first: shared, second: shared }).valid).toBe(true);
  });

  it('rejects oversized and deeply nested inputs', () => {
    expect(validateJsonInput('x'.repeat(32769)).valid).toBe(false);
    expect(validateJsonInput(Array.from({ length: 2001 }, () => 0)).valid).toBe(false);
    let nested: unknown = null; for (let i = 0; i < 45; i++) nested = { nested };
    expect(validateJsonInput(nested).valid).toBe(false);
  });

  it('bounds aggregate string payloads rather than only individual string length', () => {
    expect(validateJsonInput(Array.from({ length: 1900 }, () => 'x'.repeat(1200))).valid).toBe(false);
  });

  it('rejects ambiguous IDs, duplicate orders and unknown references', () => {
    const duplicate = page(); duplicate.nodes[1].id = duplicate.nodes[0].id;
    expect(validatePageDocument(duplicate).valid).toBe(false);
    const wrongRegion = page(); wrongRegion.nodes[0].regionId = 'missing';
    expect(validatePageDocument(wrongRegion).valid).toBe(false);
    const duplicateOrder = page(); duplicateOrder.nodes[1].regionId = 'left';
    expect(validatePageDocument(duplicateOrder).valid).toBe(false);
    const unknownComponent = page(); unknownComponent.nodes[0].componentVersion = '5.0.0';
    expect(() => new CustomizationEngine(unknownComponent, registry())).toThrow('Unknown component');
    const wrongSource = page(); wrongSource.nodes[0].binding = { sourceId: 'missing' };
    expect(() => new CustomizationEngine(wrongSource, registry())).toThrow('Unknown data source');
  });

  it('rejects extra command fields, empty patches, css injection and invalid ranges', () => {
    const base = { id: 'command', pageId: 'dashboard', baseRevision: 0 };
    for (const operation of [{ type: 'style', id: 'chart-one', patch: { position: 'absolute' } }, { type: 'style', id: 'chart-one', patch: { backgroundColor: 'url(javascript:alert(1))' } }, { type: 'style', id: 'chart-one', patch: { fontSize: 2000 } }, { type: 'props', id: 'chart-one', patch: {} }, { type: 'move', id: 'chart-one', regionId: 'right', order: -1 }]) expect(validateCommandBatch({ ...base, operations: [operation] }).valid).toBe(false);
    expect(validateCommandBatch({ ...base, operations: [], surprise: true }).valid).toBe(false);
  });

  it('rejects data descriptor records and incompatible sources', () => {
    expect(() => engine({ dataSources: [{ id: 'revenue', label: 'Revenue', records: [{ secret: 1 }] } as never] })).toThrow('Unknown data source');
    expect(() => engine({ dataSources: [{ id: 'revenue', label: 'Revenue', allowedTypes: ['table'] }] })).toThrow('does not support');
    expect(() => engine({ dataSources: [{ id: 'revenue', label: 'Revenue' }, { id: 'revenue', label: 'Duplicate' }] })).toThrow('duplicate');
  });
});

describe('atomic command execution and ordering', () => {
  it('applies a compound request once with stable IDs and one notification', () => {
    const instance = engine(); const listener = vi.fn(); instance.subscribe(listener);
    const response = run(instance, [{ type: 'move', id: 'chart-one', regionId: 'right', order: 0 }, { type: 'visibility', id: 'chart-two', visible: false }, { type: 'layout', regionId: 'right', patch: { weight: 2, gap: 8 } }, { type: 'style', id: 'chart-one', patch: { flex: 2, fontSize: 18 } }]).result;
    expect(response.ok).toBe(true);
    expect(response.revision).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(instance.getSnapshot().nodes.map(item => item.id)).toEqual(['chart-one', 'chart-two']);
    expect(instance.getSnapshot().nodes[1]).toMatchObject({ visible: false, order: 1 });
    expect(response.changedIds).toEqual(expect.arrayContaining(['chart-one', 'chart-two', 'right']));
  });

  it('rolls back every operation when a later operation fails', () => {
    const instance = engine(); const before = instance.getSnapshot(); const listener = vi.fn(); instance.subscribe(listener);
    const response = run(instance, [{ type: 'title', id: 'chart-one', title: 'Changed' }, { type: 'remove', id: 'missing' }]).result;
    expect(response.code).toBe('UNKNOWN_NODE');
    expect(instance.getSnapshot()).toBe(before);
    expect(instance.canUndo()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects complete props, component minima and source incompatibility atomically', () => {
    const instance = engine(); const before = instance.getSnapshot();
    for (const operation of [{ type: 'props', id: 'chart-one', patch: { mode: 'pie' } }, { type: 'props', id: 'chart-one', patch: { extra: true } }, { type: 'style', id: 'chart-one', patch: { minHeight: 100 } }, { type: 'bind', id: 'chart-one', sourceId: 'unknown' }] as Operation[]) {
      expect(run(instance, [operation]).result.ok).toBe(false);
      expect(instance.getSnapshot()).toBe(before);
    }
  });

  it('supports props, title, unbinding and adding with deterministic order', () => {
    const instance = engine();
    const addition = node('chart-three', 'left', 0);
    expect(run(instance, [{ type: 'add', node: addition }, { type: 'props', id: 'chart-three', patch: { mode: 'line' } }, { type: 'title', id: 'chart-three', title: 'New chart' }, { type: 'bind', id: 'chart-three', sourceId: null }]).result.ok).toBe(true);
    expect(instance.getSnapshot().nodes.find(item => item.id === 'chart-three')).toMatchObject({ order: 0, title: 'New chart', props: { mode: 'line' } });
    expect(instance.getSnapshot().nodes[0].order).toBe(1);
    expect(instance.getSnapshot().nodes.find(item => item.id === 'chart-three')?.binding).toBeUndefined();
    addition.title = 'Tampered';
    expect(instance.getSnapshot().nodes.find(item => item.id === 'chart-three')?.title).toBe('New chart');
  });

  it('disallows duplicate IDs and recycling an ID inside one batch', () => {
    const instance = engine();
    expect(run(instance, [{ type: 'add', node: node() }]).result.ok).toBe(false);
    expect(run(instance, [{ type: 'remove', id: 'chart-one' }, { type: 'add', node: node() }]).result.ok).toBe(false);
    expect(run(instance, [{ type: 'add', node: node('left') }]).result.ok).toBe(false);
    expect(instance.getSnapshot().nodes).toHaveLength(2);
  });

  it('renumbers both affected regions when moving and removing', () => {
    const instance = engine();
    run(instance, [{ type: 'add', node: node('chart-three', 'left', 1) }, { type: 'add', node: node('chart-four', 'right', 1) }]);
    run(instance, [{ type: 'move', id: 'chart-one', regionId: 'right', order: 1 }]);
    expect(instance.getSnapshot().nodes.filter(item => item.regionId === 'left').map(item => item.order)).toEqual([0]);
    expect(instance.getSnapshot().nodes.filter(item => item.regionId === 'right').sort((a, b) => a.order - b.order).map(item => item.id)).toEqual(['chart-two', 'chart-one', 'chart-four']);
    run(instance, [{ type: 'remove', id: 'chart-two' }]);
    expect(instance.getSnapshot().nodes.find(item => item.id === 'chart-one')?.order).toBe(0);
  });

  it('rejects wrong pages and stale revisions without altering history', () => {
    const instance = engine(); run(instance, [{ type: 'title', id: 'chart-one', title: 'New' }]);
    const before = instance.getSnapshot();
    expect(run(instance, [{ type: 'remove', id: 'chart-one' }], { baseRevision: 0 }).result.code).toBe('REVISION_CONFLICT');
    expect(run(instance, [{ type: 'remove', id: 'chart-one' }], { pageId: 'other' }).result.code).toBe('INVALID_COMMAND');
    expect(instance.getSnapshot()).toBe(before);
    expect(instance.undo().ok).toBe(true);
  });

  it('deduplicates retries before revision checks and forbids ID reuse', () => {
    const instance = engine(); const { batch, result } = run(instance, [{ type: 'title', id: 'chart-one', title: 'New' }]);
    const before = instance.getSnapshot();
    result.message = 'Tampered';
    const retry = instance.execute(batch);
    expect(retry).toMatchObject({ ok: true, duplicate: true, revision: 1 });
    expect(retry.message).not.toBe('Tampered');
    expect(instance.getSnapshot()).toBe(before);
    expect(instance.execute({ ...batch, baseRevision: 1 }).code).toBe('COMMAND_ID_CONFLICT');
  });

  it('recognizes no-op requests without creating history or notifications', () => {
    const instance = engine(); const listener = vi.fn(); instance.subscribe(listener);
    const { batch, result } = run(instance, [{ type: 'visibility', id: 'chart-one', visible: true }]);
    expect(result.code).toBe('NO_CHANGE');
    expect(instance.execute(batch).duplicate).toBe(true);
    expect(instance.getVersion()).toBe(0);
    expect(instance.canUndo()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('permissions and lifecycle', () => {
  it('rejects read-only commands and document replacement', () => {
    const instance = engine({ canEdit: false }); const replacement = page(); replacement.nodes[0].title = 'New';
    expect(run(instance, [{ type: 'remove', id: 'chart-one' }]).result.code).toBe('PERMISSION_DENIED');
    expect(instance.replacePage(replacement).code).toBe('PERMISSION_DENIED');
  });

  it('rejects mixed permitted and forbidden operations as a whole', () => {
    const instance = engine({ allowedOperations: ['style'] }); const before = instance.getSnapshot();
    expect(run(instance, [{ type: 'style', id: 'chart-one', patch: { padding: 8 } }, { type: 'remove', id: 'chart-two' }]).result.code).toBe('PERMISSION_DENIED');
    expect(instance.getSnapshot()).toBe(before);
    const replacement = page(); replacement.nodes[0].title = 'New';
    expect(instance.replacePage(replacement).code).toBe('PERMISSION_DENIED');
  });

  it('rechecks live edit permission before undo and redo', () => {
    let editable = true; const instance = engine({ canEdit: () => editable });
    run(instance, [{ type: 'title', id: 'chart-one', title: 'New' }]); editable = false;
    expect(instance.undo().code).toBe('PERMISSION_DENIED'); expect(instance.canUndo()).toBe(true);
    editable = true; expect(instance.undo().ok).toBe(true); editable = false;
    expect(instance.redo().code).toBe('PERMISSION_DENIED'); expect(instance.canRedo()).toBe(true);
  });

  it('protects authorization inputs and fails closed on policy errors', () => {
    const instance = engine({ authorize: operation => operation.type !== 'remove' });
    expect(run(instance, [{ type: 'remove', id: 'chart-one' }]).result.code).toBe('PERMISSION_DENIED');
    const broken = engine({ authorize: () => { throw new Error('policy failed'); } });
    expect(run(broken, [{ type: 'title', id: 'chart-one', title: 'New' }]).result.code).toBe('PERMISSION_DENIED');
  });

  it('checks inverse operation permissions so undo cannot bypass forbidden add/remove', () => {
    const removeOnly = engine({ allowedOperations: ['remove'] });
    expect(run(removeOnly, [{ type: 'remove', id: 'chart-one' }]).result.ok).toBe(true);
    expect(removeOnly.undo().code).toBe('PERMISSION_DENIED');
    expect(removeOnly.getSnapshot().nodes).toHaveLength(1);
    const addOnly = engine({ allowedOperations: ['add'] });
    expect(run(addOnly, [{ type: 'add', node: node('chart-three', 'left', 1) }]).result.ok).toBe(true);
    expect(addOnly.undo().code).toBe('PERMISSION_DENIED');
  });

  it('rejects command getters before touching state or calling authorization', () => {
    const authorizer = vi.fn(() => true); const instance = engine({ authorize: authorizer });
    const getter = vi.fn(() => 'chart-one');
    const operation = Object.defineProperty({ type: 'remove' }, 'id', { enumerable: true, get: getter });
    const batch = { id: 'malicious', pageId: 'dashboard', baseRevision: 0, operations: [operation] } as CommandBatch;
    expect(instance.execute(batch).code).toBe('INVALID_COMMAND');
    expect(getter).not.toHaveBeenCalled(); expect(authorizer).not.toHaveBeenCalled();
  });

  it('bounds histories and command caches and disposes retained state', () => {
    const instance = engine({ historyLimit: 1, commandCacheLimit: 1 });
    const first = run(instance, [{ type: 'title', id: 'chart-one', title: 'First' }]).batch;
    run(instance, [{ type: 'title', id: 'chart-one', title: 'Second' }]);
    expect(instance.execute(first).code).toBe('REVISION_CONFLICT');
    expect(instance.undo().ok).toBe(true); expect(instance.undo().code).toBe('EMPTY_HISTORY');
    const listener = vi.fn(); instance.subscribe(listener); instance.setWidgetState('chart-one', { value: 1 }); instance.dispose();
    expect(instance.canRedo()).toBe(false);
    expect(instance.getWidgetState('chart-one')).toBeUndefined();
    expect(run(instance, [{ type: 'remove', id: 'chart-one' }]).result.code).toBe('INVALID_OPERATION');
    expect(() => instance.subscribe(listener)).toThrow('disposed');
    expect(() => engine({ historyLimit: 0 })).toThrow('historyLimit');
  });
});

describe('business state and framework subscriptions', () => {
  it('keeps page snapshot identity stable while state increments subscription version', () => {
    const instance = engine(); const before = instance.getSnapshot(); const listener = vi.fn(); const unsubscribe = instance.subscribe(listener);
    const state = { input: 'unfinished', selected: ['row-1'] }; instance.setWidgetState('chart-one', state); state.input = 'tampered';
    expect(instance.getSnapshot()).toBe(before); expect(instance.getSnapshot().revision).toBe(0); expect(instance.getVersion()).toBe(1);
    const read = instance.getWidgetState('chart-one') as Record<string, unknown>; read.input = 'changed';
    expect(instance.getWidgetState('chart-one')).toEqual({ input: 'unfinished', selected: ['row-1'] });
    instance.setWidgetState('chart-one', { input: 'unfinished', selected: ['row-1'] }); expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe(); instance.setWidgetState('chart-one', { input: 'updated' }); expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reads cloned fallback state without storing it or triggering render-time subscriptions', () => {
    const instance = engine(); const listener = vi.fn(); instance.subscribe(listener);
    const fallback = { input: 'default' }; const read = instance.getWidgetState('chart-one', fallback); read.input = 'mutated';
    expect(fallback.input).toBe('default'); expect(instance.getWidgetState('chart-one')).toBeUndefined();
    expect(instance.getVersion()).toBe(0); expect(listener).not.toHaveBeenCalled();
    instance.setWidgetState('chart-one', { input: 'saved' });
    expect(instance.getWidgetState('chart-one', fallback).input).toBe('saved');
  });

  it('preserves state through movement, hiding, styling and undo without reverting recent input', () => {
    const instance = engine(); instance.setWidgetState('chart-one', { input: 'first' });
    run(instance, [{ type: 'move', id: 'chart-one', regionId: 'right' }, { type: 'visibility', id: 'chart-one', visible: false }, { type: 'style', id: 'chart-one', patch: { padding: 16 } }]);
    instance.setWidgetState('chart-one', { input: 'newer input' }); instance.undo();
    expect(instance.getWidgetState('chart-one')).toEqual({ input: 'newer input' });
    expect(instance.getSnapshot().nodes[0]).toMatchObject({ regionId: 'left', visible: true });
    expect(instance.redo().ok).toBe(true);
    expect(instance.getWidgetState('chart-one')).toEqual({ input: 'newer input' });
  });

  it('restores deleted node state and preserves it across repeated undo/redo', () => {
    const instance = engine(); instance.setWidgetState('chart-one', { input: 'unfinished' });
    run(instance, [{ type: 'remove', id: 'chart-one' }]); expect(() => instance.getWidgetState('chart-one')).toThrow('Unknown node');
    instance.undo(); expect(instance.getWidgetState('chart-one')).toEqual({ input: 'unfinished' });
    instance.setWidgetState('chart-one', { input: 'edited after undo' }); instance.redo(); instance.undo();
    expect(instance.getWidgetState('chart-one')).toEqual({ input: 'edited after undo' });
    expect(instance.getSnapshot().revision).toBe(4);
  });

  it('restores new-node state when redo reapplies its creation', () => {
    const instance = engine(); run(instance, [{ type: 'add', node: node('chart-three', 'left', 1) }]);
    instance.setWidgetState('chart-three', { selection: 'A' }); instance.undo(); instance.redo();
    expect(instance.getWidgetState('chart-three')).toEqual({ selection: 'A' });
  });

  it('invalidates redo after a fresh committed configuration change', () => {
    const instance = engine(); run(instance, [{ type: 'title', id: 'chart-one', title: 'A' }]); instance.undo();
    run(instance, [{ type: 'title', id: 'chart-one', title: 'B' }]); expect(instance.canRedo()).toBe(false);
  });

  it('excludes business values and props from model context', () => {
    const instance = engine(); run(instance, [{ type: 'props', id: 'chart-one', patch: { caption: 'private caption' } }]);
    instance.setWidgetState('chart-one', { password: 'private form value' });
    const context = instance.getContext('chart-one'); const serialized = JSON.stringify(context);
    expect(serialized).not.toContain('private caption'); expect(serialized).not.toContain('private form value');
    expect(context.selectedId).toBe('chart-one'); expect(context.components[0].propsSchema).toEqual(manifest.propsSchema);
    expect(context.nodes[0]).not.toHaveProperty('props'); expect(Object.isFrozen(context.nodes[0])).toBe(true);
  });

  it('keeps commits intact when a subscriber throws and blocks reentrant edits', () => {
    const instance = engine(); const second = vi.fn(); let nestedCode = '';
    instance.subscribe(() => { nestedCode = run(instance, [{ type: 'remove', id: 'chart-one' }]).result.code; throw new Error('consumer error'); }); instance.subscribe(second);
    expect(run(instance, [{ type: 'title', id: 'chart-one', title: 'Committed' }]).result.ok).toBe(true);
    expect(nestedCode).toBe('INVALID_OPERATION'); expect(second).toHaveBeenCalledOnce();
    expect(instance.getSnapshot().nodes[0].title).toBe('Committed');
  });

  it('validates and clones external replacements, preserves compatible state and resets history', () => {
    const instance = engine(); instance.setWidgetState('chart-one', { input: 'preserved' }); run(instance, [{ type: 'title', id: 'chart-one', title: 'Changed' }]);
    const replacement = page(); replacement.nodes[0].title = 'Imported';
    expect(instance.replacePage(replacement).ok).toBe(true); expect(instance.getSnapshot().revision).toBe(2);
    replacement.nodes[0].title = 'Mutated caller'; expect(instance.getSnapshot().nodes[0].title).toBe('Imported');
    expect(instance.getWidgetState('chart-one')).toEqual({ input: 'preserved' }); expect(instance.canUndo()).toBe(false);
    const bad = page(); bad.nodes[0].props = { mode: 'pie' }; const before = instance.getSnapshot();
    expect(instance.replacePage(bad).ok).toBe(false); expect(instance.getSnapshot()).toBe(before);
    expect(instance.replacePage({ ...page(), id: 'other' }).ok).toBe(false);
  });

  it('deduplicates equivalent payload objects despite key insertion order', () => {
    const instance = engine(); const { batch } = run(instance, [{ type: 'style', id: 'chart-one', patch: { padding: 8, flex: 2 } }]);
    const reordered: CommandBatch = { operations: [{ patch: { flex: 2, padding: 8 }, id: 'chart-one', type: 'style' }], baseRevision: batch.baseRevision, pageId: batch.pageId, id: batch.id };
    expect(instance.execute(reordered).duplicate).toBe(true);
  });

  it('drops incompatible runtime state when an external replacement changes component version', () => {
    const book = registry().register({ ...manifest, version: '2.0.0' });
    const instance = new CustomizationEngine(page(), book, { dataSources: [{ id: 'revenue', label: 'Revenue' }] });
    instance.setWidgetState('chart-one', { input: 'old component state' });
    const replacement = page(); replacement.nodes[0].componentVersion = '2.0.0';
    expect(instance.replacePage(replacement).ok).toBe(true);
    expect(instance.getWidgetState('chart-one')).toBeUndefined();
  });
});
