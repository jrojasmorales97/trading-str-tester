import type { Candle } from "../../domain/entities/Candle.js";
import type {
  IStrategy,
  PositionSide,
  StrategySignal,
  StrategyVisualData
} from "../../domain/strategies/IStrategy.js";

export interface VwapMakerMeanReversionOptions {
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
  enableLongs: boolean;
  enableShorts: boolean;
  enableTrendFilter: boolean;
  trendFilterTimeframe: string;
  trendFilterEmaLength: number;
  trendFilterMode: string;
}

interface PendingOrder {
  side: PositionSide;
  createdIndex: number;
  limitPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  trendFilterAllowed?: boolean;
}

interface VirtualPosition {
  side: PositionSide;
  entryIndex: number;
  stopLossPrice: number;
  takeProfitPrice: number;
}

const DEFAULT_OPTIONS: VwapMakerMeanReversionOptions = {
  bandLength: 80,
  bandMult: 1.5,
  rsiLength: 5,
  rsiLow: 25,
  rsiHigh: 75,
  tpPct: 0.25,
  slPct: 0.8,
  minDistancePct: 0.05,
  entryProximityPct: 0.05,
  entryOffsetPct: 0.05,
  entryOffsetTicks: 0,
  tickSize: 0,
  orderExpiryBars: 2,
  atrLength: 14,
  minAtrPct: 0.04,
  maxAtrPct: 2,
  cooldownBars: 2,
  maxHoldBars: 30,
  commissionRate: 0.0004,
  enableLongs: true,
  enableShorts: true,
  enableTrendFilter: false,
  trendFilterTimeframe: "5m",
  trendFilterEmaLength: 200,
  trendFilterMode: "shorts-below-ema"
};

export class VwapMakerMeanReversionStrategy implements IStrategy {
  readonly name = "vwap-maker-mean-reversion";

  constructor(private readonly options: VwapMakerMeanReversionOptions = DEFAULT_OPTIONS) {
    this.validateOptions(options);
  }

  generateSignals(candles: Candle[]): StrategySignal[] {
    return this.generateVisualData(candles).signals;
  }

