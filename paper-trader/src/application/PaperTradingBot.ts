import type { Database } from "../infrastructure/db/Database.js";
import { BinanceWebSocketProvider } from "../infrastructure/data/BinanceWebSocketProvider.js";
import type { LiveCandle } from "../infrastructure/data/BinanceWebSocketProvider.js";
import { CandleProcessor } from "./CandleProcessor.js";
import { SignalProcessor } from "./SignalProcessor.js";
import { OrderLifecycleService } from "./OrderLifecycleService.js";
import {
  TradeLifecycleManager,
  type TradeConfig,
} from "../domain/services/TradeLifecycleManager.js";
import type { BotConfig } from "../shared/config.js";
import { logger } from "../shared/logger.js";
import type { IStrategy } from "../../../src/domain/strategies/IStrategy.js";
// Phase 3 services (all optional — bot works without them)
import type { TelegramAlertService } from "../infrastructure/alerts/TelegramAlertService.js";
import type {
  RollingMetricsCalculator,
  TradeOutcome,
} from "../domain/services/RollingMetricsCalculator.js";
import type { KillSwitchService } from "../domain/services/KillSwitchService.js";
import type { HealthCheckService } from "./HealthCheckService.js";
import type { RecoveryService } from "./RecoveryService.js";

// Optional Phase 3 services bag
interface Phase3Services {
  telegram?: TelegramAlertService;
  metrics?: RollingMetricsCalculator;
  killSwitch?: KillSwitchService;
  healthCheck?: HealthCheckService;
  recovery?: RecoveryService;
}

/**
 * PaperTradingBot — main orchestrator.
 *
 * Lifecycle:
 * 1. initialize() → warmup REST candles → seed buffer from DB → reload state
 * 2. start() → open WebSocket → route candles through pipeline
 * 3. Each closed candle:
 *    a. TradeLifecycleManager.tick → check SL/TP/maxHold/noFT for open trade
 *    b. If trade closed: OrderLifecycleService.settleOrder
 *    c. If no open trade: SignalProcessor.evaluate → detect new signals
 *    d. For each new signal: OrderLifecycleService.onNewSignal + open trade
 *    e. OrderLifecycleService.tick → update fill model results for open orders
 *    f. Update bot_state in DB
 * 4. stop() → graceful WS disconnect + persist final state
 */
export class PaperTradingBot {
  private wsProvider: BinanceWebSocketProvider | null = null;
  private readonly candleProcessor: CandleProcessor;
  private readonly signalProcessor: SignalProcessor;
  private readonly orderService: OrderLifecycleService;
  private readonly tradeManager: TradeLifecycleManager;
  private running = false;
  private stopped = false;
  private paused = false;
  private lastCandleTime: string | null = null;
  private candleCount = 0;
  // Phase 3
  private readonly p3: Phase3Services;

  constructor(
    private readonly db: Database,
    private readonly strategy: IStrategy,
    private readonly config: BotConfig,
    phase3: Phase3Services = {}
  ) {
    this.p3 = phase3;
    this.candleProcessor = new CandleProcessor(db, config.warmupCandles);

    this.signalProcessor = new SignalProcessor(
      db,
      strategy,
      config.symbol,
      config.strategy,
      config.interval,
      config.fillModelBuffers
    );

    this.orderService = new OrderLifecycleService(db, config.fillModelBuffers);
    this.tradeManager = new TradeLifecycleManager(db);
  }

  // ---------------------------------------------------------------------------
  // Initialization (call before start)
  // ---------------------------------------------------------------------------

