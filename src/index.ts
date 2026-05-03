#!/usr/bin/env node
import "dotenv/config";
import { Command } from "commander";
import { runBacktest } from "./interfaces/cli/commands/backtest.js";
import { renderBanner, error } from "./interfaces/cli/ui/theme.js";

const program = new Command();

renderBanner();

program
  .name("trading-str-tester")
  .description("CLI cyberpunk para backtesting de estrategias")
  .version("0.1.0");

program
  .command("backtest")
  .description("Ejecuta backtest para una estrategia")
  .option("-s, --symbol <symbol>", "Simbolo. Ej: BTC-USD")
  .option("-p, --period <period>", "Periodo. Ej: 6mo, 1y, 30d")
  .option("-i, --interval <interval>", "Temporalidad. Ej: 1d, 1h, 30m, 15m")
  .option(
    "--strategy <strategy>",
    "Estrategia a ejecutar. Valores: sma-crossover, rsi-ema, break-reentry-h4-range, liquidity-sweep",
    "sma-crossover"
  )
  .option("--short-window <number>", "Ventana corta SMA", Number)
  .option("--long-window <number>", "Ventana larga SMA", Number)
  .option("--ema-period <number>", "Periodo EMA para rsi-ema", Number)
  .option("--rsi-period <number>", "Periodo RSI para rsi-ema", Number)
  .option("--rsi-oversold <number>", "Nivel sobrevendido RSI (default 30)", Number)
  .option("--rsi-overbought <number>", "Nivel sobrecomprado RSI (default 70)", Number)
  .option("--min-breakout-atr <number>", "Multiplicador minimo de ATR para validar ruptura (break-reentry-h4-range)", Number)
  .option("--stop-buffer-atr <number>", "Buffer de stop en multiplos ATR (break-reentry-h4-range)", Number)
  .option("--atr-period <number>", "Periodo ATR para filtros/stop (break-reentry-h4-range)", Number)
  .option("--pivot-lookback <number>", "Longitud del lookback de pivotes (liquidity-sweep)", Number)
  .option("--atr-len <number>", "Longitud ATR para SL (liquidity-sweep)", Number)
  .option("--atr-mult-sl <number>", "Multiplicador ATR para SL (liquidity-sweep)", Number)
  .option("--use-volume-filter <number>", "Activar filtro de volumen 1/0 (liquidity-sweep)", Number)
  .option("--use-structure <number>", "Activar filtro de estructura de mercado 1/0 (liquidity-sweep)", Number)
  .option("--use-wick-filter <number>", "Activar filtro de mecha de rechazo 1/0 (liquidity-sweep)", Number)
  .option("--vol-filter <number>", "Multiplicador de volumen sobre la media (liquidity-sweep)", Number)
  .option("--wick-ratio-min <number>", "Ratio minimo mecha/cuerpo (liquidity-sweep)", Number)
  .option("--graphic", "Genera informe visual HTML con velas, senales e indicadores")
  .option("--graphic-output <path>", "Ruta de salida para el informe visual HTML")
  .action(async (options) => {
    try {
      await runBacktest(options);
    } catch (err) {
      if (err instanceof Error) {
        console.error(error(`Error: ${err.message}`));
        process.exitCode = 1;
        return;
      }

      console.error(error("Error desconocido en backtest."));
      process.exitCode = 1;
    }
  });

program.parse();
