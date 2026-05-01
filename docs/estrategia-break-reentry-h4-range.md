# Estrategia Break & Reentry H4 (`break-reentry-h4-range`)

## Descripcion

La estrategia define un rango diario con la primera vela de 4H del dia (UTC), y busca rupturas falsas con reingreso al rango.

- `range_high`: maximo de la primera ventana H4 del dia.
- `range_low`: minimo de la primera ventana H4 del dia.

Zonas:
- Superior: precio por encima de `range_high`.
- Inferior: precio por debajo de `range_low`.
- Intermedia: precio entre `range_low` y `range_high`.

## Logica de entrada

### Setup SHORT

1. Una vela cierra por encima de `range_high`.
2. Luego una vela vuelve a cerrar dentro del rango.
3. Trigger SHORT en la vela siguiente.

### Setup LONG

1. Una vela cierra por debajo de `range_low`.
2. Luego una vela vuelve a cerrar dentro del rango.
3. Trigger LONG en la vela siguiente.

## Implementacion en este framework

- El trigger se emite en la vela siguiente a la reentrada y se ejecuta al `open` de esa vela.
- SHORT: abre posicion corta real (`entrySide=short`).
- LONG: abre posicion larga (`entrySide=long`).
- El stop se fija en el extremo del movimiento de ruptura.
- El take profit se fija en `2R` respecto a la distancia de stop.
- No requiere parametros adicionales por flags en V1.

## Riesgo y salidas

El motor soporta dos capas de salida:

- Niveles fijos por senal (`stopLossPrice` y `takeProfitPrice`) definidos por la estrategia.
- Subestrategias globales opcionales (`fixed-pct`) para otros setups.

La prioridad de salida es:
1. Stop loss del setup.
2. Take profit del setup.
3. Stop loss subestrategia.
4. Take profit subestrategia.
5. Senal opuesta.

## Comando de ejemplo

```bash
npx tsx src/index.ts backtest \
  --symbol BTC-USD \
  --period 1mo \
  --interval 1h \
  --strategy break-reentry-h4-range
```
