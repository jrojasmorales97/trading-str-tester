import type { StrategyParamValue } from "../../../domain/entities/Backtest.js";
import type { IMarketDataProvider } from "../../../application/ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../../../application/ports/IStrategyFactory.js";
import {
  OptimizeStrategyUseCase,
  type OptimizationMetric,
  type OptimizeStrategyResult
} from "../../../application/use-cases/OptimizeStrategy.js";
import { NativeWorkerOptimizationEvaluator } from "../../../application/use-cases/optimize-strategy/NativeWorkerOptimizationEvaluator.js";
import { SerialOptimizationEvaluator } from "../../../application/use-cases/optimize-strategy/SerialOptimizationEvaluator.js";
import { BinanceMarketDataProvider } from "../../../infrastructure/data/BinanceMarketDataProvider.js";
import { StrategyFactory } from "../../../infrastructure/strategies/StrategyFactory.js";
import {
  Spinner,
  accent,
  cyber,
  dim,
  divider,
  error,
  ok,
  row,
  sectionHeader,
  title,
  warn
} from "../ui/theme.js";

export interface OptimizeCliOptions {
  symbol?: string;
  period?: string;
  interval?: string;
  strategy?: string;
  grid?: string[];
  param?: string[];
  sortBy?: string;
  top?: number;
  maxCombinations?: number;
  minTrades?: number;
  maxDrawdown?: number;
  workers?: number;
  noParallel?: boolean;
  heatmapX?: string;
  heatmapY?: string;
  heatmapSlices?: number;
}

export interface OptimizeDependencies {
  marketDataProvider?: IMarketDataProvider;
  strategyFactory?: IStrategyFactory;
}

export async function runOptimize(
  options: OptimizeCliOptions,
  dependencies: OptimizeDependencies = {}
): Promise<void> {
  if (!options.symbol || !options.period || !options.interval || !options.strategy) {
    throw new Error("optimize requiere --symbol, --period, --interval y --strategy.");
  }

  const grid = parseGridSpecs(options.grid ?? []);
  const baseStrategyParams = parseParamSpecs(options.param ?? []);
  const sortBy = parseOptimizationMetric(options.sortBy ?? "profit-factor");
  const { workers, parallel } = parseParallelMode({
    ...(options.workers !== undefined ? { workers: options.workers } : {}),
    ...(options.noParallel !== undefined ? { noParallel: options.noParallel } : {})
  });
  const heatmapAxes = parseHeatmapAxes({
    ...(options.heatmapX !== undefined ? { heatmapX: options.heatmapX } : {}),
    ...(options.heatmapY !== undefined ? { heatmapY: options.heatmapY } : {})
  });
  validateHeatmapAxes(grid, heatmapAxes);
  const heatmapSlices = parseHeatmapSlices(options.heatmapSlices);
  void { ...heatmapAxes, heatmapSlices };

  const evaluator = !parallel
    ? new SerialOptimizationEvaluator()
    : new NativeWorkerOptimizationEvaluator(
        workers !== undefined ? { workerCount: workers } : undefined
      );

  const useCase = new OptimizeStrategyUseCase(
    dependencies.marketDataProvider ?? new BinanceMarketDataProvider(),
    dependencies.strategyFactory ?? new StrategyFactory(),
    undefined,
    evaluator
  );

  const spinner = new Spinner();
  spinner.start("Fetching market data and optimizing grid...");

  try {
    const result = await useCase.execute({
      symbol: options.symbol,
      period: options.period,
      interval: options.interval,
      strategy: options.strategy,
      baseStrategyParams,
      grid,
      sortBy,
      top: options.top ?? 10,
      maxCombinations: options.maxCombinations ?? 1000,
      ...(heatmapAxes.heatmapX ? { heatmapX: heatmapAxes.heatmapX } : {}),
      ...(heatmapAxes.heatmapY ? { heatmapY: heatmapAxes.heatmapY } : {}),
      heatmapSlices,
      ...(options.minTrades !== undefined ? { minTrades: options.minTrades } : {}),
      ...(options.maxDrawdown !== undefined ? { maxDrawdownPct: options.maxDrawdown } : {})
    });
    spinner.stop("Optimization complete.");
    printOptimizationReport(result, sortBy);
  } catch (err) {
    spinner.fail("Optimization failed.");
    throw err;
  }
}

export function collectOption(value: string, previous: string[] = []): string[] {
  previous.push(value);
  return previous;
}

