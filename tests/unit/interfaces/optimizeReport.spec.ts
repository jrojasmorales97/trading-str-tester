import { afterEach, describe, expect, it, vi } from "vitest";
import {
  printOptimizationReport,
  parseOptimizationMetric
} from "../../../src/interfaces/cli/commands/optimize.js";
import type { OptimizeStrategyResult } from "../../../src/application/use-cases/OptimizeStrategy.js";

const testProcess = globalThis as unknown as {
  process: {
    env: Record<string, string | undefined>;
  };
};

describe("optimize report", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("incluye la recomendacion estable con sus razones", () => {
    const output = captureConsole(() => {
      printOptimizationReport(createResultWithRecommendation(), parseOptimizationMetric("robust-score"));
    });

    expect(output).toContain("Top combinations");
    expect(output).toContain("Robust recommendation");
    expect(output).toContain("Raw score:");
    expect(output).toContain("Neighborhood score:");
    expect(output).toContain("Robust score:");
    expect(output).toContain("Rank by raw score:");
    expect(output).toContain("Rank by robust score:");
    expect(output).toContain("low neighborhood confidence");
  });

  it("muestra mensaje claro cuando no hay recomendacion estable", () => {
    const output = captureConsole(() => {
      printOptimizationReport(createResultWithoutRecommendation(), "score");
    });

    expect(output).toContain("Robust recommendation");
    expect(output).toContain("No stable recommendation available.");
    expect(output).toContain(
      "No robust-eligible combinations passed filters, profit-factor, and neighborhood requirements."
    );
  });

  it("respeta el orden exacto de secciones del nuevo optimize report", () => {
    const output = captureConsole(() => {
      printOptimizationReport(createResultWithRecommendation(), parseOptimizationMetric("robust-score"));
    });

    const sectionOrder = [
      "Executive resume",
      "Top combinations",
      "Robust recommendation"
    ] as const;
    const positions = sectionOrder.map((section) => output.indexOf(section));
    const heatmapMatch = output.match(/Heatmaps?/);

    expect(positions).toSatisfy((indexes: number[]) => indexes.every((index: number) => index >= 0));
    expect(positions[0]).toBeLessThan(positions[1]);
    expect(positions[1]).toBeLessThan(positions[2]);
    expect(heatmapMatch?.index ?? -1).toBeGreaterThan(positions[2]);
  });

  it("usa fallback sin ANSI ni escapes crudos cuando NO_COLOR esta activo", async () => {
    const previousNoColor = testProcess.process.env.NO_COLOR;

    testProcess.process.env.NO_COLOR = "1";
    vi.resetModules();

    const output = await captureConsoleAsync(async () => {
      const optimizeModule = await import("../../../src/interfaces/cli/commands/optimize.js");
      optimizeModule.printOptimizationReport(
        createResultWithRecommendation(),
        optimizeModule.parseOptimizationMetric("robust-score")
      );
    });

    if (previousNoColor === undefined) {
      delete testProcess.process.env.NO_COLOR;
    } else {
      testProcess.process.env.NO_COLOR = previousNoColor;
    }

    expect(output).toContain("Heatmap");
    expect(output).not.toMatch(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"));
  });
});

function captureConsole(callback: () => void): string {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    lines.push(args.join(" "));
  });

  callback();

  return lines.join("\n");
}

async function captureConsoleAsync(callback: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    lines.push(args.join(" "));
  });

  await callback();

  return lines.join("\n");
}

