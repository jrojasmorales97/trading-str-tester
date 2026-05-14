import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Database } from "../../src/infrastructure/db/Database.js";
import {
  TradeLifecycleManager,
  type TradeConfig,
  type ActiveTrade,
} from "../../src/domain/services/TradeLifecycleManager.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCandle(overrides: {
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  timestamp?: Date;
}) {
  return {
    timestamp: overrides.timestamp ?? new Date("2026-01-01T00:01:00Z"),
    open: overrides.open ?? 0.00001000,
    high: overrides.high ?? 0.00001010,
    low: overrides.low ?? 0.00000990,
    close: overrides.close ?? 0.00001000,
    volume: overrides.volume ?? 1_000_000,
  };
}

function makeDb(): Database {
  return {
    insertTrade: vi.fn(),
    closeTrade: vi.fn(),
    getOpenTrade: vi.fn().mockReturnValue(null),
    updateTradeTracking: vi.fn(),
  } as unknown as Database;
}

const BASE_CONFIG: TradeConfig = {
  makerFeeRate: 0.0002,
  takerFeeRate: 0.0005,
  entryFeeMode: "maker",
  exitFeeMode: "taker",
  slippagePct: 0,
  maxHoldBars: 10,
  noFtBars: 3,
  minMoveInFavorPct: 0.05,
};

