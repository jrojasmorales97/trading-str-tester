import type { Database } from "../../infrastructure/db/Database.js";
import { logger } from "../../shared/logger.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TradeOutcome {
  tradeId: string;
  netPnl: number;
  grossPnl: number;
  fees: number;
  returnPct: number;
  exitReason: string;
  entryTime: string;
  exitTime: string;
  barsHeld: number;
}

export interface RollingSnapshot {
  /** P&L fields are in USDT */
  totalNetPnl: number;
  totalGrossPnl: number;
  totalFees: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  /** Max peak-to-trough drawdown in USDT since bot start */
  maxDrawdownUsdt: number;
  /** Current drawdown from equity peak (USDT) */
  currentDrawdownUsdt: number;
  /** P&L of the last N trades */
  recentNetPnl: number;
  recentTradeCount: number;
  profitFactor: number;
  avgNetPnlPerTrade: number;
  /** Fill rate: trades closed / signals generated since last reset */
  fillRate: number;
  /** Fees / gross_pnl ratio (> 1 = paying more in fees than gross profit) */
  feesGrossRatio: number;
  /** How often trades reach maxHold / noFT exits vs tp/sl */
  maxHoldRatio: number;
}

// ---------------------------------------------------------------------------
// RollingMetricsCalculator
//
// Maintains in-memory P&L, drawdown, and fill-rate counters.
// On startup it reloads the last N trades from DB to restore state.
// Updated by PaperTradingBot after every trade close + every signal.
// ---------------------------------------------------------------------------

export class RollingMetricsCalculator {
  private equityPeak: number;
  private trades: TradeOutcome[] = [];
  private signalsSinceReset = 0;
  /** Denominator for fill rate: signals placed (buffer_0 fills) */
  private tradesFilled = 0;

  private readonly windowSize: number;

  constructor(
    private readonly db: Database,
    private readonly initialCapital: number,
    opts: { windowSize?: number } = {}
  ) {
    this.windowSize = opts.windowSize ?? 50;
    this.equityPeak = initialCapital;
  }

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------

  /** Reload recent closed trades from DB to restore metrics after restart */
  reloadFromDb(symbol: string): void {
    const rows = this.db.getClosedTrades(symbol);

    for (const row of rows) {
      const netPnl = row.net_pnl ?? 0;
      const grossPnl = row.gross_pnl ?? 0;
      const fees = row.fees ?? 0;
      const costBasis = row.quantity * row.entry_price;
      const returnPct = costBasis > 0 ? (netPnl / costBasis) * 100 : 0;

      this.recordTrade({
        tradeId: row.trade_id,
        netPnl,
        grossPnl,
        fees,
        returnPct,
        exitReason: row.exit_reason ?? "unknown",
        entryTime: row.entry_time,
        exitTime: row.exit_time ?? row.entry_time,
        barsHeld: row.bars_held ?? 0,
      });
    }

    // Count signals (strategy param not available here so count all for the symbol)
    const sigRow = this.db
      .prepare<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM strategy_signals WHERE symbol = ?`
      )
      .get(symbol) as { cnt: number } | undefined;
    this.signalsSinceReset = sigRow?.cnt ?? 0;
    this.tradesFilled = this.trades.length;

    logger.info("RollingMetricsCalculator restored", {
      tradeCount: this.trades.length,
      signalCount: this.signalsSinceReset,
    });
  }

  // ---------------------------------------------------------------------------
  // Update methods (called by PaperTradingBot)
  // ---------------------------------------------------------------------------

  onSignalGenerated(): void {
    this.signalsSinceReset++;
  }

  onTradeClosed(outcome: TradeOutcome): void {
    this.recordTrade(outcome);
    this.tradesFilled++;
  }

  // ---------------------------------------------------------------------------
  // Snapshot
  // ---------------------------------------------------------------------------

  getSnapshot(): RollingSnapshot {
    const totalNetPnl = this.trades.reduce((s, t) => s + t.netPnl, 0);
    const totalGrossPnl = this.trades.reduce((s, t) => s + t.grossPnl, 0);
    const totalFees = this.trades.reduce((s, t) => s + t.fees, 0);

    const wins = this.trades.filter((t) => t.netPnl > 0);
    const losses = this.trades.filter((t) => t.netPnl < 0);

    const grossProfit = wins.reduce((s, t) => s + t.grossPnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.grossPnl, 0));
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;

    const recentTrades = this.trades.slice(-this.windowSize);
    const recentNetPnl = recentTrades.reduce((s, t) => s + t.netPnl, 0);

    const maxHoldExits = this.trades.filter(
      (t) => t.exitReason === "max-hold" || t.exitReason === "no-follow-through"
    ).length;
    const maxHoldRatio = this.trades.length > 0 ? maxHoldExits / this.trades.length : 0;

    const fillRate =
      this.signalsSinceReset > 0 ? this.tradesFilled / this.signalsSinceReset : 0;

    const feesGrossRatio =
      totalGrossPnl !== 0 ? Math.abs(totalFees / totalGrossPnl) : 0;

    return {
      totalNetPnl,
      totalGrossPnl,
      totalFees,
      tradeCount: this.trades.length,
      winCount: wins.length,
      lossCount: losses.length,
      winRate: this.trades.length > 0 ? wins.length / this.trades.length : 0,
      maxDrawdownUsdt: this.computeMaxDrawdown(),
      currentDrawdownUsdt: Math.max(0, this.equityPeak - (this.initialCapital + totalNetPnl)),
      recentNetPnl,
      recentTradeCount: recentTrades.length,
      profitFactor,
      avgNetPnlPerTrade: this.trades.length > 0 ? totalNetPnl / this.trades.length : 0,
      fillRate,
      feesGrossRatio,
      maxHoldRatio,
    };
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private recordTrade(outcome: TradeOutcome): void {
    this.trades.push(outcome);
    const equity = this.initialCapital + this.trades.reduce((s, t) => s + t.netPnl, 0);
    if (equity > this.equityPeak) {
      this.equityPeak = equity;
    }
  }

  private computeMaxDrawdown(): number {
    let peak = this.initialCapital;
    let maxDD = 0;
    let running = this.initialCapital;

    for (const t of this.trades) {
      running += t.netPnl;
      if (running > peak) peak = running;
      const dd = peak - running;
      if (dd > maxDD) maxDD = dd;
    }
    return maxDD;
  }
}
