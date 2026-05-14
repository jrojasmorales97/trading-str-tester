import { v4 as uuidv4 } from "uuid";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import type { IStrategy, StrategySignal } from "../../../src/domain/strategies/IStrategy.js";
import type { Database } from "../infrastructure/db/Database.js";
import { bufferPctToKey } from "../shared/config.js";
import { logger } from "../shared/logger.js";

/** Rich result returned per newly processed entry signal */
export interface ProcessedSignal {
  signalId: string;
  /** The paper_orders.order_id created for this signal */
  orderId: string;
  symbol: string;
  side: "short";
  limitPrice: number;
  tpPrice: number | null;
  slPrice: number | null;
  expiryBars: number;
  makerFeeRate: number;
  takerFeeRate: number;
  /** Timestamp of fill candle (when the strategy reported the fill) */
  fillCandleTime: string;
  /** Timestamp of setup/placement candle */
  setupCandleTime: string;
  /** Index of the setup candle in the current buffer */
  setupBufferIndex: number;
  /** Raw meta from signal */
  meta: Record<string, unknown>;
}

/**
 * SignalProcessor runs the strategy on each new closed candle and detects new
 * fill-entry signals.
 *
 * Design note: MtfMakerPullbackScalperStrategy (and maker strategies in general)
 * emit signals only when a pending limit order FILLS (not when it is placed).
 * The signal's meta.signalTimestamp tells us the setup/placement candle.
 * The signal appears in the buffer at the candle index where the fill occurred.
 *
 * SignalProcessor exploits this by comparing signal count between runs:
 *   - If signals.length increased since last run → new fill(s) on the current candle
 *   - Each new fill creates a strategy_signal row and a paper_order row
 *   - A set of fill_model_results rows is also created for parallel model evaluation
 *
 * Idempotency: the DB UNIQUE constraint on (symbol, strategy, candle_time, setup_type)
 * prevents duplicate inserts even if the processor runs twice on the same candle.
 */
export class SignalProcessor {
  private lastKnownSignalCount = 0;

  constructor(
    private readonly db: Database,
    private readonly strategy: IStrategy,
    private readonly symbol: string,
    private readonly strategyName: string,
    private readonly interval: string,
    private readonly fillModelBuffers: number[],
    /** Fee rates forwarded to orders (can be overridden per-signal from meta) */
    private readonly defaultMakerFeeRate: number = 0.0002,
    private readonly defaultTakerFeeRate: number = 0.0005
  ) {}

  // ---------------------------------------------------------------------------
  // Main entry point — called after each closed candle is appended to buffer
  // ---------------------------------------------------------------------------

  /**
   * Evaluates the strategy on the current buffer and processes any new entry signals.
   * Returns the list of newly processed signals (empty if nothing new).
   */
  evaluate(buffer: Candle[]): ProcessedSignal[] {
    if (buffer.length < 10) return []; // need minimal warmup

    let visualData;
    try {
      visualData = this.strategy.generateVisualData
        ? this.strategy.generateVisualData(buffer)
        : { signals: this.strategy.generateSignals(buffer), indicatorSeries: [] };
    } catch (err) {
      logger.error("SignalProcessor: strategy threw during evaluation", {
        err: err instanceof Error ? err.message : String(err),
      });
      return [];
    }

    const allSignals = visualData.signals;

    // Only entry signals (action = "sell" for shorts, with entryMode = "maker_limit")
    const entrySignals = allSignals.filter(isEntrySignal);

    if (entrySignals.length <= this.lastKnownSignalCount) {
      this.lastKnownSignalCount = entrySignals.length;
      return [];
    }

    // Process all new entry signals since last run
    const newSignals = entrySignals.slice(this.lastKnownSignalCount);
    this.lastKnownSignalCount = entrySignals.length;

    const results: ProcessedSignal[] = [];

    for (const signal of newSignals) {
      const processed = this.processEntrySignal(signal, buffer);
      if (processed) {
        results.push(processed);
      }
    }

    return results;
  }

