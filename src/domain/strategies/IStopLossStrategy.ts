import type { ExitDecision, ExitEvaluationContext } from "./IExitManagement.js";

export interface IStopLossStrategy {
  readonly name: string;
  evaluate(context: ExitEvaluationContext): ExitDecision | null;
}
