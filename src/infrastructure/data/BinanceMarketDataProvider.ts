import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  IMarketDataProvider,
  MarketDataQuery
} from "../../application/ports/IMarketDataProvider.js";
import type { Candle } from "../../domain/entities/Candle.js";

type SupportedInterval = "1d" | "4h" | "1h" | "30m" | "15m" | "5m" | "1m";
type ChunkDaysByInterval = Record<SupportedInterval, number>;

type BinanceKline = [
  number,
  string,
  string,
  string,
  string,
  string,
  number,
  string,
  number,
  string,
  string,
  string
];

interface ChunkRange {
  start: Date;
  end: Date;
  key: string;
}

interface CachedChunk {
  version: 1;
  symbol: string;
  interval: SupportedInterval;
  range: {
    fromMs: number;
    toMs: number;
  };
  candles: Array<{
    timestampMs: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
}

interface BinanceMarketDataProviderOptions {
  cacheDir?: string;
  now?: () => Date;
  chunkDaysByInterval?: Partial<ChunkDaysByInterval>;
  fetchImpl?: typeof fetch;
  apiBaseUrl?: string;
  apiKey?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_CHUNK_DAYS_BY_INTERVAL: ChunkDaysByInterval = {
  "1d": 31,
  "4h": 31,
  "1h": 31,
  "30m": 14,
  "15m": 7,
  "5m": 3,
  "1m": 1
};

const BINANCE_INTERVALS: readonly SupportedInterval[] = [
  "1d",
  "4h",
  "1h",
  "30m",
  "15m",
  "5m",
  "1m"
];

function parsePeriod(period: string): number {
  const match = period.match(/^(\d+)(d|mo|y)$/);
  if (!match) {
    throw new Error(`Periodo invalido: ${period}`);
  }

  const value = Number(match[1]);
  const unit = match[2];

  if (unit === "d") {
    return value * DAY_MS;
  }
  if (unit === "mo") {
    return value * 30 * DAY_MS;
  }

  return value * 365 * DAY_MS;
}

function parseDateInput(value: string, edge: "start" | "end"): Date {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Fecha invalida: ${value}. Usa formato YYYY-MM-DD.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date =
    edge === "start"
      ? new Date(Date.UTC(year, month, day, 0, 0, 0, 0))
      : new Date(Date.UTC(year, month, day, 23, 59, 59, 999));

  if (Number.isNaN(date.getTime())) {
    throw new Error(`Fecha invalida: ${value}. Usa formato YYYY-MM-DD.`);
  }

  return date;
}

function sanitizeSymbol(symbol: string): string {
  return symbol.toUpperCase().replace(/[^A-Z0-9-]/g, "_");
}

function isSupportedInterval(interval: string): interval is SupportedInterval {
  return BINANCE_INTERVALS.includes(interval as SupportedInterval);
}

function toBinanceSymbol(symbol: string): string {
  const upper = symbol.toUpperCase().trim();

  if (/^[A-Z0-9]{5,20}$/.test(upper) && !upper.includes("-")) {
    return upper;
  }

  const [baseRaw, quoteRaw] = upper.split("-");
  if (!baseRaw || !quoteRaw) {
    throw new Error(
      `Simbolo invalido para Binance: ${symbol}. Usa formato BASE-QUOTE, por ejemplo BTC-USD.`
    );
  }

  const quote = quoteRaw === "USD" ? "USDT" : quoteRaw;
  return `${baseRaw}${quote}`;
}

function parseKlineRows(rows: unknown): Candle[] {
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows
    .filter((row): row is BinanceKline => Array.isArray(row) && row.length >= 6)
    .map((row) => ({
      timestamp: new Date(Number(row[0])),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5])
    }))
    .filter(
      (candle) =>
        !Number.isNaN(candle.timestamp.getTime()) &&
        Number.isFinite(candle.open) &&
        Number.isFinite(candle.high) &&
        Number.isFinite(candle.low) &&
        Number.isFinite(candle.close) &&
        Number.isFinite(candle.volume)
    );
}

