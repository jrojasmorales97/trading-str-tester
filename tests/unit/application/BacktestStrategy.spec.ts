import { describe, expect, it } from "vitest";
import { BacktestStrategyUseCase } from "../../../src/application/use-cases/BacktestStrategy.js";
import type { IMarketDataProvider } from "../../../src/application/ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../../../src/application/ports/IStrategyFactory.js";
import type { Candle } from "../../../src/domain/entities/Candle.js";

class FakeMarketDataProvider implements IMarketDataProvider {
  constructor(private readonly candles: Candle[]) {}

  async getCandles(): Promise<Candle[]> {
    return this.candles;
  }
}

class FakeStrategyFactory implements IStrategyFactory {
  create() {
    return {
      name: "sma-crossover",
      generateSignals: () => [
        { index: 10, action: "buy" as const },
        { index: 40, action: "sell" as const }
      ]
    };
  }

  supportedStrategies(): string[] {
    return ["sma-crossover"];
  }
}

function makeCandles(length: number): Candle[] {
  return Array.from({ length }, (_, idx) => ({
    timestamp: new Date(2024, 0, idx + 1),
    open: 100 + idx,
    high: 101 + idx,
    low: 99 + idx,
    close: 100 + idx,
    volume: 1000
  }));
}

describe("BacktestStrategyUseCase", () => {
  it("ejecuta backtest y retorna resultado", async () => {
    const useCase = new BacktestStrategyUseCase(
      new FakeMarketDataProvider(makeCandles(80)),
      new FakeStrategyFactory()
    );

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1d",
      strategy: "sma-crossover",
      strategyParams: { shortWindow: 10, longWindow: 30 }
    });

    expect(result.candles.length).toBe(80);
    expect(result.metrics.totalTrades).toBe(1);
    expect(result.visual?.strategyName).toBe("sma-crossover");
    expect(result.visual?.signals).toHaveLength(2);
  });

  it("falla cuando no hay suficientes velas", async () => {
    const useCase = new BacktestStrategyUseCase(
      new FakeMarketDataProvider(makeCandles(10)),
      new FakeStrategyFactory()
    );

    await expect(
      useCase.execute({
        symbol: "BTC-USD",
        period: "30d",
        interval: "1d",
        strategy: "sma-crossover"
      })
    ).rejects.toThrowError(/suficientes velas/i);
  });
});
