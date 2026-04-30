import type { Candle } from "./Candle.js";

export interface BacktestRequest {
  symbol: string;
  period: string;
  interval: string;
  strategy: string;
  strategyParams?: Record<string, number>;
}

export interface Trade {
  entryTime: Date;
  exitTime: Date;
  entryPrice: number;
  exitPrice: number;
  returnPct: number;
}

export interface EquityPoint {
  timestamp: Date;
  equity: number;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalCapital: number;
  totalReturnPct: number;
  winRatePct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  totalTrades: number;
}

export interface BacktestResult {
  request: BacktestRequest;
  candles: Candle[];
  trades: Trade[];
  equityCurve: EquityPoint[];
  metrics: BacktestMetrics;
}
