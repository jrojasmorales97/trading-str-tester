# Proveedor Yahoo

> Estado: legacy. El proveedor por defecto de la CLI es Binance. Este documento se mantiene como referencia historica.

## Objetivo

Obtener velas historicas desde Yahoo Finance y normalizarlas a entidad de dominio.

## Consideraciones

- Simbolos cripto en formato `BTC-USD`.
- Se requiere validar periodos y temporalidades soportadas.
- Si no hay velas, se retorna error explicito.

## Estrategia de descarga por chunks

Para periodos largos, el proveedor divide la consulta en ventanas pequenas y ejecuta multiples llamadas a Yahoo Finance.

- `1m`: chunks de 8 dias.
- `5m`: chunks de 14 dias.
- `15m`, `30m`, `1h`, `1d`: chunks de 31 dias.

Esta estrategia permite solicitar hasta `1y` con cualquier temporalidad soportada por la CLI sin depender de una sola llamada remota.

## Cache incremental en disco

Cada chunk se guarda automaticamente en disco y se reutiliza en consultas futuras.

- Ubicacion por defecto: `.cache/market-data/yahoo`.
- Clave de particion: `symbol + interval + bucket temporal`.
- Rehidratacion: al repetir una consulta, se leen primero los chunks en cache y solo se descargan los faltantes.
- Resultado final: fusion de chunks, deduplicacion por timestamp y orden cronologico ascendente.

## Notas de operacion

- El primer backtest de una combinacion nueva (`symbol` + `interval`) puede tardar mas por calentamiento de cache.
- Las ejecuciones posteriores deberian reducir llamadas remotas y tiempo de descarga.