export function parseGridSpecs(specs: string[]): Record<string, StrategyParamValue[]> {
  const grid: Record<string, StrategyParamValue[]> = {};

  for (const spec of specs) {
    const [rawKey, rawValues] = splitSpec(spec);
    const key = normalizeParamKey(rawKey);
    const values = rawValues
      .split(/[,\s]+/)
      .map((value) => value.trim())
      .filter((value) => value.length > 0)
      .map((value) => parseParamValue(value));

    if (values.length === 0) {
      throw new Error(`Grid invalido: ${spec}`);
    }

    grid[key] = values;
  }

  return grid;
}

export function parseParamSpecs(specs: string[]): Record<string, StrategyParamValue> {
  const params: Record<string, StrategyParamValue> = {};

  for (const spec of specs) {
    const [rawKey, rawValue] = splitSpec(spec);
    params[normalizeParamKey(rawKey)] = parseParamValue(rawValue.trim());
  }

  return params;
}

function splitSpec(spec: string): [string, string] {
  const separatorIndex = spec.indexOf("=");
  if (separatorIndex <= 0 || separatorIndex === spec.length - 1) {
    throw new Error(`Parametro invalido: ${spec}. Usa formato key=value.`);
  }

  return [spec.slice(0, separatorIndex).trim(), spec.slice(separatorIndex + 1).trim()];
}

function normalizeParamKey(key: string): string {
  return key.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function parseParamValue(value: string): StrategyParamValue {
  if (value === "true") return true;
  if (value === "false") return false;

  const numeric = Number(value);
  if (value !== "" && Number.isFinite(numeric)) {
    return numeric;
  }

  return value;
}

export function parseOptimizationMetric(value: string): OptimizationMetric {
  const normalized = normalizeParamKey(value);
  const aliases: Record<string, OptimizationMetric> = {
    return: "totalReturnPct",
    totalReturn: "totalReturnPct",
    totalReturnPct: "totalReturnPct",
    profitFactor: "profitFactor",
    sharpe: "sharpeRatio",
    sharpeRatio: "sharpeRatio",
    drawdown: "maxDrawdownPct",
    maxDrawdown: "maxDrawdownPct",
    maxDrawdownPct: "maxDrawdownPct",
    expectancy: "expectancyPct",
    expectancyPct: "expectancyPct",
    winRate: "winRatePct",
    winRatePct: "winRatePct",
    trades: "totalTrades",
    totalTrades: "totalTrades",
    score: "score",
    robustScore: "robustScore"
  };

  const metric = aliases[normalized];
  if (!metric) {
    throw new Error(`Metrica de orden no soportada: ${value}`);
  }

  return metric;
}

export function parseWorkerCount(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Number.isInteger(value) || value < 1) {
    throw new Error("workers debe ser un entero positivo.");
  }

  return value;
}

export function parseParallelMode(options: {
  workers?: number;
  noParallel?: boolean;
}): {
  workers?: number;
  parallel: boolean;
} {
  const workers = parseWorkerCount(options.workers);

  if (options.noParallel || workers === 1) {
    return {
      workers: 1,
      parallel: false
    };
  }

  return {
    ...(workers !== undefined ? { workers } : {}),
    parallel: true
  };
}

export function parseHeatmapAxes(options: {
  heatmapX?: string;
  heatmapY?: string;
}): {
  heatmapX?: string;
  heatmapY?: string;
} {
  if ((options.heatmapX && !options.heatmapY) || (!options.heatmapX && options.heatmapY)) {
    throw new Error("heatmap-x y heatmap-y deben usarse juntos.");
  }

  if (!options.heatmapX || !options.heatmapY) {
    return {};
  }

  return {
    heatmapX: normalizeParamKey(options.heatmapX),
    heatmapY: normalizeParamKey(options.heatmapY)
  };
}

export function parseHeatmapSlices(value: number | undefined): number {
  if (value === undefined) {
    return 3;
  }

  if (!Number.isInteger(value) || value < 1) {
    throw new Error("heatmap-slices debe ser un entero positivo.");
  }

  return value;
}

function validateHeatmapAxes(
  grid: Record<string, StrategyParamValue[]>,
  axes: {
    heatmapX?: string;
    heatmapY?: string;
  }
): void {
  if (!axes.heatmapX || !axes.heatmapY) {
    return;
  }

  if (axes.heatmapX === axes.heatmapY) {
    throw new Error("heatmap-x y heatmap-y no pueden apuntar al mismo parametro.");
  }

  const gridKeys = new Set(Object.keys(grid));
  if (!gridKeys.has(axes.heatmapX)) {
    throw new Error(`heatmap-x desconocido: ${axes.heatmapX}`);
  }

  if (!gridKeys.has(axes.heatmapY)) {
    throw new Error(`heatmap-y desconocido: ${axes.heatmapY}`);
  }
}

