import {
  ComponentRegistry,
  type ComponentManifest,
  type DataSourceDescriptor,
  type PageDocument,
  type PageNode,
  type JsonObject,
} from "@visual-customizer/core";
export { businessManifests, businessSources, createBusinessRegistry, createBusinessPage, createBusinessNode } from './business';

const object = (properties: JsonObject, required: string[]): JsonObject => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const text = (maxLength = 120): JsonObject => ({ type: "string", maxLength });
export const builtinManifests: ComponentManifest[] = [
  {
    type: "metric",
    version: "1.0.0",
    label: "指标卡",
    description: "展示一个指标及其单位；示例数值不代表真实业务。",
    aliases: ["指标", "卡片"],
    minHeight: 150,
    propsSchema: object(
      { value: { type: "number" }, unit: text(20), caption: text() },
      ["value", "unit", "caption"],
    ),
    defaultProps: { value: 128, unit: "项", caption: "示例数据" },
  },
  {
    type: "chart",
    version: "1.0.0",
    label: "趋势图",
    description: "可切换折线和柱状图，数据来自已登记的数据源。",
    aliases: ["图表", "折线图", "柱状图"],
    minHeight: 260,
    contextProps: ["chartType", "seriesName"],
    propsSchema: object(
      { chartType: { enum: ["line", "bar"] }, seriesName: text(40) },
      ["chartType", "seriesName"],
    ),
    defaultProps: { chartType: "line", seriesName: "示例数量" },
  },
  {
    type: "table",
    version: "1.0.0",
    label: "数据表格",
    description: "可调整列顺序、列显隐、密度和斑马纹；不修改业务记录。",
    aliases: ["表格", "列表"],
    minHeight: 250,
    contextProps: ["columns", "density", "striped"],
    propsSchema: object(
      {
        density: { enum: ["comfortable", "compact"] },
        striped: { type: "boolean" },
        columns: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: object(
            { key: text(60), label: text(40), visible: { type: "boolean" } },
            ["key", "label", "visible"],
          ),
        },
      },
      ["density", "striped", "columns"],
    ),
    defaultProps: {
      density: "comfortable",
      striped: true,
      columns: [
        { key: "name", label: "示例项目", visible: true },
        { key: "owner", label: "负责人", visible: true },
        { key: "status", label: "状态", visible: true },
      ],
    },
  },
  {
    type: "form",
    version: "1.0.0",
    label: "配置表单",
    description:
      "支持一列或两列字段布局，移动时保留输入。只保存在浏览器内存，不提交业务数据。",
    aliases: ["表单"],
    minHeight: 330,
    contextProps: ["fields", "columns"],
    propsSchema: object(
      {
        columns: { type: "integer", minimum: 1, maximum: 2 },
        fields: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          items: object(
            {
              id: text(40),
              label: text(40),
              type: { enum: ["text", "number"] },
              required: { type: "boolean" },
            },
            ["id", "label", "type", "required"],
          ),
        },
      },
      ["columns", "fields"],
    ),
    defaultProps: {
      columns: 1,
      fields: [
        { id: "name", label: "视图名称", type: "text", required: true },
        { id: "owner", label: "负责人", type: "text", required: false },
        { id: "description", label: "备注", type: "text", required: false },
      ],
    },
  },
  {
    type: "note",
    version: "1.0.0",
    label: "说明文本",
    description: "展示纯文本说明，不执行HTML或脚本。",
    aliases: ["文本", "说明"],
    minHeight: 150,
    propsSchema: object({ text: text(2000) }, ["text"]),
    defaultProps: { text: "添加说明文字，帮助使用者理解当前视图。" },
  },
];

export const demoSources: DataSourceDescriptor[] = [
  {
    id: "demo-trend",
    label: "趋势示例数据（非业务接口）",
    allowedTypes: ["chart"],
    fields: [
      { name: "label", type: "string" },
      { name: "value", type: "number" },
    ],
  },
  {
    id: "demo-table",
    label: "表格示例数据（非业务接口）",
    allowedTypes: ["table"],
    fields: [
      { name: "name", type: "string" },
      { name: "owner", type: "string" },
      { name: "status", type: "string" },
    ],
  },
];
export const demoData: Record<string, JsonObject[]> = {
  "demo-trend": [
    { label: "周一", value: 28 },
    { label: "周二", value: 42 },
    { label: "周三", value: 35 },
    { label: "周四", value: 61 },
    { label: "周五", value: 49 },
    { label: "周六", value: 76 },
    { label: "周日", value: 68 },
  ],
  "demo-table": [
    { name: "示例项目 A", owner: "演示成员 1", status: "待配置" },
    { name: "示例项目 B", owner: "演示成员 2", status: "已配置" },
    { name: "示例项目 C", owner: "演示成员 3", status: "待配置" },
    { name: "示例项目 D", owner: "演示成员 1", status: "已配置" },
  ],
};
export function createRegistry(): ComponentRegistry {
  const registry = new ComponentRegistry();
  for (const manifest of builtinManifests) registry.register(manifest);
  return registry;
}
export function createNode(
  type: string,
  regionId: string,
  order = 0,
  id: string = `node-${crypto.randomUUID()}`,
): PageNode {
  const manifest = builtinManifests.find((item) => item.type === type);
  if (!manifest) throw new Error(`未登记组件 ${type}`);
  const source = demoSources.find((item) => item.allowedTypes?.includes(type));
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
export function createDemoPage(): PageDocument {
  return {
    schemaVersion: 1,
    id: "workspace-demo",
    title: "我的可视化工作区",
    revision: 0,
    regions: [
      { id: "left", title: "左侧区域", weight: 1, gap: 16 },
      { id: "center", title: "中间区域", weight: 1, gap: 16 },
      { id: "right", title: "右侧区域", weight: 1, gap: 16 },
    ],
    nodes: [
      { ...createNode("chart", "left", 0, "trend-main"), title: "每周趋势" },
      { ...createNode("metric", "left", 1, "metric-main"), title: "示例指标" },
      { ...createNode("form", "center", 0, "form-main"), title: "视图设置" },
      {
        ...createNode("note", "center", 1, "note-main"),
        title: "使用说明",
        props: {
          text: "点击组件进行选择，再用语音或文字调整。移动与改样式会保留当前输入；所有数值均为演示数据。",
        },
      },
      { ...createNode("table", "right", 0, "table-main"), title: "项目列表" },
    ],
  };
}
