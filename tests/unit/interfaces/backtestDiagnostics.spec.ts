import { describe, expect, it } from "vitest";
import type { EquityPoint, Trade } from "../../../src/domain/entities/Backtest.js";
import {
  computeSideBreakdown,
  computeExitReasonBreakdown,
  computeWorstDrawdowns,
  computeWeeklyPerformance
} from "../../../src/interfaces/cli/ui/report.js";

function tradeBase(overrides: Partial<Trade>): Trade {
  return {
    side: "long",
    entryTime: new Date(Date.UTC(2026, 0, 1, 0, 0, 0)),
    exitTime: new Date(Date.UTC(2026, 0, 1, 1, 0, 0)),
    entryPrice: 100,
    exitPrice: 110,
    returnPct: 1,
    ...overrides
  };
}

describe("backtest diagnostics", () => {
  it("calcula long/short breakdown", () => {
    const trades: Trade[] = [
      tradeBase({ side: "long", returnPct: 5 }),
      tradeBase({ side: "long", returnPct: -2 }),
      tradeBase({ side: "short", returnPct: 3 })
    ];

    const rows = computeSideBreakdown(trades);
    const longRow = rows.find((row) => row.side === "long");
    const shortRow = rows.find((row) => row.side === "short");

    expect(longRow).toMatchObject({
      trades: 2,
      winRatePct: 50,
      profitFactor: 2.5,
      netPnlPct: 3,
      avgWinPct: 5,
      avgLossPct: -2,
      maxLossPct: -2
    });
    expect(shortRow).toMatchObject({
      trades: 1,
      winRatePct: 100,
      profitFactor: 3,
      netPnlPct: 3
    });
  });

  it("calcula exit reason breakdown", () => {
    const trades: Trade[] = [
      tradeBase({ exitType: "take-profit", returnPct: 2 }),
      tradeBase({ exitType: "stop-loss", returnPct: -1 }),
      tradeBase({ exitType: "signal", returnPct: 0.5 }),
      tradeBase({ exitType: "end-of-backtest", returnPct: 1 }),
      tradeBase({ returnPct: -0.2 })
    ];

    const rows = computeExitReasonBreakdown(trades);
    const takeProfit = rows.find((row) => row.key === "take-profit");
    const stopLoss = rows.find((row) => row.key === "stop-loss");
    const signal = rows.find((row) => row.key === "signal");
    const end = rows.find((row) => row.key === "end-of-backtest");
    const unknown = rows.find((row) => row.key === "unknown");

    expect(takeProfit?.trades).toBe(1);
    expect(stopLoss?.trades).toBe(1);
    expect(signal?.trades).toBe(1);
    expect(end?.trades).toBe(1);
    expect(unknown?.trades).toBe(1);
  });

  it("detecta peores drawdowns", () => {
    const points: EquityPoint[] = [
      { timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0)), equity: 100 },
      { timestamp: new Date(Date.UTC(2026, 0, 2, 0, 0)), equity: 120 },
      { timestamp: new Date(Date.UTC(2026, 0, 3, 0, 0)), equity: 110 },
      { timestamp: new Date(Date.UTC(2026, 0, 4, 0, 0)), equity: 90 },
      { timestamp: new Date(Date.UTC(2026, 0, 5, 0, 0)), equity: 130 },
      { timestamp: new Date(Date.UTC(2026, 0, 6, 0, 0)), equity: 115 },
      { timestamp: new Date(Date.UTC(2026, 0, 7, 0, 0)), equity: 100 },
      { timestamp: new Date(Date.UTC(2026, 0, 8, 0, 0)), equity: 105 }
    ];

    const trades: Trade[] = [
      tradeBase({ exitTime: new Date(Date.UTC(2026, 0, 3, 0, 0)), returnPct: -1 }),
      tradeBase({ exitTime: new Date(Date.UTC(2026, 0, 5, 0, 0)), returnPct: 2 }),
      tradeBase({ exitTime: new Date(Date.UTC(2026, 0, 6, 0, 0)), returnPct: -0.5 }),
      tradeBase({ exitTime: new Date(Date.UTC(2026, 0, 8, 0, 0)), returnPct: -0.2 })
    ];

    const drawdowns = computeWorstDrawdowns(points, trades, 2);

    expect(drawdowns).toHaveLength(2);
    expect(drawdowns[0]?.depthPct).toBeCloseTo(25, 2);
    expect(drawdowns[0]?.recoveredTime).not.toBeNull();
    expect(drawdowns[0]?.tradeCount).toBe(2);
    expect(drawdowns[1]?.recoveredTime).toBeNull();
    expect(drawdowns[1]?.tradeCount).toBe(2);
  });

  it("agrupa performance semanal", () => {
    const trades: Trade[] = [
      tradeBase({ exitTime: new Date(Date.UTC(2025, 10, 10, 12, 0)), returnPct: 1 }),
      tradeBase({ exitTime: new Date(Date.UTC(2025, 10, 12, 12, 0)), returnPct: -0.5 }),
      tradeBase({ exitTime: new Date(Date.UTC(2025, 10, 20, 12, 0)), returnPct: 0.8 })
    ];

    const rows = computeWeeklyPerformance(trades);

    expect(rows).toHaveLength(2);
    expect(rows[0]?.weekKey).toBe("2025-W46");
    expect(rows[0]?.trades).toBe(2);
    expect(rows[1]?.weekKey).toBe("2025-W47");
    expect(rows[1]?.trades).toBe(1);
  });
});
