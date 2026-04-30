# CLI Interactivo

## Objetivo

Guiar al usuario con prompts simples para completar parametros de backtest.

## Flujo

1. Pregunta simbolo.
2. Pregunta periodo.
3. Pregunta temporalidad.
4. Pregunta estrategia de entrada.
5. Pregunta parametros SMA (short window, long window).
6. Pregunta estrategia de stop loss (`none` o `fixed-pct`).
   - Si `fixed-pct`: pregunta el porcentaje.
7. Pregunta estrategia de take profit (`none` o `fixed-pct`).
   - Si `fixed-pct`: pregunta el porcentaje.
8. Ejecuta backtest y muestra reporte.

## Comando equivalente

Al final del flujo interactivo se imprime el comando equivalente por flags con todos los parametros, incluyendo SL/TP si fueron configurados.
