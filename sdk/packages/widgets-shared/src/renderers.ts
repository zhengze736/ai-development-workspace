import type { CustomizationEngine, JsonObject, JsonValue, PageNode } from "@visual-customizer/core";
import type {
  ChartPoint, DataTableProps, FilterFormProps, FormField, FormValues, MetricCardProps,
  RendererOptions, RowId, TableColumn, TextBlockProps, TrendChartProps,
} from "./types";

export interface RendererInput {
  node: PageNode;
  engine: CustomizationEngine;
  data?: JsonValue;
}

function records(data: JsonValue | undefined): JsonObject[] {
  return Array.isArray(data)
    ? data.filter((item): item is JsonObject => item !== null && typeof item === "object" && !Array.isArray(item))
    : [];
}

export function metricProps({ node }: RendererInput, options: RendererOptions): MetricCardProps {
  return { theme: options.theme, value: Number(node.props.value), unit: String(node.props.unit ?? ""), caption: String(node.props.caption ?? "") };
}

export function textProps({ node }: RendererInput, options: RendererOptions): TextBlockProps {
  return { theme: options.theme, text: String(node.props.text ?? "") };
}

export function trendProps({ node, data }: RendererInput, options: RendererOptions): TrendChartProps {
  const points: ChartPoint[] = records(data).map(row => ({
    label: String(row.label ?? ""), value: typeof row.value === "number" ? row.value : null,
  }));
  return {
    theme: options.theme, points, chartType: node.props.chartType === "bar" ? "bar" : "line",
    seriesName: String(node.props.seriesName ?? node.title),
    axisColor: node.style.color, axisFontSize: node.style.fontSize,
    ...(!Array.isArray(data) ? { status: "empty", message: "请选择已登记的图表数据源" } : {}),
  };
}

export function tableProps({ node, engine, data }: RendererInput, options: RendererOptions): DataTableProps {
  const state = engine.getWidgetState<{ query: string; selected: RowId[] }>(node.id, { query: "", selected: [] });
  // Existing preset rows have unique names but no id. Validate uniqueness over all rows before filtering.
  const pick = options.rowKey;
  const rowKey = typeof pick === "string" ? pick : (row: object) => {
    const record = row as JsonObject;
    return pick ? pick(record) : (record.id ?? record.name) as RowId;
  };
  return {
    theme: options.theme,
    rows: records(data),
    columns: node.props.columns as unknown as TableColumn[],
    density: node.props.density === "compact" ? "compact" : "comfortable",
    striped: Boolean(node.props.striped),
    rowKey,
    query: state.query,
    searchLabel: node.title + "筛选",
    selectedKeys: state.selected,
    onQueryChange: query => engine.setWidgetState(node.id, { ...state, query }),
    onSelectionChange: selected => {
      engine.setWidgetState(node.id, { ...state, selected });
      options.onSelectionChange?.(selected, node.id);
    },
  };
}

export function filterProps({ node, engine }: RendererInput, options: RendererOptions): FilterFormProps {
  return {
    theme: options.theme, fields: node.props.fields as unknown as FormField[],
    columns: node.props.columns === 2 ? 2 : 1,
    values: engine.getWidgetState<FormValues>(node.id, {}),
    onValuesChange: values => engine.setWidgetState(node.id, values),
    submitLabel: options.submitLabel,
    onSubmit: options.onSubmit ? values => options.onSubmit?.(values, node.id) : undefined,
  };
}
