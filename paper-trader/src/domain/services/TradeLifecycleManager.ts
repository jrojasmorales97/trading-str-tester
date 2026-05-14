import { v4 as uuidv4 } from "uuid";
import type { Candle } from "../../../../src/domain/entities/Candle.js";
import type { Database } from "../../infrastructure/db/Database.js";
import { logger } from "../../shared/logger.js";

export interface TradeConfig {
  makerFeeRate: number;
  takerFeeRate: number;
  entryFeeMode: "maker" | "taker";
  exitFeeMode: "maker" | "taker";
  slippagePct: number;
  maxHoldBars: number;
  noFtBars: number;
  minMoveInFavorPct: number;
}

export interface ActiveTrade {
  tradeId: string;
  /** entryOrderId in DB (paper_orders.order_id) */
  orderId: string;
  signalId: string;
  symbol: string;
  side: "short";
  entryPrice: number;
  quantity: number;
  tpPrice: number | null;
  slPrice: number | null;
  entryTime: string;
  config: TradeConfig;
  barsHeld: number;
  // Price extremes for MAE/MFE (short: adverse = high, favorable = low)
  highestSinceEntry: number;
  lowestSinceEntry: number;
}

export type TradeCloseReason = "tp" | "sl" | "max_hold" | "no_follow_through" | "manual";

export interface TradeCloseResult {
  tradeId: string;
  orderId: string;
  reason: TradeCloseReason;
  exitPrice: number;
  exitTime: string;
  grossPnl: number;
  netPnl: number;
  fees: number;
  entryFee: number;
  exitFee: number;
  returnPct: number;
  maePct: number;
  mfePct: number;
  barsHeld: number;
}

/**
 * TradeLifecycleManager handles the primary (buffer_0) trade from open to close.
 *
 * Responsibilities:
 * - Open a trade after a confirmed fill signal
 * - On each candle: check SL, TP, maxHold, noFollowThrough exit conditions
 * - Update MAE/MFE tracking in memory (persisted to bars_held on close)
 * - Close the trade with full PnL calculations
 *
 * Only ONE trade can be open at a time (consistent with strategy behavior).
 */
export class TradeLifecycleManager {
  private activeTrade: ActiveTrade | null = null;

  constructor(private readonly db: Database) {}

  // ---------------------------------------------------------------------------
  // Startup — recover open trade from DB
  // ---------------------------------------------------------------------------

  reloadFromDb(symbol: string): void {
    const row = this.db.getOpenTrade(symbol);
    if (!row) {
      this.activeTrade = null;
      logger.info("TradeLifecycleManager: no open trade found in DB");
      return;
    }

    // Reconstruct TradeConfig from meta_json stored in strategy_signals
    let config: TradeConfig = DEFAULT_TRADE_CONFIG;
    if (row.metaJson) {
      try {
        const meta = JSON.parse(row.metaJson) as Record<string, unknown>;
        config = extractTradeConfig(meta);
      } catch {
        logger.warn("TradeLifecycleManager: failed to parse meta_json, using defaults");
      }
    }

    this.activeTrade = {
      tradeId: row.tradeId,
      orderId: row.entryOrderId,
      signalId: row.signalId,
      symbol,
      side: "short",
      entryPrice: row.entryPrice,
      quantity: row.quantity,
      tpPrice: row.tpPrice,
      slPrice: row.slPrice,
      entryTime: row.entryTime,
      config,
      barsHeld: row.barsHeld ?? 0,
      // After crash, we don't have in-memory extremes. Use entry price as conservative start.
      highestSinceEntry: row.entryPrice,
      lowestSinceEntry: row.entryPrice,
    };

    logger.info("TradeLifecycleManager: recovered open trade from DB", {
      tradeId: this.activeTrade.tradeId,
      entryPrice: this.activeTrade.entryPrice,
      entryTime: this.activeTrade.entryTime,
    });
  }

  // ---------------------------------------------------------------------------
  // Open a new trade
  // ---------------------------------------------------------------------------

