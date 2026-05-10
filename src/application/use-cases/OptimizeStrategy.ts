import type {
  BacktestMetrics,
  StrategyParamValue
} from "../../domain/entities/Backtest.js";
import { BacktestCalculator } from "../../domain/services/BacktestCalculator.js";
import { BacktestRequestSchema } from "../../shared/validation/backtestInput.js";
import type { IMarketDataProvider } from "../ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../ports/IStrategyFactory.js";
import type {
  OptimizationEvaluationCandidate,
  OptimizationEvaluator,
  OptimizationGridEntry
} from "./optimize-strategy/OptimizationEvaluator.js";
import { NativeWorkerOptimizationEvaluator } from "./optimize-strategy/NativeWorkerOptimizationEvaluator.js";

export type OptimizationMetric =
  | "score"
  | "robustScore"
  | "totalReturnPct"
  | "profitFactor"
  | "sharpeRatio"
  | "maxDrawdownPct"
  | "expectancyPct"
  | "winRatePct"
  | "totalTrades";

export interface OptimizationRobustMetadata {
  ownScore: number;
  neighborhoodScore: number | null;
  baseRobustScore: number | null;
  robustScore: number | null;
  validNeighborCount: number;
  requiredNeighborCount: number;
  lowNeighborhoodConfidence: boolean;
  profitFactorEligible: boolean;
  profitFactorPenalty: number;
  neighborhoodPenalty: number;
  rawScoreRank: number | null;
  robustRank: number | null;
}

export interface OptimizeStrategyRequest {
  symbol: string;
  period: string;
  interval: string;
  strategy: string;
  baseStrategyParams?: Record<string, StrategyParamValue>;
  grid: Record<string, StrategyParamValue[]>;
  sortBy?: OptimizationMetric;
  top?: number;
  maxCombinations?: number;
  minTrades?: number;
  maxDrawdownPct?: number;
  heatmapX?: string;
  heatmapY?: string;
  heatmapSlices?: number;
}

export interface OptimizationRunResult {
  rank: number;
  order: number;
  coordinates: number[];
  strategyParams: Record<string, StrategyParamValue>;
  metrics: BacktestMetrics;
  score: number;
  robust: OptimizationRobustMetadata;
}

export interface OptimizationSummary {
  validCandidates: number;
  invalidCandidates: number;
  robustEligibleCandidates: number;
  displayedResults: number;
  bestScore: number | null;
  bestRobustScore: number | null;
  bestReturnPct: number | null;
  bestDrawdownPct: number | null;
  bestProfitFactor: number | null;
  bestTradeCount: number | null;
}

export interface OptimizationHeatmapCell {
  xValue: StrategyParamValue;
  yValue?: StrategyParamValue;
  value: number | null;
}

export interface OptimizationHeatmap {
  title: string;
  xKey: string;
  yKey?: string;
  xValues: StrategyParamValue[];
  yValues?: StrategyParamValue[];
  cells: OptimizationHeatmapCell[];
}

export interface OptimizeStrategyResult {
  request: OptimizeStrategyRequest;
  candlesCount: number;
  totalCombinations: number;
  allCandidates: OptimizationRunResult[];
  topResults: OptimizationRunResult[];
  summary: OptimizationSummary;
  heatmaps: OptimizationHeatmap[];
  results: OptimizationRunResult[];
  stableRecommendation: OptimizationRunResult | null;
}

type RankedCandidate = OptimizationEvaluationCandidate;

const DEFAULT_MAX_COMBINATIONS = 1000;
const REQUIRED_NEIGHBOR_COUNT = 4;

export class OptimizeStrategyUseCase {
  constructor(
    private readonly marketDataProvider: IMarketDataProvider,
    private readonly strategyFactory: IStrategyFactory,
    private readonly calculator = new BacktestCalculator(),
    private readonly evaluator: OptimizationEvaluator = new NativeWorkerOptimizationEvaluator()
  ) {}

