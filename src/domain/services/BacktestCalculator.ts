import type {
  BacktestMetrics,
  EquityPoint,
  Trade,
  TradeFill,
  TradeExitType,
  HmmBacktestDiagnostics
} from "../entities/Backtest.js";
import type { Candle } from "../entities/Candle.js";
import type { RegimeLookupResult, RegimeSnapshot } from "../entities/Regime.js";
import type {
  PositionSide,
  FeeMode,
  StrategyManagedExit,
  StrategyMetaValue,
  StrategySignal,
  StrategyTakeProfitTarget
} from "../strategies/IStrategy.js";

interface ExitDecision {
  exitPrice: number;
  exitType: TradeExitType;
  quantityFraction: number;
  label?: string;
}

interface ManagedTargetState {
  targetPrice: number;
  quantityFraction: number;
  label?: string;
}

interface ManagedExitState {
  stopLossPrice: number;
  activeStopLossPrice: number;
  takeProfitTargets: ManagedTargetState[];
  breakEvenTriggerPrice?: number;
  breakEvenActive: boolean;
  trailingActivationPrice?: number;
  trailingDistance?: number;
  trailingActive: boolean;
}

interface Position {
  side: PositionSide;
  entryPrice: number;
  entryTime: Date;
  entryIndex: number;
  capitalAtEntry: number;
  remainingQuantityFraction: number;
  realizedGrossReturnPct: number;
  realizedNetReturnPct: number;
  realizedPnlAmount: number;
  commissionRate: number;
  entryFeeRate: number;
  exitFeeRate: number;
  stopLossSlippagePct: number;
  stopLossSlippageTicks: number;
  marketExitSlippagePct: number;
  marketExitSlippageTicks: number;
  slippageTickSize: number;
  fills: TradeFill[];
  signalMeta?: Record<string, StrategyMetaValue>;
  highestHighSinceEntry: number;
  lowestLowSinceEntry: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  managedExit?: ManagedExitState;
  entryHmmRegime?: RegimeSnapshot;
  exitHmmRegime?: RegimeSnapshot;
}

interface HmmExecutionOptions {
  exploration: boolean;
  allowedRegimes?: Set<number>;
  minimumConfidence?: number;
  regimeByCandleIndex: Map<number, RegimeLookupResult>;
  strategyTimeframe: string;
  hmmTimeframe?: string;
  regimeRowsLoaded: number;
  firstRegimeTimestamp?: Date;
  lastRegimeTimestamp?: Date;
}

export class BacktestCalculator {
  constructor(
    private readonly initialCapital = 1000,
    private readonly commissionRate = 0.001
  ) {}

