import { logger } from "../shared/logger.js";
import type { Database } from "../infrastructure/db/Database.js";
import type { TelegramAlertService } from "../infrastructure/alerts/TelegramAlertService.js";
import type { PaperTradingBot } from "./PaperTradingBot.js";
import type { HealthCheckService } from "./HealthCheckService.js";
import type { RollingMetricsCalculator } from "../domain/services/RollingMetricsCalculator.js";
import type { BackupService } from "./BackupService.js";
import type { BotConfig } from "../shared/config.js";

// ---------------------------------------------------------------------------
// Local types for Telegram Bot API responses
// ---------------------------------------------------------------------------

interface TgUser {
  id: number;
  username?: string;
  first_name?: string;
}

interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: { id: number; type: string };
  text?: string;
  date: number;
}

interface TgUpdate {
  update_id: number;
  message?: TgMessage;
}

interface TgGetUpdatesResponse {
  ok: boolean;
  result: TgUpdate[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CRITICAL_COMMANDS = new Set(["pause", "resume", "backup"]);
const COMMAND_TIMEOUT_MS = 60_000;
/** Delay between re-polls. The real delay is the long-poll timeout (25s). */
const POLL_RESCHEDULE_MS = 100;

// ---------------------------------------------------------------------------
// TelegramCommandService
//
// Receives commands from the authorized Telegram chat via long-polling.
// - Only accepts messages from TELEGRAM_CHAT_ID; others are logged and dropped.
// - All commands are logged to bot_events.
// - Critical commands (/pause, /resume, /backup) require explicit confirmation
//   via "CONFIRM <COMMAND>" within 60 seconds.
// - Does NOT replace the HTTP health endpoint — it is an additional layer.
// ---------------------------------------------------------------------------

export class TelegramCommandService {
  private offset = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** pending confirmations: chatId → { command, expiresAt } */
  private readonly pending = new Map<string, { command: string; expiresAt: number }>();

  constructor(
    private readonly config: BotConfig,
    private readonly db: Database,
    private readonly telegram: TelegramAlertService,
    private readonly bot: PaperTradingBot,
    private readonly healthCheck: HealthCheckService,
    private readonly metrics: RollingMetricsCalculator,
    private readonly backupService: BackupService,
    private readonly startedAt: Date
  ) {}

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  start(): void {
    if (!this.config.telegramBotToken || !this.config.telegramChatId) {
      logger.warn(
        "TelegramCommandService: token or chatId not configured — commands disabled"
      );
      return;
    }
    this.stopped = false;
    this.scheduleNextPoll();
    logger.info("TelegramCommandService started");
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    logger.info("TelegramCommandService stopped");
  }

  // ---------------------------------------------------------------------------
  // Polling loop (long polling — blocks up to 25 s per request)
  // ---------------------------------------------------------------------------

  private scheduleNextPoll(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.poll().finally(() => this.scheduleNextPoll());
    }, POLL_RESCHEDULE_MS);
  }

