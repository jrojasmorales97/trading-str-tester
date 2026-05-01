import type {
  BacktestMetrics,
  EquityPoint,
  Trade
} from "../entities/Backtest.js";
import type { Candle } from "../entities/Candle.js";
import type {
  ExitDecision,
  ExitEvaluationContext
} from "../strategies/IExitManagement.js";
import type { IStopLossStrategy } from "../strategies/IStopLossStrategy.js";
import type { ITakeProfitStrategy } from "../strategies/ITakeProfitStrategy.js";
import type { PositionSide, StrategySignal } from "../strategies/IStrategy.js";

interface Position {
  side: PositionSide;
  entryPrice: number;
  entryTime: Date;
  entryIndex: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
}

export class BacktestCalculator {
  constructor(
    private readonly initialCapital = 1000,
    private readonly commissionRate = 0.001
  ) {}

  run(
    candles: Candle[],
    signals: StrategySignal[],
    stopLossStrategy?: IStopLossStrategy,
    takeProfitStrategy?: ITakeProfitStrategy
  ): {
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
      let closedInCurrentCandle = false;

      if (position !== null && i > position.entryIndex) {
        const exitDecision = this.evaluateExitDecision(
          position,
          candle,
          signal,
          stopLossStrategy,
          takeProfitStrategy
        );

        if (exitDecision !== null) {
          const trade = this.closePosition(position, candle, exitDecision);
          trades.push(trade);
          equity *= 1 + trade.returnPct / 100;
          position = null;
          closedInCurrentCandle = true;
        }
      }

      if (!closedInCurrentCandle && position === null && this.shouldOpenLong(signal)) {
        position = {
          side: "long",
          entryPrice: signal?.entryPrice ?? candle.close,
          entryTime: candle.timestamp,
          entryIndex: i,
          stopLossPrice: signal?.stopLossPrice,
          takeProfitPrice: signal?.takeProfitPrice
        };
      }

      if (!closedInCurrentCandle && position === null && this.shouldOpenShort(signal)) {
        position = {
          side: "short",
          entryPrice: signal?.entryPrice ?? candle.close,
          entryTime: candle.timestamp,
          entryIndex: i,
          stopLossPrice: signal?.stopLossPrice,
          takeProfitPrice: signal?.takeProfitPrice
        };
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

      const trade = this.closePosition(position, lastCandle, {
        exitPrice: lastCandle.close,
        exitType: "end-of-backtest"
      });
      trades.push(trade);
      equity *= 1 + trade.returnPct / 100;
      equityCurve[equityCurve.length - 1] = {
        timestamp: lastCandle.timestamp,
        equity
      };
    }

    const metrics = this.calculateMetrics(trades, equity, equityCurve, candles);

    return {
      trades,
      equityCurve,
      metrics
    };
  }

  private evaluateExitDecision(
    position: Position,
    candle: Candle,
    signal: StrategySignal | undefined,
    stopLossStrategy?: IStopLossStrategy,
    takeProfitStrategy?: ITakeProfitStrategy
  ): ExitDecision | null {
    const context: ExitEvaluationContext = {
      position: {
        side: position.side,
        entryPrice: position.entryPrice,
        entryTime: position.entryTime
      },
      candle
    };

    const signalExitPrice = signal?.entryPrice ?? candle.close;

    const fixedStopLossExit = this.evaluateFixedStopLoss(position, candle);
    if (fixedStopLossExit !== null) {
      return fixedStopLossExit;
    }

    const fixedTakeProfitExit = this.evaluateFixedTakeProfit(position, candle);
    if (fixedTakeProfitExit !== null) {
      return fixedTakeProfitExit;
    }

    const stopLossExit = stopLossStrategy?.evaluate(context) ?? null;
    if (stopLossExit !== null) {
      return stopLossExit;
    }

    const takeProfitExit = takeProfitStrategy?.evaluate(context) ?? null;
    if (takeProfitExit !== null) {
      return takeProfitExit;
    }

    if (
      (position.side === "long" && signal?.action === "sell") ||
      (position.side === "short" && signal?.action === "buy")
    ) {
      return {
        exitPrice: signalExitPrice,
        exitType: "signal"
      };
    }

    return null;
  }

