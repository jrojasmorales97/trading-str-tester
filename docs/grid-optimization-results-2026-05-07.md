# Grid Optimization Results (2026-05-07)

## Setup

- Command: `npx tsx src/index.ts optimize`
- Strategy: `vwap-maker-mean-reversion`
- Period: `30d`
- Intervals: `1m`, `5m`
- Symbols: `PEPE-USDT`, `WIF-USDT`, `BONK-USDT`
- Fixed param: `commission-rate=0.0004`
- Filters: `--min-trades 50`, `--max-drawdown 10`
- Ranking: `--sort-by score`
- Output: `--top 5`
- Max combinations flag: `--max-combinations 250000`

## Grid Used

- `band-length=60,80,100`
- `band-mult=1.2,1.5,1.8`
- `rsi-length=5,7,9`
- `rsi-low=20,25,30`
- `rsi-high=70,75,80`
- `tp-pct=0.20,0.25`
- `sl-pct=0.6,0.8,1.0`
- `entry-offset-pct=0.05,0.08`

Total grid combinations per run: `2916`

## PEPE-USDT · 1m

1. Score `61.07` | PF `3.79` | Ret `6.18%` | DD `1.08%` | Win `96.00%` | Trades `50`  
   Params: `bandLength=60 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=75 tpPct=0.25 slPct=1 entryOffsetPct=0.08`
2. Score `41.88` | PF `2.67` | Ret `3.65%` | DD `1.08%` | Win `96.00%` | Trades `50`  
   Params: `bandLength=60 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=75 tpPct=0.2 slPct=1 entryOffsetPct=0.08`
3. Score `41.72` | PF `2.37` | Ret `4.91%` | DD `1.78%` | Win `92.45%` | Trades `53`  
   Params: `bandLength=80 bandMult=1.5 rsiLength=5 rsiLow=30 rsiHigh=75 tpPct=0.25 slPct=0.8 entryOffsetPct=0.08`
4. Score `40.99` | PF `2.28` | Ret `4.58%` | DD `0.88%` | Win `92.16%` | Trades `51`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=75 tpPct=0.25 slPct=0.8 entryOffsetPct=0.08`
5. Score `40.20` | PF `2.28` | Ret `4.58%` | DD `1.44%` | Win `92.16%` | Trades `51`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=70 tpPct=0.25 slPct=0.8 entryOffsetPct=0.05`

## PEPE-USDT · 5m

1. Score `44.82` | PF `2.60` | Ret `5.25%` | DD `1.62%` | Win `94.23%` | Trades `52`  
   Params: `bandLength=60 bandMult=1.2 rsiLength=5 rsiLow=20 rsiHigh=70 tpPct=0.25 slPct=1 entryOffsetPct=0.08`
2. Score `43.17` | PF `2.48` | Ret `4.88%` | DD `1.08%` | Win `94.00%` | Trades `50`  
   Params: `bandLength=60 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=70 tpPct=0.25 slPct=1 entryOffsetPct=0.05`
3. Score `41.93` | PF `2.26` | Ret `5.53%` | DD `1.46%` | Win `93.44%` | Trades `61`  
   Params: `bandLength=60 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=70 tpPct=0.25 slPct=1 entryOffsetPct=0.08`
4. Score `41.65` | PF `2.11` | Ret `5.95%` | DD `1.75%` | Win `91.55%` | Trades `71`  
   Params: `bandLength=60 bandMult=1.2 rsiLength=5 rsiLow=30 rsiHigh=70 tpPct=0.25 slPct=0.8 entryOffsetPct=0.08`
5. Score `40.17` | PF `2.09` | Ret `6.00%` | DD `2.14%` | Win `92.96%` | Trades `71`  
   Params: `bandLength=60 bandMult=1.2 rsiLength=5 rsiLow=30 rsiHigh=70 tpPct=0.25 slPct=1 entryOffsetPct=0.08`

## WIF-USDT · 1m

- No optimization results (ninguna combinacion paso los filtros de `min-trades` y `max-drawdown`).

## WIF-USDT · 5m

- No optimization results (ninguna combinacion paso los filtros de `min-trades` y `max-drawdown`).

## BONK-USDT · 1m

1. Score `22.19` | PF `1.50` | Ret `2.17%` | DD `2.15%` | Win `93.10%` | Trades `58`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=9 rsiLow=30 rsiHigh=80 tpPct=0.2 slPct=1 entryOffsetPct=0.08`
2. Score `19.91` | PF `1.32` | Ret `1.72%` | DD `1.36%` | Win `84.00%` | Trades `50`  
   Params: `bandLength=100 bandMult=1.2 rsiLength=9 rsiLow=25 rsiHigh=75 tpPct=0.25 slPct=0.6 entryOffsetPct=0.08`
3. Score `18.80` | PF `1.34` | Ret `2.20%` | DD `2.92%` | Win `89.47%` | Trades `57`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=9 rsiLow=30 rsiHigh=80 tpPct=0.25 slPct=1 entryOffsetPct=0.08`
4. Score `18.00` | PF `1.30` | Ret `1.21%` | DD `1.55%` | Win `88.00%` | Trades `50`  
   Params: `bandLength=100 bandMult=1.2 rsiLength=9 rsiLow=25 rsiHigh=75 tpPct=0.2 slPct=0.6 entryOffsetPct=0.08`
5. Score `16.40` | PF `1.22` | Ret `1.69%` | DD `3.06%` | Win `90.91%` | Trades `88`  
   Params: `bandLength=100 bandMult=1.5 rsiLength=9 rsiLow=30 rsiHigh=70 tpPct=0.2 slPct=1 entryOffsetPct=0.08`

## BONK-USDT · 5m

1. Score `33.38` | PF `1.86` | Ret `3.84%` | DD `1.11%` | Win `90.57%` | Trades `53`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=7 rsiLow=30 rsiHigh=70 tpPct=0.25 slPct=0.8 entryOffsetPct=0.08`
2. Score `28.23` | PF `1.60` | Ret `3.20%` | DD `1.51%` | Win `92.11%` | Trades `76`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=70 tpPct=0.2 slPct=0.8 entryOffsetPct=0.08`
3. Score `27.27` | PF `1.59` | Ret `3.11%` | DD `1.44%` | Win `89.09%` | Trades `55`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=75 tpPct=0.25 slPct=0.8 entryOffsetPct=0.08`
4. Score `26.56` | PF `1.45` | Ret `3.56%` | DD `1.65%` | Win `88.16%` | Trades `76`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=5 rsiLow=25 rsiHigh=70 tpPct=0.25 slPct=0.8 entryOffsetPct=0.08`
5. Score `25.53` | PF `1.57` | Ret `2.50%` | DD `1.50%` | Win `91.94%` | Trades `62`  
   Params: `bandLength=80 bandMult=1.2 rsiLength=5 rsiLow=20 rsiHigh=70 tpPct=0.2 slPct=0.8 entryOffsetPct=0.08`
