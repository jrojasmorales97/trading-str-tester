import type { ExitDecision, ExitEvaluationContext } from "../../domain/strategies/IExitManagement.js";
import type { IStopLossStrategy } from "../../domain/strategies/IStopLossStrategy.js";

export class FixedPercentStopLossStrategy implements IStopLossStrategy {
  readonly name = "fixed-pct";

  constructor(private readonly percent: number) {
    if (percent <= 0) {
      throw new Error("El stop loss fijo debe ser mayor que 0.");
    }
  }

  evaluate(context: ExitEvaluationContext): ExitDecision | null {
    const stopPrice =
      context.position.side === "long"
        ? context.position.entryPrice * (1 - this.percent / 100)
        : context.position.entryPrice * (1 + this.percent / 100);

    const isTouched =
      context.position.side === "long"
        ? context.candle.low <= stopPrice
        : context.candle.high >= stopPrice;

    if (!isTouched) {
      return null;
    }

    return {
      exitPrice: Number(stopPrice.toFixed(4)),
      exitType: "stop-loss"
    };
  }
}
