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

## V1 Scope

- Backtest para un simbolo, periodo, temporalidad y estrategia
- Estrategia inicial: SMA Crossover
- Fuente de datos: Yahoo Finance
- CLI interactivo y por flags
