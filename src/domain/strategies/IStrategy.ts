import type { Candle } from "../entities/Candle.js";
import type { TradeExitType } from "../entities/Backtest.js";

export type SignalAction = "buy" | "sell";
export type PositionSide = "long" | "short";
export type FeeMode = "maker" | "taker";
export type StrategyMetaValue = number | string | boolean;

export interface StrategyTakeProfitTarget {
  quantityPct: number;
  targetPrice: number;
  label?: string;
}

export interface StrategyManagedExit {
  stopLossPrice: number;
  takeProfitTargets?: StrategyTakeProfitTarget[];
  breakEvenTriggerPrice?: number;
  trailingActivationPrice?: number;
  trailingDistance?: number;
}

export interface StrategySignal {
  index: number;
  action: SignalAction;
  entrySide?: PositionSide;
  entryPrice?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  commissionRate?: number;
  makerFeeRate?: number;
  takerFeeRate?: number;
  entryFeeMode?: FeeMode;
  exitFeeMode?: FeeMode;
  slippagePct?: number;
  slippageTicks?: number;
  tickSize?: number;
  closeReason?: TradeExitType;
  meta?: Record<string, StrategyMetaValue>;
  managedExit?: StrategyManagedExit;
}

export interface StrategyIndicatorSeries {
  key: string;
  label: string;
  panel: "price" | "oscillator";
  color?: string;
  values: Array<number | null>;
}

export interface TrendFilterStats {
  totalShortSignals: number;
  blockedShortSignals: number;
  allowedShortSignals: number;
  blockedSignalPct: number;
  executedTradesWithFilter: number;
}

export interface StrategyDiagnostics {
  trendFilter?: {
    stats: TrendFilterStats;
    config: {
      enableTrendFilter: boolean;
      trendFilterTimeframe: string;
      trendFilterEmaLength: number;
      trendFilterMode: string;
    };
  };
  makerStats?: {
    rawSignals: number;
    pendingOrdersPlaced: number;
    pendingOrdersFilled: number;
    pendingOrdersExpired: number;
    fillRate: number;
  };
}

export interface StrategyVisualData {
  signals: StrategySignal[];
  indicatorSeries: StrategyIndicatorSeries[];
  diagnostics?: StrategyDiagnostics;
}

export interface IStrategy {
  readonly name: string;
  generateSignals(candles: Candle[]): StrategySignal[];
  generateVisualData?(candles: Candle[]): StrategyVisualData;
}
