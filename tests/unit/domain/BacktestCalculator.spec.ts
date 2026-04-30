import { describe, expect, it } from "vitest";
import { BacktestCalculator } from "../../../src/domain/services/BacktestCalculator.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import type { StrategySignal } from "../../../src/domain/strategies/IStrategy.js";

function candlesFrom(values: number[]): Candle[] {
  return values.map((v, i) => ({
    timestamp: new Date(2024, 0, i + 1),
    open: v,
    high: v,
    low: v,
    close: v,
    volume: 100
  }));
}

describe("BacktestCalculator", () => {
  it("calcula metricas con una operacion ganadora", () => {
    const calculator = new BacktestCalculator(1000, 0);
    const candles = candlesFrom([100, 105, 110, 120]);
    const signals: StrategySignal[] = [
      { index: 1, action: "buy" },
      { index: 3, action: "sell" }
    ];

    const result = calculator.run(candles, signals);

    expect(result.trades).toHaveLength(1);
    expect(result.metrics.finalCapital).toBe(1142.86);
    expect(result.metrics.totalTrades).toBe(1);
    expect(result.metrics.winRatePct).toBe(100);
  });

  it("cierra posicion abierta al final", () => {
    const calculator = new BacktestCalculator(1000, 0);
    const candles = candlesFrom([100, 100, 120]);
    const signals: StrategySignal[] = [{ index: 1, action: "buy" }];

    const result = calculator.run(candles, signals);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].exitPrice).toBe(120);
  });
});
