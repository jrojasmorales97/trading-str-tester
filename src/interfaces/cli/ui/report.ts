import chalk from "chalk";
import type { BacktestResult } from "../../../domain/entities/Backtest.js";
import {
  divider,
  sectionHeader,
  row,
  ok,
  warn,
  error as cyberError,
  dim,
  accent
} from "./theme.js";

interface DistributionStats {
  median: number;
  stdDev: number;
  skewness: number;
  kurtosis: number;
  p05: number;
}

interface CostBreakdown {
  grossPnlAmount: number;
  netPnlAmount: number;
  feesAmount: number;
  grossPnlPct: number;
  netPnlPct: number;
  feesPctGrossPnl: number | null;
  costImpactPctEquity: number;
}

interface BucketCounts {
  above: number;
  below: number;
  neutral: number;
  total: number;
}

// ── Formatting helpers ────────────────────────────────────────────────────────

function fmtPct(v: number, decimals = 2): string {
  return (v >= 0 ? "+" : "") + v.toFixed(decimals) + "%";
}

function fmtPctNoSign(v: number, decimals = 2): string {
  return v.toFixed(decimals) + "%";
}

function fmtNum(v: number, decimals = 2): string {
  return v.toFixed(decimals);
}

function fmtMoney(v: number): string {
  return `${dim("$")}${chalk.bold.white(v.toFixed(2))}`;
}

function fmtDurationDays(days: number): string {
  if (days <= 0) {
    return dim("n/a");
  }
  if (days >= 14) {
    return `${fmtNum(days / 7, 2)} ${dim("weeks")}`;
  }
  return `${fmtNum(days, 2)} ${dim("days")}`;
}

function formatExitStrategyConfig(
  name?: string,
  params?: Record<string, number>
): string {
  if (!name) {
    return dim("none");
  }

  const paramsStr =
    params && Object.keys(params).length > 0
      ? Object.entries(params)
          .map(([key, value]) => `${dim(key + "=")}${chalk.white(String(value))}`)
          .join("  ")
      : dim("(defaults)");

  return `${accent(name)}  ${paramsStr}`;
}

// ── Math helpers ──────────────────────────────────────────────────────────────

function mean(values: number[]): number {
  return values.length === 0
    ? 0
    : values.reduce((acc, v) => acc + v, 0) / values.length;
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) {
    return 0;
  }

  const avg = mean(values);
  const variance =
    values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function quantile(values: number[], q: number): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);

  if (lo === hi) {
    return sorted[lo] ?? 0;
  }

  const loVal = sorted[lo] ?? 0;
  const hiVal = sorted[hi] ?? loVal;
  const weight = idx - lo;
  return loVal + (hiVal - loVal) * weight;
}

function skewness(values: number[]): number {
  if (values.length < 3) {
    return 0;
  }

  const avg = mean(values);
  const sd = standardDeviation(values);
  if (sd === 0) {
    return 0;
  }

  return values.reduce((acc, v) => acc + ((v - avg) / sd) ** 3, 0) / values.length;
}

function kurtosis(values: number[]): number {
  if (values.length < 4) {
    return 0;
  }

  const avg = mean(values);
  const sd = standardDeviation(values);
  if (sd === 0) {
    return 0;
  }

  return (
    values.reduce((acc, v) => acc + ((v - avg) / sd) ** 4, 0) / values.length - 3
  );
}

function buildDistribution(values: number[]): DistributionStats {
  return {
    median: quantile(values, 0.5),
    stdDev: standardDeviation(values),
    skewness: skewness(values),
    kurtosis: kurtosis(values),
    p05: quantile(values, 0.05)
  };
}

function clamp01(v: number): number {
  if (v < 0) {
    return 0;
  }
  if (v > 1) {
    return 1;
  }
  return v;
}

function unitScore(value: number, bad: number, good: number): number {
  if (good === bad) {
    return 0;
  }
  return clamp01((value - bad) / (good - bad)) * 100;
}

