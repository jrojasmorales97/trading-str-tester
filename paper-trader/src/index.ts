/**
 * paper-trader/src/index.ts
 *
 * Entry point for the paper trading bot.
 *
 * Startup sequence:
 * 1. Load env vars (.env in CWD)
 * 2. Parse and validate config
 * 3. Initialize SQLite database
 * 4. Create strategy via StrategyFactory (force buffer_0 fill model)
 * 5. Create and initialize PaperTradingBot
 * 6. Start WebSocket pipeline
 * 7. Start HTTP health endpoint
 * 8. Register SIGINT/SIGTERM for graceful shutdown
 */
import "dotenv/config";
import { createServer } from "node:http";
import { loadConfig } from "./shared/config.js";
import { logger } from "./shared/logger.js";
import { Database } from "./infrastructure/db/Database.js";
import { PaperTradingBot } from "./application/PaperTradingBot.js";
// Phase 3 services
import { TelegramAlertService } from "./infrastructure/alerts/TelegramAlertService.js";
import { RollingMetricsCalculator } from "./domain/services/RollingMetricsCalculator.js";
import { KillSwitchService } from "./domain/services/KillSwitchService.js";
import { HealthCheckService } from "./application/HealthCheckService.js";
// Phase 4 services
import { DailyReportService } from "./application/DailyReportService.js";
import { BackupService } from "./application/BackupService.js";
// Phase 5: Telegram commands
import { TelegramCommandService } from "./application/TelegramCommandService.js";

// Import StrategyFactory from main workspace (cross-package import via relative path)
import { StrategyFactory } from "../../src/infrastructure/strategies/StrategyFactory.js";

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  logger.info("Starting paper trading bot...");

  // 1. Load config
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    logger.error("Config validation failed", { err: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  }

  logger.info("Config loaded", {
    symbol: config.symbol,
    interval: config.interval,
    strategy: config.strategy,
    fillModelBuffers: config.fillModelBuffers,
    dryRun: config.dryRun,
  });

  // 2. Initialize database
  let db: Database;
  try {
    db = new Database(config.dbPath);
    db.ping();
  } catch (err) {
    logger.error("Database initialization failed", { err: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  }

  // Initialize bot_state row (idempotent)
  try {
    db.prepare("INSERT OR IGNORE INTO bot_state (id) VALUES (1)").run();
  } catch {
    // Row already exists — fine
  }

  // 3. Create strategy (force buffer_0: conservativeLimitFill=false, limitFillBufferPct=0)
  const factory = new StrategyFactory();
  const strategyParams: Record<string, string | number | boolean> = {
    ...config.strategyParams as Record<string, string | number | boolean>,
    // Critical overrides for paper trading — always use buffer_0 for signal detection
    conservativeLimitFill: false,
    limitFillBufferPct: 0,
  };

  let strategy;
  try {
    strategy = factory.create(config.strategy, strategyParams);
  } catch (err) {
    logger.error("Strategy creation failed", {
      strategy: config.strategy,
      err: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  }

  logger.info("Strategy created", { name: config.strategy });

  // 4. Create Phase 3 services
  const telegram = new TelegramAlertService(db, {
    ...(config.telegramBotToken !== undefined ? { botToken: config.telegramBotToken } : {}),
    ...(config.telegramChatId !== undefined ? { chatId: config.telegramChatId } : {}),
  });

  const metrics = new RollingMetricsCalculator(db, config.initialCapital);

  const killSwitch = new KillSwitchService(db, telegram, metrics, {
    maxDrawdownPct: config.killDrawdownPct,
    minFillRate: config.killMinFillRate,
    fillRateWindow: config.killFillRateWindow,
    maxFeesGrossRatio: config.killMaxFeesGrossRatio,
    maxHoldRatio: config.killMaxHoldRatio,
    initialCapital: config.initialCapital,
  });

  const healthCheck = new HealthCheckService(db, telegram, {
    intervalMs: config.heartbeatIntervalMs,
    staleThresholdMs: config.candleStaleThresholdMs,
  });

  // 4b. Create Phase 4 services
  const dailyReport = new DailyReportService(db, telegram, {
    reportUtcHour: config.dailyReportUtcHour,
  });

  const backup = new BackupService(db, telegram, {
    backupUtcHour: config.backupUtcHour,
    backupDir: config.backupDir,
    retainDays: config.backupRetainDays,
    dbPath: config.dbPath,
  });

  // Record startup time before bot creation so commands can report accurate uptime
  const startedAt = new Date();

  // 5. Create and initialize bot
  const bot = new PaperTradingBot(db, strategy, config, {
    telegram,
    metrics,
    killSwitch,
    healthCheck,
  });

  try {
    await bot.initialize();
  } catch (err) {
    logger.error("Bot initialization failed", { err: err instanceof Error ? err.message : String(err) });
    db.close();
    process.exit(1);
  }

  // 6. Start HTTP health endpoint
  const httpServer = createServer((req, res) => {
    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      const healthReport = healthCheck.getStatus();
      const activeTrade = bot.getActiveTrade();
      const payload = JSON.stringify({
        status: bot.isRunning() ? "running" : "stopped",
        health: healthReport.status,
        wsConnected: healthReport.wsConnected,
        lastCandleTime: bot.getLastCandleTime(),
        candleCount: bot.getCandleCount(),
        activeTrade: activeTrade
          ? {
              tradeId: activeTrade.tradeId,
              entryPrice: activeTrade.entryPrice,
              entryTime: activeTrade.entryTime,
              barsHeld: activeTrade.barsHeld,
            }
          : null,
        ts: new Date().toISOString(),
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(payload);
    } else {
      res.writeHead(404);
      res.end("Not found");
    }
  });

  httpServer.listen(config.port, () => {
    logger.info(`Health endpoint listening on http://0.0.0.0:${config.port}/health`);
  });

  // 7. Start the bot (opens WebSocket, begins receiving candles)
  bot.start();

  // 8. Start Phase 4 scheduled services
  dailyReport.start();
  backup.start();

  // 9a. Start Telegram command receiver
  const commandService = new TelegramCommandService(
    config,
    db,
    telegram,
    bot,
    healthCheck,
    metrics,
    backup,
    startedAt
  );
  commandService.start();

  // 10. Graceful shutdown handlers
  let shuttingDown = false;

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info(`Received ${signal}, shutting down...`);

    bot.stop(signal);
    commandService.stop();
    dailyReport.stop();
    backup.stop();

    httpServer.close(() => {
      logger.info("HTTP server closed");
    });

    db.close();
    logger.info("Database closed. Exiting.");
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  // Prevent process from exiting while bot is running
  process.on("uncaughtException", (err) => {
    logger.error("Uncaught exception", { err: err.message, stack: err.stack });
    shutdown("uncaughtException");
  });

  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled rejection", { reason: String(reason) });
  });

  logger.info("Paper trading bot running. Press Ctrl+C to stop.");
}

main().catch((err) => {
  console.error("Fatal error in main():", err);
  process.exit(1);
});
