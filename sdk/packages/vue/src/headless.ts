import { computed, inject, onScopeDispose, provide, shallowRef, type ComputedRef, type InjectionKey, type ShallowRef } from 'vue';
import type { CommandBatch, CustomizationEngine, ExecutionResult, JsonObject, Operation, PageDocument, PageNode, WidgetStyle } from '@visual-customizer/core';

export interface CustomizationContext {
  engine: CustomizationEngine;
  page: ComputedRef<PageDocument>;
  version: ShallowRef<number>;
  execute: (batch: CommandBatch) => ExecutionResult;
  apply: (operations: Operation[]) => ExecutionResult;
  undo: () => ExecutionResult;
  redo: () => ExecutionResult;
  canUndo: ComputedRef<boolean>;
  canRedo: ComputedRef<boolean>;
}

export interface CustomizableBinding extends CustomizationContext {
  node: ComputedRef<PageNode | undefined>;
  props: ComputedRef<JsonObject>;
  style: ComputedRef<WidgetStyle>;
  visible: ComputedRef<boolean>;
  exists: ComputedRef<boolean>;
  updateProps: (patch: JsonObject) => ExecutionResult;
  updateStyle: (patch: WidgetStyle) => ExecutionResult;
  setVisible: (visible: boolean) => ExecutionResult;
  moveTo: (regionId: string, order?: number) => ExecutionResult;
  remove: () => ExecutionResult;
}

const CustomizationKey: InjectionKey<CustomizationContext> = Symbol('CustomizationContext');
const emptyProps: JsonObject = Object.freeze({});
const emptyStyle: WidgetStyle = Object.freeze({});
let fallbackSequence = 0;
function commandId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `local-${Date.now().toString(36)}-${++fallbackSequence}-${Math.random().toString(36).slice(2)}`;
}

export function provideCustomization(engine: CustomizationEngine): CustomizationContext {
  const version = shallowRef(engine.getVersion());
  const unsubscribe = engine.subscribe(() => { version.value = engine.getVersion(); });
  onScopeDispose(unsubscribe);
  const context: CustomizationContext = {
    engine, version,
    page: computed(() => { void version.value; return engine.getSnapshot(); }),
    execute: batch => engine.execute(batch),
    apply: operations => {
      const page = engine.getSnapshot();
      return engine.execute({ id: commandId(), pageId: page.id, baseRevision: page.revision, operations });
    },
    undo: () => engine.undo(), redo: () => engine.redo(),
    canUndo: computed(() => { void version.value; return engine.canUndo(); }),
    canRedo: computed(() => { void version.value; return engine.canRedo(); }),
  };
  provide(CustomizationKey, context);
  return context;
}

export function useCustomization(): CustomizationContext {
  const context = inject(CustomizationKey);
  if (!context) throw new Error('useCustomization requires provideCustomization in a parent component');
  return context;
}

export function useCustomizable(id: string, context: CustomizationContext = useCustomization()): CustomizableBinding {
  const node = computed(() => context.page.value.nodes.find(item => item.id === id));
  return {
    ...context, node,
    props: computed(() => node.value?.props ?? emptyProps),
    style: computed(() => node.value?.style ?? emptyStyle),
    visible: computed(() => Boolean(node.value?.visible)), exists: computed(() => Boolean(node.value)),
    updateProps: patch => context.apply([{ type: 'props', id, patch }]),
    updateStyle: patch => context.apply([{ type: 'style', id, patch }]),
    setVisible: visible => context.apply([{ type: 'visibility', id, visible }]),
    moveTo: (regionId, order) => context.apply([{ type: 'move', id, regionId, ...(order === undefined ? {} : { order }) }]),
    remove: () => context.apply([{ type: 'remove', id }]),
  };
}
