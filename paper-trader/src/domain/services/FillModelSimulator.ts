import type { Candle } from "../../../../src/domain/entities/Candle.js";
import type { Database } from "../../infrastructure/db/Database.js";
import { bufferPctToKey } from "../../shared/config.js";
import { logger } from "../../shared/logger.js";

export interface OpenFillModelOrder {
  orderId: string;
  signalId: string;
  limitPrice: number;
  setupBarIndex: number; // index in buffer when order was placed
  expiryBars: number;
  barsElapsed: number; // updated each candle
  models: Array<{
    modelKey: string;
    bufferPct: number;
    touched: boolean;
    filled: boolean;
    touchPrice: number | null;
    touchBar: number | null;
    fillPrice: number | null;
    fillBar: number | null;
    // tracked per-model trade (for what-if analytics after touch)
    trackingMfe: number; // max favorable excursion % since touch (for short: price fell)
    trackingMae: number; // max adverse excursion % since touch (for short: price rose)
    highestSinceTouch: number;
    lowestSinceTouch: number;
  }>;
}

/**
 * FillModelSimulator evaluates open fill model rows against each new candle.
 *
 * For each candle, it checks:
 * 1. If the model's fill threshold is crossed → mark filled
 * 2. If expiryBars elapsed without fill → mark expired
 * 3. After fill (or touch-only): track what-if outcome (MFE/MAE)
 *
 * It operates on in-memory state (OpenFillModelOrder[]) that is rebuilt from
 * DB on startup and mutated in-place as fills/expirations occur.
 */
export class FillModelSimulator {
  private openOrders: OpenFillModelOrder[] = [];

  constructor(private readonly db: Database) {}

  // ---------------------------------------------------------------------------
  // Startup: rebuild open orders from DB
  // ---------------------------------------------------------------------------

  /** Reload any fill_model_results that are still pending (filled = 0) from DB */
  reloadFromDb(symbol: string, currentBufferSize: number): void {
    const rows = this.db.getPendingFillModelOrders(symbol);

    // Group by orderId
    const orderMap = new Map<string, OpenFillModelOrder>();
    for (const row of rows) {
      if (!orderMap.has(row.order_id)) {
        orderMap.set(row.order_id, {
          orderId: row.order_id,
          signalId: row.signal_id,
          limitPrice: row.limit_price,
          setupBarIndex: currentBufferSize - 1, // approximate — will be off by some bars
          expiryBars: row.expiry_bars ?? 4,
          barsElapsed: 0,
          models: [],
        });
      }
      const o = orderMap.get(row.order_id)!;
      o.models.push({
        modelKey: row.model_key,
        bufferPct: row.buffer_pct,
        touched: row.touched === 1,
        filled: row.filled === 1,
        touchPrice: row.touch_price,
        touchBar: row.bars_to_touch,
        fillPrice: row.fill_price,
        fillBar: row.bars_to_fill,
        trackingMfe: 0,
        trackingMae: 0,
        highestSinceTouch: row.touch_price ?? Infinity,
        lowestSinceTouch: row.touch_price ?? -Infinity,
      });
    }

    this.openOrders = [...orderMap.values()];
    logger.info("FillModelSimulator reloaded from DB", { openOrderCount: this.openOrders.length });
  }

  // ---------------------------------------------------------------------------
  // Register a new order for tracking (called by OrderLifecycleService)
  // ---------------------------------------------------------------------------

  registerOrder(order: OpenFillModelOrder): void {
    // Remove any existing entry for this orderId (shouldn't happen, but defensive)
    this.openOrders = this.openOrders.filter((o) => o.orderId !== order.orderId);
    this.openOrders.push(order);
  }

  removeOrder(orderId: string): void {
    this.openOrders = this.openOrders.filter((o) => o.orderId !== orderId);
  }

  hasOpenOrders(): boolean {
    return this.openOrders.length > 0;
  }

  // ---------------------------------------------------------------------------
  // Per-candle evaluation
  // ---------------------------------------------------------------------------

