import type { Candle } from "../../../src/domain/entities/Candle.js";
import type { Database } from "../infrastructure/db/Database.js";
import type { LiveCandle } from "../infrastructure/data/BinanceWebSocketProvider.js";
import { logger } from "../shared/logger.js";

/**
 * CandleProcessor maintains an in-memory rolling buffer of Candle objects
 * and persists every closed candle to the database idempotently.
 *
 * It is the single source of truth for the buffer that strategy and
 * downstream services consume.
 */
export class CandleProcessor {
  private buffer: Candle[] = [];
  private lastCandleTime: string | null = null;

  constructor(
    private readonly db: Database,
    private readonly maxBufferSize: number
  ) {}

  // ---------------------------------------------------------------------------
  // Seed buffer from DB on startup (warmup candles from REST + historical)
  // ---------------------------------------------------------------------------

  seedFromDb(symbol: string, interval: string): void {
    const rows = this.db.getRecentCandles(symbol, interval, this.maxBufferSize);
    this.buffer = rows.map(rowToCandle);
    this.lastCandleTime = rows.length > 0 ? (rows[rows.length - 1]?.candleTime ?? null) : null;
    logger.info("CandleProcessor seeded from DB", {
      symbol,
      interval,
      count: this.buffer.length,
      lastCandleTime: this.lastCandleTime,
    });
  }

  // ---------------------------------------------------------------------------
  // Process a single live candle event from WebSocket
  // ---------------------------------------------------------------------------

  /**
   * Called for EVERY kline event (including non-closed updates).
   * Returns true if this was a closed candle that was added to the buffer.
   */
  onLiveCandle(candle: LiveCandle): boolean {
    if (!candle.isClosed) return false;

    const row = {
      symbol: candle.symbol,
      interval: candle.interval,
      candleTime: candle.candleTime,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
      source: "live" as const,
    };

    this.db.upsertCandle(row);
    this.appendToBuffer(row);
    this.lastCandleTime = candle.candleTime;

    logger.debug("CandleProcessor: closed candle", {
      candleTime: candle.candleTime,
      close: candle.close,
      bufferSize: this.buffer.length,
    });

    return true;
  }

  // ---------------------------------------------------------------------------
  // Ingest a batch of recovered candles (from REST recovery)
  // ---------------------------------------------------------------------------

  ingestRecovered(candles: Array<{
    symbol: string;
    interval: string;
    candleTime: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>): void {
    for (const c of candles) {
      this.db.upsertCandle({ ...c, source: "recovered" });
    }
    logger.info("CandleProcessor: ingested recovered candles", { count: candles.length });
  }

  // ---------------------------------------------------------------------------
  // Public accessors
  // ---------------------------------------------------------------------------

  /** Returns a snapshot of the current rolling buffer (oldest → newest) */
  getBuffer(): Candle[] {
    return this.buffer;
  }

  getLastCandleTime(): string | null {
    return this.lastCandleTime;
  }

  getBufferSize(): number {
    return this.buffer.length;
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private appendToBuffer(row: {
    candleTime: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }): void {
    // Avoid duplicates if candle arrives twice (e.g., after WS reconnect)
    const last = this.buffer[this.buffer.length - 1];
    if (last && last.timestamp.toISOString() === new Date(row.candleTime).toISOString()) {
      // Update in place — same candle (possible if WS resends)
      last.open = row.open;
      last.high = row.high;
      last.low = row.low;
      last.close = row.close;
      last.volume = row.volume;
      return;
    }

    this.buffer.push(rowToCandle(row));

    // Keep buffer bounded
    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.splice(0, this.buffer.length - this.maxBufferSize);
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function rowToCandle(row: {
  candleTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}): Candle {
  return {
    timestamp: new Date(row.candleTime),
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: row.volume,
  };
}
