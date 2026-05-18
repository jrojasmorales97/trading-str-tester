import inquirer from "inquirer";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BacktestRequest, BacktestResult, StrategyParamValue, Trade } from "../../../domain/entities/Backtest.js";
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
  shortWindow?: number;
  longWindow?: number;
  emaPeriod?: number;
  rsiPeriod?: number;
  rsiOversold?: number;
  rsiOverbought?: number;
  minBreakoutAtr?: number;
  stopBufferAtr?: number;
  atrPeriod?: number;
  pivotLookback?: number;
  atrLen?: number;
  atrMultSl?: number;
  useVolumeFilter?: number;
  useStructure?: number;
  useWickFilter?: number;
  volFilter?: number;
  wickRatioMin?: number;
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
  htfTf?: string;
  mtfTf?: string;
  htfEmaLen?: number;
  htfAdxLen?: number;
  htfAdxSmooth?: number;
  htfAdxMin?: number;
  minHtfDistPct?: number;
  maxHtfDistPct?: number;
  mtfEmaLen?: number;
  mtfRsiLen?: number;
  mtfRsiShortMin?: number;
  useMtfVwap?: number;
  requireMtfTouchValue?: number;
  ltfLookback?: number;
  sweepLookback?: number;
  minUpperWickPct?: number;
  requireBearishClose?: number;
  minLimitDistancePct?: number;
  enableNoFollowThroughExit?: number;
  noFtBars?: number;
  minMoveInFavorPct?: number;
  antiPumpBodyPct?: number;
  antiPumpVolMult?: number;
  antiPumpVolLen?: number;
  nearRecentHighMaxPct?: number;
  conservativeLimitFill?: number;
  limitFillBufferPct?: number;
  makerFeeRate?: number;
  takerFeeRate?: number;
  entryFeeMode?: string;
  exitFeeMode?: string;
  slippagePct?: number;
  slippageTicks?: number;
  diagnostics?: boolean;
  diagnosticsExtended?: boolean;
  exportDiagnosticsJson?: string;
  topDrawdowns?: number;
  exportTrades?: string;
  graphic?: boolean;
  graphicOutput?: string;
  hmmRegimeFile?: string;
  hmmTimeframe?: string;
  hmmExploration?: boolean;
  hmmAllowedRegimes?: string;
  hmmMinimumRegimeConfidence?: number;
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

    if (!options.graphic) {
      const { wantGraphic } = await inquirer.prompt<{ wantGraphic: boolean }>([
        {
          type: "confirm",
          name: "wantGraphic",
          message: "Generar informe visual HTML?",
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
      diagnosticsExtended: options.diagnosticsExtended ?? false,
      ...(options.topDrawdowns !== undefined ? { topDrawdowns: options.topDrawdowns } : {})
    });

    if (options.exportTrades) {
      await exportTradesCsv(result, options.exportTrades);
      console.log(`\n  ${ok("Trades exported")}`);
      console.log(`  ${dim("File:")} ${accent(path.resolve(options.exportTrades))}\n`);
    }

    if (options.exportDiagnosticsJson) {
      await exportDiagnosticsJson(result, options.exportDiagnosticsJson);
      console.log(`\n  ${ok("Diagnostics exported")}`);
      console.log(`  ${dim("File:")} ${accent(path.resolve(options.exportDiagnosticsJson))}\n`);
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
  } else if (input.strategy === "mtf-maker-pullback-scalper") {
    cmdParts.push(`--htf-tf ${params["htfTf"] ?? "15m"}`);
    cmdParts.push(`--mtf-tf ${params["mtfTf"] ?? "5m"}`);
    cmdParts.push(`--tp-pct ${params["tpPct"] ?? 0.3}`);
    cmdParts.push(`--sl-pct ${params["slPct"] ?? 0.45}`);
    cmdParts.push(`--entry-fee-mode ${params["entryFeeMode"] ?? "maker"}`);
    cmdParts.push(`--exit-fee-mode ${params["exitFeeMode"] ?? "taker"}`);
  }

  console.log(`\n  ${dim("Equivalent command:")}`);
  console.log(`  ${cyber("$")} ${accent(cmdParts.join(" "))}\n`);
}

const CUSTOM = "Custom...";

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

async function resolveInput(options: BacktestCliOptions): Promise<BacktestRequest> {
  const hasDateRange = Boolean(options.from && options.to);

  if (options.symbol && (options.period || hasDateRange) && options.interval && options.strategy) {
    return buildRequest({
      symbol: options.symbol,
      ...(options.period ? { period: options.period } : {}),
      ...(options.from ? { from: options.from } : {}),
      ...(options.to ? { to: options.to } : {}),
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
      atrMultSl: options.atrMultSl ?? 1,
      useVolumeFilter: options.useVolumeFilter ?? 1,
      useStructure: options.useStructure ?? 1,
      useWickFilter: options.useWickFilter ?? 1,
      volFilter: options.volFilter ?? 1,
      wickRatioMin: options.wickRatioMin ?? 1.5,
      bandLength: options.bandLength ?? 80,
      bandMult: options.bandMult ?? 1.5,
      rsiLength: options.rsiLength ?? 7,
      rsiLow: options.rsiLow ?? 35,
      rsiHigh: options.rsiHigh ?? 65,
      tpPct: options.tpPct ?? 0.25,
      slPct: options.slPct ?? 1,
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
      trendFilterMode: options.trendFilterMode ?? "shorts-below-ema",
      htfTf: options.htfTf ?? "15m",
      mtfTf: options.mtfTf ?? "5m",
      htfEmaLen: options.htfEmaLen ?? 50,
      htfAdxLen: options.htfAdxLen ?? 14,
      htfAdxSmooth: options.htfAdxSmooth ?? 14,
      htfAdxMin: options.htfAdxMin ?? 16,
      minHtfDistPct: options.minHtfDistPct ?? 0,
      maxHtfDistPct: options.maxHtfDistPct ?? 4.5,
      mtfEmaLen: options.mtfEmaLen ?? 20,
      mtfRsiLen: options.mtfRsiLen ?? 3,
      mtfRsiShortMin: options.mtfRsiShortMin ?? 48,
      useMtfVwap: options.useMtfVwap ?? 0,
      requireMtfTouchValue: options.requireMtfTouchValue ?? 0,
      ltfLookback: options.ltfLookback ?? 5,
      sweepLookback: options.sweepLookback ?? 5,
      minUpperWickPct: options.minUpperWickPct ?? 15,
      requireBearishClose: options.requireBearishClose ?? 0,
      minLimitDistancePct: options.minLimitDistancePct ?? 0.01,
      enableNoFollowThroughExit: options.enableNoFollowThroughExit ?? 1,
      noFtBars: options.noFtBars ?? 3,
      minMoveInFavorPct: options.minMoveInFavorPct ?? 0.05,
      antiPumpBodyPct: options.antiPumpBodyPct ?? 65,
      antiPumpVolMult: options.antiPumpVolMult ?? 2.5,
      antiPumpVolLen: options.antiPumpVolLen ?? 20,
      nearRecentHighMaxPct: options.nearRecentHighMaxPct ?? 0.18,
      conservativeLimitFill: options.conservativeLimitFill ?? 0,
      limitFillBufferPct: options.limitFillBufferPct ?? 0,
      makerFeeRate: options.makerFeeRate ?? 0.0002,
      takerFeeRate: options.takerFeeRate ?? 0.0005,
      entryFeeMode: options.entryFeeMode ?? "maker",
      exitFeeMode: options.exitFeeMode ?? "taker",
      slippagePct: options.slippagePct ?? 0,
      slippageTicks: options.slippageTicks ?? 0,
      hmmRegimeFile: options.hmmRegimeFile,
      hmmTimeframe: options.hmmTimeframe,
      hmmExploration: options.hmmExploration,
      hmmAllowedRegimes: options.hmmAllowedRegimes,
      hmmMinimumRegimeConfidence: options.hmmMinimumRegimeConfidence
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
        "vwap-maker-mean-reversion",
        "mtf-maker-pullback-scalper"
      ],
      default: options.strategy ?? "sma-crossover"
    }
  ]);

  return buildRequest({
    symbol,
    period,
    interval,
    strategy,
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
    atrMultSl: options.atrMultSl ?? 1,
    useVolumeFilter: options.useVolumeFilter ?? 1,
    useStructure: options.useStructure ?? 1,
    useWickFilter: options.useWickFilter ?? 1,
    volFilter: options.volFilter ?? 1,
    wickRatioMin: options.wickRatioMin ?? 1.5,
    bandLength: options.bandLength ?? 80,
    bandMult: options.bandMult ?? 1.5,
    rsiLength: options.rsiLength ?? 7,
    rsiLow: options.rsiLow ?? 35,
    rsiHigh: options.rsiHigh ?? 65,
    tpPct: options.tpPct ?? 0.25,
    slPct: options.slPct ?? 1,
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
    trendFilterMode: options.trendFilterMode ?? "shorts-below-ema",
    htfTf: options.htfTf ?? "15m",
    mtfTf: options.mtfTf ?? "5m",
    htfEmaLen: options.htfEmaLen ?? 50,
    htfAdxLen: options.htfAdxLen ?? 14,
    htfAdxSmooth: options.htfAdxSmooth ?? 14,
    htfAdxMin: options.htfAdxMin ?? 16,
    minHtfDistPct: options.minHtfDistPct ?? 0,
    maxHtfDistPct: options.maxHtfDistPct ?? 4.5,
    mtfEmaLen: options.mtfEmaLen ?? 20,
    mtfRsiLen: options.mtfRsiLen ?? 3,
    mtfRsiShortMin: options.mtfRsiShortMin ?? 48,
    useMtfVwap: options.useMtfVwap ?? 0,
    requireMtfTouchValue: options.requireMtfTouchValue ?? 0,
    ltfLookback: options.ltfLookback ?? 5,
    sweepLookback: options.sweepLookback ?? 5,
    minUpperWickPct: options.minUpperWickPct ?? 15,
    requireBearishClose: options.requireBearishClose ?? 0,
    minLimitDistancePct: options.minLimitDistancePct ?? 0.01,
    enableNoFollowThroughExit: options.enableNoFollowThroughExit ?? 1,
    noFtBars: options.noFtBars ?? 3,
    minMoveInFavorPct: options.minMoveInFavorPct ?? 0.05,
    antiPumpBodyPct: options.antiPumpBodyPct ?? 65,
    antiPumpVolMult: options.antiPumpVolMult ?? 2.5,
    antiPumpVolLen: options.antiPumpVolLen ?? 20,
    nearRecentHighMaxPct: options.nearRecentHighMaxPct ?? 0.18,
    conservativeLimitFill: options.conservativeLimitFill ?? 0,
    limitFillBufferPct: options.limitFillBufferPct ?? 0,
    makerFeeRate: options.makerFeeRate ?? 0.0002,
    takerFeeRate: options.takerFeeRate ?? 0.0005,
    entryFeeMode: options.entryFeeMode ?? "maker",
    exitFeeMode: options.exitFeeMode ?? "taker",
    slippagePct: options.slippagePct ?? 0,
    slippageTicks: options.slippageTicks ?? 0,
    hmmRegimeFile: options.hmmRegimeFile,
    hmmTimeframe: options.hmmTimeframe,
    hmmExploration: options.hmmExploration,
    hmmAllowedRegimes: options.hmmAllowedRegimes,
    hmmMinimumRegimeConfidence: options.hmmMinimumRegimeConfidence
  });
}

