import YahooFinance from "yahoo-finance2";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  IMarketDataProvider,
  MarketDataQuery
} from "../../application/ports/IMarketDataProvider.js";
import type { Candle } from "../../domain/entities/Candle.js";

type SupportedInterval = "1d" | "1h" | "30m" | "15m" | "5m" | "1m";

type ChunkDaysByInterval = Record<SupportedInterval, number>;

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

interface YahooMarketDataProviderOptions {
  cacheDir?: string;
  now?: () => Date;
  chunkDaysByInterval?: Partial<ChunkDaysByInterval>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_CHUNK_DAYS_BY_INTERVAL: ChunkDaysByInterval = {
  "1d": 31,
  "1h": 31,
  "30m": 31,
  "15m": 31,
  "5m": 14,
  "1m": 8
};

interface YahooQuote {
  date?: Date | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close?: number | null;
  volume?: number | null;
}

interface YahooChartResponse {
  quotes?: YahooQuote[];
}

const YAHOO_INTERVALS: readonly SupportedInterval[] = [
  "1d",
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
    return value * 24 * 60 * 60 * 1000;
  }
  if (unit === "mo") {
    return value * 30 * 24 * 60 * 60 * 1000;
  }

  return value * 365 * 24 * 60 * 60 * 1000;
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
  return YAHOO_INTERVALS.includes(interval as SupportedInterval);
}

function normalizeQuotes(quotes: YahooQuote[]): Candle[] {
  return quotes
    .filter(
      (quote) =>
        quote.date instanceof Date &&
        quote.open !== null &&
        quote.open !== undefined &&
        quote.high !== null &&
        quote.high !== undefined &&
        quote.low !== null &&
        quote.low !== undefined &&
        quote.close !== null &&
        quote.close !== undefined
    )
    .map((quote) => ({
      timestamp: quote.date as Date,
      open: Number(quote.open),
      high: Number(quote.high),
      low: Number(quote.low),
      close: Number(quote.close),
      volume: Number(quote.volume ?? 0)
    }));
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

export class YahooMarketDataProvider implements IMarketDataProvider {
  private readonly client = new YahooFinance();
  private readonly now: () => Date;
  private readonly cacheDir: string;
  private readonly chunkDaysByInterval: ChunkDaysByInterval;

  constructor(options?: YahooMarketDataProviderOptions) {
    this.now = options?.now ?? (() => new Date());
    this.cacheDir =
      options?.cacheDir ??
      path.resolve(process.cwd(), ".cache", "market-data", "yahoo");
    this.chunkDaysByInterval = {
      ...DEFAULT_CHUNK_DAYS_BY_INTERVAL,
      ...(options?.chunkDaysByInterval ?? {})
    };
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

  private async fetchChunk(
    symbol: string,
    interval: SupportedInterval,
    chunk: ChunkRange
  ): Promise<Candle[]> {
    const chart = (await this.client.chart(symbol, {
      period1: chunk.start,
      period2: chunk.end,
      interval
    })) as YahooChartResponse;

    const quotes = chart.quotes ?? [];
    return normalizeQuotes(quotes);
  }

  async getCandles(query: MarketDataQuery): Promise<Candle[]> {
    if (!isSupportedInterval(query.interval)) {
      throw new Error(`Intervalo invalido para Yahoo: ${query.interval}`);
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
        `No se recibieron velas para ${query.symbol}. Verifica simbolo y periodo.`
      );
    }

    return candles;
  }
}
