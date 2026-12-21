import React, {
  Component,
  useSyncExternalStore,
  type ReactNode,
  type ComponentType,
} from "react";
import type {
  CustomizationEngine,
  JsonValue,
  PageNode,
} from "@visual-customizer/core";
export {CustomizationProvider,useCustomization,useCustomizable} from './headless';
export {PageAssistant} from './PageAssistant';
export type {PageAssistantProps} from './PageAssistant';

export function useEngine(engine: CustomizationEngine) {
  useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  return engine.getSnapshot();
}
export interface WidgetRendererProps {
  node: PageNode;
  engine: CustomizationEngine;
  data?: JsonValue;
}
export type ReactRenderers = Record<string, ComponentType<WidgetRendererProps>>;
export interface CanvasProps {
  engine: CustomizationEngine;
  renderers: ReactRenderers;
  selectedId?: string;
  onSelect?: (id: string) => void;
  getData?: (id: string) => JsonValue | undefined;
  className?: string;
  renderActions?: (node: PageNode) => ReactNode;
}

class WidgetBoundary extends Component<
  { children: ReactNode; nodeId: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div role="alert" className="vc-widget-error">
        此组件显示异常，其他组件仍可使用。
        <button onClick={() => this.setState({ failed: false })}>
          重试显示
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}
export function CustomizerCanvas({
  engine,
  renderers,
  selectedId,
  onSelect,
  getData,
  className = "",
  renderActions,
}: CanvasProps) {
  const page = useEngine(engine);
  return (
    <div
      className={`vc-canvas ${className}`}
      style={{
        gridTemplateColumns: page.regions
          .map((region) => `minmax(0, ${region.weight}fr)`)
          .join(" "),
      }}
    >
      {page.regions.map((region) => (
        <section
          className="vc-region"
          key={region.id}
          data-region={region.id}
          aria-label={region.title}
          style={{ gap: region.gap }}
        >
          <div className="vc-region-label">{region.title}</div>
          {page.nodes
            .filter((node) => node.visible && node.regionId === region.id)
            .sort((a, b) => a.order - b.order)
            .map((node) => {
              const Renderer =
                renderers[`${node.type}@${node.componentVersion}`] ||
                renderers[node.type];
              return (
                <article
                  className={`vc-widget ${selectedId === node.id ? "is-selected" : ""}`}
                  data-node-id={node.id}
                  data-component-type={node.type}
                  key={node.id}
                  style={{
                    ...node.style,
                    flex: node.style.flex ?? 1,
                    minHeight: node.style.minHeight ?? 150,
                  }}
                  onClick={() => onSelect?.(node.id)}
                >
                  <header
                    className="vc-widget-header"
                    style={{ fontSize: node.style.fontSize }}
                  >
                    <button
                      className="vc-widget-select"
                      type="button"
                      onClick={() => onSelect?.(node.id)}
                      aria-pressed={selectedId === node.id}
                      aria-label={`选择${node.title}`}
                    >
                      {node.title}
                    </button>
                    {renderActions?.(node)}
                  </header>
                  <div className="vc-widget-content">
                    <WidgetBoundary
                      key={`${node.id}@${node.componentVersion}`}
                      nodeId={node.id}
                    >
                      {Renderer ? (
                        <Renderer
                          node={node}
                          engine={engine}
                          data={
                            node.binding
                              ? getData?.(node.binding.sourceId)
                              : undefined
                          }
                        />
                      ) : (
                        <p role="alert">
                          未安装组件 {node.type}@{node.componentVersion}
                        </p>
                      )}
                    </WidgetBoundary>
                  </div>
                </article>
              );
            })}
          {!page.nodes.some(
            (node) => node.visible && node.regionId === region.id,
          ) && <div className="vc-empty-region">此区域暂无可见组件</div>}
        </section>
      ))}
    </div>
  );
}
