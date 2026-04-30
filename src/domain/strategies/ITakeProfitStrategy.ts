import type { ExitDecision, ExitEvaluationContext } from "./IExitManagement.js";

export interface ITakeProfitStrategy {
  readonly name: string;
  evaluate(context: ExitEvaluationContext): ExitDecision | null;
}
