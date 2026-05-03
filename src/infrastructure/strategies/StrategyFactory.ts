import type { IStrategyFactory } from "../../application/ports/IStrategyFactory.js";
import type { IStrategy } from "../../domain/strategies/IStrategy.js";
import { BreakReentryH4RangeStrategy } from "./BreakReentryH4RangeStrategy.js";
import { LiquiditySweepStrategy } from "./LiquiditySweepStrategy.js";
import { RsiEmaStrategy } from "./RsiEmaStrategy.js";
import { SmaCrossoverStrategy } from "./SmaCrossoverStrategy.js";

export class StrategyFactory implements IStrategyFactory {
  create(name: string, params?: Record<string, number>): IStrategy {
    if (name === "sma-crossover") {
      const shortWindow = params?.shortWindow ?? 10;
      const longWindow = params?.longWindow ?? 30;
      return new SmaCrossoverStrategy(shortWindow, longWindow);
    }

    if (name === "rsi-ema") {
      const emaPeriod = params?.emaPeriod ?? 20;
      const rsiPeriod = params?.rsiPeriod ?? 14;
      const oversold = params?.oversold ?? 30;
      const overbought = params?.overbought ?? 70;
      return new RsiEmaStrategy(emaPeriod, rsiPeriod, oversold, overbought);
    }

    if (name === "break-reentry-h4-range") {
      const minBreakoutAtr = params?.minBreakoutAtr ?? 0.2;
      const stopBufferAtr = params?.stopBufferAtr ?? 0.15;
      const atrPeriod = params?.atrPeriod ?? 14;
      return new BreakReentryH4RangeStrategy({
        minBreakoutAtr,
        stopBufferAtr,
        atrPeriod
      });
    }

    if (name === "liquidity-sweep") {
      const pivotLookback = params?.pivotLookback ?? 14;
      const atrLen = params?.atrLen ?? 14;
      const atrMultSL = params?.atrMultSL ?? 1.0;
      const useVolumeFilter = (params?.useVolumeFilter ?? 1) !== 0;
      const useStructure = (params?.useStructure ?? 1) !== 0;
      const useWickFilter = (params?.useWickFilter ?? 1) !== 0;
      const volFilter = params?.volFilter ?? 1.0;
      const wickRatioMin = params?.wickRatioMin ?? 1.5;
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

    throw new Error(`Estrategia no soportada: ${name}`);
  }

  supportedStrategies(): string[] {
    return ["sma-crossover", "rsi-ema", "break-reentry-h4-range", "liquidity-sweep"];
  }
}
