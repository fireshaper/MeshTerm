import type { SeriesDTO } from "@meshterm/shared";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChartTokens } from "./chart-tokens.js";
import {
  ChartSyncContext,
  createChartSync,
  UPlotChart,
  type ChartSpec,
  type ChartSync,
} from "./UPlotChart.js";

/** Just the x scale of uPlot: jsdom has no canvas to draw on. */
vi.mock("uplot", () => ({
  default: class {
    static paths = {};
    scales: Record<string, { min: number | null; max: number | null }> = {
      x: { min: null, max: null },
    };
    setScale(key: string, range: { min: number; max: number }) {
      this.scales[key] = range;
    }
    setData() {
      // Nothing to draw.
    }
    setSize() {
      // Nothing to draw.
    }
    destroy() {
      // Nothing to free.
    }
  },
}));

const spec: ChartSpec = {
  id: "voltage",
  title: "Voltage",
  lines: [{ name: "voltage", label: "Voltage", color: 0, format: String }],
};
const tokens = { series: [], dashes: [] } as unknown as ChartTokens;
const dto = (from: number, to: number): SeriesDTO => ({
  kind: "device",
  from,
  to,
  bucketMs: 0,
  t: [to - 1],
  count: [1],
  series: { voltage: { avg: [4] } },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const chart = (sync: ChartSync, data: SeriesDTO) => (
  <ChartSyncContext.Provider value={sync}>
    <UPlotChart dto={data} spec={spec} tokens={tokens} label="Voltage" />
  </ChartSyncContext.Provider>
);
const view = (sync: ChartSync) => [...sync.charts][0]?.scales.x;

it("live data moves the range on, so the newest report stays in view", () => {
  const sync = createChartSync("k", 0, 100_000);
  const { rerender } = render(chart(sync, dto(0, 100_000)));
  expect(view(sync)).toEqual({ min: 0, max: 100_000 });
  rerender(chart(sync, dto(30_000, 130_000)));
  vi.advanceTimersByTime(1_100);
  expect(view(sync)).toEqual({ min: 30_000, max: 130_000 });
});

it("a zoomed view stays put, but resetting it goes to the new range", () => {
  const sync = createChartSync("k", 0, 100_000);
  const { rerender } = render(chart(sync, dto(0, 100_000)));
  for (const u of sync.charts) u.setScale("x", { min: 40_000, max: 60_000 });
  rerender(chart(sync, dto(30_000, 130_000)));
  vi.advanceTimersByTime(1_100);
  expect(view(sync)).toEqual({ min: 40_000, max: 60_000 });
  expect([sync.from, sync.to]).toEqual([30_000, 130_000]);
});
