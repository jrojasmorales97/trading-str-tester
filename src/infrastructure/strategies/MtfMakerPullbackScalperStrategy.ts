import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  StrategyIndicatorSeries,
  StrategySignal,
  StrategyVisualData
} from "../../domain/strategies/IStrategy.js";

export interface MtfMakerPullbackScalperOptions {
  enableShorts: boolean;
  htfTf: string;
  mtfTf: string;
  htfEmaLen: number;
  htfAdxLen: number;
  htfAdxSmooth: number;
  htfAdxMin: number;
  minHtfDistPct: number;
  maxHtfDistPct: number;
  mtfEmaLen: number;
  mtfRsiLen: number;
  mtfRsiShortMin: number;
  useMtfVwap: boolean;
  requireMtfTouchValue: boolean;
  ltfLookback: number;
  sweepLookback: number;
  minUpperWickPct: number;
  requireBearishClose: boolean;
  entryOffsetPct: number;
  minLimitDistancePct: number;
  orderExpiryBars: number;
  tpPct: number;
  slPct: number;
  maxHoldBars: number;
  enableNoFollowThroughExit: boolean;
  noFtBars: number;
  minMoveInFavorPct: number;
  atrLen: number;
  minAtrPct: number;
  maxAtrPct: number;
  antiPumpBodyPct: number;
  antiPumpVolMult: number;
  antiPumpVolLen: number;
  nearRecentHighMaxPct: number;
  conservativeLimitFill: boolean;
  limitFillBufferPct: number;
  commissionRate: number;
  makerFeeRate: number;
  takerFeeRate: number;
  entryFeeMode: "maker" | "taker";
  exitFeeMode: "maker" | "taker";
  slippagePct: number;
  slippageTicks: number;
  tickSize: number;
}

interface BucketCandle {
  startMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface SetupSnapshot {
  setupType: "sweep" | "microReject" | "both";
  signalTimestamp: string;
  signalClose: number;
  signalHigh: number;
  signalLow: number;
  htfDistPct: number;
  htfAdx: number;
  mtfRsi: number;
  mtfBodyPct: number;
  ltfAtrPct: number;
  upperWickPct: number;
  nearRecentHighPct: number;
  antiPump: boolean;
  shortLimit: number;
  trendDown?: boolean;
  rollingVWAP15m?: number;
  longGate?: boolean;
  htfEmaSlopeDown?: boolean;
  mtfVwap?: number;
  mtfGate?: boolean;
}

interface PendingOrder {
  createdIndex: number;
  limitPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  setup: SetupSnapshot;
}

const DEFAULT_OPTIONS: MtfMakerPullbackScalperOptions = {
  enableShorts: true,
  htfTf: "15m",
  mtfTf: "5m",
  htfEmaLen: 50,
  htfAdxLen: 14,
  htfAdxSmooth: 14,
  htfAdxMin: 16,
  minHtfDistPct: 0,
  maxHtfDistPct: 4.5,
  mtfEmaLen: 20,
  mtfRsiLen: 3,
  mtfRsiShortMin: 48,
  useMtfVwap: false,
  requireMtfTouchValue: false,
  ltfLookback: 5,
  sweepLookback: 5,
  minUpperWickPct: 15,
  requireBearishClose: false,
  entryOffsetPct: 0.01,
  minLimitDistancePct: 0.01,
  orderExpiryBars: 4,
  tpPct: 0.3,
  slPct: 0.45,
  maxHoldBars: 5,
  enableNoFollowThroughExit: true,
  noFtBars: 3,
  minMoveInFavorPct: 0.05,
  atrLen: 14,
  minAtrPct: 0.04,
  maxAtrPct: 0.75,
  antiPumpBodyPct: 65,
  antiPumpVolMult: 2.5,
  antiPumpVolLen: 20,
  nearRecentHighMaxPct: 0.18,
  conservativeLimitFill: false,
  limitFillBufferPct: 0,
  commissionRate: 0.00035,
  makerFeeRate: 0.0002,
  takerFeeRate: 0.0005,
  entryFeeMode: "maker",
  exitFeeMode: "taker",
  slippagePct: 0,
  slippageTicks: 0,
  tickSize: 0
};

export class MtfMakerPullbackScalperStrategy implements IStrategy {
  readonly name = "mtf-maker-pullback-scalper";

