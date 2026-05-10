import { describe, expect, it } from "vitest";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import { FractalEmaTrendStrategy } from "../../../src/infrastructure/strategies/FractalEmaTrendStrategy.js";

function buildCandles(length: number, startClose: number, step: number): Candle[] {
  return Array.from({ length }, (_, index) => {
    const close = startClose + step * index;
    return {
      timestamp: new Date(Date.UTC(2024, 0, 1, 0, index, 0)),
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1000
    };
  });
}

function withPivotLow(candles: Candle[], pivotIndex: number): Candle[] {
  const output = candles.map((candle) => ({ ...candle }));
  const pivot = output[pivotIndex];
  if (!pivot) {
    throw new Error("Pivot index invalido para fixture de low.");
  }

  output[pivotIndex] = {
    ...pivot,
    low: pivot.low - 5
  };

  return output;
}

function withPivotHigh(candles: Candle[], pivotIndex: number): Candle[] {
  const output = candles.map((candle) => ({ ...candle }));
  const pivot = output[pivotIndex];
  if (!pivot) {
    throw new Error("Pivot index invalido para fixture de high.");
  }

  output[pivotIndex] = {
    ...pivot,
    high: pivot.high + 5
  };

  return output;
}

describe("FractalEmaTrendStrategy", () => {
  it("genera BUY cuando confirma pivot low y EMA20 > EMA50 > EMA100", () => {
    const strategy = new FractalEmaTrendStrategy();
    const pivotIndex = 110;
    const candles = withPivotLow(buildCandles(130, 100, 0.5), pivotIndex);

    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: pivotIndex + 2,
      action: "buy",
      entrySide: "long"
    });
  });

  it("genera SELL short cuando confirma pivot high y EMA20 < EMA50 < EMA100", () => {
    const strategy = new FractalEmaTrendStrategy();
    const pivotIndex = 110;
    const candles = withPivotHigh(buildCandles(130, 200, -0.5), pivotIndex);

    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: pivotIndex + 2,
      action: "sell",
      entrySide: "short"
    });
  });

  it("no genera senal si hay fractal pero las EMAs no estan alineadas", () => {
    const strategy = new FractalEmaTrendStrategy();
    const pivotIndex = 80;
    const candles = withPivotLow(buildCandles(120, 100, 0), pivotIndex);

    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(0);
  });

  it("no genera senales con datos insuficientes para EMA 100", () => {
    const strategy = new FractalEmaTrendStrategy();
    const pivotIndex = 40;
    const candles = withPivotLow(buildCandles(80, 100, 0.5), pivotIndex);

    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(0);
  });

  it("expone 5 series visuales alineadas con las velas", () => {
    const strategy = new FractalEmaTrendStrategy();
    const candles = withPivotLow(buildCandles(130, 100, 0.5), 110);

    const visual = strategy.generateVisualData(candles);

    expect(visual.indicatorSeries).toHaveLength(5);
    expect(visual.indicatorSeries.map((series) => series.key)).toEqual([
      "ema-20",
      "ema-50",
      "ema-100",
      "fractal-high",
      "fractal-low"
    ]);
    visual.indicatorSeries.forEach((series) => {
      expect(series.values).toHaveLength(candles.length);
      expect(series.panel).toBe("price");
    });
  });
});