  async initialize(): Promise<void> {
    logger.info("PaperTradingBot: initializing", {
      symbol: this.config.symbol,
      interval: this.config.interval,
      strategy: this.config.strategy,
      warmupCandles: this.config.warmupCandles,
    });

    this.db.updateBotState({
      status: "recovering",
      configJson: JSON.stringify({
        symbol: this.config.symbol,
        interval: this.config.interval,
        strategy: this.config.strategy,
        fillModelBuffers: this.config.fillModelBuffers,
      }),
    });

    // Step 1: Fetch warmup candles from REST
    await this.fetchWarmupCandles();

    // Step 2: Seed in-memory buffer from DB
    this.candleProcessor.seedFromDb(this.config.symbol, this.config.interval);
    this.lastCandleTime = this.candleProcessor.getLastCandleTime();

    // Step 3: Reload open trade and open orders from DB
    this.tradeManager.reloadFromDb(this.config.symbol);
    this.orderService.reloadFromDb(this.config.symbol, this.candleProcessor.getBufferSize());

    // Step 4: Sync signal processor
    this.signalProcessor.syncFromDb();

    // Step 5: Warm-run strategy to re-sync lastKnownSignalCount (discarded; UNIQUE constraint prevents duplicates)
    const buffer = this.candleProcessor.getBuffer();
    if (buffer.length >= 10) {
      this.signalProcessor.evaluate(buffer);
    }

    // Step 6: Phase 3 — restore metrics and seed recovery service
    this.p3.metrics?.reloadFromDb(this.config.symbol);
    this.p3.recovery?.seedLastKnownTime(this.lastCandleTime);

    logger.info("PaperTradingBot: initialization complete", {
      bufferSize: buffer.length,
      hasActiveTrade: this.tradeManager.hasActiveTrade(),
      lastCandleTime: this.lastCandleTime,
    });
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------

  start(): void {
    if (this.running) return;
    this.running = true;

    this.db.updateBotState({ status: "running", startedAt: new Date().toISOString() });
    this.db.logEvent({
      eventType: "bot_started",
      severity: "info",
      message: `Bot started for ${this.config.symbol} ${this.config.interval}`,
    });

    // Phase 3 — Telegram start notification (fire-and-forget)
    this.p3.telegram
      ?.botStarted({
        symbol: this.config.symbol,
        interval: this.config.interval,
        strategy: this.config.strategy,
        initialCapital: this.config.initialCapital,
      })
      .catch((err: unknown) =>
        logger.warn("Telegram botStarted alert failed", {
          err: err instanceof Error ? err.message : String(err),
        })
      );

    // Callbacks are readonly private in BinanceWebSocketProvider — must be in constructor
    this.wsProvider = new BinanceWebSocketProvider({
      wsBaseUrl: this.config.binanceWsUrl,
      apiBaseUrl: this.config.binanceApiBaseUrl,
      onCandle: (liveCandle: LiveCandle) => {
        if (!this.running) return;
        this.handleCandle(liveCandle);
      },
      onError: (err: Error) => {
        logger.error("PaperTradingBot: WebSocket error", { err: err.message });
        this.db.logEvent({
          eventType: "ws_error",
          severity: "error",
          message: err.message,
        });
      },
    });

    // connect is synchronous — opens WS in the background
    this.wsProvider.connect([[this.config.symbol, this.config.interval]]);

    // Phase 3 — start health check
    this.p3.healthCheck?.start(
      this.wsProvider,
      () => this.orderService.getOpenOrderCount()
    );

    logger.info("PaperTradingBot: WebSocket connected and listening");
  }

  // ---------------------------------------------------------------------------
  // Stop
  // ---------------------------------------------------------------------------

  stop(reason = "user_request"): void {
    if (this.stopped) return;
    this.stopped = true;
    this.running = false;

    logger.info("PaperTradingBot: stopping", { reason });

    // Phase 3 — stop health check
    this.p3.healthCheck?.stop();

    if (this.wsProvider) {
      this.wsProvider.disconnect();
    }

    const activeTrade = this.tradeManager.getActiveTrade();
    if (activeTrade) {
      this.db.closeTrade(activeTrade.tradeId, {
        exitTime: new Date().toISOString(),
        exitPrice: 0,
        grossPnl: 0,
        netPnl: 0,
        fees: 0,
        slippage: 0,
        exitReason: "interrupted",
        barsHeld: activeTrade.barsHeld,
        maePct: 0,
        mfePct: 0,
        status: "interrupted",
      });
    }

    this.db.updateBotState({ status: "stopped" });
    this.db.logEvent({
      eventType: "bot_stopped",
      severity: "info",
      message: `Bot stopped: ${reason}`,
    });

    // Phase 3 — Telegram stop notification (fire-and-forget)
    this.p3.telegram
      ?.botStopped(reason)
      .catch((err: unknown) =>
        logger.warn("Telegram botStopped alert failed", {
          err: err instanceof Error ? err.message : String(err),
        })
      );

    logger.info("PaperTradingBot: stopped");
  }

  // ---------------------------------------------------------------------------
  // Pause / Resume
  // ---------------------------------------------------------------------------

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.db.updateBotState({ status: "paused" });
    logger.info("PaperTradingBot: paused (new signals suspended)");
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.db.updateBotState({ status: "running" });
    logger.info("PaperTradingBot: resumed");
  }

