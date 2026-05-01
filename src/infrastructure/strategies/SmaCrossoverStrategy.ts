import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  StrategySignal,
  StrategyVisualData
} from "../../domain/strategies/IStrategy.js";

export class SmaCrossoverStrategy implements IStrategy {
  readonly name = "sma-crossover";

  constructor(
    private readonly shortWindow = 10,
    private readonly longWindow = 30
  ) {
    if (shortWindow >= longWindow) {
      throw new Error("shortWindow debe ser menor que longWindow.");
    }
  }

  generateSignals(candles: Candle[]): StrategySignal[] {
    return this.generateVisualData(candles).signals;
  }

  generateVisualData(candles: Candle[]): StrategyVisualData {
    const signals: StrategySignal[] = [];
    const shortSeries: Array<number | null> = new Array(candles.length).fill(null);
    const longSeries: Array<number | null> = new Array(candles.length).fill(null);
    let previousSpread: number | null = null;

    for (let index = this.longWindow; index < candles.length; index += 1) {
      const shortSma = this.averageClose(candles, index - this.shortWindow, index);
      const longSma = this.averageClose(candles, index - this.longWindow, index);
      const spread = shortSma - longSma;

      shortSeries[index] = Number(shortSma.toFixed(6));
      longSeries[index] = Number(longSma.toFixed(6));

      if (previousSpread !== null) {
        if (previousSpread <= 0 && spread > 0) {
          signals.push({ index, action: "buy" });
        }
        if (previousSpread >= 0 && spread < 0) {
          signals.push({ index, action: "sell" });
        }
      }

      previousSpread = spread;
    }

    return {
      signals,
      indicatorSeries: [
        {
          key: "sma-short",
          label: `SMA ${this.shortWindow}`,
          panel: "price",
          color: "#f59e0b",
          values: shortSeries
        },
        {
          key: "sma-long",
          label: `SMA ${this.longWindow}`,
          panel: "price",
          color: "#06b6d4",
          values: longSeries
        }
      ]
    };
  }

  private averageClose(candles: Candle[], start: number, end: number): number {
    const slice = candles.slice(start, end);
    const sum = slice.reduce((acc, candle) => acc + candle.close, 0);
    return sum / slice.length;
  }
}
