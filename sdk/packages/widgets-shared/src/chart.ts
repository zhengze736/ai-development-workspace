import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { TrendChartProps } from "./types";

export function mountTrend(element: HTMLElement, initial: TrendChartProps) {
  echarts.use([BarChart, LineChart, GridComponent, TooltipComponent, CanvasRenderer]);
  let instance: ReturnType<typeof echarts.init> | undefined;
  let props = initial;
  let palette = "";

  function draw(force = false) {
    if (!element.clientWidth || !element.clientHeight) return;
    const css = getComputedStyle(element);
    const token = (name: string) => css.getPropertyValue(name).trim();
    const series = token("--vc-chart-series") || token("--vc-accent") || token("--vc-default-accent") || "#2360b8";
    const axis = props.axisColor || token("--vc-muted") || token("--vc-default-muted") || "#52627a";
    const grid = token("--vc-border") || token("--vc-default-border") || "#dce3ed";
    const nextPalette = JSON.stringify([series, axis, grid, css.fontFamily]);
    if (instance && !force && palette === nextPalette) return;
    palette = nextPalette;
    instance ??= echarts.init(element);
    const axisLabel = { color: axis, fontSize: props.axisFontSize || 12, fontFamily: css.fontFamily };
    const line = props.chartType !== "bar";
    instance.setOption({
      animation: false,
      grid: { left: 42, right: 20, top: 20, bottom: 34 },
      tooltip: { trigger: "axis", renderMode: "richText" },
      xAxis: {
        type: "category", data: props.points.map(point => point.label), axisLabel,
        axisTick: { show: false }, axisLine: { lineStyle: { color: grid } },
      },
      yAxis: {
        type: "value", axisLabel,
        splitLine: { show: props.showGrid !== false, lineStyle: { color: grid } },
      },
      series: [{
        type: line ? "line" : "bar",
        name: props.seriesName || props.title,
        data: props.points.map(point => point.value),
        itemStyle: { color: series },
        ...(line
          ? { smooth: true, symbolSize: 6, lineStyle: { width: 3 }, areaStyle: { color: series, opacity: 0.08 } }
          : { barMaxWidth: 28 }),
      }],
    }, { notMerge: true });
  }

  function resize() {
    if (!element.clientWidth || !element.clientHeight) return;
    instance?.resize();
    draw();
  }
  const dimensions = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
  dimensions?.observe(element);
  if (!dimensions) window.addEventListener("resize", resize);
  // A parent can replace its scoped CSS theme without changing chart data.
  const colors = new MutationObserver(() => draw());
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    colors.observe(node, { attributes: true, attributeFilter: ["class", "style", "data-vc-theme"] });
  }
  draw();
  return {
    update(next: TrendChartProps) {
      props = next;
      palette = "";
      draw(true);
    },
    dispose() {
      dimensions?.disconnect();
      if (!dimensions) window.removeEventListener("resize", resize);
      colors.disconnect();
      instance?.dispose();
    },
  };
}