type BuildRequestInput = {
  symbol: string;
  period?: string;
  from?: string;
  to?: string;
  interval: string;
  strategy: string;
} & Record<string, string | number | boolean | undefined>;

function buildRequest(input: BuildRequestInput): BacktestRequest {
  const strategyParams: Record<string, StrategyParamValue> =
    input.strategy === "rsi-ema"
      ? {
          emaPeriod: Number(input.emaPeriod),
          rsiPeriod: Number(input.rsiPeriod),
          oversold: Number(input.rsiOversold),
          overbought: Number(input.rsiOverbought)
        }
      : input.strategy === "sma-crossover"
        ? {
            shortWindow: Number(input.shortWindow),
            longWindow: Number(input.longWindow)
          }
        : input.strategy === "break-reentry-h4-range"
          ? {
              minBreakoutAtr: Number(input.minBreakoutAtr),
              stopBufferAtr: Number(input.stopBufferAtr),
              atrPeriod: Number(input.atrPeriod)
            }
          : input.strategy === "liquidity-sweep"
            ? {
                pivotLookback: Number(input.pivotLookback),
                atrLen: Number(input.atrLen),
                atrMultSL: Number(input.atrMultSl),
                useVolumeFilter: Number(input.useVolumeFilter),
                useStructure: Number(input.useStructure),
                useWickFilter: Number(input.useWickFilter),
                volFilter: Number(input.volFilter),
                wickRatioMin: Number(input.wickRatioMin)
              }
            : input.strategy === "vwap-maker-mean-reversion"
              ? {
                  bandLength: Number(input.bandLength),
                  bandMult: Number(input.bandMult),
                  rsiLength: Number(input.rsiLength),
                  rsiLow: Number(input.rsiLow),
                  rsiHigh: Number(input.rsiHigh),
                  tpPct: Number(input.tpPct),
                  slPct: Number(input.slPct),
                  minDistancePct: Number(input.minDistancePct),
                  entryProximityPct: Number(input.entryProximityPct),
                  entryOffsetPct: Number(input.entryOffsetPct),
                  entryOffsetTicks: Number(input.entryOffsetTicks),
                  tickSize: Number(input.tickSize),
                  orderExpiryBars: Number(input.orderExpiryBars),
                  atrLength: Number(input.atrLength),
                  minAtrPct: Number(input.minAtrPct),
                  maxAtrPct: Number(input.maxAtrPct),
                  cooldownBars: Number(input.cooldownBars),
                  maxHoldBars: Number(input.maxHoldBars),
                  commissionRate: Number(input.commissionRate),
                  enableLongs: Number(input.enableLongs),
                  enableShorts: Number(input.enableShorts),
                  enableTrendFilter: Boolean(input.enableTrendFilter),
                  trendFilterTimeframe: String(input.trendFilterTimeframe),
                  trendFilterEmaLength: Number(input.trendFilterEmaLength),
                  trendFilterMode: String(input.trendFilterMode)
                }
              : input.strategy === "mtf-maker-pullback-scalper"
                ? {
                    enableShorts: Number(input.enableShorts),
                    htfTf: String(input.htfTf),
                    mtfTf: String(input.mtfTf),
                    htfEmaLen: Number(input.htfEmaLen),
                    htfAdxLen: Number(input.htfAdxLen),
                    htfAdxSmooth: Number(input.htfAdxSmooth),
                    htfAdxMin: Number(input.htfAdxMin),
                    minHtfDistPct: Number(input.minHtfDistPct),
                    maxHtfDistPct: Number(input.maxHtfDistPct),
                    mtfEmaLen: Number(input.mtfEmaLen),
                    mtfRsiLen: Number(input.mtfRsiLen),
                    mtfRsiShortMin: Number(input.mtfRsiShortMin),
                    useMtfVwap: Number(input.useMtfVwap),
                    requireMtfTouchValue: Number(input.requireMtfTouchValue),
                    ltfLookback: Number(input.ltfLookback),
                    sweepLookback: Number(input.sweepLookback),
                    minUpperWickPct: Number(input.minUpperWickPct),
                    requireBearishClose: Number(input.requireBearishClose),
                    entryOffsetPct: Number(input.entryOffsetPct),
                    minLimitDistancePct: Number(input.minLimitDistancePct),
                    orderExpiryBars: Number(input.orderExpiryBars),
                    tpPct: Number(input.tpPct),
                    slPct: Number(input.slPct),
                    maxHoldBars: Number(input.maxHoldBars),
                    enableNoFollowThroughExit: Number(input.enableNoFollowThroughExit),
                    noFtBars: Number(input.noFtBars),
                    minMoveInFavorPct: Number(input.minMoveInFavorPct),
                    atrLen: Number(input.atrLen),
                    minAtrPct: Number(input.minAtrPct),
                    maxAtrPct: Number(input.maxAtrPct),
                    antiPumpBodyPct: Number(input.antiPumpBodyPct),
                    antiPumpVolMult: Number(input.antiPumpVolMult),
                    antiPumpVolLen: Number(input.antiPumpVolLen),
                    nearRecentHighMaxPct: Number(input.nearRecentHighMaxPct),
                    conservativeLimitFill: Number(input.conservativeLimitFill),
                    limitFillBufferPct: Number(input.limitFillBufferPct),
                    commissionRate: Number(input.commissionRate),
                    makerFeeRate: Number(input.makerFeeRate),
                    takerFeeRate: Number(input.takerFeeRate),
                    entryFeeMode: String(input.entryFeeMode),
                    exitFeeMode: String(input.exitFeeMode),
                    slippagePct: Number(input.slippagePct),
                    slippageTicks: Number(input.slippageTicks),
                    tickSize: Number(input.tickSize)
                  }
                : {};

  return {
    symbol: input.symbol,
    ...(input.period ? { period: input.period } : {}),
    ...(input.from ? { from: input.from } : {}),
    ...(input.to ? { to: input.to } : {}),
    interval: input.interval,
    strategy: input.strategy,
    ...(Object.keys(strategyParams).length > 0 ? { strategyParams } : {}),
    ...(input.hmmRegimeFile ? { hmmRegimeFile: String(input.hmmRegimeFile) } : {}),
    ...(input.hmmTimeframe ? { hmmTimeframe: String(input.hmmTimeframe) } : {}),
    ...(input.hmmExploration !== undefined ? { hmmExploration: Boolean(input.hmmExploration) } : {}),
    ...(input.hmmAllowedRegimes
      ? {
          hmmAllowedRegimes: String(input.hmmAllowedRegimes)
            .split(",")
            .map((value) => Number(value.trim()))
            .filter((value) => Number.isFinite(value))
        }
      : {}),
    ...(input.hmmMinimumRegimeConfidence !== undefined
      ? { hmmMinimumRegimeConfidence: Number(input.hmmMinimumRegimeConfidence) }
      : {})
  };
}