function mergeAndSortCandles(chunks: Candle[][]): Candle[] {
  const byTimestamp = new Map<number, Candle>();

  for (const chunk of chunks) {
    for (const candle of chunk) {
      byTimestamp.set(candle.timestamp.getTime(), candle);
    }
  }

  return [...byTimestamp.values()].sort(
    (a, b) => a.timestamp.getTime() - b.timestamp.getTime()
  );
}

function buildChunkRanges(
  from: Date,
  to: Date,
  interval: SupportedInterval,
  chunkDaysByInterval: ChunkDaysByInterval
): ChunkRange[] {
  const chunkMs = chunkDaysByInterval[interval] * DAY_MS;
  const fromMs = from.getTime();
  const toMs = to.getTime();

  if (toMs <= fromMs) {
    return [];
  }

  const startIndex = Math.floor(fromMs / chunkMs);
  const endIndex = Math.floor((toMs - 1) / chunkMs);
  const ranges: ChunkRange[] = [];

  for (let index = startIndex; index <= endIndex; index += 1) {
    const chunkStartMs = index * chunkMs;
    const chunkEndMs = Math.min((index + 1) * chunkMs, toMs);

    ranges.push({
      start: new Date(chunkStartMs),
      end: new Date(chunkEndMs),
      key: `${index}`
    });
  }

  return ranges;
}

export class BinanceMarketDataProvider implements IMarketDataProvider {
  private readonly now: () => Date;
  private readonly cacheDir: string;
  private readonly chunkDaysByInterval: ChunkDaysByInterval;
  private readonly fetchImpl: typeof fetch;
  private readonly apiBaseUrl: string;
  private readonly apiKey?: string;

  constructor(options?: BinanceMarketDataProviderOptions) {
    this.now = options?.now ?? (() => new Date());
    this.cacheDir =
      options?.cacheDir ??
      path.resolve(process.cwd(), ".cache", "market-data", "binance");
    this.chunkDaysByInterval = {
      ...DEFAULT_CHUNK_DAYS_BY_INTERVAL,
      ...(options?.chunkDaysByInterval ?? {})
    };
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.apiBaseUrl =
      options?.apiBaseUrl ??
      process.env.BINANCE_API_BASE_URL ??
      "https://api.binance.com";
    const apiKeyValue = options?.apiKey || process.env.BINANCE_API_KEY;
    if (apiKeyValue) {
      this.apiKey = apiKeyValue;
    }
  }

  private chunkPath(symbol: string, interval: SupportedInterval, chunkKey: string) {
    return path.join(
      this.cacheDir,
      sanitizeSymbol(symbol),
      interval,
      `${chunkKey}.json`
    );
  }

  private async readChunkFromCache(
    symbol: string,
    interval: SupportedInterval,
    chunk: ChunkRange
  ): Promise<Candle[] | null> {
    const filePath = this.chunkPath(symbol, interval, chunk.key);

    try {
      const raw = await readFile(filePath, "utf-8");
      const parsed = JSON.parse(raw) as CachedChunk;

      if (
        parsed.version !== 1 ||
        parsed.symbol !== symbol ||
        parsed.interval !== interval ||
        parsed.range.fromMs !== chunk.start.getTime() ||
        parsed.range.toMs !== chunk.end.getTime() ||
        !Array.isArray(parsed.candles)
      ) {
        return null;
      }

      return parsed.candles.map((candle) => ({
        timestamp: new Date(candle.timestampMs),
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume
      }));
    } catch {
      return null;
    }
  }

  private async writeChunkToCache(
    symbol: string,
    interval: SupportedInterval,
    chunk: ChunkRange,
    candles: Candle[]
  ): Promise<void> {
    const filePath = this.chunkPath(symbol, interval, chunk.key);
    await mkdir(path.dirname(filePath), { recursive: true });

    const payload: CachedChunk = {
      version: 1,
      symbol,
      interval,
      range: {
        fromMs: chunk.start.getTime(),
        toMs: chunk.end.getTime()
      },
      candles: candles.map((candle) => ({
        timestampMs: candle.timestamp.getTime(),
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume
      }))
    };

    await writeFile(filePath, JSON.stringify(payload), "utf-8");
  }

