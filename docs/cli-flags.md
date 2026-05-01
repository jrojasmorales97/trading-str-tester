# CLI por Flags

## Objetivo

Permitir ejecucion scriptable sin prompts interactivos.

## Flags disponibles

| Flag | Tipo | Descripcion |
|---|---|---|
| `--symbol` | string | Simbolo del activo. Ej: `BTC-USD` |
| `--period` | string | Periodo de datos. Ej: `6mo`, `1y`, `30d` |
| `--interval` | string | Temporalidad. Valores: `1d`, `1h`, `30m`, `15m`, `5m`, `1m` |
| `--strategy` | string | Estrategia de entrada. Valores: `sma-crossover`, `rsi-ema`, `break-reentry-h4-range` |
| `--short-window` | number | Ventana corta SMA |
| `--long-window` | number | Ventana larga SMA |
| `--min-breakout-atr` | number | Minimo de ruptura en multiplos de ATR para `break-reentry-h4-range` (default: `0.2`) |
| `--stop-buffer-atr` | number | Buffer del stop en multiplos de ATR para `break-reentry-h4-range` (default: `0.15`) |
| `--atr-period` | number | Periodo ATR para filtros/stop en `break-reentry-h4-range` (default: `14`) |
| `--stop-loss-strategy` | string | Estrategia de stop loss paralela. Valores: `fixed-pct` |
| `--stop-loss-percent` | number | Porcentaje para `fixed-pct` stop loss (ej: `2`) |
| `--take-profit-strategy` | string | Estrategia de take profit paralela. Valores: `fixed-pct` |
| `--take-profit-percent` | number | Porcentaje para `fixed-pct` take profit (ej: `5`) |
| `--graphic` | boolean | Genera informe visual HTML con velas, senales e indicadores por estrategia |
| `--graphic-output` | string | Ruta opcional para guardar el HTML generado |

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

## Ejemplo con stop loss y take profit

```bash
npx tsx src/index.ts backtest \
  --symbol BTC-USD \
  --period 6mo \
  --interval 1d \
  --strategy sma-crossover \
  --short-window 10 \
  --long-window 30 \
  --stop-loss-strategy fixed-pct \
  --stop-loss-percent 2 \
  --take-profit-strategy fixed-pct \
  --take-profit-percent 5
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

> Si se configura `--stop-loss-strategy fixed-pct` es obligatorio pasar `--stop-loss-percent > 0`. Lo mismo para take profit.
