import type { Candle } from "../entities/Candle.js";
import type { TradeExitType } from "../entities/Backtest.js";
import type { PositionSide } from "./IStrategy.js";

export interface OpenPositionSnapshot {
  side: PositionSide;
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
