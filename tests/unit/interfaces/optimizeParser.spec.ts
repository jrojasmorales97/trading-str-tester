import { describe, expect, it } from "vitest";
import * as optimizeCommand from "../../../src/interfaces/cli/commands/optimize.js";

type FutureOptimizeParsers = typeof optimizeCommand & {
  parseWorkerCount: (value: number | undefined) => number | undefined;
  parseParallelMode: (options: { workers?: number; noParallel?: boolean }) => {
    workers?: number;
    parallel: boolean;
  };
  parseHeatmapAxes: (options: {
    heatmapX?: string;
    heatmapY?: string;
  }) => {
    heatmapX?: string;
    heatmapY?: string;
  };
  parseHeatmapSlices: (value: number | undefined) => number;
};

const {
  parseGridSpecs,
  parseOptimizationMetric,
  parseParamSpecs,
  parseWorkerCount,
  parseParallelMode,
  parseHeatmapAxes,
  parseHeatmapSlices
} = optimizeCommand as FutureOptimizeParsers;

describe("optimize CLI parsers", () => {
  it("parsea grids con claves kebab-case a camelCase", () => {
    expect(parseGridSpecs(["tp-pct=0.2,0.25", "enable-longs=true,false"])).toEqual({
      tpPct: [0.2, 0.25],
      enableLongs: [true, false]
    });
  });

  it("acepta valores separados por espacios para compatibilidad con PowerShell", () => {
    expect(parseGridSpecs(["tp-pct=0.2 0.25"])).toEqual({
      tpPct: [0.2, 0.25]
    });
  });

  it("parsea parametros fijos", () => {
    expect(parseParamSpecs(["commission-rate=0.0004", "symbol-mode=maker"])).toEqual({
      commissionRate: 0.0004,
      symbolMode: "maker"
    });
  });

  it("acepta metricas robust-score en kebab-case y camelCase", () => {
    expect(parseOptimizationMetric("robust-score")).toBe("robustScore");
    expect(parseOptimizationMetric("robustScore")).toBe("robustScore");
  });

  it("mantiene aliases existentes", () => {
    expect(parseOptimizationMetric("score")).toBe("score");
    expect(parseOptimizationMetric("profit-factor")).toBe("profitFactor");
    expect(parseOptimizationMetric("return")).toBe("totalReturnPct");
    expect(parseOptimizationMetric("drawdown")).toBe("maxDrawdownPct");
  });

  it("mantiene el error para metricas desconocidas", () => {
    expect(() => parseOptimizationMetric("unknown-metric")).toThrow(
      "Metrica de orden no soportada"
    );
  });

  it("valida --workers como entero positivo y mantiene 1 como serial explicito", () => {
    expect(parseWorkerCount(1)).toBe(1);
    expect(parseWorkerCount(4)).toBe(4);
    expect(() => parseWorkerCount(0)).toThrow("workers debe ser un entero positivo.");
    expect(() => parseWorkerCount(-2)).toThrow("workers debe ser un entero positivo.");
    expect(() => parseWorkerCount(1.5)).toThrow("workers debe ser un entero positivo.");
  });

  it("permite forzar modo serial con --no-parallel y con --workers 1", () => {
    expect(parseParallelMode({ noParallel: true, workers: 8 })).toEqual({
      workers: 1,
      parallel: false
    });
    expect(parseParallelMode({ workers: 1 })).toEqual({
      workers: 1,
      parallel: false
    });
    expect(parseParallelMode({ workers: 4 })).toEqual({
      workers: 4,
      parallel: true
    });
  });

  it("normaliza --heatmap-x y --heatmap-y y exige ambos ejes juntos", () => {
    expect(parseHeatmapAxes({ heatmapX: "tp-pct", heatmapY: "sl-pct" })).toEqual({
      heatmapX: "tpPct",
      heatmapY: "slPct"
    });

    expect(() => parseHeatmapAxes({ heatmapX: "tp-pct" })).toThrow(
      "heatmap-x y heatmap-y deben usarse juntos."
    );
    expect(() => parseHeatmapAxes({ heatmapY: "sl-pct" })).toThrow(
      "heatmap-x y heatmap-y deben usarse juntos."
    );
  });

  it("usa 3 slices por defecto y valida --heatmap-slices como entero positivo", () => {
    expect(parseHeatmapSlices(undefined)).toBe(3);
    expect(parseHeatmapSlices(2)).toBe(2);
    expect(() => parseHeatmapSlices(0)).toThrow(
      "heatmap-slices debe ser un entero positivo."
    );
    expect(() => parseHeatmapSlices(-1)).toThrow(
      "heatmap-slices debe ser un entero positivo."
    );
    expect(() => parseHeatmapSlices(2.5)).toThrow(
      "heatmap-slices debe ser un entero positivo."
    );
  });
});
