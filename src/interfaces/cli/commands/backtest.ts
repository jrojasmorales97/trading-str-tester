import inquirer from "inquirer";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BacktestRequest, BacktestResult } from "../../../domain/entities/Backtest.js";
import type { StrategyParamValue } from "../../../domain/entities/Backtest.js";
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
  from?: string;
  to?: string;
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
  // vwap-maker-mean-reversion params
  bandLength?: number;
  bandMult?: number;
  rsiLength?: number;
  rsiLow?: number;
  rsiHigh?: number;
  tpPct?: number;
  slPct?: number;
  minDistancePct?: number;
  entryProximityPct?: number;
  entryOffsetPct?: number;
  entryOffsetTicks?: number;
  tickSize?: number;
  orderExpiryBars?: number;
  atrLength?: number;
  minAtrPct?: number;
  maxAtrPct?: number;
  cooldownBars?: number;
  maxHoldBars?: number;
  commissionRate?: number;
  enableLongs?: number;
  enableShorts?: number;
  enableTrendFilter?: boolean;
  trendFilterTimeframe?: string;
  trendFilterEmaLength?: number;
  trendFilterMode?: string;
  diagnostics?: boolean;
  topDrawdowns?: number;
  exportTrades?: string;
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
  const hasDateRange = Boolean(options.from && options.to);
  const wasInteractive =
    !options.symbol ||
    (!options.period && !hasDateRange) ||
    !options.interval ||
    !options.strategy;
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
    printBacktestReport(result, {
      diagnostics: options.diagnostics ?? false,
      topDrawdowns: options.topDrawdowns
    });

    if (options.exportTrades) {
      await exportTradesCsv(result, options.exportTrades);
      console.log(`\n  ${ok("Trades exported")}`);
      console.log(`  ${dim("File:")} ${accent(path.resolve(options.exportTrades))}\n`);
    }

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
    `--interval ${input.interval}`,
    `--strategy ${input.strategy}`
  ];

  if (input.from && input.to) {
    cmdParts.splice(2, 0, `--from ${input.from}`, `--to ${input.to}`);
  } else if (input.period) {
    cmdParts.splice(2, 0, `--period ${input.period}`);
  }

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
  } else if (input.strategy === "vwap-maker-mean-reversion") {
    cmdParts.push(`--band-length ${params["bandLength"] ?? 80}`);
    cmdParts.push(`--band-mult ${params["bandMult"] ?? 1.5}`);
    cmdParts.push(`--rsi-length ${params["rsiLength"] ?? 7}`);
    cmdParts.push(`--rsi-low ${params["rsiLow"] ?? 35}`);
    cmdParts.push(`--rsi-high ${params["rsiHigh"] ?? 65}`);
    cmdParts.push(`--tp-pct ${params["tpPct"] ?? 0.25}`);
    cmdParts.push(`--sl-pct ${params["slPct"] ?? 0.6}`);
    cmdParts.push(`--entry-offset-pct ${params["entryOffsetPct"] ?? 0.05}`);
    cmdParts.push(`--commission-rate ${params["commissionRate"] ?? 0.0004}`);
    if (params["enableTrendFilter"]) {
      cmdParts.push(`--enable-trend-filter true`);
      cmdParts.push(`--trend-filter-timeframe ${params["trendFilterTimeframe"] ?? "5m"}`);
      cmdParts.push(`--trend-filter-ema-length ${params["trendFilterEmaLength"] ?? 200}`);
      cmdParts.push(`--trend-filter-mode ${params["trendFilterMode"] ?? "shorts-below-ema"}`);
    }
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
  const hasDateRange = Boolean(options.from && options.to);

  if (options.symbol && (options.period || hasDateRange) && options.interval && options.strategy) {
    return buildRequest({
      symbol: options.symbol,
      period: options.period,
      from: options.from,
      to: options.to,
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
      wickRatioMin: options.wickRatioMin ?? 1.5,
      bandLength: options.bandLength ?? 80,
      bandMult: options.bandMult ?? 1.5,
      rsiLength: options.rsiLength ?? 7,
      rsiLow: options.rsiLow ?? 35,
      rsiHigh: options.rsiHigh ?? 65,
      tpPct: options.tpPct ?? 0.25,
      slPct: options.slPct ?? 1.0,
      minDistancePct: options.minDistancePct ?? 0.05,
      entryProximityPct: options.entryProximityPct ?? 0.05,
      entryOffsetPct: options.entryOffsetPct ?? 0.05,
      entryOffsetTicks: options.entryOffsetTicks ?? 0,
      tickSize: options.tickSize ?? 0,
      orderExpiryBars: options.orderExpiryBars ?? 2,
      atrLength: options.atrLength ?? 14,
      minAtrPct: options.minAtrPct ?? 0.04,
      maxAtrPct: options.maxAtrPct ?? 2,
      cooldownBars: options.cooldownBars ?? 2,
      maxHoldBars: options.maxHoldBars ?? 30,
      commissionRate: options.commissionRate ?? 0.0004,
      enableLongs: options.enableLongs ?? 1,
      enableShorts: options.enableShorts ?? 1,
      enableTrendFilter: options.enableTrendFilter ?? false,
      trendFilterTimeframe: options.trendFilterTimeframe ?? "5m",
      trendFilterEmaLength: options.trendFilterEmaLength ?? 200,
      trendFilterMode: options.trendFilterMode ?? "shorts-below-ema"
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
      choices: [
        "sma-crossover",
        "rsi-ema",
        "break-reentry-h4-range",
        "liquidity-sweep",
        "fractal-ema-trend",
        "vwap-maker-mean-reversion"
      ],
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
  const bandLength = options.bandLength ?? 80;
  const bandMult = options.bandMult ?? 1.5;
  const rsiLength = options.rsiLength ?? 7;
  const rsiLow = options.rsiLow ?? 35;
  const rsiHigh = options.rsiHigh ?? 65;
  const tpPct = options.tpPct ?? 0.25;
  const slPct = options.slPct ?? 1.0;
  const minDistancePct = options.minDistancePct ?? 0.05;
  const entryProximityPct = options.entryProximityPct ?? 0.05;
  const entryOffsetPct = options.entryOffsetPct ?? 0.05;
  const entryOffsetTicks = options.entryOffsetTicks ?? 0;
  const tickSize = options.tickSize ?? 0;
  const orderExpiryBars = options.orderExpiryBars ?? 2;
  const atrLength = options.atrLength ?? 14;
  const minAtrPct = options.minAtrPct ?? 0.04;
  const maxAtrPct = options.maxAtrPct ?? 2;
  const cooldownBars = options.cooldownBars ?? 2;
  const maxHoldBars = options.maxHoldBars ?? 30;
  const commissionRate = options.commissionRate ?? 0.0004;
  const enableLongs = options.enableLongs ?? 1;
  const enableShorts = options.enableShorts ?? 1;
  const enableTrendFilter = options.enableTrendFilter ?? false;
  const trendFilterTimeframe = options.trendFilterTimeframe ?? "5m";
  const trendFilterEmaLength = options.trendFilterEmaLength ?? 200;
  const trendFilterMode = options.trendFilterMode ?? "shorts-below-ema";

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
    wickRatioMin,
    bandLength,
    bandMult,
    rsiLength,
    rsiLow,
    rsiHigh,
    tpPct,
    slPct,
    minDistancePct,
    entryProximityPct,
    entryOffsetPct,
    entryOffsetTicks,
    tickSize,
    orderExpiryBars,
    atrLength,
    minAtrPct,
    maxAtrPct,
    cooldownBars,
    maxHoldBars,
    commissionRate,
    enableLongs,
    enableShorts,
    enableTrendFilter,
    trendFilterTimeframe,
    trendFilterEmaLength,
    trendFilterMode
  });
}

function buildRequest(input: {
  symbol: string;
  period?: string;
  from?: string;
  to?: string;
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
  bandLength: number;
  bandMult: number;
  rsiLength: number;
  rsiLow: number;
  rsiHigh: number;
  tpPct: number;
  slPct: number;
  minDistancePct: number;
  entryProximityPct: number;
  entryOffsetPct: number;
  entryOffsetTicks: number;
  tickSize: number;
  orderExpiryBars: number;
  atrLength: number;
  minAtrPct: number;
  maxAtrPct: number;
  cooldownBars: number;
  maxHoldBars: number;
  commissionRate: number;
  enableLongs: number;
  enableShorts: number;
  enableTrendFilter: boolean;
  trendFilterTimeframe: string;
  trendFilterEmaLength: number;
  trendFilterMode: string;
}): BacktestRequest {
  const strategyParams: Record<string, StrategyParamValue> =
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
            : input.strategy === "vwap-maker-mean-reversion"
              ? {
                  bandLength: input.bandLength,
                  bandMult: input.bandMult,
                  rsiLength: input.rsiLength,
                  rsiLow: input.rsiLow,
                  rsiHigh: input.rsiHigh,
                  tpPct: input.tpPct,
                  slPct: input.slPct,
                  minDistancePct: input.minDistancePct,
                  entryProximityPct: input.entryProximityPct,
                  entryOffsetPct: input.entryOffsetPct,
                  entryOffsetTicks: input.entryOffsetTicks,
                  tickSize: input.tickSize,
                  orderExpiryBars: input.orderExpiryBars,
                  atrLength: input.atrLength,
                  minAtrPct: input.minAtrPct,
                  maxAtrPct: input.maxAtrPct,
                  cooldownBars: input.cooldownBars,
                  maxHoldBars: input.maxHoldBars,
                  commissionRate: input.commissionRate,
                  enableLongs: input.enableLongs,
                  enableShorts: input.enableShorts,
                  enableTrendFilter: input.enableTrendFilter,
                  trendFilterTimeframe: input.trendFilterTimeframe,
                  trendFilterEmaLength: input.trendFilterEmaLength,
                  trendFilterMode: input.trendFilterMode
                }
            : {};

  return {
    symbol: input.symbol,
    ...(input.period ? { period: input.period } : {}),
    ...(input.from ? { from: input.from } : {}),
    ...(input.to ? { to: input.to } : {}),
    interval: input.interval,
    strategy: input.strategy,
    ...(Object.keys(strategyParams).length > 0 ? { strategyParams } : {})
  };
}

function formatPct(value: number, decimals = 4): string {
  return value.toFixed(decimals);
}

function toCsvValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }

  const text = String(value);
  if (text.includes(",") || text.includes("\"") || text.includes("\n")) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

