import { describe, expect, it } from "vitest";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import { LiquiditySweepStrategy } from "../../../src/infrastructure/strategies/LiquiditySweepStrategy.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function candle(
  close: number,
  opts: Partial<{ open: number; high: number; low: number; volume: number }> = {},
  day = 1
): Candle {
  const open = opts.open ?? close;
  const high = opts.high ?? Math.max(open, close);
  const low = opts.low ?? Math.min(open, close);
  return {
    timestamp: new Date(Date.UTC(2024, 0, day, 0, 0, 0)),
    open,
    high,
    low,
    close,
    volume: opts.volume ?? 1000
  };
}

/**
 * Base 6-candle fixture that triggers a LONG signal at index 5.
 *
 * Indices 0-4 establish a confirmed pivot HIGH at 110 and pivot LOW at 93
 * (pivotLookback=2, confirmed at index 4).
 * Index 5: sweeps below lastLow=93 (low=88) and closes above it (close=96)
 *          → long base condition satisfied.
 *
 * Candle details:
 *   i=0: h=100, l=98, c=100
 *   i=1: h=102, l=97, c=100
 *   i=2: h=110, l=93, c=100  ← pivot high & low candidate
 *   i=3: h=103, l=98, c=100
 *   i=4: h=101, l=97, c=100  ← pivot confirmed: lastHigh=110, lastLow=93
 *   i=5: h=108, l=88, c=96, v=2000 ← sweep+reject: low=88<93, close=96>93
 *                                       high=108<110 → no short sweep
 *
 * ATR at i=5 (period=14, window i=1..5, count=5):
 *   TR[1]=max(5,2,3)=5  TR[2]=max(17,10,7)=17  TR[3]=max(5,3,2)=5
 *   TR[4]=max(4,1,3)=4  TR[5]=max(20,8,12)=20
 *   ATR = 51/5 = 10.2
 *   SL = 88 - 10.2 = 77.8
 *   TP = lastHigh = 110
 *
 * Wick shape at i=5 (open=100, close=96, low=88, high=108):
 *   body = 4, lowerWick = min(100,96)-88 = 8, upperWick = 108-max(100,96) = 8
 *   bullWickReject: 8 > 4*1.5=6 → true
 *   bearWickReject: 8 > 4*1.5=6 → true
 *
 * Volume: v[5]=2000, SMA(20) over i=0..5 = (5*1000+2000)/6 ≈ 1167
 *   volOk: 2000 > 1167*1.0 → true
 *
 * Structure at i=5: prevLow=null (only one pivot low confirmed) → bullStructure=false
 * Therefore structure filter SUPPRESSES the long signal.
 * Use useStructure=false for the base long test.
 */
function buildLongFixture(): Candle[] {
  return [
    candle(100, { high: 100, low: 98 }),         // i=0
    candle(100, { high: 102, low: 97 }),          // i=1
    candle(100, { high: 110, low: 93 }),          // i=2 — pivot candidate
    candle(100, { high: 103, low: 98 }),          // i=3
    candle(100, { high: 101, low: 97 }),          // i=4 — pivot confirmed
    candle(96,  { open: 100, high: 108, low: 88, volume: 2000 })  // i=5 — signal
  ];
}

/**
 * Base 6-candle fixture that triggers a SHORT signal at index 5.
 *
 * Same pivot setup. Index 5: sweeps above lastHigh=110 (high=115), close=108<110.
 *   i=5: h=115, l=101, c=108, v=2000 ← sweep+reject: high=115>110, close=108<110
 *
 * ATR at i=5 (window i=1..5, count=5):
 *   TR[1]=5  TR[2]=17  TR[3]=5  TR[4]=4
 *   TR[5]=max(14,15,1)=15
 *   ATR = 46/5 = 9.2
 *   SL = 115 + 9.2 = 124.2
 *   TP = lastLow = 93
 *
 * Wick shape at i=5 (open=100, close=108, low=101, high=115):
 *   body = 8, upperWick = 115-max(100,108) = 7, lowerWick = min(100,108)-101 = -1 → 0 (capped)
 *   Wait: lowerWick = min(open,close)-low = min(100,108)-101 = 100-101 = -1
 *   bearWickReject: 7 > 8*1.5=12 → false! So wick filter would suppress short.
 *
 * Use useWickFilter=false for the base short test.
 * (Structure also suppresses since prevHigh=null → use useStructure=false too.)
 */
function buildShortFixture(): Candle[] {
  return [
    candle(100, { high: 100, low: 98 }),          // i=0
    candle(100, { high: 102, low: 97 }),           // i=1
    candle(100, { high: 110, low: 93 }),           // i=2 — pivot candidate
    candle(100, { high: 103, low: 98 }),           // i=3
    candle(100, { high: 101, low: 97 }),           // i=4 — pivot confirmed
    candle(108, { open: 100, high: 115, low: 101, volume: 2000 }) // i=5 — signal
  ];
}

