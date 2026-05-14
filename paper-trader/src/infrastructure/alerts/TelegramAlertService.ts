import { logger } from "../../shared/logger.js";
import type { Database } from "../db/Database.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AlertSeverity = "info" | "warn" | "error" | "critical";

export interface AlertPayload {
  severity: AlertSeverity;
  subject: string;
  body: string;
  /** Raw data to attach as JSON in the DB event (not sent to Telegram) */
  meta?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// TelegramAlertService
//
// Sends fire-and-forget Telegram messages via Bot API.
// - Uses exponential back-off for transient HTTP errors (max 3 retries).
// - Failures are logged and written to DB but NEVER throw — the bot must
//   continue even if Telegram is unreachable.
// - Disabled silently when BOT_TOKEN / CHAT_ID are not set.
// ---------------------------------------------------------------------------

export class TelegramAlertService {
  private readonly token: string | undefined;
  private readonly chatId: string | undefined;
  private readonly apiBase: string;
  /** Minimum ms between messages to the same chatId (rate-limit guard) */
  private readonly minIntervalMs: number;
  private lastSentAt = 0;

  constructor(
    private readonly db: Database,
    opts: {
      botToken?: string;
      chatId?: string;
      apiBase?: string;
      minIntervalMs?: number;
    } = {}
  ) {
    this.token = opts.botToken;
    this.chatId = opts.chatId;
    this.apiBase = opts.apiBase ?? "https://api.telegram.org";
    this.minIntervalMs = opts.minIntervalMs ?? 2_000;
  }

  get isConfigured(): boolean {
    return Boolean(this.token && this.chatId);
  }

  // ---------------------------------------------------------------------------
  // Convenience helpers
  // ---------------------------------------------------------------------------

  async botStarted(opts: {
    symbol: string;
    interval: string;
    strategy: string;
    initialCapital: number;
  }): Promise<void> {
    await this.send({
      severity: "info",
      subject: "🟢 Bot iniciado",
      body:
        `*Símbolo:* ${opts.symbol}  |  *Intervalo:* ${opts.interval}\n` +
        `*Estrategia:* ${opts.strategy}\n` +
        `*Capital inicial:* $${opts.initialCapital.toFixed(2)}`,
    });
  }

  async botStopped(reason: string): Promise<void> {
    await this.send({
      severity: "warn",
      subject: "🔴 Bot detenido",
      body: `*Motivo:* ${reason}`,
    });
  }

  async tradeOpened(opts: {
    tradeId: string;
    symbol: string;
    side: string;
    entryPrice: number;
    tpPrice: number | null;
    slPrice: number | null;
  }): Promise<void> {
    const tp = opts.tpPrice != null ? `$${opts.tpPrice.toFixed(8)}` : "—";
    const sl = opts.slPrice != null ? `$${opts.slPrice.toFixed(8)}` : "—";
    await this.send({
      severity: "info",
      subject: "📈 Trade abierto",
      body:
        `*Par:* ${opts.symbol}  |  *Lado:* ${opts.side}\n` +
        `*Entrada:* $${opts.entryPrice.toFixed(8)}\n` +
        `*TP:* ${tp}  |  *SL:* ${sl}`,
      meta: { tradeId: opts.tradeId },
    });
  }

  async tradeClosed(opts: {
    tradeId: string;
    symbol: string;
    side: string;
    exitReason: string;
    netPnl: number;
    returnPct: number;
    barsHeld: number;
  }): Promise<void> {
    const emoji = opts.netPnl >= 0 ? "✅" : "❌";
    const sign = opts.netPnl >= 0 ? "+" : "";
    await this.send({
      severity: "info",
      subject: `${emoji} Trade cerrado (${opts.exitReason})`,
      body:
        `*Par:* ${opts.symbol}  |  *Lado:* ${opts.side}\n` +
        `*P&L neto:* ${sign}$${opts.netPnl.toFixed(4)}\n` +
        `*Retorno:* ${sign}${opts.returnPct.toFixed(3)}%  |  *Barras:* ${opts.barsHeld}`,
      meta: { tradeId: opts.tradeId },
    });
  }

  async killSwitchTriggered(reason: string, details: Record<string, unknown>): Promise<void> {
    await this.send({
      severity: "critical",
      subject: "🚨 Kill switch activado",
      body: `*Motivo:* ${reason}\n${this.formatMeta(details)}`,
      meta: details,
    });
  }

