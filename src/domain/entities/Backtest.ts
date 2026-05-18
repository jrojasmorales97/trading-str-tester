import type { Candle } from "./Candle.js";
import type {
  PositionSide,
  StrategyDiagnostics,
  StrategyIndicatorSeries,
  StrategySignal
} from "../strategies/IStrategy.js";
import type { RegimeSnapshot } from "./Regime.js";

export type StrategyParamValue = number | string | boolean;

export type TradeExitType =
  | "signal"
  | "stop-loss"
  | "take-profit"
  | "no-follow-through"
  | "max-hold"
  | "end-of-backtest";

export type TradeMetaValue = number | string | boolean;

export interface BacktestRequest {
  symbol: string;
  period?: string;
  from?: string;
  to?: string;
  interval: string;
  strategy: string;
  strategyParams?: Record<string, StrategyParamValue>;
  hmmRegimeFile?: string;
  hmmTimeframe?: string;
  hmmExploration?: boolean;
  hmmAllowedRegimes?: number[];
  hmmMinimumRegimeConfidence?: number;
}

export interface TradeFill {
  exitTime: Date;
  exitPrice: number;
  quantityPct: number;
  returnPct: number;
  exitType?: TradeExitType;
  label?: string;
}

export interface Trade {
  side: PositionSide;
  entryTime: Date;
  exitTime: Date;
  entryPrice: number;
  exitPrice: number;
  returnPct: number;
  commissionRate?: number;
  entryFeeRate?: number;
  exitFeeRate?: number;
  exitType?: TradeExitType;
  fills?: TradeFill[];
  barsHeld?: number;
  mfePct?: number;
  maePct?: number;
  highestHighSinceEntry?: number;
  lowestLowSinceEntry?: number;
  signalMeta?: Record<string, TradeMetaValue>;
  entryHmmRegime?: RegimeSnapshot;
  exitHmmRegime?: RegimeSnapshot;
}

export interface HmmBacktestDiagnostics {
  enabled: boolean;
  exploration: boolean;
  strategyTimeframe: string;
  hmmTimeframe?: string;
  regimeRowsLoaded: number;
  firstRegimeTimestamp?: Date;
  lastRegimeTimestamp?: Date;
  candlesWithRegime: number;
  candlesWithoutRegime: number;
  candleCoveragePct: number;
  tradesWithoutRegime: number;
  blockedByDisallowedRegime: number;
  blockedByLowConfidence: number;
  blockedByMissingRegime: number;
  allowedSignals: number;
  openedTradesAfterHmmFilter: number;
}

export interface EquityPoint {
  timestamp: Date;
  equity: number;
}

export interface BacktestMetrics {
  // Capital
  initialCapital: number;
  finalCapital: number;
  // Return
  totalReturnPct: number;
  cagrPct: number;
  returnToDrawdown: number;
  // Risk
  maxDrawdownPct: number;
  maxDrawdownDurationCandles: number;
  volatilityPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  varPct95: number;
  // Trade summary
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  avgWinPct: number;
  avgLossPct: number;
  bestTradePct: number;
  worstTradePct: number;
  // Edge
  profitFactor: number;
  expectancyPct: number;
  payoffRatio: number;
  kellyCriterionPct: number;
  // Cost
  commissionRatePct: number;
  totalCommissionPct: number;
  // Benchmark
  buyAndHoldReturnPct: number;
  // Robustness
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
}

export interface BacktestVisualData {
  strategyName: string;
  signals: StrategySignal[];
  indicatorSeries: StrategyIndicatorSeries[];
  diagnostics?: StrategyDiagnostics;
}

export interface BacktestResult {
  request: BacktestRequest;
  candles: Candle[];
  trades: Trade[];
  equityCurve: EquityPoint[];
  metrics: BacktestMetrics;
  visual?: BacktestVisualData;
  hmmDiagnostics?: HmmBacktestDiagnostics;
}
