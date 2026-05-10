import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  StrategySignal,
  StrategyVisualData
} from "../../domain/strategies/IStrategy.js";

const FRACTAL_WINDOW = 2;
const EMA_FAST_PERIOD = 20;
const EMA_MID_PERIOD = 50;
const EMA_SLOW_PERIOD = 100;

export class FractalEmaTrendStrategy implements IStrategy {
  readonly name = "fractal-ema-trend";

  generateSignals(candles: Candle[]): StrategySignal[] {
    return this.generateVisualData(candles).signals;
  }

  generateVisualData(candles: Candle[]): StrategyVisualData {
    if (candles.length === 0) {
      return {
        signals: [],
        indicatorSeries: []
      };
    }

    const emaFast = this.computeEma(candles, EMA_FAST_PERIOD);
    const emaMid = this.computeEma(candles, EMA_MID_PERIOD);
    const emaSlow = this.computeEma(candles, EMA_SLOW_PERIOD);

    const fractalHighSeries: Array<number | null> = new Array(candles.length).fill(null);
    const fractalLowSeries: Array<number | null> = new Array(candles.length).fill(null);
    const signals: StrategySignal[] = [];

    for (let index = 0; index < candles.length; index += 1) {
      const pivotIndex = index - FRACTAL_WINDOW;
      if (pivotIndex < FRACTAL_WINDOW) {
        continue;
      }

      const pivotCandle = candles[pivotIndex];
      const currentCandle = candles[index];
      const fast = emaFast[index];
      const mid = emaMid[index];
      const slow = emaSlow[index];

      if (!pivotCandle || !currentCandle) {
        continue;
      }

      const pivotHigh = this.isPivotHigh(candles, pivotIndex, FRACTAL_WINDOW);
      const pivotLow = this.isPivotLow(candles, pivotIndex, FRACTAL_WINDOW);

      if (pivotHigh) {
        fractalHighSeries[pivotIndex] = Number(pivotCandle.high.toFixed(6));
      }

      if (pivotLow) {
        fractalLowSeries[pivotIndex] = Number(pivotCandle.low.toFixed(6));
      }

      if (fast === undefined || mid === undefined || slow === undefined) {
        continue;
      }

      const bullishTrend = fast > mid && mid > slow;
      const bearishTrend = fast < mid && mid < slow;

      if (pivotLow && bullishTrend) {
        signals.push({
          index,
          action: "buy",
          entrySide: "long",
          entryPrice: Number(currentCandle.close.toFixed(4))
        });
      }

      if (pivotHigh && bearishTrend) {
        signals.push({
          index,
          action: "sell",
          entrySide: "short",
          entryPrice: Number(currentCandle.close.toFixed(4))
        });
      }
    }

    return {
      signals,
      indicatorSeries: [
        {
          key: "ema-20",
          label: "EMA 20",
          panel: "price",
          color: "#f59e0b",
          values: emaFast.map((value) => (value === undefined ? null : Number(value.toFixed(6))))
        },
        {
          key: "ema-50",
          label: "EMA 50",
          panel: "price",
          color: "#22c55e",
          values: emaMid.map((value) => (value === undefined ? null : Number(value.toFixed(6))))
        },
        {
          key: "ema-100",
          label: "EMA 100",
          panel: "price",
          color: "#06b6d4",
          values: emaSlow.map((value) => (value === undefined ? null : Number(value.toFixed(6))))
        },
        {
          key: "fractal-high",
          label: "Fractal High (2)",
          panel: "price",
          color: "#ef4444",
          values: fractalHighSeries
        },
        {
          key: "fractal-low",
          label: "Fractal Low (2)",
          panel: "price",
          color: "#a3e635",
          values: fractalLowSeries
        }
      ]
    };
  }

  private computeEma(candles: Candle[], period: number): (number | undefined)[] {
    const values: (number | undefined)[] = new Array(candles.length).fill(undefined);

    if (candles.length < period) {
      return values;
    }

    const multiplier = 2 / (period + 1);
    let ema = 0;

    for (let i = 0; i < period; i += 1) {
      ema += candles[i]!.close;
    }

    ema /= period;
    values[period - 1] = ema;

    for (let i = period; i < candles.length; i += 1) {
      ema = candles[i]!.close * multiplier + ema * (1 - multiplier);
      values[i] = ema;
    }

    return values;
  }

  private isPivotHigh(candles: Candle[], pivotIndex: number, window: number): boolean {
    const pivot = candles[pivotIndex]?.high;
    if (pivot === undefined) {
      return false;
    }

    for (let offset = 1; offset <= window; offset += 1) {
      const left = candles[pivotIndex - offset];
      const right = candles[pivotIndex + offset];
      if (!left || !right) {
        return false;
      }
      if (pivot <= left.high || pivot <= right.high) {
        return false;
      }
    }

    return true;
  }

  private isPivotLow(candles: Candle[], pivotIndex: number, window: number): boolean {
    const pivot = candles[pivotIndex]?.low;
    if (pivot === undefined) {
      return false;
    }

    for (let offset = 1; offset <= window; offset += 1) {
      const left = candles[pivotIndex - offset];
      const right = candles[pivotIndex + offset];
      if (!left || !right) {
        return false;
      }
      if (pivot >= left.low || pivot >= right.low) {
        return false;
      }
    }

    return true;
  }
}