  async dataGapDetected(opts: {
    symbol: string;
    gapStart: string;
    gapEnd: string;
    missingBars: number;
    gapType: string;
  }): Promise<void> {
    await this.send({
      severity: "warn",
      subject: "⚠️ Gap de datos detectado",
      body:
        `*Par:* ${opts.symbol}  |  *Tipo:* ${opts.gapType}\n` +
        `*Inicio:* ${opts.gapStart}\n` +
        `*Fin:* ${opts.gapEnd}\n` +
        `*Barras faltantes:* ${opts.missingBars}`,
    });
  }

  async dataGapRecovered(opts: {
    symbol: string;
    recoveredBars: number;
    gapType: string;
  }): Promise<void> {
    await this.send({
      severity: "info",
      subject: "✅ Gap recuperado via REST",
      body:
        `*Par:* ${opts.symbol}  |  *Tipo:* ${opts.gapType}\n` +
        `*Barras recuperadas:* ${opts.recoveredBars}`,
    });
  }

  async wsError(message: string): Promise<void> {
    await this.send({
      severity: "error",
      subject: "📡 Error WebSocket",
      body: `\`${message.slice(0, 300)}\``,
    });
  }

  async healthDegraded(notes: string): Promise<void> {
    await this.send({
      severity: "warn",
      subject: "⚠️ Salud degradada",
      body: notes.slice(0, 500),
    });
  }

  // ---------------------------------------------------------------------------
  // Core send
  // ---------------------------------------------------------------------------

  async send(alert: AlertPayload): Promise<void> {
    // Write to DB always (regardless of Telegram config)
    this.db.logEvent({
      eventType: "alert_sent",
      severity: alert.severity === "critical" ? "critical" : alert.severity,
      message: `[${alert.severity.toUpperCase()}] ${alert.subject}: ${alert.body.replace(/\*/g, "")}`,
      metaJson: alert.meta ? JSON.stringify(alert.meta) : null,
    });

    if (!this.isConfigured) return;

    // Basic rate-limit: honour minIntervalMs between messages
    const now = Date.now();
    const wait = this.minIntervalMs - (now - this.lastSentAt);
    if (wait > 0) {
      await new Promise<void>((r) => setTimeout(r, wait));
    }
    this.lastSentAt = Date.now();

    const text = `*${this.escapeMarkdown(alert.subject)}*\n${alert.body}`;

    await this.sendWithRetry(text);
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private async sendWithRetry(text: string, attempt = 0): Promise<void> {
    const maxAttempts = 3;
    try {
      const url = `${this.apiBase}/bot${this.token!}/sendMessage`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: this.chatId,
          text,
          parse_mode: "Markdown",
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        // 429 = rate limited; 400 = bad request (permanent)
        if (res.status === 429 && attempt < maxAttempts) {
          const retryAfter = parseInt(res.headers.get("Retry-After") ?? "5", 10) * 1000;
          logger.warn("Telegram rate limited, retrying", { retryAfter, attempt });
          await new Promise<void>((r) => setTimeout(r, retryAfter));
          return this.sendWithRetry(text, attempt + 1);
        }
        logger.error("Telegram send failed", { status: res.status, body: body.slice(0, 200) });
        this.db.logEvent({
          eventType: "alert_failed",
          severity: "error",
          message: `Telegram HTTP ${res.status}: ${body.slice(0, 200)}`,
        });
        return;
      }

      logger.debug("Telegram message sent");
    } catch (err) {
      if (attempt < maxAttempts) {
        const delay = Math.min(1_000 * 2 ** attempt, 16_000);
        logger.warn("Telegram send error, retrying", { attempt, delay });
        await new Promise<void>((r) => setTimeout(r, delay));
        return this.sendWithRetry(text, attempt + 1);
      }
      logger.error("Telegram send permanently failed", {
        err: err instanceof Error ? err.message : String(err),
      });
      this.db.logEvent({
        eventType: "alert_failed",
        severity: "error",
        message: `Telegram send failed after ${maxAttempts} attempts: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  private escapeMarkdown(text: string): string {
    // Escape characters that have special meaning in Telegram Markdown v1
    return text.replace(/[_[\]()~`>#+\-=|{}.!]/g, "\\$&");
  }

  private formatMeta(meta: Record<string, unknown>): string {
    return Object.entries(meta)
      .slice(0, 6)
      .map(([k, v]) => `*${k}:* ${String(v).slice(0, 80)}`)
      .join("\n");
  }
}
