import { describe, expect, it } from "vitest";
import { StrategyFactory } from "../../../src/infrastructure/strategies/StrategyFactory.js";

describe("StrategyFactory", () => {
  it("crea sma-crossover con parametros", () => {
    const factory = new StrategyFactory();
    const strategy = factory.create("sma-crossover", { shortWindow: 5, longWindow: 20 });

    expect(strategy.name).toBe("sma-crossover");
    expect(factory.supportedStrategies()).toContain("sma-crossover");
  });

  it("crea sma-crossover con defaults cuando no hay parametros", () => {
    const factory = new StrategyFactory();
    const strategy = factory.create("sma-crossover");

    expect(strategy.name).toBe("sma-crossover");
  });

  it("crea rsi-ema con parametros", () => {
    const factory = new StrategyFactory();
    const strategy = factory.create("rsi-ema", { emaPeriod: 20, rsiPeriod: 14, oversold: 30, overbought: 70 });

    expect(strategy.name).toBe("rsi-ema");
    expect(factory.supportedStrategies()).toContain("rsi-ema");
  });

  it("crea rsi-ema con defaults cuando no hay parametros", () => {
    const factory = new StrategyFactory();
    const strategy = factory.create("rsi-ema");

    expect(strategy.name).toBe("rsi-ema");
  });

  it("crea break-reentry-h4-range", () => {
    const factory = new StrategyFactory();
    const strategy = factory.create("break-reentry-h4-range");

    expect(strategy.name).toBe("break-reentry-h4-range");
    expect(factory.supportedStrategies()).toContain("break-reentry-h4-range");
  });

  it("crea liquidity-sweep con defaults", () => {
    const factory = new StrategyFactory();
    const strategy = factory.create("liquidity-sweep");

    expect(strategy.name).toBe("liquidity-sweep");
    expect(factory.supportedStrategies()).toContain("liquidity-sweep");
  });

  it("crea liquidity-sweep con parametros personalizados", () => {
    const factory = new StrategyFactory();
    const strategy = factory.create("liquidity-sweep", {
      pivotLookback: 10,
      atrLen: 7,
      atrMultSL: 1.5,
      useVolumeFilter: 0,
      useStructure: 0,
      useWickFilter: 0,
      volFilter: 0.8,
      wickRatioMin: 2.0
    });

    expect(strategy.name).toBe("liquidity-sweep");
  });

  it("falla con estrategia de entrada no soportada", () => {
    const factory = new StrategyFactory();

    expect(() => factory.create("rsi-crossover")).toThrowError(/no soportada/i);
  });
});