function formatPct(value: number, decimals = 4): string {
  return value.toFixed(decimals);
}

function toCsvValue(value: string | number | boolean | null | undefined): string {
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
    "entryFeeRate",
    "exitFeeRate",
    "exitReason",
    "barsHeld",
    "setupType",
    "htfDistPct",
    "htfAdx",
    "mtfRsi",
    "mtfBodyPct",
    "ltfAtrPct",
    "upperWickPct",
    "nearRecentHighPct",
    "antiPump",
    "shortLimit",
    "orderWaitBars",
    "touchedLimit",
    "filled",
    "mfePct",
    "maePct",
    "signalTimestamp",
    "orderCreatedTimestamp",
    "entryTimestamp",
    "entry_hmm_regime",
    "entry_hmm_confidence",
    "entry_hmm_timeframe",
    "entry_hmm_probabilities",
    "exit_hmm_regime",
    "exit_hmm_confidence",
    "exit_hmm_timeframe",
    "exit_hmm_probabilities"
  ].join(",");

  const rows = result.trades.map((trade, index) => {
    const entryFeeRate = trade.entryFeeRate ?? trade.commissionRate ?? result.metrics.commissionRatePct / 100;
    const exitFeeRate = trade.exitFeeRate ?? trade.commissionRate ?? result.metrics.commissionRatePct / 100;
    const grossReturn =
      trade.side === "short"
        ? trade.entryPrice / trade.exitPrice - 1
        : trade.exitPrice / trade.entryPrice - 1;
    const grossPnlPct = grossReturn * 100;
    const feesPaidPct = (entryFeeRate + exitFeeRate) * 100;
    const entryIndex = indexByTimestamp.get(trade.entryTime.getTime());
    const exitIndex = indexByTimestamp.get(trade.exitTime.getTime());
    const barsHeld =
      entryIndex !== undefined && exitIndex !== undefined && exitIndex >= entryIndex
        ? exitIndex - entryIndex
        : null;
    const meta = trade.signalMeta ?? {};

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
      formatPct(entryFeeRate * 100),
      formatPct(exitFeeRate * 100),
      trade.exitType ?? "unknown",
      barsHeld ?? "",
      meta["setupType"] as string | undefined,
      meta["htfDistPct"] as number | undefined,
      meta["htfAdx"] as number | undefined,
      meta["mtfRsi"] as number | undefined,
      meta["mtfBodyPct"] as number | undefined,
      meta["ltfAtrPct"] as number | undefined,
      meta["upperWickPct"] as number | undefined,
      meta["nearRecentHighPct"] as number | undefined,
      meta["antiPump"] as boolean | undefined,
      meta["shortLimit"] as number | undefined,
      meta["orderWaitBars"] as number | undefined,
      meta["touchedLimit"] as boolean | undefined,
      meta["filled"] as boolean | undefined,
      trade.mfePct,
      trade.maePct,
      meta["signalTimestamp"] as string | undefined,
      meta["orderCreatedTimestamp"] as string | undefined,
      meta["entryTimestamp"] as string | undefined,
      trade.entryHmmRegime?.regime,
      trade.entryHmmRegime?.confidence,
      trade.entryHmmRegime?.timeframe,
      trade.entryHmmRegime?.probabilities
        ? JSON.stringify(trade.entryHmmRegime.probabilities)
        : undefined,
      trade.exitHmmRegime?.regime,
      trade.exitHmmRegime?.confidence,
      trade.exitHmmRegime?.timeframe,
      trade.exitHmmRegime?.probabilities
        ? JSON.stringify(trade.exitHmmRegime.probabilities)
        : undefined
    ];

    return values.map(toCsvValue).join(",");
  });

  const payload = [header, ...rows].join("\n");
  await writeFile(resolvedPath, payload, "utf-8");
}

