import type { StrategyParamValue } from "../../../domain/entities/Backtest.js";
import type { Candle } from "../../../domain/entities/Candle.js";
import type { BacktestCalculator } from "../../../domain/services/BacktestCalculator.js";
import type { IStrategyFactory } from "../../ports/IStrategyFactory.js";
import type { OptimizationRunResult } from "../OptimizeStrategy.js";

export interface OptimizationGridEntry {
  combo: Record<string, StrategyParamValue>;
  coordinates: number[];
  order: number;
}

export interface OptimizationEvaluationCandidate {
  order: number;
  coordinates: number[];
  result: OptimizationRunResult;
}

export interface OptimizationEvaluationRequest {
  entries: OptimizationGridEntry[];
  candles: Candle[];
  strategy: string;
  baseStrategyParams?: Record<string, StrategyParamValue>;
  strategyFactory: IStrategyFactory;
  calculator: BacktestCalculator;
  minTrades?: number;
  maxDrawdownPct?: number;
}

export interface OptimizationEvaluator {
  evaluate(
    request: OptimizationEvaluationRequest
  ): Promise<OptimizationEvaluationCandidate[]>;
}