  run(
    candles: Candle[],
    signals: StrategySignal[],
    hmmOptions?: HmmExecutionOptions
  ): {
    trades: Trade[];
    equityCurve: EquityPoint[];
    metrics: BacktestMetrics;
    hmmDiagnostics?: HmmBacktestDiagnostics;
  } {
    let equity = this.initialCapital;
    let position: Position | null = null;
    const trades: Trade[] = [];
    const equityCurve: EquityPoint[] = [];

    const signalMap = new Map<number, StrategySignal>();
    for (const signal of signals) {
      signalMap.set(signal.index, signal);
    }
    const hmmDiagnostics = hmmOptions
      ? this.createHmmDiagnostics(hmmOptions, candles.length)
      : undefined;

    for (let i = 0; i < candles.length; i += 1) {
      const candle = candles[i];
      if (!candle) {
        continue;
      }

      const signal = signalMap.get(i);
      const hmmLookup = hmmOptions?.regimeByCandleIndex.get(i);
      if (hmmLookup?.missing) {
        if (hmmDiagnostics) {
          hmmDiagnostics.candlesWithoutRegime += 1;
        }
      } else if (hmmDiagnostics) {
        hmmDiagnostics.candlesWithRegime += 1;
      }
      let closedInCurrentCandle = false;

      if (position !== null && i > position.entryIndex) {
        this.updateExcursionState(position, candle);
        const exitDecisions = this.evaluateExitDecisions(position, candle, signal);

        for (const exitDecision of exitDecisions) {
          this.applyExitDecision(position, candle, exitDecision);
          const exitRegime = hmmOptions?.regimeByCandleIndex.get(i)?.regime;
          if (exitRegime) {
            position.exitHmmRegime = { ...exitRegime };
          }

          if (position.remainingQuantityFraction <= Number.EPSILON) {
            const trade = this.buildCompletedTrade(position);
            trades.push(trade);
            equity += position.realizedPnlAmount;
            position = null;
            closedInCurrentCandle = true;
            break;
          }
        }

        if (position !== null) {
          this.advanceManagedExitState(position, candle);
        }
      }

      if (!closedInCurrentCandle && position === null && this.shouldOpenLong(signal)) {
        const hmmDecision = this.evaluateHmmPermission(signal, hmmLookup, hmmOptions, hmmDiagnostics);
        if (!hmmDecision.allowed) {
          continue;
        }
        const feeConfig = this.resolveFeeConfig(signal);
        position = {
          side: "long",
          entryPrice: signal?.entryPrice ?? candle.close,
          entryTime: candle.timestamp,
          entryIndex: i,
          capitalAtEntry: equity,
          remainingQuantityFraction: 1,
          realizedGrossReturnPct: 0,
          realizedNetReturnPct: 0,
          realizedPnlAmount: 0,
          commissionRate: signal?.commissionRate ?? this.commissionRate,
          entryFeeRate: feeConfig.entryFeeRate,
          exitFeeRate: feeConfig.exitFeeRate,
          stopLossSlippagePct: this.resolveStopLossSlippagePct(signal),
          stopLossSlippageTicks: this.resolveStopLossSlippageTicks(signal),
          marketExitSlippagePct: this.resolveMarketExitSlippagePct(signal),
          marketExitSlippageTicks: this.resolveMarketExitSlippageTicks(signal),
          slippageTickSize: this.resolveSlippageTickSize(signal),
          fills: [],
          ...(signal?.meta ? { signalMeta: { ...signal.meta } } : {}),
          highestHighSinceEntry: Math.max(signal?.entryPrice ?? candle.close, candle.high),
          lowestLowSinceEntry: Math.min(signal?.entryPrice ?? candle.close, candle.low),
          ...(signal?.stopLossPrice !== undefined && { stopLossPrice: signal.stopLossPrice }),
          ...(signal?.takeProfitPrice !== undefined && { takeProfitPrice: signal.takeProfitPrice }),
          ...(signal?.managedExit !== undefined && {
            managedExit: this.createManagedExitState(signal.managedExit)
          }),
          ...(hmmLookup?.regime ? { entryHmmRegime: { ...hmmLookup.regime } } : {})
        };
      }

      if (!closedInCurrentCandle && position === null && this.shouldOpenShort(signal)) {
        const hmmDecision = this.evaluateHmmPermission(signal, hmmLookup, hmmOptions, hmmDiagnostics);
        if (!hmmDecision.allowed) {
          continue;
        }
        const feeConfig = this.resolveFeeConfig(signal);
        position = {
          side: "short",
          entryPrice: signal?.entryPrice ?? candle.close,
          entryTime: candle.timestamp,
          entryIndex: i,
          capitalAtEntry: equity,
          remainingQuantityFraction: 1,
          realizedGrossReturnPct: 0,
          realizedNetReturnPct: 0,
          realizedPnlAmount: 0,
          commissionRate: signal?.commissionRate ?? this.commissionRate,
          entryFeeRate: feeConfig.entryFeeRate,
          exitFeeRate: feeConfig.exitFeeRate,
          stopLossSlippagePct: this.resolveStopLossSlippagePct(signal),
          stopLossSlippageTicks: this.resolveStopLossSlippageTicks(signal),
          marketExitSlippagePct: this.resolveMarketExitSlippagePct(signal),
          marketExitSlippageTicks: this.resolveMarketExitSlippageTicks(signal),
          slippageTickSize: this.resolveSlippageTickSize(signal),
          fills: [],
          ...(signal?.meta ? { signalMeta: { ...signal.meta } } : {}),
          highestHighSinceEntry: Math.max(signal?.entryPrice ?? candle.close, candle.high),
          lowestLowSinceEntry: Math.min(signal?.entryPrice ?? candle.close, candle.low),
          ...(signal?.stopLossPrice !== undefined && { stopLossPrice: signal.stopLossPrice }),
          ...(signal?.takeProfitPrice !== undefined && { takeProfitPrice: signal.takeProfitPrice }),
          ...(signal?.managedExit !== undefined && {
            managedExit: this.createManagedExitState(signal.managedExit)
          }),
          ...(hmmLookup?.regime ? { entryHmmRegime: { ...hmmLookup.regime } } : {})
        };
      }

      equityCurve.push({
        timestamp: candle.timestamp,
        equity: Number((equity + (position?.realizedPnlAmount ?? 0)).toFixed(4))
      });
    }

    if (position !== null && candles.length > 0) {
      const lastCandle = candles[candles.length - 1];
      if (!lastCandle) {
        throw new Error("No se pudo cerrar la posicion por falta de vela final.");
      }

      this.applyExitDecision(position, lastCandle, {
        exitPrice: lastCandle.close,
        exitType: "end-of-backtest",
        quantityFraction: position.remainingQuantityFraction
      });
      const lastHmm = hmmOptions?.regimeByCandleIndex.get(candles.length - 1)?.regime;
      if (lastHmm) {
        position.exitHmmRegime = { ...lastHmm };
      }
      const trade = this.buildCompletedTrade(position);
      trades.push(trade);
      equity += position.realizedPnlAmount;
      equityCurve[equityCurve.length - 1] = {
        timestamp: lastCandle.timestamp,
        equity: Number(equity.toFixed(4))
      };
    }

    const metrics = this.calculateMetrics(trades, equity, equityCurve, candles);
    if (hmmDiagnostics) {
      hmmDiagnostics.candleCoveragePct = candles.length === 0
        ? 0
        : Number(((hmmDiagnostics.candlesWithRegime / candles.length) * 100).toFixed(2));
      hmmDiagnostics.openedTradesAfterHmmFilter = trades.length;
      hmmDiagnostics.tradesWithoutRegime = trades.filter((trade) => !trade.entryHmmRegime).length;
    }

    return {
      trades,
      equityCurve,
      metrics,
      ...(hmmDiagnostics ? { hmmDiagnostics } : {})
    };
  }

