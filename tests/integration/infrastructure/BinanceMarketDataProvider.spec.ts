import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BinanceMarketDataProvider } from "../../../src/infrastructure/data/BinanceMarketDataProvider.js";

describe("BinanceMarketDataProvider", () => {
  const fixedNow = new Date("2024-01-03T00:00:00.000Z");
  const fetchMock = vi.fn<typeof fetch>();
  let testCacheDir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    testCacheDir = await mkdtemp(path.join(tmpdir(), "binance-cache-test-"));
  });

  afterEach(async () => {
    await rm(testCacheDir, { recursive: true, force: true });
  });

  it("normaliza klines en velas ordenadas", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        [1704153600000, "2", "2", "2", "2", "2", 0, "0", 0, "0", "0", "0"],
        [1704067200000, "1", "1", "1", "1", "1", 0, "0", 0, "0", "0", "0"]
      ]
    } as Response);

    const provider = new BinanceMarketDataProvider({
      now: () => fixedNow,
      cacheDir: testCacheDir,
      fetchImpl: fetchMock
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
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => []
    } as Response);

    const provider = new BinanceMarketDataProvider({
      now: () => fixedNow,
      cacheDir: testCacheDir,
      fetchImpl: fetchMock
    });

    await expect(
      provider.getCandles({ symbol: "BTC-USD", period: "6mo", interval: "1d" })
    ).rejects.toThrowError(/No se recibieron velas/i);
  });

  it("divide periodos largos en multiples llamadas por chunks", async () => {
    const now = new Date("2026-05-01T12:00:00.000Z");

    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const startMs = Number(url.searchParams.get("startTime"));
      return {
        ok: true,
        status: 200,
        json: async () => [
          [startMs + 60_000, "100", "101", "99", "100", "1000", 0, "0", 0, "0", "0", "0"]
        ]
      } as Response;
    });

    const provider = new BinanceMarketDataProvider({
      cacheDir: testCacheDir,
      now: () => now,
      fetchImpl: fetchMock,
      chunkDaysByInterval: {
        "1m": 1
      }
    });

    const candles = await provider.getCandles({
      symbol: "BTC-USD",
      period: "5d",
      interval: "1m"
    });

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    expect(candles.length).toBeGreaterThan(1);
  });

  it("reutiliza cache en disco y evita repetir llamadas remotas", async () => {
    const now = new Date("2026-05-01T12:00:00.000Z");

    fetchMock.mockImplementation(async (input) => {
      const url = new URL(String(input));
      const startMs = Number(url.searchParams.get("startTime"));
      return {
        ok: true,
        status: 200,
        json: async () => [
          [startMs + 60_000, "100", "101", "99", "100", "1000", 0, "0", 0, "0", "0", "0"]
        ]
      } as Response;
    });

    const provider = new BinanceMarketDataProvider({
      cacheDir: testCacheDir,
      now: () => now,
      fetchImpl: fetchMock,
      chunkDaysByInterval: {
        "1m": 1
      }
    });

    const first = await provider.getCandles({
      symbol: "BTC-USD",
      period: "5d",
      interval: "1m"
    });
    const firstCallCount = fetchMock.mock.calls.length;

    const second = await provider.getCandles({
      symbol: "BTC-USD",
      period: "5d",
      interval: "1m"
    });

    expect(first.length).toBeGreaterThan(1);
    expect(second.length).toBe(first.length);
    expect(fetchMock.mock.calls.length).toBe(firstCallCount);
  });

  it("reporta error claro de Binance para simbolo invalido", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ code: -1121, msg: "Invalid symbol." })
    } as Response);

    const provider = new BinanceMarketDataProvider({
      now: () => fixedNow,
      cacheDir: testCacheDir,
      fetchImpl: fetchMock
    });

    await expect(
      provider.getCandles({ symbol: "INVALID-USD", period: "6mo", interval: "1d" })
    ).rejects.toThrowError(/Binance API error/i);
  });

  it("envia API key cuando esta configurada", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        [1704153600000, "2", "2", "2", "2", "2", 0, "0", 0, "0", "0", "0"]
      ]
    } as Response);

    const provider = new BinanceMarketDataProvider({
      now: () => fixedNow,
      cacheDir: testCacheDir,
      fetchImpl: fetchMock,
      apiKey: "test-api-key"
    });

    await provider.getCandles({
      symbol: "BTC-USD",
      period: "1d",
      interval: "1d"
    });

    const requestInit = fetchMock.mock.calls[0]?.[1] as
      | RequestInit
      | undefined;
    const headers = requestInit?.headers as
      | Record<string, string>
      | undefined;

    expect(headers?.["X-MBX-APIKEY"]).toBe("test-api-key");
  });
});
