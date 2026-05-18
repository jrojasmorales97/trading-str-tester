import { readFile } from "node:fs/promises";
import path from "node:path";
import type { IRegimeProvider } from "../../application/ports/IRegimeProvider.js";
import type {
  RegimeDatasetStats,
  RegimeLookupResult,
  RegimeSnapshot
} from "../../domain/entities/Regime.js";

interface HmmRow {
  timestamp: Date;
  regime: number;
  confidence: number;
  probabilities?: Record<string, number>;
}

export class HmmRegimeProvider implements IRegimeProvider {
  private constructor(
    private readonly rows: HmmRow[],
    private readonly stats: RegimeDatasetStats
  ) {}

  static async fromCsv(filePath: string, timeframe?: string): Promise<HmmRegimeProvider> {
    const resolved = path.resolve(filePath);
    let raw: string;
    try {
      raw = await readFile(resolved, "utf-8");
    } catch {
      throw new Error(`No se pudo leer archivo HMM: ${resolved}`);
    }

    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length < 2) {
      throw new Error("CSV HMM vacio o sin filas de datos.");
    }

    const headers = lines[0]!.split(",").map((header) => header.trim());
    const timestampIndex = headers.indexOf("timestamp");
    const regimeIndex = headers.indexOf("regime");
    const confidenceIndex = headers.indexOf("confidence");
    if (timestampIndex < 0 || regimeIndex < 0 || confidenceIndex < 0) {
      throw new Error("CSV HMM debe incluir columnas obligatorias: timestamp, regime, confidence.");
    }

    const rows: HmmRow[] = [];
    const seenTimestamps = new Set<number>();
    for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex]!;
      const cols = line.split(",").map((col) => col.trim());
      const tsRaw = cols[timestampIndex];
      const regimeRaw = cols[regimeIndex];
      const confidenceRaw = cols[confidenceIndex];
      if (!tsRaw || !regimeRaw || !confidenceRaw) {
        throw new Error(`Fila HMM invalida en linea ${lineIndex + 1}: faltan campos obligatorios.`);
      }

      const timestamp = new Date(tsRaw);
      if (Number.isNaN(timestamp.getTime())) {
        throw new Error(`Timestamp HMM invalido en linea ${lineIndex + 1}: ${tsRaw}`);
      }

      const regime = Number(regimeRaw);
      if (!Number.isFinite(regime)) {
        throw new Error(`Regime HMM invalido en linea ${lineIndex + 1}: ${regimeRaw}`);
      }

      const confidence = Number(confidenceRaw);
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
        throw new Error(
          `Confidence HMM invalida en linea ${lineIndex + 1}: debe estar entre 0 y 1.`
        );
      }

      const probabilities = HmmRegimeProvider.extractProbabilities(headers, cols, lineIndex);
      const tsKey = timestamp.getTime();
      if (seenTimestamps.has(tsKey)) {
        throw new Error(`CSV HMM contiene timestamps duplicados: ${timestamp.toISOString()}`);
      }
      seenTimestamps.add(tsKey);

      rows.push({
        timestamp,
        regime,
        confidence,
        ...(probabilities ? { probabilities } : {})
      });
    }

    rows.sort((left, right) => left.timestamp.getTime() - right.timestamp.getTime());
    if (rows.length === 0) {
      throw new Error("CSV HMM sin filas validas.");
    }

    return new HmmRegimeProvider(rows, {
      rows: rows.length,
      firstTimestamp: rows[0]!.timestamp,
      lastTimestamp: rows[rows.length - 1]!.timestamp,
      ...(timeframe ? { timeframe } : {})
    });
  }

  getRegime(timestamp: Date): RegimeLookupResult {
    const idx = this.findLastIndexLE(timestamp.getTime());
    if (idx < 0) {
      return { missing: true };
    }

    const row = this.rows[idx]!;
    const regime: RegimeSnapshot = {
      timestamp: row.timestamp,
      regime: row.regime,
      confidence: row.confidence,
      ...(row.probabilities ? { probabilities: { ...row.probabilities } } : {}),
      ...(this.stats.timeframe ? { timeframe: this.stats.timeframe } : {})
    };
    return { regime, missing: false };
  }

  getStats(): RegimeDatasetStats {
    return { ...this.stats };
  }

  private findLastIndexLE(timestampMs: number): number {
    let low = 0;
    let high = this.rows.length - 1;
    let ans = -1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const midTs = this.rows[mid]!.timestamp.getTime();
      if (midTs <= timestampMs) {
        ans = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return ans;
  }

  private static extractProbabilities(
    headers: string[],
    cols: string[],
    lineIndex: number
  ): Record<string, number> | undefined {
    const probabilities: Record<string, number> = {};
    headers.forEach((header, headerIndex) => {
      if (!header.startsWith("prob_")) {
        return;
      }

      const raw = cols[headerIndex];
      if (!raw) {
        return;
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
        throw new Error(`Probabilidad HMM invalida en linea ${lineIndex + 1}, columna ${header}.`);
      }
      probabilities[header] = parsed;
    });

    return Object.keys(probabilities).length > 0 ? probabilities : undefined;
  }
}