  /** Sync lastKnownSignalCount with DB on startup (prevents reprocessing old signals) */
  syncFromDb(): void {
    const dbSignalCount = this.db.getSignalCount(this.symbol, this.strategyName);
    // Reset to 0 and rely on DB idempotency (INSERT OR IGNORE) to handle duplicates on restart.
    this.lastKnownSignalCount = 0;
    logger.info("SignalProcessor synced from DB", {
      dbSignalCount,
      note: "lastKnownSignalCount reset to 0; idempotency via DB UNIQUE constraint",
    });
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private processEntrySignal(signal: StrategySignal, buffer: Candle[]): ProcessedSignal | null {
    const meta = signal.meta ?? {};

    // Extract setup candle time (when order was placed) from meta.signalTimestamp
    const setupCandleTime =
      metaStr(meta, "signalTimestamp") ??
      metaStr(meta, "orderCreatedTimestamp") ??
      buffer[signal.index]?.timestamp.toISOString() ??
      new Date().toISOString();

    const fillCandleTime =
      metaStr(meta, "entryTimestamp") ??
      buffer[signal.index]?.timestamp.toISOString() ??
      new Date().toISOString();

    const setupType = metaStr(meta, "setupType") ?? "unknown";
    const limitPrice = signal.entryPrice ?? 0;
    const tpPrice = signal.takeProfitPrice ?? null;
    const slPrice = signal.stopLossPrice ?? null;

    if (limitPrice <= 0) {
      logger.warn("SignalProcessor: signal has no valid limitPrice, skipping", {
        signalIndex: signal.index,
        setupType,
      });
      return null;
    }

    const signalId = uuidv4();
    const orderId = uuidv4();

    const orderExpiryBars = metaNum(meta, "orderExpiryBars") ?? 4;
    const makerFeeRate = metaNum(meta, "makerFeeRate") ?? this.defaultMakerFeeRate;
    const takerFeeRate = metaNum(meta, "takerFeeRate") ?? this.defaultTakerFeeRate;

    // Insert signal (idempotent — UNIQUE on symbol+strategy+candle_time+setup_type)
    const inserted = this.db.insertSignalIfNew({
      signalId,
      symbol: this.symbol,
      strategy: this.strategyName,
      timeframe: this.interval,
      signalTime: fillCandleTime,
      candleTime: setupCandleTime,
      side: signal.entrySide ?? "short",
      setupType,
      limitPrice,
      tpPrice: tpPrice ?? null,
      slPrice: slPrice ?? null,
      expiryBar: orderExpiryBars,
      htfEma: metaNum(meta, "htfEma") ?? null,
      htfAdx: metaNum(meta, "htfAdx") ?? null,
      htfDistPct: metaNum(meta, "htfDistPct") ?? null,
      mtfRsi: metaNum(meta, "mtfRsi") ?? null,
      mtfEma: metaNum(meta, "mtfEma") ?? null,
      ltfAtrPct: metaNum(meta, "ltfAtrPct") ?? null,
      upperWickPct: metaNum(meta, "upperWickPct") ?? null,
      nearRecentHighPct: metaNum(meta, "nearRecentHighPct") ?? null,
      recentHigh: metaNum(meta, "recentHigh") ?? null,
      prevSwingHigh: metaNum(meta, "prevSwingHigh") ?? null,
      metaJson: JSON.stringify(meta),
    });

    if (!inserted) {
      // Already in DB — race condition or restart replay
      logger.debug("SignalProcessor: signal already in DB, skipping", {
        symbol: this.symbol,
        candleTime: setupCandleTime,
        setupType,
      });
      return null;
    }

    // Create the master paper order (already filled under buffer_0)
    this.db.insertOrder({
      orderId,
      signalId,
      symbol: this.symbol,
      side: signal.entrySide ?? "short",
      limitPrice,
      expiresAt: null,
      quantity: 1,
      makerFeeRate,
      takerFeeRate,
      limitFillBufferPct: 0,
    });

    // Mark master order as filled immediately (buffer_0 fill is what the strategy reported)
    this.db.updateOrderStatus(orderId, {
      status: "filled",
      touchedAt: fillCandleTime,
      filledAt: fillCandleTime,
      filledQuantity: 1,
      averageFillPrice: limitPrice,
    });

    // Create fill_model_results for all configured buffer levels
    const orderWaitBars = metaNum(meta, "orderWaitBars") ?? 1;
    this.createFillModelResults(
      orderId,
      signal.index,
      limitPrice,
      setupCandleTime,
      fillCandleTime,
      orderWaitBars,
      orderExpiryBars,
      buffer
    );

    logger.info("SignalProcessor: new signal processed", {
      signalId,
      orderId,
      symbol: this.symbol,
      setupType,
      setupCandleTime,
      fillCandleTime,
      limitPrice,
    });

    const setupBufferIndex = Math.max(0, signal.index - orderWaitBars);
    return {
      signalId,
      orderId,
      symbol: this.symbol,
      side: "short",
      limitPrice,
      tpPrice: signal.takeProfitPrice ?? null,
      slPrice: signal.stopLossPrice ?? null,
      expiryBars: orderExpiryBars,
      makerFeeRate,
      takerFeeRate,
      fillCandleTime,
      setupCandleTime,
      setupBufferIndex,
      meta: meta as Record<string, unknown>,
    };
  }

  /**
   * Evaluates each fill model buffer retrospectively using candles already
   * stored in the buffer. For models where fill can't be determined yet
   * (e.g., higher buffers that need candles beyond the current one),
   * we record them as pending and OrderLifecycleService will update them
   * on future candles.
   */
  private createFillModelResults(
    orderId: string,
    fillSignalIndex: number,
    limitPrice: number,
    setupCandleTime: string,
    _fillCandleTime: string,
    orderWaitBars: number,
    orderExpiryBars: number,
    buffer: Candle[]
  ): void {
    // Identify the setup candle index in the buffer
    const setupIndex = fillSignalIndex - orderWaitBars;

    for (const bufferPct of this.fillModelBuffers) {
      const modelKey = bufferPctToKey(bufferPct);
      this.db.insertFillModelResult({ orderId, modelKey, bufferPct });

      // buffer_0 is already filled (that's what triggered this signal)
      if (bufferPct === 0) {
        const barToFill = orderWaitBars;
        this.db.updateFillModelResult(orderId, modelKey, {
          touched: true,
          touchTime: setupCandleTime,
          touchPrice: limitPrice,
          barsToTouch: 0,
          filled: true,
          fillPrice: limitPrice,
          barsToFill: barToFill,
        });
        continue;
      }

      // For higher buffers: check candles from setup to fill in the current buffer
      const fillThreshold = limitPrice * (1 + bufferPct / 100);
      let touchedBar: number | null = null;
      let filledBar: number | null = null;
      let touchPrice: number | null = null;

      for (let i = setupIndex; i <= fillSignalIndex && i < buffer.length; i++) {
        const c = buffer[i];
        if (!c) continue;
        if (touchedBar === null && c.high >= limitPrice) {
          touchedBar = i - setupIndex;
          touchPrice = c.high;
        }
        if (filledBar === null && c.high >= fillThreshold) {
          filledBar = i - setupIndex;
        }
        if (filledBar !== null) break;
      }

      const withinExpiry = (bar: number) => bar < orderExpiryBars;

      if (touchedBar !== null && withinExpiry(touchedBar)) {
        const fillBar = filledBar !== null && withinExpiry(filledBar) ? filledBar : null;
        const fillCandleIdx = fillBar !== null ? setupIndex + fillBar : null;
        const fillCandleTs =
          fillCandleIdx !== null
            ? (buffer[fillCandleIdx]?.timestamp.toISOString() ?? null)
            : null;
        const touchTs = buffer[setupIndex + touchedBar]?.timestamp.toISOString() ?? null;

        this.db.updateFillModelResult(orderId, modelKey, {
          touched: true,
          ...(touchTs !== null ? { touchTime: touchTs } : {}),
          ...(touchPrice !== null ? { touchPrice } : {}),
          barsToTouch: touchedBar,
          filled: fillBar !== null,
          ...(fillCandleTs !== null ? { fillTime: fillCandleTs } : {}),
          ...(fillBar !== null ? { fillPrice: fillThreshold } : {}),
          ...(fillBar !== null ? { barsToFill: fillBar } : {}),
        });
      }
      // If not touched or fill not determinable yet: leave as default (touched=0, filled=0)
      // OrderLifecycleService will update on future candles if still within expiry window
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isEntrySignal(s: StrategySignal): boolean {
  return (
    s.action === "sell" &&
    s.entrySide === "short" &&
    (s.meta?.["entryMode"] === "maker_limit" || s.entryPrice !== undefined)
  );
}

function metaStr(
  meta: Record<string, unknown>,
  key: string
): string | null {
  const v = meta[key];
  if (v == null) return null;
  return typeof v === "string" ? v : String(v);
}

function metaNum(
  meta: Record<string, unknown>,
  key: string
): number | null {
  const v = meta[key];
  if (v == null) return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return isNaN(n) ? null : n;
}
