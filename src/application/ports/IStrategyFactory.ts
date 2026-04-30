import type { IStrategy } from "../../domain/strategies/IStrategy.js";

export interface IStrategyFactory {
  create(name: string, params?: Record<string, number>): IStrategy;
  supportedStrategies(): string[];
}
