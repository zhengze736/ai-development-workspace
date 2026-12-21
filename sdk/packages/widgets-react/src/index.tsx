import { useEffect, useRef, useState, type ReactNode } from "react";
import { useEngine, type ReactRenderers, type WidgetRendererProps } from "@visual-customizer/react";
import {
  changeSelection, fieldError, filterProps, formValues, metricProps, mountTrend, stateMessage,
  tableProps, tableView, textProps, trendProps,
  type DataTableProps, type FilterFormProps, type FormValues, type MetricCardProps,
  type RendererOptions, type RowId, type TextBlockProps, type TrendChartProps, type WidgetFrameProps,
} from "@visual-customizer/widgets-shared";

export type {
  ChartPoint, DataTableProps, FilterFormProps, FormField, FormValues, MetricCardProps,
  RendererOptions, RowId, RowKey, TableColumn, TextBlockProps, TrendChartProps,
  WidgetFrameProps, WidgetStatus, WidgetTheme,
} from "@visual-customizer/widgets-shared";

export function WidgetFrame(props: WidgetFrameProps & { children?: ReactNode }) {
  const { title, theme, status = "ready", onRetry, children } = props;
  const error = status === "error";
  return (
    <section className="vc-panel" aria-label={title} data-vc-theme={theme} aria-busy={status === "loading"}>
      {title && <h3 className="vc-panel-heading">{title}</h3>}
      {status === "ready" ? children : (
        <div className="vc-panel-state" role={error ? "alert" : "status"}>
          <span>{stateMessage(props)}</span>
          {error && onRetry && <button type="button" onClick={() => onRetry()}>重试</button>}
        </div>
      )}
    </section>
  );
}

export function MetricCard({ value, unit, caption, ...frame }: MetricCardProps) {
  return (
    <WidgetFrame {...frame}>
      <div className="metric-body">
        <div className="metric-value">{typeof value === "number" ? value.toLocaleString() : value}
          {unit && <span>{unit}</span>}
        </div>
        {caption && <p>{caption}</p>}
      </div>
    </WidgetFrame>
  );
}

export function TextBlock({ text, ...frame }: TextBlockProps) {
  return <WidgetFrame {...frame}><p className="note-text">{text}</p></WidgetFrame>;
}

function ChartSurface(props: TrendChartProps) {
  const element = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof mountTrend> | undefined>(undefined);
  useEffect(() => {
    const el = element.current;
    if (!el) return;
    if (!chart.current) chart.current = mountTrend(el, props);
    else chart.current.update(props);
  }, [props.points, props.chartType, props.seriesName, props.showGrid, props.title, props.axisColor, props.axisFontSize]);
  useEffect(() => () => { chart.current?.dispose(); chart.current = undefined; }, []);
  return <div className="chart-body" ref={element} role="img" aria-label={props.title || props.seriesName || "趋势图"} />;
}

export function TrendChart(props: TrendChartProps) {
  const { points, status, seriesName, title } = props;
  return (
    <WidgetFrame {...props} status={status && status !== "ready" ? status : points.length ? "ready" : "empty"}>
      {seriesName && seriesName !== title && <div className="chart-caption">{seriesName}</div>}
      <ChartSurface {...props} />
    </WidgetFrame>
  );
}

