import type { IStrategyFactory } from "../../application/ports/IStrategyFactory.js";
import type { IStrategy } from "../../domain/strategies/IStrategy.js";
import { BreakReentryH4RangeStrategy } from "./BreakReentryH4RangeStrategy.js";
import { RsiEmaStrategy } from "./RsiEmaStrategy.js";
import { SmaCrossoverStrategy } from "./SmaCrossoverStrategy.js";

export class StrategyFactory implements IStrategyFactory {
  create(name: string, params?: Record<string, number>): IStrategy {
    if (name === "sma-crossover") {
      const shortWindow = params?.shortWindow ?? 10;
      const longWindow = params?.longWindow ?? 30;
      return new SmaCrossoverStrategy(shortWindow, longWindow);
    }

    if (name === "rsi-ema") {
      const emaPeriod = params?.emaPeriod ?? 20;
      const rsiPeriod = params?.rsiPeriod ?? 14;
      const oversold = params?.oversold ?? 30;
      const overbought = params?.overbought ?? 70;
      return new RsiEmaStrategy(emaPeriod, rsiPeriod, oversold, overbought);
    }

    if (name === "break-reentry-h4-range") {
      return new BreakReentryH4RangeStrategy();
    }

    throw new Error(`Estrategia no soportada: ${name}`);
  }

  supportedStrategies(): string[] {
    return ["sma-crossover", "rsi-ema", "break-reentry-h4-range"];
  }
}
