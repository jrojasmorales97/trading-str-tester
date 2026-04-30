import type { ITakeProfitStrategy } from "../../domain/strategies/ITakeProfitStrategy.js";

export interface ITakeProfitStrategyFactory {
  create(name: string, params?: Record<string, number>): ITakeProfitStrategy;
  supportedStrategies(): string[];
}
