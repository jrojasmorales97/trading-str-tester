import type {
  OptimizationEvaluationCandidate,
  OptimizationEvaluationRequest,
  OptimizationEvaluator
} from "./OptimizationEvaluator.js";
import { evaluateOptimizationEntry } from "./OptimizationEvaluationCore.js";

export class SerialOptimizationEvaluator implements OptimizationEvaluator {
  async evaluate(
    request: OptimizationEvaluationRequest
  ): Promise<OptimizationEvaluationCandidate[]> {
    return request.entries
      .map((entry) => evaluateOptimizationEntry(entry, request))
      .filter((candidate): candidate is OptimizationEvaluationCandidate => candidate !== null);
  }
}
