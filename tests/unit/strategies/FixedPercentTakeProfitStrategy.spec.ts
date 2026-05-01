import { describe, expect, it } from "vitest";
import { FixedPercentTakeProfitStrategy } from "../../../src/infrastructure/strategies/FixedPercentTakeProfitStrategy.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";

function buildCandle(overrides: Partial<Candle> = {}): Candle {
  return {
    timestamp: new Date(2024, 0, 1),
    open: 100,
    high: 105,
    low: 99,
    close: 100,
    volume: 100,
    ...overrides
  };
}

describe("FixedPercentTakeProfitStrategy", () => {
  it("dispara salida cuando el high toca el precio objetivo", () => {
    const strategy = new FixedPercentTakeProfitStrategy(5);

    const exit = strategy.evaluate({
      position: {
        side: "long",
        entryPrice: 100,
        entryTime: new Date(2024, 0, 1)
      },
      candle: buildCandle({ high: 105.5 })
    });

    expect(exit).toEqual({
      exitPrice: 105,
      exitType: "take-profit"
    });
  });

  it("no dispara salida si el take profit no fue tocado", () => {
    const strategy = new FixedPercentTakeProfitStrategy(5);

    const exit = strategy.evaluate({
      position: {
        side: "long",
        entryPrice: 100,
        entryTime: new Date(2024, 0, 1)
      },
      candle: buildCandle({ high: 104.5 })
    });

    expect(exit).toBeNull();
  });

  it("dispara salida en short cuando el low toca el objetivo", () => {
    const strategy = new FixedPercentTakeProfitStrategy(5);

    const exit = strategy.evaluate({
      position: {
        side: "short",
        entryPrice: 100,
        entryTime: new Date(2024, 0, 1)
      },
      candle: buildCandle({ low: 94.8 })
    });

    expect(exit).toEqual({
      exitPrice: 95,
      exitType: "take-profit"
    });
  });

  it("falla si el porcentaje no es positivo", () => {
    expect(() => new FixedPercentTakeProfitStrategy(0)).toThrowError(/mayor que 0/i);
  });
});
