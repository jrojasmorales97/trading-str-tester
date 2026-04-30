import chalk from "chalk";
import figlet from "figlet";
import gradient from "gradient-string";

// ── Palette ───────────────────────────────────────────────────────────────────
const CY = "#00F5D4"; // neon cyan
const MG = "#F72585"; // neon magenta
const GN = "#39FF14"; // neon green
const YW = "#FFD60A"; // neon yellow
const RD = "#FF2D55"; // neon red
const DM = "#666677"; // dim

export const CLI_WIDTH = 56;

// ── Typography ────────────────────────────────────────────────────────────────
export function cyber(text: string): string  { return chalk.bold.hex(CY)(text); }
export function accent(text: string): string { return chalk.bold.hex(MG)(text); }
export function ok(text: string): string     { return chalk.hex(GN)(text); }
export function warn(text: string): string   { return chalk.hex(YW)(text); }
export function error(text: string): string  { return chalk.hex(RD)(text); }
export function dim(text: string): string    { return chalk.hex(DM)(text); }
export function title(text: string): string  { return chalk.bold.hex(CY)(text); }

// ── Layout ────────────────────────────────────────────────────────────────────
export function divider(): string {
  return chalk.hex(MG)("─".repeat(CLI_WIDTH));
}

export function sectionHeader(text: string): string {
  const label = ` ◈ ${text} `;
  const pad = "─".repeat(Math.max(0, CLI_WIDTH - label.length));
  return chalk.hex(MG)("─") + chalk.bold.hex(CY)(label) + chalk.hex(MG)(pad);
}

export function row(label: string, value: string): string {
  return `  ${chalk.hex(DM)(label.padEnd(16))}${chalk.hex(MG)("›")} ${value}`;
}

// ── Banner ────────────────────────────────────────────────────────────────────
export function renderBanner(): void {
  const banner = figlet.textSync("BACKTEST", { font: "Slant" });
  console.log(gradient.teen.multiline(banner));
  console.log(chalk.hex(MG)("─".repeat(CLI_WIDTH)));
  console.log(
    `  ${chalk.bold.hex(CY)("TRADING STRATEGY TESTER")}  ${chalk.hex(DM)("v0.1.0")}`
  );
  console.log(chalk.hex(MG)("─".repeat(CLI_WIDTH)));
  console.log();
}

// ── Spinner ───────────────────────────────────────────────────────────────────
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export class Spinner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private frame = 0;

  start(text: string): void {
    this.frame = 0;
    process.stdout.write("\n");
    this.timer = setInterval(() => {
      const tick = chalk.hex(CY)(FRAMES[this.frame % FRAMES.length] ?? "⠋");
      process.stdout.write(`\r  ${tick}  ${chalk.hex(DM)(text)}   `);
      this.frame += 1;
    }, 80);
  }

  stop(text: string): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    process.stdout.write(`\r  ${chalk.hex(GN)("✔")}  ${text}\n`);
  }

  fail(text: string): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    process.stdout.write(`\r  ${chalk.hex(RD)("✖")}  ${text}\n`);
  }
}
