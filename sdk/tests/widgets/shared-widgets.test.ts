import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString as renderReact } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString as renderVue } from "vue/server-renderer";
import { CustomizationEngine } from "@visual-customizer/core";
import { createDemoPage, createRegistry, demoSources, demoData } from "@visual-customizer/presets";
import { CustomizerCanvas as ReactCanvas } from "@visual-customizer/react";
import { CustomizerCanvas as VueCanvas } from "@visual-customizer/vue";
import * as react from "@visual-customizer/widgets-react";
import * as vue from "@visual-customizer/widgets-vue";
import { changeSelection, fieldError, filterProps, formValues, tableProps, tableView } from "@visual-customizer/widgets-shared";

const columns = [{ key: "name", label: "名称" }, { key: "privateNote", label: "备注", visible: false }];
const rows = [
  { id: "north", name: "气温", privateNote: "楼顶" },
  { id: "south", name: "气温", privateNote: "楼下" },
  { id: "east", name: "风速", privateNote: "气温" },
];

describe("public widget data and form boundaries", () => {
  it("filters only visible columns and keeps same-name selection bound to the original record across sorting", () => {
    const first = tableView({ rows, columns }, "气温");
    const selected = changeSelection([], first.rows[0].id, true);
    const next = tableView({ rows: [...rows].reverse(), columns }, "气温");
    expect(next.rows.map(row => row.id)).toEqual(["south", "north"]);
    expect(next.rows.filter(row => selected.includes(row.id))).toEqual([{ id: "north", cells: ["气温"] }]);
    expect(tableView({ rows, columns }, "楼顶").rows).toHaveLength(0);
  });

  it("rejects ambiguous or missing selectable IDs before filtering, even for a hidden duplicate", () => {
    const config = { rows: [{ key: 0, name: "A" }, { key: 0, name: "B" }], columns };
    expect(tableView({ ...config, rowKey: "key" }, "A").error).toMatch(/rowKey/);
    expect(tableView(config, "").error).toMatch(/rowKey/);
    expect(tableView({ ...config, selectable: false }, "").rows).toHaveLength(2);
    expect(tableView({ ...config, rowKey: row => row.name }, "").rows.map(row => row.id)).toEqual(["A", "B"]);
  });

  it("retains numeric zero IDs and values, excludes undeclared columns and prevents duplicate column rendering", () => {
    const config = { rows: [{ id: 0, value: 0, secret: "sensitive" }], columns: [{ key: "value", label: "读数" }] };
    expect(tableView(config, "").rows).toEqual([{ id: 0, cells: ["0"] }]);
    expect(tableView({ ...config, columns: [...config.columns, ...config.columns] }, "").error).toContain("列");
  });

  it("submits only current enabled fields and discards retired select options", () => {
    const fields: react.FormField[] = [
      { id: "q", label: "名称" },
      { id: "meter", label: "表号", disabled: true },
      { id: "group", label: "分组", type: "select", options: [{ label: "B", value: "B" }] },
    ];
    const draft = { q: "风机", meter: "旧编号", removed: "旧字段", group: "A" };
    expect(formValues(fields, draft)).toEqual({ q: "风机", group: "" });
    expect(formValues(fields, { ...draft, group: "B" })).toEqual({ q: "风机", group: "B" });
    expect(fieldError([fields[0], fields[0]])).toContain("唯一");
    expect(fieldError([{ id: "__proto__", label: "invalid" }])).toContain("标识");
    expect(fieldError([{ id: "group", label: "无选项", type: "select" }])).toContain("选项");
  });

  it("bridges old presets and stores drafts by instance without making form inputs part of page configuration", () => {
    const engine = new CustomizationEngine(createDemoPage(), createRegistry(), { dataSources: demoSources });
    const onSubmit = vi.fn(), onSelectionChange = vi.fn();
    const table = engine.getSnapshot().nodes.find(node => node.type === "table")!;
    const form = engine.getSnapshot().nodes.find(node => node.type === "form")!;
    const input = { node: table, engine, data: demoData["demo-table"] };
    expect(tableView(tableProps(input, {}), "").error).toBe("");
    const custom = tableProps({ ...input, data: rows }, { onSelectionChange });
    const view = tableView(custom, "气温");
    expect(view.rows.map(row => row.id)).toEqual(["north", "south"]);
    custom.onSelectionChange?.(["south"]);
    expect(onSelectionChange).toHaveBeenCalledWith(["south"], table.id);
    const formInput = { node: form, engine };
    filterProps(formInput, {}).onValuesChange?.({ name: "保留草稿" });
    const fields = filterProps(formInput, { onSubmit });
    expect(fields.values).toEqual({ name: "保留草稿" });
    fields.onSubmit?.(fields.values!);
    expect(onSubmit).toHaveBeenCalledWith({ name: "保留草稿" }, form.id);
    expect(JSON.stringify(engine.getContext())).not.toContain("保留草稿");
    expect(engine.getSnapshot().revision).toBe(0);
    engine.dispose();
  });
});

describe("React and Vue widget parity", () => {
  it("renders host data safely with stable accessible labels, no demo text and no hidden field content", async () => {
    const props = { title: "监测点", columns, rows, theme: "dark" as const };
    const outputs = [
      renderReact(createElement(react.DataTable, props)),
      await renderVue(createSSRApp({ render: () => h(vue.DataTable, props) })),
    ];
    for (const html of outputs) {
      expect(html).toContain("监测点");
      expect(html).toContain('data-vc-theme="dark"');
      expect(html).toContain("选择记录 north");
      expect(html).toContain("选择记录 south");
      expect(html).toContain("筛选记录");
      expect(html).not.toMatch(/示例|楼顶|楼下/);
    }
  });

  it("escapes text and gives request states precedence over stale children", async () => {
    const text = "<em>只读内容</em>";
    const error = { title: "数据源", status: "error" as const, message: "连接失败", onRetry: () => {} };
    const outputs = [
      renderReact(createElement(react.TextBlock, { text })),
      await renderVue(createSSRApp({ render: () => h(vue.TextBlock, { text }) })),
    ];
    for (const html of outputs) {
      expect(html).toContain("&lt;em&gt;");
      expect(html).not.toContain("<em>");
    }
    for (const html of [
      renderReact(createElement(react.WidgetFrame, error, "过期内容")),
      await renderVue(createSSRApp({ render: () => h(vue.WidgetFrame, error, () => "过期内容") })),
    ]) {
      expect(html).toMatch(/role="alert".*连接失败.*重试/);
      expect(html).not.toContain("过期内容");
    }
  });

  it("renders actual preset widgets in both Canvas consumers without a DOM surface or stub renderer", async () => {
    const engine = new CustomizationEngine(createDemoPage(), createRegistry(), { dataSources: demoSources });
    const props = { engine, getData: (id: string) => demoData[id] };
    const outputs = [
      renderReact(createElement(ReactCanvas, { ...props, renderers: react.renderers })),
      await renderVue(createSSRApp({ render: () => h(VueCanvas, { ...props, renderers: vue.renderers }) })),
    ];
    for (const html of outputs) {
      expect(html).toContain('aria-label="项目列表筛选"');
      expect(html).toContain("示例项目 A");
      expect(html).toContain('aria-label="视图名称"');
      expect(html).toContain('role="img"');
      expect(html).not.toContain("未安装组件");
    }
    engine.dispose();
  });
});
