import { logger } from "../../shared/logger.js";
import type { Database } from "../../infrastructure/db/Database.js";
import type { TelegramAlertService } from "../../infrastructure/alerts/TelegramAlertService.js";
import type { RollingMetricsCalculator } from "./RollingMetricsCalculator.js";

// ---------------------------------------------------------------------------
// KillSwitchService
//
// Evaluates risk thresholds on every candle tick (called from PaperTradingBot).
// When a threshold is breached it:
//   1. Logs the event to DB
//   2. Sends Telegram alert
//   3. Returns `true` so PaperTradingBot knows to stop
//
// Thresholds (all configurable via env):
//   - maxDrawdownPct  : current drawdown > X% of initialCapital  → KILL
//   - minFillRate     : (filled/signals) < X over last N signals  → KILL
//   - maxFeesGrossRatio : fees/grossPnl > X                       → KILL
//   - maxHoldRatio    : (maxHold+noFT exits)/all trades > X       → KILL
// ---------------------------------------------------------------------------

export interface KillSwitchConfig {
  maxDrawdownPct: number;
  minFillRate: number;
  fillRateWindow: number;
  maxFeesGrossRatio: number;
  maxHoldRatio: number;
  initialCapital: number;
}

export class KillSwitchService {
  private triggered = false;
  private triggerReason: string | null = null;

  constructor(
    private readonly db: Database,
    private readonly alerts: TelegramAlertService,
    private readonly metrics: RollingMetricsCalculator,
    private readonly config: KillSwitchConfig
  ) {}

  // ---------------------------------------------------------------------------
  // Public
  // ---------------------------------------------------------------------------

  get isTriggered(): boolean {
    return this.triggered;
  }

  get reason(): string | null {
    return this.triggerReason;
  }

  /**
   * Evaluate all thresholds.
   * @returns true if kill switch was just fired (caller should stop the bot)
   */
  evaluate(): boolean {
    if (this.triggered) return true; // already dead

    const snap = this.metrics.getSnapshot();

    // --- 1. Max drawdown ---
    const drawdownPct =
      this.config.initialCapital > 0
        ? (snap.currentDrawdownUsdt / this.config.initialCapital) * 100
        : 0;

    if (drawdownPct >= this.config.maxDrawdownPct) {
      return this.trigger("max_drawdown", {
        drawdownPct: drawdownPct.toFixed(2),
        threshold: this.config.maxDrawdownPct,
        currentDrawdownUsdt: snap.currentDrawdownUsdt.toFixed(4),
      });
    }

    // --- 2. Fill rate too low (only once enough signals have been generated) ---
    if (snap.tradeCount >= this.config.fillRateWindow) {
      if (snap.fillRate < this.config.minFillRate) {
        return this.trigger("low_fill_rate", {
          fillRate: (snap.fillRate * 100).toFixed(1) + "%",
          threshold: (this.config.minFillRate * 100).toFixed(1) + "%",
          tradeCount: snap.tradeCount,
          signalCount: snap.recentTradeCount,
        });
      }
    }

    // --- 3. Fees eating too much of gross profit ---
    if (snap.tradeCount >= 10 && snap.feesGrossRatio >= this.config.maxFeesGrossRatio) {
      return this.trigger("high_fee_ratio", {
        feesGrossRatio: snap.feesGrossRatio.toFixed(2),
        threshold: this.config.maxFeesGrossRatio,
        totalFees: snap.totalFees.toFixed(4),
        totalGrossPnl: snap.totalGrossPnl.toFixed(4),
      });
    }

    // --- 4. Too many maxHold / noFT exits (strategy not working) ---
    if (snap.tradeCount >= 10 && snap.maxHoldRatio >= this.config.maxHoldRatio) {
      return this.trigger("high_max_hold_ratio", {
        maxHoldRatio: (snap.maxHoldRatio * 100).toFixed(1) + "%",
        threshold: (this.config.maxHoldRatio * 100).toFixed(1) + "%",
        tradeCount: snap.tradeCount,
      });
    }

    return false;
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private trigger(reason: string, details: Record<string, unknown>): true {
    this.triggered = true;
    this.triggerReason = reason;

    logger.error("KillSwitch triggered", { reason, details });

    this.db.updateBotState({ status: "killed", killReason: reason });
    this.db.logEvent({
      eventType: "kill_switch_triggered",
      severity: "critical",
      message: `Kill switch: ${reason}`,
      metaJson: JSON.stringify(details),
    });

    // Fire-and-forget; do not await to avoid blocking the bot shutdown path
    this.alerts
      .killSwitchTriggered(reason, details)
      .catch((err: unknown) =>
        logger.error("KillSwitch alert failed", {
          err: err instanceof Error ? err.message : String(err),
        })
      );

    return true;
  }
}
