import { afterEach, describe, expect, it } from "vitest";
import { readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runBacktest } from "../../../src/interfaces/cli/commands/backtest.js";
import type { IMarketDataProvider } from "../../../src/application/ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../../../src/application/ports/IStrategyFactory.js";

const fakeProvider: IMarketDataProvider = {
  async getCandles() {
    return Array.from({ length: 120 }, (_, i) => ({
    timestamp: new Date(2024, 0, i + 1),
    open: 100 + i,
    high: 101 + i,
    low: 99 + i,
    close: 100 + i,
    volume: 1000
    }));
  }
};

const fakeStrategyFactory: IStrategyFactory = {
  create() {
    return {
      name: "sma-crossover",
      generateSignals: () => [
        { index: 20, action: "buy" as const },
        { index: 80, action: "sell" as const }
      ]
    };
  },
  supportedStrategies() {
    return ["sma-crossover"];
  }
};

const fakeRsiEmaStrategyFactory: IStrategyFactory = {
  create() {
    return {
      name: "rsi-ema",
      generateSignals: () => [
        { index: 30, action: "buy" as const },
        { index: 90, action: "sell" as const }
      ]
    };
  },
  supportedStrategies() {
    return ["rsi-ema"];
  }
};

const fakeBreakReentryStrategyFactory: IStrategyFactory = {
  create() {
    return {
      name: "break-reentry-h4-range",
      generateSignals: () => [
        { index: 30, action: "buy" as const },
        { index: 90, action: "sell" as const }
      ]
    };
  },
  supportedStrategies() {
    return ["break-reentry-h4-range"];
  }
};

const generatedGraphicFiles: string[] = [];
const generatedTradeFiles: string[] = [];

afterEach(async () => {
  for (const filePath of generatedGraphicFiles) {
    await rm(filePath, { force: true });
  }
  generatedGraphicFiles.length = 0;

  for (const filePath of generatedTradeFiles) {
    await rm(filePath, { force: true });
  }
  generatedTradeFiles.length = 0;
});

describe("CLI backtest", () => {
  it("ejecuta en modo flags con sma-crossover sin lanzar error", async () => {
    await expect(
      runBacktest({
        symbol: "BTC-USD",
        period: "6mo",
        interval: "1d",
        strategy: "sma-crossover",
        shortWindow: 10,
        longWindow: 30,
        stopLossStrategy: "fixed-pct",
        stopLossPercent: 2,
        takeProfitStrategy: "fixed-pct",
        takeProfitPercent: 5
      }, {
        marketDataProvider: fakeProvider,
        strategyFactory: fakeStrategyFactory
      })
    ).resolves.not.toThrow();
  });

  it("ejecuta en modo flags con rsi-ema sin lanzar error", async () => {
    await expect(
      runBacktest({
        symbol: "BTC-USD",
        period: "6mo",
        interval: "1d",
        strategy: "rsi-ema",
        emaPeriod: 20,
        rsiPeriod: 14,
        rsiOversold: 30,
        rsiOverbought: 70
      }, {
        marketDataProvider: fakeProvider,
        strategyFactory: fakeRsiEmaStrategyFactory
      })
    ).resolves.not.toThrow();
  });

  it("ejecuta en modo flags con break-reentry-h4-range sin lanzar error", async () => {
    await expect(
      runBacktest({
        symbol: "BTC-USD",
        period: "6mo",
        interval: "1h",
        strategy: "break-reentry-h4-range"
      }, {
        marketDataProvider: fakeProvider,
        strategyFactory: fakeBreakReentryStrategyFactory
      })
    ).resolves.not.toThrow();
  });

  it("genera reporte grafico HTML cuando --graphic esta activo", async () => {
    const outputPath = resolve(
      process.cwd(),
      "reports",
      `test-graphic-${Date.now()}.html`
    );
    let payload: { filePath: string; fileUrl: string } | null = null;

    await expect(
      runBacktest(
        {
          symbol: "BTC-USD",
          period: "6mo",
          interval: "1d",
          strategy: "sma-crossover",
          shortWindow: 10,
          longWindow: 30,
          graphic: true,
          graphicOutput: outputPath
        },
        {
          marketDataProvider: fakeProvider,
          strategyFactory: fakeStrategyFactory,
          onGraphicReportGenerated: (info) => {
            payload = info;
            generatedGraphicFiles.push(info.filePath);
          }
        }
      )
    ).resolves.not.toThrow();

    expect(payload).not.toBeNull();
    expect(payload?.filePath).toBe(outputPath);
    expect(payload?.fileUrl.startsWith("file://")).toBe(true);
  });

  it("exporta trades a CSV cuando --export-trades esta activo", async () => {
    const outputPath = resolve(
      process.cwd(),
      "reports",
      `test-trades-${Date.now()}.csv`
    );
    generatedTradeFiles.push(outputPath);

    await expect(
      runBacktest(
        {
          symbol: "BTC-USD",
          period: "6mo",
          interval: "1d",
          strategy: "sma-crossover",
          shortWindow: 10,
          longWindow: 30,
          exportTrades: outputPath
        },
        {
          marketDataProvider: fakeProvider,
          strategyFactory: fakeStrategyFactory
        }
      )
    ).resolves.not.toThrow();

    const csv = await readFile(outputPath, "utf-8");
    const [headerLine] = csv.split("\n");
    expect(headerLine).toBe(
      "tradeId,side,entryTime,exitTime,entryPrice,exitPrice,netPnlPct,grossPnlPct,feesPaid,entryFeeRate,exitFeeRate,exitReason,barsHeld,setupType,htfDistPct,htfAdx,mtfRsi,mtfBodyPct,ltfAtrPct,upperWickPct,nearRecentHighPct,antiPump,shortLimit,orderWaitBars,touchedLimit,filled,mfePct,maePct,signalTimestamp,orderCreatedTimestamp,entryTimestamp,entry_hmm_regime,entry_hmm_confidence,entry_hmm_timeframe,entry_hmm_probabilities,exit_hmm_regime,exit_hmm_confidence,exit_hmm_timeframe,exit_hmm_probabilities"
    );
  });

  it("exporta campos hmm cuando se proporciona regime file", async () => {
    const outputPath = resolve(
      process.cwd(),
      "reports",
      `test-trades-hmm-${Date.now()}.csv`
    );
    const hmmPath = resolve(
      process.cwd(),
      "reports",
      `test-hmm-${Date.now()}.csv`
    );
    generatedTradeFiles.push(outputPath, hmmPath);
    await writeFile(
      hmmPath,
      "timestamp,regime,confidence\n2024-01-01T00:00:00.000Z,0,0.9\n",
      "utf-8"
    );

    await runBacktest(
      {
        symbol: "BTC-USD",
        period: "6mo",
        interval: "1d",
        strategy: "sma-crossover",
        shortWindow: 10,
        longWindow: 30,
        exportTrades: outputPath,
        hmmRegimeFile: hmmPath,
        hmmTimeframe: "15m"
      },
      {
        marketDataProvider: fakeProvider,
        strategyFactory: fakeStrategyFactory
      }
    );

    const csv = await readFile(outputPath, "utf-8");
    const lines = csv.split("\n");
    expect(lines[1]).toContain(",0,0.9,15m,");
  });
});