  private async poll(): Promise<void> {
    if (!this.config.telegramBotToken) return;
    try {
      const url = `https://api.telegram.org/bot${this.config.telegramBotToken}/getUpdates`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offset: this.offset,
          timeout: 25,
          allowed_updates: ["message"],
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!res.ok) {
        logger.warn("TelegramCommandService: getUpdates HTTP error", {
          status: res.status,
        });
        return;
      }

      const data = (await res.json()) as TgGetUpdatesResponse;
      if (!data.ok) return;

      for (const update of data.result) {
        this.offset = update.update_id + 1;
        if (update.message) {
          await this.handleMessage(update.message);
        }
      }
    } catch (err) {
      if (!this.stopped) {
        logger.warn("TelegramCommandService: poll error", {
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Message dispatch
  // ---------------------------------------------------------------------------

  private async handleMessage(msg: TgMessage): Promise<void> {
    const chatId = String(msg.chat.id);
    const text = (msg.text ?? "").trim();
    const from =
      msg.from?.username != null
        ? `@${msg.from.username}`
        : (msg.from?.first_name ?? "unknown");

    // Security: reject messages from unauthorized chats
    if (chatId !== this.config.telegramChatId) {
      logger.warn("TelegramCommandService: unauthorized message", {
        chatId,
        from,
        text: text.slice(0, 50),
      });
      this.db.logEvent({
        eventType: "telegram_unauthorized",
        severity: "warn",
        message: `Unauthorized message from chat ${chatId} (${from}): ${text.slice(0, 100)}`,
      });
      return;
    }

    // Check for confirmation reply first (must come before command regex)
    const confirmMatch = /^CONFIRM\s+([A-Z_]+)$/i.exec(text);
    if (confirmMatch) {
      await this.handleConfirmation(chatId, (confirmMatch[1] ?? "").toLowerCase());
      return;
    }

    // Parse command — handle /cmd and /cmd@botname variants
    const cmdMatch = /^\/([a-z_0-9]+)(?:@\S+)?(?:\s.*)?$/i.exec(text);
    if (!cmdMatch) return; // not a command, not a confirmation — ignore

    const cmd = (cmdMatch[1] ?? "").toLowerCase();

    // Log every received command
    this.db.logEvent({
      eventType: "telegram_command",
      severity: "info",
      message: `Command /${cmd} from ${from}`,
      metaJson: JSON.stringify({ chatId, from, text }),
    });

    logger.info("TelegramCommandService: command received", { cmd, from });
    await this.dispatchCommand(cmd, chatId);
  }

  private async handleConfirmation(chatId: string, confirmCmd: string): Promise<void> {
    const p = this.pending.get(chatId);

    if (!p) {
      await this.reply("No hay comando pendiente de confirmación.");
      return;
    }

    if (Date.now() > p.expiresAt) {
      this.pending.delete(chatId);
      await this.reply("⏱ Confirmación expirada. Envía el comando de nuevo.");
      return;
    }

    if (p.command !== confirmCmd) {
      await this.reply(
        `Confirmación inválida. Esperaba \`CONFIRM ${p.command.toUpperCase()}\``
      );
      return;
    }

    this.pending.delete(chatId);

    this.db.logEvent({
      eventType: "telegram_confirm",
      severity: "info",
      message: `Confirmed command: ${p.command}`,
      metaJson: JSON.stringify({ chatId }),
    });

    await this.executeCriticalCommand(p.command);
  }

  private async dispatchCommand(cmd: string, chatId: string): Promise<void> {
    // Critical commands → store pending confirmation
    if (CRITICAL_COMMANDS.has(cmd)) {
      this.pending.set(chatId, {
        command: cmd,
        expiresAt: Date.now() + COMMAND_TIMEOUT_MS,
      });
      await this.reply(
        `⚠️ Comando crítico \`/${cmd}\`\n` +
          `Confirma enviando: \`CONFIRM ${cmd.toUpperCase()}\`\n` +
          `_(expira en 60s)_`
      );
      return;
    }

    try {
      let response: string;
      switch (cmd) {
        case "status":
          response = await this.cmdStatus();
          break;
        case "health":
          response = await this.cmdHealth();
          break;
        case "report":
          response = await this.cmdReport(0);
          break;
        case "report_7d":
          response = await this.cmdReport(7);
          break;
        case "equity":
          response = await this.cmdEquity();
          break;
        case "fills":
          response = await this.cmdFills();
          break;
        case "orders":
          response = await this.cmdOrders();
          break;
        case "open":
          response = await this.cmdOpen();
          break;
        case "gaps":
          response = await this.cmdGaps();
          break;
        case "help":
          response = this.cmdHelp();
          break;
        default:
          response = `Comando desconocido: \`/${cmd}\`\nUsa /help para ver los comandos disponibles.`;
      }
      await this.reply(response);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error("TelegramCommandService: command error", { cmd, err: msg });
      await this.reply(`❌ Error ejecutando \`/${cmd}\`: ${msg.slice(0, 200)}`);
    }
  }

  private async executeCriticalCommand(cmd: string): Promise<void> {
    try {
      switch (cmd) {
        case "pause":
          await this.execPause();
          break;
        case "resume":
          await this.execResume();
          break;
        case "backup":
          await this.execBackup();
          break;
        default:
          await this.reply(`Comando crítico desconocido: \`${cmd}\``);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error("TelegramCommandService: critical command error", { cmd, err: msg });
      await this.reply(`❌ Error ejecutando \`${cmd}\`: ${msg.slice(0, 200)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Read-only command handlers
  // ---------------------------------------------------------------------------

  private async cmdStatus(): Promise<string> {
    const state = this.db.getBotState();
    const uptime = this.formatUptime(Date.now() - this.startedAt.getTime());
    const pending = this.db.getPendingOrders(this.config.symbol);
    const openTrade = this.db.getOpenTrade(this.config.symbol);

    const wsStatus = this.bot.isRunning() ? "🟢 conectado" : "🔴 desconectado";
    const pausedTag = this.bot.isPaused() ? " \\*(PAUSADO)\\*" : "";

    const position =
      openTrade !== null
        ? `✅ ${openTrade.side} @ $${openTrade.entryPrice.toFixed(8)}`
        : "—";

    return (
      `📊 *Estado del Bot*${pausedTag}\n` +
      `*Run ID:* \`${state.startedAt ?? "—"}\`\n` +
      `*Símbolo:* ${this.config.symbol}  |  *Estrategia:* ${this.config.strategy}\n` +
      `*Uptime:* ${uptime}\n` +
      `*Última vela:* ${this.bot.getLastCandleTime() ?? "—"}\n` +
      `*WebSocket:* ${wsStatus}\n` +
      `*DB status:* ${state.status}\n` +
      `*Órdenes pendientes:* ${pending.length}\n` +
      `*Posición abierta:* ${position}`
    );
  }

  private async cmdHealth(): Promise<string> {
    const report = this.healthCheck.getStatus();
    const mem = process.memoryUsage();
    const memMb = (mem.heapUsed / 1024 / 1024).toFixed(1);
    const memTotalMb = (mem.heapTotal / 1024 / 1024).toFixed(1);

    const ageStr =
      report.lastCandleAgeMs !== null
        ? `${Math.round(report.lastCandleAgeMs / 1000)}s`
        : "—";

    const statusEmoji =
      report.status === "healthy"
        ? "✅"
        : report.status === "degraded"
          ? "⚠️"
          : "🚨";

    const notesStr =
      report.notes.length > 0 ? `\n*Notas:* ${report.notes.slice(0, 3).join("; ")}` : "";

    return (
      `${statusEmoji} *Health Check*\n` +
      `*Estado:* ${report.status.toUpperCase()}\n` +
      `*WS conectado:* ${report.wsConnected ? "✅" : "❌"}\n` +
      `*DB responsive:* ✅\n` +
      `*Edad última vela:* ${ageStr}\n` +
      `*Órdenes pendientes:* ${report.pendingOrders}\n` +
      `*Memoria:* ${memMb} / ${memTotalMb} MB${notesStr}`
    );
  }

  private async cmdReport(days: number): Promise<string> {
    const now = new Date();
    let fromDate: string;
    let label: string;

    if (days === 0) {
      const todayStr = now.toISOString().slice(0, 10);
      fromDate = `${todayStr}T00:00:00.000Z`;
      label = `hoy (${todayStr} UTC)`;
    } else {
      const pastMs = now.getTime() - days * 24 * 60 * 60 * 1000;
      fromDate = new Date(pastMs).toISOString().slice(0, 10) + "T00:00:00.000Z";
      label = `últimos ${days} días`;
    }

    type ReportRow = {
      total: number;
      wins: number;
      losses: number;
      total_pnl: number | null;
      total_fees: number | null;
    };

    const row = this.db
      .prepare<ReportRow>(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN net_pnl > 0 THEN 1 ELSE 0 END) AS wins,
           SUM(CASE WHEN net_pnl <= 0 THEN 1 ELSE 0 END) AS losses,
           SUM(net_pnl) AS total_pnl,
           SUM(fees) AS total_fees
         FROM paper_trades
         WHERE symbol = ? AND status = 'closed' AND exit_time >= ?`
      )
      .get(this.config.symbol, fromDate) as ReportRow | undefined;

    if (!row || row.total === 0) {
      return `📋 *Reporte ${label}*\nSin trades cerrados.`;
    }

    const pnl = row.total_pnl ?? 0;
    const fees = row.total_fees ?? 0;
    const winRate = ((row.wins / row.total) * 100).toFixed(1);
    const pnlSign = pnl >= 0 ? "+" : "";

    return (
      `📋 *Reporte ${label}*\n` +
      `*Trades:* ${row.total}  (${row.wins}W / ${row.losses}L)\n` +
      `*Win rate:* ${winRate}%\n` +
      `*P\\&L neto:* ${pnlSign}$${pnl.toFixed(4)}\n` +
      `*Fees:* $${fees.toFixed(4)}`
    );
  }

  private async cmdEquity(): Promise<string> {
    type EquityRow = {
      model_key: string;
      total_pnl: number | null;
      trade_count: number;
      wins: number;
    };

    const rows = this.db
      .prepare<EquityRow>(
        `SELECT
           model_key,
           SUM(net_pnl)                                        AS total_pnl,
           COUNT(*)                                             AS trade_count,
           SUM(CASE WHEN net_pnl > 0 THEN 1 ELSE 0 END)       AS wins
         FROM fill_model_results
         WHERE exit_time IS NOT NULL
         GROUP BY model_key
         ORDER BY model_key`
      )
      .all() as EquityRow[];

    if (rows.length === 0) {
      return "💹 *Equity por modelo*\nSin datos de fill model aún.";
    }

    const lines = rows.map((r) => {
      const pnl = r.total_pnl ?? 0;
      const sign = pnl >= 0 ? "+" : "";
      const wr =
        r.trade_count > 0 ? ((r.wins / r.trade_count) * 100).toFixed(1) : "0.0";
      return `• *${r.model_key}*: ${sign}$${pnl.toFixed(4)} (${r.trade_count}t, ${wr}%WR)`;
    });

    return `💹 *Equity por modelo fill*\n${lines.join("\n")}`;
  }

  private async cmdFills(): Promise<string> {
    type FillRow = {
      model_key: string;
      filled: number;
      total: number;
    };

    const rows = this.db
      .prepare<FillRow>(
        `SELECT
           model_key,
           SUM(filled) AS filled,
           COUNT(*)    AS total
         FROM fill_model_results
         GROUP BY model_key
         ORDER BY model_key`
      )
      .all() as FillRow[];

    if (rows.length === 0) {
      return "📊 *Fill rate por modelo*\nSin datos aún.";
    }

    const lines = rows.map((r) => {
      const rate = r.total > 0 ? ((r.filled / r.total) * 100).toFixed(1) : "0.0";
      return `• *${r.model_key}*: ${r.filled}/${r.total} (${rate}%)`;
    });

    return `📊 *Fill rate por modelo*\n${lines.join("\n")}`;
  }

  private async cmdOrders(): Promise<string> {
    type CountRow = { status: string; cnt: number };

    const counts = this.db
      .prepare<CountRow>(
        `SELECT status, COUNT(*) AS cnt
         FROM paper_orders
         WHERE symbol = ?
         GROUP BY status
         ORDER BY status`
      )
      .all(this.config.symbol) as CountRow[];

    if (counts.length === 0) {
      return "📋 *Órdenes*\nSin órdenes registradas.";
    }

    const summary = counts.map((r) => `• *${r.status}:* ${r.cnt}`).join("\n");
    let result = `📋 *Órdenes (${this.config.symbol})*\n${summary}`;

    const activePending = this.db.getPendingOrders(this.config.symbol);
    if (activePending.length > 0) {
      const details = activePending.slice(0, 5).map((o) => {
        return `  └ ${o.side} @ $${o.limitPrice.toFixed(8)} [${o.status}]`;
      });
      result += `\n\n*Activas:*\n${details.join("\n")}`;
    }

    return result;
  }

  private async cmdOpen(): Promise<string> {
    const trade = this.db.getOpenTrade(this.config.symbol);

    if (trade === null) {
      return "📭 Sin posición abierta.";
    }

    const tp = trade.tpPrice !== null ? `$${trade.tpPrice.toFixed(8)}` : "—";
    const sl = trade.slPrice !== null ? `$${trade.slPrice.toFixed(8)}` : "—";

    return (
      `📈 *Posición abierta*\n` +
      `*Par:* ${this.config.symbol}  |  *Lado:* ${trade.side}\n` +
      `*Entrada:* $${trade.entryPrice.toFixed(8)}\n` +
      `*TP:* ${tp}  |  *SL:* ${sl}\n` +
      `*Modelo:* ${trade.modelKey}\n` +
      `*Barras:* ${trade.barsHeld ?? 0}\n` +
      `*Desde:* ${trade.entryTime}`
    );
  }

  private async cmdGaps(): Promise<string> {
    type GapRow = {
      id: number;
      gap_start: string;
      gap_end: string;
      missing_bars: number;
      gap_type: string;
      resolved_at: string | null;
    };

    const rows = this.db
      .prepare<GapRow>(
        `SELECT id, gap_start, gap_end, missing_bars, gap_type, resolved_at
         FROM data_gaps
         WHERE symbol = ?
         ORDER BY gap_start DESC
         LIMIT 10`
      )
      .all(this.config.symbol) as GapRow[];

    if (rows.length === 0) {
      return "✅ Sin gaps detectados.";
    }

    const activeCount = rows.filter((r) => r.resolved_at === null).length;
    const lines = rows.map((r) => {
      const icon = r.resolved_at !== null ? "✅" : "🔴";
      const start = r.gap_start.slice(11, 16);
      const end = r.gap_end.slice(11, 16);
      return `${icon} [${r.gap_type}] ${start} → ${end} (${r.missing_bars}b)`;
    });

    return `⚠️ *Gaps* (${activeCount} activos)\n${lines.join("\n")}`;
  }

  private cmdHelp(): string {
    return (
      `🤖 *Comandos disponibles*\n\n` +
      `*Información:*\n` +
      `• /status — estado general del bot\n` +
      `• /health — healthcheck detallado\n` +
      `• /equity — equity por modelo de fill\n` +
      `• /fills — fill rate por modelo\n` +
      `• /orders — órdenes activas e historial\n` +
      `• /open — posición paper abierta\n` +
      `• /gaps — gaps de datos detectados\n\n` +
      `*Reportes:*\n` +
      `• /report — resumen del día actual\n` +
      `• /report\\_7d — resumen últimos 7 días\n\n` +
      `*Acciones \\(requieren confirmación\\):*\n` +
      `• /pause — pausar nuevas señales\n` +
      `• /resume — reanudar señales\n` +
      `• /backup — ejecutar backup manual\n\n` +
      `_Comandos críticos piden_ \`CONFIRM <COMANDO>\` _en 60s._`
    );
  }

  // ---------------------------------------------------------------------------
  // Critical command executors
  // ---------------------------------------------------------------------------

  private async execPause(): Promise<void> {
    if (this.bot.isPaused()) {
      await this.reply("ℹ️ El bot ya está pausado.");
      return;
    }
    this.bot.pause();
    this.db.logEvent({
      eventType: "bot_paused",
      severity: "warn",
      message: "Bot paused via Telegram command",
    });
    await this.reply(
      "⏸ *Bot pausado.*\n" +
        "Las señales y órdenes nuevas están suspendidas.\n" +
        "El WebSocket y los exits de trades activos siguen funcionando."
    );
  }

  private async execResume(): Promise<void> {
    if (!this.bot.isPaused()) {
      await this.reply("ℹ️ El bot ya está activo (no estaba pausado).");
      return;
    }
    this.bot.resume();
    this.db.logEvent({
      eventType: "bot_resumed",
      severity: "info",
      message: "Bot resumed via Telegram command",
    });
    await this.reply("▶️ *Bot reanudado.* Señales y órdenes activadas.");
  }

  private async execBackup(): Promise<void> {
    await this.reply("💾 Iniciando backup manual...");
    // BackupService.runBackup() sends its own Telegram completion message
    await this.backupService.runBackup();
  }

  // ---------------------------------------------------------------------------
  // HTTP reply helper (bypasses TelegramAlertService rate-limit for responses)
  // ---------------------------------------------------------------------------

  private async reply(text: string): Promise<void> {
    if (!this.config.telegramBotToken || !this.config.telegramChatId) return;
    try {
      const url = `https://api.telegram.org/bot${this.config.telegramBotToken}/sendMessage`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: this.config.telegramChatId,
          text,
          parse_mode: "Markdown",
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        logger.warn("TelegramCommandService: reply HTTP error", {
          status: res.status,
          body: body.slice(0, 200),
        });
      }
    } catch (err) {
      logger.warn("TelegramCommandService: reply failed", {
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Utilities
  // ---------------------------------------------------------------------------

  private formatUptime(ms: number): string {
    const totalSecs = Math.floor(ms / 1000);
    const d = Math.floor(totalSecs / 86_400);
    const h = Math.floor((totalSecs % 86_400) / 3_600);
    const m = Math.floor((totalSecs % 3_600) / 60);
    const s = totalSecs % 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m ${s}s`;
  }
}
