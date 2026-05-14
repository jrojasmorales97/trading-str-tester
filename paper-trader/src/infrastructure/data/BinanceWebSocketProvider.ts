import { WebSocket } from "ws";
import { logger } from "../../shared/logger.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LiveCandle {
  symbol: string;
  interval: string;
  /** Open time as ISO-8601 UTC string */
  candleTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** True when this is the final (closed) candle for the interval */
  isClosed: boolean;
}

export interface BinanceKlineRaw {
  symbol: string;
  interval: string;
  candleTime: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BinanceWsProviderOptions {
  wsBaseUrl?: string;
  apiBaseUrl?: string;
  /** Called for every closed candle on the subscribed streams */
  onCandle: (candle: LiveCandle) => void;
  /** Called on every WebSocket error (after exhausting reconnect budget) */
  onError?: (err: Error) => void;
  /** Maximum reconnect delay in ms (default 60_000) */
  maxReconnectDelayMs?: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_WS_URL = "wss://stream.binance.com:9443";
const DEFAULT_API_URL = "https://api.binance.com";
/** Binance force-closes WS connections after 24 h; reconnect proactively */
const PROACTIVE_RECONNECT_MS = 23 * 60 * 60 * 1000; // 23 h

// ---------------------------------------------------------------------------
// BinanceWebSocketProvider
// ---------------------------------------------------------------------------

export class BinanceWebSocketProvider {
  private readonly wsBaseUrl: string;
  private readonly apiBaseUrl: string;
  private readonly onCandle: (candle: LiveCandle) => void;
  private readonly onError: (err: Error) => void;
  private readonly maxReconnectDelayMs: number;

  private ws: WebSocket | null = null;
  private streams: string[] = [];
  private reconnectDelay = 1_000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private proactiveTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private connected = false;

  constructor(opts: BinanceWsProviderOptions) {
    this.wsBaseUrl = opts.wsBaseUrl ?? process.env["BINANCE_WS_URL"] ?? DEFAULT_WS_URL;
    this.apiBaseUrl = opts.apiBaseUrl ?? process.env["BINANCE_API_BASE_URL"] ?? DEFAULT_API_URL;
    this.onCandle = opts.onCandle;
    this.onError = opts.onError ?? ((err) => logger.error("WS unhandled error", { err: err.message }));
    this.maxReconnectDelayMs = opts.maxReconnectDelayMs ?? 60_000;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** Subscribe to one or more kline streams, e.g. [["PEPEUSDT","1m"],["PEPEUSDT","5m"]] */
  connect(streams: Array<[symbol: string, interval: string]>): void {
    this.streams = streams.map(([s, i]) => `${s.toLowerCase()}@kline_${i}`);
    this.stopped = false;
    this.openSocket();
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** Graceful shutdown — no reconnect after this */
  disconnect(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.ws) {
      this.ws.terminate();
      this.ws = null;
    }
    this.connected = false;
    logger.info("BinanceWebSocketProvider disconnected");
  }

  // ---------------------------------------------------------------------------
  // REST: fetch historical candles for recovery
  // ---------------------------------------------------------------------------

  /** Fetch up to `limit` (max 1000) closed candles from REST.
   *  Returns candles sorted oldest→newest. */
  async fetchCandles(
    symbol: string,
    interval: string,
    opts: { limit?: number; startTime?: number; endTime?: number } = {}
  ): Promise<BinanceKlineRaw[]> {
    const params = new URLSearchParams({
      symbol: symbol.toUpperCase(),
      interval,
      limit: String(Math.min(opts.limit ?? 500, 1000)),
    });
    if (opts.startTime != null) params.set("startTime", String(opts.startTime));
    if (opts.endTime != null) params.set("endTime", String(opts.endTime));

    const url = `${this.apiBaseUrl}/api/v3/klines?${params.toString()}`;

    logger.debug("REST klines fetch", { url });

    const response = await fetch(url, {
      headers: process.env["BINANCE_API_KEY"]
        ? { "X-MBX-APIKEY": process.env["BINANCE_API_KEY"] }
        : {},
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Binance REST error ${response.status}: ${body.slice(0, 200)}`
      );
    }

    // Each element: [openTime, open, high, low, close, volume, closeTime, ...]
    const raw = (await response.json()) as Array<[
      number, string, string, string, string, string, ...unknown[]
    ]>;

    return raw.map((k) => ({
      symbol,
      interval,
      candleTime: new Date(k[0]).toISOString(),
      open: parseFloat(k[1]),
      high: parseFloat(k[2]),
      low: parseFloat(k[3]),
      close: parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }));
  }

  // ---------------------------------------------------------------------------
  // Internal: WebSocket lifecycle
  // ---------------------------------------------------------------------------

  private openSocket(): void {
    if (this.streams.length === 0) return;

    const url =
      this.streams.length === 1
        ? `${this.wsBaseUrl}/ws/${this.streams[0]}`
        : `${this.wsBaseUrl}/stream?streams=${this.streams.join("/")}`;

    logger.info("WS connecting", { url });

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on("open", () => {
      this.connected = true;
      this.reconnectDelay = 1_000;
      logger.info("WS connected", { streams: this.streams });
      this.scheduleProactiveReconnect();
    });

    ws.on("message", (data: Buffer) => {
      this.handleMessage(data);
    });

    ws.on("ping", (data: Buffer) => {
      ws.pong(data);
    });

    ws.on("close", (code, reason) => {
      this.connected = false;
      logger.warn("WS closed", {
        code,
        reason: reason.toString(),
        stopped: this.stopped,
      });
      if (!this.stopped) {
        this.scheduleReconnect();
      }
    });

    ws.on("error", (err: Error) => {
      logger.error("WS error", { err: err.message });
      // 'close' will fire next; reconnect handled there
    });
  }

  private handleMessage(data: Buffer): void {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(data.toString()) as Record<string, unknown>;
    } catch {
      logger.warn("WS non-JSON message", { data: data.toString().slice(0, 100) });
      return;
    }

    // Combined stream wraps events in { stream, data }
    const event =
      typeof payload["data"] === "object" && payload["data"] !== null
        ? (payload["data"] as Record<string, unknown>)
        : payload;

    if (event["e"] !== "kline") return;

    const k = event["k"] as Record<string, unknown>;
    const isClosed = k["x"] === true;

    const candle: LiveCandle = {
      symbol: String(k["s"]),
      interval: String(k["i"]),
      candleTime: new Date(Number(k["t"])).toISOString(),
      open: parseFloat(String(k["o"])),
      high: parseFloat(String(k["h"])),
      low: parseFloat(String(k["l"])),
      close: parseFloat(String(k["c"])),
      volume: parseFloat(String(k["v"])),
      isClosed,
    };

    this.onCandle(candle);
  }

  private scheduleReconnect(): void {
    this.clearProactiveTimer();
    if (this.stopped) return;

    const delay = this.reconnectDelay;
    logger.info("WS scheduling reconnect", { delayMs: delay });

    this.reconnectTimer = setTimeout(() => {
      if (this.stopped) return;
      this.reconnectDelay = Math.min(
        this.reconnectDelay * 2,
        this.maxReconnectDelayMs
      );
      this.openSocket();
    }, delay);
  }

  private scheduleProactiveReconnect(): void {
    this.clearProactiveTimer();
    this.proactiveTimer = setTimeout(() => {
      if (this.stopped) return;
      logger.info("WS proactive reconnect (23 h limit)");
      this.ws?.terminate();
      // 'close' event will fire and trigger normal reconnect flow
    }, PROACTIVE_RECONNECT_MS);
  }

  private clearTimers(): void {
    this.clearReconnectTimer();
    this.clearProactiveTimer();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearProactiveTimer(): void {
    if (this.proactiveTimer) {
      clearTimeout(this.proactiveTimer);
      this.proactiveTimer = null;
    }
  }
}
