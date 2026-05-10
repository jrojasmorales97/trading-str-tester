# CLI Interactivo

## Objetivo

Guiar al usuario con prompts simples para completar parametros de backtest.

## Flujo

1. Pregunta simbolo.
2. Pregunta periodo.
3. Pregunta temporalidad.
4. Pregunta estrategia de entrada.
5. Pregunta parametros segun estrategia:
   - `sma-crossover`: short window y long window.
   - `rsi-ema`: EMA period, RSI period, oversold y overbought.
   - `break-reentry-h4-range`: min breakout ATR, stop buffer ATR, y ATR period.
   - `liquidity-sweep`: parametros de pivotes, ATR y filtros opcionales.
   - `fractal-ema-trend`: no requiere parametros extra.
   - `vwap-maker-mean-reversion`: usa defaults de scalping VWAP maker.
6. Ejecuta backtest y muestra reporte.

## Comando equivalente

Al final del flujo interactivo se imprime el comando equivalente por flags con todos los parametros.
