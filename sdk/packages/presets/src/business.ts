import {
  ComponentRegistry,
  type ComponentManifest,
  type DataSourceDescriptor,
  type PageDocument,
  type PageNode,
  type JsonObject,
  type OperationType,
} from "@visual-customizer/core";
const object = (properties: JsonObject, required: string[]): JsonObject => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const viewOperations: OperationType[] = [
  "add",
  "remove",
  "move",
  "visibility",
  "props",
  "style",
  "title",
  "layout",
];
const styles = [
  "color",
  "backgroundColor",
  "fontSize",
  "padding",
  "borderRadius",
  "minHeight",
  "flex",
] as const;
export const businessManifests: ComponentManifest[] = [
  {
    type: "ops.trend",
    version: "1.0.0",
    label: "运行趋势图",
    description:
      "业务趋势组件。修改展示形式和位置，不修改统计数据、指标口径或接口。",
    aliases: ["图表", "趋势图", "左侧图表"],
    minHeight: 300,
    propsSchema: object(
      { chartType: { enum: ["line", "bar"] }, showGrid: { type: "boolean" } },
      ["chartType", "showGrid"],
    ),
    defaultProps: { chartType: "line", showGrid: true },
    contextProps: ["chartType", "showGrid"],
    mutableProps: ["chartType", "showGrid"],
    allowedOperations: viewOperations,
    mutableStyle: [...styles],
    movableTo: ["left", "center", "right"],
  },
  {
    type: "ops.records",
    version: "1.0.0",
    label: "设备记录表格",
    description:
      "业务设备记录。允许已有列显隐、排序、密度变化；真实记录和字段映射由业务代码提供。",
    aliases: ["表格", "设备列表", "右侧表格"],
    minHeight: 300,
    propsSchema: object(
      {
        density: { enum: ["comfortable", "compact"] },
        visibleColumns: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: { enum: ["name", "group", "status"] },
        },
        columnOrder: {
          type: "array",
          minItems: 3,
          maxItems: 3,
          uniqueItems: true,
          items: { enum: ["name", "group", "status"] },
        },
      },
      ["density", "visibleColumns", "columnOrder"],
    ),
    defaultProps: {
      density: "comfortable",
      visibleColumns: ["name", "group", "status"],
      columnOrder: ["name", "group", "status"],
    },
    contextProps: ["density", "visibleColumns", "columnOrder"],
    mutableProps: ["density", "visibleColumns", "columnOrder"],
    allowedOperations: viewOperations,
    mutableStyle: [...styles],
    movableTo: ["left", "center", "right"],
  },
  {
    type: "ops.filters",
    version: "1.0.0",
    label: "设备筛选表单",
    description:
      "正常业务筛选表单，表单输入属于组件自己的状态。允许两列布局及已定义字段显隐和顺序，不新增业务字段或修改提交接口。",
    aliases: ["表单", "筛选"],
    minHeight: 340,
    propsSchema: object(
      {
        columns: { type: "integer", minimum: 1, maximum: 2 },
        fieldOrder: {
          type: "array",
          minItems: 3,
          maxItems: 3,
          uniqueItems: true,
          items: { enum: ["group", "owner", "note"] },
        },
        hiddenFields: {
          type: "array",
          uniqueItems: true,
          items: { enum: ["owner", "note"] },
        },
      },
      ["columns", "fieldOrder", "hiddenFields"],
    ),
    defaultProps: {
      columns: 1,
      fieldOrder: ["group", "owner", "note"],
      hiddenFields: [],
    },
    contextProps: ["columns", "fieldOrder", "hiddenFields"],
    mutableProps: ["columns", "fieldOrder", "hiddenFields"],
    allowedOperations: viewOperations,
    mutableStyle: [...styles],
    movableTo: ["left", "center", "right"],
  },
  {
    type: "ops.metric",
    version: "1.0.0",
    label: "设备指标卡",
    description:
      "按业务数据展示设备数量。数值来自业务数据层，模型不能改写数值。",
    aliases: ["指标卡", "指标"],
    minHeight: 190,
    propsSchema: object({ variant: { enum: ["standard", "compact"] } }, [
      "variant",
    ]),
    defaultProps: { variant: "standard" },
    contextProps: ["variant"],
    mutableProps: ["variant"],
    allowedOperations: viewOperations,
    mutableStyle: [...styles],
    movableTo: ["left", "center", "right"],
  },
];
export const businessSources: DataSourceDescriptor[] = [
  {
    id: "ops-trend-sample",
    label: "运行趋势示例数据，由业务模块提供",
    allowedTypes: ["ops.trend"],
    fields: [
      { name: "label", type: "string" },
      { name: "value", type: "number" },
    ],
  },
  {
    id: "ops-records-sample",
    label: "设备记录示例数据，由业务模块提供",
    allowedTypes: ["ops.records"],
    fields: [
      { name: "name", type: "string" },
      { name: "group", type: "string" },
      { name: "status", type: "string" },
    ],
  },
];
export function createBusinessRegistry() {
  const registry = new ComponentRegistry();
  for (const manifest of businessManifests) registry.register(manifest);
  return registry;
}
export function createBusinessNode(
  type: string,
  regionId: string,
  order = 0,
  id: string = `ops-${crypto.randomUUID()}`,
): PageNode {
  const manifest = businessManifests.find((item) => item.type === type);
  if (!manifest) throw new Error("未登记的业务组件");
  const source = businessSources.find((item) =>
    item.allowedTypes?.includes(type),
  );
  return {
    id,
    type,
    componentVersion: manifest.version,
    title: manifest.label,
    regionId,
    order,
    visible: true,
    props: structuredClone(manifest.defaultProps),
    style: { minHeight: manifest.minHeight, flex: 1 },
    ...(source ? { binding: { sourceId: source.id } } : {}),
  };
}
export function createBusinessPage(id = "business-demo"): PageDocument {
  return {
    schemaVersion: 1,
    id,
    title: "设备运行总览",
    revision: 0,
    regions: [
      { id: "left", title: "左侧区域", weight: 1.15, gap: 18 },
      { id: "center", title: "中间区域", weight: 1, gap: 18 },
      { id: "right", title: "右侧区域", weight: 1.25, gap: 18 },
    ],
    nodes: [
      {
        ...createBusinessNode("ops.trend", "left", 0, "business-trend"),
        title: "运行趋势",
      },
      {
        ...createBusinessNode("ops.metric", "left", 1, "business-metric"),
        title: "设备数量",
      },
      {
        ...createBusinessNode("ops.filters", "center", 0, "business-filters"),
        title: "设备筛选",
      },
      {
        ...createBusinessNode("ops.records", "right", 0, "business-records"),
        title: "设备记录",
      },
    ],
  };
}