/**
 * Extended fixture (9 candles) that establishes TWO pivot lows and tests structure filter.
 *
 * pivotLookback=2. Pivot confirmed at index i when i >= 2*2 = 4.
 *
 *  i=0: h=105, l=103, c=104
 *  i=1: h=103, l=101, c=102   ← needed as lower neighbor of pivot candidate at i=2
 *  i=2: h=102, l=96,  c=100   ← pivot low candidate at 96
 *  i=3: h=103, l=101, c=102
 *  i=4: h=105, l=103, c=104   ← pivot confirmed: lastLow=96, prevLow=null
 *                               also pivot high candidate at i=2 (102): 103 > 102? YES → also confirmed
 *                               → lastHigh=102, prevHigh=null
 *  i=5: h=104, l=90,  c=89   ← second pivot low candidate (c<lastLow=96 → rejectLow false, no early signal)
 *  i=6: h=103, l=101, c=102
 *  i=7: h=106, l=104, c=105   ← pivot confirmed at i=5: lastLow=90, prevLow=96
 *                               also pivot HIGH at i=5? h[5]=104; left/right 103 and 101 < 104 → yes
 *                               → lastHigh=104, prevHigh=102
 *  i=8: h=103, l=85,  c=92, open=100  ← sweep: low=85<90(lastLow), close=92>90 → long base
 *       does NOT sweep lastHigh=104 (high=103<104) → no short
 *
 * With useStructure=true: bullStructure = lastLow(90) > prevLow(96) = false → suppressed
 * With useStructure=false: signal fires (1 signal)
 */
function buildStructureFixture(): Candle[] {
  return [
    candle(104, { high: 105, low: 103 }),           // i=0
    candle(102, { high: 103, low: 101 }),            // i=1
    candle(100, { high: 102, low: 96 }),             // i=2 — pivot H(102)/L(96) candidate
    candle(102, { high: 103, low: 101 }),            // i=3
    candle(104, { high: 105, low: 103 }),            // i=4 — confirms first pivot
    candle(89,  { high: 104, low: 90 }),             // i=5 — second pivot L(90) candidate; close<prevLow so no early signal
    candle(102, { high: 103, low: 101 }),            // i=6
    candle(105, { high: 106, low: 104 }),            // i=7 — confirms second pivot (prevLow=96, lastLow=90)
    candle(92,  { open: 100, high: 103, low: 85, volume: 2000 })  // i=8 — signal
  ];
}

// ---------------------------------------------------------------------------
// Constructor validation
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — constructor", () => {
  it("falla si pivotLookback es menor que 2", () => {
    expect(
      () => new LiquiditySweepStrategy({
        pivotLookback: 1, atrLen: 14, atrMultSL: 1.0,
        useVolumeFilter: false, useStructure: false, useWickFilter: false,
        volFilter: 1.0, wickRatioMin: 1.5
      })
    ).toThrow(/pivotLookback/i);
  });

  it("falla si pivotLookback no es entero", () => {
    expect(
      () => new LiquiditySweepStrategy({
        pivotLookback: 2.5, atrLen: 14, atrMultSL: 1.0,
        useVolumeFilter: false, useStructure: false, useWickFilter: false,
        volFilter: 1.0, wickRatioMin: 1.5
      })
    ).toThrow(/pivotLookback/i);
  });

  it("falla si atrLen es menor que 1", () => {
    expect(
      () => new LiquiditySweepStrategy({
        pivotLookback: 14, atrLen: 0, atrMultSL: 1.0,
        useVolumeFilter: false, useStructure: false, useWickFilter: false,
        volFilter: 1.0, wickRatioMin: 1.5
      })
    ).toThrow(/atrLen/i);
  });

  it("falla si atrMultSL es negativo", () => {
    expect(
      () => new LiquiditySweepStrategy({
        pivotLookback: 14, atrLen: 14, atrMultSL: -0.1,
        useVolumeFilter: false, useStructure: false, useWickFilter: false,
        volFilter: 1.0, wickRatioMin: 1.5
      })
    ).toThrow(/atrMultSL/i);
  });
});

// ---------------------------------------------------------------------------
// Insufficient data
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — datos insuficientes", () => {
  it("devuelve señales vacías si no hay velas", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });
    expect(strategy.generateSignals([])).toHaveLength(0);
  });

  it("devuelve señales vacías cuando no hay suficientes velas para confirmar pivotes", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });
    // Need 2*2=4 candles before a pivot can be confirmed; with 3 candles, never fires
    const candles = [candle(100), candle(110), candle(90)];
    expect(strategy.generateSignals(candles)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Long signal
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — señal larga (long)", () => {
  it("genera señal BUY cuando el precio barre por debajo de lastLow y cierra encima", () => {
    // Disable structure filter because only one pivot low is confirmed (prevLow is null)
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    const signals = strategy.generateSignals(buildLongFixture());

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: 5,
      action: "buy",
      entrySide: "long",
      entryPrice: 96,         // close at signal candle
      stopLossPrice: 77.8,    // low(88) - ATR(10.2)*1.0
      takeProfitPrice: 110    // lastHigh
    });
  });
});

