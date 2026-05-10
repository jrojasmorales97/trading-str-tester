import { z } from "zod";

const StrategyParamValueSchema = z.union([z.number(), z.string(), z.boolean()]);

export const BacktestRequestSchema = z
  .object({
    symbol: z.string().min(3).transform((s) => s.toUpperCase()),
    period: z.string().toLowerCase().regex(/^[0-9]+(d|mo|y)$/),
    interval: z.enum(["1d", "1h", "30m", "15m", "5m", "1m"]),
    strategy: z.enum([
      "sma-crossover",
      "rsi-ema",
      "break-reentry-h4-range",
      "liquidity-sweep",
      "fractal-ema-trend",
      "vwap-maker-mean-reversion"
    ]),
    strategyParams: z.record(z.string(), StrategyParamValueSchema).optional()
  })
  .superRefine((input, ctx) => {
    if (input.strategy === "break-reentry-h4-range") {
      const minBreakoutAtr = input.strategyParams?.minBreakoutAtr;
      const stopBufferAtr = input.strategyParams?.stopBufferAtr;
      const atrPeriod = input.strategyParams?.atrPeriod;

      if (minBreakoutAtr !== undefined && typeof minBreakoutAtr !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "minBreakoutAtr"],
          message: "minBreakoutAtr debe ser numerico."
        });
      }

      if (typeof minBreakoutAtr === "number" && minBreakoutAtr < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "minBreakoutAtr"],
          message: "minBreakoutAtr debe ser mayor o igual que 0."
        });
      }

      if (stopBufferAtr !== undefined && typeof stopBufferAtr !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "stopBufferAtr"],
          message: "stopBufferAtr debe ser numerico."
        });
      }

      if (typeof stopBufferAtr === "number" && stopBufferAtr < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "stopBufferAtr"],
          message: "stopBufferAtr debe ser mayor o igual que 0."
        });
      }

      if (atrPeriod !== undefined && typeof atrPeriod !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "atrPeriod"],
          message: "atrPeriod debe ser numerico."
        });
      }

      if (typeof atrPeriod === "number" && (!Number.isInteger(atrPeriod) || atrPeriod < 1)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "atrPeriod"],
          message: "atrPeriod debe ser un entero mayor o igual que 1."
        });
      }
    }

    if (input.strategy === "liquidity-sweep") {
      const pivotLookback = input.strategyParams?.pivotLookback;
      const atrLen = input.strategyParams?.atrLen;
      const atrMultSL = input.strategyParams?.atrMultSL;
      const volFilter = input.strategyParams?.volFilter;
      const wickRatioMin = input.strategyParams?.wickRatioMin;

      if (pivotLookback !== undefined && typeof pivotLookback !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "pivotLookback"],
          message: "pivotLookback debe ser numerico."
        });
      }

      if (typeof pivotLookback === "number" && (!Number.isInteger(pivotLookback) || pivotLookback < 2)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "pivotLookback"],
          message: "pivotLookback debe ser un entero mayor o igual que 2."
        });
      }

      if (atrLen !== undefined && typeof atrLen !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "atrLen"],
          message: "atrLen debe ser numerico."
        });
      }

      if (typeof atrLen === "number" && (!Number.isInteger(atrLen) || atrLen < 1)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "atrLen"],
          message: "atrLen debe ser un entero mayor o igual que 1."
        });
      }

      if (atrMultSL !== undefined && typeof atrMultSL !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "atrMultSL"],
          message: "atrMultSL debe ser numerico."
        });
      }

      if (typeof atrMultSL === "number" && atrMultSL < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "atrMultSL"],
          message: "atrMultSL debe ser mayor o igual que 0."
        });
      }

      if (volFilter !== undefined && typeof volFilter !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "volFilter"],
          message: "volFilter debe ser numerico."
        });
      }

      if (typeof volFilter === "number" && volFilter < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "volFilter"],
          message: "volFilter debe ser mayor o igual que 0."
        });
      }

      if (wickRatioMin !== undefined && typeof wickRatioMin !== "number") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "wickRatioMin"],
          message: "wickRatioMin debe ser numerico."
        });
      }

      if (typeof wickRatioMin === "number" && wickRatioMin < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "wickRatioMin"],
          message: "wickRatioMin debe ser mayor o igual que 0."
        });
      }
    }
  });

export type BacktestRequestInput = z.infer<typeof BacktestRequestSchema>;
