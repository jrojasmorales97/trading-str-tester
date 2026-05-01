import type { Candle } from "../entities/Candle.js";

export type SignalAction = "buy" | "sell";
export type PositionSide = "long" | "short";

export interface StrategySignal {
  index: number;
  action: SignalAction;
  entrySide?: PositionSide;
  entryPrice?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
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
