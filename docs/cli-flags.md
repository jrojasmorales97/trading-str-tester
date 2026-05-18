# CLI por Flags

## Objetivo

Permitir ejecucion scriptable sin prompts interactivos.

## Flags disponibles

| Flag | Tipo | Descripcion |
|---|---|---|
| `--symbol` | string | Simbolo del activo. Ej: `BTC-USD` |
| `--period` | string | Periodo de datos. Ej: `6mo`, `1y`, `30d` |
| `--from` | string | Fecha inicio exacta (YYYY-MM-DD). Requiere `--to`. Prioridad sobre `--period`. |
| `--to` | string | Fecha fin exacta (YYYY-MM-DD). Requiere `--from`. Prioridad sobre `--period`. |
| `--interval` | string | Temporalidad. Valores: `1d`, `1h`, `30m`, `15m`, `5m`, `1m` |
| `--strategy` | string | Estrategia de entrada. Valores: `sma-crossover`, `rsi-ema`, `break-reentry-h4-range`, `liquidity-sweep`, `fractal-ema-trend`, `vwap-maker-mean-reversion` |
| `--short-window` | number | Ventana corta SMA |
| `--long-window` | number | Ventana larga SMA |
| `--min-breakout-atr` | number | Minimo de ruptura en multiplos de ATR para `break-reentry-h4-range` (default: `0.2`) |
| `--stop-buffer-atr` | number | Buffer del stop en multiplos de ATR para `break-reentry-h4-range` (default: `0.15`) |
| `--atr-period` | number | Periodo ATR para filtros/stop en `break-reentry-h4-range` (default: `14`) |
| `--enable-longs` | number | Activar longs 1/0 (vwap-maker-mean-reversion) |
| `--enable-shorts` | number | Activar shorts 1/0 (vwap-maker-mean-reversion) |
| `--enable-trend-filter` | boolean | Activa filtro HTF EMA para shorts (vwap-maker-mean-reversion) |
| `--trend-filter-timeframe` | string | Timeframe HTF (ej: `5m`) para filtro EMA (vwap-maker-mean-reversion) |
| `--trend-filter-ema-length` | number | Longitud EMA HTF (vwap-maker-mean-reversion) |
| `--trend-filter-mode` | string | Modo filtro HTF (vwap-maker-mean-reversion). Default: `shorts-below-ema` |
| `--diagnostics` | boolean | Agrega diagnosticos al final del reporte de backtest |
| `--top-drawdowns` | number | Numero de drawdowns a mostrar en diagnosticos (default: `3`) |
| `--export-trades` | string | Exporta trades a CSV con una fila por trade |
| `--graphic` | boolean | Genera informe visual HTML con velas, senales e indicadores por estrategia |
| `--graphic-output` | string | Ruta opcional para guardar el HTML generado |
| `--hmm-regime-file` | string | Ruta a CSV de regimenes HMM precalculados |
| `--hmm-timeframe` | string | Timeframe del CSV HMM (ej: `15m`) |
| `--hmm-exploration` | boolean | Activa diagnostico por regimen sin bloquear trades |
| `--hmm-allowed-regimes` | string | IDs permitidos separados por coma. Ej: `0,2` |
| `--hmm-minimum-regime-confidence` | number | Confianza minima de regimen para permitir entrada |

## Soporte de historico extendido

- El modo flags soporta `--period 1y` en cualquier temporalidad disponible (`1d`, `1h`, `30m`, `15m`, `5m`, `1m`).
- Para evitar limites del proveedor remoto, la descarga se resuelve en chunks automaticamente:
  - `1m`: ventanas de 8 dias.
  - `5m`: ventanas de 14 dias.
  - `15m`, `30m`, `1h`, `1d`: ventanas de 31 dias.
- El usuario no necesita configurar flags adicionales para activar este comportamiento.
- El proveedor por defecto en esta fase es Binance API (mercado cripto).

## Cache local automatica

- Las velas descargadas se persisten en disco en `.cache/market-data/binance`.
- Si vuelves a ejecutar una estrategia con el mismo `symbol` + `interval`, el sistema reutiliza los chunks ya guardados y solo descarga los huecos faltantes.
- Esto reduce tiempo de ejecucion y numero de llamadas remotas en pruebas repetidas.

## Ejemplo sin SL/TP

```bash
npx tsx src/index.ts backtest --symbol BTC-USD --period 6mo --interval 1d --strategy sma-crossover --short-window 10 --long-window 30
```

## Ejemplo break & reentry H4

```bash
npx tsx src/index.ts backtest --symbol BTC-USD --period 1mo --interval 1h --strategy break-reentry-h4-range

npx tsx src/index.ts backtest --symbol BTC-USD --period 1mo --interval 5m --strategy break-reentry-h4-range --min-breakout-atr 0.25 --stop-buffer-atr 0.2 --atr-period 14
```

## Ejemplo con informe visual HTML

```bash
npx tsx src/index.ts backtest \
  --symbol BTC-USD \
  --period 6mo \
  --interval 1d \
  --strategy sma-crossover \
  --short-window 10 \
  --long-window 30 \
  --graphic
```

Con `--graphic` el sistema mantiene el reporte CLI y ademas:

- genera un archivo HTML en `reports/` (o en la ruta de `--graphic-output`)
- imprime la ruta local y la URL `file://...`
- intenta abrir automaticamente el reporte en el navegador por defecto

> Stop loss y take profit se definen directamente en la estrategia de entrada, no mediante flags paralelos.

## Ejemplo fractal + triple EMA (recomendado en 1m)

```bash
npx tsx src/index.ts backtest --symbol BTC-USD --period 1mo --interval 1m --strategy fractal-ema-trend
```

## Ejemplo VWAP maker mean reversion

```bash
npx tsx src/index.ts backtest --symbol PEPE-USD --period 30d --interval 1m --strategy vwap-maker-mean-reversion --entry-offset-pct 0.05 --commission-rate 0.0004
```

## Ejemplo optimizacion por grid

```bash
npx tsx src/index.ts optimize --symbol PEPE-USD --period 30d --interval 1m --strategy vwap-maker-mean-reversion --grid tp-pct=0.22,0.25 --grid sl-pct=0.8,1.0 --param entry-offset-pct=0.05 --param commission-rate=0.0004 --sort-by score --min-trades 30 --max-drawdown 6
```

Ver detalles en `docs/grid-optimization.md`.

## Ejemplo con fechas exactas + diagnosticos + export

```bash
npx tsx src/index.ts backtest --symbol PEPE-USD --from 2025-11-12 --to 2026-05-11 --interval 1m --strategy vwap-maker-mean-reversion --diagnostics --top-drawdowns 5 --export-trades reports/pepe-trades.csv
```

## Ejemplo HMM exploracion (sin filtrar trades)

```bash
npx tsx src/index.ts backtest --symbol BTC-USD --period 6mo --interval 1m --strategy sma-crossover --hmm-regime-file reports/hmm-regimes.csv --hmm-timeframe 15m --hmm-exploration
```

## Ejemplo HMM con filtro

```bash
npx tsx src/index.ts backtest --symbol BTC-USD --period 6mo --interval 1m --strategy sma-crossover --hmm-regime-file reports/hmm-regimes.csv --hmm-timeframe 15m --hmm-allowed-regimes 0,2 --hmm-minimum-regime-confidence 0.65
```

## Heatmaps en optimize

- `--heat-map <paramA,paramB>` es obligatorio y se puede repetir para definir varios heatmaps.
- Ejemplo: `--heat-map rsi-low,rsi-high --heat-map band-length,band-mult`.
