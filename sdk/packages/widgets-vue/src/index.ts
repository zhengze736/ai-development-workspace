import {
  defineComponent, h, onMounted, onUnmounted, ref, shallowRef, watch,
  type Component, type PropType, type VNodeChild,
} from "vue";
import type { CustomizationEngine, JsonValue, PageNode } from "@visual-customizer/core";
import { useCustomizer } from "@visual-customizer/vue";
import {
  changeSelection, fieldError, filterProps, formValues, metricProps, mountTrend, stateMessage,
  tableProps, tableView, textProps, trendProps,
  type ChartPoint, type FormField, type FormValues, type RendererInput, type RendererOptions,
  type RowId, type RowKey, type TableColumn, type TrendChartProps, type WidgetFrameProps,
  type WidgetStatus, type WidgetTheme,
} from "@visual-customizer/widgets-shared";

export type {
  ChartPoint, DataTableProps, FilterFormProps, FormField, FormValues, MetricCardProps,
  RendererOptions, RowId, RowKey, TableColumn, TextBlockProps, TrendChartProps,
  WidgetFrameProps, WidgetStatus, WidgetTheme,
} from "@visual-customizer/widgets-shared";

const frameOptions = {
  title: String,
  theme: String as PropType<WidgetTheme>,
  status: String as PropType<WidgetStatus>,
  message: String,
  onRetry: Function as PropType<() => void>,
};

function frame(props: WidgetFrameProps, body?: () => VNodeChild) {
  const { title, theme, status = "ready", onRetry } = props;
  const error = status === "error";
  return h("section", {
    class: "vc-panel", "aria-label": title, "data-vc-theme": theme, "aria-busy": status === "loading",
  }, [
    title && h("h3", { class: "vc-panel-heading" }, title),
    status === "ready" ? body?.() : h("div", { class: "vc-panel-state", role: error ? "alert" : "status" }, [
      h("span", stateMessage(props)),
      error && onRetry && h("button", { type: "button", onClick: () => onRetry() }, "重试"),
    ]),
  ]);
}

export const WidgetFrame = /* @__PURE__ */ defineComponent({
  name: "WidgetFrame", props: frameOptions,
  setup(props, { slots }) { return () => frame(props, slots.default); },
});

// Keep object spreads outside the annotated calls. A bundler must evaluate potentially
// effectful arguments even when it can drop the component declaration itself.
const metricOptions = { ...frameOptions, value: { type: [Number, String], required: true as const }, unit: String, caption: String };
const textOptions = { ...frameOptions, text: { type: String, required: true as const } };

export const MetricCard = /* @__PURE__ */ defineComponent({
  name: "MetricCard",
  props: metricOptions,
  setup(props) {
    return () => frame(props, () => h("div", { class: "metric-body" }, [
      h("div", { class: "metric-value" }, [
        typeof props.value === "number" ? props.value.toLocaleString() : props.value,
        props.unit && h("span", props.unit),
      ]),
      props.caption && h("p", props.caption),
    ]));
  },
});

export const TextBlock = /* @__PURE__ */ defineComponent({
  name: "TextBlock", props: textOptions,
  setup(props) { return () => frame(props, () => h("p", { class: "note-text" }, props.text)); },
});

const ChartSurface = /* @__PURE__ */ defineComponent({
  name: "ChartSurface",
  props: { options: { type: Object as PropType<TrendChartProps>, required: true } },
  setup(props) {
    const element = ref<HTMLDivElement>();
    let chart: ReturnType<typeof mountTrend> | undefined;
    onMounted(() => { if (element.value) chart = mountTrend(element.value, props.options); });
    watch(() => props.options, options => chart?.update(options), { deep: true, flush: "post" });
    onUnmounted(() => chart?.dispose());
    return () => h("div", {
      class: "chart-body", ref: element, role: "img",
      "aria-label": props.options.title || props.options.seriesName || "趋势图",
    });
  },
});

const trendOptions = {
  ...frameOptions,
  points: { type: Array as PropType<readonly ChartPoint[]>, required: true },
  chartType: String as PropType<"line" | "bar">, seriesName: String,
  showGrid: { type: Boolean, default: true }, axisColor: String, axisFontSize: Number,
} as const;

export const TrendChart = /* @__PURE__ */ defineComponent({
  name: "TrendChart",
  props: trendOptions,
  setup(props) {
    return () => {
      const { status, points, seriesName, title } = props;
      if ((!status || status === "ready") && !points.length) return frame({ ...props, status: "empty" });
      return frame(props, () => [
        seriesName && seriesName !== title && h("div", { class: "chart-caption" }, seriesName),
        h(ChartSurface, { options: props }),
      ]);
    };
  },
});

const tableOptions = {
  ...frameOptions,
  rows: { type: Array as PropType<readonly object[]>, required: true },
  columns: { type: Array as PropType<readonly TableColumn[]>, required: true },
  rowKey: [String, Function] as PropType<RowKey>,
  searchable: { type: Boolean, default: true }, selectable: { type: Boolean, default: true },
  searchLabel: { type: String, default: "筛选记录" },
  density: String as PropType<"comfortable" | "compact">, striped: Boolean, query: String,
  onQueryChange: Function as PropType<(query: string) => void>,
  selectedKeys: Array as PropType<readonly RowId[]>,
  onSelectionChange: Function as PropType<(keys: RowId[]) => void>,
} as const;

