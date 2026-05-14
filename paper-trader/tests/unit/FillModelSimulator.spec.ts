import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Database } from "../../src/infrastructure/db/Database.js";
import {
  FillModelSimulator,
  type OpenFillModelOrder,
} from "../../src/domain/services/FillModelSimulator.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCandle(overrides: {
  high?: number;
  low?: number;
  open?: number;
  close?: number;
  volume?: number;
  timestamp?: Date;
}) {
  return {
    timestamp: overrides.timestamp ?? new Date("2026-01-01T00:01:00Z"),
    open: overrides.open ?? 0.00001050,
    high: overrides.high ?? 0.00001060,
    low: overrides.low ?? 0.00001040,
    close: overrides.close ?? 0.00001050,
    volume: overrides.volume ?? 1_000_000,
  };
}

function makeDb(): Database {
  return {
    getPendingFillModelOrders: vi.fn().mockReturnValue([]),
    updateFillModelResult: vi.fn(),
  } as unknown as Database;
}

/** Creates a default order with two models: buffer_0 (0%) and buffer_010 (1%) */
function makeOrder(overrides: Partial<OpenFillModelOrder> = {}): OpenFillModelOrder {
  return {
    orderId: "order-1",
    signalId: "signal-1",
    limitPrice: 0.00001050,
    setupBarIndex: 0,
    expiryBars: 4,
    barsElapsed: 0,
    models: [
      {
        modelKey: "buffer_0",
        bufferPct: 0,
        touched: false,
        filled: false,
        touchPrice: null,
        touchBar: null,
        fillPrice: null,
        fillBar: null,
        trackingMfe: 0,
        trackingMae: 0,
        highestSinceTouch: Infinity,
        lowestSinceTouch: -Infinity,
      },
      {
        modelKey: "buffer_010",
        bufferPct: 1,
        touched: false,
        filled: false,
        touchPrice: null,
        touchBar: null,
        fillPrice: null,
        fillBar: null,
        trackingMfe: 0,
        trackingMae: 0,
        highestSinceTouch: Infinity,
        lowestSinceTouch: -Infinity,
      },
    ],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("FillModelSimulator", () => {
  let db: Database;
  let sim: FillModelSimulator;

  beforeEach(() => {
    db = makeDb();
    sim = new FillModelSimulator(db);
  });

  // -------------------------------------------------------------------------
  describe("initial state", () => {
    it("has no open orders by default", () => {
      expect(sim.hasOpenOrders()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe("registerOrder / removeOrder", () => {
    it("hasOpenOrders becomes true after registerOrder", () => {
      sim.registerOrder(makeOrder());
      expect(sim.hasOpenOrders()).toBe(true);
    });

    it("removeOrder eliminates the tracked order", () => {
      sim.registerOrder(makeOrder());
      sim.removeOrder("order-1");
      expect(sim.hasOpenOrders()).toBe(false);
    });

    it("registering same orderId replaces the existing entry", () => {
      sim.registerOrder(makeOrder({ limitPrice: 0.00001050 }));
      sim.registerOrder(makeOrder({ limitPrice: 0.00001060 }));
      // still only one order (replaced)
      expect(sim.hasOpenOrders()).toBe(true);
      sim.removeOrder("order-1");
      expect(sim.hasOpenOrders()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — touch detection", () => {
    it("marks model as touched when candle.high reaches limitPrice", () => {
      const order = makeOrder({ limitPrice: 0.00001050 });
      sim.registerOrder(order);

      // candle barely touches limit price, but not the buffer_010 fill threshold
      // buffer_010 fillThreshold = 0.00001050 * 1.01 = 0.00001060_5
      sim.tick(makeCandle({ high: 0.00001052, low: 0.00001040 }));

      const buf0 = order.models[0]!;
      const buf1 = order.models[1]!;

      expect(buf0.touched).toBe(true);   // buffer_0 also fills immediately (bufferPct = 0)
      expect(buf0.filled).toBe(true);    // fillThreshold === limitPrice for buffer_0
      expect(buf1.touched).toBe(true);   // touched since high >= limitPrice
      expect(buf1.filled).toBe(false);   // NOT filled: high (0.00001052) < fillThreshold (0.000010605)
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — fill detection", () => {
    it("fills buffer_0 (no buffer) when candle.high >= limitPrice", () => {
      const order = makeOrder({ limitPrice: 0.00001050 });
      sim.registerOrder(order);

      sim.tick(makeCandle({ high: 0.00001050, low: 0.00001040 }));

      const buf0 = order.models[0]!;
      expect(buf0.filled).toBe(true);
      expect(buf0.fillPrice).toBe(0.00001050);
      expect(buf0.fillBar).toBe(1); // first bar
      expect(db.updateFillModelResult).toHaveBeenCalled();
    });

    it("fills buffer_010 (1%) when candle.high >= limitPrice * 1.01", () => {
      const order = makeOrder({ limitPrice: 0.00001000 });
      sim.registerOrder(order);

      // fillThreshold for buffer_010 = limitPrice * (1 + 1/100) = 0.00001000 * 1.01
      // Use a candle.high clearly above the threshold to avoid floating point edge cases
      sim.tick(makeCandle({ high: 0.00001015, low: 0.00000995 }));

      const buf1 = order.models[1]!;
      expect(buf1.filled).toBe(true);
      // fillPrice is the threshold at the moment of fill
      expect(buf1.fillPrice).toBeCloseTo(0.00001000 * 1.01, 8);
    });

    it("removes order from tracking once all models are resolved", () => {
      const order = makeOrder({ expiryBars: 1, limitPrice: 0.00001000 });
      // buffer_0 fills when high >= 0.00001000
      // buffer_010 fills when high >= 0.00001010
      sim.registerOrder(order);

      // this candle fills both models
      sim.tick(makeCandle({ high: 0.00001010, low: 0.00000990 }));

      // order should be removed since all models are filled/expired
      expect(sim.hasOpenOrders()).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  describe("tick — expiry", () => {
    it("marks unfilled models as expired after expiryBars", () => {
      const order = makeOrder({
        limitPrice: 0.00002000, // price is far above current candles
        expiryBars: 2,
      });
      sim.registerOrder(order);

      const noTouch = makeCandle({ high: 0.00001900, low: 0.00001800 });

      sim.tick(noTouch); // bar 1 — no fill, no expiry yet
      sim.tick(noTouch); // bar 2 — hits expiryBars → order removed

      expect(sim.hasOpenOrders()).toBe(false);
      // updateFillModelResult was called to record expiry
      expect(db.updateFillModelResult).toHaveBeenCalled();
    });

    it("does NOT expire before expiryBars is reached", () => {
      const order = makeOrder({
        limitPrice: 0.00002000,
        expiryBars: 4,
      });
      sim.registerOrder(order);

      const noTouch = makeCandle({ high: 0.00001900, low: 0.00001800 });

      sim.tick(noTouch); // bar 1
      sim.tick(noTouch); // bar 2
      sim.tick(noTouch); // bar 3

      expect(sim.hasOpenOrders()).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  describe("reloadFromDb", () => {
    it("loads nothing when DB returns no pending orders", () => {
      (db.getPendingFillModelOrders as ReturnType<typeof vi.fn>).mockReturnValue([]);
      sim.reloadFromDb("PEPEUSDT", 100);
      expect(sim.hasOpenOrders()).toBe(false);
    });
  });
});
