import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  StrategySignal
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
    const signals: StrategySignal[] = [];
    let previousSpread: number | null = null;

    for (let index = this.longWindow; index < candles.length; index += 1) {
      const shortSma = this.averageClose(candles, index - this.shortWindow, index);
      const longSma = this.averageClose(candles, index - this.longWindow, index);
      const spread = shortSma - longSma;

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

    return signals;
  }

  private averageClose(candles: Candle[], start: number, end: number): number {
    const slice = candles.slice(start, end);
    const sum = slice.reduce((acc, candle) => acc + candle.close, 0);
    return sum / slice.length;
  }
}
