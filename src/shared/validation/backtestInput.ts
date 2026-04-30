import { z } from "zod";

export const BacktestRequestSchema = z.object({
  symbol: z.string().min(3).transform((s) => s.toUpperCase()),
  period: z.string().toLowerCase().regex(/^[0-9]+(d|mo|y)$/),
  interval: z.enum(["1d", "1h", "30m", "15m", "5m", "1m"]),
  strategy: z.enum(["sma-crossover"]),
  strategyParams: z.record(z.string(), z.number()).optional()
});

export type BacktestRequestInput = z.infer<typeof BacktestRequestSchema>;
