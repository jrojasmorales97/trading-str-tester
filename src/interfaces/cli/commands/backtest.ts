import inquirer from "inquirer";
import type { BacktestRequest } from "../../../domain/entities/Backtest.js";
import { BacktestStrategyUseCase } from "../../../application/use-cases/BacktestStrategy.js";
import type { IMarketDataProvider } from "../../../application/ports/IMarketDataProvider.js";
import type { IStopLossStrategyFactory } from "../../../application/ports/IStopLossStrategyFactory.js";
import type { IStrategyFactory } from "../../../application/ports/IStrategyFactory.js";
import type { ITakeProfitStrategyFactory } from "../../../application/ports/ITakeProfitStrategyFactory.js";
import { BinanceMarketDataProvider } from "../../../infrastructure/data/BinanceMarketDataProvider.js";
import { StopLossStrategyFactory } from "../../../infrastructure/strategies/StopLossStrategyFactory.js";
import { StrategyFactory } from "../../../infrastructure/strategies/StrategyFactory.js";
import { TakeProfitStrategyFactory } from "../../../infrastructure/strategies/TakeProfitStrategyFactory.js";
import { printBacktestReport } from "../ui/report.js";
import { Spinner, dim, cyber, accent } from "../ui/theme.js";

export interface BacktestCliOptions {
  symbol?: string;
  period?: string;
  interval?: string;
  strategy?: string;
  // sma-crossover params
  shortWindow?: number;
  longWindow?: number;
  // rsi-ema params
  emaPeriod?: number;
  rsiPeriod?: number;
  rsiOversold?: number;
  rsiOverbought?: number;
  // break-reentry-h4-range params
  // exit sub-strategies
  stopLossStrategy?: string;
  stopLossPercent?: number;
  takeProfitStrategy?: string;
  takeProfitPercent?: number;
}

export interface BacktestDependencies {
  marketDataProvider?: IMarketDataProvider;
  strategyFactory?: IStrategyFactory;
  stopLossStrategyFactory?: IStopLossStrategyFactory;
  takeProfitStrategyFactory?: ITakeProfitStrategyFactory;
}

export async function runBacktest(
  options: BacktestCliOptions,
  dependencies: BacktestDependencies = {}
): Promise<void> {
  const wasInteractive = !options.symbol || !options.period || !options.interval || !options.strategy;
  const input = await resolveInput(options);

  if (wasInteractive) {
    printEquivalentCommand(input);
  }

  const useCase = new BacktestStrategyUseCase(
    dependencies.marketDataProvider ?? new BinanceMarketDataProvider(),
    dependencies.strategyFactory ?? new StrategyFactory(),
    dependencies.stopLossStrategyFactory ?? new StopLossStrategyFactory(),
    dependencies.takeProfitStrategyFactory ?? new TakeProfitStrategyFactory()
  );

  const spinner = new Spinner();
  spinner.start("Fetching market data and running backtest...");

  try {
    const result = await useCase.execute(input);
    spinner.stop("Backtest complete.");
    printBacktestReport(result);
  } catch (err) {
    spinner.fail("Backtest failed.");
    throw err;
  }
}

function printEquivalentCommand(input: BacktestRequest): void {
  const params = input.strategyParams ?? {};
  const stopLossPercent = input.stopLossParams?.["percent"];
  const takeProfitPercent = input.takeProfitParams?.["percent"];

  const cmdParts = [
    "npx tsx src/index.ts backtest",
    `--symbol ${input.symbol}`,
    `--period ${input.period}`,
    `--interval ${input.interval}`,
    `--strategy ${input.strategy}`
  ];

  if (input.strategy === "sma-crossover") {
    cmdParts.push(`--short-window ${params["shortWindow"] ?? 10}`);
    cmdParts.push(`--long-window ${params["longWindow"] ?? 30}`);
  } else if (input.strategy === "rsi-ema") {
    cmdParts.push(`--ema-period ${params["emaPeriod"] ?? 20}`);
    cmdParts.push(`--rsi-period ${params["rsiPeriod"] ?? 14}`);
    cmdParts.push(`--rsi-oversold ${params["oversold"] ?? 30}`);
    cmdParts.push(`--rsi-overbought ${params["overbought"] ?? 70}`);
  } else if (input.strategy === "break-reentry-h4-range") {
    // no additional params in V1
  }

  if (input.stopLossStrategy) {
    cmdParts.push(`--stop-loss-strategy ${input.stopLossStrategy}`);
  }
  if (stopLossPercent !== undefined) {
    cmdParts.push(`--stop-loss-percent ${stopLossPercent}`);
  }
  if (input.takeProfitStrategy) {
    cmdParts.push(`--take-profit-strategy ${input.takeProfitStrategy}`);
  }
  if (takeProfitPercent !== undefined) {
    cmdParts.push(`--take-profit-percent ${takeProfitPercent}`);
  }

  console.log(`\n  ${dim("Equivalent command:")}`);
  console.log(`  ${cyber("$")} ${accent(cmdParts.join(" "))}\n`);
}

