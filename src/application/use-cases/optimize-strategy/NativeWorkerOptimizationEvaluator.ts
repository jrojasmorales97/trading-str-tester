import { availableParallelism } from "node:os";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import type { Worker as NodeWorker } from "node:worker_threads";
import type { Candle } from "../../../domain/entities/Candle.js";
import { BacktestCalculator } from "../../../domain/services/BacktestCalculator.js";
import { StrategyFactory } from "../../../infrastructure/strategies/StrategyFactory.js";
import type {
  OptimizationEvaluationCandidate,
  OptimizationEvaluationRequest,
  OptimizationEvaluator,
  OptimizationGridEntry
} from "./OptimizationEvaluator.js";
import { SerialOptimizationEvaluator } from "./SerialOptimizationEvaluator.js";
import type { OptimizationWorkerRuntimeConfig } from "./OptimizationWorkerThread.js";

const DEFAULT_SERIAL_THRESHOLD = 500;

interface WorkerThreadsModule {
  Worker: new (
    filename: string | URL,
    options?: {
      workerData?: unknown;
      execArgv?: string[];
      type?: "module" | "commonjs";
    }
  ) => NodeWorker;
}

type WorkerInstance = NodeWorker;

interface EvaluateChunkMessage {
  type: "evaluate-chunk";
  taskId: number;
  entries: OptimizationGridEntry[];
  strategy: string;
  baseStrategyParams?: OptimizationEvaluationRequest["baseStrategyParams"];
  minTrades?: number;
  maxDrawdownPct?: number;
}

interface ReadyMessage {
  type: "ready";
}

interface ChunkResultMessage {
  type: "chunk-result";
  taskId: number;
  candidates: OptimizationEvaluationCandidate[];
}

interface WorkerErrorMessage {
  type: "error";
  taskId?: number;
  message: string;
  stack?: string;
}

type WorkerMessage = ReadyMessage | ChunkResultMessage | WorkerErrorMessage;

export interface NativeWorkerOptimizationEvaluatorOptions {
  workerCount?: number;
  serialThreshold?: number;
  chunkSize?: number;
  runtimeConfigFactory?: (
    request: OptimizationEvaluationRequest
  ) => OptimizationWorkerRuntimeConfig | null;
  fallbackEvaluator?: OptimizationEvaluator;
  workerFactory?: WorkerFactory;
}

interface WorkerSpawnOptions {
  candles: Candle[];
  runtimeConfig: OptimizationWorkerRuntimeConfig;
  workerThreads: WorkerThreadsModule;
}

type WorkerFactory = (options: WorkerSpawnOptions) => WorkerInstance;

export class NativeWorkerOptimizationEvaluator implements OptimizationEvaluator {
  private readonly fallbackEvaluator: OptimizationEvaluator;

  private activePool: NativeWorkerPool | null = null;

  constructor(private readonly options: NativeWorkerOptimizationEvaluatorOptions = {}) {
    this.fallbackEvaluator = options.fallbackEvaluator ?? new SerialOptimizationEvaluator();
  }

