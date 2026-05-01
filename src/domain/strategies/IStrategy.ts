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

export interface IStrategy {
  readonly name: string;
  generateSignals(candles: Candle[]): StrategySignal[];
}