  private createHmmDiagnostics(
    options: HmmExecutionOptions,
    candleCount: number
  ): HmmBacktestDiagnostics {
    return {
      enabled: true,
      exploration: options.exploration,
      strategyTimeframe: options.strategyTimeframe,
      hmmTimeframe: options.hmmTimeframe,
      regimeRowsLoaded: options.regimeRowsLoaded,
      firstRegimeTimestamp: options.firstRegimeTimestamp,
      lastRegimeTimestamp: options.lastRegimeTimestamp,
      candlesWithRegime: 0,
      candlesWithoutRegime: 0,
      candleCoveragePct: candleCount === 0 ? 0 : 0,
      tradesWithoutRegime: 0,
      blockedByDisallowedRegime: 0,
      blockedByLowConfidence: 0,
      blockedByMissingRegime: 0,
      allowedSignals: 0,
      openedTradesAfterHmmFilter: 0
    };
  }

  private evaluateHmmPermission(
    signal: StrategySignal | undefined,
    lookup: RegimeLookupResult | undefined,
    options: HmmExecutionOptions | undefined,
    diagnostics: HmmBacktestDiagnostics | undefined
  ): { allowed: boolean } {
    if (!signal || !options || !diagnostics) {
      return { allowed: true };
    }

    const filteringActive =
      options.allowedRegimes !== undefined || options.minimumConfidence !== undefined;
    if (!filteringActive) {
      diagnostics.allowedSignals += 1;
      return { allowed: true };
    }

    if (!lookup || lookup.missing || !lookup.regime) {
      diagnostics.blockedByMissingRegime += 1;
      return { allowed: false };
    }

    const current = lookup.regime;
    if (options.allowedRegimes && !options.allowedRegimes.has(current.regime)) {
      diagnostics.blockedByDisallowedRegime += 1;
      return { allowed: false };
    }

    if (
      options.minimumConfidence !== undefined &&
      current.confidence < options.minimumConfidence
    ) {
      diagnostics.blockedByLowConfidence += 1;
      return { allowed: false };
    }

    diagnostics.allowedSignals += 1;
    return { allowed: true };
  }

  private evaluateExitDecisions(
    position: Position,
    candle: Candle,
    signal: StrategySignal | undefined
  ): ExitDecision[] {
    if (position.managedExit) {
      return this.evaluateManagedExitDecisions(position, candle, signal);
    }

    // Prioridad 1: Signal-level stop loss
    const fixedStopLossExit = this.evaluateFixedStopLoss(position, candle);
    if (fixedStopLossExit !== null) {
      return [fixedStopLossExit];
    }

    // Prioridad 2: Signal-level take profit
    const fixedTakeProfitExit = this.evaluateFixedTakeProfit(position, candle);
    if (fixedTakeProfitExit !== null) {
      return [fixedTakeProfitExit];
    }

    // Prioridad 3: Señal opuesta
    if (
      (position.side === "long" && signal?.action === "sell") ||
      (position.side === "short" && signal?.action === "buy")
    ) {
      const signalExitPrice = signal?.entryPrice ?? candle.close;
      const customReason = signal?.closeReason;
      return [{
        exitPrice: signalExitPrice,
        exitType: customReason ?? "signal",
        quantityFraction: position.remainingQuantityFraction
      }];
    }

    return [];
  }

  private evaluateManagedExitDecisions(
    position: Position,
    candle: Candle,
    signal: StrategySignal | undefined
  ): ExitDecision[] {
    const managedExit = position.managedExit;
    if (!managedExit) {
      return [];
    }

    const stopTouched =
      position.side === "long"
        ? candle.low <= managedExit.activeStopLossPrice
        : candle.high >= managedExit.activeStopLossPrice;

    if (stopTouched) {
      return [{
        exitPrice: this.roundPrice(managedExit.activeStopLossPrice),
        exitType: "stop-loss",
        quantityFraction: position.remainingQuantityFraction
      }];
    }

    const touchedTargets = managedExit.takeProfitTargets.filter((target) =>
      position.side === "long"
        ? candle.high >= target.targetPrice
        : candle.low <= target.targetPrice
    );

    if (touchedTargets.length > 0) {
      const sortedTargets = this.sortTargets(position.side, touchedTargets);
      const decisions: ExitDecision[] = [];
      let remainingFraction = position.remainingQuantityFraction;

      for (const target of sortedTargets) {
        if (remainingFraction <= Number.EPSILON) {
          break;
        }

        const quantityFraction = Math.min(remainingFraction, target.quantityFraction);
        if (quantityFraction <= Number.EPSILON) {
          continue;
        }

        decisions.push({
          exitPrice: this.roundPrice(target.targetPrice),
          exitType: "take-profit",
          quantityFraction,
          ...(target.label ? { label: target.label } : {})
        });
        remainingFraction -= quantityFraction;
      }

      if (decisions.length > 0) {
        return decisions;
      }
    }

    if (
      (position.side === "long" && signal?.action === "sell") ||
      (position.side === "short" && signal?.action === "buy")
    ) {
      const signalExitPrice = signal?.entryPrice ?? candle.close;
      const customReason = signal?.closeReason;
      return [{
        exitPrice: signalExitPrice,
        exitType: customReason ?? "signal",
        quantityFraction: position.remainingQuantityFraction
      }];
    }

    return [];
  }

