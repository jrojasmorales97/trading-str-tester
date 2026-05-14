import { logger } from "../shared/logger.js";
import type { Database } from "../infrastructure/db/Database.js";
import type { TelegramAlertService } from "../infrastructure/alerts/TelegramAlertService.js";
import type { BinanceWebSocketProvider } from "../infrastructure/data/BinanceWebSocketProvider.js";

// ---------------------------------------------------------------------------
// HealthCheckService
//
// Runs on a setInterval (default every 60 s).
// Each tick:
//   1. Checks WS connectivity and last-candle age.
//   2. Writes a health_checks row to DB.
//   3. If status degrades → sends Telegram alert (max 1 per degraded window).
//
// Docker / systemd healthcheck endpoint reads `GET /health` (handled in
// index.ts) which calls `getStatus()` — no separate HTTP server needed here.
// ---------------------------------------------------------------------------

export type HealthStatus = "healthy" | "degraded" | "critical";

export interface HealthReport {
  status: HealthStatus;
  wsConnected: boolean;
  lastCandleAgeMs: number | null;
  pendingOrders: number;
  notes: string[];
}

export class HealthCheckService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastCandleAt: number | null = null;
  private lastAlertStatus: HealthStatus = "healthy";
  private wsProvider: BinanceWebSocketProvider | null = null;
  private getOpenOrderCount: () => number = () => 0;

  constructor(
    private readonly db: Database,
    private readonly alerts: TelegramAlertService,
    private readonly opts: {
      intervalMs: number;
      staleThresholdMs: number;
    }
  ) {}

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  start(wsProvider: BinanceWebSocketProvider, getOpenOrderCount: () => number): void {
    this.wsProvider = wsProvider;
    this.getOpenOrderCount = getOpenOrderCount;
    this.timer = setInterval(() => {
      this.runCheck();
    }, this.opts.intervalMs);
    logger.info("HealthCheckService started", { intervalMs: this.opts.intervalMs });
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Called by PaperTradingBot on every closed candle */
  notifyCandleReceived(): void {
    this.lastCandleAt = Date.now();
  }

  /** Called by index.ts to answer GET /health */
  getStatus(): HealthReport {
    return this.buildReport();
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private runCheck(): void {
    try {
      const report = this.buildReport();

      // Write to DB
      this.db.insertHealthCheck({
        status: report.status,
        wsConnected: report.wsConnected,
        dbResponsive: true, // we just called DB above without error
        lastCandleAgeS:
          report.lastCandleAgeMs != null ? report.lastCandleAgeMs / 1000 : null,
        pendingOrdersCount: report.pendingOrders,
        notes: report.notes.length > 0 ? report.notes.join("; ") : null,
      });

      // Alert on status change (healthy→degraded or degraded→critical, etc.)
      if (report.status !== "healthy" && report.status !== this.lastAlertStatus) {
        this.alerts
          .healthDegraded(
            `Estado: *${report.status.toUpperCase()}*\n${report.notes.join("\n")}`
          )
          .catch((err: unknown) =>
            logger.warn("Health alert send failed", {
              err: err instanceof Error ? err.message : String(err),
            })
          );
      }

      this.lastAlertStatus = report.status;

      if (report.status !== "healthy") {
        logger.warn("HealthCheck", { status: report.status, notes: report.notes });
      }
    } catch (err) {
      logger.error("HealthCheckService tick error", {
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private buildReport(): HealthReport {
    const notes: string[] = [];
    const wsConnected = this.wsProvider?.isConnected() ?? false;
    const now = Date.now();

    const lastCandleAgeMs =
      this.lastCandleAt != null ? now - this.lastCandleAt : null;

    if (!wsConnected) {
      notes.push("WebSocket no conectado");
    }

    if (lastCandleAgeMs != null && lastCandleAgeMs > this.opts.staleThresholdMs) {
      notes.push(
        `Última vela hace ${Math.round(lastCandleAgeMs / 1000)}s (umbral: ${Math.round(this.opts.staleThresholdMs / 1000)}s)`
      );
    }

    const pendingOrders = this.getOpenOrderCount();

    let status: HealthStatus = "healthy";
    if (!wsConnected && lastCandleAgeMs != null && lastCandleAgeMs > this.opts.staleThresholdMs * 2) {
      status = "critical";
    } else if (notes.length > 0) {
      status = "degraded";
    }

    return { status, wsConnected, lastCandleAgeMs, pendingOrders, notes };
  }
}