export function printOptimizationReport(
  result: OptimizeStrategyResult,
  sortBy: OptimizationMetric
): void {
  console.log(`\n${divider()}`);
  console.log(sectionHeader("GRID OPTIMIZATION"));
  console.log(divider());
  console.log(row("Symbol", accent(result.request.symbol)));
  console.log(row("Period", accent(result.request.period)));
  console.log(row("Interval", accent(result.request.interval)));
  console.log(row("Strategy", accent(result.request.strategy)));
  console.log(row("Candles", cyber(String(result.candlesCount))));
  console.log(row("Combinations", cyber(String(result.totalCombinations))));
  console.log(row("Sorted By", cyber(sortBy)));
  if (result.request.minTrades !== undefined) {
    console.log(row("Min Trades", cyber(String(result.request.minTrades))));
  }
  if (result.request.maxDrawdownPct !== undefined) {
    console.log(row("Max Drawdown", cyber(`${result.request.maxDrawdownPct}%`)));
  }

  console.log(`\n${title("Executive resume")}`);
  console.log(row("Valid Rows", cyber(String(result.summary.validCandidates))));
  console.log(row("Invalid Rows", cyber(String(result.summary.invalidCandidates))));
  console.log(
    row(
      "Execution",
      cyber(result.totalCombinations >= 24 ? "parallel-capable" : "serial-threshold")
    )
  );
  console.log(row("Best Score", cyber(fmtNullable(result.summary.bestScore))));
  console.log(row("Best Robust", cyber(fmtNullable(result.summary.bestRobustScore))));
  console.log(
    row("Best Return", cyber(formatPercentNullable(result.summary.bestReturnPct)))
  );
  console.log(
    row("Best DD", cyber(formatPercentNullable(result.summary.bestDrawdownPct)))
  );
  console.log(
    row("Best PF", cyber(fmtNullable(result.summary.bestProfitFactor)))
  );
  console.log(
    row(
      "Best Trades",
      cyber(
        result.summary.bestTradeCount === null ? "n/a" : String(result.summary.bestTradeCount)
      )
    )
  );
  console.log(row("Sort Metric", cyber(sortBy)));

  console.log(`\n${title("Top combinations")}`);
  if (result.topResults.length === 0) {
    console.log(warn("No optimization results."));
  } else {
    for (const run of result.topResults) {
      const params = Object.entries(run.strategyParams)
        .map(([key, value]) => `${key}=${value}`)
        .join(" ");
      const metrics = run.metrics;
      const robustSegment =
        run.robust.robustScore === null
          ? ""
          : `  ${accent("Robust")} ${fmt(run.robust.robustScore)}`;

      console.log(
        `${dim(String(run.rank).padStart(2, "0"))} ` +
          `${accent("Score")} ${fmt(run.score)}` +
          robustSegment +
          `  ${accent("PF")} ${fmt(metrics.profitFactor)}  ` +
          `${accent("Ret")} ${fmt(metrics.totalReturnPct)}%  ` +
          `${accent("DD")} ${fmt(metrics.maxDrawdownPct)}%  ` +
          `${accent("Win")} ${fmt(metrics.winRatePct)}%  ` +
          `${accent("Trades")} ${metrics.totalTrades}  ` +
          dim(params)
      );
    }
  }

  console.log(`\n${title("Robust recommendation")}`);

  if (!result.stableRecommendation) {
    console.log(warn("No stable recommendation available."));
    console.log(
      dim(
        "No robust-eligible combinations passed filters, profit-factor, and neighborhood requirements."
      )
    );
  } else {
    const recommendation = result.stableRecommendation;
    const recommendationParams = Object.entries(recommendation.strategyParams)
      .map(([key, value]) => `${key}=${value}`)
      .join(" ");
    const confidenceLabel = recommendation.robust.lowNeighborhoodConfidence
      ? `low neighborhood confidence (${recommendation.robust.validNeighborCount}/${recommendation.robust.requiredNeighborCount} valid neighbors)`
      : `full neighborhood confidence (${recommendation.robust.validNeighborCount}/${recommendation.robust.requiredNeighborCount}+ valid neighbors)`;
    const explanation = recommendation.robust.lowNeighborhoodConfidence
      ? "This combination was selected because it has a strong score and nearby parameter combinations also perform well. It was penalized for limited valid neighbors."
      : "This combination was selected because it has a strong score and nearby parameter combinations also perform well.";

    console.log(dim(recommendationParams));
    console.log(`Reason: Raw score: ${fmt(recommendation.score)}`);
    console.log(`Reason: Neighborhood score: ${fmtNullable(recommendation.robust.neighborhoodScore)}`);
    console.log(`Reason: Robust score: ${fmtNullable(recommendation.robust.robustScore)}`);
    console.log(`Reason: Rank by raw score: ${recommendation.robust.rawScoreRank ?? "n/a"}`);
    console.log(`Reason: Rank by robust score: ${recommendation.robust.robustRank ?? "n/a"}`);
    console.log(`Reason: Profit factor: ${fmt(recommendation.metrics.profitFactor)}`);
    console.log(`Reason: Max drawdown: ${fmt(recommendation.metrics.maxDrawdownPct)}%`);
    console.log(`Reason: Trades: ${recommendation.metrics.totalTrades}`);
    console.log(`Reason: Confidence: ${confidenceLabel}`);
    console.log(explanation);
  }

  const heatmapTitle = result.heatmaps.length > 1 ? "Heatmaps" : "Heatmap";
  console.log(`\n${title(heatmapTitle)}`);
  printHeatmap(result);
  console.log(divider());
}

