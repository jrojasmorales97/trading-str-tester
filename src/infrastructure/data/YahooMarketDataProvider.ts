import YahooFinance from "yahoo-finance2";
import type {
  IMarketDataProvider,
  MarketDataQuery
} from "../../application/ports/IMarketDataProvider.js";
import type { Candle } from "../../domain/entities/Candle.js";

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

export class YahooMarketDataProvider implements IMarketDataProvider {
  private readonly client = new YahooFinance();

  async getCandles(query: MarketDataQuery): Promise<Candle[]> {
    const periodMs = parsePeriod(query.period);
    const period2 = new Date();
    const period1 = new Date(Date.now() - periodMs);

    const chart = (await this.client.chart(query.symbol, {
      period1,
      period2,
      interval: query.interval as "1d" | "1h" | "15m" | "30m"
    })) as YahooChartResponse;

    const quotes = chart.quotes ?? [];

    const candles: Candle[] = quotes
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
      }))
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

    if (candles.length === 0) {
      throw new Error(
        `No se recibieron velas para ${query.symbol}. Verifica simbolo y periodo.`
      );
    }

    return candles;
  }
}