  openNewTrade(params: {
    orderId: string;
    signalId: string;
    symbol: string;
    entryPrice: number;
    quantity: number;
    tpPrice: number | null;
    slPrice: number | null;
    entryTime: string;
    config: TradeConfig;
  }): ActiveTrade {
    if (this.activeTrade) {
      throw new Error(
        `Cannot open trade: another trade is already open (tradeId=${this.activeTrade.tradeId})`
      );
    }

    const tradeId = uuidv4();

    this.db.insertTrade({
      tradeId,
      signalId: params.signalId,
      entryOrderId: params.orderId,
      symbol: params.symbol,
      side: "short",
      modelKey: "buffer_0",
      entryTime: params.entryTime,
      entryPrice: params.entryPrice,
      quantity: params.quantity,
    });

    this.activeTrade = {
      tradeId,
      orderId: params.orderId,
      signalId: params.signalId,
      symbol: params.symbol,
      side: "short",
      entryPrice: params.entryPrice,
      quantity: params.quantity,
      tpPrice: params.tpPrice,
      slPrice: params.slPrice,
      entryTime: params.entryTime,
      config: params.config,
      barsHeld: 0,
      highestSinceEntry: params.entryPrice,
      lowestSinceEntry: params.entryPrice,
    };

    logger.info("TradeLifecycleManager: trade opened", {
      tradeId,
      symbol: params.symbol,
      entryPrice: params.entryPrice,
      slPrice: params.slPrice,
      tpPrice: params.tpPrice,
    });

    return this.activeTrade;
  }

  // ---------------------------------------------------------------------------
  // Per-candle tick
  // ---------------------------------------------------------------------------

