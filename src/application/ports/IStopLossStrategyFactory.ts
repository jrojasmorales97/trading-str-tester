import type { IStopLossStrategy } from "../../domain/strategies/IStopLossStrategy.js";

export interface IStopLossStrategyFactory {
  create(name: string, params?: Record<string, number>): IStopLossStrategy;
  supportedStrategies(): string[];
}
