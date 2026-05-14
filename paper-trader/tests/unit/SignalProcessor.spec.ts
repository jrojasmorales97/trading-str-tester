import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Database } from "../../src/infrastructure/db/Database.js";
import { SignalProcessor } from "../../src/application/SignalProcessor.js";
import type { IStrategy, StrategySignal } from "../../../../src/domain/strategies/IStrategy.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDb(): Database {
  return {
    insertSignalIfNew: vi.fn().mockReturnValue(true),
    insertOrder: vi.fn(),
    updateOrderStatus: vi.fn(),
    insertFillModelResult: vi.fn(),
    updateFillModelResult: vi.fn(),
    getSignalCount: vi.fn().mockReturnValue(0),
  } as unknown as Database;
}

function makeStrategy(signals: StrategySignal[] = []): IStrategy {
  return {
    name: "test-strategy",
    generateSignals: vi.fn().mockReturnValue(signals),
  };
}

function makeBuffer(size: number) {
  const candles = [];
  for (let i = 0; i < size; i++) {
    candles.push({
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, i)),
      open: 0.00001000,
      high: 0.00001010,
      low: 0.00000990,
      close: 0.00001000,
      volume: 1_000_000,
    });
  }
  return candles;
}

/** Builds a valid "sell short maker_limit" signal */
function makeEntrySignal(index: number, limitPrice: number): StrategySignal {
  return {
    index,
    action: "sell",
    entrySide: "short",
    entryPrice: limitPrice,
    takeProfitPrice: limitPrice * 0.97,
    stopLossPrice: limitPrice * 1.045,
    meta: {
      entryMode: "maker_limit",
      setupType: "sweep",
      signalTimestamp: "2026-01-01T00:00:00.000Z",
      entryTimestamp: "2026-01-01T00:01:00.000Z",
      orderExpiryBars: 4,
      orderWaitBars: 1,
    },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("SignalProcessor", () => {
  let db: Database;
  let strategy: IStrategy;

  beforeEach(() => {
    db = makeDb();
    strategy = makeStrategy();
  });

  // -------------------------------------------------------------------------
  describe("evaluate — insufficient buffer", () => {
    it("returns empty when buffer has fewer than 10 candles", () => {
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0, 1]);
      const result = processor.evaluate(makeBuffer(9));
      expect(result).toHaveLength(0);
      expect(strategy.generateSignals).not.toHaveBeenCalled();
    });

    it("processes normally when buffer has exactly 10 candles", () => {
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0, 1]);
      const result = processor.evaluate(makeBuffer(10));
      expect(result).toHaveLength(0); // no signals from mock
    });
  });

  // -------------------------------------------------------------------------
  describe("evaluate — no new signals", () => {
    it("returns empty when strategy produces no entry signals", () => {
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0, 1]);
      const result = processor.evaluate(makeBuffer(20));
      expect(result).toHaveLength(0);
    });

    it("returns empty on second call when no additional signals were added", () => {
      const sig = makeEntrySignal(10, 0.00001050);
      strategy = makeStrategy([sig]);
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0, 1]);

      const first = processor.evaluate(makeBuffer(20));
      expect(first).toHaveLength(1); // one new signal

      const second = processor.evaluate(makeBuffer(20));
      expect(second).toHaveLength(0); // same signal count, nothing new
    });
  });

  // -------------------------------------------------------------------------
  describe("evaluate — new signal detected", () => {
    it("returns ProcessedSignal and calls DB insertion methods", () => {
      const sig = makeEntrySignal(10, 0.00001050);
      strategy = makeStrategy([sig]);
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0, 1]);

      const buffer = makeBuffer(20);
      const results = processor.evaluate(buffer);

      expect(results).toHaveLength(1);
      const r = results[0]!;
      expect(r.symbol).toBe("PEPEUSDT");
      expect(r.side).toBe("short");
      expect(r.limitPrice).toBe(0.00001050);
      expect(r.tpPrice).toBeCloseTo(0.00001050 * 0.97, 8);
      expect(r.slPrice).toBeCloseTo(0.00001050 * 1.045, 8);
      expect(r.expiryBars).toBe(4);

      // DB insertions
      expect(db.insertSignalIfNew).toHaveBeenCalledOnce();
      expect(db.insertOrder).toHaveBeenCalledOnce();
      expect(db.updateOrderStatus).toHaveBeenCalledOnce();
    });

    it("detects two consecutive new signals across two evaluate calls", () => {
      const sig1 = makeEntrySignal(10, 0.00001050);
      const sig2 = makeEntrySignal(15, 0.00001060);

      // First call: one signal
      (strategy.generateSignals as ReturnType<typeof vi.fn>).mockReturnValueOnce([sig1]);
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0]);

      const first = processor.evaluate(makeBuffer(20));
      expect(first).toHaveLength(1);

      // Second call: two signals (one old + one new)
      (strategy.generateSignals as ReturnType<typeof vi.fn>).mockReturnValueOnce([sig1, sig2]);
      const second = processor.evaluate(makeBuffer(20));
      expect(second).toHaveLength(1);
      expect(second[0]!.limitPrice).toBe(0.00001060);
    });
  });

  // -------------------------------------------------------------------------
  describe("evaluate — idempotency via DB UNIQUE constraint", () => {
    it("skips signal when DB returns false (already inserted)", () => {
      const sig = makeEntrySignal(10, 0.00001050);
      strategy = makeStrategy([sig]);
      (db.insertSignalIfNew as ReturnType<typeof vi.fn>).mockReturnValue(false); // already exists

      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0]);
      const results = processor.evaluate(makeBuffer(20));

      // Signal processed but not returned (null → skipped)
      expect(results).toHaveLength(0);
      expect(db.insertOrder).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  describe("evaluate — strategy with generateVisualData", () => {
    it("uses generateVisualData when available", () => {
      const sig = makeEntrySignal(10, 0.00001050);
      const strategyWithVisual: IStrategy = {
        name: "visual-strategy",
        generateSignals: vi.fn(),
        generateVisualData: vi.fn().mockReturnValue({ signals: [sig], indicatorSeries: [] }),
      };

      const processor = new SignalProcessor(
        db,
        strategyWithVisual,
        "PEPEUSDT",
        "test-strategy",
        "1m",
        [0]
      );
      const results = processor.evaluate(makeBuffer(20));

      expect(results).toHaveLength(1);
      expect(strategyWithVisual.generateVisualData).toHaveBeenCalledOnce();
      expect(strategyWithVisual.generateSignals).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  describe("evaluate — non-entry signals are ignored", () => {
    it("ignores buy signals", () => {
      const buySignal: StrategySignal = {
        index: 10,
        action: "buy",
        entrySide: "long",
        entryPrice: 0.00001050,
      };
      strategy = makeStrategy([buySignal]);
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0]);

      const results = processor.evaluate(makeBuffer(20));
      expect(results).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------
  describe("evaluate — signal with zero/missing limitPrice is skipped", () => {
    it("skips signal with limitPrice = 0", () => {
      const badSig: StrategySignal = {
        index: 10,
        action: "sell",
        entrySide: "short",
        entryPrice: 0,
        meta: { entryMode: "maker_limit", setupType: "sweep" },
      };
      strategy = makeStrategy([badSig]);
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0]);

      const results = processor.evaluate(makeBuffer(20));
      expect(results).toHaveLength(0);
      expect(db.insertSignalIfNew).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  describe("syncFromDb", () => {
    it("resets lastKnownSignalCount to 0 (relies on DB UNIQUE for idempotency)", () => {
      (db.getSignalCount as ReturnType<typeof vi.fn>).mockReturnValue(5);

      const sig = makeEntrySignal(10, 0.00001050);
      strategy = makeStrategy([sig]);
      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0]);

      // Manually advance signal count by one evaluate
      processor.evaluate(makeBuffer(20)); // lastKnown = 1

      // syncFromDb should reset to 0
      processor.syncFromDb();

      // Next evaluate: signal count is still 1 (same mock), so it re-processes
      const results = processor.evaluate(makeBuffer(20));
      expect(results).toHaveLength(1); // re-processed (DB would deduplicate via UNIQUE)
    });
  });

  // -------------------------------------------------------------------------
  describe("evaluate — strategy throws", () => {
    it("returns empty array and does not propagate the error", () => {
      (strategy.generateSignals as ReturnType<typeof vi.fn>).mockImplementation(() => {
        throw new Error("strategy crash");
      });

      const processor = new SignalProcessor(db, strategy, "PEPEUSDT", "test-strategy", "1m", [0]);

      expect(() => processor.evaluate(makeBuffer(20))).not.toThrow();
      const results = processor.evaluate(makeBuffer(20));
      expect(results).toHaveLength(0);
    });
  });
});
