import type { IStopLossStrategyFactory } from "../../application/ports/IStopLossStrategyFactory.js";
import type { IStopLossStrategy } from "../../domain/strategies/IStopLossStrategy.js";
import { FixedPercentStopLossStrategy } from "./FixedPercentStopLossStrategy.js";

export class StopLossStrategyFactory implements IStopLossStrategyFactory {
  create(name: string, params?: Record<string, number>): IStopLossStrategy {
    if (name === "fixed-pct") {
      return new FixedPercentStopLossStrategy(params?.percent ?? 2);
    }

    throw new Error(`Estrategia de stop loss no soportada: ${name}`);
  }

  supportedStrategies(): string[] {
    return ["fixed-pct"];
  }
}
