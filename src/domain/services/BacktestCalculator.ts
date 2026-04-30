import type {
  BacktestMetrics,
  EquityPoint,
  Trade
} from "../entities/Backtest.js";
import type { Candle } from "../entities/Candle.js";
import type { StrategySignal } from "../strategies/IStrategy.js";

interface Position {
  entryPrice: number;
  entryTime: Date;
}

export class BacktestCalculator {
  constructor(
    private readonly initialCapital = 1000,
    private readonly commissionRate = 0.001
  ) {}

  run(candles: Candle[], signals: StrategySignal[]): {
    trades: Trade[];
    equityCurve: EquityPoint[];
    metrics: BacktestMetrics;
  } {
    let equity = this.initialCapital;
    let position: Position | null = null;
    const trades: Trade[] = [];
    const equityCurve: EquityPoint[] = [];

    const signalMap = new Map<number, StrategySignal>();
    for (const signal of signals) {
      signalMap.set(signal.index, signal);
    }

    for (let i = 0; i < candles.length; i += 1) {
      const candle = candles[i];
      if (!candle) {
        continue;
      }

      const signal = signalMap.get(i);

      if (signal?.action === "buy" && position === null) {
        position = {
          entryPrice: candle.close,
          entryTime: candle.timestamp
        };
      }

      if (signal?.action === "sell" && position !== null) {
        const trade = this.closePosition(position, candle);
        trades.push(trade);
        equity *= 1 + trade.returnPct / 100;
        position = null;
      }

      equityCurve.push({
        timestamp: candle.timestamp,
        equity
      });
    }

    if (position !== null && candles.length > 0) {
      const lastCandle = candles[candles.length - 1];
      if (!lastCandle) {
        throw new Error("No se pudo cerrar la posicion por falta de vela final.");
      }

      const trade = this.closePosition(position, lastCandle);
      trades.push(trade);
      equity *= 1 + trade.returnPct / 100;
      equityCurve[equityCurve.length - 1] = {
        timestamp: lastCandle.timestamp,
        equity
      };
    }

    const metrics = this.calculateMetrics(trades, equity, equityCurve);

    return {
      trades,
      equityCurve,
      metrics
    };
  }

  private closePosition(position: Position, candle: Candle): Trade {
    const grossReturn = candle.close / position.entryPrice - 1;
    const netReturn = grossReturn - this.commissionRate * 2;

    return {
      entryTime: position.entryTime,
      exitTime: candle.timestamp,
      entryPrice: position.entryPrice,
      exitPrice: candle.close,
      returnPct: Number((netReturn * 100).toFixed(4))
    };
  }

  private calculateMetrics(
    trades: Trade[],
    finalCapital: number,
    equityCurve: EquityPoint[]
  ): BacktestMetrics {
    const wins = trades.filter((trade) => trade.returnPct > 0);
    const losses = trades.filter((trade) => trade.returnPct <= 0);

    const grossProfit = wins.reduce((acc, trade) => acc + trade.returnPct, 0);
    const grossLossAbs = Math.abs(
      losses.reduce((acc, trade) => acc + trade.returnPct, 0)
    );

    return {
      initialCapital: this.initialCapital,
      finalCapital: Number(finalCapital.toFixed(2)),
      totalReturnPct: Number(
        (((finalCapital - this.initialCapital) / this.initialCapital) * 100).toFixed(
          2
        )
      ),
      winRatePct:
        trades.length === 0
          ? 0
          : Number(((wins.length / trades.length) * 100).toFixed(2)),
      maxDrawdownPct: this.computeMaxDrawdownPct(equityCurve),
      profitFactor:
        grossLossAbs === 0
          ? Number(grossProfit.toFixed(2))
          : Number((grossProfit / grossLossAbs).toFixed(2)),
      totalTrades: trades.length
    };
  }

  private computeMaxDrawdownPct(equityCurve: EquityPoint[]): number {
    if (equityCurve.length === 0) {
      return 0;
    }

    const firstPoint = equityCurve[0];
    if (!firstPoint) {
      return 0;
    }

    let peak = firstPoint.equity;
    let maxDrawdown = 0;

    for (const point of equityCurve) {
      if (point.equity > peak) {
        peak = point.equity;
      }
      const drawdown = ((peak - point.equity) / peak) * 100;
      if (drawdown > maxDrawdown) {
        maxDrawdown = drawdown;
      }
    }

    return Number(maxDrawdown.toFixed(2));
  }
}
