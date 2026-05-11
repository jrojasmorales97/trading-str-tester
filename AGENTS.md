# AGENTS.md

## Proyecto

- Nombre: Trading Strategy Tester
- Objetivo: ejecutar backtests de estrategias de trading desde CLI.
- Alcance V1: backtest y optimizacion por grid manual desde CLI.

## Docs clave (referencia rapida)

- CLI por flags: [docs/cli-flags.md](docs/cli-flags.md)
- CLI interactivo: [docs/cli-interactivo.md](docs/cli-interactivo.md)
- Backtest: [docs/backtest.md](docs/backtest.md)
- Grid optimization: [docs/grid-optimization.md](docs/grid-optimization.md)
- Proveedores: [docs/proveedor-binance.md](docs/proveedor-binance.md), [docs/proveedor-yahoo.md](docs/proveedor-yahoo.md)
- Estrategias: [docs/estrategia-sma-crossover.md](docs/estrategia-sma-crossover.md), [docs/estrategia-rsi-ema.md](docs/estrategia-rsi-ema.md), [docs/estrategia-break-reentry-h4-range.md](docs/estrategia-break-reentry-h4-range.md), [docs/estrategia-fractal-ema-trend.md](docs/estrategia-fractal-ema-trend.md), [docs/estrategia-vwap-maker-mean-reversion.md](docs/estrategia-vwap-maker-mean-reversion.md)

## Arquitectura

- `src/domain`: entidades y contratos de estrategia
- `src/application`: puertos y casos de uso
- `src/infrastructure`: adaptadores externos (Binance, Yahoo legacy, estrategias concretas)
- `src/interfaces`: CLI interactivo y por flags
- `src/shared`: validacion y utilidades compartidas
- El manejo de salidas de riesgo (stop loss y take profit) está integrado dentro de cada estrategia mediante campos opcionales en `StrategySignal` (stopLossPrice, takeProfitPrice).

## Funcionalidades actuales

- Backtest para `symbol`, `period`, `interval`, `strategy`
- Optimizacion por grid con comando `optimize` y parametros `--grid` / `--param`
- Estrategias `sma-crossover`, `rsi-ema`, `break-reentry-h4-range`, `liquidity-sweep`, `fractal-ema-trend`, `vwap-maker-mean-reversion`
- Proveedor de datos Binance API (default, cripto)
- Reporte CLI estructurado por bloques con metricas de riesgo, retorno, costes, consistencia y score de estrategia
- Reporte visual HTML opcional con `--graphic` (velas, senales e indicadores por estrategia)

## Comandos clave

### Modo interactivo (siempre funciona con npm run dev)
- `npm run dev -- backtest`

### Modo flags (usar npx tsx o node directamente para evitar que npm consuma los flags)
- `npx tsx src/index.ts backtest --symbol BTC-USD --period 6mo --interval 1d --strategy sma-crossover --short-window 10 --long-window 30`
- `npx tsx src/index.ts backtest --symbol BTC-USD --period 6mo --interval 1d --strategy sma-crossover --short-window 10 --long-window 30 --graphic`
- `node dist/index.js backtest --symbol BTC-USD --period 6mo --interval 1d --strategy sma-crossover --short-window 10 --long-window 30` (requiere `npm run build` previo)

> **Nota**: `npm run dev -- backtest --flag value` no funciona de forma fiable porque npm v7+
> consume los pares `--key value` como npm config antes de pasarlos al script.
> Usar siempre `npx tsx` o `node dist/index.js` para el modo flags.

### Otros
- `npm run test`
- `npm run test:coverage`
- `npm run lint`

## Testing (pitfalls)

- YahooMarketDataProvider escribe cache por defecto en `.cache/market-data/yahoo`; en tests inyectar `cacheDir` temporal para evitar residuos.
- Para tests deterministas de periodos/rangos, inyectar `now()` fijo en YahooMarketDataProviderOptions.

## Extension segura

- Agregar estrategias de entrada implementando `IStrategy`.
- Agregar proveedores implementando `IMarketDataProvider`.
- No acoplar CLI con infraestructura; usar caso de uso de aplicacion.
- Mantener validaciones en capa shared/application.

## Checklist para cambios de agentes IA

1. Agregar/actualizar pruebas para el codigo nuevo en la misma fase.
2. Mantener cobertura minima de fase (80% lineas en alcance de fase).
3. Verificar que no haya regresion de cobertura global.
4. Actualizar documentacion funcional en `docs/`.
5. Actualizar este archivo si cambia la estructura o comandos.
