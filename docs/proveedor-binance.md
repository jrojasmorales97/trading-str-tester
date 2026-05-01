# Proveedor Binance

## Objetivo

Obtener velas historicas desde Binance API y normalizarlas a entidad de dominio.

## Cobertura

- Mercado objetivo en esta fase: cripto.
- Soporta intervalos: `1d`, `1h`, `30m`, `15m`, `5m`, `1m`.
- El simbolo de CLI puede venir como `BTC-USD`; internamente se convierte al formato Binance (`BTCUSDT`).

## Estrategia de descarga por chunks

Para periodos largos, el proveedor divide la consulta en ventanas pequenas y ejecuta multiples llamadas a `/api/v3/klines`.

- `1m`: chunks de 8 dias.
- `5m`: chunks de 14 dias.
- `15m`, `30m`, `1h`, `1d`: chunks de 31 dias.

## Cache incremental en disco

Cada chunk se guarda automaticamente en disco y se reutiliza en consultas futuras.

- Ubicacion por defecto: `.cache/market-data/binance`.
- Clave de particion: `symbol + interval + bucket temporal`.
- Rehidratacion: al repetir una consulta, se leen primero los chunks en cache y solo se descargan los faltantes.
- Resultado final: fusion de chunks, deduplicacion por timestamp y orden cronologico ascendente.

## Notas de operacion

- El primer backtest de una combinacion nueva (`symbol` + `interval`) puede tardar mas por calentamiento de cache.
- Las ejecuciones posteriores reducen llamadas remotas y tiempo de descarga.
- Si Binance devuelve error por simbolo invalido, se propaga un mensaje explicito para facilitar diagnostico.

## Credenciales opcionales

Para enviar la API key de Binance en cada consulta, define estas variables en `.env`:

```env
BINANCE_API_KEY=tu_api_key
BINANCE_API_BASE_URL=https://api.binance.com
```

- `BINANCE_API_KEY` habilita la cabecera `X-MBX-APIKEY` en peticiones de mercado.
- `BINANCE_API_BASE_URL` es opcional y permite apuntar a otro host compatible.
