import { BacktestRequestSchema } from "../../shared/validation/backtestInput.js";
import type {
  BacktestRequest,
  BacktestResult
} from "../../domain/entities/Backtest.js";
import { BacktestCalculator } from "../../domain/services/BacktestCalculator.js";
import type { IMarketDataProvider } from "../ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../ports/IStrategyFactory.js";
import { HmmRegimeProvider } from "../../infrastructure/regimes/HmmRegimeProvider.js";
import type { RegimeLookupResult } from "../../domain/entities/Regime.js";

export class BacktestStrategyUseCase {
  constructor(
    private readonly marketDataProvider: IMarketDataProvider,
    private readonly strategyFactory: IStrategyFactory,
    private readonly calculator = new BacktestCalculator()
  ) {}

  async execute(input: BacktestRequest): Promise<BacktestResult> {
    const validated = BacktestRequestSchema.parse(input);

    const candles = await this.marketDataProvider.getCandles({
      symbol: validated.symbol,
      period: validated.period,
      from: validated.from,
      to: validated.to,
      interval: validated.interval
    });

    if (candles.length < 50) {
      throw new Error(
        "No hay suficientes velas para ejecutar backtest. Usa un periodo mayor."
      );
    }

    const strategy = this.strategyFactory.create(
      validated.strategy,
      validated.strategyParams
    );

    const visualData = strategy.generateVisualData?.(candles);
    const signals = visualData?.signals ?? strategy.generateSignals(candles);
    let regimeByCandleIndex: Map<number, RegimeLookupResult> | undefined;
    let hmmStats:
      | { rows: number; firstTimestamp: Date; lastTimestamp: Date; timeframe?: string }
      | undefined;

    if (validated.hmmRegimeFile) {
      const provider = await HmmRegimeProvider.fromCsv(
        validated.hmmRegimeFile,
        validated.hmmTimeframe
      );
      const stats = provider.getStats();
      hmmStats = stats;
      regimeByCandleIndex = new Map<number, RegimeLookupResult>();
      candles.forEach((candle, index) => {
        regimeByCandleIndex?.set(index, provider.getRegime(candle.timestamp));
      });
    }

    const summary = this.calculator.run(candles, signals, regimeByCandleIndex ? {
      exploration: validated.hmmExploration ?? false,
      ...(validated.hmmAllowedRegimes ? { allowedRegimes: new Set(validated.hmmAllowedRegimes) } : {}),
      ...(validated.hmmMinimumRegimeConfidence !== undefined
        ? { minimumConfidence: validated.hmmMinimumRegimeConfidence }
        : {}),
      regimeByCandleIndex,
      strategyTimeframe: validated.interval,
      hmmTimeframe: validated.hmmTimeframe,
      regimeRowsLoaded: hmmStats?.rows ?? 0,
      firstRegimeTimestamp: hmmStats?.firstTimestamp,
      lastRegimeTimestamp: hmmStats?.lastTimestamp
    } : undefined);

    const request: BacktestRequest = {
      symbol: validated.symbol,
      ...(validated.period ? { period: validated.period } : {}),
      ...(validated.from ? { from: validated.from } : {}),
      ...(validated.to ? { to: validated.to } : {}),
      interval: validated.interval,
      strategy: validated.strategy,
      ...(validated.strategyParams ? { strategyParams: validated.strategyParams } : {}),
      ...(validated.hmmRegimeFile ? { hmmRegimeFile: validated.hmmRegimeFile } : {}),
      ...(validated.hmmTimeframe ? { hmmTimeframe: validated.hmmTimeframe } : {}),
      ...(validated.hmmExploration !== undefined ? { hmmExploration: validated.hmmExploration } : {}),
      ...(validated.hmmAllowedRegimes ? { hmmAllowedRegimes: validated.hmmAllowedRegimes } : {}),
      ...(validated.hmmMinimumRegimeConfidence !== undefined
        ? { hmmMinimumRegimeConfidence: validated.hmmMinimumRegimeConfidence }
        : {})
    };

    return {
      request,
      candles,
      trades: summary.trades,
      equityCurve: summary.equityCurve,
      metrics: summary.metrics,
      ...(summary.hmmDiagnostics ? { hmmDiagnostics: summary.hmmDiagnostics } : {}),
      visual: {
        strategyName: strategy.name,
        signals,
        indicatorSeries: visualData?.indicatorSeries ?? [],
        ...(visualData?.diagnostics ? { diagnostics: visualData.diagnostics } : {})
      }
    };
  }
}