  async evaluate(
    request: OptimizationEvaluationRequest
  ): Promise<OptimizationEvaluationCandidate[]> {
    const totalCombinations = request.entries.length;
    const effectiveWorkerCount = resolveWorkerCount(this.options.workerCount);
    const candleCount = request.candles.length;

    if (
      totalCombinations < (this.options.serialThreshold ?? DEFAULT_SERIAL_THRESHOLD) ||
      effectiveWorkerCount <= 1
    ) {
      const reason =
        totalCombinations < (this.options.serialThreshold ?? DEFAULT_SERIAL_THRESHOLD)
          ? `totalCombinations < serialThreshold (${totalCombinations} < ${
              this.options.serialThreshold ?? DEFAULT_SERIAL_THRESHOLD
            })`
          : `effectiveWorkerCount <= 1 (${effectiveWorkerCount})`;
      console.warn(
        `[optimizer] using serial evaluator; reason=${reason}; combinations=${totalCombinations}; candles=${candleCount}`
      );
      const start = performance.now();
      const result = await this.fallbackEvaluator.evaluate(request);
      const elapsedMs = performance.now() - start;
      console.info(`[optimizer] serial evaluation completed in ${elapsedMs.toFixed(2)} ms`);
      return result;
    }

    const workerThreads = await loadWorkerThreads();
    if (!workerThreads) {
      console.warn(
        `[optimizer] using serial evaluator; reason=worker_threads unavailable; combinations=${totalCombinations}; candles=${candleCount}`
      );
      const start = performance.now();
      const result = await this.fallbackEvaluator.evaluate(request);
      const elapsedMs = performance.now() - start;
      console.info(`[optimizer] serial evaluation completed in ${elapsedMs.toFixed(2)} ms`);
      return result;
    }

    const runtimeConfig =
      this.options.runtimeConfigFactory?.(request) ?? inferDefaultRuntimeConfig(request);
    if (!runtimeConfig) {
      console.warn(
        `[optimizer] using serial evaluator; reason=runtimeConfig unavailable; combinations=${totalCombinations}; candles=${candleCount}`
      );
      const start = performance.now();
      const result = await this.fallbackEvaluator.evaluate(request);
      const elapsedMs = performance.now() - start;
      console.info(`[optimizer] serial evaluation completed in ${elapsedMs.toFixed(2)} ms`);
      return result;
    }

    const chunkSize =
      this.options.chunkSize ??
      Math.max(1, Math.ceil(totalCombinations / (effectiveWorkerCount * 4)));
    const chunks = chunkEntries(request.entries, chunkSize);
    const workerCount = Math.min(effectiveWorkerCount, chunks.length);

    if (workerCount <= 1) {
      console.warn(
        `[optimizer] using serial evaluator; reason=workerCount <= 1 after chunking (${workerCount}); combinations=${totalCombinations}; chunks=${chunks.length}; chunkSize=${chunkSize}`
      );
      const start = performance.now();
      const result = await this.fallbackEvaluator.evaluate(request);
      const elapsedMs = performance.now() - start;
      console.info(`[optimizer] serial evaluation completed in ${elapsedMs.toFixed(2)} ms`);
      return result;
    }

    console.info(
      `[optimizer] using parallel evaluator; combinations=${totalCombinations}; workers=${workerCount}; chunkSize=${chunkSize}; chunks=${chunks.length}; candles=${candleCount}`
    );

    const poolStart = performance.now();
    const pool = await this.resolvePool(
      workerThreads,
      workerCount,
      request.candles,
      runtimeConfig
    );
    const poolElapsedMs = performance.now() - poolStart;
    console.info(`[optimizer] pool ready in ${poolElapsedMs.toFixed(2)} ms`);

    try {
      const evalStart = performance.now();
      const candidates = await pool.runChunks(chunks, request);
      const evalElapsedMs = performance.now() - evalStart;
      console.info(`[optimizer] parallel evaluation completed in ${evalElapsedMs.toFixed(2)} ms`);
      return candidates.sort((left, right) => left.order - right.order);
    } catch (error) {
      console.error("[optimizer] worker failed, falling back to serial", error);
      await pool.close();
      if (this.activePool === pool) {
        this.activePool = null;
      }
      const start = performance.now();
      const result = await this.fallbackEvaluator.evaluate(request);
      const elapsedMs = performance.now() - start;
      console.info(`[optimizer] serial evaluation completed in ${elapsedMs.toFixed(2)} ms`);
      return result;
    }
  }

  async close(): Promise<void> {
    await this.activePool?.close();
    this.activePool = null;
  }

  private async resolvePool(
    workerThreads: WorkerThreadsModule,
    workerCount: number,
    candles: Candle[],
    runtimeConfig: OptimizationWorkerRuntimeConfig
  ): Promise<NativeWorkerPool> {
    if (this.activePool?.isCompatible(candles, runtimeConfig, workerCount)) {
      console.info("[optimizer] reusing existing worker pool");
      return this.activePool;
    }

    if (this.activePool) {
      await this.activePool.close();
      this.activePool = null;
    }

    const pool = new NativeWorkerPool(
      workerThreads,
      workerCount,
      candles,
      runtimeConfig,
      this.options.workerFactory
    );
    this.activePool = pool;
    return pool;
  }
}

