import { describe, expect, it } from "vitest";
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

describe("CLI backtest", () => {
  it("ejecuta en modo flags sin lanzar error", async () => {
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
});
