/**
 * Integration test: PaperTradingBot startup and warmup sequence.
 *
 * Uses a real in-memory SQLite database and a mocked Binance REST API
 * (via vi.stubGlobal('fetch', ...)) to test the full initialize() flow
 * without making real network calls or opening WebSocket connections.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Database } from "../../src/infrastructure/db/Database.js";
import { PaperTradingBot } from "../../src/application/PaperTradingBot.js";
import type { IStrategy } from "../../../../src/domain/strategies/IStrategy.js";
import type { BotConfig } from "../../src/shared/config.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Returns a BotConfig suitable for tests (no real connections needed) */
function makeConfig(overrides: Partial<BotConfig> = {}): BotConfig {
  return {
    symbol: "PEPEUSDT",
    interval: "1m",
    strategy: "test-strategy",
    strategyParams: {},
    initialCapital: 100,
    positionSizeUsdt: 10,
    warmupCandles: 10,
    fillModelBuffers: [0, 1.0],
    binanceApiBaseUrl: "https://api.binance.com",
    binanceWsUrl: "wss://stream.binance.com:9443",
    binanceApiKey: undefined,
    dbPath: ":memory:",
    logDir: undefined,
    logLevel: "error",
    telegramBotToken: undefined,
    telegramChatId: undefined,
    heartbeatIntervalMs: 60_000,
    candleStaleThresholdMs: 120_000,
    dailyReportUtcHour: 2,
    backupUtcHour: 3,
    backupDir: "/tmp/backups",
    backupRetainDays: 7,
    killDrawdownPct: 15,
    killMinFillRate: 0.05,
    killFillRateWindow: 20,
    killMaxFeesGrossRatio: 0.5,
    killMaxHoldRatio: 0.4,
    port: 3001,
    dryRun: false,
    ...overrides,
  };
}

/** Minimal strategy that produces no signals */
function makeNullStrategy(): IStrategy {
  return {
    name: "test-strategy",
    generateSignals: vi.fn().mockReturnValue([]),
  };
}

/**
 * Build a mock Binance REST response for the klines endpoint.
 * Returns n candles starting from a fixed timestamp.
 */
function mockKlinesResponse(n: number): Array<[number, string, string, string, string, string, ...unknown[]]> {
  const base = Date.UTC(2026, 0, 1, 0, 0, 0);
  return Array.from({ length: n }, (_, i) => [
    base + i * 60_000,  // openTime
    "0.00001000",       // open
    "0.00001010",       // high
    "0.00000990",       // low
    "0.00001000",       // close
    "1000000",          // volume
    base + i * 60_000 + 59_999, // closeTime
    "10",
    "100",
    "500000",
    "5",
    "0",
  ]);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("PaperTradingBot — startup / warmup", () => {
  let db: Database;
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    db = new Database(":memory:");

    // Stub global fetch to return mock kline data
    mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockKlinesResponse(10),
      text: async () => "",
    });
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
  });

  // -------------------------------------------------------------------------
  it("initialize() completes without throwing", async () => {
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig());
    await expect(bot.initialize()).resolves.not.toThrow();
  });

  // -------------------------------------------------------------------------
  it("initialize() calls Binance REST for warmup candles", async () => {
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig({ warmupCandles: 10 }));
    await bot.initialize();

    expect(mockFetch).toHaveBeenCalledOnce();
    const calledUrl: string = mockFetch.mock.calls[0]?.[0] as string;
    expect(calledUrl).toContain("/api/v3/klines");
    expect(calledUrl).toContain("PEPEUSDT");
    expect(calledUrl).toContain("1m");
  });

  // -------------------------------------------------------------------------
  it("initialize() succeeds even when REST fetch fails (uses cached candles)", async () => {
    mockFetch.mockRejectedValue(new Error("Network error"));
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig());
    // Should not throw — bot falls back to DB-cached candles (empty in fresh DB)
    await expect(bot.initialize()).resolves.not.toThrow();
  });

  // -------------------------------------------------------------------------
  it("isRunning() is false before start()", async () => {
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig());
    await bot.initialize();
    expect(bot.isRunning()).toBe(false);
  });

  // -------------------------------------------------------------------------
  it("getActiveTrade() returns null when no trade is open in DB", async () => {
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig());
    await bot.initialize();
    expect(bot.getActiveTrade()).toBeNull();
  });

  // -------------------------------------------------------------------------
  it("getCandleCount() is 0 before receiving any live candles", async () => {
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig());
    await bot.initialize();
    expect(bot.getCandleCount()).toBe(0);
  });

  // -------------------------------------------------------------------------
  it("stop() can be called before start() without throwing", async () => {
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig());
    await bot.initialize();
    expect(() => bot.stop("test")).not.toThrow();
  });

  // -------------------------------------------------------------------------
  it("bot_state is set to 'recovering' during initialize()", async () => {
    // We can verify by checking that updateBotState was called with 'recovering'
    // by observing the DB directly
    const spyUpdate = vi.spyOn(db, "updateBotState");

    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig());
    await bot.initialize();

    const recoveringCall = spyUpdate.mock.calls.find(
      ([arg]) => (arg as { status?: string }).status === "recovering"
    );
    expect(recoveringCall).toBeDefined();
  });

  // -------------------------------------------------------------------------
  it("initialize() handles warmupCandles > 1000 by capping at 1000", async () => {
    const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig({ warmupCandles: 5000 }));
    await bot.initialize();

    const calledUrl: string = mockFetch.mock.calls[0]?.[0] as string;
    expect(calledUrl).toContain("limit=1000");
  });

  // -------------------------------------------------------------------------
  describe("with Phase 3 services (optional)", () => {
    it("initialize() works when no Phase 3 services are provided", async () => {
      const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig(), {});
      await expect(bot.initialize()).resolves.not.toThrow();
    });

    it("initialize() calls metrics.reloadFromDb when metrics service is provided", async () => {
      const mockMetrics = {
        reloadFromDb: vi.fn(),
        onSignalGenerated: vi.fn(),
        onTradeClosed: vi.fn(),
        getSnapshot: vi.fn(),
      };
      const bot = new PaperTradingBot(db, makeNullStrategy(), makeConfig(), {
        metrics: mockMetrics as never,
      });
      await bot.initialize();
      expect(mockMetrics.reloadFromDb).toHaveBeenCalledOnce();
    });
  });
});
