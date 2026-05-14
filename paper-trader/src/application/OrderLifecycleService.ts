import { v4 as uuidv4 } from "uuid";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import type { Database } from "../infrastructure/db/Database.js";
import { FillModelSimulator } from "../domain/services/FillModelSimulator.js";
import type { ProcessedSignal } from "./SignalProcessor.js";
import { logger } from "../shared/logger.js";
import { bufferPctToKey } from "../shared/config.js";

/**
 * OrderLifecycleService coordinates the fill model simulator:
 * - Receives new signals from SignalProcessor and creates DB records + in-memory tracking
 * - On each candle tick, drives FillModelSimulator to evaluate open fill models
 * - Reports per-model fill status back to callers (PaperTradingBot)
 *
 * The "master order" (buffer_0) is always considered filled when created here,
 * since SignalProcessor only fires on confirmed buffer_0 fills from the strategy.
 */
export class OrderLifecycleService {
  private fillSim: FillModelSimulator;

  constructor(
    private readonly db: Database,
    private readonly fillModelBuffers: number[]
  ) {
    this.fillSim = new FillModelSimulator(db);
  }

  // ---------------------------------------------------------------------------
  // Startup
  // ---------------------------------------------------------------------------

  reloadFromDb(symbol: string, bufferSize: number): void {
    this.fillSim.reloadFromDb(symbol, bufferSize);
  }

  // ---------------------------------------------------------------------------
  // Receive new confirmed fill signal (buffer_0)
  // ---------------------------------------------------------------------------

  /**
   * Called by PaperTradingBot when SignalProcessor detects a new entry signal.
   * Registers the order with FillModelSimulator for ongoing fill model tracking.
   * (paper_orders and fill_model_results rows are already created by SignalProcessor)
   */
  onNewSignal(signal: ProcessedSignal, currentBufferIndex: number): void {
    const { orderId, signalId, limitPrice, expiryBars } = signal;

    // Register in-memory tracker for remaining models
    const openOrder = FillModelSimulator.buildOpenOrder({
      orderId,
      signalId,
      limitPrice,
      setupBarIndex: signal.setupBufferIndex,
      expiryBars,
      fillModelBuffers: this.fillModelBuffers,
      primaryBufferPct: 0,
    });

    this.fillSim.registerOrder(openOrder);

    logger.debug("OrderLifecycleService: registered signal for fill model tracking", {
      orderId,
      limitPrice,
      fillModelCount: this.fillModelBuffers.length,
      currentBufferIndex,
    });
  }

  // ---------------------------------------------------------------------------
  // Per-candle tick
  // ---------------------------------------------------------------------------

  /**
   * Called for every closed candle. Drives fill model evaluation and expiry.
   */
  tick(candle: Candle): void {
    if (!this.fillSim.hasOpenOrders()) return;
    this.fillSim.tick(candle);
  }

  // ---------------------------------------------------------------------------
  // Settle fill models when primary trade closes
  // ---------------------------------------------------------------------------

  /**
   * When the primary (buffer_0) trade closes, settle all fill_model_results
   * for the given order with the real exit outcome.
   * Non-buffer-0 models that filled get the same exit data for comparison.
   * Models that never filled get outcome = "not_filled".
   */
  settleOrder(
    orderId: string,
    outcome: {
      exitPrice: number;
      exitTime: string;
      exitReason: string;
      grossPnlPerUnit: number;
      netPnlPerUnit: number;
      feesPerUnit: number;
      maePct: number;
      mfePct: number;
    }
  ): void {
    // Settle each model
    for (const bufferPct of this.fillModelBuffers) {
      const modelKey = bufferPctToKey(bufferPct);
      this.fillSim.settleModel(orderId, modelKey, {
        exitPrice: outcome.exitPrice,
        exitTime: outcome.exitTime,
        exitReason: outcome.exitReason,
        grossPnl: outcome.grossPnlPerUnit,
        netPnl: outcome.netPnlPerUnit,
        fees: outcome.feesPerUnit,
        maePct: outcome.maePct,
        mfePct: outcome.mfePct,
      });
    }

    this.fillSim.removeOrder(orderId);

    logger.info("OrderLifecycleService: settled order fill models", {
      orderId,
      exitReason: outcome.exitReason,
      exitPrice: outcome.exitPrice,
    });
  }

  // ---------------------------------------------------------------------------
  // Create a fresh order + signal in DB (utility, called by PaperTradingBot)
  // ---------------------------------------------------------------------------

  /**
   * Create a new paper_order row for a given signalId.
   * Returns the newly generated orderId.
   */
  createOrder(params: {
    signalId: string;
    symbol: string;
    side: string;
    limitPrice: number;
    quantity: number;
    expiresAt: string | null;
    makerFeeRate: number;
    takerFeeRate: number;
  }): string {
    const orderId = uuidv4();
    this.db.insertOrder({
      orderId,
      signalId: params.signalId,
      symbol: params.symbol,
      side: params.side,
      limitPrice: params.limitPrice,
      expiresAt: params.expiresAt,
      quantity: params.quantity,
      makerFeeRate: params.makerFeeRate,
      takerFeeRate: params.takerFeeRate,
      limitFillBufferPct: 0,
    });

    return orderId;
  }

  getOpenOrderCount(): number {
    return this.fillSim.getOpenOrderCount();
  }
}
