# Reporte de Metricas

## Estructura actual del reporte

El reporte de backtest se expone en dos superficies:

- CLI (consola)
- HTML interactivo (con `--graphic`)

En ambos formatos se mantienen bloques comparables entre estrategias:

- Metadata
- Executive Summary
- Risk Metrics
- Return Metrics
- Trade Analysis
- Edge Metrics
- Cost Model
- Benchmark
- Consistency
- Curves
- Strategy Score

## Definiciones principales

- Gross PnL: resultado acumulado antes de fees.
- Net PnL: resultado acumulado despues de fees.
- Net Return: variacion porcentual entre equity inicial y equity final.
- Fees / Gross PnL: solo se muestra cuando el Gross PnL es positivo; si no, se reporta como `n/a`.
- VaR 95%: perdida de cola al 95% sobre retornos diarios si la muestra es suficiente; en caso contrario usa trades y despues fallback parametrico diario.
- Sharpe / Sortino: ratios anualizados, etiquetados como `(ann.)`.
- Calmar Ratio: `CAGR / Max Drawdown`, solo visible cuando el periodo permite que CAGR sea interpretable.

## Nota sobre Robustness

El bloque `Robustness` se elimino del reporte porque el producto actual evalua un backtest sobre un periodo concreto y no incluye validaciones reales de robustez como out-of-sample, walk-forward o Monte Carlo.

Las rachas de trades (`Max Consecutive Wins/Losses`) permanecen en `Trade Analysis`, donde describen mejor la secuencia operativa observada.

## Base de configuracion de salidas

El contrato de backtest admite configuracion explicita para una subestrategia de `stop loss` y otra de `take profit`, cada una con su bloque de parametros independiente.

Cada trade registra `exitType` para distinguir cierres por `signal`, `stop-loss`, `take-profit` o `end-of-backtest`, lo que deja trazabilidad directa para las futuras atribuciones del reporte.

En el motor, la evaluacion intrabar usa los extremos OHLC disponibles:

- `stop-loss`: se valida contra `low`
- `take-profit`: se valida contra `high`
- si varias salidas coinciden en la misma vela, la precedencia actual es `stop-loss` -> `take-profit` -> `signal`

## Nota

Estas metricas se calculan sobre simulacion long-only con comision configurable en el motor de backtest.