async function exportDiagnosticsJson(result: BacktestResult, outputPath: string): Promise<void> {
  const resolvedPath = path.resolve(outputPath);
  await mkdir(path.dirname(resolvedPath), { recursive: true });

  const diagnostics = {
    bySymbol: summarizeBy(result.trades, (trade) => String((trade.signalMeta?.symbol as string | undefined) ?? result.request.symbol)),
    byMonth: summarizeBy(result.trades, (trade) => trade.exitTime.toISOString().slice(0, 7)),
    bySetupType: summarizeBy(result.trades, (trade) => String((trade.signalMeta?.setupType as string | undefined) ?? "unknown")),
    byExitReason: summarizeBy(result.trades, (trade) => trade.exitType ?? "unknown"),
    byAdxBucket: summarizeBy(result.trades, (trade) => bucketize(Number(trade.signalMeta?.htfAdx ?? NaN), [15, 20, 25, 30])),
    byAtrBucket: summarizeBy(result.trades, (trade) => bucketize(Number(trade.signalMeta?.ltfAtrPct ?? NaN), [0.05, 0.1, 0.2, 0.4, 0.8])),
    byHtfDistBucket: summarizeBy(result.trades, (trade) => bucketize(Number(trade.signalMeta?.htfDistPct ?? NaN), [-6, -4, -3, -2, -1, 0])),
    byMtfRsiBucket: summarizeBy(result.trades, (trade) => bucketize(Number(trade.signalMeta?.mtfRsi ?? NaN), [40, 45, 50, 55, 60, 65]))
  };

  await writeFile(resolvedPath, JSON.stringify(diagnostics, null, 2), "utf-8");
}

