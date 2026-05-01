import { describe, expect, it } from "vitest";
import { FixedPercentStopLossStrategy } from "../../../src/infrastructure/strategies/FixedPercentStopLossStrategy.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";

function buildCandle(overrides: Partial<Candle> = {}): Candle {
  return {
    timestamp: new Date(2024, 0, 1),
    open: 100,
    high: 102,
    low: 98,
    close: 100,
    volume: 100,
    ...overrides
  };
}

describe("FixedPercentStopLossStrategy", () => {
  it("dispara salida cuando el low toca el precio de stop", () => {
    const strategy = new FixedPercentStopLossStrategy(2);

    const exit = strategy.evaluate({
      position: {
        side: "long",
        entryPrice: 100,
        entryTime: new Date(2024, 0, 1)
      },
      candle: buildCandle({ low: 97.5 })
    });

    expect(exit).toEqual({
      exitPrice: 98,
      exitType: "stop-loss"
    });
  });

  it("no dispara salida si el stop no fue tocado", () => {
    const strategy = new FixedPercentStopLossStrategy(2);

    const exit = strategy.evaluate({
      position: {
        side: "long",
        entryPrice: 100,
        entryTime: new Date(2024, 0, 1)
      },
      candle: buildCandle({ low: 98.5 })
    });

    expect(exit).toBeNull();
  });

  it("dispara salida en short cuando el high toca el stop", () => {
    const strategy = new FixedPercentStopLossStrategy(2);

    const exit = strategy.evaluate({
      position: {
        side: "short",
        entryPrice: 100,
        entryTime: new Date(2024, 0, 1)
      },
      candle: buildCandle({ high: 102.1 })
    });

    expect(exit).toEqual({
      exitPrice: 102,
      exitType: "stop-loss"
    });
  });

  it("falla si el porcentaje no es positivo", () => {
    expect(() => new FixedPercentStopLossStrategy(0)).toThrowError(/mayor que 0/i);
  });
});
