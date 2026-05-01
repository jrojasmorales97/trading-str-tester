import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { YahooMarketDataProvider } from "../../../src/infrastructure/data/YahooMarketDataProvider.js";

const chartMock = vi.fn();

vi.mock("yahoo-finance2", () => ({
  default: class {
    chart = chartMock;
  }
}));

describe("YahooMarketDataProvider", () => {
  const fixedNow = new Date("2024-01-03T00:00:00.000Z");
  let testCacheDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    testCacheDir = await mkdtemp(path.join(tmpdir(), "market-cache-test-"));
  });

  afterEach(async () => {
    await rm(testCacheDir, { recursive: true, force: true });
  });

  it("normaliza quotes en velas ordenadas", async () => {
    chartMock.mockResolvedValue({
      quotes: [
        {
          date: new Date("2024-01-02"),
          open: 2,
          high: 2,
          low: 2,
          close: 2,
          volume: 2
        },
        {
          date: new Date("2024-01-01"),
          open: 1,
          high: 1,
          low: 1,
          close: 1,
          volume: 1
        }
      ]
    } as never);

    const provider = new YahooMarketDataProvider({
      now: () => fixedNow,
      cacheDir: testCacheDir
    });
    const candles = await provider.getCandles({
      symbol: "BTC-USD",
      period: "6mo",
      interval: "1d"
    });

    expect(candles).toHaveLength(2);
    expect(candles[0].close).toBe(1);
    expect(candles[1].close).toBe(2);
  });

  it("lanza error cuando no hay velas", async () => {
    chartMock.mockResolvedValue({ quotes: [] } as never);

    const provider = new YahooMarketDataProvider({
      now: () => fixedNow,
      cacheDir: testCacheDir
    });

    await expect(
      provider.getCandles({ symbol: "BTC-USD", period: "6mo", interval: "1d" })
    ).rejects.toThrowError(/No se recibieron velas/i);
  });

  it("divide periodos largos en multiples llamadas por chunks", async () => {
    const now = new Date("2026-05-01T12:00:00.000Z");

    chartMock.mockImplementation(async (_symbol, options) => {
      const start = (options?.period1 as Date).getTime();
      return {
        quotes: [
          {
            date: new Date(start + 60_000),
            open: 100,
            high: 101,
            low: 99,
            close: 100,
            volume: 1000
          }
        ]
      } as never;
    });

    const cacheDir = await mkdtemp(path.join(tmpdir(), "market-cache-"));

    try {
      const provider = new YahooMarketDataProvider({
        cacheDir,
        now: () => now,
        chunkDaysByInterval: {
          "1m": 1
        }
      });

      const candles = await provider.getCandles({
        symbol: "BTC-USD",
        period: "5d",
        interval: "1m"
      });

      expect(chartMock.mock.calls.length).toBeGreaterThan(1);
      expect(candles.length).toBeGreaterThan(1);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });

  it("reutiliza cache en disco y evita repetir llamadas al proveedor remoto", async () => {
    const now = new Date("2026-05-01T12:00:00.000Z");

    chartMock.mockImplementation(async (_symbol, options) => {
      const start = (options?.period1 as Date).getTime();
      return {
        quotes: [
          {
            date: new Date(start + 60_000),
            open: 100,
            high: 101,
            low: 99,
            close: 100,
            volume: 1000
          }
        ]
      } as never;
    });

    const cacheDir = await mkdtemp(path.join(tmpdir(), "market-cache-"));

    try {
      const provider = new YahooMarketDataProvider({
        cacheDir,
        now: () => now,
        chunkDaysByInterval: {
          "1m": 1
        }
      });

      const first = await provider.getCandles({
        symbol: "BTC-USD",
        period: "5d",
        interval: "1m"
      });
      const firstCallCount = chartMock.mock.calls.length;

      const second = await provider.getCandles({
        symbol: "BTC-USD",
        period: "5d",
        interval: "1m"
      });

      expect(first.length).toBeGreaterThan(1);
      expect(second.length).toBe(first.length);
      expect(chartMock.mock.calls.length).toBe(firstCallCount);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });
});