  private applyExitDecision(
    position: Position,
    candle: Candle,
    exitDecision: ExitDecision
  ): void {
    const quantityFraction = Math.min(
      position.remainingQuantityFraction,
      exitDecision.quantityFraction
    );

    if (quantityFraction <= Number.EPSILON) {
      return;
    }

    const finalExitPrice = this.applyExitSlippage(position, exitDecision.exitPrice, exitDecision.exitType);
    const grossReturn =
      position.side === "long"
        ? finalExitPrice / position.entryPrice - 1
        : position.entryPrice / finalExitPrice - 1;
    const totalFees = position.entryFeeRate + position.exitFeeRate;
    const netReturn = grossReturn - totalFees;

    position.realizedGrossReturnPct += grossReturn * quantityFraction * 100;
    position.realizedNetReturnPct += netReturn * quantityFraction * 100;
    position.realizedPnlAmount += position.capitalAtEntry * quantityFraction * netReturn;
    position.remainingQuantityFraction = Math.max(
      0,
      position.remainingQuantityFraction - quantityFraction
    );
    position.fills.push({
      exitTime: candle.timestamp,
      exitPrice: this.roundPrice(finalExitPrice),
      quantityPct: Number((quantityFraction * 100).toFixed(4)),
      returnPct: Number((netReturn * 100).toFixed(4)),
      exitType: exitDecision.exitType,
      ...(exitDecision.label ? { label: exitDecision.label } : {})
    });

    if (position.managedExit && exitDecision.exitType === "take-profit") {
      const targetIndex = position.managedExit.takeProfitTargets.findIndex(
        (target) =>
          Math.abs(target.targetPrice - exitDecision.exitPrice) < 1e-4 &&
          target.label === exitDecision.label
      );

      if (targetIndex >= 0) {
        position.managedExit.takeProfitTargets.splice(targetIndex, 1);
      }
    }

    position.exitHmmRegime = position.exitHmmRegime ?? position.entryHmmRegime;
  }

  private buildCompletedTrade(position: Position): Trade {
    const lastFill = position.fills[position.fills.length - 1];
    const effectiveGrossReturn = position.realizedGrossReturnPct / 100;
    const effectiveExitPrice =
      position.side === "long"
        ? position.entryPrice * (1 + effectiveGrossReturn)
        : position.entryPrice / (1 + effectiveGrossReturn);

    return {
      side: position.side,
      entryTime: position.entryTime,
      exitTime: lastFill?.exitTime ?? position.entryTime,
      entryPrice: this.roundPrice(position.entryPrice),
      exitPrice: this.roundPrice(effectiveExitPrice),
      returnPct: Number(position.realizedNetReturnPct.toFixed(4)),
      commissionRate: position.commissionRate,
      entryFeeRate: position.entryFeeRate,
      exitFeeRate: position.exitFeeRate,
      mfePct: Number(this.computeMfePct(position).toFixed(4)),
      maePct: Number(this.computeMaePct(position).toFixed(4)),
      highestHighSinceEntry: this.roundPrice(position.highestHighSinceEntry),
      lowestLowSinceEntry: this.roundPrice(position.lowestLowSinceEntry),
      ...(position.signalMeta ? { signalMeta: { ...position.signalMeta } } : {}),
      ...(position.entryHmmRegime ? { entryHmmRegime: { ...position.entryHmmRegime } } : {}),
      ...(position.exitHmmRegime ? { exitHmmRegime: { ...position.exitHmmRegime } } : {}),
      ...(lastFill?.exitType ? { exitType: lastFill.exitType } : {}),
      ...(position.fills.length > 0 ? { fills: [...position.fills] } : {})
    };
  }

  private updateExcursionState(position: Position, candle: Candle): void {
    position.highestHighSinceEntry = Math.max(position.highestHighSinceEntry, candle.high);
    position.lowestLowSinceEntry = Math.min(position.lowestLowSinceEntry, candle.low);
  }

  private computeMfePct(position: Position): number {
    if (position.entryPrice <= 0) return 0;
    if (position.side === "long") {
      return ((position.highestHighSinceEntry - position.entryPrice) / position.entryPrice) * 100;
    }

    return ((position.entryPrice - position.lowestLowSinceEntry) / position.entryPrice) * 100;
  }

