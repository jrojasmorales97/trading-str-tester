import type { IStrategyFactory } from "../../application/ports/IStrategyFactory.js";
import type { StrategyParamValue } from "../../domain/entities/Backtest.js";
import type { IStrategy } from "../../domain/strategies/IStrategy.js";
import { BreakReentryH4RangeStrategy } from "./BreakReentryH4RangeStrategy.js";
import { FractalEmaTrendStrategy } from "./FractalEmaTrendStrategy.js";
import { LiquiditySweepStrategy } from "./LiquiditySweepStrategy.js";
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

    throw new Error(`Estrategia no soportada: ${name}`);
  }

  supportedStrategies(): string[] {
    return [
      "sma-crossover",
      "rsi-ema",
      "break-reentry-h4-range",
      "liquidity-sweep",
      "fractal-ema-trend",
      "vwap-maker-mean-reversion"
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
