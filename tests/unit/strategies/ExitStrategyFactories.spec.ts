import { describe, expect, it } from "vitest";
import { StopLossStrategyFactory } from "../../../src/infrastructure/strategies/StopLossStrategyFactory.js";
import { StrategyFactory } from "../../../src/infrastructure/strategies/StrategyFactory.js";
import { TakeProfitStrategyFactory } from "../../../src/infrastructure/strategies/TakeProfitStrategyFactory.js";

describe("Exit strategy factories", () => {
  it("crea la estrategia fixed-pct de stop loss", () => {
    const factory = new StopLossStrategyFactory();
    const strategy = factory.create("fixed-pct", { percent: 2 });

    expect(strategy.name).toBe("fixed-pct");
    expect(factory.supportedStrategies()).toEqual(["fixed-pct"]);
  });

  it("crea la estrategia fixed-pct de stop loss con defaults", () => {
    const factory = new StopLossStrategyFactory();
    const strategy = factory.create("fixed-pct");

    expect(strategy.name).toBe("fixed-pct");
  });

  it("crea la estrategia fixed-pct de take profit", () => {
    const factory = new TakeProfitStrategyFactory();
    const strategy = factory.create("fixed-pct", { percent: 5 });

    expect(strategy.name).toBe("fixed-pct");
    expect(factory.supportedStrategies()).toEqual(["fixed-pct"]);
  });

  it("crea la estrategia fixed-pct de take profit con defaults", () => {
    const factory = new TakeProfitStrategyFactory();
    const strategy = factory.create("fixed-pct");

    expect(strategy.name).toBe("fixed-pct");
  });

  it("falla cuando la estrategia de salida no esta soportada", () => {
    const slFactory = new StopLossStrategyFactory();
    const tpFactory = new TakeProfitStrategyFactory();

    expect(() => slFactory.create("unknown")).toThrowError(/no soportada/i);
    expect(() => tpFactory.create("unknown")).toThrowError(/no soportada/i);
  });
});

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

  it("falla con estrategia de entrada no soportada", () => {
    const factory = new StrategyFactory();

    expect(() => factory.create("rsi-crossover")).toThrowError(/no soportada/i);
  });
});
