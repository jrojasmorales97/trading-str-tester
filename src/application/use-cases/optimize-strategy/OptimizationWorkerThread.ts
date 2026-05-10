import { parentPort, workerData } from "node:worker_threads";
import type { BacktestMetrics, StrategyParamValue } from "../../../domain/entities/Backtest.js";
import { BacktestCalculator } from "../../../domain/services/BacktestCalculator.js";
import { StrategyFactory } from "../../../infrastructure/strategies/StrategyFactory.js";
import {
  buildCandidateFromMetrics,
  evaluateOptimizationEntryWithRuntime,
  serializeParams
} from "./OptimizationEvaluationCore.js";
import type { OptimizationGridEntry } from "./OptimizationEvaluator.js";

interface DefaultWorkerRuntimeConfig {
  kind: "default";
}

interface DeterministicMetricsWorkerRuntimeConfig {
  kind: "deterministic-metrics";
  metricsByParamKey: Record<string, BacktestMetrics>;
}

export type OptimizationWorkerRuntimeConfig =
  | DefaultWorkerRuntimeConfig
  | DeterministicMetricsWorkerRuntimeConfig;

interface OptimizationWorkerInitMessage {
  candles: typeof workerData.candles;
  runtimeConfig: OptimizationWorkerRuntimeConfig;
}

interface EvaluateChunkMessage {
  type: "evaluate-chunk";
  taskId: number;
  entries: OptimizationGridEntry[];
  strategy: string;
  baseStrategyParams?: Record<string, StrategyParamValue>;
  minTrades?: number;
  maxDrawdownPct?: number;
}

interface ReadyMessage {
  type: "ready";
}

interface ChunkResultMessage {
  type: "chunk-result";
  taskId: number;
  candidates: ReturnType<typeof buildCandidateFromMetrics>[] extends Array<infer T>
    ? Exclude<T, null>[]
    : never;
}

interface ErrorMessage {
  type: "error";
  taskId?: number;
  message: string;
  stack?: string;
}

const port = parentPort;

if (!port) {
  throw new Error("Optimization worker requires a parent port.");
}

const initMessage = workerData as OptimizationWorkerInitMessage;

try {
  const runtime = createRuntime(initMessage);

  port.on("message", (message: EvaluateChunkMessage) => {
    if (message.type !== "evaluate-chunk") {
      return;
    }

    try {
      const candidates = message.entries
        .map((entry) => evaluateEntry(entry, message, runtime))
        .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);

      const result: ChunkResultMessage = {
        type: "chunk-result",
        taskId: message.taskId,
        candidates
      };
      port.postMessage(result);
    } catch (error) {
      port.postMessage(toErrorMessage(error, message.taskId));
    }
  });

  const readyMessage: ReadyMessage = { type: "ready" };
  port.postMessage(readyMessage);
} catch (error) {
  port.postMessage(toErrorMessage(error));
}

function createRuntime(init: OptimizationWorkerInitMessage):
  | {
      kind: "default";
      candles: OptimizationWorkerInitMessage["candles"];
      strategyFactory: StrategyFactory;
      calculator: BacktestCalculator;
    }
  | {
      kind: "deterministic-metrics";
      metricsByParamKey: Map<string, BacktestMetrics>;
    } {
  if (init.runtimeConfig.kind === "default") {
    return {
      kind: "default",
      candles: init.candles,
      strategyFactory: new StrategyFactory(),
      calculator: new BacktestCalculator()
    };
  }

  return {
    kind: "deterministic-metrics",
    metricsByParamKey: new Map(Object.entries(init.runtimeConfig.metricsByParamKey))
  };
}

function evaluateEntry(
  entry: OptimizationGridEntry,
  message: EvaluateChunkMessage,
  runtime: ReturnType<typeof createRuntime>
) {
  const strategyParams = {
    ...(message.baseStrategyParams ?? {}),
    ...entry.combo
  };

  if (runtime.kind === "deterministic-metrics") {
    const metrics = runtime.metricsByParamKey.get(serializeParams(strategyParams));
    if (!metrics) {
      throw new Error(`Missing deterministic metrics for ${serializeParams(strategyParams)}`);
    }

    return buildCandidateFromMetrics(entry, strategyParams, metrics, message);
  }

  return evaluateOptimizationEntryWithRuntime(entry, message, {
    candles: runtime.candles,
    strategy: message.strategy,
    ...(message.baseStrategyParams
      ? { baseStrategyParams: message.baseStrategyParams }
      : {}),
    strategyFactory: runtime.strategyFactory,
    calculator: runtime.calculator
  });
}

function toErrorMessage(error: unknown, taskId?: number): ErrorMessage {
  const resolved = error instanceof Error ? error : new Error(String(error));

  return {
    type: "error",
    ...(taskId !== undefined ? { taskId } : {}),
    message: resolved.message,
    ...(resolved.stack ? { stack: resolved.stack } : {})
  };
}