  private computeMaePct(position: Position): number {
    if (position.entryPrice <= 0) return 0;
    if (position.side === "long") {
      return ((position.entryPrice - position.lowestLowSinceEntry) / position.entryPrice) * 100;
    }

    return ((position.highestHighSinceEntry - position.entryPrice) / position.entryPrice) * 100;
  }

  private resolveFeeConfig(signal: StrategySignal | undefined): {
    entryFeeRate: number;
    exitFeeRate: number;
  } {
    const fallback = signal?.commissionRate ?? this.commissionRate;
    const makerFeeRate = signal?.makerFeeRate ?? fallback;
    const takerFeeRate = signal?.takerFeeRate ?? fallback;
    const entryMode: FeeMode | undefined = signal?.entryFeeMode;
    const exitMode: FeeMode | undefined = signal?.exitFeeMode;

    if (!entryMode && !exitMode && signal?.makerFeeRate === undefined && signal?.takerFeeRate === undefined) {
      return {
        entryFeeRate: fallback,
        exitFeeRate: fallback
      };
    }

    return {
      entryFeeRate: entryMode === "maker" ? makerFeeRate : takerFeeRate,
      exitFeeRate: exitMode === "maker" ? makerFeeRate : takerFeeRate
    };
  }

  private resolveStopLossSlippagePct(signal: StrategySignal | undefined): number {
    return Math.max(0, signal?.slippagePct ?? 0);
  }

  private resolveStopLossSlippageTicks(signal: StrategySignal | undefined): number {
    return Math.max(0, signal?.slippageTicks ?? 0);
  }

  private resolveMarketExitSlippagePct(signal: StrategySignal | undefined): number {
    return this.resolveStopLossSlippagePct(signal);
  }

  private resolveMarketExitSlippageTicks(signal: StrategySignal | undefined): number {
    return this.resolveStopLossSlippageTicks(signal);
  }

  private resolveSlippageTickSize(signal: StrategySignal | undefined): number {
    return Math.max(0, signal?.tickSize ?? 0);
  }

  private applyExitSlippage(position: Position, rawPrice: number, exitType: TradeExitType): number {
    const slippagePct = exitType === "stop-loss"
      ? position.stopLossSlippagePct
      : this.requiresMarketSlippage(exitType)
        ? position.marketExitSlippagePct
        : 0;
    const slippageTicks = exitType === "stop-loss"
      ? position.stopLossSlippageTicks
      : this.requiresMarketSlippage(exitType)
        ? position.marketExitSlippageTicks
        : 0;

    const slippageFromPct = rawPrice * (slippagePct / 100);
    const slippageFromTicks = slippageTicks * position.slippageTickSize;
    const slippageValue = slippageFromPct + slippageFromTicks;

    if (slippageValue <= 0) {
      return rawPrice;
    }

    const adjusted = position.side === "long"
      ? rawPrice - slippageValue
      : rawPrice + slippageValue;

    return this.roundPrice(Math.max(0.00000001, adjusted));
  }

  private requiresMarketSlippage(exitType: TradeExitType): boolean {
    return (
      exitType === "no-follow-through" ||
      exitType === "max-hold" ||
      exitType === "end-of-backtest"
    );
  }

  private createManagedExitState(managedExit: StrategyManagedExit): ManagedExitState {
    const takeProfitTargets = (managedExit.takeProfitTargets ?? []).map((target) =>
      this.mapTakeProfitTarget(target)
    );
    const totalTargetFraction = takeProfitTargets.reduce(
      (acc, target) => acc + target.quantityFraction,
      0
    );

    if (totalTargetFraction > 1 + 1e-6) {
      throw new Error("La suma de quantityPct en takeProfitTargets no puede exceder 100%.");
    }

    return {
      stopLossPrice: managedExit.stopLossPrice,
      activeStopLossPrice: managedExit.stopLossPrice,
      takeProfitTargets,
      ...(managedExit.breakEvenTriggerPrice !== undefined && {
        breakEvenTriggerPrice: managedExit.breakEvenTriggerPrice
      }),
      breakEvenActive: false,
      ...(managedExit.trailingActivationPrice !== undefined && {
        trailingActivationPrice: managedExit.trailingActivationPrice
      }),
      ...(managedExit.trailingDistance !== undefined && {
        trailingDistance: managedExit.trailingDistance
      }),
      trailingActive: false
    };
  }

  private mapTakeProfitTarget(target: StrategyTakeProfitTarget): ManagedTargetState {
    if (target.quantityPct <= 0 || target.quantityPct > 100) {
      throw new Error("Cada take profit target debe tener quantityPct entre 0 y 100.");
    }

    return {
      targetPrice: target.targetPrice,
      quantityFraction: target.quantityPct / 100,
      ...(target.label ? { label: target.label } : {})
    };
  }

  private sortTargets(
    side: PositionSide,
    targets: ManagedTargetState[]
  ): ManagedTargetState[] {
    return [...targets].sort((left, right) =>
      side === "long"
        ? left.targetPrice - right.targetPrice
        : right.targetPrice - left.targetPrice
    );
  }