  generateVisualData(candles: Candle[]): StrategyVisualData {
    if (candles.length === 0) {
      return { signals: [], indicatorSeries: [] };
    }

    const vwap = this.computeDailyVwap(candles);
    const stdev = this.computeRollingStdev(candles, this.options.bandLength);
    const rsi = this.computeRsi(candles, this.options.rsiLength);
    const atr = this.computeAtr(candles, this.options.atrLength);
    const trendEma = this.options.enableTrendFilter
      ? this.computeHtfEma(
          candles,
          this.options.trendFilterTimeframe,
          this.options.trendFilterEmaLength
        )
      : new Array<number | undefined>(candles.length).fill(undefined);
    const upperBand = new Array<number | null>(candles.length).fill(null);
    const lowerBand = new Array<number | null>(candles.length).fill(null);
    const pendingLongSeries = new Array<number | null>(candles.length).fill(null);
    const pendingShortSeries = new Array<number | null>(candles.length).fill(null);

    const signals: StrategySignal[] = [];
    let pendingOrder: PendingOrder | null = null;
    let virtualPosition: VirtualPosition | null = null;
    let lastEntryIndex: number | null = null;
    const trendStats = {
      totalShortSignals: 0,
      blockedShortSignals: 0,
      allowedShortSignals: 0,
      executedTradesWithFilter: 0
    };

    for (let index = 0; index < candles.length; index += 1) {
      const candle = candles[index];
      if (!candle) {
        continue;
      }

      const currentVwap = vwap[index];
      const currentStdev = stdev[index];
      const currentRsi = rsi[index];
      const currentAtr = atr[index];

      if (currentVwap !== undefined && currentStdev !== undefined) {
        upperBand[index] = Number((currentVwap + currentStdev * this.options.bandMult).toFixed(6));
        lowerBand[index] = Number((currentVwap - currentStdev * this.options.bandMult).toFixed(6));
      }

      if (virtualPosition && index > virtualPosition.entryIndex) {
        if (this.isVirtualPositionClosed(virtualPosition, candle, index)) {
          virtualPosition = null;
        }
      }

      if (virtualPosition) {
        continue;
      }

      if (pendingOrder) {
        const filled = this.isPendingOrderFilled(pendingOrder, candle);
        const expired = index - pendingOrder.createdIndex >= this.options.orderExpiryBars;

        if (filled) {
          signals.push({
            index,
            action: pendingOrder.side === "long" ? "buy" : "sell",
            entrySide: pendingOrder.side,
            entryPrice: this.roundPrice(pendingOrder.limitPrice),
            stopLossPrice: this.roundPrice(pendingOrder.stopLossPrice),
            takeProfitPrice: this.roundPrice(pendingOrder.takeProfitPrice),
            commissionRate: this.options.commissionRate
          });
          if (
            pendingOrder.side === "short" &&
            this.options.enableTrendFilter &&
            pendingOrder.trendFilterAllowed
          ) {
            trendStats.executedTradesWithFilter += 1;
          }
          virtualPosition = {
            side: pendingOrder.side,
            entryIndex: index,
            stopLossPrice: pendingOrder.stopLossPrice,
            takeProfitPrice: pendingOrder.takeProfitPrice
          };
          lastEntryIndex = index;
          pendingOrder = null;
          continue;
        }

        if (expired) {
          pendingOrder = null;
        } else {
          if (pendingOrder.side === "long") {
            pendingLongSeries[index] = Number(pendingOrder.limitPrice.toFixed(6));
          } else {
            pendingShortSeries[index] = Number(pendingOrder.limitPrice.toFixed(6));
          }
          continue;
        }
      }

      if (
        currentVwap === undefined ||
        currentStdev === undefined ||
        currentRsi === undefined ||
        currentAtr === undefined
      ) {
        continue;
      }

      if (!this.isCooldownOk(index, lastEntryIndex)) {
        continue;
      }

      const upper = currentVwap + currentStdev * this.options.bandMult;
      const lower = currentVwap - currentStdev * this.options.bandMult;
      const atrPct = (currentAtr / candle.close) * 100;
      const distancePct = (Math.abs(candle.close - currentVwap) / candle.close) * 100;

      if (!this.isAtrOk(atrPct) || distancePct < this.options.minDistancePct) {
        continue;
      }

      const longLimitPrice = this.getLongLimitPrice(lower);
      const shortLimitPrice = this.getShortLimitPrice(upper);
      const longNearBand = candle.close <= lower * (1 + this.options.entryProximityPct / 100);
      const shortNearBand = candle.close >= upper * (1 - this.options.entryProximityPct / 100);

      if (
        this.options.enableLongs &&
        longNearBand &&
        longLimitPrice < candle.close &&
        currentRsi <= this.options.rsiLow
      ) {
        pendingOrder = this.createPendingOrder("long", index, longLimitPrice);
        pendingLongSeries[index] = Number(longLimitPrice.toFixed(6));
        continue;
      }

      if (
        this.options.enableShorts &&
        shortNearBand &&
        shortLimitPrice > candle.close &&
        currentRsi >= this.options.rsiHigh
      ) {
        trendStats.totalShortSignals += 1;
        const trendAllowed = this.isShortTrendAllowed(candle, trendEma[index]);

        if (this.options.enableTrendFilter && !trendAllowed) {
          trendStats.blockedShortSignals += 1;
        } else {
          trendStats.allowedShortSignals += 1;
          pendingOrder = this.createPendingOrder("short", index, shortLimitPrice, trendAllowed);
          pendingShortSeries[index] = Number(shortLimitPrice.toFixed(6));
        }
      }
    }

    const blockedSignalPct = trendStats.totalShortSignals === 0
      ? 0
      : Number(((trendStats.blockedShortSignals / trendStats.totalShortSignals) * 100).toFixed(2));

    return {
      signals,
      indicatorSeries: [
        {
          key: "vwap",
          label: "VWAP",
          panel: "price",
          color: "#ffffff",
          values: vwap.map((value) => (value === undefined ? null : Number(value.toFixed(6))))
        },
        {
          key: "vwap-upper-band",
          label: "VWAP Upper Band",
          panel: "price",
          color: "#ef4444",
          values: upperBand
        },
        {
          key: "vwap-lower-band",
          label: "VWAP Lower Band",
          panel: "price",
          color: "#22c55e",
          values: lowerBand
        },
        {
          key: "pending-long-limit",
          label: "Pending Long Limit",
          panel: "price",
          color: "#86efac",
          values: pendingLongSeries
        },
        {
          key: "pending-short-limit",
          label: "Pending Short Limit",
          panel: "price",
          color: "#fca5a5",
          values: pendingShortSeries
        },
        {
          key: "rsi",
          label: `RSI ${this.options.rsiLength}`,
          panel: "oscillator",
          color: "#a78bfa",
          values: rsi.map((value) => (value === undefined ? null : Number(value.toFixed(6))))
        }
      ],
      diagnostics: {
        trendFilter: {
          stats: {
            totalShortSignals: trendStats.totalShortSignals,
            blockedShortSignals: trendStats.blockedShortSignals,
            allowedShortSignals: trendStats.allowedShortSignals,
            blockedSignalPct,
            executedTradesWithFilter: trendStats.executedTradesWithFilter
          },
          config: {
            enableTrendFilter: this.options.enableTrendFilter,
            trendFilterTimeframe: this.options.trendFilterTimeframe,
            trendFilterEmaLength: this.options.trendFilterEmaLength,
            trendFilterMode: this.options.trendFilterMode
          }
        }
      }
    };
  }

