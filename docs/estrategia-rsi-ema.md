# Estrategia RSI-EMA (`rsi-ema`)

## Descripción

Estrategia de entrada que combina dos indicadores:

- **EMA (Exponential Moving Average)** como filtro de tendencia: solo se considera comprar cuando el precio de cierre está **por encima** de la EMA, lo que reduce entradas en contra de la tendencia.
- **RSI (Relative Strength Index)** como oscilador de momentum: la entrada se produce cuando el RSI **cruza al alza** el nivel de sobreventa, y la salida cuando cruza al alza el nivel de sobrecompra.

Esta combinación resulta especialmente útil en temporalidades cortas (1h, 15m, 5m) donde la SMA de cruce tiende a generar señales tardías. La EMA reacciona más rápido a los cambios de precio y el RSI filtra las entradas en mercados laterales.

## Parámetros

| Parámetro   | Flag CLI           | Default | Rango válido           | Descripción                              |
|-------------|-------------------|---------|------------------------|------------------------------------------|
| `emaPeriod` | `--ema-period`    | 20      | ≥ 1                    | Número de periodos de la EMA             |
| `rsiPeriod` | `--rsi-period`    | 14      | ≥ 2                    | Número de periodos del RSI               |
| `oversold`  | `--rsi-oversold`  | 30      | 1–98 (< overbought)    | Nivel de sobreventa — cruce al alza = BUY |
| `overbought`| `--rsi-overbought`| 70      | 2–99 (> oversold)      | Nivel de sobrecompra — cruce al alza = SELL |

## Lógica de señales

**Señal BUY** se genera cuando, en la barra actual:
1. El RSI anterior ≤ `oversold` Y el RSI actual > `oversold` (cruce al alza del nivel de sobreventa)
2. El precio de cierre actual > EMA actual (la tendencia es alcista)

**Señal SELL** se genera cuando:
1. El RSI anterior ≤ `overbought` Y el RSI actual > `overbought` (cruce al alza del nivel de sobrecompra)

## Cálculo del RSI

Se utiliza el suavizado de Wilder:
- Primera lectura: promedio simple de ganancias/pérdidas en los primeros `rsiPeriod` periodos.
- Lecturas siguientes: `avgGain = (avgGain * (n-1) + gain) / n`.
- Cuando `avgLoss = 0`, RSI = 100.

## Cálculo de la EMA

- Semilla: SMA de los primeros `emaPeriod` cierres.
- Factor de suavizado: `k = 2 / (emaPeriod + 1)`.
- Fórmula: `EMA = close * k + EMAanterior * (1 - k)`.

## Diferencias vs `sma-crossover`

| Característica    | `sma-crossover`              | `rsi-ema`                          |
|-------------------|------------------------------|------------------------------------|
| Tipo              | Cruce de dos medias móviles  | Oscilador + filtro de tendencia    |
| Señal de entrada  | Golden cross SMA             | RSI sale de sobreventa + precio > EMA |
| Señal de salida   | Death cross SMA              | RSI entra en sobrecompra           |
| Mejor para        | Tendencias largas y definidas | Temporalidades cortas, swing       |
| Lag               | Alto (SMA es lenta)          | Menor (EMA reacciona más rápido)   |

## Comandos de ejemplo

### Modo flags (temporalidad corta)

```bash
npx tsx src/index.ts backtest \
  --symbol BTC-USD \
  --period 3mo \
  --interval 1h \
  --strategy rsi-ema \
  --ema-period 20 \
  --rsi-period 14 \
  --rsi-oversold 30 \
  --rsi-overbought 70
```

### Con stop loss y take profit

```bash
npx tsx src/index.ts backtest \
  --symbol ETH-USD \
  --period 1mo \
  --interval 15m \
  --strategy rsi-ema \
  --ema-period 10 \
  --rsi-period 7 \
  --rsi-oversold 25 \
  --rsi-overbought 75 \
  --stop-loss-strategy fixed-pct \
  --stop-loss-percent 2 \
  --take-profit-strategy fixed-pct \
  --take-profit-percent 4
```

### Modo interactivo

```bash
npm run dev -- backtest
# → seleccionar "rsi-ema" en el prompt de Strategy
# → configurar EMA period, RSI period, oversold y overbought
```
