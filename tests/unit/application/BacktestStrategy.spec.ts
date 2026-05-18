import { describe, expect, it } from "vitest";
import { afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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
    timestamp: new Date(Date.UTC(2024, 0, 1, 0, idx, 0)),
    open: 100 + idx,
    high: 101 + idx,
    low: 99 + idx,
    close: 100 + idx,
    volume: 1000
  }));
}

const tempDirs: string[] = [];

async function createHmmCsv(content: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "hmm-backtest-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "regimes.csv");
  await writeFile(filePath, content, "utf-8");
  return filePath;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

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

  it("hmm exploration no cambia trades", async () => {
    const useCase = new BacktestStrategyUseCase(
      new FakeMarketDataProvider(makeCandles(80)),
      new FakeStrategyFactory()
    );
    const hmmFile = await createHmmCsv(
      "timestamp,regime,confidence\n" +
        "2024-01-01T00:00:00.000Z,0,0.9\n" +
        "2024-01-01T00:15:00.000Z,1,0.9\n"
    );

    const base = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover"
    });
    const withHmm = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover",
      hmmRegimeFile: hmmFile,
      hmmTimeframe: "15m",
      hmmExploration: true
    });

    expect(withHmm.metrics.totalTrades).toBe(base.metrics.totalTrades);
  });

  it("hmm regime file sin filtros no cambia trades", async () => {
    const useCase = new BacktestStrategyUseCase(
      new FakeMarketDataProvider(makeCandles(80)),
      new FakeStrategyFactory()
    );
    const hmmFile = await createHmmCsv(
      "timestamp,regime,confidence\n2024-01-01T00:00:00.000Z,0,0.9\n"
    );

    const base = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover"
    });
    const withHmm = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover",
      hmmRegimeFile: hmmFile,
      hmmTimeframe: "15m"
    });

    expect(withHmm.metrics.totalTrades).toBe(base.metrics.totalTrades);
  });

  it("hmm allowed regimes bloquea trades fuera de lista", async () => {
    const useCase = new BacktestStrategyUseCase(
      new FakeMarketDataProvider(makeCandles(80)),
      new FakeStrategyFactory()
    );
    const hmmFile = await createHmmCsv(
      "timestamp,regime,confidence\n2024-01-01T00:00:00.000Z,2,0.9\n"
    );

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover",
      hmmRegimeFile: hmmFile,
      hmmAllowedRegimes: [0]
    });

    expect(result.metrics.totalTrades).toBe(0);
    expect(result.hmmDiagnostics?.blockedByDisallowedRegime).toBeGreaterThan(0);
  });

  it("hmm minimum confidence bloquea trades de baja confianza", async () => {
    const useCase = new BacktestStrategyUseCase(
      new FakeMarketDataProvider(makeCandles(80)),
      new FakeStrategyFactory()
    );
    const hmmFile = await createHmmCsv(
      "timestamp,regime,confidence\n2024-01-01T00:00:00.000Z,0,0.5\n"
    );

    const result = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover",
      hmmRegimeFile: hmmFile,
      hmmMinimumRegimeConfidence: 0.65
    });

    expect(result.metrics.totalTrades).toBe(0);
    expect(result.hmmDiagnostics?.blockedByLowConfidence).toBeGreaterThan(0);
  });

  it("modo filtro bloquea cuando falta regimen; exploracion no", async () => {
    const useCase = new BacktestStrategyUseCase(
      new FakeMarketDataProvider(makeCandles(80)),
      new FakeStrategyFactory()
    );
    const hmmFile = await createHmmCsv(
      "timestamp,regime,confidence\n2024-01-01T00:30:00.000Z,0,0.9\n"
    );

    const filtered = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover",
      hmmRegimeFile: hmmFile,
      hmmAllowedRegimes: [0]
    });
    const exploration = await useCase.execute({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1m",
      strategy: "sma-crossover",
      hmmRegimeFile: hmmFile,
      hmmExploration: true
    });

    expect(filtered.hmmDiagnostics?.blockedByMissingRegime).toBeGreaterThan(0);
    expect(exploration.metrics.totalTrades).toBeGreaterThanOrEqual(filtered.metrics.totalTrades);
  });
});
