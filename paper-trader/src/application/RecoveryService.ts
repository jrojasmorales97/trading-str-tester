import { logger } from "../shared/logger.js";
import type { Database } from "../infrastructure/db/Database.js";
import {
  type BinanceWebSocketProvider,
  type BinanceKlineRaw,
} from "../infrastructure/data/BinanceWebSocketProvider.js";
import type { CandleProcessor } from "./CandleProcessor.js";
import type { TelegramAlertService } from "../infrastructure/alerts/TelegramAlertService.js";

// ---------------------------------------------------------------------------
// RecoveryService
//
// Responsible for detecting and filling gaps in the candle stream.
//
// Gap detection: called by PaperTradingBot each time a new closed candle
// arrives. It compares the new candle's timestamp to the expected next
// candle timestamp. If there is a gap it:
//   1. Logs the gap to `data_gaps` table.
//   2. Fetches missing candles via REST (BinanceWebSocketProvider.fetchCandles).
//   3. Injects them into CandleProcessor (ingestRecovered).
//   4. Marks the gap as resolved in DB.
//   5. Sends a Telegram alert.
//
// A gap > MAX_RECOVERABLE_BARS (configurable, default 500) is classified as
// "critical_gap" and the bot is expected to stop or at least invalidate open
// orders.
// ---------------------------------------------------------------------------

/** Number of bars above which a gap is considered unrecoverable via REST */
const MAX_RECOVERABLE_BARS = 500;

/** Map of interval string → duration in milliseconds */
const INTERVAL_MS: Record<string, number> = {
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "2h": 7_200_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

export class RecoveryService {
  private expectedNextCandleTime: number | null = null;
  private readonly intervalMs: number;

  constructor(
    private readonly db: Database,
    private readonly wsProvider: BinanceWebSocketProvider,
    private readonly candleProcessor: CandleProcessor,
    private readonly alerts: TelegramAlertService,
    private readonly opts: {
      symbol: string;
      interval: string;
    }
  ) {
    this.intervalMs = INTERVAL_MS[opts.interval] ?? 60_000;
  }

  // ---------------------------------------------------------------------------
  // Main entry point — called per closed candle
  // ---------------------------------------------------------------------------

  async onCandleReceived(candleTime: string): Promise<void> {
    const ts = new Date(candleTime).getTime();

    if (this.expectedNextCandleTime === null) {
      // First candle: just record the expected next
      this.expectedNextCandleTime = ts + this.intervalMs;
      return;
    }

    const gapMs = ts - this.expectedNextCandleTime;

    if (gapMs <= 0) {
      // On time or late-open duplicate; update expected
      this.expectedNextCandleTime = ts + this.intervalMs;
      return;
    }

    // A gap was detected
    const missingBars = Math.round(gapMs / this.intervalMs);
    const gapStart = new Date(this.expectedNextCandleTime).toISOString();
    const gapEnd = new Date(ts - this.intervalMs).toISOString();

    const gapType =
      missingBars > MAX_RECOVERABLE_BARS
        ? "critical_gap"
        : missingBars > 10
        ? "recoverable_gap"
        : "minor_gap";

    logger.warn("RecoveryService: data gap detected", {
      symbol: this.opts.symbol,
      gapStart,
      gapEnd,
      missingBars,
      gapType,
    });

    const gapId = this.db.insertDataGap({
      symbol: this.opts.symbol,
      interval: this.opts.interval,
      gapStart,
      gapEnd,
      missingBars,
      gapType,
    });

    await this.alerts.dataGapDetected({
      symbol: this.opts.symbol,
      gapStart,
      gapEnd,
      missingBars,
      gapType,
    });

    if (gapType === "critical_gap") {
      logger.error("RecoveryService: critical gap — too many bars to recover", {
        missingBars,
      });
      this.db.logEvent({
        eventType: "gap_unrecoverable",
        severity: "error",
        message: `Critical gap: ${missingBars} bars missing for ${this.opts.symbol}`,
        metaJson: JSON.stringify({ gapStart, gapEnd, missingBars }),
      });
      // Update expected so we don't re-fire on next candle
      this.expectedNextCandleTime = ts + this.intervalMs;
      return;
    }

    // Attempt REST recovery
    await this.recover(gapId, gapStart, ts, missingBars);

    this.expectedNextCandleTime = ts + this.intervalMs;
  }

  // ---------------------------------------------------------------------------
  // Seed expected time from the last known candle on startup
  // ---------------------------------------------------------------------------

  seedLastKnownTime(lastCandleTime: string | null): void {
    if (lastCandleTime) {
      this.expectedNextCandleTime =
        new Date(lastCandleTime).getTime() + this.intervalMs;
    }
  }

  // ---------------------------------------------------------------------------
  // Internal: fetch and inject missing candles
  // ---------------------------------------------------------------------------

  private async recover(
    gapId: number,
    gapStart: string,
    gapEndTs: number,
    missingBars: number
  ): Promise<void> {
    const startTime = new Date(gapStart).getTime();
    // Fetch up to missingBars candles; Binance max is 1000
    const limit = Math.min(missingBars + 2, 1000);

    try {
      const raw = await this.wsProvider.fetchCandles(
        this.opts.symbol,
        this.opts.interval,
        { startTime, endTime: gapEndTs, limit }
      );

      if (raw.length === 0) {
        logger.warn("RecoveryService: REST returned no candles for gap", {
          gapStart,
          limit,
        });
        this.db.resolveDataGap(gapId, {
          recovered: false,
          recoverySource: "rest_api",
          recoveredBars: 0,
          gapType: "unrecoverable_gap",
        });
        this.db.logEvent({
          eventType: "gap_unrecoverable",
          severity: "warn",
          message: `Recovery returned 0 candles for ${this.opts.symbol} gap ${gapStart}`,
        });
        return;
      }

      this.candleProcessor.ingestRecovered(
        raw.map((r: BinanceKlineRaw) => ({
          symbol: this.opts.symbol,
          interval: this.opts.interval,
          candleTime: r.candleTime,
          open: r.open,
          high: r.high,
          low: r.low,
          close: r.close,
          volume: r.volume,
        }))
      );

      this.db.resolveDataGap(gapId, {
        recovered: true,
        recoverySource: "rest_api",
        recoveredBars: raw.length,
      });

      this.db.logEvent({
        eventType: "gap_recovered",
        severity: "info",
        message: `Recovered ${raw.length} candles for ${this.opts.symbol} gap`,
        metaJson: JSON.stringify({ gapStart, recoveredBars: raw.length }),
      });

      await this.alerts.dataGapRecovered({
        symbol: this.opts.symbol,
        recoveredBars: raw.length,
        gapType: "recoverable_gap",
      });

      logger.info("RecoveryService: gap recovered", {
        symbol: this.opts.symbol,
        recoveredBars: raw.length,
      });
    } catch (err) {
      logger.error("RecoveryService: REST recovery failed", {
        err: err instanceof Error ? err.message : String(err),
      });
      this.db.resolveDataGap(gapId, {
        recovered: false,
        recoverySource: "rest_api",
        recoveredBars: 0,
        gapType: "unrecoverable_gap",
      });
      this.db.logEvent({
        eventType: "gap_unrecoverable",
        severity: "error",
        message: `REST recovery failed for ${this.opts.symbol}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
}
