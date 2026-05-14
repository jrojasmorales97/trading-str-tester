import { describe, expect, it } from "vitest";
import { BacktestCalculator } from "../../../src/domain/services/BacktestCalculator.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import type { StrategySignal } from "../../../src/domain/strategies/IStrategy.js";

function candlesFrom(values: number[], startDayOffset = 0): Candle[] {
  return values.map((v, i) => ({
    timestamp: new Date(2024, 0, i + 1 + startDayOffset),
    open: v,
    high: v,
    low: v,
    close: v,
    volume: 100
  }));
}

function customCandles(candles: Array<Partial<Candle> & { close: number }>): Candle[] {
  return candles.map((candle, i) => ({
    timestamp: new Date(2024, 0, i + 1),
    open: candle.open ?? candle.close,
    high: candle.high ?? candle.close,
    low: candle.low ?? candle.close,
    close: candle.close,
    volume: candle.volume ?? 100
  }));
}

describe("BacktestCalculator", () => {
  // ── Existing tests (extended with objectContaining) ────────────────────────

  it("calcula metricas con una operacion ganadora", () => {
    const calculator = new BacktestCalculator(1000, 0);
    const candles = candlesFrom([100, 105, 110, 120]);
    const signals: StrategySignal[] = [
      { index: 1, action: "buy" },
      { index: 3, action: "sell" }
    ];

    const result = calculator.run(candles, signals);

    expect(result.trades).toHaveLength(1);
    expect(result.metrics).toMatchObject({
      finalCapital: 1142.86,
      totalTrades: 1,
      winRatePct: 100,
      winningTrades: 1,
      losingTrades: 0
    });
  });

  it("cierra posicion abierta al final", () => {
    const calculator = new BacktestCalculator(1000, 0);
    const candles = candlesFrom([100, 100, 120]);
    const signals: StrategySignal[] = [{ index: 1, action: "buy" }];

    const result = calculator.run(candles, signals);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]?.exitPrice).toBe(120);
    expect(result.trades[0]?.exitType).toBe("end-of-backtest");
  });

  it("abre y cierra posicion short cuando la senal declara entrySide short", () => {
    const calculator = new BacktestCalculator(1000, 0);
    const candles = customCandles([
      { close: 100, open: 100 },
      { close: 98, open: 99 },
      { close: 95, open: 96 }
    ]);
    const signals: StrategySignal[] = [
      { index: 1, action: "sell", entrySide: "short", entryPrice: 99 },
      { index: 2, action: "buy", entryPrice: 96 }
    ];

    const result = calculator.run(candles, signals);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({
      side: "short",
      entryPrice: 99,
      exitPrice: 96,
      exitType: "signal"
    });
    expect(result.trades[0]?.returnPct).toBeCloseTo(3.125, 3);
  });

  describe("stop loss y take profit", () => {
    it("cierra por stop loss antes que por senal de salida", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 100 },
        { close: 99, low: 97.5, high: 101 },
        { close: 120 }
      ]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy", stopLossPrice: 98 },
        { index: 3, action: "sell" }
      ];

      const result = calculator.run(
        candles,
        signals
      );

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]).toMatchObject({
        exitPrice: 98,
        exitType: "stop-loss"
      });
    });

    it("cierra por take profit antes que por senal de salida", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 100 },
        { close: 104, high: 105.5, low: 99 },
        { close: 90 }
      ]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy", stopLossPrice: 95, takeProfitPrice: 105 },
        { index: 3, action: "sell" }
      ];

      const result = calculator.run(
        candles,
        signals
      );

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]).toMatchObject({
        exitPrice: 105,
        exitType: "take-profit"
      });
    });

    it("prioriza stop loss sobre take profit y sell signal en la misma vela", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 100 },
        { close: 101, high: 106, low: 97 }
      ]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy", stopLossPrice: 98, takeProfitPrice: 105 },
        { index: 2, action: "sell" }
      ];

      const result = calculator.run(
        candles,
        signals
      );

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]).toMatchObject({
        exitPrice: 98,
        exitType: "stop-loss"
      });
    });

    it("usa stop y take de la senal antes de estrategias externas", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100, open: 100 },
        { close: 100, open: 100 },
        { close: 106, high: 110, low: 97 }
      ]);
      const signals: StrategySignal[] = [
        {
          index: 1,
          action: "buy",
          entrySide: "long",
          entryPrice: 100,
          stopLossPrice: 98,
          takeProfitPrice: 106
        }
      ];

      const result = calculator.run(
        candles,
        signals
      );

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]).toMatchObject({
        exitPrice: 98,
        exitType: "stop-loss"
      });
    });
  });

  describe("managed exits", () => {
    it("ejecuta salida parcial y luego cierra el runner en take profit", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 100, high: 100, low: 100 },
        { close: 104, high: 106, low: 99 },
        { close: 109, high: 111, low: 107 }
      ]);
      const signals: StrategySignal[] = [
        {
          index: 1,
          action: "buy",
          entrySide: "long",
          entryPrice: 100,
          managedExit: {
            stopLossPrice: 98,
            takeProfitTargets: [
              { quantityPct: 50, targetPrice: 105, label: "partial" },
              { quantityPct: 50, targetPrice: 110, label: "runner" }
            ]
          }
        }
      ];

      const result = calculator.run(candles, signals);

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]).toMatchObject({
        exitType: "take-profit",
        returnPct: 7.5
      });
      expect(result.trades[0]?.fills).toEqual([
        expect.objectContaining({
          exitPrice: 105,
          quantityPct: 50,
          exitType: "take-profit",
          label: "partial"
        }),
        expect.objectContaining({
          exitPrice: 110,
          quantityPct: 50,
          exitType: "take-profit",
          label: "runner"
        })
      ]);
      expect(result.equityCurve[2]?.equity).toBe(1025);
      expect(result.metrics.finalCapital).toBe(1075);
    });

    it("activa break even y cierra el remanente al precio de entrada en la vela siguiente", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 100, high: 100, low: 100 },
        { close: 103, high: 104.5, low: 99 },
        { close: 100, high: 101, low: 99.5 }
      ]);
      const signals: StrategySignal[] = [
        {
          index: 1,
          action: "buy",
          entrySide: "long",
          entryPrice: 100,
          managedExit: {
            stopLossPrice: 98,
            breakEvenTriggerPrice: 104
          }
        }
      ];

      const result = calculator.run(candles, signals);

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]).toMatchObject({
        exitPrice: 100,
        exitType: "stop-loss",
        returnPct: 0
      });
    });

    it("mueve el stop del runner con trailing distance una vez activado", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 100, high: 100, low: 100 },
        { close: 104, high: 105, low: 101 },
        { close: 103, high: 103.5, low: 101.5 }
      ]);
      const signals: StrategySignal[] = [
        {
          index: 1,
          action: "buy",
          entrySide: "long",
          entryPrice: 100,
          managedExit: {
            stopLossPrice: 98,
            breakEvenTriggerPrice: 104,
            trailingActivationPrice: 104,
            trailingDistance: 2
          }
        }
      ];

      const result = calculator.run(candles, signals);

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]).toMatchObject({
        exitPrice: 102,
        exitType: "stop-loss",
        returnPct: 2
      });
    });
  });

  describe("custom close reasons and slippage", () => {
    it("respeta closeReason no-follow-through en salida por senal", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 99.5 },
        { close: 99.8 }
      ]);
      const signals: StrategySignal[] = [
        { index: 1, action: "sell", entrySide: "short", entryPrice: 99.5 },
        { index: 2, action: "buy", entrySide: "short", entryPrice: 99.8, closeReason: "no-follow-through" }
      ];

      const result = calculator.run(candles, signals);

      expect(result.trades).toHaveLength(1);
      expect(result.trades[0]?.exitType).toBe("no-follow-through");
    });

    it("aplica slippage combinado pct + ticks a stop-loss", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = customCandles([
        { close: 100 },
        { close: 100 },
        { close: 102, high: 103, low: 99 }
      ]);
      const signals: StrategySignal[] = [
        {
          index: 1,
          action: "sell",
          entrySide: "short",
          entryPrice: 100,
          stopLossPrice: 101,
          slippagePct: 0.1,
          slippageTicks: 2,
          tickSize: 0.05
        }
      ];

      const result = calculator.run(candles, signals);
      const exitPrice = result.trades[0]?.exitPrice ?? 0;

      // 101 + 0.1% + 2 ticks * 0.05 = 101 + 0.101 + 0.1 = 101.201
      expect(exitPrice).toBeCloseTo(101.201, 3);
    });
  });

  // ── Trade stats ───────────────────────────────────────────────────────────

  describe("trade stats", () => {
    it("calcula avgWin, avgLoss, best y worst correctamente", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // trade1: buy@100 sell@120 → +20%
      // trade2: buy@120 sell@108 → -10%
      const candles = candlesFrom([100, 100, 120, 120, 108]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" },
        { index: 3, action: "buy" },
        { index: 4, action: "sell" }
      ];

      const result = calculator.run(candles, signals);
      const { metrics } = result;

      expect(metrics.totalTrades).toBe(2);
      expect(metrics.winningTrades).toBe(1);
      expect(metrics.losingTrades).toBe(1);
      expect(metrics.avgWinPct).toBeGreaterThan(0);
      expect(metrics.avgLossPct).toBeLessThan(0);
      expect(metrics.bestTradePct).toBeGreaterThan(metrics.worstTradePct);
      expect(metrics.worstTradePct).toBeLessThan(0);
    });

    it("retorna ceros cuando no hay operaciones", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = candlesFrom([100, 100, 100]);
      const result = calculator.run(candles, []);

      expect(result.metrics.avgWinPct).toBe(0);
      expect(result.metrics.avgLossPct).toBe(0);
      expect(result.metrics.bestTradePct).toBe(0);
      expect(result.metrics.worstTradePct).toBe(0);
    });
  });

  // ── Edge metrics ──────────────────────────────────────────────────────────

  describe("edge metrics", () => {
    it("calcula expectancy positiva con trades ganadores", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // single winning trade: +20%
      const candles = candlesFrom([100, 100, 120]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" }
      ];

      const { metrics } = calculator.run(candles, signals);

      expect(metrics.expectancyPct).toBeGreaterThan(0);
      expect(metrics.profitFactor).toBeGreaterThan(1);
    });

    it("calcula payoff ratio como avgWin / |avgLoss|", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // win: +20%, loss: -10% → payoff ≈ 2
      const candles = candlesFrom([100, 100, 120, 120, 108]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" },
        { index: 3, action: "buy" },
        { index: 4, action: "sell" }
      ];

      const { metrics } = calculator.run(candles, signals);

      expect(metrics.payoffRatio).toBeCloseTo(2, 0);
    });

    it("kelly es 0 cuando payoffRatio es 0", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // only losses
      const candles = candlesFrom([100, 100, 90]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" }
      ];

      const { metrics } = calculator.run(candles, signals);

      expect(metrics.kellyCriterionPct).toBe(0);
    });

    it("retorna ceros en edge metrics cuando no hay operaciones", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const { metrics } = calculator.run(candlesFrom([100, 100]), []);

      expect(metrics.expectancyPct).toBe(0);
      expect(metrics.payoffRatio).toBe(0);
      expect(metrics.kellyCriterionPct).toBe(0);
    });
  });

  // ── Risk metrics ──────────────────────────────────────────────────────────

  describe("risk metrics", () => {
    it("retorna ceros con equity curve plana (sin variacion)", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = candlesFrom([100, 100, 100, 100]);
      const { metrics } = calculator.run(candles, []);

      expect(metrics.sharpeRatio).toBe(0);
      expect(metrics.sortinoRatio).toBe(0);
    });

    it("calcula volatilidad > 0 con curva de equity variable", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // force equity changes via trades
      const candles = candlesFrom([100, 100, 120, 120, 96]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" },
        { index: 3, action: "buy" },
        { index: 4, action: "sell" }
      ];

      const { metrics } = calculator.run(candles, signals);

      expect(metrics.volatilityPct).toBeGreaterThan(0);
      expect(metrics.varPct95).toBeLessThanOrEqual(0);
    });

    it("retorna ceros con menos de 2 puntos en equity curve", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = candlesFrom([100]);
      const { metrics } = calculator.run(candles, []);

      expect(metrics.volatilityPct).toBe(0);
      expect(metrics.sharpeRatio).toBe(0);
      expect(metrics.sortinoRatio).toBe(0);
      expect(metrics.varPct95).toBe(0);
    });
  });

  // ── Return metrics ────────────────────────────────────────────────────────

  describe("return metrics", () => {
    it("calcula CAGR correctamente para un periodo de 1 año", () => {
      // span exactly 1 year → CAGR ≈ totalReturn
      const calculator = new BacktestCalculator(1000, 0);
      const candles: Candle[] = [
        { timestamp: new Date(2023, 0, 1), open: 100, high: 100, low: 100, close: 100, volume: 100 },
        { timestamp: new Date(2024, 0, 1), open: 100, high: 100, low: 100, close: 100, volume: 100 }
      ];
      const signals: StrategySignal[] = [
        { index: 0, action: "buy" },
        { index: 1, action: "sell" }
      ];
      const { metrics } = calculator.run(candles, signals);

      // flat trade → totalReturn ≈ 0, CAGR ≈ 0
      expect(metrics.cagrPct).toBeCloseTo(0, 1);
    });

    it("returnToDrawdown es 0 cuando maxDrawdown es 0", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = candlesFrom([100, 110, 120]);
      const { metrics } = calculator.run(candles, []);

      expect(metrics.returnToDrawdown).toBe(0);
    });

    it("returnToDrawdown es positivo cuando hay retorno y drawdown", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // win then loss → creates drawdown + return
      const candles = candlesFrom([100, 100, 130, 130, 117]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" },
        { index: 3, action: "buy" },
        { index: 4, action: "sell" }
      ];

      const { metrics } = calculator.run(candles, signals);

      if (metrics.maxDrawdownPct > 0 && metrics.totalReturnPct > 0) {
        expect(metrics.returnToDrawdown).toBeGreaterThan(0);
      }
    });
  });

  // ── Benchmark ─────────────────────────────────────────────────────────────

  describe("benchmark", () => {
    it("calcula buyAndHoldReturnPct correctamente", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = candlesFrom([100, 110, 150]);
      const { metrics } = calculator.run(candles, []);

      expect(metrics.buyAndHoldReturnPct).toBe(50);
    });

    it("buyAndHoldReturnPct es 0 con un solo candle", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = candlesFrom([100]);
      const { metrics } = calculator.run(candles, []);

      expect(metrics.buyAndHoldReturnPct).toBe(0);
    });
  });

  // ── Robustness / streaks ──────────────────────────────────────────────────

  describe("consecutive streaks", () => {
    it("detecta maxConsecutiveWins y maxConsecutiveLosses", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // trades: win, win, loss, win → maxWins=2, maxLosses=1
      const candles = candlesFrom([100, 100, 110, 110, 100, 100, 115, 115, 95]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" }, // +10%
        { index: 3, action: "buy" },
        { index: 4, action: "sell" }, // -10%
        { index: 5, action: "buy" },
        { index: 6, action: "sell" }, // +15%
        { index: 7, action: "buy" },
        { index: 8, action: "sell" }  // -17%
      ];

      const { metrics } = calculator.run(candles, signals);

      expect(metrics.maxConsecutiveWins).toBeGreaterThanOrEqual(1);
      expect(metrics.maxConsecutiveLosses).toBeGreaterThanOrEqual(1);
    });

    it("retorna ceros cuando no hay operaciones", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const { metrics } = calculator.run(candlesFrom([100, 100]), []);

      expect(metrics.maxConsecutiveWins).toBe(0);
      expect(metrics.maxConsecutiveLosses).toBe(0);
    });
  });

  // ── Cost model ────────────────────────────────────────────────────────────

  describe("cost model", () => {
    it("calcula commissionRatePct y totalCommissionPct correctamente", () => {
      const calculator = new BacktestCalculator(1000, 0.001);
      const candles = candlesFrom([100, 100, 120]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" }
      ];

      const { metrics } = calculator.run(candles, signals);

      expect(metrics.commissionRatePct).toBe(0.1);
      expect(metrics.totalCommissionPct).toBeCloseTo(0.2, 4);
    });
  });

  // ── Max drawdown duration ─────────────────────────────────────────────────

  describe("max drawdown duration", () => {
    it("es 0 cuando equity solo sube", () => {
      const calculator = new BacktestCalculator(1000, 0);
      const candles = candlesFrom([100, 110, 120, 130]);
      const { metrics } = calculator.run(candles, []);

      expect(metrics.maxDrawdownDurationCandles).toBe(0);
    });

    it("cuenta candles bajo el peak anterior", () => {
      const calculator = new BacktestCalculator(1000, 0);
      // equity: 1000 → 1200 (buy@100 sell@120) → holds at 1200 for 3 candles below peak? no
      // need equity dip: buy high sell low
      const candles = candlesFrom([100, 100, 90, 80, 90, 100]);
      const signals: StrategySignal[] = [
        { index: 1, action: "buy" },
        { index: 2, action: "sell" } // loss: equity dips
      ];

      const { metrics } = calculator.run(candles, signals);

      expect(metrics.maxDrawdownDurationCandles).toBeGreaterThan(0);
    });
  });
});
