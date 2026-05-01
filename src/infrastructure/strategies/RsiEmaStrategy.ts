import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  StrategySignal,
  StrategyVisualData
} from "../../domain/strategies/IStrategy.js";

/**
 * RSI + EMA Strategy
 *
 * Entry (BUY)  : RSI crosses above the oversold level (coming from below)
 *                AND close > EMA  (trend filter)
 * Exit  (SELL) : RSI crosses above the overbought level (coming from below)
 *
 * The EMA filter suppresses entries in downtrends, making the strategy
 * more selective and suitable for shorter timeframes where SMA crossovers
 * generate too much lag.
 */
export class RsiEmaStrategy implements IStrategy {
  readonly name = "rsi-ema";

  constructor(
    private readonly emaPeriod = 20,
    private readonly rsiPeriod = 14,
    private readonly oversold = 30,
    private readonly overbought = 70
  ) {
    if (emaPeriod < 1) {
      throw new Error("emaPeriod debe ser al menos 1.");
    }
    if (rsiPeriod < 2) {
      throw new Error("rsiPeriod debe ser al menos 2.");
    }
    if (oversold <= 0 || oversold >= 100) {
      throw new Error("oversold debe estar entre 1 y 99.");
    }
    if (overbought <= 0 || overbought >= 100) {
      throw new Error("overbought debe estar entre 1 y 99.");
    }
    if (oversold >= overbought) {
      throw new Error("oversold debe ser menor que overbought.");
    }
  }

  generateSignals(candles: Candle[]): StrategySignal[] {
    return this.generateVisualData(candles).signals;
  }

  generateVisualData(candles: Candle[]): StrategyVisualData {
    const warmup = Math.max(this.emaPeriod, this.rsiPeriod + 1);

    if (candles.length <= warmup) {
      return {
        signals: [],
        indicatorSeries: []
      };
    }

    const ema = this.computeEma(candles);
    const rsi = this.computeRsi(candles);

    const signals: StrategySignal[] = [];

    for (let i = 1; i < candles.length; i += 1) {
      const prevRsi = rsi[i - 1];
      const currRsi = rsi[i];
      const currEma = ema[i];
      const candle = candles[i];

      if (
        prevRsi === undefined ||
        currRsi === undefined ||
        currEma === undefined ||
        candle === undefined
      ) {
        continue;
      }

      // BUY: RSI crosses above oversold from below, close above EMA
      if (prevRsi <= this.oversold && currRsi > this.oversold && candle.close > currEma) {
        signals.push({ index: i, action: "buy" });
        continue;
      }

      // SELL: RSI crosses above overbought from below
      if (prevRsi <= this.overbought && currRsi > this.overbought) {
        signals.push({ index: i, action: "sell" });
      }
    }

    return {
      signals,
      indicatorSeries: [
        {
          key: "ema",
          label: `EMA ${this.emaPeriod}`,
          panel: "price",
          color: "#f59e0b",
          values: ema.map((value) =>
            value === undefined ? null : Number(value.toFixed(6))
          )
        },
        {
          key: "rsi",
          label: `RSI ${this.rsiPeriod}`,
          panel: "oscillator",
          color: "#22c55e",
          values: rsi.map((value) =>
            value === undefined ? null : Number(value.toFixed(6))
          )
        }
      ]
    };
  }

  /**
   * Exponential Moving Average.
   * First value is seeded with SMA of the first `emaPeriod` closes.
   * Returns an array aligned 1:1 with `candles`; positions before
   * the warmup period are undefined.
   */
  private computeEma(candles: Candle[]): (number | undefined)[] {
    const k = 2 / (this.emaPeriod + 1);
    const result: (number | undefined)[] = new Array(candles.length).fill(undefined);

    if (candles.length < this.emaPeriod) {
      return result;
    }

    // Seed: SMA of first emaPeriod candles
    let ema = 0;
    for (let i = 0; i < this.emaPeriod; i += 1) {
      ema += candles[i]!.close;
    }
    ema /= this.emaPeriod;
    result[this.emaPeriod - 1] = ema;

    for (let i = this.emaPeriod; i < candles.length; i += 1) {
      ema = candles[i]!.close * k + ema * (1 - k);
      result[i] = ema;
    }

    return result;
  }

  /**
   * Relative Strength Index using Wilder's smoothing.
   * Returns an array aligned 1:1 with `candles`; positions before the
   * warmup period (rsiPeriod + 1 bars) are undefined.
   */
  private computeRsi(candles: Candle[]): (number | undefined)[] {
    const result: (number | undefined)[] = new Array(candles.length).fill(undefined);

    if (candles.length <= this.rsiPeriod) {
      return result;
    }

    // Compute initial average gain/loss from the first rsiPeriod price changes
    let avgGain = 0;
    let avgLoss = 0;

    for (let i = 1; i <= this.rsiPeriod; i += 1) {
      const change = candles[i]!.close - candles[i - 1]!.close;
      if (change > 0) {
        avgGain += change;
      } else {
        avgLoss += Math.abs(change);
      }
    }

    avgGain /= this.rsiPeriod;
    avgLoss /= this.rsiPeriod;

    const rsiAt = (ag: number, al: number): number => {
      if (al === 0) return 100;
      const rs = ag / al;
      return 100 - 100 / (1 + rs);
    };

    result[this.rsiPeriod] = rsiAt(avgGain, avgLoss);

    // Wilder smoothing for subsequent bars
    for (let i = this.rsiPeriod + 1; i < candles.length; i += 1) {
      const change = candles[i]!.close - candles[i - 1]!.close;
      const gain = change > 0 ? change : 0;
      const loss = change < 0 ? Math.abs(change) : 0;

      avgGain = (avgGain * (this.rsiPeriod - 1) + gain) / this.rsiPeriod;
      avgLoss = (avgLoss * (this.rsiPeriod - 1) + loss) / this.rsiPeriod;

      result[i] = rsiAt(avgGain, avgLoss);
    }

    return result;
  }
}
