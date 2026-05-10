import type { Candle } from "../entities/Candle.js";

export type SignalAction = "buy" | "sell";
export type PositionSide = "long" | "short";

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
  managedExit?: StrategyManagedExit;
}

export interface StrategyIndicatorSeries {
  key: string;
  label: string;
  panel: "price" | "oscillator";
  color?: string;
  values: Array<number | null>;
}

export interface StrategyVisualData {
  signals: StrategySignal[];
  indicatorSeries: StrategyIndicatorSeries[];
}

export interface IStrategy {
  readonly name: string;
  generateSignals(candles: Candle[]): StrategySignal[];
  generateVisualData?(candles: Candle[]): StrategyVisualData;
}