class NativeWorkerPool {
  private readonly workers = new Set<WorkerInstance>();

  constructor(
    private readonly workerThreads: WorkerThreadsModule,
    private readonly workerCount: number,
    private readonly candles: Candle[],
    private readonly runtimeConfig: OptimizationWorkerRuntimeConfig,
    private readonly workerFactory?: WorkerFactory
  ) {}

  async runChunks(
    chunks: OptimizationGridEntry[][],
    request: OptimizationEvaluationRequest
  ): Promise<OptimizationEvaluationCandidate[]> {
    if (chunks.length === 0) {
      return [];
    }

    const workers = await this.ensureWorkers();
    const results: OptimizationEvaluationCandidate[][] = Array.from(
      { length: chunks.length },
      () => []
    );

    let nextChunkIndex = 0;

    await Promise.all(
      workers.map(async (worker) => {
        while (nextChunkIndex < chunks.length) {
          const chunkIndex = nextChunkIndex;
          nextChunkIndex += 1;
          results[chunkIndex] = await runChunk(worker, chunkIndex + 1, chunks[chunkIndex] ?? [], request);
        }
      })
    );

    return results.flat();
  }

  isCompatible(
    candles: Candle[],
    runtimeConfig: OptimizationWorkerRuntimeConfig,
    workerCount: number
  ): boolean {
    if (this.workerCount !== workerCount) {
      console.info(
        `[optimizer] pool reuse blocked; workerCount changed (${this.workerCount} -> ${workerCount})`
      );
      return false;
    }

    if (this.candles !== candles) {
      console.info("[optimizer] pool reuse blocked; candles reference changed");
      return false;
    }

    if (!canReuseRuntimeConfig(this.runtimeConfig, runtimeConfig)) {
      console.info("[optimizer] pool reuse blocked; runtimeConfig changed");
      return false;
    }

    return true;
  }

  async close(): Promise<void> {
    await Promise.all(
      Array.from(this.workers, async (worker) => {
        try {
          await worker.terminate();
        } catch {
          // noop during cleanup
        }
      })
    );
    this.workers.clear();
  }

  private async ensureWorkers(): Promise<WorkerInstance[]> {
    if (this.workers.size === this.workerCount) {
      return Array.from(this.workers);
    }

    if (this.workers.size > 0) {
      await this.close();
    }

    const workers = await Promise.all(
      Array.from({ length: this.workerCount }, () => this.createWorker())
    );

    return workers;
  }

  private async createWorker(): Promise<WorkerInstance> {
    const worker = this.workerFactory
        ? this.workerFactory({
          candles: this.candles,
          runtimeConfig: this.runtimeConfig,
          workerThreads: this.workerThreads
        })
      : createNativeWorker(this.workerThreads, this.candles, this.runtimeConfig);

    this.workers.add(worker);

    return new Promise<WorkerInstance>((resolve, reject) => {
      const onMessage = (message: WorkerMessage) => {
        if (message.type === "ready") {
          cleanup();
          resolve(worker);
          return;
        }

        if (message.type === "error") {
          cleanup();
          reject(createWorkerError(message));
        }
      };

      const onError = (error: Error) => {
        console.error("[optimizer] worker error before ready", error);
        cleanup();
        reject(error);
      };

      const onExit = (code: number) => {
        console.error(`[optimizer] worker exited before ready (code ${code}).`);
        cleanup();
        reject(new Error(`Optimization worker exited before ready (code ${code}).`));
      };

      const cleanup = () => {
        worker.off("message", onMessage);
        worker.off("error", onError);
        worker.off("exit", onExit);
      };

      worker.on("message", onMessage);
      worker.once("error", onError);
      worker.once("exit", onExit);
    });
  }
}