export const DataTable = /* @__PURE__ */ defineComponent({
  name: "DataTable",
  props: tableOptions,
  setup(props) {
    const localQuery = ref("");
    const localKeys = shallowRef<RowId[]>([]);
    function search(event: Event) {
      const query = (event.currentTarget as HTMLInputElement).value;
      if (props.query === undefined) localQuery.value = query;
      props.onQueryChange?.(query);
    }
    return () => {
      if (props.status && props.status !== "ready") return frame(props);
      const query = props.query ?? localQuery.value;
      const view = tableView(props, query);
      if (view.error) return frame({ ...props, status: "error", message: view.error });
      const selected = (props.selectedKeys ?? localKeys.value).filter(key => view.ids.has(key));
      const checked = new Set(selected);
      function toggle(id: RowId, event: Event) {
        const next = changeSelection(selected, id, (event.currentTarget as HTMLInputElement).checked);
        if (props.selectedKeys === undefined) localKeys.value = next;
        props.onSelectionChange?.(next);
      }
      return frame(props, () => [
        props.searchable && h("label", { class: "table-search" }, [
          props.searchLabel, h("input", { "aria-label": props.searchLabel, value: query, placeholder: "输入关键词", onInput: search }),
        ]),
        h("div", { class: "table-scroll" }, [
          h("table", { "aria-label": props.title || "数据表格", class: ["vc-data-table", props.density, { striped: props.striped }] }, [
            h("thead", [h("tr", [
              props.selectable && h("th", { scope: "col" }, "选择"),
              ...view.columns.map(column => h("th", { key: column.key, scope: "col" }, column.label)),
            ])]),
            h("tbody", view.rows.map(row => h("tr", { key: row.id }, [
              props.selectable && h("td", [h("input", {
                type: "checkbox", "aria-label": "选择记录 " + row.id, checked: checked.has(row.id),
                onChange: (event: Event) => toggle(row.id, event),
              })]),
              ...row.cells.map((text, index) => h("td", { key: view.columns[index].key }, text)),
            ]))),
          ]),
          !view.rows.length && h("p", { class: "empty-table", role: "status" },
            query.trim() && props.searchable ? "没有匹配记录" : props.message || "暂无数据"),
        ]),
        props.selectable && h("div", { class: "table-footer" }, view.rows.length + " 条 · 已选 " + checked.size + " 条"),
      ]);
    };
  },
});

const filterOptions = {
  ...frameOptions,
  fields: { type: Array as PropType<readonly FormField[]>, required: true },
  columns: { type: Number as PropType<1 | 2>, default: 1 },
  initialValues: Object as PropType<FormValues>, values: Object as PropType<FormValues>,
  onValuesChange: Function as PropType<(values: FormValues) => void>,
  onSubmit: Function as PropType<(values: FormValues) => void>, submitLabel: String,
} as const;

export const FilterForm = /* @__PURE__ */ defineComponent({
  name: "FilterForm",
  props: filterOptions,
  setup(props) {
    const localDraft = shallowRef<FormValues>({ ...props.initialValues });
    function update(id: string, event: Event) {
      const value = (event.currentTarget as HTMLInputElement | HTMLSelectElement).value;
      const next = { ...(props.values ?? localDraft.value), [id]: value };
      if (props.values === undefined) localDraft.value = next;
      props.onValuesChange?.(next);
    }
    return () => {
      if (props.status && props.status !== "ready") return frame(props);
      const error = fieldError(props.fields);
      if (error) return frame({ ...props, status: "error", message: error });
      if (!props.fields.length) return frame({ ...props, status: "empty" });
      const values = props.values ?? localDraft.value;
      return frame(props, () => h("form", {
        class: "widget-form",
        onSubmit(event: Event) {
          event.preventDefault();
          props.onSubmit?.(formValues(props.fields, props.values ?? localDraft.value));
        },
      }, [
        h("div", { class: "form-fields", style: { gridTemplateColumns: "repeat(" + props.columns + ", minmax(0, 1fr))" } },
          props.fields.map(field => {
            const control = {
              "aria-label": field.label, name: field.id, required: field.required, disabled: field.disabled,
              value: Object.hasOwn(values, field.id) ? values[field.id] ?? "" : "",
            };
            return h("label", { key: field.id }, [
              field.label, field.required && h("span", { class: "required", "aria-hidden": "true" }, " *"),
              field.type === "select"
                ? h("select", { ...control, onChange: (event: Event) => update(field.id, event) }, [
                    h("option", { value: "" }, field.placeholder || "请选择"),
                    ...(field.options ?? []).map(option => h("option", { key: option.value, value: option.value }, option.label)),
                  ])
                : h("input", { ...control, type: field.type || "text", placeholder: field.placeholder,
                    onInput: (event: Event) => update(field.id, event) }),
            ]);
          })),
        props.onSubmit && h("button", { type: "submit" }, props.submitLabel || "应用筛选"),
      ]));
    };
  },
});

function renderer(name: string, render: (input: RendererInput) => VNodeChild) {
  return defineComponent({
    name,
    props: {
      node: { type: Object as PropType<PageNode>, required: true },
      engine: { type: Object as PropType<CustomizationEngine>, required: true },
      data: null as unknown as PropType<JsonValue>,
    },
    setup(props) {
      const { version } = useCustomizer(props.engine);
      return () => {
        void version.value;
        return render(props);
      };
    },
  });
}

export function createRenderers(options: RendererOptions = {}): Record<string, Component> {
  return {
    metric: renderer("MetricRenderer", input => h(MetricCard, metricProps(input, options))),
    chart: renderer("ChartRenderer", input => h(TrendChart, trendProps(input, options))),
    table: renderer("TableRenderer", input => h(DataTable, tableProps(input, options))),
    form: renderer("FormRenderer", input => h(FilterForm, filterProps(input, options))),
    note: renderer("TextRenderer", input => h(TextBlock, textProps(input, options))),
  };
}

// Direct consumers of a single widget must not pull in the entire Canvas registry.
export const renderers = /* @__PURE__ */ createRenderers();
