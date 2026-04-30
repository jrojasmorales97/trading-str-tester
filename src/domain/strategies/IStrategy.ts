import type { Candle } from "../entities/Candle.js";

export type SignalAction = "buy" | "sell";

export interface StrategySignal {
  index: number;
  action: SignalAction;
}

export interface IStrategy {
  readonly name: string;
  generateSignals(candles: Candle[]): StrategySignal[];
}