  private validateOptions(options: VwapMakerMeanReversionOptions): void {
    const integerFields = [
      ["bandLength", options.bandLength],
      ["rsiLength", options.rsiLength],
      ["orderExpiryBars", options.orderExpiryBars],
      ["atrLength", options.atrLength],
      ["maxHoldBars", options.maxHoldBars],
      ["trendFilterEmaLength", options.trendFilterEmaLength]
    ] as const;

    for (const [name, value] of integerFields) {
      if (!Number.isInteger(value) || value < 1) {
        throw new Error(`${name} debe ser un entero mayor o igual que 1.`);
      }
    }

    if (!Number.isInteger(options.cooldownBars) || options.cooldownBars < 0) {
      throw new Error("cooldownBars debe ser mayor o igual que 0.");
    }

    const nonNegativeFields = [
      ["bandMult", options.bandMult],
      ["tpPct", options.tpPct],
      ["slPct", options.slPct],
      ["minDistancePct", options.minDistancePct],
      ["entryProximityPct", options.entryProximityPct],
      ["entryOffsetPct", options.entryOffsetPct],
      ["entryOffsetTicks", options.entryOffsetTicks],
      ["tickSize", options.tickSize],
      ["minAtrPct", options.minAtrPct],
      ["maxAtrPct", options.maxAtrPct],
      ["commissionRate", options.commissionRate]
    ] as const;

    for (const [name, value] of nonNegativeFields) {
      if (value < 0) {
        throw new Error(`${name} debe ser mayor o igual que 0.`);
      }
    }

    if (options.trendFilterMode !== "shorts-below-ema") {
      throw new Error("trendFilterMode no soportado.");
    }

    this.parseTimeframeToMs(options.trendFilterTimeframe);
  }

  private roundPrice(price: number): number {
    return Number(price.toFixed(10));
  }