function openTrade(manager: TradeLifecycleManager, overrides: Partial<ActiveTrade> = {}): ActiveTrade {
  return manager.openNewTrade({
    orderId: overrides.orderId ?? "order-1",
    signalId: overrides.signalId ?? "signal-1",
    symbol: overrides.symbol ?? "PEPEUSDT",
    entryPrice: overrides.entryPrice ?? 0.00001000,
    quantity: overrides.quantity ?? 1_000_000,
    tpPrice: overrides.tpPrice !== undefined ? overrides.tpPrice : 0.00000970,
    slPrice: overrides.slPrice !== undefined ? overrides.slPrice : 0.00001045,
    entryTime: overrides.entryTime ?? "2026-01-01T00:00:00Z",
    config: BASE_CONFIG,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("TradeLifecycleManager", () => {
  let db: Database;
  let manager: TradeLifecycleManager;

  beforeEach(() => {
    db = makeDb();
    manager = new TradeLifecycleManager(db);
  });

  // -------------------------------------------------------------------------
  describe("openNewTrade", () => {
    it("creates an active trade and writes to DB", () => {
      const trade = openTrade(manager);

      expect(trade.side).toBe("short");
      expect(trade.entryPrice).toBe(0.00001000);
      expect(trade.tpPrice).toBe(0.00000970);
      expect(trade.slPrice).toBe(0.00001045);
      expect(trade.barsHeld).toBe(0);
      expect(manager.hasActiveTrade()).toBe(true);
      expect(manager.getActiveTrade()).not.toBeNull();
      expect(db.insertTrade).toHaveBeenCalledOnce();
    });

    it("throws when a trade is already open", () => {
      openTrade(manager);
      expect(() => openTrade(manager, { orderId: "order-2", signalId: "signal-2" })).toThrow(
        "Cannot open trade"
      );
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — no active trade", () => {
    it("returns null", () => {
      expect(manager.tick(makeCandle({}))).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — SL exit (short: price goes up)", () => {
    it("closes when candle.high >= slPrice", () => {
      openTrade(manager);

      // candle whose high touches the SL at 0.00001045
      const result = manager.tick(makeCandle({ high: 0.00001045, low: 0.00001000 }));

      expect(result).not.toBeNull();
      expect(result!.reason).toBe("sl");
      expect(result!.exitPrice).toBe(0.00001045); // no slippage configured
      expect(manager.hasActiveTrade()).toBe(false);
      expect(db.closeTrade).toHaveBeenCalledOnce();
    });

    it("does NOT close when candle.high is just below slPrice", () => {
      openTrade(manager);

      const result = manager.tick(makeCandle({ high: 0.00001044, low: 0.00001000 }));
      expect(result).toBeNull();
      expect(manager.hasActiveTrade()).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — TP exit (short: price goes down)", () => {
    it("closes when candle.low <= tpPrice", () => {
      openTrade(manager);

      // candle whose low reaches TP at 0.00000970
      const result = manager.tick(makeCandle({ high: 0.00001005, low: 0.00000970 }));

      expect(result).not.toBeNull();
      expect(result!.reason).toBe("tp");
      expect(result!.exitPrice).toBe(0.00000970);
      expect(manager.hasActiveTrade()).toBe(false);
    });

    it("does NOT close when candle.low is above tpPrice", () => {
      openTrade(manager);

      const result = manager.tick(makeCandle({ high: 0.00001005, low: 0.00000971 }));
      expect(result).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — max_hold exit", () => {
    it("closes after maxHoldBars candles", () => {
      manager.openNewTrade({
        orderId: "o1",
        signalId: "s1",
        symbol: "PEPEUSDT",
        entryPrice: 0.00001000,
        quantity: 1_000_000,
        tpPrice: null,
        slPrice: null,
        entryTime: "2026-01-01T00:00:00Z",
        config: { ...BASE_CONFIG, maxHoldBars: 3, noFtBars: 0 },
      });

      // neutral candles that don't trigger SL/TP
      const neutral = makeCandle({ high: 0.00001005, low: 0.00000995 });
      manager.tick(neutral);
      manager.tick(neutral);
      const result = manager.tick(neutral);

      expect(result?.reason).toBe("max_hold");
      expect(manager.hasActiveTrade()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — no_follow_through exit", () => {
    it("closes when price fails to move enough in favor after noFtBars", () => {
      const entry = 0.00001000;
      manager.openNewTrade({
        orderId: "o1",
        signalId: "s1",
        symbol: "PEPEUSDT",
        entryPrice: entry,
        quantity: 1_000_000,
        tpPrice: null,
        slPrice: null,
        entryTime: "2026-01-01T00:00:00Z",
        config: { ...BASE_CONFIG, noFtBars: 3, minMoveInFavorPct: 0.05, maxHoldBars: 20 },
      });

      // price barely moves down (< 0.05% from entry in favor)
      const stall = makeCandle({ high: entry, low: entry * 0.9999, close: entry });
      manager.tick(stall);
      manager.tick(stall);
      const result = manager.tick(stall);

      expect(result?.reason).toBe("no_follow_through");
    });

    it("does NOT trigger no_follow_through if price moved enough in favor", () => {
      const entry = 0.00001000;
      manager.openNewTrade({
        orderId: "o1",
        signalId: "s1",
        symbol: "PEPEUSDT",
        entryPrice: entry,
        quantity: 1_000_000,
        tpPrice: null,
        slPrice: null,
        entryTime: "2026-01-01T00:00:00Z",
        config: { ...BASE_CONFIG, noFtBars: 3, minMoveInFavorPct: 0.05, maxHoldBars: 20 },
      });

      // first candle: price drops 0.1% in favor (lowestSinceEntry = entry * 0.999)
      manager.tick(makeCandle({ high: entry * 1.0001, low: entry * 0.999, close: entry * 0.999 }));
      // bars 2-3: neutral
      manager.tick(makeCandle({ high: entry, low: entry * 0.9995, close: entry }));
      const result = manager.tick(makeCandle({ high: entry, low: entry * 0.9995, close: entry }));

      // moveInFavor = (entry - lowestSinceEntry) / entry * 100 = 0.05% → borderline not triggered
      // lowestSinceEntry = entry * 0.999 → move = 0.001/entry * 100 = 0.1% > 0.05%
      expect(result).toBeNull(); // still open (no max_hold or no_ft triggered)
    });
  });

  // -------------------------------------------------------------------------
  describe("PnL calculation — winning TP short", () => {
    it("computes correct gross PnL, fees, net PnL and returnPct", () => {
      const entry = 0.00001000;
      const tp = 0.00000970;
      const qty = 1_000_000;

      manager.openNewTrade({
        orderId: "o1",
        signalId: "s1",
        symbol: "PEPEUSDT",
        entryPrice: entry,
        quantity: qty,
        tpPrice: tp,
        slPrice: null,
        entryTime: "2026-01-01T00:00:00Z",
        config: BASE_CONFIG,
      });

      const result = manager.tick(makeCandle({ low: tp, high: entry * 1.0001 }));

      expect(result?.reason).toBe("tp");

      // gross = (entry - tp) * qty = 0.00000030 * 1_000_000 = 0.3
      expect(result!.grossPnl).toBeCloseTo(0.3, 6);

      // entry fee (maker): entry * qty * makerFeeRate = 10 * 0.0002 = 0.002
      expect(result!.entryFee).toBeCloseTo(0.002, 6);

      // exit fee (taker): tp * qty * takerFeeRate = 9.7 * 0.0005 = 0.00485
      expect(result!.exitFee).toBeCloseTo(0.00485, 6);

      expect(result!.fees).toBeCloseTo(0.00685, 6);
      expect(result!.netPnl).toBeCloseTo(0.3 - 0.00685, 5);
      expect(result!.returnPct).toBeGreaterThan(0);
    });
  });

  // -------------------------------------------------------------------------
  describe("PnL calculation — losing SL short", () => {
    it("computes correct negative net PnL on SL hit", () => {
      const entry = 0.00001000;
      const sl = 0.00001045;
      const qty = 1_000_000;

      manager.openNewTrade({
        orderId: "o1",
        signalId: "s1",
        symbol: "PEPEUSDT",
        entryPrice: entry,
        quantity: qty,
        tpPrice: null,
        slPrice: sl,
        entryTime: "2026-01-01T00:00:00Z",
        config: BASE_CONFIG,
      });

      const result = manager.tick(makeCandle({ high: sl, low: entry * 0.999 }));

      expect(result?.reason).toBe("sl");

      // short trade: price went up → loss
      expect(result!.grossPnl).toBeCloseTo((entry - sl) * qty, 4); // negative
      expect(result!.netPnl).toBeLessThan(0);
      expect(result!.returnPct).toBeLessThan(0);
    });
  });

  // -------------------------------------------------------------------------
  describe("reloadFromDb", () => {
    it("loads null when DB returns no open trade", () => {
      (db.getOpenTrade as ReturnType<typeof vi.fn>).mockReturnValue(null);
      manager.reloadFromDb("PEPEUSDT");
      expect(manager.hasActiveTrade()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe("forceClose", () => {
    it("closes active trade with 'manual' reason", () => {
      openTrade(manager);
      const result = manager.forceClose(0.00001000, "2026-01-01T01:00:00Z");
      expect(result?.reason).toBe("manual");
      expect(manager.hasActiveTrade()).toBe(false);
    });

    it("returns null when no active trade", () => {
      const result = manager.forceClose(0.00001000, "2026-01-01T01:00:00Z");
      expect(result).toBeNull();
    });
  });
});
