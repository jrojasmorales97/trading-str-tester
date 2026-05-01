import type { ExitDecision, ExitEvaluationContext } from "../../domain/strategies/IExitManagement.js";
import type { ITakeProfitStrategy } from "../../domain/strategies/ITakeProfitStrategy.js";

export class FixedPercentTakeProfitStrategy implements ITakeProfitStrategy {
  readonly name = "fixed-pct";

  constructor(private readonly percent: number) {
    if (percent <= 0) {
      throw new Error("El take profit fijo debe ser mayor que 0.");
    }
  }

  evaluate(context: ExitEvaluationContext): ExitDecision | null {
    const targetPrice =
      context.position.side === "long"
        ? context.position.entryPrice * (1 + this.percent / 100)
        : context.position.entryPrice * (1 - this.percent / 100);

    const isTouched =
      context.position.side === "long"
        ? context.candle.high >= targetPrice
        : context.candle.low <= targetPrice;

    if (!isTouched) {
      return null;
    }

    return {
      exitPrice: Number(targetPrice.toFixed(4)),
      exitType: "take-profit"
    };
  }
}
