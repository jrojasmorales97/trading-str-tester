import { describe, it, expect } from "vitest";
import { Database } from "../../src/infrastructure/db/Database.js";

describe("Database.insertSignalIfNew", () => {
  it("accepts missing optional named params (expiryTime, tp/sl, meta)", () => {
    const db = new Database(":memory:");

    expect(() =>
      db.insertSignalIfNew({
        signalId: "sig-1",
        symbol: "PEPEUSDT",
        strategy: "mtf-maker-pullback-scalper",
        timeframe: "1m",
        signalTime: "2026-05-18T07:49:00.000Z",
        candleTime: "2026-05-18T07:48:00.000Z",
        side: "short",
        setupType: "sweep",
        limitPrice: 0.0000105,
        expiryBar: 4,
      })
    ).not.toThrow();

    const countRow = db
      .prepare<{ c: number }>("SELECT COUNT(*) AS c FROM strategy_signals")
      .get();

    expect(countRow?.c).toBe(1);
    db.close();
  });
});