  private closePosition(
    position: Position,
    candle: Candle,
    exitDecision: ExitDecision
  ): Trade {
    const grossReturn =
      position.side === "long"
        ? exitDecision.exitPrice / position.entryPrice - 1
        : position.entryPrice / exitDecision.exitPrice - 1;
    const netReturn = grossReturn - this.commissionRate * 2;

    return {
      side: position.side,
      entryTime: position.entryTime,
      exitTime: candle.timestamp,
      entryPrice: position.entryPrice,
      exitPrice: exitDecision.exitPrice,
      returnPct: Number((netReturn * 100).toFixed(4)),
      exitType: exitDecision.exitType
    };
  }

  private shouldOpenLong(signal: StrategySignal | undefined): boolean {
    if (!signal) {
      return false;
    }

    if (signal.entrySide) {
      return signal.entrySide === "long" && signal.action === "buy";
    }

    return signal.action === "buy";
  }

  private shouldOpenShort(signal: StrategySignal | undefined): boolean {
    if (!signal || !signal.entrySide) {
      return false;
    }

    return signal.entrySide === "short" && signal.action === "sell";
  }

  private evaluateFixedStopLoss(position: Position, candle: Candle): ExitDecision | null {
    if (position.stopLossPrice === undefined) {
      return null;
    }

    const touched =
      position.side === "long"
        ? candle.low <= position.stopLossPrice
        : candle.high >= position.stopLossPrice;

    if (!touched) {
      return null;
    }

    return {
      exitPrice: Number(position.stopLossPrice.toFixed(4)),
      exitType: "stop-loss"
    };
  }

  private evaluateFixedTakeProfit(position: Position, candle: Candle): ExitDecision | null {
    if (position.takeProfitPrice === undefined) {
      return null;
    }

    const touched =
      position.side === "long"
        ? candle.high >= position.takeProfitPrice
        : candle.low <= position.takeProfitPrice;

    if (!touched) {
      return null;
    }

    return {
      exitPrice: Number(position.takeProfitPrice.toFixed(4)),
      exitType: "take-profit"
    };
  }

  private calculateMetrics(
    trades: Trade[],
    finalCapital: number,
    equityCurve: EquityPoint[],
    candles: Candle[]
  ): BacktestMetrics {
    const wins = trades.filter((t) => t.returnPct > 0);
    const losses = trades.filter((t) => t.returnPct <= 0);

    const grossProfit = wins.reduce((acc, t) => acc + t.returnPct, 0);
    const grossLossAbs = Math.abs(
      losses.reduce((acc, t) => acc + t.returnPct, 0)
    );

    const maxDrawdownPct = this.computeMaxDrawdownPct(equityCurve);

    const totalReturnPct = Number(
      (((finalCapital - this.initialCapital) / this.initialCapital) * 100).toFixed(2)
    );

    const winRatePct =
      trades.length === 0
        ? 0
        : Number(((wins.length / trades.length) * 100).toFixed(2));

    const profitFactor =
      grossLossAbs === 0
        ? Number(grossProfit.toFixed(2))
        : Number((grossProfit / grossLossAbs).toFixed(2));

    const { avgWinPct, avgLossPct, bestTradePct, worstTradePct } =
      this.computeTradeStats(wins, losses);

    const { expectancyPct, payoffRatio, kellyCriterionPct } =
      this.computeEdgeMetrics(wins, losses, trades.length);

    const { volatilityPct, sharpeRatio, sortinoRatio, varPct95 } =
      this.computeRiskMetrics(equityCurve, candles);

    const cagrPct = this.computeCAGR(candles, finalCapital);

    const returnToDrawdown =
      maxDrawdownPct === 0
        ? 0
        : Number((totalReturnPct / maxDrawdownPct).toFixed(2));

    const buyAndHoldReturnPct = this.computeBuyAndHold(candles);

    const maxDrawdownDurationCandles =
      this.computeMaxDrawdownDuration(equityCurve);

    const { maxConsecutiveWins, maxConsecutiveLosses } =
      this.computeConsecutiveStreaks(trades);

    const commissionRatePct = Number((this.commissionRate * 100).toFixed(4));
    const totalCommissionPct = Number(
      (trades.length * 2 * this.commissionRate * 100).toFixed(4)
    );

    return {
      initialCapital: this.initialCapital,
      finalCapital: Number(finalCapital.toFixed(2)),
      totalReturnPct,
      cagrPct,
      returnToDrawdown,
      maxDrawdownPct,
      maxDrawdownDurationCandles,
      volatilityPct,
      sharpeRatio,
      sortinoRatio,
      varPct95,
      totalTrades: trades.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRatePct,
      avgWinPct,
      avgLossPct,
      bestTradePct,
      worstTradePct,
      profitFactor,
      expectancyPct,
      payoffRatio,
      kellyCriterionPct,
      commissionRatePct,
      totalCommissionPct,
      buyAndHoldReturnPct,
      maxConsecutiveWins,
      maxConsecutiveLosses
    };
  }

