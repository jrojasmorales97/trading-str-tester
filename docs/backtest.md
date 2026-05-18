# Backtest

## Objetivo

Permitir ejecutar un backtest seleccionando simbolo, periodo, temporalidad y estrategia.

## Entrada

- `symbol` (ejemplo: BTC-USD)
- `period` (ejemplo: 30d, 6mo, 1y)
- `interval` (1d, 1h, 30m, 15m, 5m, 1m)
- `strategy` (`sma-crossover`, `rsi-ema`, `break-reentry-h4-range`, `liquidity-sweep`, `fractal-ema-trend`, `vwap-maker-mean-reversion`)

## Salida

- Trades simulados
- Curva de equity
- Metricas de rendimiento en consola
- (Opcional con `--graphic`) informe visual HTML con:
  - velas completas del periodo
  - senales de la estrategia (buy/sell)
  - overlays de indicadores por estrategia
  - secciones del reporte equivalentes al informe CLI

## Motor de ejecucion

- Soporta posiciones `long` y `short`.
- Soporta niveles de salida por trade (stop loss / take profit) definidos desde la estrategia de entrada.
- Soporta overlay externo de regimen HMM opcional (diagnostico y filtro), sin modificar filtros internos de cada estrategia.

## Integracion HMM (iteracion 1)

- El backtest no entrena HMM.
- `--hmm-regime-file` consume un CSV precalculado con columnas obligatorias: `timestamp,regime,confidence`.
- `--hmm-timeframe` describe el timeframe del CSV para validacion/reporting.
- Alineacion temporal: para cada vela de estrategia se usa el ultimo regimen HMM con `timestamp <= candle.timestamp`.
- Nunca se usa un regimen futuro.
- `--hmm-exploration` agrega analisis por regimen, pero no bloquea operaciones.
- Solo `--hmm-allowed-regimes` y/o `--hmm-minimum-regime-confidence` activan bloqueo de entradas.
- En modo filtro, si falta regimen HMM en una vela de entrada, la senal queda bloqueada.
