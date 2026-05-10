import { describe, expect, it } from "vitest";
import {
  OptimizeStrategyUseCase,
  buildGridCombinations
} from "../../../src/application/use-cases/OptimizeStrategy.js";
import type { IMarketDataProvider } from "../../../src/application/ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../../../src/application/ports/IStrategyFactory.js";
import type {
  BacktestMetrics,
  StrategyParamValue
} from "../../../src/domain/entities/Backtest.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import { BacktestCalculator } from "../../../src/domain/services/BacktestCalculator.js";
import type { OptimizationEvaluator } from "../../../src/application/use-cases/optimize-strategy/OptimizationEvaluator.js";
import { NativeWorkerOptimizationEvaluator } from "../../../src/application/use-cases/optimize-strategy/NativeWorkerOptimizationEvaluator.js";
import { SerialOptimizationEvaluator } from "../../../src/application/use-cases/optimize-strategy/SerialOptimizationEvaluator.js";
import type { OptimizationWorkerRuntimeConfig } from "../../../src/application/use-cases/optimize-strategy/OptimizationWorkerThread.js";

class FakeMarketDataProvider implements IMarketDataProvider {
  async getCandles(): Promise<Candle[]> {
    return Array.from({ length: 80 }, (_, index) => ({
      timestamp: new Date(Date.UTC(2024, 0, 1, 0, index, 0)),
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      volume: 1000
    }));
  }
}

class ParamRegistry {
  private nextId = 1;
  private readonly idByKey = new Map<string, number>();
  private readonly keyById = new Map<number, string>();

  register(params: Record<string, StrategyParamValue>): number {
    const key = serializeParams(params);
    const existingId = this.idByKey.get(key);
    if (existingId !== undefined) {
      return existingId;
    }

    const id = this.nextId;
    this.nextId += 1;
    this.idByKey.set(key, id);
    this.keyById.set(id, key);
    return id;
  }

  getKeyById(id: number): string {
    const key = this.keyById.get(id);
    if (!key) {
      throw new Error(`No params registered for id ${id}`);
    }

    return key;
  }
}

class DeterministicStrategyFactory implements IStrategyFactory {
  constructor(private readonly registry: ParamRegistry) {}

  create(_name: string, params?: Record<string, StrategyParamValue>) {
    const strategyParams = params ?? {};
    const signalId = this.registry.register(strategyParams);

    return {
      name: "deterministic-optimizer-strategy",
      generateSignals: () => [
        { index: 1, action: "buy" as const, entryPrice: signalId },
        { index: 2, action: "sell" as const }
      ]
    };
  }

  supportedStrategies(): string[] {
    return ["sma-crossover"];
  }
}

class DeterministicCalculator extends BacktestCalculator {
  constructor(
    private readonly registry: ParamRegistry,
    private readonly metricsByParamKey: Map<string, BacktestMetrics>
  ) {
    super();
  }

  run(_candles: Candle[], signals: Array<{ entryPrice?: number }>) {
    const signalId = signals[0]?.entryPrice;
    if (signalId === undefined) {
      throw new Error("Missing deterministic signal id");
    }

    const paramKey = this.registry.getKeyById(signalId);
    const metrics = this.metricsByParamKey.get(paramKey);
    if (!metrics) {
      throw new Error(`Missing deterministic metrics for ${paramKey}`);
    }

    return {
      trades: [],
      equityCurve: [],
      metrics
    };
  }
}

