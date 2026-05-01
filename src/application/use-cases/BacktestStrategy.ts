import { BacktestRequestSchema } from "../../shared/validation/backtestInput.js";
import type {
  BacktestRequest,
  BacktestResult
} from "../../domain/entities/Backtest.js";
import { BacktestCalculator } from "../../domain/services/BacktestCalculator.js";
import type { IMarketDataProvider } from "../ports/IMarketDataProvider.js";
import type { IStopLossStrategyFactory } from "../ports/IStopLossStrategyFactory.js";
import type { IStrategyFactory } from "../ports/IStrategyFactory.js";
import type { ITakeProfitStrategyFactory } from "../ports/ITakeProfitStrategyFactory.js";

export class BacktestStrategyUseCase {
  constructor(
    private readonly marketDataProvider: IMarketDataProvider,
    private readonly strategyFactory: IStrategyFactory,
    private readonly stopLossStrategyFactory?: IStopLossStrategyFactory,
    private readonly takeProfitStrategyFactory?: ITakeProfitStrategyFactory,
    private readonly calculator = new BacktestCalculator()
  ) {}

  async execute(input: BacktestRequest): Promise<BacktestResult> {
    const validated = BacktestRequestSchema.parse(input);

    const candles = await this.marketDataProvider.getCandles({
      symbol: validated.symbol,
      period: validated.period,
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
    const stopLossStrategy =
      validated.stopLossStrategy && this.stopLossStrategyFactory
        ? this.stopLossStrategyFactory.create(
            validated.stopLossStrategy,
            validated.stopLossParams
          )
        : undefined;
    const takeProfitStrategy =
      validated.takeProfitStrategy && this.takeProfitStrategyFactory
        ? this.takeProfitStrategyFactory.create(
            validated.takeProfitStrategy,
            validated.takeProfitParams
          )
        : undefined;

    const visualData = strategy.generateVisualData?.(candles);
    const signals = visualData?.signals ?? strategy.generateSignals(candles);
    const summary = this.calculator.run(
      candles,
      signals,
      stopLossStrategy,
      takeProfitStrategy
    );

    const request: BacktestRequest = {
      symbol: validated.symbol,
      period: validated.period,
      interval: validated.interval,
      strategy: validated.strategy,
      ...(validated.strategyParams
        ? { strategyParams: validated.strategyParams }
        : {}),
      ...(validated.stopLossStrategy
        ? { stopLossStrategy: validated.stopLossStrategy }
        : {}),
      ...(validated.stopLossParams
        ? { stopLossParams: validated.stopLossParams }
        : {}),
      ...(validated.takeProfitStrategy
        ? { takeProfitStrategy: validated.takeProfitStrategy }
        : {}),
      ...(validated.takeProfitParams
        ? { takeProfitParams: validated.takeProfitParams }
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
        indicatorSeries: visualData?.indicatorSeries ?? []
      }
    };
  }
}
