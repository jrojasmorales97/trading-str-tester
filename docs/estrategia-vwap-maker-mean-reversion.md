# Estrategia VWAP Maker Mean Reversion (`vwap-maker-mean-reversion`)

## Descripcion

Estrategia de scalping intradia basada en reversion a VWAP con entradas pasivas simuladas.

La estrategia no emite una entrada al detectar la condicion. Primero crea una orden limite virtual en la banda externa de VWAP y solo emite la senal cuando una vela posterior toca ese precio limite antes de que expire.

## Logica

- VWAP diario calculado con `hlc3` y volumen.
- Bandas: `VWAP +/- stdev(close, bandLength) * bandMult`.
- Long setup: precio cerca/debajo de banda inferior, RSI bajo y filtros ATR/distancia activos.
- Short setup: precio cerca/encima de banda superior, RSI alto y filtros ATR/distancia activos.
- Entrada long: limit por debajo de la banda inferior usando `entryOffsetPct` y `entryOffsetTicks`.
- Entrada short: limit por encima de la banda superior usando `entryOffsetPct` y `entryOffsetTicks`.
- La orden expira tras `orderExpiryBars` velas si no se toca.
- TP y SL son porcentuales sobre el precio limite.
- La senal usa `commissionRate` por trade para modelar comision maker/intermedia.
- Modo short-only: desactiva longs con `enableLongs=0` y deja `enableShorts=1`.
- Filtro HTF EMA opcional: permite shorts solo si `close <= EMA(HTF)`.

## Defaults Validados (Top Grid PEPE 30d)

- `bandLength`: `80`
- `bandMult`: `1.5`
- `rsiLength`: `5`
- `rsiLow`: `25`
- `rsiHigh`: `75`
- `tpPct`: `0.25`
- `slPct`: `0.8`
- `entryOffsetPct`: `0.05`
- `orderExpiryBars`: `2`
- `commissionRate`: `0.0004` (`0.04%` por lado)
- `enableLongs`: `true`
- `enableShorts`: `true`
- `enableTrendFilter`: `false`
- `trendFilterTimeframe`: `5m`
- `trendFilterEmaLength`: `200`
- `trendFilterMode`: `shorts-below-ema`

## Resultados Top Config (PEPE-USD 30d 1m)

- Net Return: `+4.49%`
- Profit Factor: `6.00`
- Win Rate: `96.88%`
- Max Drawdown: `0.88%`
- Total Trades: `32`
- Score: `77.84`

## Limitaciones

El backtester simula que una limit se ejecuta si la vela toca el precio. Esto sigue siendo optimista frente a mercado real porque no modela cola, fills parciales ni ordenes tocadas sin ejecucion.

## Ejemplo CLI

```bash
npx tsx src/index.ts backtest --symbol PEPE-USD --period 30d --interval 1m --strategy vwap-maker-mean-reversion --entry-offset-pct 0.05 --commission-rate 0.0004 --tp-pct 0.25 --sl-pct 1.0
```

## Ejemplo short-only con filtro HTF

```bash
npx tsx src/index.ts backtest --symbol PEPE-USD --from 2025-11-12 --to 2026-05-11 --interval 1m --strategy vwap-maker-mean-reversion --enable-longs 0 --enable-shorts 1 --enable-trend-filter true --trend-filter-timeframe 5m --trend-filter-ema-length 200 --trend-filter-mode shorts-below-ema
```

## Pine Script

La version de TradingView esta en:

- `docs/pinescript/vwap-mean-reversion-scalper.pine`
