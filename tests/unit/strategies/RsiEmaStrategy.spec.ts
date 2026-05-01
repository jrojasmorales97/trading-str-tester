import { describe, expect, it } from "vitest";
import { RsiEmaStrategy } from "../../../src/infrastructure/strategies/RsiEmaStrategy.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";

function makeCandles(closes: number[]): Candle[] {
  return closes.map((close, idx) => ({
    timestamp: new Date(2024, 0, idx + 1),
    open: close,
    high: close * 1.001,
    low: close * 0.999,
    close,
    volume: 1000
  }));
}

/**
 * Deterministic fixture for BUY signal.
 * Uses emaPeriod=5, rsiPeriod=5, oversold=40, overbought=60.
 *
 * Trace (k=2/6≈0.333):
 * - Indices 0-9: flat at 100 → EMA seeded at 100; RSI=100 (no losses)
 * - Index 10 (95): change=-5 → avgGain=0, avgLoss=1.0  → RSI=0 ; EMA=98.33
 * - Index 11 (88): change=-7 → avgGain=0, avgLoss=2.2  → RSI=0 ; EMA=94.92
 * - Index 12 (80): change=-8 → avgGain=0, avgLoss=3.36 → RSI=0 ; EMA=89.95
 * - Index 13 (91): change=+11 → avgGain=2.2, avgLoss=2.688 → RSI≈45 > 40 ✓
 *                  EMA=90.29; close=91 > EMA ✓  → BUY emitted
 */
function closesForBuy(): number[] {
  return [...Array(10).fill(100), 95, 88, 80, 91];
}

/**
 * Deterministic fixture for SELL signal.
 * Continues from the BUY series until RSI crosses above overbought=60.
 *
 * Trace from index 14:
 * - Index 14 (95):  avgGain≈2.56, avgLoss≈2.15 → RSI≈54.4 ≤ 60
 * - Index 15 (100): avgGain≈3.05, avgLoss≈1.72 → RSI≈63.9 > 60 ✓ → SELL emitted
 */
function closesForSell(): number[] {
  return [...closesForBuy(), 95, 100];
}

describe("RsiEmaStrategy", () => {
  describe("construction validation", () => {
    it("falla con emaPeriod menor que 1", () => {
      expect(() => new RsiEmaStrategy(0)).toThrowError(/emaPeriod/i);
    });

    it("falla con rsiPeriod menor que 2", () => {
      expect(() => new RsiEmaStrategy(20, 1)).toThrowError(/rsiPeriod/i);
    });

    it("falla con oversold fuera de rango (0)", () => {
      expect(() => new RsiEmaStrategy(20, 14, 0)).toThrowError(/oversold/i);
    });

    it("falla con oversold fuera de rango (100)", () => {
      expect(() => new RsiEmaStrategy(20, 14, 100)).toThrowError(/oversold/i);
    });

    it("falla con overbought fuera de rango (0)", () => {
      expect(() => new RsiEmaStrategy(20, 14, 30, 0)).toThrowError(/overbought/i);
    });

    it("falla con overbought fuera de rango (100)", () => {
      expect(() => new RsiEmaStrategy(20, 14, 30, 100)).toThrowError(/overbought/i);
    });

    it("falla cuando oversold >= overbought", () => {
      expect(() => new RsiEmaStrategy(20, 14, 70, 30)).toThrowError(/oversold/i);
      expect(() => new RsiEmaStrategy(20, 14, 50, 50)).toThrowError(/oversold/i);
    });

    it("se construye con parametros validos", () => {
      expect(() => new RsiEmaStrategy(20, 14, 30, 70)).not.toThrow();
    });
  });

  describe("generateSignals", () => {
    it("retorna array vacio con datos insuficientes", () => {
      const strategy = new RsiEmaStrategy(20, 14, 30, 70);
      const candles = makeCandles(Array(20).fill(100));
      expect(strategy.generateSignals(candles)).toEqual([]);
    });

    it("no genera senales BUY con precio completamente plano", () => {
      // Flat prices: RSI stays at 100 (no losses), never crosses below oversold
      const strategy = new RsiEmaStrategy(5, 5, 30, 70);
      const candles = makeCandles(Array(50).fill(100));
      expect(strategy.generateSignals(candles).filter((s) => s.action === "buy")).toHaveLength(0);
    });

    it("genera senal BUY cuando RSI cruza oversold y close > EMA", () => {
      // emaPeriod=5, rsiPeriod=5, oversold=40 — deterministic crossing at index 13
      const strategy = new RsiEmaStrategy(5, 5, 40, 60);
      const candles = makeCandles(closesForBuy());
      const signals = strategy.generateSignals(candles);

      expect(signals.some((s) => s.action === "buy")).toBe(true);
    });

    it("genera senal SELL cuando RSI cruza overbought", () => {
      // Continuation of BUY series — RSI crosses above 60 at index 15
      const strategy = new RsiEmaStrategy(5, 5, 40, 60);
      const candles = makeCandles(closesForSell());
      const signals = strategy.generateSignals(candles);

      expect(signals.some((s) => s.action === "sell")).toBe(true);
    });

    it("no genera senal BUY si close esta por debajo de la EMA al cruzar oversold", () => {
      // Very small EMA period (1) so EMA equals close → EMA always = close, never < close
      // With emaPeriod=1, EMA[i]=close[i], so close > EMA is always false
      const strategy = new RsiEmaStrategy(1, 5, 40, 80);
      const candles = makeCandles(closesForBuy());
      const signals = strategy.generateSignals(candles);

      // EMA tracks price exactly → close is never strictly greater than EMA
      expect(signals.filter((s) => s.action === "buy")).toHaveLength(0);
    });

    it("el nombre de la estrategia es rsi-ema", () => {
      expect(new RsiEmaStrategy().name).toBe("rsi-ema");
    });

    it("todos los indices de senales estan dentro de los limites del array", () => {
      const strategy = new RsiEmaStrategy(5, 5, 40, 60);
      const candles = makeCandles(closesForSell());
      const signals = strategy.generateSignals(candles);

      for (const signal of signals) {
        expect(signal.index).toBeGreaterThanOrEqual(0);
        expect(signal.index).toBeLessThan(candles.length);
      }
    });

    it("expone series visuales de EMA y RSI", () => {
      const strategy = new RsiEmaStrategy(5, 5, 40, 60);
      const candles = makeCandles(closesForSell());
      const visual = strategy.generateVisualData(candles);

      expect(visual.indicatorSeries).toHaveLength(2);
      expect(visual.indicatorSeries[0]?.panel).toBe("price");
      expect(visual.indicatorSeries[1]?.panel).toBe("oscillator");
      expect(visual.indicatorSeries[0]?.values.length).toBe(candles.length);
      expect(visual.indicatorSeries[1]?.values.length).toBe(candles.length);
    });
  });
});
