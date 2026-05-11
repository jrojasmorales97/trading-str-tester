#!/usr/bin/env node
import "dotenv/config";
import { Command } from "commander";
import { runBacktest } from "./interfaces/cli/commands/backtest.js";
import { collectOption, runOptimize } from "./interfaces/cli/commands/optimize.js";
import { renderBanner, error } from "./interfaces/cli/ui/theme.js";

const program = new Command();

function parseBoolean(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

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
  .option("--from <date>", "Fecha inicio (YYYY-MM-DD)")
  .option("--to <date>", "Fecha fin (YYYY-MM-DD)")
  .option("-i, --interval <interval>", "Temporalidad. Ej: 1d, 1h, 30m, 15m")
  .option(
    "--strategy <strategy>",
    "Estrategia a ejecutar. Valores: sma-crossover, rsi-ema, break-reentry-h4-range, liquidity-sweep, fractal-ema-trend, vwap-maker-mean-reversion",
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
  .option("--band-length <number>", "Longitud stdev bandas VWAP (vwap-maker-mean-reversion)", Number)
  .option("--band-mult <number>", "Multiplicador stdev bandas VWAP (vwap-maker-mean-reversion)", Number)
  .option("--rsi-length <number>", "Longitud RSI (vwap-maker-mean-reversion)", Number)
  .option("--rsi-low <number>", "Umbral RSI long (vwap-maker-mean-reversion)", Number)
  .option("--rsi-high <number>", "Umbral RSI short (vwap-maker-mean-reversion)", Number)
  .option("--tp-pct <number>", "Take profit porcentual (vwap-maker-mean-reversion)", Number)
  .option("--sl-pct <number>", "Stop loss porcentual (vwap-maker-mean-reversion)", Number)
  .option("--min-distance-pct <number>", "Distancia minima a VWAP en porcentaje (vwap-maker-mean-reversion)", Number)
  .option("--entry-proximity-pct <number>", "Proximidad al limite de banda para colocar orden (vwap-maker-mean-reversion)", Number)
  .option("--entry-offset-pct <number>", "Offset porcentual pasivo para limit entry (vwap-maker-mean-reversion)", Number)
  .option("--entry-offset-ticks <number>", "Offset adicional en ticks para limit entry (vwap-maker-mean-reversion)", Number)
  .option("--tick-size <number>", "Tamano de tick para offset adicional (vwap-maker-mean-reversion)", Number)
  .option("--order-expiry-bars <number>", "Velas antes de cancelar orden limit no ejecutada (vwap-maker-mean-reversion)", Number)
  .option("--atr-length <number>", "Longitud ATR (vwap-maker-mean-reversion)", Number)
  .option("--min-atr-pct <number>", "ATR minimo porcentual (vwap-maker-mean-reversion)", Number)
  .option("--max-atr-pct <number>", "ATR maximo porcentual; 0 desactiva (vwap-maker-mean-reversion)", Number)
  .option("--cooldown-bars <number>", "Velas minimas entre entradas (vwap-maker-mean-reversion)", Number)
  .option("--max-hold-bars <number>", "Velas maximas en posicion (vwap-maker-mean-reversion)", Number)
  .option("--commission-rate <number>", "Comision por lado como decimal. 0.0004 = 0.04% (vwap-maker-mean-reversion)", Number)
  .option("--enable-longs <number>", "Activar longs 1/0 (vwap-maker-mean-reversion)", Number)
  .option("--enable-shorts <number>", "Activar shorts 1/0 (vwap-maker-mean-reversion)", Number)
  .option("--enable-trend-filter <boolean>", "Activar filtro HTF EMA (vwap-maker-mean-reversion)", parseBoolean)
  .option("--trend-filter-timeframe <interval>", "Timeframe HTF para filtro EMA (vwap-maker-mean-reversion)")
  .option("--trend-filter-ema-length <number>", "Longitud EMA HTF (vwap-maker-mean-reversion)", Number)
  .option("--trend-filter-mode <mode>", "Modo filtro HTF (vwap-maker-mean-reversion)")
  .option("--diagnostics", "Imprime diagnosticos adicionales")
  .option("--top-drawdowns <number>", "Numero de drawdowns a mostrar", Number)
  .option("--export-trades <path>", "Exporta trades a CSV")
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

program
  .command("optimize")
  .description("Ejecuta optimizacion por grid para una estrategia")
  .requiredOption("-s, --symbol <symbol>", "Simbolo. Ej: PEPE-USD")
  .option("-p, --period <period>", "Periodo. Ej: 30d, 3mo")
  .option("--from <date>", "Fecha inicio (YYYY-MM-DD)")
  .option("--to <date>", "Fecha fin (YYYY-MM-DD)")
  .requiredOption("-i, --interval <interval>", "Temporalidad. Ej: 1m, 5m")
  .requiredOption("--strategy <strategy>", "Estrategia a optimizar")
  .option("--grid <spec>", "Parametro grid. Ej: tp-pct=0.2,0.25", collectOption, [])
  .option("--param <spec>", "Parametro fijo. Ej: commission-rate=0.0004", collectOption, [])
  .option("--sort-by <metric>", "Metrica: score, robust-score, profit-factor, return, sharpe, drawdown, expectancy, win-rate, trades", "profit-factor")
  .option("--top <number>", "Numero de resultados a mostrar", Number, 10)
  .option("--max-combinations <number>", "Maximo de combinaciones permitidas", Number, 1000)
  .option("--min-trades <number>", "Filtra resultados con minimo numero de trades", Number)
  .option("--max-drawdown <number>", "Filtra resultados con drawdown maximo porcentual", Number)
  .option("--workers <number>", "Numero de workers para evaluacion paralela; 1 fuerza modo serial", Number)
  .option("--no-parallel", "Fuerza evaluacion serial aunque el grid sea grande")
  .option(
    "--heat-map <pair>",
    "Par de parametros para heatmap. Repetible. Ej: rsi-low,rsi-high",
    collectOption,
    []
  )
  .action(async (options) => {
    try {
      await runOptimize(options);
    } catch (err) {
      if (err instanceof Error) {
        console.error(error(`Error: ${err.message}`));
        process.exitCode = 1;
        return;
      }

      console.error(error("Error desconocido en optimizacion."));
      process.exitCode = 1;
    }
  });

program.parse();
