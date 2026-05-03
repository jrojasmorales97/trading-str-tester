import inquirer from "inquirer";
import type { BacktestRequest } from "../../../domain/entities/Backtest.js";
import { BacktestStrategyUseCase } from "../../../application/use-cases/BacktestStrategy.js";
import type { IMarketDataProvider } from "../../../application/ports/IMarketDataProvider.js";
import type { IStrategyFactory } from "../../../application/ports/IStrategyFactory.js";
import { BinanceMarketDataProvider } from "../../../infrastructure/data/BinanceMarketDataProvider.js";
import { StrategyFactory } from "../../../infrastructure/strategies/StrategyFactory.js";
import { printBacktestReport } from "../ui/report.js";
import {
  generateGraphicReport,
  openGraphicReport
} from "../ui/graphicReport.js";
import { Spinner, dim, cyber, accent, ok, warn } from "../ui/theme.js";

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
  minBreakoutAtr?: number;
  stopBufferAtr?: number;
  atrPeriod?: number;
  // liquidity-sweep params
  pivotLookback?: number;
  atrLen?: number;
  atrMultSl?: number;
  useVolumeFilter?: number;
  useStructure?: number;
  useWickFilter?: number;
  volFilter?: number;
  wickRatioMin?: number;
  graphic?: boolean;
  graphicOutput?: string;
}

export interface BacktestDependencies {
  marketDataProvider?: IMarketDataProvider;
  strategyFactory?: IStrategyFactory;
  onGraphicReportGenerated?: (payload: {
    filePath: string;
    fileUrl: string;
  }) => void | Promise<void>;
}

export async function runBacktest(
  options: BacktestCliOptions,
  dependencies: BacktestDependencies = {}
): Promise<void> {
  const wasInteractive = !options.symbol || !options.period || !options.interval || !options.strategy;
  const input = await resolveInput(options);

  if (wasInteractive) {
    printEquivalentCommand(input);

    if (wasInteractive && !options.graphic) {
      const { wantGraphic } = await inquirer.prompt<{ wantGraphic: boolean }>([
        {
          type: "confirm",
          name: "wantGraphic",
          message: "¿Generar informe visual HTML?",
          default: false,
        },
      ]);
      if (wantGraphic) {
        options.graphic = true;
      }
    }
  }

  const useCase = new BacktestStrategyUseCase(
    dependencies.marketDataProvider ?? new BinanceMarketDataProvider(),
    dependencies.strategyFactory ?? new StrategyFactory()
  );

  const spinner = new Spinner();
  spinner.start("Fetching market data and running backtest...");

  try {
    const result = await useCase.execute(input);
    spinner.stop("Backtest complete.");
    printBacktestReport(result);

    if (options.graphic) {
      const graphic = await generateGraphicReport(result, options.graphicOutput);
      console.log(`\n  ${ok("Visual report generated")}`);
      console.log(`  ${dim("File:")} ${accent(graphic.filePath)}`);
      console.log(`  ${dim("URL:")} ${accent(graphic.fileUrl)}\n`);

      if (dependencies.onGraphicReportGenerated) {
        await dependencies.onGraphicReportGenerated(graphic);
      } else {
        try {
          openGraphicReport(graphic.filePath);
          console.log(`  ${dim("Browser:")} ${warn("opening report in default browser")}`);
        } catch {
          console.log(`  ${dim("Browser:")} ${warn("could not auto-open report")}`);
        }
      }
    }
  } catch (err) {
    spinner.fail("Backtest failed.");
    throw err;
  }
}