function computeCostBreakdown(
  trades: BacktestResult["trades"],
  initialCapital: number,
  commissionRatePct: number,
  finalCapital: number
): CostBreakdown {
  let equityBefore = initialCapital;
  const commissionRate = commissionRatePct / 100;
  let grossPnlAmount = 0;
  let netPnlAmount = 0;
  let feesAmount = 0;

  for (const trade of trades) {
    const grossReturn =
      trade.side === "short"
        ? trade.entryPrice / trade.exitPrice - 1
        : trade.exitPrice / trade.entryPrice - 1;
    const netReturn = trade.returnPct / 100;

    const grossTradePnl = equityBefore * grossReturn;
    const netTradePnl = equityBefore * netReturn;
    const fees = equityBefore * commissionRate * 2;

    grossPnlAmount += grossTradePnl;
    netPnlAmount += netTradePnl;
    feesAmount += fees;

    equityBefore += netTradePnl;
  }

  const grossPnlPct = (grossPnlAmount / initialCapital) * 100;
  const netPnlPct = (netPnlAmount / initialCapital) * 100;

  const feesPctGrossPnl =
    grossPnlAmount > 0
      ? Number(((feesAmount / grossPnlAmount) * 100).toFixed(4))
      : null;

  return {
    grossPnlAmount: Number(grossPnlAmount.toFixed(4)),
    netPnlAmount: Number(netPnlAmount.toFixed(4)),
    feesAmount: Number(feesAmount.toFixed(4)),
    grossPnlPct: Number(grossPnlPct.toFixed(4)),
    netPnlPct: Number(netPnlPct.toFixed(4)),
    feesPctGrossPnl,
    costImpactPctEquity:
      finalCapital <= 0 ? 0 : Number(((feesAmount / finalCapital) * 100).toFixed(4))
  };
}

function computeDailyReturns(equityCurve: BacktestResult["equityCurve"]): number[] {
  const dayClose = new Map<string, number>();
  for (const point of equityCurve) {
    const day = point.timestamp.toISOString().slice(0, 10);
    dayClose.set(day, point.equity);
  }

  const dailyEquity = [...dayClose.values()];
  const returns: number[] = [];

  for (let i = 1; i < dailyEquity.length; i += 1) {
    const prev = dailyEquity[i - 1] ?? 0;
    const curr = dailyEquity[i] ?? 0;
    if (prev > 0) {
      returns.push(((curr - prev) / prev) * 100);
    }
  }

  return returns;
}

function computeBucketCounts(values: number[], thresholdPct: number): BucketCounts {
  const above = values.filter((v) => v > thresholdPct).length;
  const below = values.filter((v) => v < -thresholdPct).length;
  const total = values.length;
  const neutral = Math.max(0, total - above - below);

  return { above, below, neutral, total };
}

function pctFromCount(count: number, total: number): number {
  if (total === 0) {
    return 0;
  }
  return Number(((count / total) * 100).toFixed(2));
}

function computeMaxIntradayDrawdownPct(equityCurve: BacktestResult["equityCurve"]): number {
  const byDay = new Map<string, number[]>();
  for (const point of equityCurve) {
    const day = point.timestamp.toISOString().slice(0, 10);
    const list = byDay.get(day) ?? [];
    list.push(point.equity);
    byDay.set(day, list);
  }

  let maxDd = 0;
  for (const values of byDay.values()) {
    let peak = values[0] ?? 0;
    for (const v of values) {
      if (v > peak) {
        peak = v;
      }
      if (peak > 0) {
        const dd = ((peak - v) / peak) * 100;
        if (dd > maxDd) {
          maxDd = dd;
        }
      }
    }
  }

  return Number(maxDd.toFixed(4));
}

function computeRecoveryTimesDays(equityCurve: BacktestResult["equityCurve"]): number[] {
  if (equityCurve.length < 2) {
    return [];
  }

  const durations: number[] = [];
  let peak = equityCurve[0]?.equity ?? 0;
  let peakTime = equityCurve[0]?.timestamp.getTime() ?? 0;
  let inDrawdown = false;

  for (const point of equityCurve) {
    if (point.equity >= peak) {
      if (inDrawdown) {
        const days = (point.timestamp.getTime() - peakTime) / (24 * 3600 * 1000);
        if (days > 0) {
          durations.push(days);
        }
      }
      peak = point.equity;
      peakTime = point.timestamp.getTime();
      inDrawdown = false;
    } else {
      inDrawdown = true;
    }
  }

  return durations;
}

