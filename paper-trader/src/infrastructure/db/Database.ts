import BetterSqlite3 from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../../shared/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.join(__dirname, "schema.sql");
const CURRENT_SCHEMA_VERSION = 1;

export class Database {
  private readonly db: BetterSqlite3.Database;

  constructor(dbPath: string) {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });

    this.db = new BetterSqlite3(dbPath);

    // WAL mode + NORMAL synchronous = best durability/perf tradeoff for 24/7
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.pragma("synchronous = NORMAL");
    // Busy timeout: retry for up to 5s if another writer holds the lock
    this.db.pragma("busy_timeout = 5000");

    this.migrate();

    logger.info("Database ready", { path: dbPath });
  }

  // ---------------------------------------------------------------------------
  // Migration
  // ---------------------------------------------------------------------------

  private migrate(): void {
    const sql = fs.readFileSync(SCHEMA_PATH, "utf8");
    this.db.exec(sql);

    const row = this.db
      .prepare<[], { version: number }>(
        "SELECT MAX(version) AS version FROM schema_migrations"
      )
      .get();

    const currentVersion = row?.version ?? 0;

    if (currentVersion < CURRENT_SCHEMA_VERSION) {
      this.db
        .prepare("INSERT OR IGNORE INTO schema_migrations (version) VALUES (?)")
        .run(CURRENT_SCHEMA_VERSION);
      logger.info("Schema migration applied", {
        from: currentVersion,
        to: CURRENT_SCHEMA_VERSION,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Candles
  // ---------------------------------------------------------------------------

  upsertCandle(row: {
    symbol: string;
    interval: string;
    candleTime: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    source?: "live" | "recovered" | "warmup";
  }): void {
    this.db
      .prepare(
        `INSERT INTO candles (symbol, interval, candle_time, open, high, low, close, volume, source)
         VALUES (@symbol, @interval, @candleTime, @open, @high, @low, @close, @volume, @source)
         ON CONFLICT (symbol, interval, candle_time)
         DO UPDATE SET
           open   = excluded.open,
           high   = excluded.high,
           low    = excluded.low,
           close  = excluded.close,
           volume = excluded.volume`
      )
      .run({
        symbol: row.symbol,
        interval: row.interval,
        candleTime: row.candleTime,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        source: row.source ?? "live",
      });
  }

  getRecentCandles(
    symbol: string,
    interval: string,
    limit: number
  ): Array<{
    candleTime: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    source: string;
  }> {
    return this.db
      .prepare<
        [string, string, number],
        {
          candle_time: string;
          open: number;
          high: number;
          low: number;
          close: number;
          volume: number;
          source: string;
        }
      >(
        `SELECT candle_time, open, high, low, close, volume, source
         FROM candles
         WHERE symbol = ? AND interval = ?
         ORDER BY candle_time DESC
         LIMIT ?`
      )
      .all(symbol, interval, limit)
      .reverse()
      .map((r) => ({
        candleTime: r.candle_time,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
        source: r.source,
      }));
  }

  getLastCandleTime(symbol: string, interval: string): string | null {
    const row = this.db
      .prepare<
        [string, string],
        { candle_time: string }
      >(
        `SELECT candle_time FROM candles
         WHERE symbol = ? AND interval = ?
         ORDER BY candle_time DESC
         LIMIT 1`
      )
      .get(symbol, interval);
    return row?.candle_time ?? null;
  }

  // ---------------------------------------------------------------------------
  // Signals
  // ---------------------------------------------------------------------------

  insertSignalIfNew(row: {
    signalId: string;
    symbol: string;
    strategy: string;
    timeframe: string;
    signalTime: string;
    candleTime: string;
    side: string;
    setupType: string;
    limitPrice: number;
    tpPrice?: number | null;
    slPrice?: number | null;
    expiryTime?: string | null;
    expiryBar?: number | null;
    htfEma?: number | null;
    htfAdx?: number | null;
    htfDistPct?: number | null;
    mtfRsi?: number | null;
    mtfEma?: number | null;
    ltfAtrPct?: number | null;
    upperWickPct?: number | null;
    nearRecentHighPct?: number | null;
    recentHigh?: number | null;
    prevSwingHigh?: number | null;
    metaJson?: string | null;
  }): boolean {
    const payload = {
      signalId: row.signalId,
      symbol: row.symbol,
      strategy: row.strategy,
      timeframe: row.timeframe,
      signalTime: row.signalTime,
      candleTime: row.candleTime,
      side: row.side,
      setupType: row.setupType,
      limitPrice: row.limitPrice,
      tpPrice: row.tpPrice ?? null,
      slPrice: row.slPrice ?? null,
      expiryTime: row.expiryTime ?? null,
      expiryBar: row.expiryBar ?? null,
      htfEma: row.htfEma ?? null,
      htfAdx: row.htfAdx ?? null,
      htfDistPct: row.htfDistPct ?? null,
      mtfRsi: row.mtfRsi ?? null,
      mtfEma: row.mtfEma ?? null,
      ltfAtrPct: row.ltfAtrPct ?? null,
      upperWickPct: row.upperWickPct ?? null,
      nearRecentHighPct: row.nearRecentHighPct ?? null,
      recentHigh: row.recentHigh ?? null,
      prevSwingHigh: row.prevSwingHigh ?? null,
      metaJson: row.metaJson ?? null,
    };

    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO strategy_signals
         (signal_id, symbol, strategy, timeframe, signal_time, candle_time,
          side, setup_type, limit_price, tp_price, sl_price, expiry_time, expiry_bar,
          htf_ema, htf_adx, htf_dist_pct, mtf_rsi, mtf_ema,
          ltf_atr_pct, upper_wick_pct, near_recent_high_pct, recent_high, prev_swing_high,
          meta_json)
         VALUES
         (@signalId, @symbol, @strategy, @timeframe, @signalTime, @candleTime,
          @side, @setupType, @limitPrice, @tpPrice, @slPrice, @expiryTime, @expiryBar,
          @htfEma, @htfAdx, @htfDistPct, @mtfRsi, @mtfEma,
          @ltfAtrPct, @upperWickPct, @nearRecentHighPct, @recentHigh, @prevSwingHigh,
          @metaJson)`
      )
      .run(payload);
    return result.changes > 0;
  }

  // ---------------------------------------------------------------------------
  // Orders
  // ---------------------------------------------------------------------------

  insertOrder(row: {
    orderId: string;
    signalId: string;
    symbol: string;
    side: string;
    limitPrice: number;
    expiresAt?: string | null;
    quantity: number;
    makerFeeRate?: number | null;
    takerFeeRate?: number | null;
    limitFillBufferPct?: number;
  }): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO paper_orders
         (order_id, signal_id, symbol, side, limit_price, expires_at,
          quantity, maker_fee_rate, taker_fee_rate, limit_fill_buffer_pct)
         VALUES
         (@orderId, @signalId, @symbol, @side, @limitPrice, @expiresAt,
          @quantity, @makerFeeRate, @takerFeeRate, @limitFillBufferPct)`
      )
      .run({
        orderId: row.orderId,
        signalId: row.signalId,
        symbol: row.symbol,
        side: row.side,
        limitPrice: row.limitPrice,
        expiresAt: row.expiresAt ?? null,
        quantity: row.quantity,
        makerFeeRate: row.makerFeeRate ?? null,
        takerFeeRate: row.takerFeeRate ?? null,
        limitFillBufferPct: row.limitFillBufferPct ?? 0,
      });
  }

  updateOrderStatus(
    orderId: string,
    patch: {
      status: string;
      touchedAt?: string | null;
      filledAt?: string | null;
      cancelledAt?: string | null;
      cancelReason?: string | null;
      filledQuantity?: number;
      averageFillPrice?: number | null;
      interrupted?: boolean;
    }
  ): void {
    this.db
      .prepare(
        `UPDATE paper_orders SET
           status              = @status,
           touched_at          = COALESCE(@touchedAt, touched_at),
           filled_at           = COALESCE(@filledAt, filled_at),
           cancelled_at        = COALESCE(@cancelledAt, cancelled_at),
           cancel_reason       = COALESCE(@cancelReason, cancel_reason),
           filled_quantity     = COALESCE(@filledQuantity, filled_quantity),
           average_fill_price  = COALESCE(@averageFillPrice, average_fill_price),
           interrupted         = COALESCE(@interrupted, interrupted),
           updated_at          = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE order_id = @orderId`
      )
      .run({
        orderId,
        status: patch.status,
        touchedAt: patch.touchedAt ?? null,
        filledAt: patch.filledAt ?? null,
        cancelledAt: patch.cancelledAt ?? null,
        cancelReason: patch.cancelReason ?? null,
        filledQuantity: patch.filledQuantity ?? null,
        averageFillPrice: patch.averageFillPrice ?? null,
        interrupted: patch.interrupted != null ? (patch.interrupted ? 1 : 0) : null,
      });
  }

  getPendingOrders(symbol: string): Array<{
    orderId: string;
    signalId: string;
    side: string;
    limitPrice: number;
    status: string;
    expiresAt: string | null;
    quantity: number;
    makerFeeRate: number | null;
    takerFeeRate: number | null;
    limitFillBufferPct: number;
    createdAt: string;
  }> {
    return this.db
      .prepare<
        [string, string, string],
        {
          order_id: string;
          signal_id: string;
          side: string;
          limit_price: number;
          status: string;
          expires_at: string | null;
          quantity: number;
          maker_fee_rate: number | null;
          taker_fee_rate: number | null;
          limit_fill_buffer_pct: number;
          created_at: string;
        }
      >(
        `SELECT order_id, signal_id, side, limit_price, status, expires_at,
                quantity, maker_fee_rate, taker_fee_rate, limit_fill_buffer_pct, created_at
         FROM paper_orders
         WHERE symbol = ? AND status IN (?, ?)
         ORDER BY created_at ASC`
      )
      .all(symbol, "pending", "touched")
      .map((r) => ({
        orderId: r.order_id,
        signalId: r.signal_id,
        side: r.side,
        limitPrice: r.limit_price,
        status: r.status,
        expiresAt: r.expires_at,
        quantity: r.quantity,
        makerFeeRate: r.maker_fee_rate,
        takerFeeRate: r.taker_fee_rate,
        limitFillBufferPct: r.limit_fill_buffer_pct,
        createdAt: r.created_at,
      }));
  }

  // ---------------------------------------------------------------------------
  // Fill model results
  // ---------------------------------------------------------------------------

  insertFillModelResult(row: {
    orderId: string;
    modelKey: string;
    bufferPct: number;
  }): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO fill_model_results (order_id, model_key, buffer_pct)
         VALUES (@orderId, @modelKey, @bufferPct)`
      )
      .run(row);
  }

  getPendingFillModelOrders(symbol: string): Array<{
    order_id: string;
    signal_id: string;
    limit_price: number;
    expiry_bars: number;
    created_at: string;
    model_key: string;
    buffer_pct: number;
    touched: number;
    filled: number;
    touch_price: number | null;
    bars_to_touch: number | null;
    fill_price: number | null;
    bars_to_fill: number | null;
  }> {
    return this.db
      .prepare<[string, string, string]>(
        `SELECT po.order_id, po.signal_id, po.limit_price, ss.expiry_bar AS expiry_bars,
                po.created_at,
                fmr.model_key, fmr.buffer_pct,
                fmr.touched, fmr.filled,
                fmr.touch_price, fmr.bars_to_touch,
                fmr.fill_price, fmr.bars_to_fill
         FROM fill_model_results fmr
         JOIN paper_orders po ON po.order_id = fmr.order_id
         JOIN strategy_signals ss ON ss.signal_id = po.signal_id
         WHERE po.symbol = ? AND fmr.filled = 0 AND po.status NOT IN (?, ?)`
      )
      .all(symbol, "expired", "cancelled") as Array<{
        order_id: string;
        signal_id: string;
        limit_price: number;
        expiry_bars: number;
        created_at: string;
        model_key: string;
        buffer_pct: number;
        touched: number;
        filled: number;
        touch_price: number | null;
        bars_to_touch: number | null;
        fill_price: number | null;
        bars_to_fill: number | null;
      }>;
  }

  getSignalCount(symbol: string, strategy: string): number {
    const row = this.db
      .prepare<[string, string]>(
        `SELECT COUNT(*) AS cnt FROM strategy_signals WHERE symbol = ? AND strategy = ?`
      )
      .get(symbol, strategy) as { cnt: number } | undefined;
    return row?.cnt ?? 0;
  }

  updateFillModelResult(
    orderId: string,
    modelKey: string,
    patch: Partial<{
      touched: boolean;
      touchTime: string;
      touchPrice: number;
      barsToTouch: number;
      filled: boolean;
      fillTime: string;
      fillPrice: number;
      barsToFill: number;
      exitPrice: number;
      exitTime: string;
      exitReason: string;
      grossPnl: number;
      netPnl: number;
      fees: number;
      maePct: number;
      mfePct: number;
      postTouchMfePct: number;
      postTouchMaePct: number;
      postTouchExitType: string;
    }>
  ): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { orderId, modelKey };

    const mapping: Record<string, string> = {
      touched: "touched",
      touchTime: "touch_time",
      touchPrice: "touch_price",
      barsToTouch: "bars_to_touch",
      filled: "filled",
      fillTime: "fill_time",
      fillPrice: "fill_price",
      barsToFill: "bars_to_fill",
      exitPrice: "exit_price",
      exitTime: "exit_time",
      exitReason: "exit_reason",
      grossPnl: "gross_pnl",
      netPnl: "net_pnl",
      fees: "fees",
      maePct: "mae_pct",
      mfePct: "mfe_pct",
      postTouchMfePct: "post_touch_mfe_pct",
      postTouchMaePct: "post_touch_mae_pct",
      postTouchExitType: "post_touch_exit_type",
    };

    for (const [key, col] of Object.entries(mapping)) {
      const typedKey = key as keyof typeof patch;
      if (typedKey in patch && patch[typedKey] !== undefined) {
        sets.push(`${col} = @${key}`);
        params[key] =
          typeof patch[typedKey] === "boolean"
            ? patch[typedKey]
              ? 1
              : 0
            : patch[typedKey];
      }
    }

    if (sets.length === 0) return;
    sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");

    this.db
      .prepare(
        `UPDATE fill_model_results SET ${sets.join(", ")}
         WHERE order_id = @orderId AND model_key = @modelKey`
      )
      .run(params);
  }

  // ---------------------------------------------------------------------------
  // Trades
  // ---------------------------------------------------------------------------

  insertTrade(row: {
    tradeId: string;
    signalId: string;
    entryOrderId: string;
    symbol: string;
    side: string;
    modelKey: string;
    entryTime: string;
    entryPrice: number;
    quantity: number;
    makerFeeRate?: number | null;
    takerFeeRate?: number | null;
  }): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO paper_trades
         (trade_id, signal_id, entry_order_id, symbol, side, model_key,
          entry_time, entry_price, quantity)
         VALUES
         (@tradeId, @signalId, @entryOrderId, @symbol, @side, @modelKey,
          @entryTime, @entryPrice, @quantity)`
      )
      .run(row);
  }

  closeTrade(
    tradeId: string,
    patch: {
      exitTime: string;
      exitPrice: number;
      grossPnl: number;
      netPnl: number;
      fees: number;
      slippage: number;
      exitReason: string;
      barsHeld: number;
      maePct: number;
      mfePct: number;
      status: string;
    }
  ): void {
    this.db
      .prepare(
        `UPDATE paper_trades SET
           exit_time   = @exitTime,
           exit_price  = @exitPrice,
           gross_pnl   = @grossPnl,
           net_pnl     = @netPnl,
           fees        = @fees,
           slippage    = @slippage,
           exit_reason = @exitReason,
           bars_held   = @barsHeld,
           mae_pct     = @maePct,
           mfe_pct     = @mfePct,
           max_adverse_excursion_pct   = @maePct,
           max_favorable_excursion_pct = @mfePct,
           status      = @status,
           updated_at  = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE trade_id = @tradeId`
      )
      .run({ tradeId, ...patch });
  }

  getOpenTrade(symbol: string): {
    tradeId: string;
    signalId: string;
    entryOrderId: string;
    side: string;
    entryTime: string;
    entryPrice: number;
    quantity: number;
    modelKey: string;
    barsHeld: number | null;
    tpPrice: number | null;
    slPrice: number | null;
    metaJson: string | null;
  } | null {
    const row = this.db
      .prepare<
        [string, string],
        {
          trade_id: string;
          signal_id: string;
          entry_order_id: string;
          side: string;
          entry_time: string;
          entry_price: number;
          quantity: number;
          model_key: string;
          bars_held: number | null;
          tp_price: number | null;
          sl_price: number | null;
          meta_json: string | null;
        }
      >(
        `SELECT t.trade_id, t.signal_id, t.entry_order_id, t.side,
                t.entry_time, t.entry_price, t.quantity, t.model_key, t.bars_held,
                s.tp_price, s.sl_price, s.meta_json
         FROM paper_trades t
         JOIN strategy_signals s ON s.signal_id = t.signal_id
         WHERE t.symbol = ? AND t.status = ?
         ORDER BY t.entry_time DESC
         LIMIT 1`
      )
      .get(symbol, "open");

    if (!row) return null;
    return {
      tradeId: row.trade_id,
      signalId: row.signal_id,
      entryOrderId: row.entry_order_id,
      side: row.side,
      entryTime: row.entry_time,
      entryPrice: row.entry_price,
      quantity: row.quantity,
      modelKey: row.model_key,
      barsHeld: row.bars_held,
      tpPrice: row.tp_price,
      slPrice: row.sl_price,
      metaJson: row.meta_json,
    };
  }

  updateTradeTracking(
    tradeId: string,
    patch: { barsHeld?: number; grossPnlUnrealized?: number }
  ): void {
    const sets: string[] = ["updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"];
    const params: Record<string, unknown> = { tradeId };
    if (patch.barsHeld !== undefined) {
      sets.push("bars_held = @barsHeld");
      params["barsHeld"] = patch.barsHeld;
    }
    if (sets.length === 1) return; // only updated_at, skip
    this.db
      .prepare(`UPDATE paper_trades SET ${sets.join(", ")} WHERE trade_id = @tradeId`)
      .run(params);
  }

  // ---------------------------------------------------------------------------
  // Bot state
  // ---------------------------------------------------------------------------

  getBotState(): {
    status: string;
    lastCandleAt: string | null;
    lastCandleSymbol: string | null;
    lastCandleInterval: string | null;
    openOrderId: string | null;
    openTradeId: string | null;
    killReason: string | null;
    configJson: string | null;
    startedAt: string | null;
  } {
    const row = this.db
      .prepare<
        [],
        {
          status: string;
          last_candle_at: string | null;
          last_candle_symbol: string | null;
          last_candle_interval: string | null;
          open_order_id: string | null;
          open_trade_id: string | null;
          kill_reason: string | null;
          config_json: string | null;
          started_at: string | null;
        }
      >(
        `SELECT status, last_candle_at, last_candle_symbol, last_candle_interval,
                open_order_id, open_trade_id, kill_reason, config_json, started_at
         FROM bot_state WHERE id = 1`
      )
      .get();

    return {
      status: row?.status ?? "stopped",
      lastCandleAt: row?.last_candle_at ?? null,
      lastCandleSymbol: row?.last_candle_symbol ?? null,
      lastCandleInterval: row?.last_candle_interval ?? null,
      openOrderId: row?.open_order_id ?? null,
      openTradeId: row?.open_trade_id ?? null,
      killReason: row?.kill_reason ?? null,
      configJson: row?.config_json ?? null,
      startedAt: row?.started_at ?? null,
    };
  }

  updateBotState(patch: {
    status?: string;
    lastCandleAt?: string | null;
    lastCandleSymbol?: string | null;
    lastCandleInterval?: string | null;
    openOrderId?: string | null;
    openTradeId?: string | null;
    killReason?: string | null;
    configJson?: string | null;
    startedAt?: string | null;
  }): void {
    const sets: string[] = ["updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"];
    const params: Record<string, unknown> = {};

    const mapping: Record<string, string> = {
      status: "status",
      lastCandleAt: "last_candle_at",
      lastCandleSymbol: "last_candle_symbol",
      lastCandleInterval: "last_candle_interval",
      openOrderId: "open_order_id",
      openTradeId: "open_trade_id",
      killReason: "kill_reason",
      configJson: "config_json",
      startedAt: "started_at",
    };

    for (const [key, col] of Object.entries(mapping)) {
      if (key in patch) {
        sets.push(`${col} = @${key}`);
        params[key] = patch[key as keyof typeof patch] ?? null;
      }
    }

    this.db
      .prepare(`UPDATE bot_state SET ${sets.join(", ")} WHERE id = 1`)
      .run(params);
  }

  // ---------------------------------------------------------------------------
  // Bot events
  // ---------------------------------------------------------------------------

  logEvent(row: {
    eventType: string;
    severity?: "debug" | "info" | "warn" | "error" | "critical";
    message: string;
    metaJson?: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO bot_events (event_type, severity, message, meta_json)
         VALUES (@eventType, @severity, @message, @metaJson)`
      )
      .run({
        eventType: row.eventType,
        severity: row.severity ?? "info",
        message: row.message,
        metaJson: row.metaJson ?? null,
      });
  }

  // ---------------------------------------------------------------------------
  // Health checks
  // ---------------------------------------------------------------------------

  insertHealthCheck(row: {
    status: "healthy" | "degraded" | "critical";
    wsConnected: boolean;
    dbResponsive: boolean;
    lastCandleAgeS?: number | null;
    pendingOrdersCount: number;
    cpuPct?: number | null;
    memMb?: number | null;
    diskFreeMb?: number | null;
    notes?: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO health_checks
         (status, ws_connected, db_responsive, last_candle_age_s,
          pending_orders_count, cpu_pct, mem_mb, disk_free_mb, notes)
         VALUES
         (@status, @wsConnected, @dbResponsive, @lastCandleAgeS,
          @pendingOrdersCount, @cpuPct, @memMb, @diskFreeMb, @notes)`
      )
      .run({
        status: row.status,
        wsConnected: row.wsConnected ? 1 : 0,
        dbResponsive: row.dbResponsive ? 1 : 0,
        lastCandleAgeS: row.lastCandleAgeS ?? null,
        pendingOrdersCount: row.pendingOrdersCount,
        cpuPct: row.cpuPct ?? null,
        memMb: row.memMb ?? null,
        diskFreeMb: row.diskFreeMb ?? null,
        notes: row.notes ?? null,
      });

    // Prune rows older than 7 days to keep table bounded
    this.db
      .prepare(
        `DELETE FROM health_checks
         WHERE checked_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')`
      )
      .run();
  }

  // ---------------------------------------------------------------------------
  // Data gaps
  // ---------------------------------------------------------------------------

  insertDataGap(row: {
    symbol: string;
    interval: string;
    gapStart: string;
    gapEnd: string;
    missingBars: number;
    gapType: string;
    affectedOrdersJson?: string | null;
    affectedTradesJson?: string | null;
    notes?: string | null;
  }): number {
    const result = this.db
      .prepare(
        `INSERT INTO data_gaps
         (symbol, interval, gap_start, gap_end, missing_bars, gap_type,
          affected_orders_json, affected_trades_json, notes)
         VALUES
         (@symbol, @interval, @gapStart, @gapEnd, @missingBars, @gapType,
          @affectedOrdersJson, @affectedTradesJson, @notes)`
      )
      .run({
        symbol: row.symbol,
        interval: row.interval,
        gapStart: row.gapStart,
        gapEnd: row.gapEnd,
        missingBars: row.missingBars,
        gapType: row.gapType,
        affectedOrdersJson: row.affectedOrdersJson ?? null,
        affectedTradesJson: row.affectedTradesJson ?? null,
        notes: row.notes ?? null,
      });
    return result.lastInsertRowid as number;
  }

  resolveDataGap(
    gapId: number,
    patch: {
      recovered: boolean;
      recoverySource?: string | null;
      recoveredBars?: number;
      gapType?: string;
    }
  ): void {
    this.db
      .prepare(
        `UPDATE data_gaps SET
           recovered        = @recovered,
           recovery_source  = COALESCE(@recoverySource, recovery_source),
           recovered_bars   = COALESCE(@recoveredBars, recovered_bars),
           gap_type         = COALESCE(@gapType, gap_type),
           resolved_at      = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = @gapId`
      )
      .run({
        gapId,
        recovered: patch.recovered ? 1 : 0,
        recoverySource: patch.recoverySource ?? null,
        recoveredBars: patch.recoveredBars ?? null,
        gapType: patch.gapType ?? null,
      });
  }

  hasUnresolvedCriticalGap(symbol: string): boolean {
    const row = this.db
      .prepare<
        [string, string],
        { cnt: number }
      >(
        `SELECT COUNT(*) AS cnt FROM data_gaps
         WHERE symbol = ? AND gap_type = ? AND resolved_at IS NULL`
      )
      .get(symbol, "critical_gap");
    return (row?.cnt ?? 0) > 0;
  }

  // ---------------------------------------------------------------------------
  // Daily reports
  // ---------------------------------------------------------------------------

  upsertDailyReport(
    reportDate: string,
    fields: Record<string, unknown>
  ): void {
    const cols = ["report_date", ...Object.keys(fields)];
    const vals = cols.map((c) => `@${c}`).join(", ");
    const updates = Object.keys(fields)
      .map((c) => `${c} = excluded.${c}`)
      .join(", ");

    this.db
      .prepare(
        `INSERT INTO daily_reports (${cols.join(", ")}) VALUES (${vals})
         ON CONFLICT (report_date) DO UPDATE SET ${updates},
           generated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      )
      .run({ report_date: reportDate, ...fields });
  }

  // ---------------------------------------------------------------------------
  // Raw access for use-cases that need custom queries
  // ---------------------------------------------------------------------------

  /**
   * Returns all closed trades for a symbol, oldest first.
   * Used by RollingMetricsCalculator to restore in-memory state on restart.
   */
  getClosedTrades(symbol: string): Array<{
    trade_id: string;
    net_pnl: number | null;
    gross_pnl: number | null;
    fees: number | null;
    exit_reason: string | null;
    entry_time: string;
    exit_time: string | null;
    bars_held: number | null;
    quantity: number;
    entry_price: number;
  }> {
    return this.db
      .prepare<[string, string]>(
        `SELECT trade_id, net_pnl, gross_pnl, fees, exit_reason,
                entry_time, exit_time, bars_held, quantity, entry_price
         FROM paper_trades
         WHERE symbol = ? AND status = ?
         ORDER BY entry_time ASC`
      )
      .all(symbol, "closed") as Array<{
        trade_id: string;
        net_pnl: number | null;
        gross_pnl: number | null;
        fees: number | null;
        exit_reason: string | null;
        entry_time: string;
        exit_time: string | null;
        bars_held: number | null;
        quantity: number;
        entry_price: number;
      }>;
  }

  prepare<T extends object>(sql: string): BetterSqlite3.Statement<unknown[], T> {
    return this.db.prepare<unknown[], T>(sql);
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  close(): void {
    this.db.close();
    logger.info("Database connection closed");
  }

  // Synchronous ping — used by healthcheck
  ping(): boolean {
    try {
      this.db.prepare("SELECT 1").get();
      return true;
    } catch {
      return false;
    }
  }
}