async function exportTradesCsv(result: BacktestResult, outputPath: string): Promise<void> {
  const resolvedPath = path.resolve(outputPath);
  await mkdir(path.dirname(resolvedPath), { recursive: true });

  const indexByTimestamp = new Map<number, number>();
  result.candles.forEach((candle, index) => {
    indexByTimestamp.set(candle.timestamp.getTime(), index);
  });

  const header = [
    "tradeId",
    "side",
    "entryTime",
    "exitTime",
    "entryPrice",
    "exitPrice",
    "netPnlPct",
    "grossPnlPct",
    "feesPaid",
    "exitReason",
    "barsHeld"
  ].join(",");

  const rows = result.trades.map((trade, index) => {
    const commissionRate =
      trade.commissionRate ?? result.metrics.commissionRatePct / 100;
    const grossReturn =
      trade.side === "short"
        ? trade.entryPrice / trade.exitPrice - 1
        : trade.exitPrice / trade.entryPrice - 1;
    const grossPnlPct = grossReturn * 100;
    const feesPaidPct = commissionRate * 2 * 100;
    const entryIndex = indexByTimestamp.get(trade.entryTime.getTime());
    const exitIndex = indexByTimestamp.get(trade.exitTime.getTime());
    const barsHeld =
      entryIndex !== undefined && exitIndex !== undefined && exitIndex >= entryIndex
        ? exitIndex - entryIndex
        : null;

    const values = [
      index + 1,
      trade.side,
      trade.entryTime.toISOString(),
      trade.exitTime.toISOString(),
      trade.entryPrice,
      trade.exitPrice,
      formatPct(trade.returnPct),
      formatPct(grossPnlPct),
      formatPct(feesPaidPct),
      trade.exitType ?? "unknown",
      barsHeld ?? ""
    ];

    return values.map(toCsvValue).join(",");
  });

  const payload = [header, ...rows].join("\n");
  await writeFile(resolvedPath, payload, "utf-8");
}
