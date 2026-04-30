import { beforeEach, describe, expect, it, vi } from "vitest";
import yahooFinance from "yahoo-finance2";
import { YahooMarketDataProvider } from "../../../src/infrastructure/data/YahooMarketDataProvider.js";
vi.mock("yahoo-finance2", () => ({
    default: {
        chart: vi.fn()
    }
}));
describe("YahooMarketDataProvider", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });
    it("normaliza quotes en velas ordenadas", async () => {
        vi.mocked(yahooFinance.chart).mockResolvedValue({
            quotes: [
                {
                    date: new Date("2024-01-02"),
                    open: 2,
                    high: 2,
                    low: 2,
                    close: 2,
                    volume: 2
                },
                {
                    date: new Date("2024-01-01"),
                    open: 1,
                    high: 1,
                    low: 1,
                    close: 1,
                    volume: 1
                }
            ]
        });
        const provider = new YahooMarketDataProvider();
        const candles = await provider.getCandles({
            symbol: "BTC-USD",
            period: "6mo",
            interval: "1d"
        });
        expect(candles).toHaveLength(2);
        expect(candles[0].close).toBe(1);
        expect(candles[1].close).toBe(2);
    });
    it("lanza error cuando no hay velas", async () => {
        vi.mocked(yahooFinance.chart).mockResolvedValue({ quotes: [] });
        const provider = new YahooMarketDataProvider();
        await expect(provider.getCandles({ symbol: "BTC-USD", period: "6mo", interval: "1d" })).rejects.toThrowError(/No se recibieron velas/i);
    });
});
