import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { logger } from "../shared/logger.js";
import type { Database } from "../infrastructure/db/Database.js";
import type { TelegramAlertService } from "../infrastructure/alerts/TelegramAlertService.js";

// ---------------------------------------------------------------------------
// BackupService
//
// Fires once per UTC day at `backupUtcHour` (default 03:00 UTC).
// Copies the live SQLite DB file to `backupDir` as a timestamped file.
// Prunes backup files older than `retainDays`.
//
// SQLite safety: uses Database.backup() (hot backup API) when available,
// otherwise falls back to file copy (safe in WAL mode with busy_timeout).
// ---------------------------------------------------------------------------

export class BackupService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastRunDate: string | null = null; // 'YYYY-MM-DD'

  constructor(
    private readonly db: Database,
    private readonly telegram: TelegramAlertService,
    private readonly opts: {
      backupUtcHour: number;
      backupDir: string;
      retainDays: number;
      dbPath: string;
    }
  ) {}

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  start(): void {
    this.timer = setInterval(() => {
      this.maybeRun();
    }, 60_000);

    // Attempt on startup too (catches missed backup after restart)
    this.maybeRun();
    logger.info("BackupService started", {
      backupUtcHour: this.opts.backupUtcHour,
      backupDir: this.opts.backupDir,
      retainDays: this.opts.retainDays,
    });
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

    if (utcHour !== this.opts.backupUtcHour) return;
    if (this.lastRunDate === utcDate) return;

    this.lastRunDate = utcDate;

    this.runBackup().catch((err: unknown) =>
      logger.error("BackupService: backup failed", {
        err: err instanceof Error ? err.message : String(err),
      })
    );
  }

  async runBackup(): Promise<string> {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19); // '2026-05-13T03-00-00'
    const dbFilename = basename(this.opts.dbPath);
    const destFilename = `${dbFilename}.${timestamp}.bak`;
    const destPath = join(this.opts.backupDir, destFilename);

    // Ensure backup directory exists
    if (!existsSync(this.opts.backupDir)) {
      mkdirSync(this.opts.backupDir, { recursive: true });
    }

    try {
      // Use the low-level backup() if available (better-sqlite3 supports it)
      if (typeof (this.db as unknown as { backup?: (dest: string) => Promise<void> }).backup === "function") {
        await (this.db as unknown as { backup: (dest: string) => Promise<void> }).backup(destPath);
      } else {
        // Fallback: file copy (safe in WAL mode since we have busy_timeout=5000)
        copyFileSync(this.opts.dbPath, destPath);
      }

      const sizeMb = statSync(destPath).size / (1024 * 1024);

      logger.info("BackupService: backup completed", { dest: destFilename, sizeMb: sizeMb.toFixed(2) });

      this.db.logEvent({
        eventType: "backup_completed",
        severity: "info",
        message: `Backup: ${destFilename} (${sizeMb.toFixed(2)} MB)`,
      });

      this.pruneOld();

      await this.telegram.send({
        severity: "info",
        subject: "💾 Backup completado",
        body: `Archivo: \`${destFilename}\`\nTamaño: ${sizeMb.toFixed(2)} MB`,
      });

      return destPath;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error("BackupService: backup error", { err: msg, dest: destPath });

      this.db.logEvent({
        eventType: "backup_failed",
        severity: "error",
        message: `Backup failed: ${msg}`,
      });

      await this.telegram.send({
        severity: "error",
        subject: "❌ Backup fallido",
        body: msg,
      });

      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Prune old backups
  // ---------------------------------------------------------------------------

  private pruneOld(): void {
    const cutoff = Date.now() - this.opts.retainDays * 86_400_000;

    let pruned = 0;
    try {
      const entries = readdirSync(this.opts.backupDir);
      for (const entry of entries) {
        if (!entry.endsWith(".bak")) continue;
        const fullPath = join(this.opts.backupDir, entry);
        const mtime = statSync(fullPath).mtimeMs;
        if (mtime < cutoff) {
          rmSync(fullPath);
          pruned++;
        }
      }
    } catch (err) {
      logger.warn("BackupService: pruning error", {
        err: err instanceof Error ? err.message : String(err),
      });
    }

    if (pruned > 0) {
      logger.info("BackupService: pruned old backups", { pruned, retainDays: this.opts.retainDays });
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toUtcDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}
