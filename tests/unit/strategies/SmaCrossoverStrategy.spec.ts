import { describe, expect, it } from "vitest";
import { SmaCrossoverStrategy } from "../../../src/infrastructure/strategies/SmaCrossoverStrategy.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";

function buildCandles(closes: number[]): Candle[] {
  return closes.map((close, idx) => ({
    timestamp: new Date(2024, 0, idx + 1),
    open: close,
    high: close,
    low: close,
    close,
    volume: 100
  }));
}

describe("SmaCrossoverStrategy", () => {
  it("genera senal de compra cuando cruza al alza", () => {
    const candles = buildCandles([
      10, 10, 10, 10, 10, 10, 10, 10, 10, 10,
      10, 10, 10, 10, 10, 10, 10, 12, 14, 16,
      18, 20, 22, 24, 26, 28, 30, 32, 34, 36,
      38, 40, 42, 44, 46, 48, 50, 52, 54, 56
    ]);

    const strategy = new SmaCrossoverStrategy(3, 8);
    const signals = strategy.generateSignals(candles);

    expect(signals.some((signal) => signal.action === "buy")).toBe(true);
  });

  it("expone series visuales de SMA alineadas con velas", () => {
    const candles = buildCandles(Array.from({ length: 40 }, (_, idx) => 100 + idx));
    const strategy = new SmaCrossoverStrategy(5, 10);

    const visual = strategy.generateVisualData(candles);

    expect(visual.indicatorSeries).toHaveLength(2);
    expect(visual.indicatorSeries[0]?.values.length).toBe(candles.length);
    expect(visual.indicatorSeries[1]?.values.length).toBe(candles.length);
  });

  it("falla si shortWindow es mayor o igual que longWindow", () => {
    expect(() => new SmaCrossoverStrategy(20, 20)).toThrowError();
  });
});