  async execute(input: OptimizeStrategyRequest): Promise<OptimizeStrategyResult> {
    const sortBy = input.sortBy ?? "profitFactor";
    const top = input.top ?? 10;
    const maxCombinations = input.maxCombinations ?? DEFAULT_MAX_COMBINATIONS;

    BacktestRequestSchema.parse({
      symbol: input.symbol,
      period: input.period,
      interval: input.interval,
      strategy: input.strategy,
      ...(input.baseStrategyParams ? { strategyParams: input.baseStrategyParams } : {})
    });

    const combinationEntries = buildGridCombinationEntries(input.grid);
    const totalCombinations = combinationEntries.length;

    if (totalCombinations === 0) {
      throw new Error("La optimizacion requiere al menos un parametro en --grid.");
    }

    if (totalCombinations > maxCombinations) {
      throw new Error(
        `Grid demasiado grande: ${totalCombinations} combinaciones (max ${maxCombinations}).`
      );
    }

    const candles = await this.marketDataProvider.getCandles({
      symbol: input.symbol,
      period: input.period,
      interval: input.interval
    });

    if (candles.length < 50) {
      throw new Error(
        "No hay suficientes velas para ejecutar optimizacion. Usa un periodo mayor."
      );
    }

    const validCandidates = await this.evaluator.evaluate({
      entries: combinationEntries,
      candles,
      strategy: input.strategy,
      strategyFactory: this.strategyFactory,
      calculator: this.calculator,
      ...(input.baseStrategyParams
        ? { baseStrategyParams: input.baseStrategyParams }
        : {}),
      ...(input.minTrades !== undefined ? { minTrades: input.minTrades } : {}),
      ...(input.maxDrawdownPct !== undefined
        ? { maxDrawdownPct: input.maxDrawdownPct }
        : {})
    });

    if (validCandidates.length === 0) {
      return {
        request: {
          ...input,
          sortBy,
          top,
          maxCombinations
        },
        candlesCount: candles.length,
        totalCombinations,
        allCandidates: [],
        topResults: [],
        summary: createOptimizationSummary(totalCombinations, [], []),
        heatmaps: buildOptimizationHeatmaps(input, []),
        results: [],
        stableRecommendation: null
      };
    }

    enrichRobustMetadata(validCandidates, input.grid);
    assignRawScoreRanks(validCandidates);

    const robustEligibleCandidates = assignRobustRanks(validCandidates);
    const stableRecommendation = robustEligibleCandidates[0]
      ? toDisplayedResult(robustEligibleCandidates[0].result, 1)
      : null;

    const rankedCandidates = selectDisplayedCandidates(validCandidates, robustEligibleCandidates, sortBy)
      .map((candidate, index) => toDisplayedResult(candidate.result, index + 1));
    const displayedCandidates = rankedCandidates.slice(0, top);

    return {
      request: {
        ...input,
        sortBy,
        top,
        maxCombinations
      },
      candlesCount: candles.length,
      totalCombinations,
      allCandidates: rankedCandidates,
      topResults: displayedCandidates,
      summary: createOptimizationSummary(totalCombinations, rankedCandidates, displayedCandidates),
      heatmaps: buildOptimizationHeatmaps(input, rankedCandidates),
      results: displayedCandidates,
      stableRecommendation
    };
  }
}

export function buildGridCombinations(
  grid: Record<string, StrategyParamValue[]>
): Array<Record<string, StrategyParamValue>> {
  const entries = Object.entries(grid).filter(([, values]) => values.length > 0);
  if (entries.length === 0) {
    return [];
  }

  return entries.reduce<Array<Record<string, StrategyParamValue>>>(
    (acc, [key, values]) =>
      acc.flatMap((combo) => values.map((value) => ({ ...combo, [key]: value }))),
    [{}]
  );
}

function buildGridCombinationEntries(
  grid: Record<string, StrategyParamValue[]>
): OptimizationGridEntry[] {
  const entries = Object.entries(grid).filter(([, values]) => values.length > 0);
  if (entries.length === 0) {
    return [];
  }

  return entries.reduce<OptimizationGridEntry[]>(
    (acc, [key, values], dimensionIndex) =>
      acc.flatMap((entry) =>
        values.map((value, valueIndex) => ({
          combo: { ...entry.combo, [key]: value },
          coordinates: updateCoordinates(entry.coordinates, dimensionIndex, valueIndex),
          order: 0
        }))
      ),
    [{ combo: {}, coordinates: [], order: 0 }]
  ).map((entry, order) => ({ ...entry, order }));
}

function compareByMetric(
  left: BacktestMetrics,
  right: BacktestMetrics,
  metric: Exclude<OptimizationMetric, "score" | "robustScore">
): number {
  const leftValue = left[metric];
  const rightValue = right[metric];

  if (metric === "maxDrawdownPct") {
    return leftValue - rightValue;
  }

  return rightValue - leftValue;
}

