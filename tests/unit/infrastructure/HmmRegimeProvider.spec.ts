import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HmmRegimeProvider } from "../../../src/infrastructure/regimes/HmmRegimeProvider.js";

const tempDirs: string[] = [];

async function createCsv(content: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "hmm-provider-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "regimes.csv");
  await writeFile(filePath, content, "utf-8");
  return filePath;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("HmmRegimeProvider", () => {
  it("carga CSV valido", async () => {
    const file = await createCsv(
      "timestamp,regime,confidence,prob_0,prob_1\n" +
        "2026-01-01T00:00:00.000Z,0,0.82,0.82,0.18\n" +
        "2026-01-01T00:15:00.000Z,2,0.74,0.10,0.90\n"
    );

    const provider = await HmmRegimeProvider.fromCsv(file, "15m");
    const value = provider.getRegime(new Date("2026-01-01T00:15:00.000Z"));
    expect(value.missing).toBe(false);
    expect(value.regime?.regime).toBe(2);
    expect(value.regime?.confidence).toBe(0.74);
    expect(provider.getStats().rows).toBe(2);
  });

  it("rechaza CSV malformado", async () => {
    const file = await createCsv("bad-header\nfoo");
    await expect(HmmRegimeProvider.fromCsv(file)).rejects.toThrow(/columnas obligatorias/i);
  });

  it("rechaza CSV sin campos obligatorios", async () => {
    const file = await createCsv("timestamp,regime\n2026-01-01T00:00:00.000Z,1");
    await expect(HmmRegimeProvider.fromCsv(file)).rejects.toThrow(/columnas obligatorias/i);
  });

  it("rechaza confidence invalida", async () => {
    const file = await createCsv(
      "timestamp,regime,confidence\n2026-01-01T00:00:00.000Z,1,1.2"
    );
    await expect(HmmRegimeProvider.fromCsv(file)).rejects.toThrow(/confidence/i);
  });

  it("alinea 1m con 15m usando ultimo regimen conocido", async () => {
    const file = await createCsv(
      "timestamp,regime,confidence\n" +
        "2026-01-01T00:00:00.000Z,0,0.80\n" +
        "2026-01-01T00:15:00.000Z,2,0.70\n"
    );
    const provider = await HmmRegimeProvider.fromCsv(file, "15m");

    expect(provider.getRegime(new Date("2026-01-01T00:14:00.000Z")).regime?.regime).toBe(0);
    expect(provider.getRegime(new Date("2026-01-01T00:15:00.000Z")).regime?.regime).toBe(2);
  });

  it("nunca usa regimen futuro", async () => {
    const file = await createCsv(
      "timestamp,regime,confidence\n2026-01-01T00:15:00.000Z,2,0.70\n"
    );
    const provider = await HmmRegimeProvider.fromCsv(file, "15m");
    const value = provider.getRegime(new Date("2026-01-01T00:14:00.000Z"));
    expect(value.missing).toBe(true);
    expect(value.regime).toBeUndefined();
  });
});
