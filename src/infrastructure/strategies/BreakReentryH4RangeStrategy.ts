import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  StrategySignal,
  StrategyVisualData
} from "../../domain/strategies/IStrategy.js";

type SetupState = "none" | "await-short-reentry" | "await-long-reentry";

interface SwingPoint {
  index: number;
  price: number;
}

interface BreakReentryH4RangeStrategyOptions {
  minBreakoutAtr: number;
  stopBufferAtr: number;
  atrPeriod: number;
}

/**
 * Break & Reentry over the first H4 range of each UTC day.
 *
 * - Range is defined by candles inside [00:00, 04:00) UTC.
 * - Short setup: close breaks above range_high, then reenters inside range.
 * - Long setup : close breaks below range_low, then reenters inside range.
 * - Trigger is emitted on the next candle index.
 */
export class BreakReentryH4RangeStrategy implements IStrategy {
  readonly name = "break-reentry-h4-range";

  constructor(
    private readonly options: BreakReentryH4RangeStrategyOptions = {
      minBreakoutAtr: 0.2,
      stopBufferAtr: 0.15,
      atrPeriod: 14
    }
  ) {}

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

    const signals: StrategySignal[] = [];
    const usedSignalIndexes = new Set<number>();
    const rangeHighSeries: Array<number | null> = new Array(candles.length).fill(null);
    const rangeLowSeries: Array<number | null> = new Array(candles.length).fill(null);
    const swingHighSeries: Array<number | null> = new Array(candles.length).fill(null);
    const swingLowSeries: Array<number | null> = new Array(candles.length).fill(null);

    let currentDayKey: string | null = null;
    let dayStartIndex = 0;
    let dayStartMs = 0;
    let firstWindowEndMs = 0;

    let rangeHigh = Number.NEGATIVE_INFINITY;
    let rangeLow = Number.POSITIVE_INFINITY;
    let hasRange = false;

    let setupState: SetupState = "none";
    let breakoutHigh: number | null = null;
    let breakoutLow: number | null = null;

    for (let index = 0; index < candles.length; index += 1) {
      const candle = candles[index];
      if (!candle) {
        continue;
      }

      const timestampMs = candle.timestamp.getTime();
      const dayKey = this.getUtcDayKey(candle.timestamp);

      if (dayKey !== currentDayKey) {
        currentDayKey = dayKey;
        dayStartIndex = index;
        dayStartMs = Date.UTC(
          candle.timestamp.getUTCFullYear(),
          candle.timestamp.getUTCMonth(),
          candle.timestamp.getUTCDate(),
          0,
          0,
          0,
          0
        );
        firstWindowEndMs = dayStartMs + 4 * 60 * 60 * 1000;
        rangeHigh = Number.NEGATIVE_INFINITY;
        rangeLow = Number.POSITIVE_INFINITY;
        hasRange = false;
        setupState = "none";
        breakoutHigh = null;
        breakoutLow = null;
      }

      if (timestampMs < firstWindowEndMs) {
        rangeHigh = Math.max(rangeHigh, candle.high);
        rangeLow = Math.min(rangeLow, candle.low);
        hasRange = true;
        continue;
      }

      if (!hasRange) {
        continue;
      }

      rangeHighSeries[index] = Number(rangeHigh.toFixed(6));
      rangeLowSeries[index] = Number(rangeLow.toFixed(6));

      const close = candle.close;
      const isInsideRange = close < rangeHigh && close > rangeLow;
      const atr = this.computeAtr(candles, index, this.options.atrPeriod);

      if (setupState === "none") {
        if (
          close > rangeHigh &&
          this.hasValidBreakoutMagnitude(close - rangeHigh, atr)
        ) {
          setupState = "await-short-reentry";
          breakoutHigh = candle.high;
          continue;
        }

        if (
          close < rangeLow &&
          this.hasValidBreakoutMagnitude(rangeLow - close, atr)
        ) {
          setupState = "await-long-reentry";
          breakoutLow = candle.low;
          continue;
        }

        continue;
      }

      if (setupState === "await-short-reentry") {
        if (close > rangeHigh) {
          breakoutHigh = Math.max(breakoutHigh ?? candle.high, candle.high);
          continue;
        }

        if (isInsideRange) {
          const nextIndex = index + 1;
          const nextCandle = candles[nextIndex];
          if (nextCandle && breakoutHigh !== null) {
            const entryPrice = nextCandle.open;
            const swingHigh = this.findLastSwingHigh(candles, dayStartIndex, index);
            const baseStopLossPrice = swingHigh?.price ?? breakoutHigh;
            const stopLossPrice =
              baseStopLossPrice + (atr * this.options.stopBufferAtr);
            const risk = stopLossPrice - entryPrice;

            if (swingHigh) {
              swingHighSeries[swingHigh.index] = Number(swingHigh.price.toFixed(6));
            }

            if (risk > 0) {
              this.pushSignal(signals, usedSignalIndexes, {
                index: nextIndex,
                action: "sell",
                entrySide: "short",
                entryPrice: Number(entryPrice.toFixed(4)),
                stopLossPrice: Number(stopLossPrice.toFixed(4)),
                takeProfitPrice: Number((entryPrice - risk * 2).toFixed(4))
              });
            }
          }

          setupState = "none";
          breakoutHigh = null;
          continue;
        }

        if (
          close < rangeLow &&
          this.hasValidBreakoutMagnitude(rangeLow - close, atr)
        ) {
          setupState = "await-long-reentry";
          breakoutLow = candle.low;
          breakoutHigh = null;
        }

        continue;
      }

      if (setupState === "await-long-reentry") {
        if (close < rangeLow) {
          breakoutLow = Math.min(breakoutLow ?? candle.low, candle.low);
          continue;
        }

        if (isInsideRange) {
          const nextIndex = index + 1;
          const nextCandle = candles[nextIndex];
          if (nextCandle && breakoutLow !== null) {
            const entryPrice = nextCandle.open;
            const swingLow = this.findLastSwingLow(candles, dayStartIndex, index);
            const baseStopLossPrice = swingLow?.price ?? breakoutLow;
            const stopLossPrice =
              baseStopLossPrice - (atr * this.options.stopBufferAtr);
            const risk = entryPrice - stopLossPrice;

            if (swingLow) {
              swingLowSeries[swingLow.index] = Number(swingLow.price.toFixed(6));
            }

            if (risk > 0) {
              this.pushSignal(signals, usedSignalIndexes, {
                index: nextIndex,
                action: "buy",
                entrySide: "long",
                entryPrice: Number(entryPrice.toFixed(4)),
                stopLossPrice: Number(stopLossPrice.toFixed(4)),
                takeProfitPrice: Number((entryPrice + risk * 2).toFixed(4))
              });
            }
          }

          setupState = "none";
          breakoutLow = null;
          continue;
        }

        if (
          close > rangeHigh &&
          this.hasValidBreakoutMagnitude(close - rangeHigh, atr)
        ) {
          setupState = "await-short-reentry";
          breakoutHigh = candle.high;
          breakoutLow = null;
        }
      }
    }