  private async fetchPage(
    binanceSymbol: string,
    interval: SupportedInterval,
    startMs: number,
    endMs: number,
    headers: Record<string, string> | undefined
  ): Promise<{ candles: Candle[]; ok: boolean; errorMsg?: string }> {
    const query = new URLSearchParams({
      symbol: binanceSymbol,
      interval,
      startTime: String(startMs),
      endTime: String(endMs),
      limit: "1000"
    });

    const requestInit: RequestInit = headers ? { headers } : {};
    const response = await this.fetchImpl(
      `${this.apiBaseUrl}/api/v3/klines?${query.toString()}`,
      requestInit
    );

    const payload = (await response.json()) as unknown;

    if (!response.ok) {
      const message =
        typeof payload === "object" && payload !== null && "msg" in payload
          ? String((payload as { msg: string }).msg)
          : `HTTP ${response.status}`;
      return { candles: [], ok: false, errorMsg: message };
    }

    return { candles: parseKlineRows(payload), ok: true };
  }

  private async fetchChunk(
    symbol: string,
    interval: SupportedInterval,
    chunk: ChunkRange
  ): Promise<Candle[]> {
    const binanceSymbol = toBinanceSymbol(symbol);
    const headers = this.apiKey
      ? { "X-MBX-APIKEY": this.apiKey }
      : undefined;

    const allCandles: Candle[] = [];
    let cursorMs = chunk.start.getTime();
    const endMs = chunk.end.getTime();

    while (cursorMs < endMs) {
      const { candles, ok, errorMsg } = await this.fetchPage(
        binanceSymbol,
        interval,
        cursorMs,
        endMs,
        headers
      );

      if (!ok) {
        throw new Error(
          `Binance API error para ${symbol} (${interval}): ${errorMsg}`
        );
      }

      if (candles.length === 0) {
        break;
      }

      allCandles.push(...candles);

      const lastTs = candles[candles.length - 1]!.timestamp.getTime();
      if (candles.length < 1000) {
        break;
      }
      cursorMs = lastTs + 1;
    }

    return allCandles;
  }

  async getCandles(query: MarketDataQuery): Promise<Candle[]> {
    if (!isSupportedInterval(query.interval)) {
      throw new Error(`Intervalo invalido para Binance: ${query.interval}`);
    }

    let period1: Date;
    let period2: Date;

    if (query.from && query.to) {
      period1 = parseDateInput(query.from, "start");
      period2 = parseDateInput(query.to, "end");
    } else if (query.period) {
      const periodMs = parsePeriod(query.period);
      period2 = this.now();
      period1 = new Date(period2.getTime() - periodMs);
    } else {
      throw new Error("Debes especificar period o from/to para obtener datos.");
    }
    const chunks = buildChunkRanges(
      period1,
      period2,
      query.interval,
      this.chunkDaysByInterval
    );

    const chunkCandles: Candle[][] = [];

    for (const chunk of chunks) {
      const cached = await this.readChunkFromCache(
        query.symbol,
        query.interval,
        chunk
      );

      if (cached) {
        chunkCandles.push(cached);
        continue;
      }

      const fetched = await this.fetchChunk(query.symbol, query.interval, chunk);
      await this.writeChunkToCache(query.symbol, query.interval, chunk, fetched);
      chunkCandles.push(fetched);
    }

    const candles = mergeAndSortCandles(chunkCandles).filter(
      (candle) =>
        candle.timestamp.getTime() >= period1.getTime() &&
        candle.timestamp.getTime() <= period2.getTime()
    );

    if (candles.length === 0) {
      throw new Error(
        `No se recibieron velas para ${query.symbol}. Verifica simbolo, intervalo o periodo.`
      );
    }

    return candles;
  }
}
