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

  it("valida con strategyParams", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      strategyParams: { shortWindow: 10, longWindow: 30 }
    });

    expect(result.strategyParams).toEqual({ shortWindow: 10, longWindow: 30 });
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

  it("acepta fractal-ema-trend como estrategia valida", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      strategy: "fractal-ema-trend"
    });

    expect(result.strategy).toBe("fractal-ema-trend");
  });

  it("acepta vwap-maker-mean-reversion como estrategia valida", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      strategy: "vwap-maker-mean-reversion",
      strategyParams: { commissionRate: 0.0004, entryOffsetPct: 0.05 }
    });

    expect(result.strategy).toBe("vwap-maker-mean-reversion");
  });

  it("acepta mtf-maker-pullback-scalper como estrategia valida", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      strategy: "mtf-maker-pullback-scalper",
      strategyParams: { htfTf: "15m", mtfTf: "5m", tpPct: 0.3 }
    });

    expect(result.strategy).toBe("mtf-maker-pullback-scalper");
  });

  it("acepta from/to sin period", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      period: undefined,
      from: "2025-11-12",
      to: "2026-05-11"
    });

    expect(result.from).toBe("2025-11-12");
    expect(result.to).toBe("2026-05-11");
  });

  it("rechaza from/to incompletos", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        period: undefined,
        from: "2025-11-12"
      })
    ).toThrow();
  });

  it("rechaza from posterior a to", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        period: undefined,
        from: "2026-05-12",
        to: "2026-05-11"
      })
    ).toThrow();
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

  it("acepta configuracion hmm valida", () => {
    const result = BacktestRequestSchema.parse({
      ...validBase,
      hmmRegimeFile: "./regimes.csv",
      hmmTimeframe: "15m",
      hmmExploration: true,
      hmmAllowedRegimes: [0, 2],
      hmmMinimumRegimeConfidence: 0.65
    });

    expect(result.hmmAllowedRegimes).toEqual([0, 2]);
  });

  it("rechaza hmmMinimumRegimeConfidence fuera de rango", () => {
    expect(() =>
      BacktestRequestSchema.parse({
        ...validBase,
        hmmMinimumRegimeConfidence: 1.5
      })
    ).toThrow();
  });
});