function createResultWithRecommendation(): OptimizeStrategyResult {
  const recommendation = {
    rank: 1,
    order: 1,
    coordinates: [1, 1],
    strategyParams: { tpPct: 0.25, slPct: 1 },
    metrics: {
      initialCapital: 1000,
      finalCapital: 1180,
      totalReturnPct: 18,
      cagrPct: 18,
      returnToDrawdown: 3,
      maxDrawdownPct: 6,
      maxDrawdownDurationCandles: 4,
      volatilityPct: 12,
      sharpeRatio: 1.4,
      sortinoRatio: 1.4,
      varPct95: -2,
      totalTrades: 24,
      winningTrades: 13,
      losingTrades: 11,
      winRatePct: 54.17,
      avgWinPct: 2.1,
      avgLossPct: -1,
      bestTradePct: 5,
      worstTradePct: -3,
      profitFactor: 1.35,
      expectancyPct: 0.4,
      payoffRatio: 1.5,
      kellyCriterionPct: 10,
      commissionRatePct: 0.04,
      totalCommissionPct: 0.5,
      buyAndHoldReturnPct: 0,
      maxConsecutiveWins: 3,
      maxConsecutiveLosses: 2
    },
    score: 83.2,
    robust: {
      ownScore: 83.2,
      neighborhoodScore: 81.6,
      baseRobustScore: 82.24,
      robustScore: 78.24,
      validNeighborCount: 2,
      requiredNeighborCount: 4,
      lowNeighborhoodConfidence: true,
      profitFactorEligible: true,
      profitFactorPenalty: 0,
      neighborhoodPenalty: 4,
      rawScoreRank: 2,
      robustRank: 1
    }
  };

  return {
    request: {
      symbol: "PEPE-USD",
      period: "30d",
      interval: "1m",
      strategy: "vwap-maker-mean-reversion",
      grid: { tpPct: [0.22, 0.25], slPct: [0.8, 1] },
      sortBy: "robustScore",
      top: 2,
      maxCombinations: 10
    },
    candlesCount: 80,
    totalCombinations: 4,
    allCandidates: [recommendation],
    topResults: [recommendation],
    summary: {
      validCandidates: 1,
      invalidCandidates: 3,
      robustEligibleCandidates: 1,
      displayedResults: 1,
      bestScore: 83.2,
      bestRobustScore: 78.24,
      bestReturnPct: 18,
      bestDrawdownPct: 6,
      bestProfitFactor: 1.35,
      bestTradeCount: 24
    },
    heatmaps: [
      {
        title: "Heatmap slPct x tpPct",
        xKey: "tpPct",
        yKey: "slPct",
        xValues: [0.22, 0.25],
        yValues: [0.8, 1],
        cells: [
          { xValue: 0.22, yValue: 0.8, value: null },
          { xValue: 0.25, yValue: 1, value: 78.24 }
        ]
      }
    ],
    results: [recommendation],
    stableRecommendation: recommendation
  };
}

function createResultWithoutRecommendation(): OptimizeStrategyResult {
  const topResult = {
    rank: 1,
    order: 0,
    coordinates: [0],
    strategyParams: { step: 1 },
    metrics: {
      initialCapital: 1000,
      finalCapital: 1120,
      totalReturnPct: 12,
      cagrPct: 12,
      returnToDrawdown: 2,
      maxDrawdownPct: 5,
      maxDrawdownDurationCandles: 4,
      volatilityPct: 10,
      sharpeRatio: 1,
      sortinoRatio: 1,
      varPct95: -2,
      totalTrades: 12,
      winningTrades: 6,
      losingTrades: 6,
      winRatePct: 50,
      avgWinPct: 2,
      avgLossPct: -1,
      bestTradePct: 4,
      worstTradePct: -2,
      profitFactor: 0.95,
      expectancyPct: 0.2,
      payoffRatio: 1.2,
      kellyCriterionPct: 5,
      commissionRatePct: 0.04,
      totalCommissionPct: 0.4,
      buyAndHoldReturnPct: 0,
      maxConsecutiveWins: 2,
      maxConsecutiveLosses: 2
    },
    score: 70,
    robust: {
      ownScore: 70,
      neighborhoodScore: null,
      baseRobustScore: null,
      robustScore: null,
      validNeighborCount: 0,
      requiredNeighborCount: 4,
      lowNeighborhoodConfidence: true,
      profitFactorEligible: false,
      profitFactorPenalty: 0,
      neighborhoodPenalty: 8,
      rawScoreRank: 1,
      robustRank: null
    }
  };

  return {
    request: {
      symbol: "PEPE-USD",
      period: "30d",
      interval: "1m",
      strategy: "vwap-maker-mean-reversion",
      grid: { step: [1] },
      sortBy: "score",
      top: 1,
      maxCombinations: 10
    },
    candlesCount: 80,
    totalCombinations: 1,
    allCandidates: [topResult],
    topResults: [topResult],
    summary: {
      validCandidates: 1,
      invalidCandidates: 0,
      robustEligibleCandidates: 0,
      displayedResults: 1,
      bestScore: 70,
      bestRobustScore: null,
      bestReturnPct: 12,
      bestDrawdownPct: 5,
      bestProfitFactor: 0.95,
      bestTradeCount: 12
    },
    heatmaps: [
      {
        title: "Heatmap step",
        xKey: "step",
        xValues: [1],
        cells: [{ xValue: 1, value: 70 }]
      }
    ],
    results: [topResult],
    stableRecommendation: null
  };
}