function createOptimizationSummary(
  totalCombinations: number,
  allCandidates: OptimizationRunResult[],
  displayedCandidates: OptimizationRunResult[]
): OptimizationSummary {
  const bestCandidate = allCandidates[0] ?? null;
  const bestRobustCandidate = allCandidates.find(
    (candidate) => candidate.robust.robustScore !== null
  ) ?? null;

  return {
    validCandidates: allCandidates.length,
    invalidCandidates: Math.max(0, totalCombinations - allCandidates.length),
    robustEligibleCandidates: allCandidates.filter(
      (candidate) => candidate.robust.robustScore !== null
    ).length,
    displayedResults: displayedCandidates.length,
    bestScore: bestCandidate?.score ?? null,
    bestRobustScore: bestRobustCandidate?.robust.robustScore ?? null,
    bestReturnPct: bestCandidate?.metrics.totalReturnPct ?? null,
    bestDrawdownPct: bestCandidate?.metrics.maxDrawdownPct ?? null,
    bestProfitFactor: bestCandidate?.metrics.profitFactor ?? null,
    bestTradeCount: bestCandidate?.metrics.totalTrades ?? null
  };
}

function buildOptimizationHeatmaps(
  request: Pick<
    OptimizeStrategyRequest,
    "grid" | "heatmapX" | "heatmapY" | "heatmapSlices"
  >,
  candidates: OptimizationRunResult[]
): OptimizationHeatmap[] {
  const gridEntries = Object.entries(request.grid).filter(([, values]) => values.length > 0);

  if (gridEntries.length === 0) {
    return [];
  }

  if (gridEntries.length === 1) {
    const firstEntry = gridEntries[0];
    if (!firstEntry) {
      return [];
    }

    const [xKey, xValues] = firstEntry;
    return [
      {
        title: `Heatmap ${xKey}`,
        xKey,
        xValues,
        cells: xValues.map((xValue) => ({
          xValue,
          value:
            candidates.find((candidate) => candidate.strategyParams[xKey] === xValue)?.robust
              .robustScore ??
            candidates.find((candidate) => candidate.strategyParams[xKey] === xValue)?.score ??
            null
        }))
      }
    ];
  }

  const selectedAxes = selectHeatmapAxes(gridEntries, request.heatmapX, request.heatmapY);
  const xEntry = selectedAxes[0];
  const yEntry = selectedAxes[1];

  if (!xEntry || !yEntry) {
    return [];
  }

  const [xKey, xValues] = xEntry;
  const [yKey, yValues] = yEntry;
  const remainingEntries = gridEntries.filter(
    ([key]) => key !== xKey && key !== yKey
  );

  if (remainingEntries.length === 0) {
    return [createHeatmapMatrix(`Heatmap ${yKey} x ${xKey}`, xKey, xValues, yKey, yValues, candidates)];
  }

  const maxSlices = request.heatmapSlices ?? 3;
  const sliceDefinitions = buildHeatmapSlices(remainingEntries, candidates).slice(0, maxSlices);

  return sliceDefinitions.map((sliceDefinition, index) => {
    const filteredCandidates = candidates.filter((candidate) =>
      Object.entries(sliceDefinition).every(
        ([key, value]) => candidate.strategyParams[key] === value
      )
    );
    const sliceLabel = Object.entries(sliceDefinition)
      .map(([key, value]) => `${key}=${value}`)
      .join(", ");

    return createHeatmapMatrix(
      `Heatmap ${index + 1}: ${yKey} x ${xKey} | ${sliceLabel}`,
      xKey,
      xValues,
      yKey,
      yValues,
      filteredCandidates
    );
  });
}

function selectHeatmapAxes(
  gridEntries: Array<[string, StrategyParamValue[]]>,
  heatmapX?: string,
  heatmapY?: string
): Array<[string, StrategyParamValue[]]> {
  if (heatmapX && heatmapY) {
    const xEntry = gridEntries.find(([key]) => key === heatmapX);
    const yEntry = gridEntries.find(([key]) => key === heatmapY);

    if (!xEntry || !yEntry) {
      return gridEntries.slice(0, 2);
    }

    return [xEntry, yEntry];
  }

  return [...gridEntries]
    .sort((left, right) => right[1].length - left[1].length)
    .slice(0, 2);
}