const CUSTOM = "✏  Custom...";

async function selectOrInput(opts: {
  message: string;
  choices: string[];
  defaultValue: string;
}): Promise<string> {
  const { selected } = await inquirer.prompt<{ selected: string }>([
    {
      type: "list",
      name: "selected",
      message: opts.message,
      choices: [...opts.choices, new inquirer.Separator(), CUSTOM],
      default: opts.choices.includes(opts.defaultValue) ? opts.defaultValue : CUSTOM
    }
  ]);

  if (selected !== CUSTOM) return selected;

  const { custom } = await inquirer.prompt<{ custom: string }>([
    {
      type: "input",
      name: "custom",
      message: `${opts.message} (custom)`,
      default: opts.defaultValue
    }
  ]);
  return custom.trim();
}

async function selectOrNumber(opts: {
  message: string;
  choices: number[];
  defaultValue: number;
}): Promise<number> {
  const strChoices = opts.choices.map(String);
  const strDefault = String(opts.defaultValue);

  const { selected } = await inquirer.prompt<{ selected: string }>([
    {
      type: "list",
      name: "selected",
      message: opts.message,
      choices: [...strChoices, new inquirer.Separator(), CUSTOM],
      default: strChoices.includes(strDefault) ? strDefault : CUSTOM
    }
  ]);

  if (selected !== CUSTOM) return Number(selected);

  const { custom } = await inquirer.prompt<{ custom: number }>([
    {
      type: "number",
      name: "custom",
      message: `${opts.message} (custom)`,
      default: opts.defaultValue
    }
  ]);
  return custom;
}

