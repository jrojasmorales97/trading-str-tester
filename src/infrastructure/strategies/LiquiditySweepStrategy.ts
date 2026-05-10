import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  StrategySignal,
  StrategyVisualData
} from "../../domain/strategies/IStrategy.js";

export interface LiquiditySweepStrategyOptions {
  pivotLookback: number;
  atrLen: number;
  atrMultSL: number;
  useVolumeFilter: boolean;
  useStructure: boolean;
  useWickFilter: boolean;
  volFilter: number;
  wickRatioMin: number;
}

const DEFAULT_OPTIONS: LiquiditySweepStrategyOptions = {
  pivotLookback: 14,
  atrLen: 14,
  atrMultSL: 1.0,
  useVolumeFilter: true,
  useStructure: true,
  useWickFilter: true,
  volFilter: 1.0,
  wickRatioMin: 1.5
};

/**
 * Liquidity Sweep Strategy
 *
 * Identifies liquidity resting at pivot highs/lows, waits for a candle to
 * "sweep" through the level and then close back on the other side (rejection),
 * and enters in the direction of the rejection.
 *
 * Optional modular filters: volume, market structure, wick rejection.
 * HTF trend filter is intentionally excluded.
 *
 * - Long : low < lastPivotLow  AND close > lastPivotLow  (sweep + reject)
 * - Short: high > lastPivotHigh AND close < lastPivotHigh (sweep + reject)
 *
 * SL: current candle low/high ± ATR * atrMultSL
 * TP: opposite liquidity level (lastPivotHigh for longs, lastPivotLow for shorts)
 */
export class LiquiditySweepStrategy implements IStrategy {
  readonly name = "liquidity-sweep";

  constructor(
    private readonly options: LiquiditySweepStrategyOptions = DEFAULT_OPTIONS
  ) {
    if (!Number.isInteger(options.pivotLookback) || options.pivotLookback < 2) {
      throw new Error("pivotLookback debe ser un entero mayor o igual que 2.");
    }
    if (!Number.isInteger(options.atrLen) || options.atrLen < 1) {
      throw new Error("atrLen debe ser un entero mayor o igual que 1.");
    }
    if (options.atrMultSL < 0) {
      throw new Error("atrMultSL debe ser mayor o igual que 0.");
    }
    if (options.volFilter < 0) {
      throw new Error("volFilter debe ser mayor o igual que 0.");
    }
    if (options.wickRatioMin < 0) {
      throw new Error("wickRatioMin debe ser mayor o igual que 0.");
    }
  }

  generateSignals(candles: Candle[]): StrategySignal[] {
    return this.generateVisualData(candles).signals;
  }

