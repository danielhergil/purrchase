// Only what the panel draws: loaded on demand (dynamic import), so login and Ajustes never download it.
import * as echarts from "echarts/core";
import { BarChart, HeatmapChart, LineChart, SunburstChart } from "echarts/charts";
import { CalendarComponent, DataZoomComponent, GridComponent, LegendComponent, MarkAreaComponent, TooltipComponent, VisualMapComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { LabelLayout } from "echarts/features";

echarts.use([BarChart, HeatmapChart, LineChart, SunburstChart, CalendarComponent, DataZoomComponent, GridComponent, LegendComponent,
  MarkAreaComponent, TooltipComponent, VisualMapComponent, CanvasRenderer, LabelLayout]);
export default echarts;