function computeSmoothness(equityCurve: BacktestResult["equityCurve"]): number {
  if (equityCurve.length < 3) {
    return 0;
  }

  const y = equityCurve.map((p) => Math.log(Math.max(1e-9, p.equity)));
  const n = y.length;
  const xMean = (n - 1) / 2;
  const yMean = mean(y);

  let num = 0;
  let denX = 0;
  let denY = 0;

  for (let i = 0; i < n; i += 1) {
    const dx = i - xMean;
    const dy = (y[i] ?? yMean) - yMean;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  if (denX === 0 || denY === 0) {
    return 0;
  }

  const r = num / Math.sqrt(denX * denY);
  return Number((r * r).toFixed(4));
}

function validateConsistency(input: {
  metrics: BacktestResult["metrics"];
  equityCurve: BacktestResult["equityCurve"];
  cost: CostBreakdown;
}): void {
  const { metrics, equityCurve, cost } = input;
  const issues: string[] = [];

  const impliedNetPnlAmount = metrics.finalCapital - metrics.initialCapital;
  const impliedReturnPct =
    metrics.initialCapital === 0
      ? 0
      : (impliedNetPnlAmount / metrics.initialCapital) * 100;

  const finalFromCost = metrics.initialCapital + cost.netPnlAmount;
  if (Math.abs(finalFromCost - metrics.finalCapital) > 0.75) {
    issues.push("final_equity_vs_net_pnl");
  }

  if (Math.abs(impliedReturnPct - metrics.totalReturnPct) > 0.25) {
    issues.push("return_vs_equity");
  }

  if (Math.abs(cost.grossPnlAmount - (cost.netPnlAmount + cost.feesAmount)) > 0.75) {
    issues.push("gross_net_fees_identity");
  }

  const expectedCostImpact =
    metrics.finalCapital <= 0 ? 0 : (cost.feesAmount / metrics.finalCapital) * 100;
  if (Math.abs(expectedCostImpact - cost.costImpactPctEquity) > 0.01) {
    issues.push("cost_impact_definition");
  }

  if (equityCurve.length > 0) {
    const lastEquity = equityCurve[equityCurve.length - 1]?.equity ?? 0;
    if (Math.abs(lastEquity - metrics.finalCapital) > 0.75) {
      issues.push("equity_curve_terminal_value");
    }
  }

  if (!Number.isFinite(metrics.sharpeRatio) || !Number.isFinite(metrics.sortinoRatio)) {
    issues.push("invalid_risk_ratios");
  }

  if (issues.length > 0) {
    throw new Error(`Reporte inconsistente: ${issues.join(", ")}`);
  }
}

// ── Color helpers ─────────────────────────────────────────────────────────────

function colorReturn(v: number): string {
  const s = fmtPct(v);
  if (v > 10) return ok(s);
  if (v > 0) return chalk.greenBright(s);
  if (v > -10) return warn(s);
  return cyberError(s);
}

function colorWinRate(v: number): string {
  const s = fmtPctNoSign(v, 2);
  if (v >= 60) return ok(s);
  if (v >= 45) return warn(s);
  return cyberError(s);
}

function colorDrawdown(v: number): string {
  const s = fmtPctNoSign(v, 2);
  if (v < 10) return ok(s);
  if (v < 25) return warn(s);
  return cyberError(s);
}

function colorProfitFactor(v: number): string {
  const s = fmtNum(v);
  if (v >= 2) return ok(s);
  if (v >= 1) return warn(s);
  return cyberError(s);
}

function colorRatio(v: number): string {
  const s = fmtNum(v);
  if (v >= 1.5) return ok(s);
  if (v >= 0.5) return warn(s);
  return cyberError(s);
}

function colorAlpha(v: number): string {
  const s = fmtPct(v);
  if (v > 0) return ok(s);
  if (v === 0) return warn(s);
  return cyberError(s);
}

function colorExpectancyPct(v: number): string {
  const s = fmtPct(v, 4);
  if (v > 0) return ok(s);
  if (v === 0) return warn(s);
  return cyberError(s);
}

function colorExpectancyR(v: number): string {
  const s = fmtNum(v, 2) + "R";
  if (v > 0) return ok(s);
  if (v === 0) return warn(s);
  return cyberError(s);
}

function scoreBar(score0to100: number): string {
  const W = 16;
  const clamped = Math.max(0, Math.min(100, score0to100));
  const filled = Math.round((clamped / 100) * W);
  const bar = "█".repeat(filled) + dim("░".repeat(W - filled));
  return clamped >= 60 ? chalk.greenBright(bar) : warn(bar);
}

// ── Main report ───────────────────────────────────────────────────────────────

export function printBacktestReport(result: BacktestResult): void {
  const { request, metrics, candles, trades, equityCurve } = result;

  const firstCandle = candles[0];
  const lastCandle = candles[candles.length - 1];
  const dataRange =
    firstCandle && lastCandle
      ? `${firstCandle.timestamp.toISOString().slice(0, 10)}  ${dim("→")}  ${lastCandle.timestamp.toISOString().slice(0, 10)}`
      : dim("n/a");

  const paramsStr =
    request.strategyParams && Object.keys(request.strategyParams).length > 0
      ? Object.entries(request.strategyParams)
          .map(([k, v]) => `${dim(k + "=")}${chalk.white(String(v))}`)
          .join("  ")
      : dim("(defaults)");
  const stopLossConfig = formatExitStrategyConfig(
    request.stopLossStrategy,
    request.stopLossParams
  );
  const takeProfitConfig = formatExitStrategyConfig(
    request.takeProfitStrategy,
    request.takeProfitParams
  );

  const runDate = new Date().toISOString().slice(0, 10);

  const totalSpanMs =
    firstCandle && lastCandle
      ? Math.max(0, lastCandle.timestamp.getTime() - firstCandle.timestamp.getTime())
      : 0;
  const years = totalSpanMs / (365.25 * 24 * 3600 * 1000);
  const isShortPeriod = years > 0 && years < 0.25;

  const tradeReturns = trades.map((t) => t.returnPct);
  const tradeDist = buildDistribution(tradeReturns);
  const signalExitCount = trades.filter((trade) => trade.exitType === "signal").length;
  const stopLossExitCount = trades.filter((trade) => trade.exitType === "stop-loss").length;
  const takeProfitExitCount = trades.filter((trade) => trade.exitType === "take-profit").length;
  const endOfBacktestExitCount = trades.filter(
    (trade) => trade.exitType === "end-of-backtest"
  ).length;

  const avgTradeDurationDays =
    trades.length === 0
      ? 0
      : trades.reduce(
          (acc, t) => acc + (t.exitTime.getTime() - t.entryTime.getTime()),
          0
        ) /
        trades.length /
        (24 * 3600 * 1000);

  const avgLossAbs = Math.abs(metrics.avgLossPct);
  const riskRewardRatio =
    avgLossAbs === 0 ? 0 : Number((metrics.avgWinPct / avgLossAbs).toFixed(2));
  const expectancyR =
    avgLossAbs === 0 ? 0 : Number((metrics.expectancyPct / avgLossAbs).toFixed(2));

  const cost = computeCostBreakdown(trades, metrics.initialCapital, metrics.commissionRatePct, metrics.finalCapital);

  const benchmarkCagrPct =
    years <= 0 || !firstCandle || !lastCandle || firstCandle.close <= 0
      ? 0
      : Number(
          ((Math.pow(lastCandle.close / firstCandle.close, 1 / years) - 1) * 100).toFixed(2)
        );
  const excessReturnPct = Number((metrics.totalReturnPct - metrics.buyAndHoldReturnPct).toFixed(2));
  const alphaPct =
    isShortPeriod ? 0 : Number((metrics.cagrPct - benchmarkCagrPct).toFixed(2));

  const dailyReturns = computeDailyReturns(equityCurve);
  const dailyDist = buildDistribution(dailyReturns);
  const dayBuckets = computeBucketCounts(dailyReturns, 1);

  const profitableDaysPct = pctFromCount(
    dailyReturns.filter((r) => r > 0).length,
    dailyReturns.length
  );
  const pctDaysGt1 = pctFromCount(dayBuckets.above, dayBuckets.total);
  const pctDaysLtMinus1 = pctFromCount(dayBuckets.below, dayBuckets.total);
  const pctNeutralDays = pctFromCount(dayBuckets.neutral, dayBuckets.total);

  const maxIntradayDrawdownPct = computeMaxIntradayDrawdownPct(equityCurve);

  const ddDurationDays =
    candles.length < 2
      ? 0
      : ((totalSpanMs / Math.max(1, candles.length - 1)) * metrics.maxDrawdownDurationCandles) /
        (24 * 3600 * 1000);

  const recoveryTimes = computeRecoveryTimesDays(equityCurve);
  const maxRecoveryDays = recoveryTimes.length === 0 ? 0 : Math.max(...recoveryTimes);
  const avgRecoveryDays =
    recoveryTimes.length === 0
      ? 0
      : recoveryTimes.reduce((acc, v) => acc + v, 0) / recoveryTimes.length;

  const maxEquity =
    equityCurve.length === 0
      ? metrics.initialCapital
      : Math.max(...equityCurve.map((p) => p.equity));
  const minEquity =
    equityCurve.length === 0
      ? metrics.initialCapital
      : Math.min(...equityCurve.map((p) => p.equity));

  const equitySmoothness = computeSmoothness(equityCurve);

  // VaR definition: 95% one-period tail loss; daily preferred, trade fallback.
  let var95Pct = 0;
  let varFrequency = "daily";
  if (dailyReturns.length >= 5) {
    var95Pct = dailyDist.p05;
    varFrequency = "daily";
  } else if (tradeReturns.length >= 5) {
    var95Pct = tradeDist.p05;
    varFrequency = "per trade";
  } else if (dailyDist.stdDev > 0) {
    var95Pct = Number((-1.65 * dailyDist.stdDev).toFixed(4));
    varFrequency = "daily (parametric)";
  }
  const varDisplay =
    var95Pct === 0 ? dim("n/a (insufficient samples)") : cyberError(fmtPct(var95Pct, 4));

  const calmarRatio =
    metrics.maxDrawdownPct <= 0 || isShortPeriod
      ? 0
      : Number((metrics.cagrPct / metrics.maxDrawdownPct).toFixed(2));

  validateConsistency({ metrics, equityCurve, cost });

  const riskScore =
    0.4 * unitScore(metrics.sharpeRatio, -1, 2.5) +
    0.35 * unitScore(25 - metrics.maxDrawdownPct, 0, 25) +
    0.25 * unitScore(metrics.sortinoRatio, -0.5, 3);

  const profitScore =
    0.45 * unitScore(metrics.totalReturnPct, -20, 40) +
    0.35 * unitScore(metrics.profitFactor, 0.8, 2.5) +
    0.2 * unitScore(metrics.expectancyPct, -0.5, 1.5);

  const stabilityScore =
    0.4 * unitScore(profitableDaysPct, 35, 65) +
    0.35 * unitScore(equitySmoothness, 0.2, 0.9) +
    0.25 * unitScore(2.5 - dailyDist.stdDev, 0, 2.5);

  const costEfficiencyScore =
    0.6 * ((1 - cost.feesAmount / (Math.abs(cost.grossPnlAmount) + cost.feesAmount + 1e-9)) * 100) +
    0.4 * unitScore(2 - cost.costImpactPctEquity, 0, 2);

  const expectancyScore = unitScore(expectancyR, -0.2, 0.8);

  const strategyScore = Number(
    (
      0.27 * riskScore +
      0.27 * profitScore +
      0.2 * stabilityScore +
      0.16 * expectancyScore +
      0.1 * costEfficiencyScore
    ).toFixed(1)
  );

  console.log("\n" + divider());
  console.log(sectionHeader("BACKTEST RESULT"));
  console.log(divider());

  // 1
  console.log();
  console.log(sectionHeader("1 · METADATA"));
  console.log();
  console.log(row("Symbol", chalk.bold.cyan(request.symbol)));
  console.log(row("Period", chalk.white(request.period)));
  console.log(row("Interval", chalk.white(request.interval)));
  console.log(row("Strategy", accent(request.strategy)));
  console.log(row("Params", paramsStr));
  console.log(row("Stop Loss", stopLossConfig));
  console.log(row("Take Profit", takeProfitConfig));
  console.log(row("Run Date", chalk.white(runDate)));
  console.log(row("Data Range", dataRange));
  console.log(row("Candles", chalk.white(String(candles.length))));

  // 2
  console.log();
  console.log(sectionHeader("2 · EXECUTIVE SUMMARY"));
  console.log();
  console.log(row("Net Return", colorReturn(metrics.totalReturnPct)));
  console.log(row("Sharpe (ann.)", colorRatio(metrics.sharpeRatio)));
  console.log(row("Max Drawdown", colorDrawdown(metrics.maxDrawdownPct)));
  console.log(row("Profit Factor", colorProfitFactor(metrics.profitFactor)));
  console.log(row("Total Trades", chalk.bold.white(String(metrics.totalTrades))));

  // 3
  console.log();
  console.log(sectionHeader("3 · RISK METRICS"));
  console.log();
  console.log(row("Volatility (ann.)", warn(fmtPctNoSign(metrics.volatilityPct, 2))));
  console.log(row("Sortino (ann.)", colorRatio(metrics.sortinoRatio)));
  console.log(row("VaR 95%", `${varDisplay}  ${dim(`(${varFrequency})`)}`));
  console.log(row("Max Intraday Drawdown", colorDrawdown(maxIntradayDrawdownPct)));

  // 4
  console.log();
  console.log(sectionHeader("4 · RETURN METRICS"));
  console.log();
  console.log(row("Initial Equity", fmtMoney(metrics.initialCapital)));
  console.log(row("Final Equity", fmtMoney(metrics.finalCapital)));
  console.log(row("Gross PnL (before fees)", warn(fmtPct(cost.grossPnlPct, 4))));
  console.log(row("Net PnL (after fees)", colorReturn(cost.netPnlPct)));
  console.log(row("CAGR (ann.)", isShortPeriod ? dim("n/a (<3m)") : colorReturn(metrics.cagrPct)));
  console.log(row("Calmar Ratio", isShortPeriod ? dim("n/a (<3m)") : colorRatio(calmarRatio)));

  // 5
  console.log();
  console.log(sectionHeader("5 · TRADE ANALYSIS"));
  console.log();
  console.log(row("Winning Trades", ok(String(metrics.winningTrades))));
  console.log(row("Losing Trades", cyberError(String(metrics.losingTrades))));
  console.log(row("Max Consecutive Wins", ok(String(metrics.maxConsecutiveWins))));
  console.log(row("Max Consecutive Losses", cyberError(String(metrics.maxConsecutiveLosses))));
  console.log(row("Average Win", ok(fmtPct(metrics.avgWinPct, 4))));
  console.log(row("Average Loss", cyberError(fmtPct(metrics.avgLossPct, 4))));
  console.log(row("Largest Gain", ok(fmtPct(metrics.bestTradePct, 4))));
  console.log(row("Largest Loss", cyberError(fmtPct(metrics.worstTradePct, 4))));
  console.log(row("Signal Exits", chalk.white(String(signalExitCount))));
  console.log(row("Stop Loss Exits", chalk.white(String(stopLossExitCount))));
  console.log(row("Take Profit Exits", chalk.white(String(takeProfitExitCount))));
  console.log(row("End-of-Backtest Exits", chalk.white(String(endOfBacktestExitCount))));
  console.log(row("Median Return", warn(fmtPct(tradeDist.median, 4))));
  console.log(row("Std. Dev. Returns", warn(fmtPctNoSign(tradeDist.stdDev, 4))));
  console.log(row("Skewness", warn(fmtNum(tradeDist.skewness, 4))));
  console.log(row("Kurtosis", warn(fmtNum(tradeDist.kurtosis, 4))));
  console.log(row("Average Duration", fmtDurationDays(avgTradeDurationDays)));

  // 6
  console.log();
  console.log(sectionHeader("6 · EDGE METRICS"));
  console.log();
  console.log(row("Win Rate", colorWinRate(metrics.winRatePct)));
  console.log(row("Risk/Reward", colorRatio(riskRewardRatio)));
  console.log(row("Expectancy (R)", colorExpectancyR(expectancyR)));
  console.log(row("Expectancy (%)", colorExpectancyPct(metrics.expectancyPct)));
  console.log(row("Kelly (%)", `${chalk.white(metrics.kellyCriterionPct.toFixed(2) + "%")}  ${dim("(sizing guide)")}`));

  // 7
  console.log();
  console.log(sectionHeader("7 · COST MODEL"));
  console.log();
  console.log(row("Commission/side", warn(fmtPctNoSign(metrics.commissionRatePct, 4))));
  console.log(row("Round-trip Fee", warn(fmtPctNoSign(metrics.commissionRatePct * 2, 4))));
  console.log(row("Total Fees Paid", warn(fmtMoney(cost.feesAmount))));
  console.log(row("Fees / Gross PnL", cost.feesPctGrossPnl === null ? dim("n/a (gross pnl <= 0)") : warn(fmtPctNoSign(cost.feesPctGrossPnl, 4))));
  console.log(row("Cost Impact", warn(fmtPctNoSign(cost.costImpactPctEquity, 4) + " of final equity")));

  // 8
  console.log();
  console.log(sectionHeader("8 · BENCHMARK"));
  console.log();
  console.log(row("Benchmark Return", colorReturn(metrics.buyAndHoldReturnPct)));
  console.log(row("Excess Return", colorAlpha(excessReturnPct)));
  console.log(row("Alpha (ann.)", isShortPeriod ? dim("n/a (<3m)") : colorAlpha(alphaPct)));

  // 9
  console.log();
  console.log(sectionHeader("9 · CONSISTENCY"));
  console.log();
  console.log(row("Profitable Days", colorWinRate(profitableDaysPct)));
  console.log(row("Days > +1%", warn(fmtPctNoSign(pctDaysGt1, 2))));
  console.log(row("Days < -1%", warn(fmtPctNoSign(pctDaysLtMinus1, 2))));
  console.log(row("Neutral Days", warn(fmtPctNoSign(pctNeutralDays, 2))));
  console.log(row("Best Day", ok(fmtPct(dailyReturns.length === 0 ? 0 : Math.max(...dailyReturns), 4))));
  console.log(row("Worst Day", cyberError(fmtPct(dailyReturns.length === 0 ? 0 : Math.min(...dailyReturns), 4))));
  console.log(row("Daily Skewness", warn(fmtNum(dailyDist.skewness, 4))));
  console.log(row("Daily Kurtosis", warn(fmtNum(dailyDist.kurtosis, 4))));

  // 10
  console.log();
  console.log(sectionHeader("10 · CURVES"));
  console.log();
  console.log(row("Equity Points", chalk.white(String(equityCurve.length))));
  console.log(row("Curve Max", fmtMoney(maxEquity)));
  console.log(row("Curve Min", fmtMoney(minEquity)));
  console.log(row("Drawdown Span", fmtDurationDays(ddDurationDays)));
  console.log(row("Max Recovery Time", fmtDurationDays(maxRecoveryDays)));
  console.log(row("Avg Recovery Time", fmtDurationDays(avgRecoveryDays)));
  console.log(row("Equity Smoothness", colorRatio(equitySmoothness)));
  console.log(row("Equity Variability", warn(fmtPctNoSign(dailyDist.stdDev, 4))));

  // 11
  console.log();
  console.log(sectionHeader("11 · STRATEGY SCORE"));
  console.log();
  console.log(row("Overall Score", `${chalk.bold.white(fmtNum(strategyScore, 1) + " / 100")}  ${scoreBar(strategyScore)}`));
  console.log(row("Risk Score", warn(fmtNum(riskScore, 1) + " / 100")));
  console.log(row("Profit Score", warn(fmtNum(profitScore, 1) + " / 100")));
  console.log(row("Stability Score", warn(fmtNum(stabilityScore, 1) + " / 100")));
  console.log(row("Cost Efficiency", warn(fmtNum(costEfficiencyScore, 1) + " / 100")));

  console.log();
  console.log(divider());
  console.log();
}