  constructor(private readonly options: MtfMakerPullbackScalperOptions = DEFAULT_OPTIONS) {
    this.validateOptions(options);
  }

  generateSignals(candles: Candle[]): StrategySignal[] {
    return this.generateVisualData(candles).signals;
  }

  generateVisualData(candles: Candle[]): StrategyVisualData {
    if (candles.length === 0) {
      return { signals: [], indicatorSeries: [] };
    }

    const htfMs = this.parseTimeframeToMs(this.options.htfTf);
    const mtfMs = this.parseTimeframeToMs(this.options.mtfTf);
    const htfBuckets = this.buildBuckets(candles, htfMs);
    const mtfBuckets = this.buildBuckets(candles, mtfMs);

    const htfClose = this.mapConfirmedToLtf(candles, htfBuckets, htfBuckets.map((bucket) => bucket.close), htfMs);
    const htfEmaRaw = this.computeEma(htfBuckets.map((bucket) => bucket.close), this.options.htfEmaLen);
    const htfEma = this.mapConfirmedToLtf(candles, htfBuckets, htfEmaRaw, htfMs);
    const htfEmaPrev = this.mapConfirmedToLtf(candles, htfBuckets, this.shift(htfEmaRaw, 1), htfMs);
    const htfAdxRaw = this.computeAdx(htfBuckets, this.options.htfAdxLen, this.options.htfAdxSmooth);
    const htfAdx = this.mapConfirmedToLtf(candles, htfBuckets, htfAdxRaw, htfMs);

    const mtfClose = this.mapConfirmedToLtf(candles, mtfBuckets, mtfBuckets.map((bucket) => bucket.close), mtfMs);
    const mtfOpen = this.mapConfirmedToLtf(candles, mtfBuckets, mtfBuckets.map((bucket) => bucket.open), mtfMs);
    const mtfHigh = this.mapConfirmedToLtf(candles, mtfBuckets, mtfBuckets.map((bucket) => bucket.high), mtfMs);
    const mtfLow = this.mapConfirmedToLtf(candles, mtfBuckets, mtfBuckets.map((bucket) => bucket.low), mtfMs);
    const mtfHighPrev = this.mapConfirmedToLtf(candles, mtfBuckets, this.shift(mtfBuckets.map((bucket) => bucket.high), 1), mtfMs);
    const mtfEmaRaw = this.computeEma(mtfBuckets.map((bucket) => bucket.close), this.options.mtfEmaLen);
    const mtfEma = this.mapConfirmedToLtf(candles, mtfBuckets, mtfEmaRaw, mtfMs);
    const mtfVwapRaw = this.computeDailyVwap(mtfBuckets);
    const mtfVwap = this.mapConfirmedToLtf(candles, mtfBuckets, mtfVwapRaw, mtfMs);
    const mtfRsiRaw = this.computeRsi(mtfBuckets.map((bucket) => bucket.close), this.options.mtfRsiLen);
    const mtfRsi = this.mapConfirmedToLtf(candles, mtfBuckets, mtfRsiRaw, mtfMs);

    const atr = this.computeAtr(candles, this.options.atrLen);
    const volMa = this.computeSma(candles.map((candle) => candle.volume), this.options.antiPumpVolLen);

    const signals: StrategySignal[] = [];
    const indicatorSeries: StrategyIndicatorSeries[] = [];
    const shortLimitSeries = new Array<number | null>(candles.length).fill(null);

    let pendingOrder: PendingOrder | null = null;
    let shortPositionOpen = false;
    let entryBar = -1;
    let entryPrice = 0;
    let activeStopLossPrice = 0;
    let activeTakeProfitPrice = 0;
    let lowestSinceEntry = Number.POSITIVE_INFINITY;

    let rawSignals = 0;
    let pendingOrdersPlaced = 0;
    let pendingOrdersFilled = 0;
    let pendingOrdersExpired = 0;

    for (let index = 0; index < candles.length; index += 1) {
      const candle = candles[index];
      if (!candle) {
        continue;
      }

      const candleClose = candle.close;
      const htfCloseNow = htfClose[index];
      const htfEmaNow = htfEma[index];
      const htfEmaPrevNow = htfEmaPrev[index];
      const htfAdxNow = htfAdx[index];

      const mtfCloseNow = mtfClose[index];
      const mtfOpenNow = mtfOpen[index];
      const mtfHighNow = mtfHigh[index];
      const mtfLowNow = mtfLow[index];
      const mtfHighPrevNow = mtfHighPrev[index];
      const mtfEmaNow = mtfEma[index];
      const mtfVwapNow = mtfVwap[index];
      const mtfRsiNow = mtfRsi[index];

      const ltfAtr = atr[index];
      const atrPct = ltfAtr !== undefined && candleClose > 0
        ? (ltfAtr / candleClose) * 100
        : undefined;
      const ltfAtrOk = atrPct !== undefined && atrPct >= this.options.minAtrPct && atrPct <= this.options.maxAtrPct;

      const bodyPct = this.bodyPct(candle.open, candle.high, candle.low, candle.close);
      const bodyPct1 = this.bodyPct(candles[index - 1]?.open, candles[index - 1]?.high, candles[index - 1]?.low, candles[index - 1]?.close);
      const bodyPct2 = this.bodyPct(candles[index - 2]?.open, candles[index - 2]?.high, candles[index - 2]?.low, candles[index - 2]?.close);
      const upperWickPct = this.upperWickPct(candle.open, candle.high, candle.low, candle.close);

      const bull1 = this.isStrongBull(candle, bodyPct, volMa[index]);
      const bull2 = this.isStrongBull(candles[index - 1], bodyPct1, volMa[index - 1]);
      const bull3 = this.isStrongBull(candles[index - 2], bodyPct2, volMa[index - 2]);
      const antiPump = bull1 && bull2 && bull3;

      const prevSwingHigh = this.highest(candles, index - 1, this.options.sweepLookback);
      const recentHigh = this.highest(candles, index, this.options.ltfLookback);
      const ltfSweepsHigh = prevSwingHigh !== undefined && candle.high > prevSwingHigh;
      const ltfClosesBackBelow = prevSwingHigh !== undefined && candle.close < prevSwingHigh;
      const bearishCloseOk = this.options.requireBearishClose ? candle.close < candle.open : true;
      const upperWickOk = upperWickPct >= this.options.minUpperWickPct;
      const ltfLiquiditySweepShort = ltfSweepsHigh && ltfClosesBackBelow && bearishCloseOk && upperWickOk;

      const nearRecentHighPct = recentHigh > 0 ? ((recentHigh - candle.close) / recentHigh) * 100 : 999;
      const nearRecentHigh = nearRecentHighPct <= this.options.nearRecentHighMaxPct;
      const prevCandle = candles[index - 1];
      const microReject = prevCandle !== undefined && candle.high >= prevCandle.high && candle.close <= prevCandle.close && upperWickOk;
      const ltfMicroRejectShort = nearRecentHigh && microReject;

      const ltfSetupShort = ltfLiquiditySweepShort || ltfMicroRejectShort;
      const setupType: SetupSnapshot["setupType"] = ltfLiquiditySweepShort && ltfMicroRejectShort
        ? "both"
        : ltfLiquiditySweepShort
          ? "sweep"
          : "microReject";

      const mtfValue = this.options.useMtfVwap && mtfVwapNow !== undefined ? mtfVwapNow : mtfEmaNow;
      const mtfRange = mtfHighNow !== undefined && mtfLowNow !== undefined ? mtfHighNow - mtfLowNow : 0;
      const mtfBody = mtfCloseNow !== undefined && mtfOpenNow !== undefined ? Math.abs(mtfCloseNow - mtfOpenNow) : 0;
      const mtfBodyPct = mtfRange > 0 ? (mtfBody / mtfRange) * 100 : 0;
      const mtfTouchedValue = mtfHighNow !== undefined && mtfValue !== undefined ? mtfHighNow >= mtfValue : false;
      const mtfStrongBullBreakout =
        mtfCloseNow !== undefined &&
        mtfOpenNow !== undefined &&
        mtfHighPrevNow !== undefined &&
        mtfCloseNow > mtfOpenNow &&
        mtfBodyPct > 70 &&
        mtfCloseNow > mtfHighPrevNow;
      const mtfRsiOk = mtfRsiNow !== undefined && mtfRsiNow >= this.options.mtfRsiShortMin;
      const mtfValueOk = this.options.requireMtfTouchValue ? mtfTouchedValue : true;
      const mtfGate = mtfRsiOk && mtfValueOk && !mtfStrongBullBreakout;

      const htfDistPct =
        htfEmaNow !== undefined && htfEmaNow !== 0 && htfCloseNow !== undefined
          ? ((htfCloseNow - htfEmaNow) / htfEmaNow) * 100
          : 0;
      const htfEmaSlopeDown =
        htfEmaNow !== undefined && htfEmaPrevNow !== undefined
          ? htfEmaNow < htfEmaPrevNow
          : false;
      const htfBearRegime =
        htfCloseNow !== undefined &&
        htfEmaNow !== undefined &&
        htfAdxNow !== undefined &&
        htfCloseNow < htfEmaNow &&
        htfEmaSlopeDown &&
        htfAdxNow >= this.options.htfAdxMin &&
        htfDistPct <= -this.options.minHtfDistPct &&
        htfDistPct >= -this.options.maxHtfDistPct;

      const recentHighLimit = recentHigh > 0
        ? recentHigh * (1 - this.options.entryOffsetPct / 100)
        : Number.NaN;
      const minShortLimit = candle.close * (1 + this.options.minLimitDistancePct / 100);
      const shortLimit = Number.isFinite(recentHighLimit)
        ? Math.max(recentHighLimit, minShortLimit)
        : minShortLimit;
      shortLimitSeries[index] = Number.isFinite(shortLimit) ? Number(shortLimit.toFixed(10)) : null;

      const shortSignal =
        this.options.enableShorts &&
        htfBearRegime &&
        mtfGate &&
        ltfSetupShort &&
        Boolean(ltfAtrOk) &&
        !antiPump;

      if (pendingOrder && !shortPositionOpen) {
        const fillThreshold = this.options.conservativeLimitFill
          ? pendingOrder.limitPrice * (1 + this.options.limitFillBufferPct / 100)
          : pendingOrder.limitPrice;
        const filled = candle.high >= fillThreshold;
        const expired = index - pendingOrder.createdIndex >= this.options.orderExpiryBars;
        const signalInvalid = !htfBearRegime;

        if (filled) {
          const orderWaitBars = index - pendingOrder.createdIndex;
          signals.push({
            index,
            action: "sell",
            entrySide: "short",
            entryPrice: Number(pendingOrder.limitPrice.toFixed(10)),
            stopLossPrice: Number(pendingOrder.stopLossPrice.toFixed(10)),
            takeProfitPrice: Number(pendingOrder.takeProfitPrice.toFixed(10)),
            commissionRate: this.options.commissionRate,
            makerFeeRate: this.options.makerFeeRate,
            takerFeeRate: this.options.takerFeeRate,
            entryFeeMode: this.options.entryFeeMode,
            exitFeeMode: this.options.exitFeeMode,
            slippagePct: this.options.slippagePct,
            slippageTicks: this.options.slippageTicks,
            tickSize: this.options.tickSize,
            meta: {
              ...pendingOrder.setup,
              entryMode: "maker_limit",
              orderCreatedTimestamp: candles[pendingOrder.createdIndex]?.timestamp.toISOString() ?? pendingOrder.setup.signalTimestamp,
              entryTimestamp: candle.timestamp.toISOString(),
              orderWaitBars,
              touchedLimit: true,
              filled: true,
              targetMode: "fixed_pct",
              stopMode: "fixed_pct",
              tpPct: this.options.tpPct,
              slPct: this.options.slPct,
              orderExpiryBars: this.options.orderExpiryBars,
              conservativeLimitFill: this.options.conservativeLimitFill,
              limitFillBufferPct: this.options.limitFillBufferPct,
              noFtBars: this.options.noFtBars,
              minMoveInFavorPct: this.options.minMoveInFavorPct,
              entryFeeMode: this.options.entryFeeMode,
              exitFeeMode: this.options.exitFeeMode,
              makerFeeRate: this.options.makerFeeRate,
              takerFeeRate: this.options.takerFeeRate,
              slippagePct: this.options.slippagePct,
              slippageTicks: this.options.slippageTicks,
              tickSize: this.options.tickSize
            }
          });

          pendingOrdersFilled += 1;
          shortPositionOpen = true;
          entryBar = index;
          entryPrice = pendingOrder.limitPrice;
          activeStopLossPrice = pendingOrder.stopLossPrice;
          activeTakeProfitPrice = pendingOrder.takeProfitPrice;
          lowestSinceEntry = candle.low;
          pendingOrder = null;
          continue;
        }

        if (expired || signalInvalid) {
          pendingOrdersExpired += 1;
          pendingOrder = null;
        }
      }

      if (shortPositionOpen) {
        const stopTouched = candle.high >= activeStopLossPrice;
        const takeProfitTouched = candle.low <= activeTakeProfitPrice;

        // Mirror the backtest engine priority: stop-loss first, then take-profit.
        if (stopTouched || takeProfitTouched) {
          shortPositionOpen = false;
          entryBar = -1;
          entryPrice = 0;
          activeStopLossPrice = 0;
          activeTakeProfitPrice = 0;
          lowestSinceEntry = Number.POSITIVE_INFINITY;
          continue;
        }

        lowestSinceEntry = Math.min(lowestSinceEntry, candle.low);
        const barsInTrade = Math.max(0, index - entryBar);
        const moveInFavorPct = entryPrice > 0
          ? ((entryPrice - lowestSinceEntry) / entryPrice) * 100
          : 0;
        const noFollowThrough =
          this.options.enableNoFollowThroughExit &&
          barsInTrade >= this.options.noFtBars &&
          moveInFavorPct < this.options.minMoveInFavorPct;
        const maxHoldReached = barsInTrade >= this.options.maxHoldBars;

        if (noFollowThrough || maxHoldReached) {
          signals.push({
            index,
            action: "buy",
            entrySide: "short",
            entryPrice: candle.close,
            closeReason: noFollowThrough ? "no-follow-through" : "max-hold"
          });
          shortPositionOpen = false;
          entryBar = -1;
          entryPrice = 0;
          activeStopLossPrice = 0;
          activeTakeProfitPrice = 0;
          lowestSinceEntry = Number.POSITIVE_INFINITY;
        }

        continue;
      }

      const canPlaceShort = shortSignal && !shortPositionOpen && pendingOrder === null;
      if (!canPlaceShort) {
        continue;
      }

      rawSignals += 1;
      pendingOrdersPlaced += 1;
      pendingOrder = {
        createdIndex: index,
        limitPrice: shortLimit,
        stopLossPrice: shortLimit * (1 + this.options.slPct / 100),
        takeProfitPrice: shortLimit * (1 - this.options.tpPct / 100),
        setup: {
          setupType,
          signalTimestamp: candle.timestamp.toISOString(),
          signalClose: Number(candle.close.toFixed(10)),
          signalHigh: Number(candle.high.toFixed(10)),
          signalLow: Number(candle.low.toFixed(10)),
          htfDistPct: Number(htfDistPct.toFixed(6)),
          htfAdx: Number((htfAdxNow ?? 0).toFixed(6)),
          mtfRsi: Number((mtfRsiNow ?? 0).toFixed(6)),
          mtfBodyPct: Number(mtfBodyPct.toFixed(6)),
          ltfAtrPct: Number((atrPct ?? 0).toFixed(6)),
          upperWickPct: Number(upperWickPct.toFixed(6)),
          nearRecentHighPct: Number(nearRecentHighPct.toFixed(6)),
          antiPump,
          shortLimit: Number(shortLimit.toFixed(10)),
          htfEmaSlopeDown,
          mtfVwap: Number((mtfVwapNow ?? 0).toFixed(10)),
          mtfGate
        }
      };
    }

    indicatorSeries.push({
      key: "htf-ema",
      label: `HTF EMA ${this.options.htfEmaLen}`,
      panel: "price",
      color: "#ef4444",
      values: htfEma.map((value) => value === undefined ? null : Number(value.toFixed(10)))
    });
    indicatorSeries.push({
      key: "mtf-value",
      label: this.options.useMtfVwap ? "MTF VWAP" : `MTF EMA ${this.options.mtfEmaLen}`,
      panel: "price",
      color: "#f59e0b",
      values: (this.options.useMtfVwap ? mtfVwap : mtfEma).map((value) => value === undefined ? null : Number(value.toFixed(10)))
    });
    indicatorSeries.push({
      key: "short-limit-candidate",
      label: "Short Limit Candidate",
      panel: "price",
      color: "#d946ef",
      values: shortLimitSeries
    });
    indicatorSeries.push({
      key: "mtf-rsi",
      label: `MTF RSI ${this.options.mtfRsiLen}`,
      panel: "oscillator",
      color: "#22d3ee",
      values: mtfRsi.map((value) => value === undefined ? null : Number(value.toFixed(6)))
    });
    indicatorSeries.push({
      key: "htf-adx",
      label: `HTF ADX ${this.options.htfAdxLen}`,
      panel: "oscillator",
      color: "#f97316",
      values: htfAdx.map((value) => value === undefined ? null : Number(value.toFixed(6)))
    });

    const fillRate = pendingOrdersPlaced === 0
      ? 0
      : Number(((pendingOrdersFilled / pendingOrdersPlaced) * 100).toFixed(2));

    return {
      signals,
      indicatorSeries,
      diagnostics: {
        makerStats: {
          rawSignals,
          pendingOrdersPlaced,
          pendingOrdersFilled,
          pendingOrdersExpired,
          fillRate
        }
      }
    };
  }

