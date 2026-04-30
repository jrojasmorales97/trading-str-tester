import type { ITakeProfitStrategyFactory } from "../../application/ports/ITakeProfitStrategyFactory.js";
import type { ITakeProfitStrategy } from "../../domain/strategies/ITakeProfitStrategy.js";
import { FixedPercentTakeProfitStrategy } from "./FixedPercentTakeProfitStrategy.js";

export class TakeProfitStrategyFactory implements ITakeProfitStrategyFactory {
  create(name: string, params?: Record<string, number>): ITakeProfitStrategy {
    if (name === "fixed-pct") {
      return new FixedPercentTakeProfitStrategy(params?.percent ?? 5);
    }

    throw new Error(`Estrategia de take profit no soportada: ${name}`);
  }

  supportedStrategies(): string[] {
    return ["fixed-pct"];
  }
}
