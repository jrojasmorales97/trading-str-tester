import type { IStrategy } from "../../domain/strategies/IStrategy.js";
import type { StrategyParamValue } from "../../domain/entities/Backtest.js";

export interface IStrategyFactory {
  create(name: string, params?: Record<string, StrategyParamValue>): IStrategy;
  supportedStrategies(): string[];
}
