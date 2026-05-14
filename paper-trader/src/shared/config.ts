import { z } from "zod";
import "dotenv/config";

const EnvSchema = z.object({
  BOT_SYMBOL: z.string().default("PEPEUSDT"),
  BOT_INTERVAL: z.string().default("1m"),
  BOT_STRATEGY: z.string().default("mtf-maker-pullback-scalper"),
  BOT_STRATEGY_PARAMS_JSON: z.string().default("{}"),
  BOT_INITIAL_CAPITAL: z.coerce.number().positive().default(10000),
  BOT_POSITION_SIZE_USDT: z.coerce.number().positive().default(100),
  WARMUP_CANDLES: z.coerce.number().int().min(200).default(800),
  FILL_MODEL_BUFFERS: z.string().default("0,0.005,0.01,0.015,0.02"),
  BINANCE_API_BASE_URL: z.string().default("https://api.binance.com"),
  BINANCE_WS_URL: z.string().default("wss://stream.binance.com:9443"),
  BINANCE_API_KEY: z.string().optional(),
  DB_PATH: z.string().default("/data/paper-trading.db"),
  LOG_DIR: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  CANDLE_STALE_THRESHOLD_MS: z.coerce.number().int().positive().default(300_000),
  DAILY_REPORT_UTC_HOUR: z.coerce.number().int().min(0).max(23).default(0),
  BACKUP_UTC_HOUR: z.coerce.number().int().min(0).max(23).default(3),
  BACKUP_DIR: z.string().default("/backups"),
  BACKUP_RETAIN_DAYS: z.coerce.number().int().positive().default(30),
  KILL_DRAWDOWN_PCT: z.coerce.number().positive().default(20),
  KILL_MIN_FILL_RATE: z.coerce.number().min(0).max(1).default(0.05),
  KILL_FILL_RATE_WINDOW: z.coerce.number().int().positive().default(100),
  KILL_MAX_FEES_GROSS_RATIO: z.coerce.number().positive().default(2.0),
  KILL_MAX_HOLD_RATIO: z.coerce.number().min(0).max(1).default(0.8),
  PORT: z.coerce.number().int().positive().default(3001),
  DRY_RUN: z.coerce.boolean().default(false),
  TZ: z.string().default("UTC"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof EnvSchema>;

export interface BotConfig {
  symbol: string;
  interval: string;
  strategy: string;
  strategyParams: Record<string, unknown>;
  initialCapital: number;
  positionSizeUsdt: number;
  warmupCandles: number;
  fillModelBuffers: number[];
  binanceApiBaseUrl: string;
  binanceWsUrl: string;
  binanceApiKey: string | undefined;
  dbPath: string;
  logDir: string | undefined;
  logLevel: "debug" | "info" | "warn" | "error";
  telegramBotToken: string | undefined;
  telegramChatId: string | undefined;
  heartbeatIntervalMs: number;
  candleStaleThresholdMs: number;
  dailyReportUtcHour: number;
  backupUtcHour: number;
  backupDir: string;
  backupRetainDays: number;
  killDrawdownPct: number;
  killMinFillRate: number;
  killFillRateWindow: number;
  killMaxFeesGrossRatio: number;
  killMaxHoldRatio: number;
  port: number;
  dryRun: boolean;
}

export function loadConfig(): BotConfig {
  const env = EnvSchema.parse(process.env);

  let strategyParams: Record<string, unknown>;
  try {
    strategyParams = JSON.parse(env.BOT_STRATEGY_PARAMS_JSON) as Record<string, unknown>;
  } catch {
    throw new Error(`BOT_STRATEGY_PARAMS_JSON is not valid JSON: ${env.BOT_STRATEGY_PARAMS_JSON}`);
  }

  const fillModelBuffers = env.FILL_MODEL_BUFFERS.split(",")
    .map((s) => parseFloat(s.trim()))
    .filter((n) => !isNaN(n));

  if (fillModelBuffers.length === 0) {
    throw new Error("FILL_MODEL_BUFFERS must contain at least one numeric value");
  }

  return {
    symbol: env.BOT_SYMBOL,
    interval: env.BOT_INTERVAL,
    strategy: env.BOT_STRATEGY,
    strategyParams,
    initialCapital: env.BOT_INITIAL_CAPITAL,
    positionSizeUsdt: env.BOT_POSITION_SIZE_USDT,
    warmupCandles: env.WARMUP_CANDLES,
    fillModelBuffers,
    binanceApiBaseUrl: env.BINANCE_API_BASE_URL,
    binanceWsUrl: env.BINANCE_WS_URL,
    binanceApiKey: env.BINANCE_API_KEY,
    dbPath: env.DB_PATH,
    logDir: env.LOG_DIR,
    logLevel: env.LOG_LEVEL,
    telegramBotToken: env.TELEGRAM_BOT_TOKEN,
    telegramChatId: env.TELEGRAM_CHAT_ID,
    heartbeatIntervalMs: env.HEARTBEAT_INTERVAL_MS,
    candleStaleThresholdMs: env.CANDLE_STALE_THRESHOLD_MS,
    dailyReportUtcHour: env.DAILY_REPORT_UTC_HOUR,
    backupUtcHour: env.BACKUP_UTC_HOUR,
    backupDir: env.BACKUP_DIR,
    backupRetainDays: env.BACKUP_RETAIN_DAYS,
    killDrawdownPct: env.KILL_DRAWDOWN_PCT,
    killMinFillRate: env.KILL_MIN_FILL_RATE,
    killFillRateWindow: env.KILL_FILL_RATE_WINDOW,
    killMaxFeesGrossRatio: env.KILL_MAX_FEES_GROSS_RATIO,
    killMaxHoldRatio: env.KILL_MAX_HOLD_RATIO,
    port: env.PORT,
    dryRun: env.DRY_RUN,
  };
}

/** Convert a fill model buffer pct to a stable DB key, e.g. 0.01 → "buffer_010" */
export function bufferPctToKey(bufferPct: number): string {
  // Use 3 decimal digits: 0 → "buffer_000", 0.005 → "buffer_0005", 0.01 → "buffer_010"
  const digits = Math.round(bufferPct * 1000)
    .toString()
    .padStart(3, "0");
  return `buffer_${digits}`;
}
