# Opciones de Scalping Evaluadas

## Contexto

El objetivo es buscar una estrategia intradia que pueda operar durante todo el dia y generar bastantes trades, aunque el RR sea bajo.

La estrategia `fractal-ema-trend` no mostro edge suficiente en 1m. La estrategia `vwap-mean-reversion-scalper` mejoro sin slippage, pero al modelar slippage realista en Binance el edge desaparecio, especialmente en pares como `PEPEUSDT`.

## Opcion 1: VWAP Mean Reversion Maker

Tipo: misma estrategia modificada.

Idea:

- Mantener la logica de reversion a VWAP.
- Sustituir entradas market por entradas `limit` en las bandas externas.
- Usar comision maker mas baja.
- Usar slippage `0` o muy bajo.
- Cancelar ordenes no ejecutadas tras pocas velas.

Por que podria mejorar:

- Ataca directamente el problema detectado: los costes y el slippage destruyen el edge de TP pequeno.
- Encaja con muchas operaciones al dia y RR bajo.
- Es la evolucion natural de `vwap-mean-reversion-scalper`.

Riesgo:

- TradingView no modela cola de ordenes ni fills parciales.
- El backtest puede ser optimista si asume fills maker que en real no se conseguirian.

Estado: implementada en el backtester como `vwap-maker-mean-reversion` y disponible tambien en `docs/pinescript/vwap-mean-reversion-scalper.pine`.

## Opcion 2: VWAP Mean Reversion con TP/SL Mas Amplios

Tipo: misma estrategia modificada.

Idea:

- Mantener entradas market.
- Aumentar TP bruto para absorber comision y slippage.
- Reducir frecuencia de trades con filtros mas exigentes.

Por que podria mejorar:

- El coste relativo pesa menos si el objetivo no es tan pequeno.

Riesgo:

- Se aleja del objetivo de muchos trades.
- Puede aumentar drawdown por stops mas amplios.

## Opcion 3: Breakout Pullback con Volumen

Tipo: estrategia nueva.

Idea:

- Detectar ruptura fuerte con volumen.
- Esperar pullback a VWAP o EMA20.
- Entrar a favor de expansion.

Por que podria mejorar:

- Busca movimientos mas grandes y realistas para market orders.
- Los costes pesan menos que en micro-scalping.

Riesgo:

- Menos trades.
- Depende de sesiones con expansion real.

## Opcion 4: Liquidity Sweep + VWAP Reclaim

Tipo: estrategia nueva.

Idea:

- Buscar barridas de liquidez y recuperacion/perdida de VWAP.
- Usar el extremo del sweep como invalidacion.

Por que podria mejorar:

- Evita operar cualquier fractal o desviacion aleatoria.
- Tiene una tesis de entrada mas clara que fractal + EMAs.

Riesgo:

- Sigue siendo sensible a costes si se usa en 1m.
- Menos frecuencia que VWAP mean reversion maker.

## Orden de Prueba Recomendado

1. VWAP Mean Reversion Maker.
2. Liquidity Sweep + VWAP Reclaim.
3. Breakout Pullback con Volumen.
4. VWAP Mean Reversion con TP/SL mas amplios.