async function resolveInput(options: BacktestCliOptions): Promise<BacktestRequest> {
  if (options.symbol && options.period && options.interval && options.strategy) {
    return buildRequest({
      symbol: options.symbol,
      period: options.period,
      interval: options.interval,
      strategy: options.strategy,
      shortWindow: options.shortWindow ?? 10,
      longWindow: options.longWindow ?? 30,
      emaPeriod: options.emaPeriod ?? 20,
      rsiPeriod: options.rsiPeriod ?? 14,
      rsiOversold: options.rsiOversold ?? 30,
      rsiOverbought: options.rsiOverbought ?? 70,
      stopLossStrategy: normalizeOptionalStrategy(options.stopLossStrategy),
      stopLossPercent: options.stopLossPercent,
      takeProfitStrategy: normalizeOptionalStrategy(options.takeProfitStrategy),
      takeProfitPercent: options.takeProfitPercent
    });
  }

  const symbol = await selectOrInput({
    message: "Symbol",
    choices: ["BTC-USD", "ETH-USD", "SOL-USD", "BNB-USD", "XRP-USD", "DOGE-USD"],
    defaultValue: options.symbol ?? "BTC-USD"
  });

  const period = await selectOrInput({
    message: "Period",
    choices: ["1mo", "3mo", "6mo", "1y", "2y", "5y"],
    defaultValue: options.period ?? "6mo"
  });

  const { interval } = await inquirer.prompt<{ interval: string }>([
    {
      type: "list",
      name: "interval",
      message: "Interval",
      choices: ["1d", "1h", "30m", "15m", "5m", "1m"],
      default: options.interval ?? "1d"
    }
  ]);

  const { strategy } = await inquirer.prompt<{ strategy: string }>([
    {
      type: "list",
      name: "strategy",
      message: "Strategy",
      choices: ["sma-crossover", "rsi-ema", "break-reentry-h4-range"],
      default: options.strategy ?? "sma-crossover"
    }
  ]);

  let shortWindow = options.shortWindow ?? 10;
  let longWindow = options.longWindow ?? 30;
  let emaPeriod = options.emaPeriod ?? 20;
  let rsiPeriod = options.rsiPeriod ?? 14;
  let rsiOversold = options.rsiOversold ?? 30;
  let rsiOverbought = options.rsiOverbought ?? 70;

  if (strategy === "sma-crossover") {
    shortWindow = await selectOrNumber({
      message: "SMA short window",
      choices: [5, 10, 20, 50],
      defaultValue: shortWindow
    });
    longWindow = await selectOrNumber({
      message: "SMA long window",
      choices: [20, 30, 50, 100, 200],
      defaultValue: longWindow
    });
  } else if (strategy === "rsi-ema") {
    emaPeriod = await selectOrNumber({
      message: "EMA period",
      choices: [10, 20, 50],
      defaultValue: emaPeriod
    });
    rsiPeriod = await selectOrNumber({
      message: "RSI period",
      choices: [7, 14, 21],
      defaultValue: rsiPeriod
    });
    rsiOversold = await selectOrNumber({
      message: "RSI oversold level",
      choices: [20, 25, 30, 35],
      defaultValue: rsiOversold
    });
    rsiOverbought = await selectOrNumber({
      message: "RSI overbought level",
      choices: [65, 70, 75, 80],
      defaultValue: rsiOverbought
    });
  }

  const stopLossStrategy = await selectOptionalStrategy({
    message: "Stop loss",
    defaultValue: options.stopLossStrategy
  });
  const stopLossPercent =
    stopLossStrategy === "fixed-pct"
      ? await selectOrNumber({
          message: "Stop loss %",
          choices: [1, 2, 3, 5],
          defaultValue: options.stopLossPercent ?? 2
        })
      : undefined;

  const takeProfitStrategy = await selectOptionalStrategy({
    message: "Take profit",
    defaultValue: options.takeProfitStrategy
  });
  const takeProfitPercent =
    takeProfitStrategy === "fixed-pct"
      ? await selectOrNumber({
          message: "Take profit %",
          choices: [2, 3, 5, 8, 10],
          defaultValue: options.takeProfitPercent ?? 5
        })
      : undefined;

  return buildRequest({
    symbol,
    period,
    interval,
    strategy,
    shortWindow,
    longWindow,
    emaPeriod,
    rsiPeriod,
    rsiOversold,
    rsiOverbought,
    stopLossStrategy,
    stopLossPercent,
    takeProfitStrategy,
    takeProfitPercent
  });
}

function normalizeOptionalStrategy(value?: string): "fixed-pct" | undefined {
  return value === "fixed-pct" ? value : undefined;
}

async function selectOptionalStrategy(opts: {
  message: string;
  defaultValue?: string;
}): Promise<"fixed-pct" | undefined> {
  const { selected } = await inquirer.prompt<{ selected: string }>([
    {
      type: "list",
      name: "selected",
      message: opts.message,
      choices: ["none", "fixed-pct"],
      default: opts.defaultValue === "fixed-pct" ? "fixed-pct" : "none"
    }
  ]);

  return selected === "fixed-pct" ? "fixed-pct" : undefined;
}

function buildRequest(input: {
  symbol: string;
  period: string;
  interval: string;
  strategy: string;
  shortWindow: number;
  longWindow: number;
  emaPeriod: number;
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  stopLossStrategy?: "fixed-pct";
  stopLossPercent?: number;
  takeProfitStrategy?: "fixed-pct";
  takeProfitPercent?: number;
}): BacktestRequest {
  const strategyParams: Record<string, number> =
    input.strategy === "rsi-ema"
      ? {
          emaPeriod: input.emaPeriod,
          rsiPeriod: input.rsiPeriod,
          oversold: input.rsiOversold,
          overbought: input.rsiOverbought
        }
      : input.strategy === "sma-crossover"
        ? {
            shortWindow: input.shortWindow,
            longWindow: input.longWindow
          }
        : {};

  return {
    symbol: input.symbol,
    period: input.period,
    interval: input.interval,
    strategy: input.strategy,
    ...(Object.keys(strategyParams).length > 0 ? { strategyParams } : {}),
    stopLossStrategy: input.stopLossStrategy,
    stopLossParams:
      input.stopLossStrategy && input.stopLossPercent !== undefined
        ? { percent: input.stopLossPercent }
        : undefined,
    takeProfitStrategy: input.takeProfitStrategy,
    takeProfitParams:
      input.takeProfitStrategy && input.takeProfitPercent !== undefined
        ? { percent: input.takeProfitPercent }
        : undefined
  };
}
