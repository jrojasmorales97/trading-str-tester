import { describe, expect, it } from "vitest";
import { BacktestRequestSchema } from "../../../src/shared/validation/backtestInput.js";

const validBase = {
  symbol: "BTC-USD",
  period: "6mo",
  interval: "1d" as const,
  strategy: "sma-crossover" as const
};

describe("BacktestRequestSchema", () => {
  it("valida una request minima", () => {
    expect(() => BacktestRequestSchema.parse(validBase)).not.toThrow();
  });

  it("valida con SL y TP validos", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      stopLossStrategy: "fixed-pct",
      stopLossParams: { percent: 2 },
      takeProfitStrategy: "fixed-pct",
      takeProfitParams: { percent: 5 }
    });

    expect(result.stopLossStrategy).toBe("fixed-pct");
    expect(result.takeProfitStrategy).toBe("fixed-pct");
  });

  it("rechaza stop loss fixed-pct sin porcentaje", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        stopLossStrategy: "fixed-pct"
      })
    ).toThrow();
  });

  it("rechaza stop loss fixed-pct con porcentaje 0", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        stopLossStrategy: "fixed-pct",
        stopLossParams: { percent: 0 }
      })
    ).toThrow();
  });

  it("rechaza take profit fixed-pct sin porcentaje", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        takeProfitStrategy: "fixed-pct"
      })
    ).toThrow();
  });

  it("rechaza take profit fixed-pct con porcentaje negativo", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        takeProfitStrategy: "fixed-pct",
        takeProfitParams: { percent: -3 }
      })
    ).toThrow();
  });

  it("rechaza estrategia de SL no soportada", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        stopLossStrategy: "trailing-pct"
      })
    ).toThrow();
  });

  it("rechaza estrategia de TP no soportada", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        takeProfitStrategy: "volatility-tp"
      })
    ).toThrow();
  });

  it("rechaza intervalo no soportado", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        interval: "2h"
      })
    ).toThrow();
  });

  it("acepta rsi-ema como estrategia valida", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      strategy: "rsi-ema",
      strategyParams: { emaPeriod: 20, rsiPeriod: 14, oversold: 30, overbought: 70 }
    });

    expect(result.strategy).toBe("rsi-ema");
  });

  it("acepta break-reentry-h4-range como estrategia valida", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      strategy: "break-reentry-h4-range"
    });

    expect(result.strategy).toBe("break-reentry-h4-range");
  });

  it("acepta params ATR de break-reentry-h4-range", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      strategy: "break-reentry-h4-range",
      strategyParams: {
        minBreakoutAtr: 0.2,
        stopBufferAtr: 0.15,
        atrPeriod: 14
      }
    });

    expect(result.strategyParams?.minBreakoutAtr).toBe(0.2);
    expect(result.strategyParams?.stopBufferAtr).toBe(0.15);
    expect(result.strategyParams?.atrPeriod).toBe(14);
  });

  it("rechaza minBreakoutAtr negativo", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        strategy: "break-reentry-h4-range",
        strategyParams: { minBreakoutAtr: -0.1 }
      })
    ).toThrow();
  });

  it("rechaza stopBufferAtr negativo", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        strategy: "break-reentry-h4-range",
        strategyParams: { stopBufferAtr: -0.1 }
      })
    ).toThrow();
  });

  it("rechaza atrPeriod no entero", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        strategy: "break-reentry-h4-range",
        strategyParams: { atrPeriod: 14.5 }
      })
    ).toThrow();
  });
});
