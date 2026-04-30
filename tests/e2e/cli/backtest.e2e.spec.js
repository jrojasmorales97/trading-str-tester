import { describe, expect, it, vi } from "vitest";
import { runBacktest } from "../../../src/interfaces/cli/commands/backtest.js";
import * as providerModule from "../../../src/infrastructure/data/YahooMarketDataProvider.js";
const getCandlesMock = vi.fn(async () => Array.from({ length: 120 }, (_, i) => ({
    timestamp: new Date(2024, 0, i + 1),
    open: 100 + i,
    high: 101 + i,
    low: 99 + i,
    close: 100 + i,
    volume: 1000
})));
describe("CLI backtest", () => {
    it("ejecuta en modo flags sin lanzar error", async () => {
        vi.spyOn(providerModule, "YahooMarketDataProvider").mockImplementation(() => ({
            getCandles: getCandlesMock
        }));
        await expect(runBacktest({
            symbol: "BTC-USD",
            period: "6mo",
            interval: "1d",
            strategy: "sma-crossover",
            shortWindow: 10,
            longWindow: 30
        })).resolves.not.toThrow();
    });
});
