import type {
  BacktestMetrics,
  StrategyParamValue
} from "../../../domain/entities/Backtest.js";
import type { Candle } from "../../../domain/entities/Candle.js";
import type { BacktestCalculator } from "../../../domain/services/BacktestCalculator.js";
import type { IStrategyFactory } from "../../ports/IStrategyFactory.js";
import type { OptimizationRobustMetadata, OptimizationRunResult } from "../OptimizeStrategy.js";
import type {
  OptimizationEvaluationCandidate,
  OptimizationEvaluationRequest,
  OptimizationGridEntry
} from "./OptimizationEvaluator.js";

interface OptimizationEvaluationRuntime {
  candles: Candle[];
  strategy: string;
  baseStrategyParams?: Record<string, StrategyParamValue>;
  strategyFactory: IStrategyFactory;
  calculator: BacktestCalculator;
}

export function evaluateOptimizationEntry(
  entry: OptimizationGridEntry,
  request: OptimizationEvaluationRequest
): OptimizationEvaluationCandidate | null {
  return evaluateOptimizationEntryWithRuntime(entry, request, request);
}

export function evaluateOptimizationEntryWithRuntime(
  entry: OptimizationGridEntry,
  filters: Pick<OptimizationEvaluationRequest, "minTrades" | "maxDrawdownPct">,
  runtime: OptimizationEvaluationRuntime
): OptimizationEvaluationCandidate | null {
  const strategyParams = {
    ...(runtime.baseStrategyParams ?? {}),
    ...entry.combo
  };
  const strategy = runtime.strategyFactory.create(runtime.strategy, strategyParams);
  const visualData = strategy.generateVisualData?.(runtime.candles);
  const signals = visualData?.signals ?? strategy.generateSignals(runtime.candles);
  const summary = runtime.calculator.run(runtime.candles, signals);

  return buildCandidateFromMetrics(entry, strategyParams, summary.metrics, filters);
}

export function buildCandidateFromMetrics(
  entry: OptimizationGridEntry,
  strategyParams: Record<string, StrategyParamValue>,
  metrics: BacktestMetrics,
  filters: Pick<OptimizationEvaluationRequest, "minTrades" | "maxDrawdownPct">
): OptimizationEvaluationCandidate | null {
  if (!passesFilters(metrics, filters)) {
    return null;
  }

  const score = computeOptimizationScore(metrics);
  const result: OptimizationRunResult = {
    rank: 0,
    order: entry.order,
    coordinates: [...entry.coordinates],
    strategyParams,
    metrics,
    score,
    robust: createEmptyRobustMetadata(score, metrics.profitFactor >= 1)
  };

  return {
    order: entry.order,
    coordinates: entry.coordinates,
    result
  } satisfies OptimizationEvaluationCandidate;
}

export function passesFilters(
  metrics: BacktestMetrics,
  request: Pick<OptimizationEvaluationRequest, "minTrades" | "maxDrawdownPct">
): boolean {
  if (request.minTrades !== undefined && metrics.totalTrades < request.minTrades) {
    return false;
  }

  if (
    request.maxDrawdownPct !== undefined &&
    metrics.maxDrawdownPct > request.maxDrawdownPct
  ) {
    return false;
  }

  return true;
}

export function computeOptimizationScore(metrics: BacktestMetrics): number {
  if (metrics.totalTrades === 0) {
    return Number.NEGATIVE_INFINITY;
  }

  const tradeCountScore = Math.min(metrics.totalTrades, 100) * 0.03;
  return Number(
    (
      metrics.totalReturnPct * 1.5 +
      metrics.profitFactor * 8 +
      metrics.expectancyPct * 20 +
      metrics.sharpeRatio * 1.5 +
      metrics.winRatePct * 0.03 +
      tradeCountScore -
      metrics.maxDrawdownPct * 1.5
    ).toFixed(4)
  );
}

export function createEmptyRobustMetadata(
  ownScore: number,
  profitFactorEligible: boolean
): OptimizationRobustMetadata {
  return {
    ownScore,
    neighborhoodScore: null,
    baseRobustScore: null,
    robustScore: null,
    validNeighborCount: 0,
    requiredNeighborCount: 4,
    lowNeighborhoodConfidence: true,
    profitFactorEligible,
    profitFactorPenalty: 0,
    neighborhoodPenalty: 0,
    rawScoreRank: null,
    robustRank: null
  };
}

export function serializeParams(params: Record<string, StrategyParamValue>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(params).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
    )
  );
}
