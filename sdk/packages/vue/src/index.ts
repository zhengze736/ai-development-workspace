import {
  defineComponent,
  h,
  onScopeDispose,
  shallowRef,
  type PropType,
  type Component,
} from "vue";
import type { CustomizationEngine, JsonValue } from "@visual-customizer/core";
export {provideCustomization,useCustomization,useCustomizable} from './headless';
export function useCustomizer(engine: CustomizationEngine) {
  const version = shallowRef(engine.getVersion());
  const unsubscribe = engine.subscribe(() => {
    version.value = engine.getVersion();
  });
  onScopeDispose(unsubscribe);
  return {
    version,
    getPage: () => {
      void version.value;
      return engine.getSnapshot();
    },
  };
}
export const CustomizerCanvas = defineComponent({
  name: "CustomizerCanvas",
  props: {
    engine: { type: Object as PropType<CustomizationEngine>, required: true },
    renderers: {
      type: Object as PropType<Record<string, Component>>,
      required: true,
    },
    getData: Function as PropType<(id: string) => JsonValue | undefined>,
    selectedId: String,
  },
  emits: ["select"],
  setup(props, { emit }) {
    const { getPage } = useCustomizer(props.engine);
    return () => {
      const page = getPage();
      return h(
        "div",
        {
          class: "vc-canvas",
          style: {
            gridTemplateColumns: page.regions
              .map((r) => `minmax(0, ${r.weight}fr)`)
              .join(" "),
          },
        },
        page.regions.map((region) =>
          h(
            "section",
            {
              class: "vc-region",
              "data-region": region.id,
              "aria-label": region.title,
              style: { gap: `${region.gap}px` },
            },
            [
              h("div", { class: "vc-region-label" }, region.title),
              ...page.nodes
                .filter((n) => n.visible && n.regionId === region.id)
                .sort((a, b) => a.order - b.order)
                .map((node) => {
                  const Renderer =
                    props.renderers[`${node.type}@${node.componentVersion}`] ||
                    props.renderers[node.type];
                  return h(
                    "article",
                    {
                      class: [
                        "vc-widget",
                        props.selectedId === node.id ? "is-selected" : "",
                      ],
                      "data-node-id": node.id,
                      key: node.id,
                      onClick: () => emit("select", node.id),
                      style: {
                        color: node.style.color,
                        backgroundColor: node.style.backgroundColor,
                        fontSize: node.style.fontSize
                          ? `${node.style.fontSize}px`
                          : undefined,
                        padding: node.style.padding
                          ? `${node.style.padding}px`
                          : undefined,
                        borderRadius: node.style.borderRadius
                          ? `${node.style.borderRadius}px`
                          : undefined,
                        minHeight: `${node.style.minHeight ?? 150}px`,
                        flex: node.style.flex ?? 1,
                      },
                    },
                    [
                      h(
                        "header",
                        {
                          class: "vc-widget-header",
                          style: {
                            fontSize: node.style.fontSize
                              ? `${node.style.fontSize}px`
                              : undefined,
                          },
                        },
                        [
                          h(
                            "button",
                            {
                              class: "vc-widget-select",
                              "aria-label": `选择${node.title}`,
                              "aria-pressed": props.selectedId === node.id,
                            },
                            node.title,
                          ),
                        ],
                      ),
                      h(
                        "div",
                        { class: "vc-widget-content" },
                        Renderer
                          ? h(Renderer, {
                              node,
                              engine: props.engine,
                              data: node.binding
                                ? props.getData?.(node.binding.sourceId)
                                : undefined,
                            })
                          : h(
                              "p",
                              { role: "alert" },
                              `未安装组件 ${node.type}`,
                            ),
                      ),
                    ],
                  );
                }),
              ...(!page.nodes.some((n) => n.visible && n.regionId === region.id)
                ? [h("div", { class: "vc-empty-region" }, "此区域暂无可见组件")]
                : []),
            ],
          ),
        ),
      );
    };
  },
});
