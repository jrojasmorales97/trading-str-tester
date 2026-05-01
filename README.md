# Trading Strategy Tester

CLI cyberpunk para backtesting de estrategias de trading.

## Quick Start

```bash
npm install
npm run dev -- backtest --symbol BTC-USD --period 6mo --interval 1d --strategy sma-crossover
```

## Scripts

- `npm run dev` - ejecuta el CLI en modo desarrollo
- `npm run build` - compila TypeScript a `dist/`
- `npm run start` - ejecuta CLI compilado
- `npm run test` - ejecuta pruebas
- `npm run test:coverage` - ejecuta cobertura
- `npm run lint` - ejecuta linter

## Credenciales Binance (opcional)

Puedes copiar `.env.example` a `.env` y configurar:

```env
BINANCE_API_KEY=tu_api_key
BINANCE_API_BASE_URL=https://api.binance.com
```

La API key se envia como cabecera `X-MBX-APIKEY` para llamadas al proveedor Binance.

## Reporte visual

Puedes generar un informe HTML interactivo con velas, senales e indicadores usando `--graphic`.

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

El reporte CLI se imprime siempre. Si activas `--graphic`, ademas se genera un HTML en `reports/` (o en `--graphic-output`) y se muestra la URL local para abrirlo.

## V1 Scope

- Backtest para un simbolo, periodo, temporalidad y estrategia
- Estrategias disponibles: `sma-crossover`, `rsi-ema`, `break-reentry-h4-range`
- Fuente de datos por defecto: Binance API (cripto)
- CLI interactivo y por flags