function summarizeBy(trades: Trade[], keyFn: (trade: Trade) => string): Array<Record<string, number | string>> {
  const groups = new Map<string, Trade[]>();

  for (const trade of trades) {
    const key = keyFn(trade);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, [trade]);
    } else {
      existing.push(trade);
    }
  }

  const rows: Array<Record<string, number | string>> = [];
  for (const [group, groupedTrades] of groups.entries()) {
    const wins = groupedTrades.filter((trade) => trade.returnPct > 0);
    const losses = groupedTrades.filter((trade) => trade.returnPct <= 0);
    const grossProfit = wins.reduce((acc, trade) => acc + trade.returnPct, 0);
    const grossLossAbs = Math.abs(losses.reduce((acc, trade) => acc + trade.returnPct, 0));
    const netProfitPct = groupedTrades.reduce((acc, trade) => acc + trade.returnPct, 0);
    const avgTradePct = groupedTrades.length === 0 ? 0 : netProfitPct / groupedTrades.length;
    const avgWin = wins.length === 0 ? 0 : grossProfit / wins.length;
    const avgLoss = losses.length === 0 ? 0 : losses.reduce((acc, trade) => acc + trade.returnPct, 0) / losses.length;
    const expectancy = avgTradePct;

    rows.push({
      group,
      trades: groupedTrades.length,
      winRate: groupedTrades.length === 0 ? 0 : Number(((wins.length / groupedTrades.length) * 100).toFixed(2)),
      profitFactor: grossLossAbs === 0 ? Number(grossProfit.toFixed(2)) : Number((grossProfit / grossLossAbs).toFixed(2)),
      netProfitPct: Number(netProfitPct.toFixed(2)),
      maxDrawdownPct: Number(computeMaxDrawdownPct(groupedTrades).toFixed(2)),
      averageTradePct: Number(avgTradePct.toFixed(4)),
      averageWin: Number(avgWin.toFixed(4)),
      averageLoss: Number(avgLoss.toFixed(4)),
      expectancy: Number(expectancy.toFixed(4)),
      maxLosingStreak: computeMaxLosingStreak(groupedTrades),
      tpCount: groupedTrades.filter((trade) => trade.exitType === "take-profit").length,
      slCount: groupedTrades.filter((trade) => trade.exitType === "stop-loss").length,
      noFollowThroughCount: groupedTrades.filter((trade) => trade.exitType === "no-follow-through").length,
      maxHoldCount: groupedTrades.filter((trade) => trade.exitType === "max-hold").length,
    });
  }

  return rows.sort((a, b) => String(a.group).localeCompare(String(b.group)));
}

function computeMaxDrawdownPct(trades: Trade[]): number {
  let equity = 100;
  let peak = equity;
  let maxDrawdown = 0;

  for (const trade of trades) {
    equity *= 1 + trade.returnPct / 100;
    if (equity > peak) {
      peak = equity;
    }

    if (peak > 0) {
      const drawdown = ((peak - equity) / peak) * 100;
      if (drawdown > maxDrawdown) {
        maxDrawdown = drawdown;
      }
    }
  }

  return maxDrawdown;
}

function computeMaxLosingStreak(trades: Trade[]): number {
  let max = 0;
  let current = 0;

  for (const trade of trades) {
    if (trade.returnPct <= 0) {
      current += 1;
      if (current > max) {
        max = current;
      }
      continue;
    }

    current = 0;
  }

  return max;
}

function bucketize(value: number, edges: number[]): string {
  if (!Number.isFinite(value)) {
    return "unknown";
  }

  if (value < edges[0]!) {
    return `<${edges[0]}`;
  }

  for (let i = 1; i < edges.length; i += 1) {
    const left = edges[i - 1]!;
    const right = edges[i]!;
    if (value < right) {
      return `${left}-${right}`;
    }
  }

  return `>=${edges[edges.length - 1]}`;
}
