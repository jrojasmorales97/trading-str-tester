import type { Candle } from "../../domain/entities/Candle.js";

export interface MarketDataQuery {
  symbol: string;
  period?: string;
  from?: string;
  to?: string;
  interval: string;
}

export interface IMarketDataProvider {
  getCandles(query: MarketDataQuery): Promise<Candle[]>;
}
