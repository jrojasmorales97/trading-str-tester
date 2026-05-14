import fs from "node:fs";
import path from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const LOG_LEVEL_ENV = (process.env["LOG_LEVEL"] ?? "info") as LogLevel;
const MIN_LEVEL = LEVELS[LOG_LEVEL_ENV] ?? LEVELS.info;
const LOG_DIR = process.env["LOG_DIR"];
const DRY_RUN = process.env["DRY_RUN"] === "true";

let fileStream: fs.WriteStream | null = null;

function getFileStream(): fs.WriteStream | null {
  if (!LOG_DIR) return null;
  if (fileStream) return fileStream;

  const date = new Date().toISOString().slice(0, 10);
  const filePath = path.join(LOG_DIR, `paper-trader-${date}.log`);

  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fileStream = fs.createWriteStream(filePath, { flags: "a" });
  } catch {
    // If we can't open the log file, fall back to stdout only
    fileStream = null;
  }

  return fileStream;
}

function formatEntry(level: LogLevel, msg: string, meta?: Record<string, unknown>): string {
  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg,
  };
  if (meta && Object.keys(meta).length > 0) {
    Object.assign(entry, meta);
  }
  return JSON.stringify(entry);
}

function write(level: LogLevel, msg: string, meta?: Record<string, unknown>): void {
  if (LEVELS[level] < MIN_LEVEL) return;

  const line = formatEntry(level, msg, meta);

  process.stdout.write(line + "\n");

  if (!DRY_RUN) {
    const stream = getFileStream();
    stream?.write(line + "\n");
  }
}

export const logger = {
  debug(msg: string, meta?: Record<string, unknown>): void {
    write("debug", msg, meta);
  },
  info(msg: string, meta?: Record<string, unknown>): void {
    write("info", msg, meta);
  },
  warn(msg: string, meta?: Record<string, unknown>): void {
    write("warn", msg, meta);
  },
  error(msg: string, meta?: Record<string, unknown>): void {
    write("error", msg, meta);
  },
  child(defaultMeta: Record<string, unknown>) {
    return {
      debug(msg: string, meta?: Record<string, unknown>): void {
        write("debug", msg, { ...defaultMeta, ...meta });
      },
      info(msg: string, meta?: Record<string, unknown>): void {
        write("info", msg, { ...defaultMeta, ...meta });
      },
      warn(msg: string, meta?: Record<string, unknown>): void {
        write("warn", msg, { ...defaultMeta, ...meta });
      },
      error(msg: string, meta?: Record<string, unknown>): void {
        write("error", msg, { ...defaultMeta, ...meta });
      },
    };
  },
};