  private advanceManagedExitState(position: Position, candle: Candle): void {
    const managedExit = position.managedExit;
    if (!managedExit) {
      return;
    }

    const breakEvenTriggered =
      managedExit.breakEvenTriggerPrice !== undefined &&
      (position.side === "long"
        ? candle.high >= managedExit.breakEvenTriggerPrice
        : candle.low <= managedExit.breakEvenTriggerPrice);

    if (breakEvenTriggered) {
      managedExit.breakEvenActive = true;
      managedExit.activeStopLossPrice =
        position.side === "long"
          ? Math.max(managedExit.activeStopLossPrice, position.entryPrice)
          : Math.min(managedExit.activeStopLossPrice, position.entryPrice);
    }

    const trailingCanActivate =
      managedExit.trailingDistance !== undefined &&
      (managedExit.trailingActivationPrice === undefined ||
        (position.side === "long"
          ? candle.high >= managedExit.trailingActivationPrice
          : candle.low <= managedExit.trailingActivationPrice));

    if (trailingCanActivate) {
      managedExit.trailingActive = true;
    }

    if (!managedExit.trailingActive || managedExit.trailingDistance === undefined) {
      return;
    }

    const trailingStopPrice =
      position.side === "long"
        ? candle.close - managedExit.trailingDistance
        : candle.close + managedExit.trailingDistance;

    managedExit.activeStopLossPrice =
      position.side === "long"
        ? Math.max(managedExit.activeStopLossPrice, trailingStopPrice)
        : Math.min(managedExit.activeStopLossPrice, trailingStopPrice);
  }

  private shouldOpenLong(signal: StrategySignal | undefined): boolean {
    if (!signal) {
      return false;
    }

    if (signal.entrySide) {
      return signal.entrySide === "long" && signal.action === "buy";
    }

    return signal.action === "buy";
  }

  private shouldOpenShort(signal: StrategySignal | undefined): boolean {
    if (!signal || !signal.entrySide) {
      return false;
    }

    return signal.entrySide === "short" && signal.action === "sell";
  }

  private evaluateFixedStopLoss(position: Position, candle: Candle): ExitDecision | null {
    if (position.stopLossPrice === undefined) {
      return null;
    }

    const touched =
      position.side === "long"
        ? candle.low <= position.stopLossPrice
        : candle.high >= position.stopLossPrice;

    if (!touched) {
      return null;
    }

    return {
      exitPrice: this.roundPrice(position.stopLossPrice),
      exitType: "stop-loss",
      quantityFraction: position.remainingQuantityFraction
    };
  }

  private evaluateFixedTakeProfit(position: Position, candle: Candle): ExitDecision | null {
    if (position.takeProfitPrice === undefined) {
      return null;
    }

    const touched =
      position.side === "long"
        ? candle.high >= position.takeProfitPrice
        : candle.low <= position.takeProfitPrice;

    if (!touched) {
      return null;
    }

    return {
      exitPrice: this.roundPrice(position.takeProfitPrice),
      exitType: "take-profit",
      quantityFraction: position.remainingQuantityFraction
    };
  }

  private calculateMetrics(
    trades: Trade[],
    finalCapital: number,
    equityCurve: EquityPoint[],
    candles: Candle[]
  ): BacktestMetrics {
    const wins = trades.filter((t) => t.returnPct > 0);
    const losses = trades.filter((t) => t.returnPct <= 0);

    const grossProfit = wins.reduce((acc, t) => acc + t.returnPct, 0);
    const grossLossAbs = Math.abs(
      losses.reduce((acc, t) => acc + t.returnPct, 0)
    );

    const maxDrawdownPct = this.computeMaxDrawdownPct(equityCurve);

    const totalReturnPct = Number(
      (((finalCapital - this.initialCapital) / this.initialCapital) * 100).toFixed(2)
    );

    const winRatePct =
      trades.length === 0
        ? 0
        : Number(((wins.length / trades.length) * 100).toFixed(2));

    const profitFactor =
      grossLossAbs === 0
        ? Number(grossProfit.toFixed(2))
        : Number((grossProfit / grossLossAbs).toFixed(2));

    const { avgWinPct, avgLossPct, bestTradePct, worstTradePct } =
      this.computeTradeStats(wins, losses);

    const { expectancyPct, payoffRatio, kellyCriterionPct } =
      this.computeEdgeMetrics(wins, losses, trades.length);

    const { volatilityPct, sharpeRatio, sortinoRatio, varPct95 } =
      this.computeRiskMetrics(equityCurve, candles);

    const cagrPct = this.computeCAGR(candles, finalCapital);

    const returnToDrawdown =
      maxDrawdownPct === 0
        ? 0
        : Number((totalReturnPct / maxDrawdownPct).toFixed(2));

    const buyAndHoldReturnPct = this.computeBuyAndHold(candles);

    const maxDrawdownDurationCandles =
      this.computeMaxDrawdownDuration(equityCurve);

    const { maxConsecutiveWins, maxConsecutiveLosses } =
      this.computeConsecutiveStreaks(trades);

    const totalCommissionRate = trades.reduce(
      (acc, trade) => acc + ((trade.entryFeeRate ?? trade.commissionRate ?? this.commissionRate) + (trade.exitFeeRate ?? trade.commissionRate ?? this.commissionRate)) / 2,
      0
    );
    const totalRoundTripFees = trades.reduce(
      (acc, trade) => acc + (trade.entryFeeRate ?? trade.commissionRate ?? this.commissionRate) + (trade.exitFeeRate ?? trade.commissionRate ?? this.commissionRate),
      0
    );
    const averageCommissionRate =
      trades.length === 0 ? this.commissionRate : totalCommissionRate / trades.length;
    const commissionRatePct = Number((averageCommissionRate * 100).toFixed(4));
    const totalCommissionPct = Number((totalRoundTripFees * 100).toFixed(4));

    return {
      initialCapital: this.initialCapital,
      finalCapital: Number(finalCapital.toFixed(2)),
      totalReturnPct,
      cagrPct,
      returnToDrawdown,
      maxDrawdownPct,
      maxDrawdownDurationCandles,
      volatilityPct,
      sharpeRatio,
      sortinoRatio,
      varPct95,
      totalTrades: trades.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRatePct,
      avgWinPct,
      avgLossPct,
      bestTradePct,
      worstTradePct,
      profitFactor,
      expectancyPct,
      payoffRatio,
      kellyCriterionPct,
      commissionRatePct,
      totalCommissionPct,
      buyAndHoldReturnPct,
      maxConsecutiveWins,
      maxConsecutiveLosses
    };
  }

