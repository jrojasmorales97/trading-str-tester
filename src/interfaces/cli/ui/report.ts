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

function colorReturn(v: number): string {
  const s = (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
  if (v > 10)  return ok(s);
  if (v > 0)   return chalk.greenBright(s);
  if (v > -10) return warn(s);
  return cyberError(s);
}

function colorWinRate(v: number): string {
  const s = v.toFixed(2) + "%";
  if (v >= 60) return ok(s);
  if (v >= 45) return warn(s);
  return cyberError(s);
}

function colorDrawdown(v: number): string {
  const s = v.toFixed(2) + "%";
  if (v < 10)  return ok(s);
  if (v < 25)  return warn(s);
  return cyberError(s);
}

function colorProfitFactor(v: number): string {
  const s = v.toFixed(2);
  if (v >= 2) return ok(s);
  if (v >= 1) return warn(s);
  return cyberError(s);
}

function equityBar(returnPct: number): string {
  const W = 16;
  const clamped = Math.max(-100, Math.min(100, returnPct));
  const filled = Math.round(Math.abs(clamped) / 100 * W);
  const bar = "█".repeat(filled) + dim("░".repeat(W - filled));
  return returnPct >= 0 ? chalk.greenBright(bar) : chalk.hex("#FF2D55")(bar);
}

export function printBacktestReport(result: BacktestResult): void {
  const { request, metrics } = result;

  console.log("\n" + divider());
  console.log(sectionHeader("BACKTEST RESULT"));
  console.log(divider());

  console.log();
  console.log(row("Symbol",   chalk.bold.cyan(request.symbol)));
  console.log(row("Period",   `${request.period}  ${dim("·")}  ${request.interval}`));
  console.log(row("Strategy", accent(request.strategy)));
  console.log();

  console.log(sectionHeader("PERFORMANCE"));
  console.log();
  console.log(row("Total Return",
    `${colorReturn(metrics.totalReturnPct)}  ${equityBar(metrics.totalReturnPct)}`));
  console.log(row("Win Rate",      colorWinRate(metrics.winRatePct)));
  console.log(row("Max Drawdown",  colorDrawdown(metrics.maxDrawdownPct)));
  console.log(row("Profit Factor", colorProfitFactor(metrics.profitFactor)));
  console.log();

  console.log(sectionHeader("TRADES"));
  console.log();
  console.log(row("Total Trades", chalk.bold.white(String(metrics.totalTrades))));
  console.log(row("Initial",
    `${dim("$")}${chalk.white(metrics.initialCapital.toFixed(2))}`));
  console.log(row("Final Equity",
    `${dim("$")}${chalk.bold.white(metrics.finalCapital.toFixed(2))}`));
  console.log();

  console.log(divider());
  console.log();
}
