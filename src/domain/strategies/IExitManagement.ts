import type { Candle } from "../entities/Candle.js";
import type { TradeExitType } from "../entities/Backtest.js";

export interface OpenPositionSnapshot {
  entryPrice: number;
  entryTime: Date;
}

export interface ExitDecision {
  exitPrice: number;
  exitType: TradeExitType;
}

export interface ExitEvaluationContext {
  position: OpenPositionSnapshot;
  candle: Candle;
}