  private roundPrice(price: number): number {
    return Number(price.toFixed(10));
  }

  private computeTradeStats(
    wins: Trade[],
    losses: Trade[]
  ): {
    avgWinPct: number;
    avgLossPct: number;
    bestTradePct: number;
    worstTradePct: number;
  } {
    const allTrades = [...wins, ...losses];
    if (allTrades.length === 0) {
      return { avgWinPct: 0, avgLossPct: 0, bestTradePct: 0, worstTradePct: 0 };
    }

    const avgWinPct =
      wins.length === 0
        ? 0
        : Number(
            (wins.reduce((acc, t) => acc + t.returnPct, 0) / wins.length).toFixed(4)
          );

    const avgLossPct =
      losses.length === 0
        ? 0
        : Number(
            (losses.reduce((acc, t) => acc + t.returnPct, 0) / losses.length).toFixed(4)
          );

    let bestTrade = -Infinity;
    let worstTrade = Infinity;
    for (const trade of allTrades) {
      if (trade.returnPct > bestTrade) {
        bestTrade = trade.returnPct;
      }
      if (trade.returnPct < worstTrade) {
        worstTrade = trade.returnPct;
      }
    }

    const bestTradePct = Number(bestTrade.toFixed(4));
    const worstTradePct = Number(worstTrade.toFixed(4));

    return { avgWinPct, avgLossPct, bestTradePct, worstTradePct };
  }

  private computeEdgeMetrics(
    wins: Trade[],
    losses: Trade[],
    totalTrades: number
  ): {
    expectancyPct: number;
    payoffRatio: number;
    kellyCriterionPct: number;
  } {
    if (totalTrades === 0) {
      return { expectancyPct: 0, payoffRatio: 0, kellyCriterionPct: 0 };
    }

    const winRate = wins.length / totalTrades;
    const lossRate = losses.length / totalTrades;

    const avgWin =
      wins.length === 0
        ? 0
        : wins.reduce((acc, t) => acc + t.returnPct, 0) / wins.length;

    const avgLossAbs =
      losses.length === 0
        ? 0
        : Math.abs(
            losses.reduce((acc, t) => acc + t.returnPct, 0) / losses.length
          );

    const expectancyPct = Number(
      (winRate * avgWin - lossRate * avgLossAbs).toFixed(4)
    );

    const payoffRatio =
      avgLossAbs === 0
        ? 0
        : Number((avgWin / avgLossAbs).toFixed(2));

    const kellyCriterionPct =
      payoffRatio === 0
        ? 0
        : Number(
            (Math.max(0, winRate - lossRate / payoffRatio) * 100).toFixed(2)
          );

    return { expectancyPct, payoffRatio, kellyCriterionPct };
  }