export function DataTable<Row extends object>(props: DataTableProps<Row>) {
  const [localQuery, setQuery] = useState("");
  const [localKeys, setKeys] = useState<RowId[]>([]);
  const query = props.query ?? localQuery;
  const { title, searchable = true, selectable = true, searchLabel = "筛选记录" } = props;
  if (props.status && props.status !== "ready") return <WidgetFrame {...props} />;
  const view = tableView(props, query);
  if (view.error) return <WidgetFrame {...props} status="error" message={view.error} />;
  const selected = (props.selectedKeys ?? localKeys).filter(key => view.ids.has(key));
  const checked = new Set(selected);
  function toggle(id: RowId, value: boolean) {
    const next = changeSelection(selected, id, value);
    if (props.selectedKeys === undefined) setKeys(next);
    props.onSelectionChange?.(next);
  }
  return (
    <WidgetFrame {...props}>
      {searchable && (
        <label className="table-search">
          {searchLabel}
          <input aria-label={searchLabel} value={query} placeholder="输入关键词"
            onChange={event => {
              const next = event.currentTarget.value;
              if (props.query === undefined) setQuery(next);
              props.onQueryChange?.(next);
            }} />
        </label>
      )}
      <div className="table-scroll">
        <table aria-label={title || "数据表格"} className={["vc-data-table", props.density, props.striped && "striped"].filter(Boolean).join(" ")}>
          <thead><tr>
            {selectable && <th scope="col">选择</th>}
            {view.columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}
          </tr></thead>
          <tbody>
            {view.rows.map(row => (
              <tr key={row.id}>
                {selectable && <td><input type="checkbox" aria-label={"选择记录 " + row.id} checked={checked.has(row.id)}
                  onChange={event => toggle(row.id, event.currentTarget.checked)} /></td>}
                {row.cells.map((text, index) => <td key={view.columns[index].key}>{text}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {!view.rows.length && <p className="empty-table" role="status">
          {query.trim() && searchable ? "没有匹配记录" : props.message || "暂无数据"}
        </p>}
      </div>
      {selectable && <div className="table-footer">{view.rows.length} 条 · 已选 {checked.size} 条</div>}
    </WidgetFrame>
  );
}

export function FilterForm(props: FilterFormProps) {
  const [draft, setDraft] = useState<FormValues>(() => ({ ...props.initialValues }));
  const values = props.values ?? draft;
  const { fields, columns = 1, onSubmit } = props;
  if (props.status && props.status !== "ready") return <WidgetFrame {...props} />;
  const error = fieldError(fields);
  if (error) return <WidgetFrame {...props} status="error" message={error} />;
  if (!fields.length) return <WidgetFrame {...props} status="empty" />;
  return (
    <WidgetFrame {...props}>
      <form className="widget-form" onSubmit={event => {
        event.preventDefault();
        onSubmit?.(formValues(fields, values));
      }}>
        <div className="form-fields" style={{ gridTemplateColumns: "repeat(" + columns + ", minmax(0, 1fr))" }}>
          {fields.map(field => {
            const control = {
              "aria-label": field.label,
              required: field.required,
              disabled: field.disabled,
              name: field.id,
              value: Object.hasOwn(values, field.id) ? values[field.id] ?? "" : "",
              onChange(event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
                const next = { ...values, [field.id]: event.currentTarget.value };
                if (props.values === undefined) setDraft(next);
                props.onValuesChange?.(next);
              },
            };
            return (
              <label key={field.id}>
                {field.label}{field.required && <span className="required" aria-hidden="true"> *</span>}
                {field.type === "select" ? (
                  <select {...control}>
                    <option value="">{field.placeholder || "请选择"}</option>
                    {field.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                ) : <input {...control} type={field.type || "text"} placeholder={field.placeholder} />}
              </label>
            );
          })}
        </div>
        {onSubmit && <button type="submit">{props.submitLabel || "应用筛选"}</button>}
      </form>
    </WidgetFrame>
  );
}

export function createRenderers(options: RendererOptions = {}): ReactRenderers {
  function Table(input: WidgetRendererProps) {
    useEngine(input.engine);
    return <DataTable {...tableProps(input, options)} />;
  }
  function Form(input: WidgetRendererProps) {
    useEngine(input.engine);
    return <FilterForm {...filterProps(input, options)} />;
  }
  return {
    metric: input => <MetricCard {...metricProps(input, options)} />,
    chart: input => <TrendChart {...trendProps(input, options)} />,
    table: Table,
    form: Form,
    note: input => <TextBlock {...textProps(input, options)} />,
  };
}

// Direct consumers of a single widget must not pull in the entire Canvas registry.
export const renderers = /* @__PURE__ */ createRenderers();