  isPaused(): boolean {
    return this.paused;
  }

  // ---------------------------------------------------------------------------
  // Main pipeline — one closed candle at a time
  // ---------------------------------------------------------------------------

  private handleCandle(liveCandle: LiveCandle): void {
    const wasAdded = this.candleProcessor.onLiveCandle(liveCandle);
    if (!wasAdded) return;

    const buffer = this.candleProcessor.getBuffer();
    const candleTime = liveCandle.candleTime;
    const now = new Date(candleTime);

    this.candleCount++;
    this.lastCandleTime = candleTime;

    // Phase 3 — notify health check and recovery
    this.p3.healthCheck?.notifyCandleReceived();
    this.p3.recovery?.onCandleReceived(candleTime).catch((err: unknown) =>
      logger.warn("RecoveryService.onCandleReceived error", {
        err: err instanceof Error ? err.message : String(err),
      })
    );

    if (this.candleCount % 5 === 0) {
      this.db.updateBotState({
        lastCandleAt: candleTime,
        lastCandleSymbol: this.config.symbol,
        lastCandleInterval: this.config.interval,
      });
    }

    // --- Step A: Check exits for open trade ---
    const tradeBeforeClose = this.tradeManager.getActiveTrade();
    const closeResult = this.tradeManager.tick({
      timestamp: now,
      open: liveCandle.open,
      high: liveCandle.high,
      low: liveCandle.low,
      close: liveCandle.close,
      volume: liveCandle.volume,
    });

    if (closeResult) {
      this.orderService.settleOrder(closeResult.orderId, {
        exitPrice: closeResult.exitPrice,
        exitTime: closeResult.exitTime,
        exitReason: closeResult.reason,
        grossPnlPerUnit: closeResult.grossPnl,
        netPnlPerUnit: closeResult.netPnl,
        feesPerUnit: closeResult.fees,
        maePct: closeResult.maePct,
        mfePct: closeResult.mfePct,
      });

      this.db.updateBotState({ openTradeId: null, openOrderId: null });

      logger.info("PaperTradingBot: trade closed", {
        reason: closeResult.reason,
        netPnl: closeResult.netPnl.toFixed(4),
        returnPct: closeResult.returnPct.toFixed(3),
        barsHeld: closeResult.barsHeld,
      });

      // Phase 3 — metrics + kill switch + telegram
      if (this.p3.metrics || this.p3.killSwitch || this.p3.telegram) {
        const outcome: TradeOutcome = {
          tradeId: closeResult.tradeId,
          netPnl: closeResult.netPnl,
          grossPnl: closeResult.grossPnl,
          fees: closeResult.fees,
          returnPct: closeResult.returnPct,
          exitReason: closeResult.reason,
          entryTime: tradeBeforeClose?.entryTime ?? closeResult.exitTime,
          exitTime: closeResult.exitTime,
          barsHeld: closeResult.barsHeld,
        };

        this.p3.metrics?.onTradeClosed(outcome);

        const snap = this.p3.metrics?.getSnapshot();
        if (snap && this.p3.killSwitch?.evaluate()) {
          this.stop("kill_switch");
          return;
        }

        this.p3.telegram
          ?.tradeClosed({
            tradeId: closeResult.tradeId,
            symbol: this.config.symbol,
            side: "BUY", // strategy is long-only for now
            exitReason: closeResult.reason,
            netPnl: closeResult.netPnl,
            returnPct: closeResult.returnPct,
            barsHeld: closeResult.barsHeld,
          })
          .catch((err: unknown) =>
            logger.warn("Telegram tradeClosed alert failed", {
              err: err instanceof Error ? err.message : String(err),
            })
          );
      }
    }

    // --- Step B: Detect new signals (only if no active trade and not paused) ---
    if (!this.paused && !this.tradeManager.hasActiveTrade() && buffer.length >= 50) {
      const newSignals = this.signalProcessor.evaluate(buffer);

      for (const sig of newSignals) {
        // Phase 3 — count signal for fill rate tracking
        this.p3.metrics?.onSignalGenerated();

        if (this.tradeManager.hasActiveTrade()) {
          logger.warn("PaperTradingBot: multiple signals in same candle, skipping", {
            skippedSignalId: sig.signalId,
          });
          continue;
        }

        this.orderService.onNewSignal(sig, buffer.length - 1);

        const tradeConfig = extractTradeConfig(sig);
        const activeTrade = this.tradeManager.openNewTrade({
          orderId: sig.orderId,
          signalId: sig.signalId,
          symbol: sig.symbol,
          entryPrice: sig.limitPrice,
          quantity: positionQuantity(sig.limitPrice, this.config.positionSizeUsdt),
          tpPrice: sig.tpPrice,
          slPrice: sig.slPrice,
          entryTime: sig.fillCandleTime,
          config: tradeConfig,
        });

        this.db.updateBotState({
          openTradeId: activeTrade.tradeId,
          openOrderId: sig.orderId,
        });

        logger.info("PaperTradingBot: new trade opened", {
          tradeId: activeTrade.tradeId,
          signalId: sig.signalId,
          entryPrice: sig.limitPrice,
        });

        // Phase 3 — Telegram trade opened alert
        this.p3.telegram
          ?.tradeOpened({
            tradeId: activeTrade.tradeId,
            symbol: this.config.symbol,
            side: "BUY",
            entryPrice: sig.limitPrice,
            tpPrice: sig.tpPrice ?? null,
            slPrice: sig.slPrice ?? null,
          })
          .catch((err: unknown) =>
            logger.warn("Telegram tradeOpened alert failed", {
              err: err instanceof Error ? err.message : String(err),
            })
          );
      }
    }

    // --- Step C: Update fill model results for open orders ---
    this.orderService.tick({
      timestamp: now,
      open: liveCandle.open,
      high: liveCandle.high,
      low: liveCandle.low,
      close: liveCandle.close,
      volume: liveCandle.volume,
    });
  }

