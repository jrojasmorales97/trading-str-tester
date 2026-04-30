# CLI por Flags

## Objetivo

Permitir ejecucion scriptable sin prompts interactivos.

## Flags disponibles

| Flag | Tipo | Descripcion |
|---|---|---|
| `--symbol` | string | Simbolo del activo. Ej: `BTC-USD` |
| `--period` | string | Periodo de datos. Ej: `6mo`, `1y`, `30d` |
| `--interval` | string | Temporalidad. Valores: `1d`, `1h`, `30m`, `15m`, `5m`, `1m` |
| `--strategy` | string | Estrategia de entrada. Valores: `sma-crossover` |
| `--short-window` | number | Ventana corta SMA |
| `--long-window` | number | Ventana larga SMA |
| `--stop-loss-strategy` | string | Estrategia de stop loss paralela. Valores: `fixed-pct` |
| `--stop-loss-percent` | number | Porcentaje para `fixed-pct` stop loss (ej: `2`) |
| `--take-profit-strategy` | string | Estrategia de take profit paralela. Valores: `fixed-pct` |
| `--take-profit-percent` | number | Porcentaje para `fixed-pct` take profit (ej: `5`) |

## Ejemplo sin SL/TP

```bash
npx tsx src/index.ts backtest --symbol BTC-USD --period 6mo --interval 1d --strategy sma-crossover --short-window 10 --long-window 30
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

> Si se configura `--stop-loss-strategy fixed-pct` es obligatorio pasar `--stop-loss-percent > 0`. Lo mismo para take profit.
