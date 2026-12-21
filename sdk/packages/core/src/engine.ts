import type { CommandBatch, DataSourceDescriptor, EngineOptions, ExecutionCode, ExecutionResult, JsonValue, Operation, OperationType, PageContext, PageDocument, PageNode } from './types';
import { ComponentRegistry } from './registry';
import { cloneJson, deepFreeze, validateCommandBatch, validateJsonInput, validatePageDocument } from './validation';

const operationTypes: OperationType[] = ['add', 'remove', 'move', 'visibility', 'props', 'style', 'title', 'layout', 'bind'];
interface HistoryEntry {
  before: PageDocument;
  after: PageDocument;
  operations: Operation[];
  beforeStates: Map<string, JsonValue>;
  afterStates: Map<string, JsonValue>;
}

class OperationError extends Error {
  constructor(readonly code: ExecutionCode, message: string) { super(message); }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'undefined';
}

function content(page: PageDocument): string {
  return canonical({ ...page, revision: 0 });
}

function matchingNode(page: PageDocument, id: string): PageNode {
  const node = page.nodes.find(item => item.id === id);
  if (!node) throw new OperationError('UNKNOWN_NODE', `Unknown node: ${id}`);
  return node;
}

function normalizeRegion(page: PageDocument, regionId: string): void {
  page.nodes.filter(node => node.regionId === regionId).sort((a, b) => a.order - b.order).forEach((node, index) => { node.order = index; });
}

function insertNode(page: PageDocument, node: PageNode, targetOrder?: number): void {
  const siblings = page.nodes.filter(item => item.regionId === node.regionId && item.id !== node.id).sort((a, b) => a.order - b.order);
  siblings.splice(targetOrder === undefined ? siblings.length : Math.min(targetOrder, siblings.length), 0, node);
  siblings.forEach((item, index) => { item.order = index; });
}

function stateTransitions(before: PageDocument, after: PageDocument): string[] {
  const ids = new Set([...before.nodes.map(node => node.id), ...after.nodes.map(node => node.id)]);
  return [...ids].filter(id => {
    const old = before.nodes.find(node => node.id === id);
    const next = after.nodes.find(node => node.id === id);
    return !old || !next || old.type !== next.type || old.componentVersion !== next.componentVersion;
  });
}

function changedIds(before: PageDocument, after: PageDocument): string[] {
  const old = new Map([...before.nodes, ...before.regions].map(item => [item.id, canonical(item)]));
  const next = new Map([...after.nodes, ...after.regions].map(item => [item.id, canonical(item)]));
  return [...new Set([...old.keys(), ...next.keys()])].filter(id => old.get(id) !== next.get(id));
}

function changedPatch(before: object, after: object): Record<string, unknown> {
  const old = before as Record<string, unknown>;
  const next = after as Record<string, unknown>;
  return Object.fromEntries([...new Set([...Object.keys(old), ...Object.keys(next)])]
    .filter(key => canonical(old[key]) !== canonical(next[key]))
    .map(key => [key, Object.hasOwn(next, key) ? next[key] : null]));
}

// Used for permission checks, not replay. A null style value represents a removed override.
function transitionOperations(before: PageDocument, after: PageDocument): Operation[] | undefined {
  if (before.title !== after.title || canonical(before.regions.map(region => region.id)) !== canonical(after.regions.map(region => region.id))) return undefined;
  const operations: Operation[] = [];
  for (const region of after.regions) {
    const old = before.regions.find(item => item.id === region.id)!;
    if (old.title !== region.title) return undefined;
    const patch = changedPatch({ weight: old.weight, gap: old.gap }, { weight: region.weight, gap: region.gap });
    if (Object.keys(patch).length) operations.push({ type: 'layout', regionId: region.id, patch });
  }
  for (const old of before.nodes) {
    const node = after.nodes.find(item => item.id === old.id);
    if (!node || old.type !== node.type || old.componentVersion !== node.componentVersion) operations.push({ type: 'remove', id: old.id });
  }
  for (const node of after.nodes) {
    const old = before.nodes.find(item => item.id === node.id);
    if (!old || old.type !== node.type || old.componentVersion !== node.componentVersion) { operations.push({ type: 'add', node }); continue; }
    if (old.regionId !== node.regionId || old.order !== node.order) operations.push({ type: 'move', id: node.id, regionId: node.regionId, order: node.order });
    if (old.visible !== node.visible) operations.push({ type: 'visibility', id: node.id, visible: node.visible });
    if (old.title !== node.title) operations.push({ type: 'title', id: node.id, title: node.title });
    const props = changedPatch(old.props, node.props);
    if (Object.keys(props).length) operations.push({ type: 'props', id: node.id, patch: props as PageNode['props'] });
    const style = changedPatch(old.style, node.style);
    if (Object.keys(style).length) operations.push({ type: 'style', id: node.id, patch: style as PageNode['style'] });
    if (old.binding?.sourceId !== node.binding?.sourceId) operations.push({ type: 'bind', id: node.id, sourceId: node.binding?.sourceId ?? null });
  }
  return operations;
}