function fmt(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "n/a";
}

function fmtNullable(value: number | null): string {
  return value === null ? "n/a" : fmt(value);
}

function formatPercentNullable(value: number | null): string {
  return value === null ? "n/a" : `${fmt(value)}%`;
}

function printHeatmap(result: OptimizeStrategyResult): void {
  if (result.heatmaps.length === 0) {
    console.log(dim("Heatmap unavailable: no grid parameters were provided."));
    return;
  }

  for (const heatmap of result.heatmaps) {
    console.log(dim(heatmap.title));
    if (!heatmap.yKey || !heatmap.yValues) {
      printOneDimensionalHeatmap(heatmap);
      continue;
    }

    printMatrixHeatmap(heatmap);
  }
}

function printOneDimensionalHeatmap(heatmap: OptimizeStrategyResult["heatmaps"][number]): void {
  const valueMap = new Map(
    heatmap.cells.map((cell) => [String(cell.xValue), cell.value] as const)
  );
  const scale = createHeatmapScale(heatmap.cells.map((cell) => cell.value));

  console.log(dim(`${heatmap.xKey}: ${heatmap.xValues.join(" | ")}`));
  console.log(
    heatmap.xValues
      .map((axisValue) => formatHeatmapCell(valueMap.get(String(axisValue)) ?? null, scale))
      .join(" ")
  );
}

function printMatrixHeatmap(heatmap: OptimizeStrategyResult["heatmaps"][number]): void {
  const cellMap = new Map(
    heatmap.cells.map((cell) => [`${String(cell.yValue)}::${String(cell.xValue)}`, cell.value] as const)
  );
  const scale = createHeatmapScale(heatmap.cells.map((cell) => cell.value));

  console.log(dim(`Y=${heatmap.yKey} | X=${heatmap.xKey}`));
  console.log(
    `      ${heatmap.xValues.map((value) => String(value).padStart(6, " ")).join(" ")}`
  );

  for (const yValue of heatmap.yValues ?? []) {
    const rowLabel = String(yValue).padStart(5, " ");
    const cells = heatmap.xValues
      .map((xValue) => formatHeatmapCell(cellMap.get(`${String(yValue)}::${String(xValue)}`) ?? null, scale))
      .join(" ");
    console.log(`${rowLabel} ${cells}`);
  }
}

function createHeatmapScale(values: Array<number | null>): { min: number; max: number } | null {
  const numericValues = values.filter((value): value is number => value !== null);

  if (numericValues.length === 0) {
    return null;
  }

  return {
    min: Math.min(...numericValues),
    max: Math.max(...numericValues)
  };
}

function formatHeatmapCell(
  value: number | null,
  scale: { min: number; max: number } | null
): string {
  if (value === null) {
    return dim("    --");
  }

  const formatted = value.toFixed(1).padStart(6, " ");
  if (!scale || scale.max === scale.min) {
    return cyber(formatted);
  }

  const normalized = (value - scale.min) / (scale.max - scale.min);
  if (normalized >= 0.67) {
    return ok(formatted);
  }

  if (normalized >= 0.34) {
    return warn(formatted);
  }

  return error(formatted);
}
