# Backtest

## Objetivo

Permitir ejecutar un backtest seleccionando simbolo, periodo, temporalidad y estrategia.

## Entrada

- `symbol` (ejemplo: BTC-USD)
- `period` (ejemplo: 30d, 6mo, 1y)
- `interval` (1d, 1h, 30m, 15m)
- `strategy` (`sma-crossover`, `rsi-ema`, `break-reentry-h4-range`)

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
- Mantiene soporte para subestrategias de salida (`stop loss` y `take profit`) via fabrica.