  private createPendingOrder(
    side: PositionSide,
    createdIndex: number,
    limitPrice: number,
    trendFilterAllowed?: boolean
  ): PendingOrder {
    return {
      side,
      createdIndex,
      limitPrice,
      stopLossPrice: side === "long"
        ? limitPrice * (1 - this.options.slPct / 100)
        : limitPrice * (1 + this.options.slPct / 100),
      takeProfitPrice: side === "long"
        ? limitPrice * (1 + this.options.tpPct / 100)
        : limitPrice * (1 - this.options.tpPct / 100),
      ...(trendFilterAllowed !== undefined ? { trendFilterAllowed } : {})
    };
  }

  private isShortTrendAllowed(candle: Candle, emaValue: number | undefined): boolean {
    if (!this.options.enableTrendFilter) {
      return true;
    }

    if (emaValue === undefined) {
      return false;
    }

    if (this.options.trendFilterMode === "shorts-below-ema") {
      return candle.close <= emaValue;
    }

    return true;
  }

  private isPendingOrderFilled(order: PendingOrder, candle: Candle): boolean {
    return order.side === "long"
      ? candle.low <= order.limitPrice
      : candle.high >= order.limitPrice;
  }

  private isVirtualPositionClosed(
    position: VirtualPosition,
    candle: Candle,
    index: number
  ): boolean {
    if (index - position.entryIndex >= this.options.maxHoldBars) {
      return true;
    }

    if (position.side === "long") {
      return candle.low <= position.stopLossPrice || candle.high >= position.takeProfitPrice;
    }

    return candle.high >= position.stopLossPrice || candle.low <= position.takeProfitPrice;
  }

  private isCooldownOk(index: number, lastEntryIndex: number | null): boolean {
    return lastEntryIndex === null || index - lastEntryIndex >= this.options.cooldownBars;
  }

  private isAtrOk(atrPct: number): boolean {
    return atrPct >= this.options.minAtrPct &&
      (this.options.maxAtrPct === 0 || atrPct <= this.options.maxAtrPct);
  }

  private getLongLimitPrice(lowerBand: number): number {
    return lowerBand * (1 - this.options.entryOffsetPct / 100) -
      this.options.tickSize * this.options.entryOffsetTicks;
  }

  private getShortLimitPrice(upperBand: number): number {
    return upperBand * (1 + this.options.entryOffsetPct / 100) +
      this.options.tickSize * this.options.entryOffsetTicks;
  }

  private computeDailyVwap(candles: Candle[]): (number | undefined)[] {
    const values: (number | undefined)[] = new Array(candles.length).fill(undefined);
    let currentDay: string | null = null;
    let pvSum = 0;
    let volumeSum = 0;

    for (let i = 0; i < candles.length; i += 1) {
      const candle = candles[i];
      if (!candle) {
        continue;
      }

      const dayKey = this.getUtcDayKey(candle.timestamp);
      if (dayKey !== currentDay) {
        currentDay = dayKey;
        pvSum = 0;
        volumeSum = 0;
      }

      const typicalPrice = (candle.high + candle.low + candle.close) / 3;
      pvSum += typicalPrice * candle.volume;
      volumeSum += candle.volume;
      values[i] = volumeSum > 0 ? pvSum / volumeSum : typicalPrice;
    }

    return values;
  }

  private computeRollingStdev(candles: Candle[], period: number): (number | undefined)[] {
    const values: (number | undefined)[] = new Array(candles.length).fill(undefined);
    let sum = 0;
    let sumSquares = 0;

    for (let i = 0; i < candles.length; i += 1) {
      const close = candles[i]?.close;
      if (close === undefined) {
        continue;
      }

      sum += close;
      sumSquares += close * close;

      const old = candles[i - period]?.close;
      if (old !== undefined) {
        sum -= old;
        sumSquares -= old * old;
      }

      if (i >= period - 1) {
        const mean = sum / period;
        values[i] = Math.sqrt(Math.max(0, sumSquares / period - mean * mean));
      }
    }

    return values;
  }