describe("OptimizeStrategyUseCase", () => {
  it("construye el producto cartesiano del grid", () => {
    const combos = buildGridCombinations({
      tpPct: [0.2, 0.25],
      slPct: [0.8, 1]
    });

    expect(combos).toEqual([
      { tpPct: 0.2, slPct: 0.8 },
      { tpPct: 0.2, slPct: 1 },
      { tpPct: 0.25, slPct: 0.8 },
      { tpPct: 0.25, slPct: 1 }
    ]);
  });

  it("ordena resultados por retorno descendente", async () => {
    const useCase = createDeterministicUseCase([
      { params: { sellIndex: 2 }, metrics: makeMetricsForScore(80, { totalReturnPct: 12 }) },
      { params: { sellIndex: 3 }, metrics: makeMetricsForScore(90, { totalReturnPct: 6 }) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { sellIndex: [2, 3] },
      sortBy: "totalReturnPct"
    });

    expect(result.totalCombinations).toBe(2);
    expect(result.results[0]?.strategyParams.sellIndex).toBe(2);
    expect(result.results[0]?.metrics.totalReturnPct).toBeGreaterThan(
      result.results[1]?.metrics.totalReturnPct ?? Number.NEGATIVE_INFINITY
    );
  });

  it("devuelve resultados identicos y la misma recomendacion estable en ejecuciones deterministicas independientes", async () => {
    const entries = [
      { params: { step: 1 }, metrics: makeMetricsForScore(100, { profitFactor: 0.99 }) },
      { params: { step: 2 }, metrics: makeMetricsForScore(80) },
      { params: { step: 3 }, metrics: makeMetricsForScore(78) }
    ];
    const request = {
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "score" as const,
      top: 3
    };

    const firstUseCase = createDeterministicUseCase(entries);
    const secondUseCase = createDeterministicUseCase(entries);

    const [firstResult, secondResult] = await Promise.all([
      firstUseCase.execute(request),
      secondUseCase.execute(request)
    ]);

    expect(firstResult.results).toEqual(secondResult.results);
    expect(firstResult.stableRecommendation).toEqual(secondResult.stableRecommendation);
  });

  it("mantiene el orden original del grid cuando hay empates por score", async () => {
    const useCase = createDeterministicUseCase([
      { params: { step: 1 }, metrics: makeMetricsForScore(80) },
      { params: { step: 2 }, metrics: makeMetricsForScore(80) },
      { params: { step: 3 }, metrics: makeMetricsForScore(80) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "score",
      top: 3
    });

    expect(result.results.map((run) => run.strategyParams.step)).toEqual([1, 2, 3]);
    expect(result.results.map((run) => run.robust.rawScoreRank)).toEqual([1, 2, 3]);
  });

  it("incluye los limites exactos de minTrades y maxDrawdownPct al filtrar resultados", async () => {
    const useCase = createDeterministicUseCase([
      {
        params: { step: 1 },
        metrics: makeMetricsForScore(80, { totalTrades: 5, maxDrawdownPct: 10 })
      },
      {
        params: { step: 2 },
        metrics: makeMetricsForScore(85, { totalTrades: 4, maxDrawdownPct: 10 })
      },
      {
        params: { step: 3 },
        metrics: makeMetricsForScore(90, { totalTrades: 5, maxDrawdownPct: 10.01 })
      }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "score",
      minTrades: 5,
      maxDrawdownPct: 10,
      top: 3
    });

    expect(result.totalCombinations).toBe(3);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.strategyParams.step).toBe(1);
    expect(result.results[0]?.metrics.totalTrades).toBe(5);
    expect(result.results[0]?.metrics.maxDrawdownPct).toBe(10);
  });

  it("expone allCandidates, summary y heatmaps listos para el reporte", async () => {
    const useCase = createDeterministicUseCase([
      { params: { tpPct: 0.2, slPct: 0.8 }, metrics: makeMetricsForScore(75) },
      { params: { tpPct: 0.25, slPct: 0.8 }, metrics: makeMetricsForScore(81) },
      { params: { tpPct: 0.2, slPct: 1 }, metrics: makeMetricsForScore(78) },
      { params: { tpPct: 0.25, slPct: 1 }, metrics: makeMetricsForScore(84) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: {
        tpPct: [0.2, 0.25],
        slPct: [0.8, 1]
      },
      sortBy: "score",
      top: 2
    });

    expect(result.allCandidates).toHaveLength(4);
    expect(result.topResults).toHaveLength(2);
    expect(result.results).toEqual(result.topResults);
    expect(result.summary.validCandidates).toBe(4);
    expect(result.summary.invalidCandidates).toBe(0);
    expect(result.summary.displayedResults).toBe(2);
    expect(result.summary.bestScore).toBe(result.allCandidates[0]?.score ?? null);
    expect(result.heatmaps).toHaveLength(1);
    expect(result.heatmaps[0]).toMatchObject({
      xKey: "tpPct",
      yKey: "slPct",
      xValues: [0.2, 0.25],
      yValues: [0.8, 1]
    });
    expect(result.heatmaps[0]?.cells).toHaveLength(4);
    expect(result.allCandidates.map((candidate) => candidate.rank)).toEqual([1, 2, 3, 4]);
    expect(result.allCandidates.every((candidate) => candidate.coordinates.length === 2)).toBe(
      true
    );
  });

  it("respeta heatmapX/heatmapY explicitos y limita los slices en grids de 3 parametros", async () => {
    const useCase = createDeterministicUseCase([
      { params: { tpPct: 0.2, slPct: 0.8, regime: 1 }, metrics: makeMetricsForScore(70) },
      { params: { tpPct: 0.25, slPct: 0.8, regime: 1 }, metrics: makeMetricsForScore(72) },
      { params: { tpPct: 0.2, slPct: 1, regime: 1 }, metrics: makeMetricsForScore(74) },
      { params: { tpPct: 0.25, slPct: 1, regime: 1 }, metrics: makeMetricsForScore(76) },
      { params: { tpPct: 0.2, slPct: 0.8, regime: 2 }, metrics: makeMetricsForScore(82) },
      { params: { tpPct: 0.25, slPct: 0.8, regime: 2 }, metrics: makeMetricsForScore(84) },
      { params: { tpPct: 0.2, slPct: 1, regime: 2 }, metrics: makeMetricsForScore(86) },
      { params: { tpPct: 0.25, slPct: 1, regime: 2 }, metrics: makeMetricsForScore(88) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: {
        tpPct: [0.2, 0.25],
        slPct: [0.8, 1],
        regime: [1, 2]
      },
      heatmapX: "slPct",
      heatmapY: "tpPct",
      heatmapSlices: 1,
      sortBy: "score",
      top: 3
    });

    expect(result.heatmaps).toHaveLength(1);
    expect(result.heatmaps[0]).toMatchObject({
      xKey: "slPct",
      yKey: "tpPct",
      xValues: [0.8, 1],
      yValues: [0.2, 0.25]
    });
    expect(result.heatmaps[0]?.title).toContain("regime=2");
    expect(result.heatmaps[0]?.cells).toHaveLength(4);
  });

  it("filtra resultados por minimo de trades", async () => {
    const useCase = createDeterministicUseCase([
      { params: { sellIndex: 2 }, metrics: makeMetricsForScore(80, { totalTrades: 1 }) },
      { params: { sellIndex: 3 }, metrics: makeMetricsForScore(75, { totalTrades: 1 }) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { sellIndex: [2, 3] },
      minTrades: 2
    });

    expect(result.totalCombinations).toBe(2);
    expect(result.results).toHaveLength(0);
    expect(result.stableRecommendation).toBeNull();
  });

  it("calcula score cuando se ordena por score", async () => {
    const useCase = createDeterministicUseCase([
      { params: { sellIndex: 2 }, metrics: makeMetricsForScore(80) },
      { params: { sellIndex: 3 }, metrics: makeMetricsForScore(75) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { sellIndex: [2, 3] },
      sortBy: "score"
    });

    expect(result.results[0]?.score).toEqual(expect.any(Number));
  });

  it("detecta 8 vecinos validos en el centro de un grid 3x3", async () => {
    const useCase = createDeterministicUseCase([
      { params: { x: 0, y: 0 }, metrics: makeMetricsForScore(10) },
      { params: { x: 0, y: 1 }, metrics: makeMetricsForScore(20) },
      { params: { x: 0, y: 2 }, metrics: makeMetricsForScore(30) },
      { params: { x: 1, y: 0 }, metrics: makeMetricsForScore(40) },
      { params: { x: 1, y: 1 }, metrics: makeMetricsForScore(55) },
      { params: { x: 1, y: 2 }, metrics: makeMetricsForScore(50) },
      { params: { x: 2, y: 0 }, metrics: makeMetricsForScore(60) },
      { params: { x: 2, y: 1 }, metrics: makeMetricsForScore(70) },
      { params: { x: 2, y: 2 }, metrics: makeMetricsForScore(80) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: {
        x: [0, 1, 2],
        y: [0, 1, 2]
      },
      sortBy: "score",
      top: 9
    });

    const center = result.results.find(
      (run) => run.strategyParams.x === 1 && run.strategyParams.y === 1
    );

    expect(center).toBeDefined();
    expect(center?.robust.validNeighborCount).toBe(8);
    expect(center?.robust.lowNeighborhoodConfidence).toBe(false);
    expect(center?.robust.neighborhoodScore).toBeCloseTo(45, 3);
    expect(center?.robust.baseRobustScore).toBeCloseTo(49, 3);
    expect(center?.robust.robustScore).toBeCloseTo(49, 3);
  });

  it("penaliza confianza baja cuando un candidato intermedio solo tiene dos vecinos validos", async () => {
    const useCase = createDeterministicUseCase([
      { params: { step: 1 }, metrics: makeMetricsForScore(70) },
      { params: { step: 2 }, metrics: makeMetricsForScore(80) },
      { params: { step: 3 }, metrics: makeMetricsForScore(90) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "score",
      top: 3
    });

    const middle = result.results.find((run) => run.strategyParams.step === 2);

    expect(middle).toBeDefined();
    expect(middle?.robust.validNeighborCount).toBe(2);
    expect(middle?.robust.lowNeighborhoodConfidence).toBe(true);
    expect(middle?.robust.neighborhoodPenalty).toBe(4);
    expect(middle?.robust.robustScore).toBe(76);
  });

  it("aplica la penalizacion exacta de profit factor entre 1.0 y 1.2", async () => {
    const useCase = createDeterministicUseCase([
      { params: { step: 1 }, metrics: makeMetricsForScore(70) },
      { params: { step: 2 }, metrics: makeMetricsForScore(80, { profitFactor: 1.1 }) },
      { params: { step: 3 }, metrics: makeMetricsForScore(90) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "score",
      top: 3
    });

    const middle = result.results.find((run) => run.strategyParams.step === 2);

    expect(middle).toBeDefined();
    expect(middle?.robust.profitFactorPenalty).toBe(5);
    expect(middle?.robust.neighborhoodPenalty).toBe(4);
    expect(middle?.robust.robustScore).toBe(71);
  });

  it("mantiene profitFactor 1.0 como elegible y conserva su metadata robusta actual", async () => {
    const useCase = createDeterministicUseCase([
      { params: { step: 1 }, metrics: makeMetricsForScore(70) },
      { params: { step: 2 }, metrics: makeMetricsForScore(80, { profitFactor: 1 }) },
      { params: { step: 3 }, metrics: makeMetricsForScore(90) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "score",
      top: 3
    });

    const middle = result.results.find((run) => run.strategyParams.step === 2);

    expect(middle).toBeDefined();
    expect(middle?.robust.profitFactorEligible).toBe(true);
    expect(middle?.robust.validNeighborCount).toBe(2);
    expect(middle?.robust.neighborhoodScore).toBe(80);
    expect(middle?.robust.baseRobustScore).toBe(80);
    expect(middle?.robust.profitFactorPenalty).toBe(10);
    expect(middle?.robust.neighborhoodPenalty).toBe(4);
    expect(middle?.robust.robustScore).toBe(66);
    expect(middle?.robust.rawScoreRank).toBe(2);
    expect(middle?.robust.robustRank).toBe(3);
  });

  it("mantiene score raw para el top y excluye PF menor a 1 de la recomendacion estable", async () => {
    const useCase = createDeterministicUseCase([
      { params: { step: 1 }, metrics: makeMetricsForScore(100, { profitFactor: 0.99 }) },
      { params: { step: 2 }, metrics: makeMetricsForScore(80) },
      { params: { step: 3 }, metrics: makeMetricsForScore(78) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "score",
      top: 3
    });

    expect(result.results.map((run) => run.strategyParams.step)).toEqual([1, 2, 3]);
    expect(result.results[0]?.robust.profitFactorEligible).toBe(false);
    expect(result.results[0]?.robust.robustScore).toBeNull();
    expect(result.stableRecommendation?.strategyParams.step).toBe(2);
    expect(result.stableRecommendation?.robust.rawScoreRank).toBe(2);
    expect(result.stableRecommendation?.robust.robustRank).toBe(1);
  });

  it("ordena por robustScore usando score robusto final penalizado", async () => {
    const useCase = createDeterministicUseCase([
      { params: { step: 1 }, metrics: makeMetricsForScore(100, { profitFactor: 0.99 }) },
      { params: { step: 2 }, metrics: makeMetricsForScore(80) },
      { params: { step: 3 }, metrics: makeMetricsForScore(78) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1, 2, 3] },
      sortBy: "robustScore",
      top: 3
    });

    expect(result.results.map((run) => run.strategyParams.step)).toEqual([2, 3]);
    expect(result.results.map((run) => run.rank)).toEqual([1, 2]);
    expect(result.results[0]?.robust.robustScore).toBeGreaterThan(
      result.results[1]?.robust.robustScore ?? Number.NEGATIVE_INFINITY
    );
  });

  it("devuelve stableRecommendation null cuando no existe base robusta elegible", async () => {
    const useCase = createDeterministicUseCase([
      { params: { step: 1 }, metrics: makeMetricsForScore(80) }
    ]);

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: { step: [1] },
      sortBy: "score",
      top: 1
    });

    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.robust.robustScore).toBeNull();
    expect(result.stableRecommendation).toBeNull();
  });

  it("devuelve los mismos resultados mostrados y la misma recomendacion estable en evaluacion paralela nativa", async () => {
    const entries = createParallelDeterministicEntries();
    const request = {
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: {
        step: [1, 2, 3, 4, 5],
        regime: [1, 2, 3, 4, 5]
      },
      sortBy: "score" as const,
      top: 10
    };
    const parallelEvaluator = new NativeWorkerOptimizationEvaluator({
      workerCount: 2,
      runtimeConfigFactory: () => createDeterministicWorkerRuntime(entries)
    });

    try {
      const serialUseCase = createDeterministicUseCase(entries, {
        evaluator: new SerialOptimizationEvaluator()
      });
      const parallelUseCase = createDeterministicUseCase(entries, {
        evaluator: parallelEvaluator
      });

      const [serialResult, parallelResult] = await Promise.all([
        serialUseCase.execute(request),
        parallelUseCase.execute(request)
      ]);

      expect(parallelResult.totalCombinations).toBe(25);
      expect(parallelResult.results).toEqual(serialResult.results);
      expect(parallelResult.stableRecommendation).toEqual(serialResult.stableRecommendation);
    } finally {
      await parallelEvaluator.close();
    }
  });

  it("vuelve al evaluador serial si falla el arranque del worker pool", async () => {
    const entries = createParallelDeterministicEntries();
    const request = {
      symbol: "BTC-USD",
      period: "30d",
      interval: "1m",
      strategy: "sma-crossover",
      grid: {
        step: [1, 2, 3, 4, 5],
        regime: [1, 2, 3, 4, 5]
      },
      sortBy: "score" as const,
      top: 10
    };
    const fallbackEvaluator = new NativeWorkerOptimizationEvaluator({
      workerCount: 2,
      runtimeConfigFactory: () => createDeterministicWorkerRuntime(entries),
      workerFactory: () => {
        throw new Error("Simulated worker startup failure");
      }
    });

    try {
      const serialUseCase = createDeterministicUseCase(entries, {
        evaluator: new SerialOptimizationEvaluator()
      });
      const fallbackUseCase = createDeterministicUseCase(entries, {
        evaluator: fallbackEvaluator
      });

      const [serialResult, fallbackResult] = await Promise.all([
        serialUseCase.execute(request),
        fallbackUseCase.execute(request)
      ]);

      expect(fallbackResult.results).toEqual(serialResult.results);
      expect(fallbackResult.stableRecommendation).toEqual(serialResult.stableRecommendation);
    } finally {
      await fallbackEvaluator.close();
    }
  });
});

function createDeterministicUseCase(
  entries: Array<{
    params: Record<string, StrategyParamValue>;
    metrics: BacktestMetrics;
  }>,
  options: {
    evaluator?: OptimizationEvaluator;
  } = {}
): OptimizeStrategyUseCase {
  const registry = new ParamRegistry();
  const metricsByParamKey = new Map(
    entries.map((entry) => [serializeParams(entry.params), entry.metrics] as const)
  );

  return new OptimizeStrategyUseCase(
    new FakeMarketDataProvider(),
    new DeterministicStrategyFactory(registry),
    new DeterministicCalculator(registry, metricsByParamKey),
    options.evaluator
  );
}

function createDeterministicWorkerRuntime(
  entries: Array<{
    params: Record<string, StrategyParamValue>;
    metrics: BacktestMetrics;
  }>
): OptimizationWorkerRuntimeConfig {
  return {
    kind: "deterministic-metrics",
    metricsByParamKey: Object.fromEntries(
      entries.map((entry) => [serializeParams(entry.params), entry.metrics])
    )
  };
}

function createParallelDeterministicEntries(): Array<{
  params: Record<string, StrategyParamValue>;
  metrics: BacktestMetrics;
}> {
  const entries: Array<{
    params: Record<string, StrategyParamValue>;
    metrics: BacktestMetrics;
  }> = [];

  for (const step of [1, 2, 3, 4, 5]) {
    for (const regime of [1, 2, 3, 4, 5]) {
      const score = 55 + step * 7 - Math.abs(regime - 3) * 4;
      entries.push({
        params: { step, regime },
        metrics: makeMetricsForScore(score, {
          totalTrades: 12 + step + regime,
          maxDrawdownPct: Number((Math.abs(step - regime) * 0.8).toFixed(2)),
          profitFactor: Number((1.05 + step * 0.08 + regime * 0.03).toFixed(2)),
          sharpeRatio: Number((0.4 + step * 0.1 - Math.abs(regime - 3) * 0.03).toFixed(2)),
          expectancyPct: Number((0.12 + step * 0.015).toFixed(3)),
          winRatePct: 47 + step * 3 + regime
        })
      });
    }
  }

  return entries;
}

function serializeParams(params: Record<string, StrategyParamValue>): string {
  return JSON.stringify(
    Object.fromEntries(Object.entries(params).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey)))
  );
}

function makeMetricsForScore(
  score: number,
  overrides: Partial<BacktestMetrics> = {}
): BacktestMetrics {
  const profitFactor = overrides.profitFactor ?? 1.3;
  const expectancyPct = overrides.expectancyPct ?? 0;
  const sharpeRatio = overrides.sharpeRatio ?? 0;
  const winRatePct = overrides.winRatePct ?? 50;
  const totalTrades = overrides.totalTrades ?? 10;
  const maxDrawdownPct = overrides.maxDrawdownPct ?? 0;
  const totalReturnPct =
    overrides.totalReturnPct ??
    Number(
      (
        (score -
          (profitFactor * 8 +
            expectancyPct * 20 +
            sharpeRatio * 1.5 +
            winRatePct * 0.03 +
            Math.min(totalTrades, 100) * 0.03 -
            maxDrawdownPct * 1.5)) /
        1.5
      ).toFixed(4)
    );
  const winningTrades = overrides.winningTrades ?? Math.round(totalTrades * (winRatePct / 100));
  const losingTrades = overrides.losingTrades ?? Math.max(totalTrades - winningTrades, 0);
  const finalCapital = Number((1000 * (1 + totalReturnPct / 100)).toFixed(2));

  return {
    initialCapital: 1000,
    finalCapital,
    totalReturnPct,
    cagrPct: overrides.cagrPct ?? totalReturnPct,
    returnToDrawdown: overrides.returnToDrawdown ?? totalReturnPct,
    maxDrawdownPct,
    maxDrawdownDurationCandles: overrides.maxDrawdownDurationCandles ?? 3,
    volatilityPct: overrides.volatilityPct ?? 10,
    sharpeRatio,
    sortinoRatio: overrides.sortinoRatio ?? sharpeRatio,
    varPct95: overrides.varPct95 ?? -2,
    totalTrades,
    winningTrades,
    losingTrades,
    winRatePct,
    avgWinPct: overrides.avgWinPct ?? 2,
    avgLossPct: overrides.avgLossPct ?? -1,
    bestTradePct: overrides.bestTradePct ?? 5,
    worstTradePct: overrides.worstTradePct ?? -3,
    profitFactor,
    expectancyPct,
    payoffRatio: overrides.payoffRatio ?? 1.5,
    kellyCriterionPct: overrides.kellyCriterionPct ?? 10,
    commissionRatePct: overrides.commissionRatePct ?? 0.04,
    totalCommissionPct: overrides.totalCommissionPct ?? 0.4,
    buyAndHoldReturnPct: overrides.buyAndHoldReturnPct ?? 0,
    maxConsecutiveWins: overrides.maxConsecutiveWins ?? 2,
    maxConsecutiveLosses: overrides.maxConsecutiveLosses ?? 2
  };
}
