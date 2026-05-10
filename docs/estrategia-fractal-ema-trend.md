# Estrategia Fractal + Triple EMA (`fractal-ema-trend`)

## Descripcion

Estrategia de entrada basada en:

- Williams Fractal clasico con ventana `2` (2 velas a la izquierda y 2 a la derecha).
- Filtro de tendencia por triple EMA: `EMA 20`, `EMA 50`, `EMA 100`.

No fuerza temporalidad por codigo, pero esta configurada para usarse principalmente en `1m`.

## Logica de entrada

- LONG: aparece un fractal de soporte confirmado y se cumple `EMA20 > EMA50 > EMA100`.
- SHORT: aparece un fractal de techo confirmado y se cumple `EMA20 < EMA50 < EMA100`.

## Confirmacion del fractal

Como el fractal usa ventana 2, el pivote se confirma 2 velas despues del centro.
La senal se emite en la vela de confirmacion para evitar lookahead.

## Parametros

Esta version no expone parametros CLI.

## Series visuales

La estrategia entrega estas series para el reporte grafico:

- `EMA 20`
- `EMA 50`
- `EMA 100`
- `Fractal High (2)`
- `Fractal Low (2)`

## Ejemplo CLI

```bash
npx tsx src/index.ts backtest --symbol BTC-USD --period 1mo --interval 1m --strategy fractal-ema-trend
```

## Pine Script

Referencia de la version en TradingView:

- `docs/pinescript/fractal-ema-trend.pine`