// ---------------------------------------------------------------------------
// Short signal
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — señal corta (short)", () => {
  it("genera señal SELL cuando el precio barre por encima de lastHigh y cierra debajo", () => {
    // Disable structure and wick filters (wick ratio fails for this candle shape)
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    const signals = strategy.generateSignals(buildShortFixture());

    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      index: 5,
      action: "sell",
      entrySide: "short",
      entryPrice: 108,        // close at signal candle
      stopLossPrice: 124.2,   // high(115) + ATR(9.2)*1.0
      takeProfitPrice: 93     // lastLow
    });
  });
});

// ---------------------------------------------------------------------------
// Volume filter
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — filtro de volumen", () => {
  it("no suprime señal cuando useVolumeFilter=false aunque el volumen sea bajo", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    // All candles same volume so SMA == current volume → would fail volume check
    const fixture = buildLongFixture().map((c) => ({ ...c, volume: 1000 }));
    expect(strategy.generateSignals(fixture)).toHaveLength(1);
  });

  it("suprime señal cuando el volumen de la señal es igual al promedio y volFilter=1.0", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: true, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    // All candles volume=1000 → SMA=1000, current=1000, 1000 > 1000*1.0 = false → suppressed
    const fixture = buildLongFixture().map((c) => ({ ...c, volume: 1000 }));
    expect(strategy.generateSignals(fixture)).toHaveLength(0);
  });

  it("permite señal cuando el volumen de la señal supera el promedio con useVolumeFilter=true", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: true, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    // Signal candle has volume=2000 > SMA ≈ 1167 → volOk = true
    expect(strategy.generateSignals(buildLongFixture())).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Wick filter
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — filtro de mecha", () => {
  /**
   * Candle shape for wick-filter long test:
   *   open=100, close=95, low=92, high=108
   *   body = 5, lowerWick = min(100,95)-92 = 3, 3 > 5*1.5=7.5? NO → filter suppresses
   */
  function buildWickFailLongFixture(): Candle[] {
    const base = buildLongFixture().slice(0, 5);
    base.push(candle(95, { open: 100, high: 108, low: 92, volume: 2000 }));
    return base;
  }

  /**
   * Candle shape for wick-filter long PASS test:
   *   open=100, close=96, low=88, high=108 (same as buildLongFixture index 5)
   *   body=4, lowerWick=96-88=8, 8 > 4*1.5=6 → passes
   */
  it("suprime señal BUY cuando la mecha inferior no supera el ratio minimo", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: true,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    expect(strategy.generateSignals(buildWickFailLongFixture())).toHaveLength(0);
  });

  it("permite señal BUY cuando la mecha inferior supera el ratio minimo", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: true,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    // buildLongFixture signal candle: body=4, lowerWick=8, 8>6 → passes
    expect(strategy.generateSignals(buildLongFixture())).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Structure filter
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — filtro de estructura de mercado", () => {
  it("suprime señal BUY cuando la estructura es bajista (lastLow < prevLow)", () => {
    // The structure fixture has lastLow=93 < prevLow=96 → bullStructure=false
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: true, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    expect(strategy.generateSignals(buildStructureFixture())).toHaveLength(0);
  });

  it("permite señal BUY cuando useStructure=false aunque la estructura sea bajista", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    expect(strategy.generateSignals(buildStructureFixture())).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Visual data
// ---------------------------------------------------------------------------

describe("LiquiditySweepStrategy — datos visuales", () => {
  it("devuelve exactamente 2 series de indicadores en el panel de precio", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    const { indicatorSeries } = strategy.generateVisualData(buildLongFixture());

    expect(indicatorSeries).toHaveLength(2);
    expect(indicatorSeries[0]?.key).toBe("liquidity-high");
    expect(indicatorSeries[1]?.key).toBe("liquidity-low");
    indicatorSeries.forEach((s) => expect(s.panel).toBe("price"));
  });

  it("la longitud de cada serie coincide con el numero de velas", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    const candles = buildLongFixture();
    const { indicatorSeries } = strategy.generateVisualData(candles);

    indicatorSeries.forEach((s) => expect(s.values).toHaveLength(candles.length));
  });

  it("los primeros elementos de las series son null antes de que se confirme el primer pivote", () => {
    const strategy = new LiquiditySweepStrategy({
      pivotLookback: 2, atrLen: 14, atrMultSL: 1.0,
      useVolumeFilter: false, useStructure: false, useWickFilter: false,
      volFilter: 1.0, wickRatioMin: 1.5
    });

    const { indicatorSeries } = strategy.generateVisualData(buildLongFixture());
    // Pivot is confirmed at index 4 (= 2*pivotLookback), so indices 0-3 are null
    const highSeries = indicatorSeries[0]!.values;
    const lowSeries = indicatorSeries[1]!.values;
    expect(highSeries.slice(0, 4)).toEqual([null, null, null, null]);
    expect(lowSeries.slice(0, 4)).toEqual([null, null, null, null]);
    expect(highSeries[4]).toBe(110);
    expect(lowSeries[4]).toBe(93);
  });
});