  private computeRsi(candles: Candle[], period: number): (number | undefined)[] {
    const values: (number | undefined)[] = new Array(candles.length).fill(undefined);
    if (candles.length <= period) {
      return values;
    }

    let avgGain = 0;
    let avgLoss = 0;

    for (let i = 1; i <= period; i += 1) {
      const change = candles[i]!.close - candles[i - 1]!.close;
      if (change > 0) {
        avgGain += change;
      } else {
        avgLoss += Math.abs(change);
      }
    }

    avgGain /= period;
    avgLoss /= period;
    values[period] = this.rsiFromAverages(avgGain, avgLoss);

    for (let i = period + 1; i < candles.length; i += 1) {
      const change = candles[i]!.close - candles[i - 1]!.close;
      const gain = change > 0 ? change : 0;
      const loss = change < 0 ? Math.abs(change) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      values[i] = this.rsiFromAverages(avgGain, avgLoss);
    }

    return values;
  }

  private computeAtr(candles: Candle[], period: number): (number | undefined)[] {
    const values: (number | undefined)[] = new Array(candles.length).fill(undefined);
    if (candles.length <= period) {
      return values;
    }

    let atr = 0;
    for (let i = 1; i <= period; i += 1) {
      atr += this.trueRange(candles, i);
    }

    atr /= period;
    values[period] = atr;

    for (let i = period + 1; i < candles.length; i += 1) {
      atr = (atr * (period - 1) + this.trueRange(candles, i)) / period;
      values[i] = atr;
    }

    return values;
  }

  private trueRange(candles: Candle[], index: number): number {
    const candle = candles[index];
    const prev = candles[index - 1];
    if (!candle || !prev) {
      return 0;
    }

    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - prev.close),
      Math.abs(candle.low - prev.close)
    );
  }

  private rsiFromAverages(avgGain: number, avgLoss: number): number {
    if (avgLoss === 0) {
      return 100;
    }

    const rs = avgGain / avgLoss;
    return 100 - 100 / (1 + rs);
  }

  private getUtcDayKey(date: Date): string {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  private parseTimeframeToMs(timeframe: string): number {
    const match = timeframe.match(/^(\d+)(m|h|d)$/);
    if (!match) {
      throw new Error(`trendFilterTimeframe invalido: ${timeframe}.`);
    }

    const value = Number(match[1]);
    const unit = match[2];
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`trendFilterTimeframe invalido: ${timeframe}.`);
    }

    if (unit === "m") return value * 60 * 1000;
    if (unit === "h") return value * 60 * 60 * 1000;
    return value * 24 * 60 * 60 * 1000;
  }

  private computeHtfEma(
    candles: Candle[],
    timeframe: string,
    length: number
  ): Array<number | undefined> {
    const emaValues: Array<number | undefined> = new Array(candles.length).fill(undefined);
    const bucketMs = this.parseTimeframeToMs(timeframe);
    const k = 2 / (length + 1);
    const seed: number[] = [];
    let ema: number | undefined;
    let lastEma: number | undefined;
    let currentBucketStart: number | null = null;
    let bucketClose: number | null = null;

    for (let i = 0; i < candles.length; i += 1) {
      const candle = candles[i];
      if (!candle) {
        continue;
      }

      const bucketStart = Math.floor(candle.timestamp.getTime() / bucketMs) * bucketMs;

      if (currentBucketStart === null) {
        currentBucketStart = bucketStart;
      }

      if (bucketStart !== currentBucketStart) {
        if (bucketClose !== null) {
          seed.push(bucketClose);
          if (seed.length === length && ema === undefined) {
            ema = seed.reduce((acc, v) => acc + v, 0) / length;
            lastEma = ema;
          } else if (seed.length > length && ema !== undefined) {
            ema = ema + k * (bucketClose - ema);
            lastEma = ema;
          }
        }

        currentBucketStart = bucketStart;
      }

      bucketClose = candle.close;
      emaValues[i] = lastEma;
    }

    return emaValues;
  }
}