export class CustomizationEngine {
  private page: PageDocument;
  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly states = new Map<string, JsonValue>();
  private readonly undoStack: HistoryEntry[] = [];
  private readonly redoStack: HistoryEntry[] = [];
  private readonly commands = new Map<string, { fingerprint: string; result: ExecutionResult; size: number }>();
  private commandCharacters = 0;
  private readonly sources: DataSourceDescriptor[];
  private readonly allowed: Set<OperationType>;
  private readonly historyLimit: number;
  private readonly commandCacheLimit: number;
  private readonly canEditPolicy: EngineOptions['canEdit'];
  private readonly authorizePolicy: EngineOptions['authorize'];
  private dispatching = false;
  private disposed = false;

  constructor(initialPage: PageDocument, private readonly registry: ComponentRegistry, options: EngineOptions = {}) {
    const sources = options.dataSources ?? [];
    const safe = validateJsonInput(sources);
    if (!safe.valid) throw new Error(safe.errors.join('; '));
    const sourceIds = new Set<string>();
    for (const source of sources) {
      if (Object.keys(source).some(key => !['id', 'label', 'fields', 'allowedTypes'].includes(key))) throw new Error('Unknown data source metadata field');
      if (typeof source.id !== 'string' || typeof source.label !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(source.id) || !source.label.trim() || source.label.length > 160 || sourceIds.has(source.id)) throw new Error('Invalid or duplicate data source');
      if (source.allowedTypes && (!Array.isArray(source.allowedTypes) || source.allowedTypes.some(type => typeof type !== 'string' || !/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(type)))) throw new Error('Invalid allowed data source types');
      if (source.fields && (!Array.isArray(source.fields) || source.fields.some(field => Object.keys(field).some(key => !['name', 'label', 'type'].includes(key)) || typeof field.name !== 'string' || !field.name.trim() || field.name.length > 128 || (field.label !== undefined && typeof field.label !== 'string') || (field.type !== undefined && typeof field.type !== 'string')))) throw new Error('Invalid data source fields');
      sourceIds.add(source.id);
    }
    this.sources = deepFreeze(cloneJson(sources));
    const validation = validatePageDocument(initialPage, registry, this.sources);
    if (!validation.valid) throw new Error(`Invalid initial page: ${validation.errors.join('; ')}`);
    if (options.allowedOperations?.some(type => !operationTypes.includes(type))) throw new Error('Unknown allowed operation');
    this.allowed = new Set(options.allowedOperations ?? operationTypes);
    this.historyLimit = options.historyLimit ?? 100;
    if (!Number.isInteger(this.historyLimit) || this.historyLimit < 1 || this.historyLimit > 500) throw new Error('historyLimit must be between 1 and 500');
    this.commandCacheLimit = options.commandCacheLimit ?? 2000;
    if (!Number.isInteger(this.commandCacheLimit) || this.commandCacheLimit < 1 || this.commandCacheLimit > 10000) throw new Error('commandCacheLimit must be between 1 and 10000');
    this.canEditPolicy = options.canEdit ?? true;
    this.authorizePolicy = options.authorize;
    this.page = deepFreeze(cloneJson(initialPage));
  }