function runChunk(
  worker: WorkerInstance,
  taskId: number,
  entries: OptimizationGridEntry[],
  request: OptimizationEvaluationRequest
): Promise<OptimizationEvaluationCandidate[]> {
  return new Promise<OptimizationEvaluationCandidate[]>((resolve, reject) => {
    const start = performance.now();
    const onMessage = (message: WorkerMessage) => {
      if (message.type === "chunk-result" && message.taskId === taskId) {
        const elapsedMs = performance.now() - start;
        console.info(
          `[optimizer] chunk ${taskId} completed in ${elapsedMs.toFixed(2)} ms (entries=${entries.length})`
        );
        cleanup();
        resolve(message.candidates);
        return;
      }

      if (message.type === "error" && message.taskId === taskId) {
        const elapsedMs = performance.now() - start;
        console.info(
          `[optimizer] chunk ${taskId} failed after ${elapsedMs.toFixed(2)} ms (entries=${entries.length})`
        );
        cleanup();
        reject(createWorkerError(message));
      }
    };

    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    const onExit = (code: number) => {
      cleanup();
      reject(new Error(`Optimization worker exited while evaluating chunk ${taskId} (code ${code}).`));
    };

    const cleanup = () => {
      worker.off("message", onMessage);
      worker.off("error", onError);
      worker.off("exit", onExit);
    };

    worker.on("message", onMessage);
    worker.once("error", onError);
    worker.once("exit", onExit);

    const message: EvaluateChunkMessage = {
      type: "evaluate-chunk",
      taskId,
      entries,
      strategy: request.strategy,
      ...(request.baseStrategyParams ? { baseStrategyParams: request.baseStrategyParams } : {}),
      ...(request.minTrades !== undefined ? { minTrades: request.minTrades } : {}),
      ...(request.maxDrawdownPct !== undefined
        ? { maxDrawdownPct: request.maxDrawdownPct }
        : {})
    };
    worker.postMessage(message);
  });
}

function createNativeWorker(
  workerThreads: WorkerThreadsModule,
  candles: Candle[],
  runtimeConfig: OptimizationWorkerRuntimeConfig
): WorkerInstance {
  const workerUrl = resolveWorkerEntryUrl();
  const execArgv = workerUrl.pathname.endsWith(".ts")
    ? ["--import", "tsx/esm"]
    : [];

  return new workerThreads.Worker(workerUrl, {
    workerData: {
      candles,
      runtimeConfig
    },
    execArgv,
    type: "module"
  });
}

function resolveWorkerEntryUrl(): URL {
  const currentFile = fileURLToPath(import.meta.url);
  const nextFile = currentFile.endsWith(".ts")
    ? "./OptimizationWorkerBootstrap.js"
    : "./OptimizationWorkerThread.js";
  return new URL(nextFile, import.meta.url);
}

function chunkEntries(entries: OptimizationGridEntry[], chunkSize: number): OptimizationGridEntry[][] {
  const chunks: OptimizationGridEntry[][] = [];

  for (let index = 0; index < entries.length; index += chunkSize) {
    chunks.push(entries.slice(index, index + chunkSize));
  }

  return chunks;
}

function resolveWorkerCount(workerCount?: number): number {
  if (workerCount !== undefined) {
    return Math.max(1, Math.floor(workerCount));
  }

  return Math.min(Math.max(1, availableParallelism() - 1), 8);
}

function canReuseRuntimeConfig(
  current: OptimizationWorkerRuntimeConfig,
  next: OptimizationWorkerRuntimeConfig
): boolean {
  if (current.kind !== next.kind) {
    return false;
  }

  if (current.kind === "default") {
    return true;
  }

  return current === next;
}

function inferDefaultRuntimeConfig(
  request: OptimizationEvaluationRequest
): OptimizationWorkerRuntimeConfig | null {
  if (
    request.strategyFactory.constructor !== StrategyFactory ||
    request.calculator.constructor !== BacktestCalculator
  ) {
    console.warn(
      `[optimizer] runtimeConfig unsupported; strategyFactory=${request.strategyFactory.constructor?.name}; calculator=${request.calculator.constructor?.name}`
    );
    return null;
  }

  return {
    kind: "default"
  };
}

async function loadWorkerThreads(): Promise<WorkerThreadsModule | null> {
  try {
    return (await import("node:worker_threads")) as WorkerThreadsModule;
  } catch {
    return null;
  }
}

function createWorkerError(message: WorkerErrorMessage): Error {
  const error = new Error(message.message);
  if (message.stack) {
    error.stack = message.stack;
  }

  return error;
}
