# Grid Optimization

## Objetivo

Ejecutar una optimizacion por grid sobre parametros de una estrategia usando una sola descarga de velas.

## Comando

```bash
npx tsx src/index.ts optimize \
  --symbol PEPE-USD \
  --period 30d \
  --interval 1m \
  --strategy vwap-maker-mean-reversion \
  --grid tp-pct=0.22,0.25,0.28 \
  --grid sl-pct=0.8,1.0 \
  --param entry-offset-pct=0.05 \
  --param commission-rate=0.0004 \
  --sort-by score \
  --workers 4 \
  --min-trades 30 \
  --max-drawdown 5 \
  --top 10
```

## Flags

| Flag | Descripcion |
|---|---|
| `--symbol` | Simbolo del activo. Ej: `PEPE-USD` |
| `--period` | Periodo de datos. Ej: `30d`, `3mo` |
| `--interval` | Temporalidad. Ej: `1m`, `5m` |
| `--strategy` | Estrategia a optimizar |
| `--grid` | Parametro con varios valores. Se puede repetir. Ej: `tp-pct=0.2,0.25` |
| `--param` | Parametro fijo. Se puede repetir. Ej: `commission-rate=0.0004` |
| `--sort-by` | Metrica: `score`, `robust-score`, `profit-factor`, `return`, `sharpe`, `drawdown`, `expectancy`, `win-rate`, `trades` |
| `--top` | Numero de resultados a mostrar |
| `--max-combinations` | Limite de combinaciones para evitar grids accidentales demasiado grandes |
| `--min-trades` | Filtra resultados con menos trades que este minimo |
| `--max-drawdown` | Filtra resultados con drawdown superior a este porcentaje |
| `--workers` | Fuerza un numero concreto de workers. `1` obliga modo serial |
| `--no-parallel` | Desactiva workers y usa evaluacion serial |
| `--heat-map` | Par de parametros para un heatmap. Se puede repetir. Ej: `rsi-low,rsi-high` |

## Notas

- Las claves kebab-case se convierten a camelCase (`tp-pct` -> `tpPct`).
- `drawdown` se ordena de menor a mayor; el resto de metricas se ordenan de mayor a menor.
- `score` combina retorno, profit factor, expectancy, Sharpe, winrate, trades y penalizacion por drawdown.
- `robust-score` mantiene el `score` raw intacto, pero ordena solo combinaciones robust-eligible usando el score robusto calculado con vecinos del grid.
- La evaluacion paralela usa `worker_threads` por defecto cuando el grid tiene `24` o mas combinaciones y el numero efectivo de workers es mayor que `1`.
- El numero de workers por defecto es `min(max(1, availableParallelism() - 1), 8)`.
- Cada worker recibe las velas una sola vez y despues procesa chunks ordenados del grid. No se vuelven a descargar datos de mercado dentro de workers.
- El reporte ahora se organiza en cuatro bloques: `Executive resume`, `Top combinations`, `Robust recommendation` y `Heatmap`/`Heatmaps`.
- `--workers 1` y `--no-parallel` son equivalentes a forzar modo serial.
- El resultado no persiste aun un archivo CSV/JSON.

## Estructura del reporte

- `Executive resume`: resumen de combinaciones validas/invalidas, mejor score, mejor robust score y metricas principales.
- `Top combinations`: ranking visible segun `--sort-by`.
- `Robust recommendation`: mejor zona robusta encontrada en todo el grid valido, aunque no coincida con el pico raw.
- `Heatmap`/`Heatmaps`: vista tabular de scores robustos o raw para detectar zonas calientes del grid.

## Recomendacion estable y score robusto

- La recomendacion estable no busca solo el pico historico; prioriza zonas donde las combinaciones vecinas tambien rinden bien.
- Los vecinos se calculan por coordenadas del grid (distancia de Chebyshev `<= 1`), incluyendo diagonales.
- `--sort-by score` conserva el orden tradicional por score raw.
- `--sort-by robust-score` muestra solo combinaciones con `profitFactor >= 1.0` y score robusto disponible.
- Profit factor entre `1.0` y `1.2` recibe una penalizacion suave en el score robusto.
- Menos de 4 vecinos validos no bloquea la recomendacion, pero la marca como `low neighborhood confidence` y penaliza el score robusto.

## Reglas del heatmap

- El comando requiere al menos un `--heat-map`.
- Cada `--heat-map` debe tener el formato `paramA,paramB` (solo pares 2D).
- Solo se renderizan los heatmaps solicitados, en el orden recibido.
- Todos los parametros del par deben existir en el grid, o el comando aborta.
- Cuando no hay color disponible (`NO_COLOR`, salida no ANSI, etc.), el heatmap sigue mostrando valores y `--` para huecos vacios, sin escapes ANSI.

## Recomendaciones practicas

- Evita grids enormes. Aunque ahora haya paralelismo, cada combinacion sigue ejecutando backtest completo.
- Empieza con coarse scans pequenos y luego estrecha el rango con un segundo optimize.
- Usa `--no-parallel` para comparar resultados o medir overhead en grids pequenos.
- Usa `--heat-map` cuando quieras forzar lecturas concretas de un grid 3D o 4D.

## Ejemplo con orden robusto

```bash
npx tsx src/index.ts optimize \
  --symbol PEPE-USD \
  --period 30d \
  --interval 1m \
  --strategy vwap-maker-mean-reversion \
  --grid tp-pct=0.22,0.25,0.28 \
  --grid sl-pct=0.8,1.0 \
  --param entry-offset-pct=0.05 \
  --param commission-rate=0.0004 \
  --sort-by robust-score \
  --heat-map tp-pct,sl-pct \
  --min-trades 30 \
  --max-drawdown 5 \
  --top 10
```

## Ejemplo amplio para VWAP Maker

```bash
npx tsx src/index.ts optimize \
  --symbol PEPE-USD \
  --period 30d \
  --interval 1m \
  --strategy vwap-maker-mean-reversion \
  --grid band-length=60,80,100 \
  --grid band-mult=1.2,1.5,1.8 \
  --grid rsi-length=5,7,10 \
  --grid rsi-low=25,30,35 \
  --grid rsi-high=65,70,75 \
  --grid tp-pct=0.22,0.25 \
  --grid sl-pct=0.8,1.0 \
  --grid entry-offset-pct=0.05,0.08 \
  --param commission-rate=0.0004 \
  --sort-by score \
  --heat-map rsi-low,rsi-high \
  --heat-map band-length,band-mult \
  --min-trades 30 \
  --max-drawdown 6 \
  --top 20 \
  --max-combinations 3000
```
