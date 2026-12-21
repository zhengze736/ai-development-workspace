import type { DataTableProps, FormField, FormValues, RowId, TableColumn, WidgetFrameProps } from "./types";

export function stateMessage({ status, message }: WidgetFrameProps) {
  if (!status || status === "ready") return "";
  return message || { loading: "加载中…", empty: "暂无数据", error: "加载失败" }[status];
}

export function hasUniqueKeys(keys: readonly string[]) {
  return keys.every(key => key.trim() !== "") && new Set(keys).size === keys.length;
}

function property(row: object, key: string): unknown {
  return Object.hasOwn(row, key) ? (row as Record<string, unknown>)[key] : undefined;
}

function isRowId(value: unknown): value is RowId {
  return typeof value === "string" ? value.trim().length > 0 : typeof value === "number" && Number.isFinite(value);
}

export function tableView<Row extends object>(
  { rows, columns, rowKey = "id", searchable = true, selectable = true }: DataTableProps<Row>,
  query: string,
): { columns: TableColumn[]; rows: { id: RowId; cells: string[] }[]; ids: Set<RowId>; error: string } {
  const visible = columns.filter(column => column.visible !== false);
  const result: { id: RowId; cells: string[] }[] = [];
  const ids = new Set<RowId>();
  if (!visible.length || !hasUniqueKeys(columns.map(column => column.key))) {
    return { columns: visible, rows: [], ids, error: "请提供唯一的列标识和至少一列可见内容" };
  }
  const term = searchable ? query.trim().toLowerCase() : "";
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    // Unselectable presentation-only rows can safely use their pre-filter index.
    const id = !selectable ? index : typeof rowKey === "function" ? rowKey(row) : property(row, rowKey);
    if (!isRowId(id) || seen.has(String(id))) {
      return { columns: visible, rows: [], ids, error: "记录标识缺失或重复，请检查 rowKey" };
    }
    seen.add(String(id));
    ids.add(id);
    const cells = visible.map(column => String(property(row, column.key) ?? "—"));
    if (!term || cells.some(cell => cell.toLowerCase().includes(term))) result.push({ id, cells });
  }
  return { columns: visible, rows: result, ids, error: "" };
}

export function changeSelection(selected: readonly RowId[], id: RowId, checked: boolean) {
  const next = new Set(selected);
  if (checked) next.add(id);
  else next.delete(id);
  return [...next];
}

/** Only submit fields in the current schema. Omitted controls may still have a draft in the host. */
export function formValues(fields: readonly FormField[], values: FormValues): FormValues {
  return Object.fromEntries(fields.filter(field => !field.disabled).map(field => {
    const value = Object.hasOwn(values, field.id) ? values[field.id] ?? "" : "";
    const stale = field.type === "select" && !field.options?.some(option => option.value === value);
    return [field.id, stale ? "" : value];
  }));
}

export function fieldError(fields: readonly FormField[]) {
  if (!hasUniqueKeys(fields.map(field => field.id)) ||
    fields.some(field => ["__proto__", "constructor", "prototype"].includes(field.id))) {
    return "请提供有效且唯一的字段标识";
  }
  if (fields.some(field => field.type === "select" &&
    (!field.options?.length || !hasUniqueKeys(field.options.map(option => option.value))))) {
    return "下拉字段需要取值唯一的选项";
  }
  return "";
}