  /**
   * Evaluate exit conditions for the open trade on each closed candle.
   * Returns TradeCloseResult if the trade was closed, or null if still open.
   */
  tick(candle: Candle): TradeCloseResult | null {
    if (!this.activeTrade) return null;

    const t = this.activeTrade;
    const now = candle.timestamp.toISOString();

    // Update in-memory MAE/MFE (SHORT: adverse = price went up, favorable = price went down)
    t.highestSinceEntry = Math.max(t.highestSinceEntry, candle.high);
    t.lowestSinceEntry = Math.min(t.lowestSinceEntry, candle.low);
    t.barsHeld++;

    // Persist barsHeld periodically so recovery has a rough count
    if (t.barsHeld % 10 === 0) {
      this.db.updateTradeTracking(t.tradeId, { barsHeld: t.barsHeld });
    }

    // --- SL check (SHORT: SL is ABOVE entry, triggers when candle.high >= slPrice) ---
    if (t.slPrice !== null && candle.high >= t.slPrice) {
      const exitPrice = applySlippage(t.slPrice, "sl", t.config);
      return this.closeTrade(t, exitPrice, "sl", now, candle);
    }

    // --- TP check (SHORT: TP is BELOW entry, triggers when candle.low <= tpPrice) ---
    if (t.tpPrice !== null && candle.low <= t.tpPrice) {
      const exitPrice = applySlippage(t.tpPrice, "tp", t.config);
      return this.closeTrade(t, exitPrice, "tp", now, candle);
    }

    // --- noFollowThrough check ---
    if (t.barsHeld >= t.config.noFtBars && t.config.noFtBars > 0) {
      const moveInFavor = ((t.entryPrice - t.lowestSinceEntry) / t.entryPrice) * 100;
      if (moveInFavor < t.config.minMoveInFavorPct) {
        const exitPrice = applySlippage(candle.close, "market", t.config);
        return this.closeTrade(t, exitPrice, "no_follow_through", now, candle);
      }
    }

    // --- maxHold check ---
    if (t.barsHeld >= t.config.maxHoldBars) {
      const exitPrice = applySlippage(candle.close, "market", t.config);
      return this.closeTrade(t, exitPrice, "max_hold", now, candle);
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // Manual/forced close
  // ---------------------------------------------------------------------------

  forceClose(exitPrice: number, exitTime: string): TradeCloseResult | null {
    if (!this.activeTrade) return null;
    const syntheticCandle: Candle = {
      timestamp: new Date(exitTime),
      open: exitPrice,
      high: exitPrice,
      low: exitPrice,
      close: exitPrice,
      volume: 0,
    };
    return this.closeTrade(this.activeTrade, exitPrice, "manual", exitTime, syntheticCandle);
  }

  // ---------------------------------------------------------------------------
  // Accessors
  // ---------------------------------------------------------------------------

  getActiveTrade(): ActiveTrade | null {
    return this.activeTrade;
  }

  hasActiveTrade(): boolean {
    return this.activeTrade !== null;
  }

  // ---------------------------------------------------------------------------
  // Internal close logic
  // ---------------------------------------------------------------------------

  private closeTrade(
    t: ActiveTrade,
    exitPrice: number,
    reason: TradeCloseReason,
    exitTime: string,
    candle: Candle
  ): TradeCloseResult {
    const { config } = t;
    const exitFeeRate =
      config.exitFeeMode === "maker" ? config.makerFeeRate : config.takerFeeRate;
    const entryFeeRate =
      config.entryFeeMode === "maker" ? config.makerFeeRate : config.takerFeeRate;

    const entryFee = t.entryPrice * t.quantity * entryFeeRate;
    const exitFee = exitPrice * t.quantity * exitFeeRate;
    const fees = entryFee + exitFee;
    const slippage = Math.abs(exitPrice - (reason === "sl" ? (t.slPrice ?? exitPrice)
      : reason === "tp" ? (t.tpPrice ?? exitPrice)
      : exitPrice));

    // SHORT PnL: profit when price falls below entry
    const grossPnl = (t.entryPrice - exitPrice) * t.quantity;
    const netPnl = grossPnl - fees;
    const returnPct = (netPnl / (t.entryPrice * t.quantity)) * 100;

    // MAE/MFE final values
    const finalHighest = Math.max(t.highestSinceEntry, candle.high);
    const finalLowest = Math.min(t.lowestSinceEntry, candle.low);
    const maePct = ((finalHighest - t.entryPrice) / t.entryPrice) * 100; // adverse for short
    const mfePct = ((t.entryPrice - finalLowest) / t.entryPrice) * 100;  // favorable for short

    this.db.closeTrade(t.tradeId, {
      exitTime,
      exitPrice,
      grossPnl,
      netPnl,
      fees,
      slippage,
      exitReason: reason,
      barsHeld: t.barsHeld,
      maePct,
      mfePct,
      status: "closed",
    });

    const result: TradeCloseResult = {
      tradeId: t.tradeId,
      orderId: t.orderId,
      reason,
      exitPrice,
      exitTime,
      grossPnl,
      netPnl,
      fees,
      entryFee,
      exitFee,
      returnPct,
      maePct,
      mfePct,
      barsHeld: t.barsHeld,
    };

    logger.info("TradeLifecycleManager: trade closed", {
      tradeId: t.tradeId,
      reason,
      exitPrice,
      grossPnl: grossPnl.toFixed(4),
      netPnl: netPnl.toFixed(4),
      returnPct: returnPct.toFixed(3),
      barsHeld: t.barsHeld,
    });

    this.activeTrade = null;
    return result;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function applySlippage(
  basePrice: number,
  type: "sl" | "tp" | "market",
  config: TradeConfig
): number {
  // For a SHORT trade (BUY to close): slippage is always adverse (we pay more)
  void type; // same formula regardless of exit type
  const slip = config.slippagePct / 100;
  return basePrice * (1 + slip);
}

function extractTradeConfig(meta: Record<string, unknown>): TradeConfig {
  const num = (k: string, def: number) => {
    const v = meta[k];
    return typeof v === "number" ? v : def;
  };
  const str = (k: string, def: string) => {
    const v = meta[k];
    return typeof v === "string" ? v : def;
  };
  return {
    makerFeeRate: num("makerFeeRate", 0.0002),
    takerFeeRate: num("takerFeeRate", 0.0005),
    entryFeeMode: (str("entryFeeMode", "maker") as "maker" | "taker"),
    exitFeeMode: (str("exitFeeMode", "taker") as "maker" | "taker"),
    slippagePct: num("slippagePct", 0.01),
    maxHoldBars: num("maxHoldBars", 20),
    noFtBars: num("noFtBars", 4),
    minMoveInFavorPct: num("minMoveInFavorPct", 0.05),
  };
}

const DEFAULT_TRADE_CONFIG: TradeConfig = {
  makerFeeRate: 0.0002,
  takerFeeRate: 0.0005,
  entryFeeMode: "maker",
  exitFeeMode: "taker",
  slippagePct: 0.01,
  maxHoldBars: 20,
  noFtBars: 4,
  minMoveInFavorPct: 0.05,
};
