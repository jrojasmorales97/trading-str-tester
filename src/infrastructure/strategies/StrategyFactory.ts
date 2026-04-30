import type { IStrategyFactory } from "../../application/ports/IStrategyFactory.js";
import type { IStrategy } from "../../domain/strategies/IStrategy.js";
import { SmaCrossoverStrategy } from "./SmaCrossoverStrategy.js";

export class StrategyFactory implements IStrategyFactory {
  create(name: string, params?: Record<string, number>): IStrategy {
    if (name === "sma-crossover") {
      const shortWindow = params?.shortWindow ?? 10;
      const longWindow = params?.longWindow ?? 30;
      return new SmaCrossoverStrategy(shortWindow, longWindow);
    }

    throw new Error(`Estrategia no soportada: ${name}`);
  }

  supportedStrategies(): string[] {
    return ["sma-crossover"];
  }
}