  /**
   * Evaluate all open fill model results against the current candle.
   * Mutates in-memory state and persists changes to DB.
   */
  tick(candle: Candle): void {
    const now = candle.timestamp.toISOString();
    const toRemove: string[] = [];

    for (const order of this.openOrders) {
      order.barsElapsed++;
      let allDone = true;

      for (const m of order.models) {
        if (m.filled) {
          // Track what-if outcome after fill
          this.updatePostFillTracking(m, candle, order.orderId, now);
          // Model is settled — don't remove order until all models done
          continue;
        }

        const fillThreshold = order.limitPrice * (1 + m.bufferPct / 100);

        // Check touch (price reached at least the base limit)
        if (!m.touched && candle.high >= order.limitPrice) {
          m.touched = true;
          m.touchPrice = candle.high;
          m.touchBar = order.barsElapsed;
          m.highestSinceTouch = candle.high;
          m.lowestSinceTouch = candle.low;

          this.db.updateFillModelResult(order.orderId, m.modelKey, {
            touched: true,
            touchTime: now,
            touchPrice: candle.high,
            barsToTouch: order.barsElapsed,
          });
        }

        // Update post-touch tracking even before fill
        if (m.touched && !m.filled) {
          m.highestSinceTouch = Math.max(m.highestSinceTouch, candle.high);
          m.lowestSinceTouch = Math.min(m.lowestSinceTouch, candle.low);
        }

        // Check fill
        if (candle.high >= fillThreshold) {
          m.filled = true;
          m.fillPrice = fillThreshold;
          m.fillBar = order.barsElapsed;

          if (!m.touched) {
            m.touched = true;
            m.touchBar = order.barsElapsed;
            m.touchPrice = candle.high;
          }

          this.db.updateFillModelResult(order.orderId, m.modelKey, {
            filled: true,
            fillTime: now,
            fillPrice: fillThreshold,
            barsToFill: order.barsElapsed,
          });

          logger.debug("FillModelSimulator: fill detected", {
            orderId: order.orderId,
            modelKey: m.modelKey,
            fillThreshold,
            candleHigh: candle.high,
          });
          continue;
        }

        // Check expiry
        if (order.barsElapsed >= order.expiryBars) {
          // Not filled within expiry — mark as definitively not filled
          this.db.updateFillModelResult(order.orderId, m.modelKey, {
            exitReason: "expired",
          });
          logger.debug("FillModelSimulator: model expired", {
            orderId: order.orderId,
            modelKey: m.modelKey,
            barsElapsed: order.barsElapsed,
            expiryBars: order.expiryBars,
          });
        } else {
          allDone = false;
        }
      }

      if (allDone || order.barsElapsed >= order.expiryBars) {
        toRemove.push(order.orderId);
      }
    }

    for (const orderId of toRemove) {
      this.removeOrder(orderId);
    }
  }

  // ---------------------------------------------------------------------------
  // Post-fill what-if tracking (what happened after a touch for non-primary models)
  // ---------------------------------------------------------------------------

  /**
   * After a model fills, track the subsequent price action for MFE/MAE analytics.
   * Called until the order is settled.
   */
  private updatePostFillTracking(
    m: OpenFillModelOrder["models"][number],
    candle: Candle,
    orderId: string,
    now: string
  ): void {
    if (!m.fillPrice) return;

    m.highestSinceTouch = Math.max(m.highestSinceTouch, candle.high);
    m.lowestSinceTouch = Math.min(m.lowestSinceTouch, candle.low);

    // For SHORT trade: favorable = price fell below fill, adverse = price rose above fill
    const mfePct = ((m.fillPrice - m.lowestSinceTouch) / m.fillPrice) * 100;
    const maePct = ((m.highestSinceTouch - m.fillPrice) / m.fillPrice) * 100;

    if (mfePct > m.trackingMfe || maePct > m.trackingMae) {
      m.trackingMfe = Math.max(m.trackingMfe, mfePct);
      m.trackingMae = Math.max(m.trackingMae, maePct);

      this.db.updateFillModelResult(orderId, m.modelKey, {
        postTouchMfePct: m.trackingMfe,
        postTouchMaePct: m.trackingMae,
      });
    }

    // For touched-but-not-filled models, also track what would have happened
    if (!m.filled && m.touched && m.touchPrice) {
      const ptMfe = ((m.touchPrice - m.lowestSinceTouch) / m.touchPrice) * 100;
      const ptMae = ((m.highestSinceTouch - m.touchPrice) / m.touchPrice) * 100;
      this.db.updateFillModelResult(orderId, m.modelKey, {
        postTouchMfePct: ptMfe,
        postTouchMaePct: ptMae,
      });
    }
  }

  /** Settle a fill model result with final outcome (called when primary trade closes) */
  settleModel(
    orderId: string,
    modelKey: string,
    outcome: {
      exitPrice: number;
      exitTime: string;
      exitReason: string;
      grossPnl: number;
      netPnl: number;
      fees: number;
      maePct: number;
      mfePct: number;
    }
  ): void {
    this.db.updateFillModelResult(orderId, modelKey, outcome);
  }

  getOpenOrderCount(): number {
    return this.openOrders.length;
  }

  /** Build an OpenFillModelOrder from scratch for a new signal */
  static buildOpenOrder(params: {
    orderId: string;
    signalId: string;
    limitPrice: number;
    setupBarIndex: number;
    expiryBars: number;
    fillModelBuffers: number[];
    primaryBufferPct: number;
  }): OpenFillModelOrder {
    const models = params.fillModelBuffers.map((bufferPct) => ({
      modelKey: bufferPctToKey(bufferPct),
      bufferPct,
      // buffer_0 (primary) is already filled when this is called
      touched: bufferPct <= params.primaryBufferPct,
      filled: bufferPct <= params.primaryBufferPct,
      touchPrice: bufferPct <= params.primaryBufferPct ? params.limitPrice : null,
      touchBar: bufferPct <= params.primaryBufferPct ? 0 : null,
      fillPrice: bufferPct <= params.primaryBufferPct ? params.limitPrice : null,
      fillBar: bufferPct <= params.primaryBufferPct ? 0 : null,
      trackingMfe: 0,
      trackingMae: 0,
      highestSinceTouch: params.limitPrice,
      lowestSinceTouch: params.limitPrice,
    }));

    return {
      orderId: params.orderId,
      signalId: params.signalId,
      limitPrice: params.limitPrice,
      setupBarIndex: params.setupBarIndex,
      expiryBars: params.expiryBars,
      barsElapsed: 0,
      models,
    };
  }
}
