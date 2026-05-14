import type { IStrategyFactory } from "../../application/ports/IStrategyFactory.js";
import type { StrategyParamValue } from "../../domain/entities/Backtest.js";
import type { IStrategy } from "../../domain/strategies/IStrategy.js";
import { BreakReentryH4RangeStrategy } from "./BreakReentryH4RangeStrategy.js";
import { FractalEmaTrendStrategy } from "./FractalEmaTrendStrategy.js";
import { LiquiditySweepStrategy } from "./LiquiditySweepStrategy.js";
import { MtfMakerPullbackScalperStrategy } from "./MtfMakerPullbackScalperStrategy.js";
import { RsiEmaStrategy } from "./RsiEmaStrategy.js";
import { SmaCrossoverStrategy } from "./SmaCrossoverStrategy.js";
import { VwapMakerMeanReversionStrategy } from "./VwapMakerMeanReversionStrategy.js";

export class StrategyFactory implements IStrategyFactory {
  create(name: string, params?: Record<string, StrategyParamValue>): IStrategy {
    if (name === "sma-crossover") {
      const shortWindow = numberParam(params, "shortWindow", 10);
      const longWindow = numberParam(params, "longWindow", 30);
      return new SmaCrossoverStrategy(shortWindow, longWindow);
    }

    if (name === "rsi-ema") {
      const emaPeriod = numberParam(params, "emaPeriod", 20);
      const rsiPeriod = numberParam(params, "rsiPeriod", 14);
      const oversold = numberParam(params, "oversold", 30);
      const overbought = numberParam(params, "overbought", 70);
      return new RsiEmaStrategy(emaPeriod, rsiPeriod, oversold, overbought);
    }

    if (name === "break-reentry-h4-range") {
      const minBreakoutAtr = numberParam(params, "minBreakoutAtr", 0.2);
      const stopBufferAtr = numberParam(params, "stopBufferAtr", 0.15);
      const atrPeriod = numberParam(params, "atrPeriod", 14);
      return new BreakReentryH4RangeStrategy({
        minBreakoutAtr,
        stopBufferAtr,
        atrPeriod
      });
    }

    if (name === "liquidity-sweep") {
      const pivotLookback = numberParam(params, "pivotLookback", 14);
      const atrLen = numberParam(params, "atrLen", 14);
      const atrMultSL = numberParam(params, "atrMultSL", 1.0);
      const useVolumeFilter = booleanParam(params, "useVolumeFilter", true);
      const useStructure = booleanParam(params, "useStructure", true);
      const useWickFilter = booleanParam(params, "useWickFilter", true);
      const volFilter = numberParam(params, "volFilter", 1.0);
      const wickRatioMin = numberParam(params, "wickRatioMin", 1.5);
      return new LiquiditySweepStrategy({
        pivotLookback,
        atrLen,
        atrMultSL,
        useVolumeFilter,
        useStructure,
        useWickFilter,
        volFilter,
        wickRatioMin
      });
    }

    if (name === "fractal-ema-trend") {
      return new FractalEmaTrendStrategy();
    }

    if (name === "vwap-maker-mean-reversion") {
      return new VwapMakerMeanReversionStrategy({
        bandLength: numberParam(params, "bandLength", 80),
        bandMult: numberParam(params, "bandMult", 1.5),
        rsiLength: numberParam(params, "rsiLength", 5),
        rsiLow: numberParam(params, "rsiLow", 25),
        rsiHigh: numberParam(params, "rsiHigh", 75),
        tpPct: numberParam(params, "tpPct", 0.25),
        slPct: numberParam(params, "slPct", 0.8),
        minDistancePct: numberParam(params, "minDistancePct", 0.05),
        entryProximityPct: numberParam(params, "entryProximityPct", 0.05),
        entryOffsetPct: numberParam(params, "entryOffsetPct", 0.05),
        entryOffsetTicks: numberParam(params, "entryOffsetTicks", 0),
        tickSize: numberParam(params, "tickSize", 0),
        orderExpiryBars: numberParam(params, "orderExpiryBars", 2),
        atrLength: numberParam(params, "atrLength", 14),
        minAtrPct: numberParam(params, "minAtrPct", 0.04),
        maxAtrPct: numberParam(params, "maxAtrPct", 2),
        cooldownBars: numberParam(params, "cooldownBars", 2),
        maxHoldBars: numberParam(params, "maxHoldBars", 30),
        commissionRate: numberParam(params, "commissionRate", 0.0004),
        enableLongs: booleanParam(params, "enableLongs", true),
        enableShorts: booleanParam(params, "enableShorts", true),
        enableTrendFilter: booleanParam(params, "enableTrendFilter", false),
        trendFilterTimeframe: stringParam(params, "trendFilterTimeframe", "5m"),
        trendFilterEmaLength: numberParam(params, "trendFilterEmaLength", 200),
        trendFilterMode: stringParam(params, "trendFilterMode", "shorts-below-ema")
      });
    }

    if (name === "mtf-maker-pullback-scalper") {
      return new MtfMakerPullbackScalperStrategy({
        enableShorts: booleanParam(params, "enableShorts", true),
        htfTf: stringParam(params, "htfTf", "15m"),
        mtfTf: stringParam(params, "mtfTf", "5m"),
        htfEmaLen: numberParam(params, "htfEmaLen", 50),
        htfAdxLen: numberParam(params, "htfAdxLen", 14),
        htfAdxSmooth: numberParam(params, "htfAdxSmooth", 14),
        htfAdxMin: numberParam(params, "htfAdxMin", 16),
        minHtfDistPct: numberParam(params, "minHtfDistPct", 0),
        maxHtfDistPct: numberParam(params, "maxHtfDistPct", 4.5),
        mtfEmaLen: numberParam(params, "mtfEmaLen", 20),
        mtfRsiLen: numberParam(params, "mtfRsiLen", 3),
        mtfRsiShortMin: numberParam(params, "mtfRsiShortMin", 48),
        useMtfVwap: booleanParam(params, "useMtfVwap", false),
        requireMtfTouchValue: booleanParam(params, "requireMtfTouchValue", false),
        ltfLookback: numberParam(params, "ltfLookback", 5),
        sweepLookback: numberParam(params, "sweepLookback", 5),
        minUpperWickPct: numberParam(params, "minUpperWickPct", 15),
        requireBearishClose: booleanParam(params, "requireBearishClose", false),
        entryOffsetPct: numberParam(params, "entryOffsetPct", 0.01),
        minLimitDistancePct: numberParam(params, "minLimitDistancePct", 0.01),
        orderExpiryBars: numberParam(params, "orderExpiryBars", 4),
        tpPct: numberParam(params, "tpPct", 0.3),
        slPct: numberParam(params, "slPct", 0.45),
        maxHoldBars: numberParam(params, "maxHoldBars", 5),
        enableNoFollowThroughExit: booleanParam(params, "enableNoFollowThroughExit", true),
        noFtBars: numberParam(params, "noFtBars", 3),
        minMoveInFavorPct: numberParam(params, "minMoveInFavorPct", 0.05),
        atrLen: numberParam(params, "atrLen", 14),
        minAtrPct: numberParam(params, "minAtrPct", 0.04),
        maxAtrPct: numberParam(params, "maxAtrPct", 0.75),
        antiPumpBodyPct: numberParam(params, "antiPumpBodyPct", 65),
        antiPumpVolMult: numberParam(params, "antiPumpVolMult", 2.5),
        antiPumpVolLen: numberParam(params, "antiPumpVolLen", 20),
        nearRecentHighMaxPct: numberParam(params, "nearRecentHighMaxPct", 0.18),
        conservativeLimitFill: booleanParam(params, "conservativeLimitFill", false),
        limitFillBufferPct: numberParam(params, "limitFillBufferPct", 0),
        commissionRate: numberParam(params, "commissionRate", 0.00035),
        makerFeeRate: numberParam(params, "makerFeeRate", 0.0002),
        takerFeeRate: numberParam(params, "takerFeeRate", 0.0005),
        entryFeeMode: stringParam(params, "entryFeeMode", "maker") as "maker" | "taker",
        exitFeeMode: stringParam(params, "exitFeeMode", "taker") as "maker" | "taker",
        slippagePct: numberParam(params, "slippagePct", 0),
        slippageTicks: numberParam(params, "slippageTicks", 0),
        tickSize: numberParam(params, "tickSize", 0)
      });
    }

    throw new Error(`Estrategia no soportada: ${name}`);
  }

  supportedStrategies(): string[] {
    return [
      "sma-crossover",
      "rsi-ema",
      "break-reentry-h4-range",
      "liquidity-sweep",
      "fractal-ema-trend",
      "vwap-maker-mean-reversion",
      "mtf-maker-pullback-scalper"
    ];
  }
}

function numberParam(
  params: Record<string, StrategyParamValue> | undefined,
  key: string,
  fallback: number
): number {
  const value = params?.[key];
  return typeof value === "number" ? value : fallback;
}

function booleanParam(
  params: Record<string, StrategyParamValue> | undefined,
  key: string,
  fallback: boolean
): boolean {
  const value = params?.[key];
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return fallback;
}

function stringParam(
  params: Record<string, StrategyParamValue> | undefined,
  key: string,
  fallback: string
): string {
  const value = params?.[key];
  return typeof value === "string" && value.length > 0 ? value : fallback;
}
