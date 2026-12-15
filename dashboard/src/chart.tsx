import { useEffect, useRef } from "react";
import type { EChartsCoreOption } from "echarts/core";
import { INK } from "./viz.ts";

const lib = () => import("./echarts.ts").then((m) => m.default);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** ECharts on canvas. Tooltips are drawn on the canvas too (richText): no HTML from data, nothing the CSP has to allow. */
export function Chart({ option, height = 260, onClick, label }: { option: EChartsCoreOption; height?: number; onClick?: (p: any) => void; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const inst = useRef<any>(null);
  const click = useRef(onClick);
  click.current = onClick;
  const latest = useRef(option); // data may arrive before the library: init with the newest option, not the first
  latest.current = option;
  useEffect(() => {
    let alive = true, ro: ResizeObserver | undefined;
    lib().then((echarts) => {
      if (!alive || !el.current) return;
      inst.current = echarts.init(el.current, undefined, { renderer: "canvas" });
      inst.current.on("click", (p: any) => click.current?.(p));
      ro = new ResizeObserver(() => inst.current?.resize());
      ro.observe(el.current);
      inst.current.setOption(withDefaults(latest.current), true);
    });
    return () => { alive = false; ro?.disconnect(); inst.current?.dispose(); inst.current = null; };
  }, []);
  useEffect(() => {
    // New data: drop any hover highlight/blur left over from the click that caused it.
    inst.current?.dispatchAction({ type: "downplay" });
    inst.current?.setOption(withDefaults(option), true);
  }, [option]);
  return <div ref={el} role="img" aria-label={label} className={onClick ? "cursor-pointer" : undefined} style={{ height }} />;
}

const withDefaults = (o: any) => ({
  animation: !calm,
  textStyle: { fontFamily: "Nunito, system-ui, sans-serif", color: INK.secondary },
  ...o,
  tooltip: o.tooltip && { renderMode: "richText", backgroundColor: INK.surface, borderColor: INK.grid, borderWidth: 1, padding: [8, 12],
    textStyle: { color: INK.primary, fontSize: 12, fontWeight: 600 }, ...o.tooltip },
});