  generateVisualData(candles: Candle[]): StrategyVisualData {
    if (candles.length === 0) {
      return { signals: [], indicatorSeries: [] };
    }

    const { pivotLookback: length } = this.options;

    const signals: StrategySignal[] = [];
    const liquidityHighSeries: Array<number | null> = new Array(candles.length).fill(null);
    const liquidityLowSeries: Array<number | null> = new Array(candles.length).fill(null);

    let lastHigh: number | null = null;
    let lastLow: number | null = null;
    let prevHigh: number | null = null;
    let prevLow: number | null = null;

    for (let i = 0; i < candles.length; i++) {
      const candle = candles[i];
      if (!candle) continue;

      // Confirm pivots: at index i we can verify the candle at i-length
      // as a pivot, since we now have `length` candles on both sides.
      if (i >= 2 * length) {
        const pivotIndex = i - length;
        const pivotCandle = candles[pivotIndex];

        if (pivotCandle) {
          if (this.isPivotHigh(candles, pivotIndex, length)) {
            prevHigh = lastHigh;
            lastHigh = pivotCandle.high;
          }

          if (this.isPivotLow(candles, pivotIndex, length)) {
            prevLow = lastLow;
            lastLow = pivotCandle.low;
          }
        }
      }

      // Track liquidity levels for visual output
      if (lastHigh !== null) {
        liquidityHighSeries[i] = Number(lastHigh.toFixed(6));
      }
      if (lastLow !== null) {
        liquidityLowSeries[i] = Number(lastLow.toFixed(6));
      }

      // Sweep + rejection base conditions
      const sweepLow = lastLow !== null && candle.low < lastLow;
      const sweepHigh = lastHigh !== null && candle.high > lastHigh;
      const rejectLow = lastLow !== null && candle.close > lastLow;
      const rejectHigh = lastHigh !== null && candle.close < lastHigh;

      const longBase = sweepLow && rejectLow;
      const shortBase = sweepHigh && rejectHigh;

      if (!longBase && !shortBase) continue;

      // Per-candle computations needed for filters / SL
      const atr = this.computeAtr(candles, i, this.options.atrLen);

      const volOk = this.options.useVolumeFilter
        ? this.isVolumeOk(candles, i, this.options.volFilter)
        : true;

      const body = Math.abs(candle.close - candle.open);
      const upperWick = candle.high - Math.max(candle.open, candle.close);
      const lowerWick = Math.min(candle.open, candle.close) - candle.low;

      const bullWickOk = !this.options.useWickFilter || lowerWick > body * this.options.wickRatioMin;
      const bearWickOk = !this.options.useWickFilter || upperWick > body * this.options.wickRatioMin;

      const bullStructureOk =
        !this.options.useStructure ||
        (prevLow !== null && lastLow !== null && lastLow > prevLow);
      const bearStructureOk =
        !this.options.useStructure ||
        (prevHigh !== null && lastHigh !== null && lastHigh < prevHigh);

      if (longBase && volOk && bullWickOk && bullStructureOk) {
        const stopLossPrice = candle.low - atr * this.options.atrMultSL;
        signals.push({
          index: i,
          action: "buy",
          entrySide: "long",
          entryPrice: Number(candle.close.toFixed(4)),
          stopLossPrice: Number(stopLossPrice.toFixed(4)),
          ...(lastHigh !== null ? { takeProfitPrice: Number(lastHigh.toFixed(4)) } : {})
        });
      }

      if (shortBase && volOk && bearWickOk && bearStructureOk) {
        const stopLossPrice = candle.high + atr * this.options.atrMultSL;
        signals.push({
          index: i,
          action: "sell",
          entrySide: "short",
          entryPrice: Number(candle.close.toFixed(4)),
          stopLossPrice: Number(stopLossPrice.toFixed(4)),
          ...(lastLow !== null ? { takeProfitPrice: Number(lastLow.toFixed(4)) } : {})
        });
      }
    }

    return {
      signals,
      indicatorSeries: [
        {
          key: "liquidity-high",
          label: "Liquidity High",
          panel: "price",
          color: "#ef4444",
          values: liquidityHighSeries
        },
        {
          key: "liquidity-low",
          label: "Liquidity Low",
          panel: "price",
          color: "#2dd4bf",
          values: liquidityLowSeries
        }
      ]
    };
  }

  // Returns true if candles[pivotIndex].high is a strict pivot high
  // (greater than all neighbors within ±length).
  private isPivotHigh(candles: Candle[], pivotIndex: number, length: number): boolean {
    const pivotHigh = candles[pivotIndex]?.high;
    if (pivotHigh === undefined) return false;

    for (let k = 1; k <= length; k++) {
      const left = candles[pivotIndex - k];
      const right = candles[pivotIndex + k];
      if (!left || !right) return false;
      if (pivotHigh <= left.high || pivotHigh <= right.high) return false;
    }
    return true;
  }

  // Returns true if candles[pivotIndex].low is a strict pivot low
  // (lower than all neighbors within ±length).
  private isPivotLow(candles: Candle[], pivotIndex: number, length: number): boolean {
    const pivotLow = candles[pivotIndex]?.low;
    if (pivotLow === undefined) return false;

    for (let k = 1; k <= length; k++) {
      const left = candles[pivotIndex - k];
      const right = candles[pivotIndex + k];
      if (!left || !right) return false;
      if (pivotLow >= left.low || pivotLow >= right.low) return false;
    }
    return true;
  }

  // Simple-average ATR over `period` candles ending at `index`.
  private computeAtr(candles: Candle[], index: number, period: number): number {
    const safePeriod = Math.max(1, period);
    const start = Math.max(1, index - safePeriod + 1);
    let trSum = 0;
    let count = 0;

    for (let i = start; i <= index; i++) {
      const curr = candles[i];
      const prev = candles[i - 1];
      if (!curr || !prev) continue;

      const tr = Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prev.close),
        Math.abs(curr.low - prev.close)
      );
      trSum += tr;
      count++;
    }

    if (count > 0) return trSum / count;

    const curr = candles[index];
    return curr ? Math.max(curr.high - curr.low, Number.EPSILON) : 1;
  }

  // Checks if the current candle's volume exceeds volSma(20) * volFilter.
  private isVolumeOk(candles: Candle[], index: number, volFilter: number): boolean {
    const VOL_MA_PERIOD = 20;
    const start = Math.max(0, index - VOL_MA_PERIOD + 1);
    let sum = 0;
    let count = 0;

    for (let i = start; i <= index; i++) {
      const c = candles[i];
      if (c) {
        sum += c.volume;
        count++;
      }
    }

    const volMA = count > 0 ? sum / count : 0;
    const current = candles[index];
    return current !== undefined && current.volume > volMA * volFilter;
  }
}