function printEquivalentCommand(input: BacktestRequest): void {
  const params = input.strategyParams ?? {};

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
    cmdParts.push(`--min-breakout-atr ${params["minBreakoutAtr"] ?? 0.2}`);
    cmdParts.push(`--stop-buffer-atr ${params["stopBufferAtr"] ?? 0.15}`);
    cmdParts.push(`--atr-period ${params["atrPeriod"] ?? 14}`);
  } else if (input.strategy === "liquidity-sweep") {
    cmdParts.push(`--pivot-lookback ${params["pivotLookback"] ?? 14}`);
    cmdParts.push(`--atr-len ${params["atrLen"] ?? 14}`);
    cmdParts.push(`--atr-mult-sl ${params["atrMultSL"] ?? 1.0}`);
    cmdParts.push(`--use-volume-filter ${params["useVolumeFilter"] ?? 1}`);
    cmdParts.push(`--use-structure ${params["useStructure"] ?? 1}`);
    cmdParts.push(`--use-wick-filter ${params["useWickFilter"] ?? 1}`);
    cmdParts.push(`--vol-filter ${params["volFilter"] ?? 1.0}`);
    cmdParts.push(`--wick-ratio-min ${params["wickRatioMin"] ?? 1.5}`);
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
      minBreakoutAtr: options.minBreakoutAtr ?? 0.2,
      stopBufferAtr: options.stopBufferAtr ?? 0.15,
      atrPeriod: options.atrPeriod ?? 14,
      pivotLookback: options.pivotLookback ?? 14,
      atrLen: options.atrLen ?? 14,
      atrMultSl: options.atrMultSl ?? 1.0,
      useVolumeFilter: options.useVolumeFilter ?? 1,
      useStructure: options.useStructure ?? 1,
      useWickFilter: options.useWickFilter ?? 1,
      volFilter: options.volFilter ?? 1.0,
      wickRatioMin: options.wickRatioMin ?? 1.5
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
      choices: ["sma-crossover", "rsi-ema", "break-reentry-h4-range", "liquidity-sweep"],
      default: options.strategy ?? "sma-crossover"
    }
  ]);

  let shortWindow = options.shortWindow ?? 10;
  let longWindow = options.longWindow ?? 30;
  let emaPeriod = options.emaPeriod ?? 20;
  let rsiPeriod = options.rsiPeriod ?? 14;
  let rsiOversold = options.rsiOversold ?? 30;
  let rsiOverbought = options.rsiOverbought ?? 70;
  let minBreakoutAtr = options.minBreakoutAtr ?? 0.2;
  let stopBufferAtr = options.stopBufferAtr ?? 0.15;
  let atrPeriod = options.atrPeriod ?? 14;
  let pivotLookback = options.pivotLookback ?? 14;
  let atrLen = options.atrLen ?? 14;
  let atrMultSl = options.atrMultSl ?? 1.0;
  let useVolumeFilter = options.useVolumeFilter ?? 1;
  let useStructure = options.useStructure ?? 1;
  let useWickFilter = options.useWickFilter ?? 1;
  let volFilter = options.volFilter ?? 1.0;
  let wickRatioMin = options.wickRatioMin ?? 1.5;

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
  } else if (strategy === "break-reentry-h4-range") {
    minBreakoutAtr = await selectOrNumber({
      message: "Min breakout ATR multiple",
      choices: [0.1, 0.15, 0.2, 0.25, 0.3],
      defaultValue: minBreakoutAtr
    });
    stopBufferAtr = await selectOrNumber({
      message: "Stop ATR buffer multiple",
      choices: [0.05, 0.1, 0.15, 0.2, 0.25],
      defaultValue: stopBufferAtr
    });
    atrPeriod = await selectOrNumber({
      message: "ATR period (break-reentry)",
      choices: [7, 10, 14, 20],
      defaultValue: atrPeriod
    });
  } else if (strategy === "liquidity-sweep") {
    pivotLookback = await selectOrNumber({
      message: "Pivot lookback",
      choices: [5, 10, 14, 20],
      defaultValue: pivotLookback
    });
    atrLen = await selectOrNumber({
      message: "ATR length",
      choices: [7, 10, 14, 20],
      defaultValue: atrLen
    });
    atrMultSl = await selectOrNumber({
      message: "SL ATR multiplier",
      choices: [0.5, 1.0, 1.5, 2.0],
      defaultValue: atrMultSl
    });
    volFilter = await selectOrNumber({
      message: "Volume x SMA threshold",
      choices: [0.5, 1.0, 1.5, 2.0],
      defaultValue: volFilter
    });
    wickRatioMin = await selectOrNumber({
      message: "Min wick/body ratio",
      choices: [1.0, 1.5, 2.0, 2.5],
      defaultValue: wickRatioMin
    });
    const { useVolFilt } = await inquirer.prompt<{ useVolFilt: boolean }>([
      { type: "confirm", name: "useVolFilt", message: "Use Volume Filter?", default: useVolumeFilter !== 0 }
    ]);
    useVolumeFilter = useVolFilt ? 1 : 0;
    const { useStruct } = await inquirer.prompt<{ useStruct: boolean }>([
      { type: "confirm", name: "useStruct", message: "Use Market Structure Filter?", default: useStructure !== 0 }
    ]);
    useStructure = useStruct ? 1 : 0;
    const { useWick } = await inquirer.prompt<{ useWick: boolean }>([
      { type: "confirm", name: "useWick", message: "Use Wick Rejection Filter?", default: useWickFilter !== 0 }
    ]);
    useWickFilter = useWick ? 1 : 0;
  }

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
    minBreakoutAtr,
    stopBufferAtr,
    atrPeriod,
    pivotLookback,
    atrLen,
    atrMultSl,
    useVolumeFilter,
    useStructure,
    useWickFilter,
    volFilter,
    wickRatioMin
  });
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
  minBreakoutAtr: number;
  stopBufferAtr: number;
  atrPeriod: number;
  pivotLookback: number;
  atrLen: number;
  atrMultSl: number;
  useVolumeFilter: number;
  useStructure: number;
  useWickFilter: number;
  volFilter: number;
  wickRatioMin: number;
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
        : input.strategy === "break-reentry-h4-range"
          ? {
              minBreakoutAtr: input.minBreakoutAtr,
              stopBufferAtr: input.stopBufferAtr,
              atrPeriod: input.atrPeriod
            }
          : input.strategy === "liquidity-sweep"
            ? {
                pivotLookback: input.pivotLookback,
                atrLen: input.atrLen,
                atrMultSL: input.atrMultSl,
                useVolumeFilter: input.useVolumeFilter,
                useStructure: input.useStructure,
                useWickFilter: input.useWickFilter,
                volFilter: input.volFilter,
                wickRatioMin: input.wickRatioMin
              }
            : {};

  return {
    symbol: input.symbol,
    period: input.period,
    interval: input.interval,
    strategy: input.strategy,
    ...(Object.keys(strategyParams).length > 0 ? { strategyParams } : {})
  };
}
