# Reporte de Metricas

## Estructura actual del reporte

El reporte CLI de backtest se organiza en bloques comparables entre estrategias:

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

## Nota

Estas metricas se calculan sobre simulacion long-only con comision configurable en el motor de backtest.