  getSnapshot = (): PageDocument => this.page;
  getVersion = (): number => this.version;
  subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) throw new Error('Engine has been disposed');
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }

  private result(ok: boolean, code: ExecutionCode, message: string, ids?: string[]): ExecutionResult {
    return { ok, code, message, revision: this.page.revision, ...(ids ? { changedIds: ids } : {}) };
  }

  private permitted(operations: Operation[]): boolean {
    try {
      const canEdit = typeof this.canEditPolicy === 'function' ? this.canEditPolicy() : this.canEditPolicy;
      return Boolean(canEdit) && operations.every(operation => this.allowed.has(operation.type) && (!this.authorizePolicy || this.authorizePolicy(deepFreeze(cloneJson(operation)), this.page)));
    } catch { return false; }
  }

  private componentPermitted(operation: Operation, page: PageDocument, trustedHistory = false): boolean {
    const nodes = operation.type === 'add' ? [operation.node]
      : operation.type === 'layout' ? page.nodes.filter(node => node.regionId === operation.regionId)
      : page.nodes.filter(node => node.id === operation.id);
    return nodes.every(node => {
      const manifest = this.registry.get(node.type, node.componentVersion);
      if (!manifest) return true; // The normal page validator reports unknown components.
      if (manifest.allowedOperations && !manifest.allowedOperations.includes(operation.type)) return false;
      if ((operation.type === 'move' || operation.type === 'add') && manifest.movableTo && !manifest.movableTo.includes(operation.type === 'move' ? operation.regionId : operation.node.regionId)) return false;
      if (operation.type === 'props' && manifest.mutableProps && Object.keys(operation.patch).some(key => !manifest.mutableProps!.includes(key))) return false;
      if (operation.type === 'style' && manifest.mutableStyle && Object.keys(operation.patch).some(key => !manifest.mutableStyle!.includes(key as keyof PageNode['style']))) return false;
      if (operation.type === 'add') {
        if (manifest.mutableProps && Object.keys(changedPatch(manifest.defaultProps, node.props)).some(key => !manifest.mutableProps!.includes(key))) return false;
        if (manifest.mutableStyle && Object.keys(node.style).some(key => !manifest.mutableStyle!.includes(key as keyof PageNode['style']))) return false;
        if (!trustedHistory && node.binding && manifest.allowedOperations && !manifest.allowedOperations.includes('bind')) return false;
      }
      return true;
    });
  }

  private transitionPermitted(before: PageDocument, after: PageDocument, trustedHistory = false): boolean {
    const operations = transitionOperations(before, after);
    if (!operations) {
      return this.permitted([]) && operationTypes.every(type => this.allowed.has(type)) && !this.authorizePolicy
        && [...before.nodes, ...after.nodes].every(node => {
          const manifest = this.registry.get(node.type, node.componentVersion);
          return manifest && manifest.allowedOperations === undefined && manifest.mutableProps === undefined && manifest.mutableStyle === undefined && manifest.movableTo === undefined;
        });
    }
    if (!this.permitted(operations)) return false;
    return operations.every(operation => this.componentPermitted(operation, before, trustedHistory));
  }

  private notify(): void {
    this.version += 1;
    this.dispatching = true;
    try {
      for (const listener of [...this.listeners]) {
        try { listener(); } catch { /* A consumer error cannot undo a committed transaction. */ }
      }
    } finally { this.dispatching = false; }
  }

  private remember(id: string, fingerprint: string, result: ExecutionResult): void {
    const size = fingerprint.length + canonical(result).length;
    this.commands.set(id, { fingerprint, result: cloneJson(result), size });
    this.commandCharacters += size;
    while (this.commands.size > this.commandCacheLimit || this.commandCharacters > 8 * 1024 * 1024) {
      const oldest = this.commands.keys().next().value as string;
      this.commandCharacters -= this.commands.get(oldest)?.size ?? 0;
      this.commands.delete(oldest);
    }
  }

  private apply(page: PageDocument, operation: Operation, seenIds: Set<string>): void {
    if (operation.type === 'layout') {
      const region = page.regions.find(item => item.id === operation.regionId);
      if (!region) throw new OperationError('UNKNOWN_REGION', `Unknown region: ${operation.regionId}`);
      Object.assign(region, operation.patch);
      return;
    }
    if (operation.type === 'add') {
      if (seenIds.has(operation.node.id)) throw new OperationError('INVALID_OPERATION', `ID already used in this transaction: ${operation.node.id}`);
      if (!page.regions.some(region => region.id === operation.node.regionId)) throw new OperationError('UNKNOWN_REGION', `Unknown region: ${operation.node.regionId}`);
      seenIds.add(operation.node.id);
      const node = cloneJson(operation.node);
      page.nodes.push(node);
      insertNode(page, node, node.order);
      return;
    }
    const node = matchingNode(page, operation.id);
    switch (operation.type) {
      case 'remove':
        page.nodes = page.nodes.filter(item => item.id !== node.id);
        normalizeRegion(page, node.regionId);
        break;
      case 'move': {
        if (!page.regions.some(region => region.id === operation.regionId)) throw new OperationError('UNKNOWN_REGION', `Unknown region: ${operation.regionId}`);
        const previousRegion = node.regionId;
        node.regionId = operation.regionId;
        if (previousRegion !== node.regionId) normalizeRegion(page, previousRegion);
        insertNode(page, node, operation.order);
        break;
      }
      case 'visibility': node.visible = operation.visible; break;
      case 'props': node.props = { ...node.props, ...cloneJson(operation.patch) }; break;
      case 'style': node.style = { ...node.style, ...operation.patch }; break;
      case 'title': node.title = operation.title; break;
      case 'bind':
        if (operation.sourceId === null) delete node.binding;
        else node.binding = { sourceId: operation.sourceId };
        break;
    }
  }

  execute(batch: CommandBatch): ExecutionResult {
    if (this.disposed) return this.result(false, 'INVALID_OPERATION', 'Engine has been disposed');
    if (this.dispatching) return this.result(false, 'INVALID_OPERATION', 'Reentrant changes are not allowed during subscription dispatch');
    const validation = validateCommandBatch(batch);
    if (!validation.valid) return this.result(false, 'INVALID_COMMAND', validation.errors.join('; '));
    const fingerprint = canonical(batch);
    const previous = this.commands.get(batch.id);
    if (previous) {
      if (previous.fingerprint !== fingerprint) return this.result(false, 'COMMAND_ID_CONFLICT', 'Command ID was already used for a different payload');
      return { ...cloneJson(previous.result), duplicate: true };
    }
    if (batch.pageId !== this.page.id) return this.result(false, 'INVALID_COMMAND', 'Command targets a different page');
    if (batch.baseRevision !== this.page.revision) return this.result(false, 'REVISION_CONFLICT', 'Page revision has changed; refresh the current context');
    if (!this.permitted(batch.operations)) return this.result(false, 'PERMISSION_DENIED', 'Editing permission or operation permission denied');
    if (this.page.revision === Number.MAX_SAFE_INTEGER) return this.result(false, 'INVALID_OPERATION', 'Revision limit reached');
    const draft = cloneJson(this.page);
    const seenIds = new Set([...draft.regions.map(region => region.id), ...draft.nodes.map(node => node.id)]);
    try {
      for (const operation of batch.operations) {
        if (!this.componentPermitted(operation, draft)) throw new OperationError('PERMISSION_DENIED', 'Component capability does not allow this modification');
        this.apply(draft, operation, seenIds);
      }
    } catch (error) {
      return this.result(false, error instanceof OperationError ? error.code : 'INVALID_OPERATION', error instanceof Error ? error.message : 'Invalid operation');
    }
    const checked = validatePageDocument(draft, this.registry, this.sources);
    if (!checked.valid) return this.result(false, 'INVALID_PAGE', checked.errors.join('; '));
    if (!this.transitionPermitted(this.page, draft)) return this.result(false, 'PERMISSION_DENIED', 'Resulting component changes exceed registered capabilities');
    if (content(draft) === content(this.page)) {
      const result = this.result(true, 'NO_CHANGE', 'Page configuration is unchanged', []);
      this.remember(batch.id, fingerprint, result);
      return result;
    }
    const entry: HistoryEntry = { before: this.page, after: draft, operations: cloneJson(batch.operations), beforeStates: new Map(), afterStates: new Map() };
    for (const id of stateTransitions(this.page, draft)) {
      const state = this.states.get(id);
      if (state !== undefined) entry.beforeStates.set(id, cloneJson(state));
      this.states.delete(id);
    }
    draft.revision = this.page.revision + 1;
    const ids = changedIds(this.page, draft);
    this.page = deepFreeze(draft);
    entry.after = this.page;
    this.undoStack.push(entry);
    if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    this.redoStack.length = 0;
    const result = this.result(true, 'OK', 'Page configuration updated', ids);
    this.remember(batch.id, fingerprint, result);
    this.notify();
    return result;
  }

  private travel(direction: 'undo' | 'redo'): ExecutionResult {
    if (this.disposed) return this.result(false, 'INVALID_OPERATION', 'Engine has been disposed');
    if (this.dispatching) return this.result(false, 'INVALID_OPERATION', 'Reentrant changes are not allowed during subscription dispatch');
    const source = direction === 'undo' ? this.undoStack : this.redoStack;
    const target = direction === 'undo' ? this.redoStack : this.undoStack;
    const entry = source.at(-1);
    if (!entry) return this.result(false, 'EMPTY_HISTORY', `Nothing to ${direction}`);
    if (this.page.revision === Number.MAX_SAFE_INTEGER) return this.result(false, 'INVALID_OPERATION', 'Revision limit reached');
    const next = cloneJson(direction === 'undo' ? entry.before : entry.after);
    if (!this.transitionPermitted(this.page, next, true)) return this.result(false, 'PERMISSION_DENIED', 'Editing permission or component capability denied');
    const saveStates = direction === 'undo' ? entry.afterStates : entry.beforeStates;
    const restoreStates = direction === 'undo' ? entry.beforeStates : entry.afterStates;
    const checked = validatePageDocument(next, this.registry, this.sources);
    if (!checked.valid) return this.result(false, 'INVALID_PAGE', checked.errors.join('; '));
    for (const id of stateTransitions(this.page, next)) {
      const state = this.states.get(id);
      if (state !== undefined) saveStates.set(id, cloneJson(state));
      else saveStates.delete(id);
      const restore = restoreStates.get(id);
      if (restore !== undefined) this.states.set(id, cloneJson(restore));
      else this.states.delete(id);
    }
    next.revision = this.page.revision + 1;
    const ids = changedIds(this.page, next);
    this.page = deepFreeze(next);
    source.pop();
    target.push(entry);
    const result = this.result(true, 'OK', direction === 'undo' ? 'Previous configuration restored' : 'Configuration reapplied', ids);
    this.notify();
    return result;
  }

  undo(): ExecutionResult { return this.travel('undo'); }
  redo(): ExecutionResult { return this.travel('redo'); }

  replacePage(page: PageDocument): ExecutionResult {
    if (this.disposed) return this.result(false, 'INVALID_OPERATION', 'Engine has been disposed');
    if (this.dispatching) return this.result(false, 'INVALID_OPERATION', 'Reentrant changes are not allowed during subscription dispatch');
    const checked = validatePageDocument(page, this.registry, this.sources);
    if (!checked.valid || page.id !== this.page.id) return this.result(false, 'INVALID_PAGE', checked.valid ? 'Replacement must target the same page' : checked.errors.join('; '));
    if (!this.transitionPermitted(this.page, page)) return this.result(false, 'PERMISSION_DENIED', 'Replacement exceeds registered component capabilities');
    if (this.page.revision === Number.MAX_SAFE_INTEGER) return this.result(false, 'INVALID_OPERATION', 'Revision limit reached');
    if (content(page) === content(this.page)) return this.result(true, 'NO_CHANGE', 'Page configuration is unchanged', []);
    const draft = cloneJson(page);
    for (const id of stateTransitions(this.page, draft)) this.states.delete(id);
    draft.revision = this.page.revision + 1;
    const ids = changedIds(this.page, draft);
    this.page = deepFreeze(draft);
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    const result = this.result(true, 'OK', 'Page configuration replaced', ids);
    this.notify();
    return result;
  }

  getWidgetState<T extends JsonValue>(id: string, fallback: T): T;
  getWidgetState(id: string): JsonValue | undefined;
  getWidgetState(id: string, fallback?: JsonValue): JsonValue | undefined {
    matchingNode(this.page, id);
    const value = this.states.get(id);
    if (value !== undefined) return cloneJson(value);
    if (fallback === undefined) return undefined;
    const checked = validateJsonInput(fallback);
    if (!checked.valid) throw new Error(checked.errors.join('; '));
    return cloneJson(fallback);
  }

  setWidgetState(id: string, value: JsonValue): void {
    if (this.disposed) throw new Error('Engine has been disposed');
    if (this.dispatching) throw new Error('Reentrant state changes are not allowed during subscription dispatch');
    matchingNode(this.page, id);
    const checked = validateJsonInput(value);
    if (!checked.valid) throw new Error(checked.errors.join('; '));
    if (this.states.has(id) && canonical(this.states.get(id)) === canonical(value)) return;
    this.states.set(id, cloneJson(value));
    this.notify();
  }

  getContext(selectedId?: string): PageContext {
    if (selectedId) matchingNode(this.page, selectedId);
    return deepFreeze(cloneJson({
      pageId: this.page.id, title: this.page.title, revision: this.page.revision,
      ...(selectedId ? { selectedId } : {}), regions: this.page.regions,
      nodes: this.page.nodes.map(({ props, ...node }) => {
        const allowed = this.registry.get(node.type, node.componentVersion)?.contextProps ?? [];
        const contextProps = Object.fromEntries(allowed.filter(key => Object.hasOwn(props, key)).map(key => [key, props[key]]));
        return { ...node, ...(allowed.length ? { contextProps } : {}) };
      }),
      components: this.registry.list(), dataSources: this.sources,
    }));
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.states.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.commands.clear();
    this.commandCharacters = 0;
  }
}