  private validateOptions(options: MtfMakerPullbackScalperOptions): void {
    const positiveIntegers: Array<[string, number]> = [
      ["htfEmaLen", options.htfEmaLen],
      ["htfAdxLen", options.htfAdxLen],
      ["htfAdxSmooth", options.htfAdxSmooth],
      ["mtfEmaLen", options.mtfEmaLen],
      ["mtfRsiLen", options.mtfRsiLen],
      ["ltfLookback", options.ltfLookback],
      ["sweepLookback", options.sweepLookback],
      ["orderExpiryBars", options.orderExpiryBars],
      ["maxHoldBars", options.maxHoldBars],
      ["noFtBars", options.noFtBars],
      ["atrLen", options.atrLen],
      ["antiPumpVolLen", options.antiPumpVolLen]
    ];

    for (const [name, value] of positiveIntegers) {
      if (!Number.isInteger(value) || value < 1) {
        throw new Error(`${name} debe ser entero >= 1.`);
      }
    }

    const nonNegativeValues: Array<[string, number]> = [
      ["htfAdxMin", options.htfAdxMin],
      ["minHtfDistPct", options.minHtfDistPct],
      ["maxHtfDistPct", options.maxHtfDistPct],
      ["mtfRsiShortMin", options.mtfRsiShortMin],
      ["minUpperWickPct", options.minUpperWickPct],
      ["entryOffsetPct", options.entryOffsetPct],
      ["minLimitDistancePct", options.minLimitDistancePct],
      ["tpPct", options.tpPct],
      ["slPct", options.slPct],
      ["minMoveInFavorPct", options.minMoveInFavorPct],
      ["minAtrPct", options.minAtrPct],
      ["maxAtrPct", options.maxAtrPct],
      ["antiPumpBodyPct", options.antiPumpBodyPct],
      ["antiPumpVolMult", options.antiPumpVolMult],
      ["nearRecentHighMaxPct", options.nearRecentHighMaxPct],
      ["limitFillBufferPct", options.limitFillBufferPct],
      ["commissionRate", options.commissionRate],
      ["makerFeeRate", options.makerFeeRate],
      ["takerFeeRate", options.takerFeeRate],
      ["slippagePct", options.slippagePct],
      ["slippageTicks", options.slippageTicks],
      ["tickSize", options.tickSize]
    ];

    for (const [name, value] of nonNegativeValues) {
      if (value < 0) {
        throw new Error(`${name} debe ser >= 0.`);
      }
    }

    this.parseTimeframeToMs(options.htfTf);
    this.parseTimeframeToMs(options.mtfTf);
  }

