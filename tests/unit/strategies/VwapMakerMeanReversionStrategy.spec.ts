import { describe, expect, it } from "vitest";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import {
  VwapMakerMeanReversionStrategy,
  type VwapMakerMeanReversionOptions
} from "../../../src/infrastructure/strategies/VwapMakerMeanReversionStrategy.js";

const TEST_OPTIONS: VwapMakerMeanReversionOptions = {
  bandLength: 80,
  bandMult: 1.5,
  rsiLength: 7,
  rsiLow: 35,
  rsiHigh: 65,
  tpPct: 0.25,
  slPct: 1.0,
  minDistancePct: 0.02,
  entryProximityPct: 0.05,
  entryOffsetPct: 0.05,
  entryOffsetTicks: 0,
  tickSize: 0,
  orderExpiryBars: 2,
  atrLength: 14,
  minAtrPct: 0,
  maxAtrPct: 2,
  cooldownBars: 2,
  maxHoldBars: 30,
  commissionRate: 0.0004,
  enableLongs: true,
  enableShorts: true,
  enableTrendFilter: false,
  trendFilterTimeframe: "5m",
  trendFilterEmaLength: 200,
  trendFilterMode: "shorts-below-ema"
};

function candle(
  close: number,
  opts: Partial<{ open: number; high: number; low: number; volume: number }> = {},
  minute = 0
): Candle {
  const open = opts.open ?? close;
  return {
    timestamp: new Date(Date.UTC(2024, 0, 1, 0, minute, 0)),
    open,
    high: opts.high ?? Math.max(open, close),
    low: opts.low ?? Math.min(open, close),
    close,
    volume: opts.volume ?? 1000
  };
}

function baseCandles(): Candle[] {
  return Array.from({ length: 80 }, (_, index) =>
    candle(100, { high: 100, low: 100 }, index)
  );
}

describe("VwapMakerMeanReversionStrategy", () => {
  it("genera senal long cuando una limit buy pendiente es tocada", () => {
    const strategy = new VwapMakerMeanReversionStrategy(TEST_OPTIONS);
    const candles = [
      ...baseCandles(),
      candle(99.96, { open: 100, high: 100, low: 99.96 }, 80),
      candle(99.98, { open: 99.96, high: 100, low: 99.93 }, 81),
      candle(100, { high: 100, low: 100 }, 82)
    ];

    const signals = strategy.generateSignals(candles);

    expect(signals.length).toBeGreaterThanOrEqual(1);
    expect(signals[0]).toMatchObject({
      index: 81,
      action: "buy",
      entrySide: "long",
      commissionRate: 0.0004
    });
    expect(signals[0]?.entryPrice).toBeLessThan(99.98);
    expect(signals[0]?.takeProfitPrice).toBeGreaterThan(signals[0]?.entryPrice ?? 0);
    expect(signals[0]?.stopLossPrice).toBeLessThan(signals[0]?.entryPrice ?? 0);
  });

  it("genera senal short cuando una limit sell pendiente es tocada", () => {
    const strategy = new VwapMakerMeanReversionStrategy(TEST_OPTIONS);
    const candles = [
      ...baseCandles(),
      candle(100.04, { open: 100, high: 100.04, low: 100 }, 80),
      candle(100.02, { open: 100.04, high: 100.07, low: 100 }, 81),
      candle(100, { high: 100, low: 100 }, 82)
    ];

    const signals = strategy.generateSignals(candles);

    expect(signals.length).toBeGreaterThanOrEqual(1);
    expect(signals[0]).toMatchObject({
      index: 81,
      action: "sell",
      entrySide: "short",
      commissionRate: 0.0004
    });
    expect(signals[0]?.entryPrice).toBeGreaterThan(100.02);
    expect(signals[0]?.takeProfitPrice).toBeLessThan(signals[0]?.entryPrice ?? 0);
    expect(signals[0]?.stopLossPrice).toBeGreaterThan(signals[0]?.entryPrice ?? 0);
  });

  it("expone series visuales alineadas", () => {
    const strategy = new VwapMakerMeanReversionStrategy(TEST_OPTIONS);
    const candles = [...baseCandles(), candle(99, { high: 100, low: 99 }, 80)];

    const visual = strategy.generateVisualData(candles);

    expect(visual.indicatorSeries.map((series) => series.key)).toEqual([
      "vwap",
      "vwap-upper-band",
      "vwap-lower-band",
      "pending-long-limit",
      "pending-short-limit",
      "rsi"
    ]);
    visual.indicatorSeries.forEach((series) => {
      expect(series.values).toHaveLength(candles.length);
    });
  });

  it("bloquea shorts cuando el filtro HTF esta activo", () => {
    const strategy = new VwapMakerMeanReversionStrategy({
      ...TEST_OPTIONS,
      enableTrendFilter: true,
      trendFilterTimeframe: "5m",
      trendFilterEmaLength: 2
    });
    const candles = [
      ...baseCandles(),
      candle(100.04, { open: 100, high: 100.04, low: 100 }, 80),
      candle(100.02, { open: 100.04, high: 100.07, low: 100 }, 81),
      candle(100, { high: 100, low: 100 }, 82)
    ];

    const visual = strategy.generateVisualData(candles);

    expect(visual.signals).toHaveLength(0);
    expect(visual.diagnostics?.trendFilter?.stats).toMatchObject({
      totalShortSignals: 1,
      blockedShortSignals: 1,
      allowedShortSignals: 0,
      executedTradesWithFilter: 0
    });
  });
});
