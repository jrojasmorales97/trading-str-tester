import { describe, expect, it } from "vitest";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import { BreakReentryH4RangeStrategy } from "../../../src/infrastructure/strategies/BreakReentryH4RangeStrategy.js";

function candleAtHour(hour: number, close: number, day = 1): Candle {
  return {
    timestamp: new Date(Date.UTC(2024, 0, day, hour, 0, 0, 0)),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1000
  };
}

function legacyStrategy(): BreakReentryH4RangeStrategy {
  return new BreakReentryH4RangeStrategy({
    minBreakoutAtr: 0,
    stopBufferAtr: 0,
    atrPeriod: 14
  });
}

describe("BreakReentryH4RangeStrategy", () => {
  it("genera BUY con SL por swing y TP 2R tras ruptura bajista y reentrada", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 105),
      candleAtHour(2, 95),
      candleAtHour(3, 100),
      { ...candleAtHour(4, 94), low: 93 },
      candleAtHour(5, 96),
      { ...candleAtHour(6, 97), open: 98 }
    ];

    const strategy = legacyStrategy();
    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: 6,
      action: "buy",
      entrySide: "long",
      entryPrice: 98,
      stopLossPrice: 93,
      takeProfitPrice: 108
    });
  });

  it("genera SELL con SL por swing y TP 2R tras ruptura alcista y reentrada", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 105),
      candleAtHour(2, 95),
      candleAtHour(3, 100),
      { ...candleAtHour(4, 106), high: 108 },
      candleAtHour(5, 104),
      { ...candleAtHour(6, 103), open: 102 }
    ];

    const strategy = legacyStrategy();
    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: 6,
      action: "sell",
      entrySide: "short",
      entryPrice: 102,
      stopLossPrice: 108,
      takeProfitPrice: 90
    });
  });

  it("en short usa el ultimo maximo visible y no el maximo absoluto de ruptura", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 105),
      candleAtHour(2, 95),
      candleAtHour(3, 100),
      { ...candleAtHour(4, 106), high: 115 },
      { ...candleAtHour(5, 107), high: 112 },
      { ...candleAtHour(6, 106.5), high: 113 },
      { ...candleAtHour(7, 104), high: 108 },
      { ...candleAtHour(8, 103), open: 102 }
    ];

    const strategy = legacyStrategy();
    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: 8,
      action: "sell",
      entrySide: "short",
      entryPrice: 102,
      stopLossPrice: 113,
      takeProfitPrice: 80
    });
  });

  it("en long usa el ultimo minimo visible y no el minimo absoluto de ruptura", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 105),
      candleAtHour(2, 95),
      candleAtHour(3, 100),
      { ...candleAtHour(4, 94), low: 85 },
      { ...candleAtHour(5, 93), low: 87 },
      { ...candleAtHour(6, 92.5), low: 86 },
      { ...candleAtHour(7, 96), low: 89 },
      { ...candleAtHour(8, 97), open: 98 }
    ];

    const strategy = legacyStrategy();
    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: 8,
      action: "buy",
      entrySide: "long",
      entryPrice: 98,
      stopLossPrice: 86,
      takeProfitPrice: 122
    });
  });

  it("no emite trigger si no existe vela siguiente tras la reentrada", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 105),
      candleAtHour(2, 95),
      candleAtHour(3, 100),
      candleAtHour(4, 94),
      candleAtHour(5, 96)
    ];

    const strategy = legacyStrategy();
    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(0);
  });

  it("expone series visuales de rango H4", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 105),
      candleAtHour(2, 95),
      candleAtHour(3, 100),
      candleAtHour(4, 101),
      candleAtHour(5, 102),
      candleAtHour(6, 99)
    ];

    const strategy = legacyStrategy();
    const visual = strategy.generateVisualData(candles);

    expect(visual.indicatorSeries).toHaveLength(4);
    expect(visual.indicatorSeries.map((series) => series.key)).toEqual([
      "h4-range-high",
      "h4-range-low",
      "h4-swing-high-detected",
      "h4-swing-low-detected"
    ]);
    expect(visual.indicatorSeries[0]?.values.length).toBe(candles.length);
    expect(visual.indicatorSeries[1]?.values.length).toBe(candles.length);
    expect(visual.indicatorSeries[2]?.values.length).toBe(candles.length);
    expect(visual.indicatorSeries[3]?.values.length).toBe(candles.length);
  });

  it("expone el nombre de estrategia esperado", () => {
    const strategy = new BreakReentryH4RangeStrategy();
    expect(strategy.name).toBe("break-reentry-h4-range");
  });

  it("filtra ruptura debil cuando no supera minBreakoutAtr", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 102),
      candleAtHour(2, 98),
      candleAtHour(3, 100),
      { ...candleAtHour(4, 102.02), high: 102.2, low: 101.8 },
      candleAtHour(5, 101),
      { ...candleAtHour(6, 100.8), open: 100.7 }
    ];

    const strategy = new BreakReentryH4RangeStrategy({
      minBreakoutAtr: 0.3,
      stopBufferAtr: 0,
      atrPeriod: 14
    });

    const signals = strategy.generateSignals(candles);
    expect(signals).toHaveLength(0);
  });

  it("agrega buffer ATR al stop loss", () => {
    const candles: Candle[] = [
      candleAtHour(0, 100),
      candleAtHour(1, 105),
      candleAtHour(2, 95),
      candleAtHour(3, 100),
      { ...candleAtHour(4, 106), high: 108 },
      candleAtHour(5, 104),
      { ...candleAtHour(6, 103), open: 102 }
    ];

    const strategy = new BreakReentryH4RangeStrategy({
      minBreakoutAtr: 0,
      stopBufferAtr: 0.5,
      atrPeriod: 14
    });
    const signals = strategy.generateSignals(candles);

    expect(signals).toHaveLength(1);
    expect((signals[0]?.stopLossPrice ?? 0)).toBeGreaterThan(108);
  });
});