  private parseTimeframeToMs(timeframe: string): number {
    const match = timeframe.match(/^(\d+)(m|h|d)$/);
    if (!match) {
      throw new Error(`timeframe invalido: ${timeframe}`);
    }

    const value = Number(match[1]);
    const unit = match[2];
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`timeframe invalido: ${timeframe}`);
    }

    if (unit === "m") return value * 60 * 1000;
    if (unit === "h") return value * 60 * 60 * 1000;
    return value * 24 * 60 * 60 * 1000;
  }

  private buildBuckets(candles: Candle[], timeframeMs: number): BucketCandle[] {
    const buckets: BucketCandle[] = [];
    let current: BucketCandle | null = null;

    for (const candle of candles) {
      const startMs = Math.floor(candle.timestamp.getTime() / timeframeMs) * timeframeMs;
      if (!current || current.startMs !== startMs) {
        if (current) {
          buckets.push(current);
        }

        current = {
          startMs,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
          volume: candle.volume
        };
        continue;
      }

      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
      current.volume += candle.volume;
    }

    if (current) {
      buckets.push(current);
    }

    return buckets;
  }

  private mapConfirmedToLtf(
    ltfCandles: Candle[],
    buckets: BucketCandle[],
    bucketValues: Array<number | undefined>,
    timeframeMs: number
  ): Array<number | undefined> {
    const output = new Array<number | undefined>(ltfCandles.length).fill(undefined);
    let bucketIndex = -1;

    for (let i = 0; i < ltfCandles.length; i += 1) {
      const ltf = ltfCandles[i];
      if (!ltf) {
        continue;
      }
      const currentBucketStart = Math.floor(ltf.timestamp.getTime() / timeframeMs) * timeframeMs;
      while (bucketIndex + 1 < buckets.length && buckets[bucketIndex + 1]!.startMs < currentBucketStart) {
        bucketIndex += 1;
      }

      output[i] = bucketIndex >= 0 ? bucketValues[bucketIndex] : undefined;
    }

    return output;
  }

  private computeEma(values: number[], period: number): Array<number | undefined> {
    const output = new Array<number | undefined>(values.length).fill(undefined);
    if (values.length < period) {
      return output;
    }

    let ema = 0;
    for (let i = 0; i < period; i += 1) {
      ema += values[i] ?? 0;
    }
    ema /= period;
    output[period - 1] = ema;

    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i += 1) {
      ema = ema + k * ((values[i] ?? ema) - ema);
      output[i] = ema;
    }

    return output;
  }

  private computeRsi(values: number[], period: number): Array<number | undefined> {
    const output = new Array<number | undefined>(values.length).fill(undefined);
    if (values.length <= period) {
      return output;
    }

    let avgGain = 0;
    let avgLoss = 0;

    for (let i = 1; i <= period; i += 1) {
      const change = (values[i] ?? 0) - (values[i - 1] ?? 0);
      if (change > 0) avgGain += change;
      else avgLoss += Math.abs(change);
    }

    avgGain /= period;
    avgLoss /= period;
    output[period] = this.rsiFromAverages(avgGain, avgLoss);

    for (let i = period + 1; i < values.length; i += 1) {
      const change = (values[i] ?? 0) - (values[i - 1] ?? 0);
      const gain = change > 0 ? change : 0;
      const loss = change < 0 ? Math.abs(change) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      output[i] = this.rsiFromAverages(avgGain, avgLoss);
    }

    return output;
  }

  private rsiFromAverages(avgGain: number, avgLoss: number): number {
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - 100 / (1 + rs);
  }

  private computeSma(values: number[], period: number): Array<number | undefined> {
    const output = new Array<number | undefined>(values.length).fill(undefined);
    let sum = 0;

    for (let i = 0; i < values.length; i += 1) {
      sum += values[i] ?? 0;
      if (i >= period) {
        sum -= values[i - period] ?? 0;
      }
      if (i >= period - 1) {
        output[i] = sum / period;
      }
    }

    return output;
  }

  private computeAtr(candles: Candle[], period: number): Array<number | undefined> {
    const output = new Array<number | undefined>(candles.length).fill(undefined);
    if (candles.length <= period) {
      return output;
    }

    let atr = 0;
    for (let i = 1; i <= period; i += 1) {
      atr += this.trueRange(candles, i);
    }
    atr /= period;
    output[period] = atr;

    for (let i = period + 1; i < candles.length; i += 1) {
      atr = ((atr * (period - 1)) + this.trueRange(candles, i)) / period;
      output[i] = atr;
    }

    return output;
  }

  private computeDailyVwap(buckets: BucketCandle[]): Array<number | undefined> {
    const output = new Array<number | undefined>(buckets.length).fill(undefined);
    let currentDay: string | null = null;
    let pvSum = 0;
    let volSum = 0;

    for (let i = 0; i < buckets.length; i += 1) {
      const bucket = buckets[i];
      if (!bucket) {
        continue;
      }
      const dayKey = this.utcDayKey(new Date(bucket.startMs));
      if (dayKey !== currentDay) {
        currentDay = dayKey;
        pvSum = 0;
        volSum = 0;
      }

      const hlc3 = (bucket.high + bucket.low + bucket.close) / 3;
      pvSum += hlc3 * bucket.volume;
      volSum += bucket.volume;
      output[i] = volSum > 0 ? pvSum / volSum : hlc3;
    }

    return output;
  }

  private computeAdx(buckets: BucketCandle[], len: number, smooth: number): Array<number | undefined> {
    const tr = new Array<number>(buckets.length).fill(0);
    const plusDm = new Array<number>(buckets.length).fill(0);
    const minusDm = new Array<number>(buckets.length).fill(0);

    for (let i = 1; i < buckets.length; i += 1) {
      const curr = buckets[i];
      const prev = buckets[i - 1];
      if (!curr || !prev) continue;

      const upMove = curr.high - prev.high;
      const downMove = prev.low - curr.low;

      plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
      minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
      tr[i] = Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prev.close),
        Math.abs(curr.low - prev.close)
      );
    }

    const smoothedTr = this.rma(tr, len);
    const smoothedPlusDm = this.rma(plusDm, len);
    const smoothedMinusDm = this.rma(minusDm, len);
    const dx = new Array<number | undefined>(buckets.length).fill(undefined);

    for (let i = 0; i < buckets.length; i += 1) {
      const trVal = smoothedTr[i];
      const plusVal = smoothedPlusDm[i];
      const minusVal = smoothedMinusDm[i];

      if (trVal === undefined || trVal <= 0 || plusVal === undefined || minusVal === undefined) {
        continue;
      }

      const plusDi = (100 * plusVal) / trVal;
      const minusDi = (100 * minusVal) / trVal;
      const sum = plusDi + minusDi;
      if (sum <= 0) {
        dx[i] = 0;
        continue;
      }

      dx[i] = (100 * Math.abs(plusDi - minusDi)) / sum;
    }

    return this.rma(dx, smooth);
  }

  private rma(values: Array<number | undefined>, period: number): Array<number | undefined> {
    const output = new Array<number | undefined>(values.length).fill(undefined);
    if (values.length < period) {
      return output;
    }

    let seedCount = 0;
    let seedSum = 0;
    let seedIndex = -1;
    for (let i = 0; i < values.length; i += 1) {
      const value = values[i];
      if (value === undefined) continue;
      seedSum += value;
      seedCount += 1;
      if (seedCount === period) {
        seedIndex = i;
        break;
      }
    }

    if (seedIndex < 0) {
      return output;
    }

    let prev = seedSum / period;
    output[seedIndex] = prev;

    for (let i = seedIndex + 1; i < values.length; i += 1) {
      const value = values[i];
      if (value === undefined) continue;
      prev = ((prev * (period - 1)) + value) / period;
      output[i] = prev;
    }

    return output;
  }

  private trueRange(candles: Candle[], index: number): number {
    const curr = candles[index];
    const prev = candles[index - 1];
    if (!curr || !prev) {
      return 0;
    }

    return Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
  }

  private shift(values: Array<number | undefined>, distance: number): Array<number | undefined> {
    const output = new Array<number | undefined>(values.length).fill(undefined);
    for (let i = distance; i < values.length; i += 1) {
      output[i] = values[i - distance];
    }

    return output;
  }

  private highest(candles: Candle[], endIndex: number, length: number): number {
    let maxValue = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < length; i += 1) {
      const candle = candles[endIndex - i];
      if (!candle) continue;
      maxValue = Math.max(maxValue, candle.high);
    }

    return Number.isFinite(maxValue) ? maxValue : 0;
  }

  private bodyPct(open?: number, high?: number, low?: number, close?: number): number {
    if (open === undefined || high === undefined || low === undefined || close === undefined) {
      return 0;
    }
    const range = high - low;
    const body = Math.abs(close - open);
    return range > 0 ? (body / range) * 100 : 0;
  }

  private upperWickPct(open: number, high: number, low: number, close: number): number {
    const range = high - low;
    const upperWick = high - Math.max(open, close);
    return range > 0 ? (upperWick / range) * 100 : 0;
  }

  private isStrongBull(candle: Candle | undefined, bodyPct: number, volMa: number | undefined): boolean {
    if (!candle || volMa === undefined) {
      return false;
    }

    return (
      candle.close > candle.open &&
      bodyPct >= this.options.antiPumpBodyPct &&
      candle.volume > volMa * this.options.antiPumpVolMult
    );
  }

  private utcDayKey(date: Date): string {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    const d = String(date.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
}