function buildHeatmapSlices(
  remainingEntries: Array<[string, StrategyParamValue[]]>,
  candidates: OptimizationRunResult[]
): Array<Record<string, StrategyParamValue>> {
  const slices = new Map<
    string,
    {
      values: Record<string, StrategyParamValue>;
      score: number;
      order: number;
    }
  >();

  for (const candidate of candidates) {
    const values = Object.fromEntries(
      remainingEntries.map(([key]) => [key, candidate.strategyParams[key] ?? "n/a"])
    );
    const key = JSON.stringify(values);
    const score = candidate.robust.robustScore ?? candidate.score;
    const existing = slices.get(key);

    if (!existing || score > existing.score || (score === existing.score && candidate.order < existing.order)) {
      slices.set(key, {
        values,
        score,
        order: candidate.order
      });
    }
  }

  return [...slices.values()]
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .map((slice) => slice.values);
}

function createHeatmapMatrix(
  title: string,
  xKey: string,
  xValues: StrategyParamValue[],
  yKey: string,
  yValues: StrategyParamValue[],
  candidates: OptimizationRunResult[]
): OptimizationHeatmap {
  return {
    title,
    xKey,
    yKey,
    xValues,
    yValues,
    cells: yValues.flatMap((yValue) =>
      xValues.map((xValue) => ({
        xValue,
        yValue,
        value:
          candidates.find(
            (candidate) =>
              candidate.strategyParams[xKey] === xValue &&
              candidate.strategyParams[yKey] === yValue
          )?.robust.robustScore ??
          candidates.find(
            (candidate) =>
              candidate.strategyParams[xKey] === xValue &&
              candidate.strategyParams[yKey] === yValue
          )?.score ??
          null
      }))
    )
  };
}

function enrichRobustMetadata(
  candidates: RankedCandidate[],
  grid: Record<string, StrategyParamValue[]>
): void {
  const gridSizes = Object.values(grid)
    .filter((values) => values.length > 0)
    .map((values) => values.length);
  const candidateByCoordinateKey = new Map(
    candidates.map((candidate) => [toCoordinateKey(candidate.coordinates), candidate] as const)
  );

  for (const candidate of candidates) {
    const neighbors = findNeighbors(candidate, gridSizes, candidateByCoordinateKey);
    const neighborScores = neighbors.map((neighbor) => neighbor.result.score);
    const neighborhoodScore = computeMedian(neighborScores);
    const profitFactorEligible = candidate.result.metrics.profitFactor >= 1;
    const profitFactorPenalty = computeProfitFactorPenalty(candidate.result.metrics.profitFactor);
    const neighborhoodPenalty = computeNeighborhoodPenalty(neighbors.length);
    const baseRobustScore =
      neighborhoodScore === null
        ? null
        : roundToFourDecimals(candidate.result.score * 0.4 + neighborhoodScore * 0.6);
    const robustScore =
      profitFactorEligible && baseRobustScore !== null
        ? roundToFourDecimals(baseRobustScore - profitFactorPenalty - neighborhoodPenalty)
        : null;

    candidate.result.robust = {
      ownScore: candidate.result.score,
      neighborhoodScore,
      baseRobustScore,
      robustScore,
      validNeighborCount: neighbors.length,
      requiredNeighborCount: REQUIRED_NEIGHBOR_COUNT,
      lowNeighborhoodConfidence: neighbors.length < REQUIRED_NEIGHBOR_COUNT,
      profitFactorEligible,
      profitFactorPenalty,
      neighborhoodPenalty,
      rawScoreRank: null,
      robustRank: null
    };
  }
}

function assignRawScoreRanks(candidates: RankedCandidate[]): void {
  [...candidates]
    .sort((left, right) => compareByRawScore(left, right))
    .forEach((candidate, index) => {
      candidate.result.robust.rawScoreRank = index + 1;
    });
}

function assignRobustRanks(candidates: RankedCandidate[]): RankedCandidate[] {
  const robustEligibleCandidates = candidates
    .filter((candidate) => candidate.result.robust.robustScore !== null)
    .sort((left, right) => compareByRobustScore(left, right));

  robustEligibleCandidates.forEach((candidate, index) => {
    candidate.result.robust.robustRank = index + 1;
  });

  return robustEligibleCandidates;
}

