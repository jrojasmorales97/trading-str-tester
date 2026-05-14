import { describe, expect, it } from "vitest";
import type { Candle } from "../../../src/domain/entities/Candle.js";
import {
  MtfMakerPullbackScalperStrategy,
  type MtfMakerPullbackScalperOptions
} from "../../../src/infrastructure/strategies/MtfMakerPullbackScalperStrategy.js";

const BASE_OPTIONS: MtfMakerPullbackScalperOptions = {
  enableShorts: true,
  htfTf: "15m",
  mtfTf: "5m",
  htfEmaLen: 3,
  htfAdxLen: 3,
  htfAdxSmooth: 3,
  htfAdxMin: 0,
  minHtfDistPct: 0,
  maxHtfDistPct: 10,
  mtfEmaLen: 3,
  mtfRsiLen: 2,
  mtfRsiShortMin: 0,
  useMtfVwap: false,
  requireMtfTouchValue: false,
  ltfLookback: 3,
  sweepLookback: 3,
  minUpperWickPct: 0,
  requireBearishClose: false,
  entryOffsetPct: 0.01,
  minLimitDistancePct: 0,
  orderExpiryBars: 4,
  tpPct: 0.3,
  slPct: 0.45,
  maxHoldBars: 5,
  enableNoFollowThroughExit: true,
  noFtBars: 2,
  minMoveInFavorPct: 0.2,
  atrLen: 3,
  minAtrPct: 0,
  maxAtrPct: 100,
  antiPumpBodyPct: 100,
  antiPumpVolMult: 10,
  antiPumpVolLen: 3,
  nearRecentHighMaxPct: 100,
  conservativeLimitFill: false,
  limitFillBufferPct: 0,
  commissionRate: 0.00035,
  makerFeeRate: 0.0002,
  takerFeeRate: 0.0005,
  entryFeeMode: "maker",
  exitFeeMode: "taker",
  slippagePct: 0,
  slippageTicks: 0,
  tickSize: 0.000001,
};

function candle(minute: number, close: number): Candle {
  return {
    timestamp: new Date(Date.UTC(2024, 0, 1, 0, minute, 0)),
    open: close,
    high: close + 0.0001,
    low: close - 0.0001,
    close,
    volume: 1000,
  };
}

function seedCandles(): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < 80; i += 1) {
    candles.push(candle(i, 1 - i * 0.0004));
  }

  return candles;
}

describe("MtfMakerPullbackScalperStrategy", () => {
  it("genera senales con meta de setup cuando una limit short se ejecuta", () => {
    const strategy = new MtfMakerPullbackScalperStrategy(BASE_OPTIONS);
    const candles = seedCandles();
    candles.push({ ...candle(80, 0.969), high: 0.9702, low: 0.9685, close: 0.9689 });
    candles.push({ ...candle(81, 0.9688), high: 0.9703, low: 0.9682, close: 0.9686 });

    const visual = strategy.generateVisualData(candles);
    const entrySignal = visual.signals.find((signal) => signal.action === "sell" && signal.entrySide === "short");

    expect(entrySignal).toBeDefined();
    expect(entrySignal?.meta?.setupType).toBeDefined();
    expect(entrySignal?.makerFeeRate).toBe(BASE_OPTIONS.makerFeeRate);
    expect(entrySignal?.entryFeeMode).toBe("maker");
  });

  it("emite close no-follow-through cuando no hay avance favorable", () => {
    const strategy = new MtfMakerPullbackScalperStrategy({
      ...BASE_OPTIONS,
      noFtBars: 1,
      minMoveInFavorPct: 0.3,
      maxHoldBars: 10,
    });

    const candles = seedCandles();
    candles.push({ ...candle(80, 0.969), high: 0.9702, low: 0.9685, close: 0.9689 });
    candles.push({ ...candle(81, 0.9688), high: 0.9703, low: 0.9687, close: 0.9688 });
    candles.push({ ...candle(82, 0.9687), high: 0.9692, low: 0.9686, close: 0.9687 });

    const signals = strategy.generateSignals(candles);
    const closeSignal = signals.find((signal) => signal.action === "buy" && signal.closeReason === "no-follow-through");

    expect(closeSignal).toBeDefined();
  });
});
