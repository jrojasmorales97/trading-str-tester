import { logger } from "../shared/logger.js";
import type { Database } from "../infrastructure/db/Database.js";
import type { TelegramAlertService } from "../infrastructure/alerts/TelegramAlertService.js";

// ---------------------------------------------------------------------------
// DailyReportService
//
// Fires once per UTC day at `reportUtcHour` (default 00:00 UTC).
// Queries the DB for yesterday's activity, writes to daily_reports, and
// sends a summary to Telegram.
//
// Scheduling: polls every minute; fires when currentHour === reportUtcHour
// and the date has changed since the last run.
// ---------------------------------------------------------------------------

export class DailyReportService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastRunDate: string | null = null; // 'YYYY-MM-DD'

  constructor(
    private readonly db: Database,
    private readonly telegram: TelegramAlertService,
    private readonly opts: {
      reportUtcHour: number;
    }
  ) {}

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  start(): void {
    // Poll every 60 s
    this.timer = setInterval(() => {
      this.maybeRun();
    }, 60_000);

    // Also attempt on startup (in case bot restarted after scheduled window)
    this.maybeRun();
    logger.info("DailyReportService started", { reportUtcHour: this.opts.reportUtcHour });
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private maybeRun(): void {
    const now = new Date();
    const utcHour = now.getUTCHours();
    const utcDate = toUtcDateString(now);

    // Only fire once per day, at the configured hour
    if (utcHour !== this.opts.reportUtcHour) return;
    if (this.lastRunDate === utcDate) return;

    this.lastRunDate = utcDate;

    // Report on yesterday
    const yesterday = toUtcDateString(new Date(now.getTime() - 86_400_000));

    this.generateReport(yesterday).catch((err: unknown) =>
      logger.error("DailyReportService: report generation failed", {
        date: yesterday,
        err: err instanceof Error ? err.message : String(err),
      })
    );
  }

  async generateReport(reportDate: string): Promise<void> {
    logger.info("DailyReportService: generating report", { reportDate });

    try {
      const fields = this.computeFields(reportDate);

      this.db.upsertDailyReport(reportDate, fields);

      this.db.logEvent({
        eventType: "daily_report_sent",
        severity: "info",
        message: `Daily report generated for ${reportDate}`,
        metaJson: JSON.stringify({
          trades: fields.trades_closed,
          netPnl: fields.net_pnl,
          winRate: fields.win_rate_pct,
        }),
      });

      await this.sendTelegram(reportDate, fields);
    } catch (err) {
      logger.error("DailyReportService: error computing report", {
        reportDate,
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Compute
  // ---------------------------------------------------------------------------

  private computeFields(reportDate: string): Record<string, unknown> {
    const dayStart = `${reportDate}T00:00:00.000Z`;
    const dayEnd   = `${reportDate}T23:59:59.999Z`;

    // --- Trades for this day ---
    const tradeRows = this.db
      .prepare<{ trade_id: string; net_pnl: number; gross_pnl: number; fees: number; exit_reason: string | null }>(
        `SELECT trade_id, net_pnl, gross_pnl, fees, exit_reason
         FROM paper_trades
         WHERE status = 'closed'
           AND exit_time >= ? AND exit_time <= ?`
      )
      .all(dayStart, dayEnd) as Array<{
        trade_id: string;
        net_pnl: number;
        gross_pnl: number;
        fees: number;
        exit_reason: string | null;
      }>;

    const tradesClosed = tradeRows.length;
    const netPnl = tradeRows.reduce((s, r) => s + (r.net_pnl ?? 0), 0);
    const grossPnl = tradeRows.reduce((s, r) => s + (r.gross_pnl ?? 0), 0);
    const fees = tradeRows.reduce((s, r) => s + (r.fees ?? 0), 0);
    const wins = tradeRows.filter((r) => r.net_pnl > 0).length;
    const winRatePct = tradesClosed > 0 ? (wins / tradesClosed) * 100 : null;

    const grossProfit = tradeRows.filter((r) => r.gross_pnl > 0).reduce((s, r) => s + r.gross_pnl, 0);
    const grossLoss = Math.abs(tradeRows.filter((r) => r.gross_pnl < 0).reduce((s, r) => s + r.gross_pnl, 0));
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? null : null;

    const avgTradePct = tradesClosed > 0
      ? tradeRows.reduce((s, r) => s + (r.net_pnl ?? 0), 0) / tradesClosed
      : null;

    const tpExits = tradeRows.filter((r) => r.exit_reason === "tp").length;
    const slExits = tradeRows.filter((r) => r.exit_reason === "sl").length;
    const maxHoldExits = tradeRows.filter((r) => r.exit_reason === "max-hold").length;
    const noFtExits = tradeRows.filter((r) => r.exit_reason === "no-follow-through").length;

    // --- Signals ---
    const sigRow = this.db
      .prepare<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM strategy_signals WHERE created_at >= ? AND created_at <= ?`
      )
      .get(dayStart, dayEnd) as { cnt: number } | undefined;
    const signalsGenerated = sigRow?.cnt ?? 0;

    // --- Orders ---
    const ordRow = this.db
      .prepare<{
        created: number;
        touched: number;
        filled: number;
        expired: number;
      }>(
        `SELECT
           COUNT(*) AS created,
           SUM(CASE WHEN buffer_0_touched = 1 THEN 1 ELSE 0 END) AS touched,
           SUM(CASE WHEN buffer_0_filled = 1 THEN 1 ELSE 0 END)  AS filled,
           SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END)   AS expired
         FROM paper_orders
         WHERE created_at >= ? AND created_at <= ?`
      )
      .get(dayStart, dayEnd) as { created: number; touched: number; filled: number; expired: number } | undefined;

    const ordersCreated = ordRow?.created ?? 0;
    const ordersTouched = ordRow?.touched ?? 0;
    const ordersFilled  = ordRow?.filled ?? 0;
    const ordersExpired = ordRow?.expired ?? 0;

    const fillRateOnSignals = signalsGenerated > 0 ? ordersFilled / signalsGenerated : null;
    const fillRateOnTouched = ordersTouched > 0 ? ordersFilled / ordersTouched : null;

    // --- Data gaps ---
    const gapRow = this.db
      .prepare<{ detected: number; recovered: number; unrecoverable: number }>(
        `SELECT
           COUNT(*) AS detected,
           SUM(CASE WHEN recovered = 1 THEN 1 ELSE 0 END) AS recovered,
           SUM(CASE WHEN gap_type = 'critical_gap' OR gap_type = 'unrecoverable_gap' THEN 1 ELSE 0 END) AS unrecoverable
         FROM data_gaps
         WHERE gap_start >= ? AND gap_start <= ?`
      )
      .get(dayStart, dayEnd) as { detected: number; recovered: number; unrecoverable: number } | undefined;

    const gapsDetected = gapRow?.detected ?? 0;
    const gapsRecovered = gapRow?.recovered ?? 0;
    const gapsUnrecoverable = gapRow?.unrecoverable ?? 0;

    // --- Health: uptime estimate from health_checks ---
    const hcRow = this.db
      .prepare<{ total: number; healthy: number }>(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'healthy' THEN 1 ELSE 0 END) AS healthy
         FROM health_checks
         WHERE checked_at >= ? AND checked_at <= ?`
      )
      .get(dayStart, dayEnd) as { total: number; healthy: number } | undefined;

    const uptimePct = (hcRow?.total ?? 0) > 0
      ? ((hcRow!.healthy / hcRow!.total) * 100)
      : null;

    // --- Fill model comparison JSON ---
    const fmRows = this.db
      .prepare<{ model_key: string; filled: number; net_pnl: number }>(
        `SELECT model_key,
                SUM(CASE WHEN filled = 1 THEN 1 ELSE 0 END) AS filled,
                SUM(COALESCE(net_pnl_per_unit, 0)) AS net_pnl
         FROM fill_model_results fmr
         JOIN paper_orders po ON po.order_id = fmr.order_id
         WHERE po.created_at >= ? AND po.created_at <= ?
         GROUP BY model_key`
      )
      .all(dayStart, dayEnd) as Array<{ model_key: string; filled: number; net_pnl: number }>;

    const fillModelsJson: Record<string, { filled: number; fillRate: number; netPnl: number }> = {};
    if (ordersCreated > 0) {
      for (const r of fmRows) {
        fillModelsJson[r.model_key] = {
          filled: r.filled,
          fillRate: r.filled / ordersCreated,
          netPnl: r.net_pnl,
        };
      }
    }

    return {
      uptime_pct: uptimePct,
      gaps_detected: gapsDetected,
      gaps_recovered: gapsRecovered,
      gaps_unrecoverable: gapsUnrecoverable,
      signals_generated: signalsGenerated,
      orders_created: ordersCreated,
      orders_touched: ordersTouched,
      orders_filled: ordersFilled,
      orders_expired: ordersExpired,
      fill_rate_on_signals: fillRateOnSignals,
      fill_rate_on_touched: fillRateOnTouched,
      trades_closed: tradesClosed,
      net_pnl: netPnl,
      gross_pnl: grossPnl,
      fees,
      win_rate_pct: winRatePct,
      profit_factor: profitFactor,
      avg_trade_pct: avgTradePct,
      tp_exits: tpExits,
      sl_exits: slExits,
      max_hold_exits: maxHoldExits,
      no_follow_through_exits: noFtExits,
      fill_models_json: JSON.stringify(fillModelsJson),
      is_valid_for_stats: gapsUnrecoverable > 0 ? 0 : 1,
      ...(gapsUnrecoverable > 0 ? { invalid_reason: `${gapsUnrecoverable} unrecoverable gap(s)` } : {}),
    };
  }

  // ---------------------------------------------------------------------------
  // Telegram summary
  // ---------------------------------------------------------------------------

  private async sendTelegram(reportDate: string, f: Record<string, unknown>): Promise<void> {
    const num = (v: unknown, digits = 2) =>
      typeof v === "number" ? v.toFixed(digits) : "—";
    const pct = (v: unknown) => typeof v === "number" ? `${v.toFixed(1)}%` : "—";
    const int = (v: unknown) => typeof v === "number" ? String(Math.round(v)) : "—";

    const body = [
      `*Trades:* ${int(f.trades_closed)}  |  *Net PnL:* ${num(f.net_pnl, 4)} USDT`,
      `*Win rate:* ${pct(f.win_rate_pct)}  |  *PF:* ${num(f.profit_factor)}`,
      `*Signals:* ${int(f.signals_generated)}  |  *Filled:* ${int(f.orders_filled)}  |  *Fill%:* ${pct(f.fill_rate_on_signals)}`,
      `*Exits →* TP:${int(f.tp_exits)} SL:${int(f.sl_exits)} MaxH:${int(f.max_hold_exits)} NoFT:${int(f.no_follow_through_exits)}`,
      `*Gaps:* ${int(f.gaps_detected)} detected, ${int(f.gaps_recovered)} recovered`,
      ...(f.is_valid_for_stats === 0 ? [`⚠️ _Día marcado inválido: ${f.invalid_reason}_`] : []),
    ].join("\n");

    await this.telegram.send({
      severity: "info",
      subject: `📊 Reporte diario ${reportDate}`,
      body,
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toUtcDateString(d: Date): string {
  return d.toISOString().slice(0, 10); // 'YYYY-MM-DD'
}
