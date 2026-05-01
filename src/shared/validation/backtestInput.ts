import { z } from "zod";

export const BacktestRequestSchema = z
  .object({
    symbol: z.string().min(3).transform((s) => s.toUpperCase()),
    period: z.string().toLowerCase().regex(/^[0-9]+(d|mo|y)$/),
    interval: z.enum(["1d", "1h", "30m", "15m", "5m", "1m"]),
    strategy: z.enum(["sma-crossover", "rsi-ema", "break-reentry-h4-range"]),
    strategyParams: z.record(z.string(), z.number()).optional(),
    stopLossStrategy: z.enum(["fixed-pct"]).optional(),
    stopLossParams: z.record(z.string(), z.number()).optional(),
    takeProfitStrategy: z.enum(["fixed-pct"]).optional(),
    takeProfitParams: z.record(z.string(), z.number()).optional()
  })
  .superRefine((input, ctx) => {
    if (input.stopLossStrategy === "fixed-pct") {
      const percent = input.stopLossParams?.percent;
      if (percent === undefined || percent <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["stopLossParams", "percent"],
          message: "El stop loss fixed-pct requiere un porcentaje mayor que 0."
        });
      }
    }

    if (input.takeProfitStrategy === "fixed-pct") {
      const percent = input.takeProfitParams?.percent;
      if (percent === undefined || percent <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["takeProfitParams", "percent"],
          message: "El take profit fixed-pct requiere un porcentaje mayor que 0."
        });
      }
    }

    if (input.strategy === "break-reentry-h4-range") {
      const minBreakoutAtr = input.strategyParams?.minBreakoutAtr;
      const stopBufferAtr = input.strategyParams?.stopBufferAtr;
      const atrPeriod = input.strategyParams?.atrPeriod;

      if (minBreakoutAtr !== undefined && minBreakoutAtr < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "minBreakoutAtr"],
          message: "minBreakoutAtr debe ser mayor o igual que 0."
        });
      }

      if (stopBufferAtr !== undefined && stopBufferAtr < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "stopBufferAtr"],
          message: "stopBufferAtr debe ser mayor o igual que 0."
        });
      }

      if (atrPeriod !== undefined && (!Number.isInteger(atrPeriod) || atrPeriod < 1)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["strategyParams", "atrPeriod"],
          message: "atrPeriod debe ser un entero mayor o igual que 1."
        });
      }
    }
  });

export type BacktestRequestInput = z.infer<typeof BacktestRequestSchema>;
