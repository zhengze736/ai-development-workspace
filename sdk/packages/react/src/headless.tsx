import React, { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { CommandBatch, CustomizationEngine, ExecutionResult, JsonObject, Operation, PageDocument, PageNode, WidgetStyle } from '@visual-customizer/core';

const EngineContext = createContext<CustomizationEngine | undefined>(undefined);
const emptyProps: JsonObject = Object.freeze({});
const emptyStyle: WidgetStyle = Object.freeze({});
let fallbackSequence = 0;
function commandId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `local-${Date.now().toString(36)}-${++fallbackSequence}-${Math.random().toString(36).slice(2)}`;
}

export interface CustomizationContext {
  engine: CustomizationEngine;
  page: PageDocument;
  version: number;
  execute: (batch: CommandBatch) => ExecutionResult;
  apply: (operations: Operation[]) => ExecutionResult;
  undo: () => ExecutionResult;
  redo: () => ExecutionResult;
  canUndo: boolean;
  canRedo: boolean;
}

export interface CustomizableBinding extends CustomizationContext {
  node?: PageNode;
  props: JsonObject;
  style: WidgetStyle;
  visible: boolean;
  exists: boolean;
  updateProps: (patch: JsonObject) => ExecutionResult;
  updateStyle: (patch: WidgetStyle) => ExecutionResult;
  setVisible: (visible: boolean) => ExecutionResult;
  moveTo: (regionId: string, order?: number) => ExecutionResult;
  remove: () => ExecutionResult;
}

export function CustomizationProvider({ engine, children }: { engine: CustomizationEngine; children?: ReactNode }) {
  return <EngineContext.Provider value={engine}>{children}</EngineContext.Provider>;
}

export function useCustomization(): CustomizationContext {
  const engine = useContext(EngineContext);
  if (!engine) throw new Error('useCustomization requires CustomizationProvider');
  const version = useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  const actions = useMemo(() => ({
    execute: (batch: CommandBatch) => engine.execute(batch),
    apply: (operations: Operation[]) => {
      const page = engine.getSnapshot();
      return engine.execute({ id: commandId(), pageId: page.id, baseRevision: page.revision, operations });
    },
    undo: () => engine.undo(), redo: () => engine.redo(),
  }), [engine]);
  return { engine, page: engine.getSnapshot(), version, ...actions, canUndo: engine.canUndo(), canRedo: engine.canRedo() };
}

export function useCustomizable(id: string): CustomizableBinding {
  const context = useCustomization();
  const node = context.page.nodes.find(item => item.id === id);
  return {
    ...context, node, props: node?.props ?? emptyProps, style: node?.style ?? emptyStyle,
    visible: Boolean(node?.visible), exists: Boolean(node),
    updateProps: patch => context.apply([{ type: 'props', id, patch }]),
    updateStyle: patch => context.apply([{ type: 'style', id, patch }]),
    setVisible: visible => context.apply([{ type: 'visibility', id, visible }]),
    moveTo: (regionId, order) => context.apply([{ type: 'move', id, regionId, ...(order === undefined ? {} : { order }) }]),
    remove: () => context.apply([{ type: 'remove', id }]),
  };
}