  private computeTradeStats(
    wins: Trade[],
    losses: Trade[]
  ): {
    avgWinPct: number;
    avgLossPct: number;
    bestTradePct: number;
    worstTradePct: number;
  } {
    const allTrades = [...wins, ...losses];
    if (allTrades.length === 0) {
      return { avgWinPct: 0, avgLossPct: 0, bestTradePct: 0, worstTradePct: 0 };
    }

    const avgWinPct =
      wins.length === 0
        ? 0
        : Number(
            (wins.reduce((acc, t) => acc + t.returnPct, 0) / wins.length).toFixed(4)
          );

    const avgLossPct =
      losses.length === 0
        ? 0
        : Number(
            (losses.reduce((acc, t) => acc + t.returnPct, 0) / losses.length).toFixed(4)
          );

    const bestTradePct = Number(
      Math.max(...allTrades.map((t) => t.returnPct)).toFixed(4)
    );
    const worstTradePct = Number(
      Math.min(...allTrades.map((t) => t.returnPct)).toFixed(4)
    );

    return { avgWinPct, avgLossPct, bestTradePct, worstTradePct };
  }

  private computeEdgeMetrics(
    wins: Trade[],
    losses: Trade[],
    totalTrades: number
  ): {
    expectancyPct: number;
    payoffRatio: number;
    kellyCriterionPct: number;
  } {
    if (totalTrades === 0) {
      return { expectancyPct: 0, payoffRatio: 0, kellyCriterionPct: 0 };
    }

    const winRate = wins.length / totalTrades;
    const lossRate = losses.length / totalTrades;

    const avgWin =
      wins.length === 0
        ? 0
        : wins.reduce((acc, t) => acc + t.returnPct, 0) / wins.length;

    const avgLossAbs =
      losses.length === 0
        ? 0
        : Math.abs(
            losses.reduce((acc, t) => acc + t.returnPct, 0) / losses.length
          );

    const expectancyPct = Number(
      (winRate * avgWin - lossRate * avgLossAbs).toFixed(4)
    );

    const payoffRatio =
      avgLossAbs === 0
        ? 0
        : Number((avgWin / avgLossAbs).toFixed(2));

    const kellyCriterionPct =
      payoffRatio === 0
        ? 0
        : Number(
            (Math.max(0, winRate - lossRate / payoffRatio) * 100).toFixed(2)
          );

    return { expectancyPct, payoffRatio, kellyCriterionPct };
  }