    return {
      signals,
      indicatorSeries: [
        {
          key: "h4-range-high",
          label: "H4 Range High",
          panel: "price",
          color: "#e879f9",
          values: rangeHighSeries
        },
        {
          key: "h4-range-low",
          label: "H4 Range Low",
          panel: "price",
          color: "#60a5fa",
          values: rangeLowSeries
        },
        {
          key: "h4-swing-high-detected",
          label: "Detected Swing High",
          panel: "price",
          color: "#fb7185",
          values: swingHighSeries
        },
        {
          key: "h4-swing-low-detected",
          label: "Detected Swing Low",
          panel: "price",
          color: "#34d399",
          values: swingLowSeries
        }
      ]
    };
  }

  private hasValidBreakoutMagnitude(breakoutDistance: number, atr: number): boolean {
    if (breakoutDistance <= 0) {
      return false;
    }

    if (this.options.minBreakoutAtr <= 0) {
      return true;
    }

    return breakoutDistance >= atr * this.options.minBreakoutAtr;
  }

  private computeAtr(candles: Candle[], index: number, period: number): number {
    const safePeriod = Math.max(1, period);
    const start = Math.max(1, index - safePeriod + 1);
    let trSum = 0;
    let count = 0;

    for (let i = start; i <= index; i += 1) {
      const curr = candles[i];
      const prev = candles[i - 1];

      if (!curr || !prev) {
        continue;
      }

      const tr = Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prev.close),
        Math.abs(curr.low - prev.close)
      );
      trSum += tr;
      count += 1;
    }

    if (count > 0) {
      return trSum / count;
    }

    const curr = candles[index];
    return curr ? Math.max(curr.high - curr.low, Number.EPSILON) : 1;
  }

  private getUtcDayKey(date: Date): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  private findLastSwingHigh(
    candles: Candle[],
    fromIndex: number,
    toIndex: number
  ): SwingPoint | null {
    // A swing high needs one candle at each side: prev < curr > next.
    const start = Math.max(fromIndex + 1, 1);
    const end = Math.min(toIndex - 1, candles.length - 2);

    for (let i = end; i >= start; i -= 1) {
      const prev = candles[i - 1];
      const curr = candles[i];
      const next = candles[i + 1];

      if (!prev || !curr || !next) {
        continue;
      }

      if (curr.high > prev.high && curr.high > next.high) {
        return {
          index: i,
          price: curr.high
        };
      }
    }

    return null;
  }

  private findLastSwingLow(
    candles: Candle[],
    fromIndex: number,
    toIndex: number
  ): SwingPoint | null {
    // A swing low needs one candle at each side: prev > curr < next.
    const start = Math.max(fromIndex + 1, 1);
    const end = Math.min(toIndex - 1, candles.length - 2);

    for (let i = end; i >= start; i -= 1) {
      const prev = candles[i - 1];
      const curr = candles[i];
      const next = candles[i + 1];

      if (!prev || !curr || !next) {
        continue;
      }

      if (curr.low < prev.low && curr.low < next.low) {
        return {
          index: i,
          price: curr.low
        };
      }
    }

    return null;
  }

  private pushSignal(
    output: StrategySignal[],
    usedIndexes: Set<number>,
    signal: StrategySignal
  ): void {
    if (signal.index < 0 || usedIndexes.has(signal.index)) {
      return;
    }

    output.push(signal);
    usedIndexes.add(signal.index);
  }
}
