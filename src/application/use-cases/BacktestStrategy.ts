import { BacktestRequestSchema } from "../../shared/validation/backtestInput.js";
import type {
  BacktestRequest,
  BacktestResult
} from "../../domain/entities/Backtest.js";
import { BacktestCalculator } from "../../domain/services/BacktestCalculator.js";
import type { IMarketDataProvider } from "../ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../ports/IStrategyFactory.js";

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
    const summary = this.calculator.run(candles, signals);

    const request: BacktestRequest = {
      symbol: validated.symbol,
      ...(validated.period ? { period: validated.period } : {}),
      ...(validated.from ? { from: validated.from } : {}),
      ...(validated.to ? { to: validated.to } : {}),
      interval: validated.interval,
      strategy: validated.strategy,
      ...(validated.strategyParams
        ? { strategyParams: validated.strategyParams }
        : {})
    };

    return {
      request,
      candles,
      trades: summary.trades,
      equityCurve: summary.equityCurve,
      metrics: summary.metrics,
      visual: {
        strategyName: strategy.name,
        signals,
        indicatorSeries: visualData?.indicatorSeries ?? [],
        ...(visualData?.diagnostics ? { diagnostics: visualData.diagnostics } : {})
      }
    };
  }
}