  private computeRiskMetrics(
    equityCurve: EquityPoint[],
    candles: Candle[]
  ): {
    volatilityPct: number;
    sharpeRatio: number;
    sortinoRatio: number;
    varPct95: number;
  } {
    const zero = { volatilityPct: 0, sharpeRatio: 0, sortinoRatio: 0, varPct95: 0 };

    if (equityCurve.length < 2) {
      return zero;
    }

    const returns: number[] = [];
    for (let i = 1; i < equityCurve.length; i += 1) {
      const prev = equityCurve[i - 1];
      const curr = equityCurve[i];
      if (prev && curr && prev.equity > 0) {
        returns.push((curr.equity - prev.equity) / prev.equity);
      }
    }

    if (returns.length < 2) {
      return zero;
    }

    const firstTs = candles[0]?.timestamp.getTime() ?? 0;
    const lastTs = candles[candles.length - 1]?.timestamp.getTime() ?? 0;
    const spanMs = lastTs - firstTs;
    const avgCandleMs = spanMs > 0 ? spanMs / (candles.length - 1) : 86400000;
    const avgDaysPerCandle = avgCandleMs / 86400000;
    const annFactor = Math.max(1, 365.25 / avgDaysPerCandle);

    const n = returns.length;
    const mean = returns.reduce((acc, r) => acc + r, 0) / n;
    const variance = returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / n;
    const stdDev = Math.sqrt(variance);

    const annMean = mean * annFactor;
    const annStdDev = stdDev * Math.sqrt(annFactor);

    const volatilityPct = Number((annStdDev * 100).toFixed(2));
    const sharpeRatio =
      annStdDev === 0 ? 0 : Number((annMean / annStdDev).toFixed(2));

    const downsideReturns = returns.filter((r) => r < 0);
    let sortinoRatio = 0;
    if (downsideReturns.length > 0) {
      const downsideVar = downsideReturns.reduce((acc, r) => acc + r ** 2, 0) / n;
      const annDownsideStdDev = Math.sqrt(downsideVar) * Math.sqrt(annFactor);
      sortinoRatio =
        annDownsideStdDev === 0
          ? 0
          : Number((annMean / annDownsideStdDev).toFixed(2));
    }

    const sorted = [...returns].sort((a, b) => a - b);
    const percentilePos = (sorted.length - 1) * 0.05;
    const lowIndex = Math.floor(percentilePos);
    const highIndex = Math.ceil(percentilePos);
    const lowValue = sorted[lowIndex] ?? sorted[0] ?? 0;
    const highValue = sorted[highIndex] ?? lowValue;
    const weight = percentilePos - lowIndex;
    const varReturn = lowValue + (highValue - lowValue) * weight;
    const varPct95 = Number((varReturn * 100).toFixed(4));

    return { volatilityPct, sharpeRatio, sortinoRatio, varPct95 };
  }

  private computeCAGR(candles: Candle[], finalCapital: number): number {
    if (candles.length < 2 || this.initialCapital <= 0) {
      return 0;
    }

    const firstTs = candles[0]?.timestamp.getTime() ?? 0;
    const lastTs = candles[candles.length - 1]?.timestamp.getTime() ?? 0;
    const years = (lastTs - firstTs) / (365.25 * 24 * 3600 * 1000);

    if (years <= 0) {
      return 0;
    }

    const cagr = (Math.pow(finalCapital / this.initialCapital, 1 / years) - 1) * 100;
    return Number(cagr.toFixed(2));
  }

  private computeBuyAndHold(candles: Candle[]): number {
    if (candles.length < 2) {
      return 0;
    }

    const firstClose = candles[0]?.close ?? 0;
    const lastClose = candles[candles.length - 1]?.close ?? 0;

    if (firstClose === 0) {
      return 0;
    }

    return Number(((lastClose / firstClose - 1) * 100).toFixed(2));
  }

  private computeMaxDrawdownDuration(equityCurve: EquityPoint[]): number {
    if (equityCurve.length === 0) {
      return 0;
    }

    const firstPoint = equityCurve[0];
    if (!firstPoint) {
      return 0;
    }

    let peak = firstPoint.equity;
    let currentDuration = 0;
    let maxDuration = 0;

    for (const point of equityCurve) {
      if (point.equity >= peak) {
        peak = point.equity;
        currentDuration = 0;
      } else {
        currentDuration += 1;
        if (currentDuration > maxDuration) {
          maxDuration = currentDuration;
        }
      }
    }

    return maxDuration;
  }

  private computeConsecutiveStreaks(trades: Trade[]): {
    maxConsecutiveWins: number;
    maxConsecutiveLosses: number;
  } {
    if (trades.length === 0) {
      return { maxConsecutiveWins: 0, maxConsecutiveLosses: 0 };
    }

    let maxWins = 0;
    let maxLosses = 0;
    let curWins = 0;
    let curLosses = 0;

    for (const trade of trades) {
      if (trade.returnPct > 0) {
        curWins += 1;
        curLosses = 0;
        if (curWins > maxWins) {
          maxWins = curWins;
        }
      } else {
        curLosses += 1;
        curWins = 0;
        if (curLosses > maxLosses) {
          maxLosses = curLosses;
        }
      }
    }

    return { maxConsecutiveWins: maxWins, maxConsecutiveLosses: maxLosses };
  }

  private computeMaxDrawdownPct(equityCurve: EquityPoint[]): number {
    if (equityCurve.length === 0) {
      return 0;
    }

    const firstPoint = equityCurve[0];
    if (!firstPoint) {
      return 0;
    }

    let peak = firstPoint.equity;
    let maxDrawdown = 0;

    for (const point of equityCurve) {
      if (point.equity > peak) {
        peak = point.equity;
      }
      const drawdown = ((peak - point.equity) / peak) * 100;
      if (drawdown > maxDrawdown) {
        maxDrawdown = drawdown;
      }
    }

    return Number(maxDrawdown.toFixed(2));
  }
}