  // ---------------------------------------------------------------------------
  // Warmup REST fetch
  // ---------------------------------------------------------------------------

  private async fetchWarmupCandles(): Promise<void> {
    logger.info("PaperTradingBot: fetching warmup candles", {
      limit: this.config.warmupCandles,
    });

    // Temporary provider for REST-only calls
    const restProvider = new BinanceWebSocketProvider({
      wsBaseUrl: this.config.binanceWsUrl,
      apiBaseUrl: this.config.binanceApiBaseUrl,
      onCandle: () => {
        // no-op: not connecting WS
      },
    });

    const limit = Math.min(this.config.warmupCandles, 1000);

    try {
      const raw = await restProvider.fetchCandles(this.config.symbol, this.config.interval, {
        limit,
      });

      const candles = raw.map((r) => ({
        symbol: this.config.symbol,
        interval: this.config.interval,
        candleTime: r.candleTime,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: r.volume,
      }));

      this.candleProcessor.ingestRecovered(candles);

      logger.info("PaperTradingBot: warmup candles ingested", { count: candles.length });
    } catch (err) {
      logger.error("PaperTradingBot: warmup fetch failed", {
        err: err instanceof Error ? err.message : String(err),
      });
      this.db.logEvent({
        eventType: "warmup_failed",
        severity: "warn",
        message: "Warmup REST fetch failed; continuing with DB-cached candles",
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Accessors
  // ---------------------------------------------------------------------------

  isRunning(): boolean {
    return this.running;
  }

  getLastCandleTime(): string | null {
    return this.lastCandleTime;
  }

  getCandleCount(): number {
    return this.candleCount;
  }

  getActiveTrade() {
    return this.tradeManager.getActiveTrade();
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function extractTradeConfig(sig: { meta: Record<string, unknown> }): TradeConfig {
  const m = sig.meta;
  const num = (k: string, def: number) => {
    const v = m[k];
    return typeof v === "number" ? v : def;
  };
  const str = (k: string, def: string) => {
    const v = m[k];
    return typeof v === "string" ? v : def;
  };
  return {
    makerFeeRate: num("makerFeeRate", 0.0002),
    takerFeeRate: num("takerFeeRate", 0.0005),
    entryFeeMode: str("entryFeeMode", "maker") as "maker" | "taker",
    exitFeeMode: str("exitFeeMode", "taker") as "maker" | "taker",
    slippagePct: num("slippagePct", 0.01),
    maxHoldBars: num("maxHoldBars", 5),
    noFtBars: num("noFtBars", 3),
    minMoveInFavorPct: num("minMoveInFavorPct", 0.05),
  };
}

function positionQuantity(limitPrice: number, positionSizeUsdt: number): number {
  if (limitPrice <= 0) return 1;
  return positionSizeUsdt / limitPrice;
}
