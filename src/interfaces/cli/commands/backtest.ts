import inquirer from "inquirer";
import type { BacktestRequest } from "../../../domain/entities/Backtest.js";
import { BacktestStrategyUseCase } from "../../../application/use-cases/BacktestStrategy.js";
import type { IMarketDataProvider } from "../../../application/ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../../../application/ports/IStrategyFactory.js";
import { YahooMarketDataProvider } from "../../../infrastructure/data/YahooMarketDataProvider.js";
import { StrategyFactory } from "../../../infrastructure/strategies/StrategyFactory.js";
import { printBacktestReport } from "../ui/report.js";
import { Spinner, dim, cyber, accent } from "../ui/theme.js";

export interface BacktestCliOptions {
  symbol?: string;
  period?: string;
  interval?: string;
  strategy?: string;
  shortWindow?: number;
  longWindow?: number;
}

export interface BacktestDependencies {
  marketDataProvider?: IMarketDataProvider;
  strategyFactory?: IStrategyFactory;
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
    dependencies.marketDataProvider ?? new YahooMarketDataProvider(),
    dependencies.strategyFactory ?? new StrategyFactory()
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
  const shortWindow = params["shortWindow"] ?? 10;
  const longWindow  = params["longWindow"]  ?? 30;
  const cmd =
    `npx tsx src/index.ts backtest` +
    ` --symbol ${input.symbol}` +
    ` --period ${input.period}` +
    ` --interval ${input.interval}` +
    ` --strategy ${input.strategy}` +
    ` --short-window ${shortWindow}` +
    ` --long-window ${longWindow}`;

  console.log(`\n  ${dim("Equivalent command:")}`);
  console.log(`  ${cyber("$")} ${accent(cmd)}\n`);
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
    return {
      symbol: options.symbol,
      period: options.period,
      interval: options.interval,
      strategy: options.strategy,
      strategyParams: {
        shortWindow: options.shortWindow ?? 10,
        longWindow: options.longWindow ?? 30
      }
    };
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
      choices: ["sma-crossover"],
      default: options.strategy ?? "sma-crossover"
    }
  ]);

  const shortWindow = await selectOrNumber({
    message: "SMA short window",
    choices: [5, 10, 20, 50],
    defaultValue: options.shortWindow ?? 10
  });

  const longWindow = await selectOrNumber({
    message: "SMA long window",
    choices: [20, 30, 50, 100, 200],
    defaultValue: options.longWindow ?? 30
  });

  return {
    symbol,
    period,
    interval,
    strategy,
    strategyParams: { shortWindow, longWindow }
  };
}