function selectDisplayedCandidates(
  validCandidates: RankedCandidate[],
  robustEligibleCandidates: RankedCandidate[],
  sortBy: OptimizationMetric
): RankedCandidate[] {
  if (sortBy === "robustScore") {
    return [...robustEligibleCandidates].sort((left, right) => compareByRobustScore(left, right));
  }

  if (sortBy === "score") {
    return [...validCandidates].sort((left, right) => compareByRawScore(left, right));
  }

  return [...validCandidates].sort((left, right) => {
    const byMetric = compareByMetric(
      left.result.metrics,
      right.result.metrics,
      sortBy as Exclude<OptimizationMetric, "score" | "robustScore">
    );

    return byMetric !== 0 ? byMetric : left.order - right.order;
  });
}

function compareByRawScore(left: RankedCandidate, right: RankedCandidate): number {
  return right.result.score - left.result.score || left.order - right.order;
}

function compareByRobustScore(left: RankedCandidate, right: RankedCandidate): number {
  const leftRobustScore = left.result.robust.robustScore ?? Number.NEGATIVE_INFINITY;
  const rightRobustScore = right.result.robust.robustScore ?? Number.NEGATIVE_INFINITY;

  return (
    rightRobustScore - leftRobustScore ||
    right.result.score - left.result.score ||
    left.order - right.order
  );
}

function findNeighbors(
  candidate: RankedCandidate,
  gridSizes: number[],
  candidateByCoordinateKey: Map<string, RankedCandidate>
): RankedCandidate[] {
  const neighborCoordinates = enumerateNeighborCoordinates(candidate.coordinates, gridSizes);
  return neighborCoordinates
    .map((coordinates) => candidateByCoordinateKey.get(toCoordinateKey(coordinates)))
    .filter((neighbor): neighbor is RankedCandidate => neighbor !== undefined);
}

function enumerateNeighborCoordinates(
  coordinates: number[],
  gridSizes: number[]
): number[][] {
  if (coordinates.length === 0) {
    return [];
  }

  const neighbors: number[][] = [];

  const walk = (dimensionIndex: number, current: number[], changed: boolean): void => {
    if (dimensionIndex === coordinates.length) {
      if (changed) {
        neighbors.push([...current]);
      }
      return;
    }

    const baseCoordinate = coordinates[dimensionIndex] ?? 0;
    const maxIndex = (gridSizes[dimensionIndex] ?? 1) - 1;

    for (const offset of [-1, 0, 1]) {
      const nextCoordinate = baseCoordinate + offset;
      if (nextCoordinate < 0 || nextCoordinate > maxIndex) {
        continue;
      }

      current.push(nextCoordinate);
      walk(dimensionIndex + 1, current, changed || offset !== 0);
      current.pop();
    }
  };

  walk(0, [], false);
  return neighbors;
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }

  const sortedValues = [...values].sort((left, right) => left - right);
  const middleIndex = Math.floor(sortedValues.length / 2);

  if (sortedValues.length % 2 === 1) {
    return roundToFourDecimals(sortedValues[middleIndex] ?? 0);
  }

  const leftMiddle = sortedValues[middleIndex - 1] ?? 0;
  const rightMiddle = sortedValues[middleIndex] ?? 0;
  return roundToFourDecimals((leftMiddle + rightMiddle) / 2);
}

function computeProfitFactorPenalty(profitFactor: number): number {
  if (profitFactor < 1 || profitFactor >= 1.2) {
    return 0;
  }

  return roundToFourDecimals(10 * ((1.2 - profitFactor) / 0.2));
}

function computeNeighborhoodPenalty(validNeighborCount: number): number {
  if (validNeighborCount >= REQUIRED_NEIGHBOR_COUNT) {
    return 0;
  }

  return roundToFourDecimals(8 * ((REQUIRED_NEIGHBOR_COUNT - validNeighborCount) / REQUIRED_NEIGHBOR_COUNT));
}

function roundToFourDecimals(value: number): number {
  return Number(value.toFixed(4));
}

function toCoordinateKey(coordinates: number[]): string {
  return coordinates.join("|");
}

function updateCoordinates(
  coordinates: number[],
  dimensionIndex: number,
  valueIndex: number
): number[] {
  const nextCoordinates = [...coordinates];
  nextCoordinates[dimensionIndex] = valueIndex;
  return nextCoordinates;
}

function toDisplayedResult(result: OptimizationRunResult, rank: number): OptimizationRunResult {
  return {
    ...result,
    coordinates: [...result.coordinates],
    robust: { ...result.robust },
    rank
  };
}