  private computeRiskMetrics(
    equityCurve: EquityPoint[],
    candles: Candle[]
  ): {
    volatilityPct: number;
    sharpeRatio: number;
    sortinoRatio: number;
    varPct95: number;
  } {
    const zero = { volatilityPct: 0, sharpeRatio: 0, sortinoRatio: 0, varPct95: 0 };

    if (equityCurve.length < 2) {
      return zero;
    }

    const returns: number[] = [];
    for (let i = 1; i < equityCurve.length; i += 1) {
      const prev = equityCurve[i - 1];
      const curr = equityCurve[i];
      if (prev && curr && prev.equity > 0) {
        returns.push((curr.equity - prev.equity) / prev.equity);
      }
    }

    if (returns.length < 2) {
      return zero;
    }

    const firstTs = candles[0]?.timestamp.getTime() ?? 0;
    const lastTs = candles[candles.length - 1]?.timestamp.getTime() ?? 0;
    const spanMs = lastTs - firstTs;
    const avgCandleMs = spanMs > 0 ? spanMs / (candles.length - 1) : 86400000;
    const avgDaysPerCandle = avgCandleMs / 86400000;
    const annFactor = Math.max(1, 365.25 / avgDaysPerCandle);

    const n = returns.length;
    const mean = returns.reduce((acc, r) => acc + r, 0) / n;
    const variance = returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / n;
    const stdDev = Math.sqrt(variance);

    const annMean = mean * annFactor;
    const annStdDev = stdDev * Math.sqrt(annFactor);

    const volatilityPct = Number((annStdDev * 100).toFixed(2));
    const sharpeRatio =
      annStdDev === 0 ? 0 : Number((annMean / annStdDev).toFixed(2));

    const downsideReturns = returns.filter((r) => r < 0);
    let sortinoRatio = 0;
    if (downsideReturns.length > 0) {
      const downsideVar = downsideReturns.reduce((acc, r) => acc + r ** 2, 0) / n;
      const annDownsideStdDev = Math.sqrt(downsideVar) * Math.sqrt(annFactor);
      sortinoRatio =
        annDownsideStdDev === 0
          ? 0
          : Number((annMean / annDownsideStdDev).toFixed(2));
    }

    const sorted = [...returns].sort((a, b) => a - b);
    const percentilePos = (sorted.length - 1) * 0.05;
    const lowIndex = Math.floor(percentilePos);
    const highIndex = Math.ceil(percentilePos);
    const lowValue = sorted[lowIndex] ?? sorted[0] ?? 0;
    const highValue = sorted[highIndex] ?? lowValue;
    const weight = percentilePos - lowIndex;
    const varReturn = lowValue + (highValue - lowValue) * weight;
    const varPct95 = Number((varReturn * 100).toFixed(4));

    return { volatilityPct, sharpeRatio, sortinoRatio, varPct95 };
  }

  private computeCAGR(candles: Candle[], finalCapital: number): number {
    if (candles.length < 2 || this.initialCapital <= 0) {
      return 0;
    }

    const firstTs = candles[0]?.timestamp.getTime() ?? 0;
    const lastTs = candles[candles.length - 1]?.timestamp.getTime() ?? 0;
    const years = (lastTs - firstTs) / (365.25 * 24 * 3600 * 1000);

    if (years <= 0) {
      return 0;
    }

    const cagr = (Math.pow(finalCapital / this.initialCapital, 1 / years) - 1) * 100;
    return Number(cagr.toFixed(2));
  }

  private computeBuyAndHold(candles: Candle[]): number {
    if (candles.length < 2) {
      return 0;
    }

    const firstClose = candles[0]?.close ?? 0;
    const lastClose = candles[candles.length - 1]?.close ?? 0;

    if (firstClose === 0) {
      return 0;
    }

    return Number(((lastClose / firstClose - 1) * 100).toFixed(2));
  }

  private computeMaxDrawdownDuration(equityCurve: EquityPoint[]): number {
    if (equityCurve.length === 0) {
      return 0;
    }

    const firstPoint = equityCurve[0];
    if (!firstPoint) {
      return 0;
    }

    let peak = firstPoint.equity;
    let currentDuration = 0;
    let maxDuration = 0;

    for (const point of equityCurve) {
      if (point.equity >= peak) {
        peak = point.equity;
        currentDuration = 0;
      } else {
        currentDuration += 1;
        if (currentDuration > maxDuration) {
          maxDuration = currentDuration;
        }
      }
    }

    return maxDuration;
  }

  private computeConsecutiveStreaks(trades: Trade[]): {
    maxConsecutiveWins: number;
    maxConsecutiveLosses: number;
  } {
    if (trades.length === 0) {
      return { maxConsecutiveWins: 0, maxConsecutiveLosses: 0 };
    }

    let maxWins = 0;
    let maxLosses = 0;
    let curWins = 0;
    let curLosses = 0;

    for (const trade of trades) {
      if (trade.returnPct > 0) {
        curWins += 1;
        curLosses = 0;
        if (curWins > maxWins) {
          maxWins = curWins;
        }
      } else {
        curLosses += 1;
        curWins = 0;
        if (curLosses > maxLosses) {
          maxLosses = curLosses;
        }
      }
    }

    return { maxConsecutiveWins: maxWins, maxConsecutiveLosses: maxLosses };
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
