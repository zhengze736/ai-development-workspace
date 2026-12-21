export type WidgetTheme = "light" | "dark";
export type WidgetStatus = "ready" | "loading" | "empty" | "error";

export interface WidgetFrameProps {
  title?: string;
  status?: WidgetStatus;
  message?: string;
  onRetry?: () => void;
  theme?: WidgetTheme;
}

export interface MetricCardProps extends WidgetFrameProps {
  value: string | number;
  unit?: string;
  caption?: string;
}

export interface TextBlockProps extends WidgetFrameProps {
  text: string;
}

export interface ChartPoint {
  label: string;
  value: number | null;
}

export interface TrendChartProps extends WidgetFrameProps {
  points: readonly ChartPoint[];
  chartType?: "line" | "bar";
  seriesName?: string;
  showGrid?: boolean;
  axisColor?: string;
  axisFontSize?: number;
}

export type RowId = string | number;
export type RowKey<Row extends object = object> = string | ((row: Row) => RowId);
export interface TableColumn {
  key: string;
  label: string;
  visible?: boolean;
}

export interface DataTableProps<Row extends object = object> extends WidgetFrameProps {
  rows: readonly Row[];
  columns: readonly TableColumn[];
  /** Defaults to "id". A selectable row must have a stable unique key. */
  rowKey?: RowKey<Row>;
  searchable?: boolean;
  selectable?: boolean;
  searchLabel?: string;
  density?: "comfortable" | "compact";
  striped?: boolean;
  query?: string;
  onQueryChange?: (query: string) => void;
  selectedKeys?: readonly RowId[];
  onSelectionChange?: (keys: RowId[]) => void;
}

export interface FormField {
  id: string;
  label: string;
  type?: "text" | "number" | "select";
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  options?: readonly { label: string; value: string }[];
}

export type FormValues = Record<string, string>;
export interface FilterFormProps extends WidgetFrameProps {
  fields: readonly FormField[];
  columns?: 1 | 2;
  initialValues?: FormValues;
  values?: FormValues;
  onValuesChange?: (values: FormValues) => void;
  onSubmit?: (values: FormValues) => void;
  submitLabel?: string;
}

export interface RendererOptions {
  theme?: WidgetTheme;
  rowKey?: RowKey<Record<string, unknown>>;
  onSelectionChange?: (keys: RowId[], nodeId: string) => void;
  onSubmit?: (values: FormValues, nodeId: string) => void;
  submitLabel?: string;
}
