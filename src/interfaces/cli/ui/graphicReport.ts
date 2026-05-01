import { mkdir, writeFile } from "node:fs/promises";
import { exec } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { BacktestResult } from "../../../domain/entities/Backtest.js";

function fmtPct(v: number, decimals = 2): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(decimals)}%`;
}

function fmtNum(v: number, decimals = 2): string {
  return v.toFixed(decimals);
}

function fmtMoney(v: number): string {
  return `$${v.toFixed(2)}`;
}

function reportRows(result: BacktestResult): Array<{
  title: string;
  rows: Array<{ key: string; value: string }>;
}> {
  const { request, candles, trades, metrics, equityCurve } = result;
  const first = candles[0];
  const last = candles[candles.length - 1];

  const signals = result.visual?.signals ?? [];

  return [
    {
      title: "Metadata",
      rows: [
        { key: "Run Date", value: new Date().toISOString() },
        { key: "Symbol", value: request.symbol },
        { key: "Period", value: request.period },
        { key: "Interval", value: request.interval },
        { key: "Strategy", value: request.strategy },
        {
          key: "Data Range",
          value:
            first && last
              ? `${first.timestamp.toISOString().slice(0, 10)} -> ${last.timestamp.toISOString().slice(0, 10)}`
              : "n/a"
        },
        { key: "Candles", value: String(candles.length) },
        { key: "Signals", value: String(signals.length) }
      ]
    },
    {
      title: "Executive Summary",
      rows: [
        { key: "Initial Capital", value: fmtMoney(metrics.initialCapital) },
        { key: "Final Capital", value: fmtMoney(metrics.finalCapital) },
        { key: "Net Return", value: fmtPct(metrics.totalReturnPct) },
        { key: "CAGR", value: fmtPct(metrics.cagrPct) },
        { key: "Total Trades", value: String(metrics.totalTrades) },
        { key: "Win Rate", value: fmtPct(metrics.winRatePct) }
      ]
    },
    {
      title: "Risk Metrics",
      rows: [
        { key: "Max Drawdown", value: fmtPct(metrics.maxDrawdownPct) },
        {
          key: "Max DD Duration (candles)",
          value: String(metrics.maxDrawdownDurationCandles)
        },
        { key: "Volatility", value: fmtPct(metrics.volatilityPct) },
        { key: "Sharpe", value: fmtNum(metrics.sharpeRatio, 3) },
        { key: "Sortino", value: fmtNum(metrics.sortinoRatio, 3) },
        { key: "VaR 95%", value: fmtPct(metrics.varPct95) }
      ]
    },
    {
      title: "Return Metrics",
      rows: [
        { key: "Total Return", value: fmtPct(metrics.totalReturnPct) },
        { key: "CAGR", value: fmtPct(metrics.cagrPct) },
        {
          key: "Return/Drawdown",
          value: fmtNum(metrics.returnToDrawdown, 3)
        },
        {
          key: "Buy & Hold Return",
          value: fmtPct(metrics.buyAndHoldReturnPct)
        }
      ]
    },
    {
      title: "Trade Analysis",
      rows: [
        { key: "Total Trades", value: String(metrics.totalTrades) },
        { key: "Winning Trades", value: String(metrics.winningTrades) },
        { key: "Losing Trades", value: String(metrics.losingTrades) },
        { key: "Win Rate", value: fmtPct(metrics.winRatePct) },
        { key: "Avg Win", value: fmtPct(metrics.avgWinPct) },
        { key: "Avg Loss", value: fmtPct(metrics.avgLossPct) },
        { key: "Best Trade", value: fmtPct(metrics.bestTradePct) },
        { key: "Worst Trade", value: fmtPct(metrics.worstTradePct) },
        {
          key: "Max Consecutive Wins",
          value: String(metrics.maxConsecutiveWins)
        },
        {
          key: "Max Consecutive Losses",
          value: String(metrics.maxConsecutiveLosses)
        }
      ]
    },
    {
      title: "Edge Metrics",
      rows: [
        { key: "Profit Factor", value: fmtNum(metrics.profitFactor, 3) },
        { key: "Expectancy", value: fmtPct(metrics.expectancyPct, 3) },
        { key: "Payoff Ratio", value: fmtNum(metrics.payoffRatio, 3) },
        {
          key: "Kelly Criterion",
          value: fmtPct(metrics.kellyCriterionPct, 3)
        }
      ]
    },
    {
      title: "Cost Model",
      rows: [
        {
          key: "Commission Rate",
          value: fmtPct(metrics.commissionRatePct, 4)
        },
        {
          key: "Total Commission",
          value: fmtPct(metrics.totalCommissionPct, 4)
        }
      ]
    },
    {
      title: "Benchmark",
      rows: [
        {
          key: "Buy & Hold Return",
          value: fmtPct(metrics.buyAndHoldReturnPct)
        },
        {
          key: "Excess Return",
          value: fmtPct(metrics.totalReturnPct - metrics.buyAndHoldReturnPct)
        }
      ]
    },
    {
      title: "Consistency",
      rows: [
        { key: "Equity Points", value: String(equityCurve.length) },
        {
          key: "Signal Exits",
          value: String(trades.filter((trade) => trade.exitType === "signal").length)
        },
        {
          key: "Stop Loss Exits",
          value: String(trades.filter((trade) => trade.exitType === "stop-loss").length)
        },
        {
          key: "Take Profit Exits",
          value: String(trades.filter((trade) => trade.exitType === "take-profit").length)
        },
        {
          key: "End-of-Backtest Exits",
          value: String(
            trades.filter((trade) => trade.exitType === "end-of-backtest").length
          )
        }
      ]
    },
    {
      title: "Curves",
      rows: [
        { key: "Candlestick Curve", value: "Main chart" },
        { key: "Equity Curve", value: "Secondary chart" },
        {
          key: "Indicator Curves",
          value: String(result.visual?.indicatorSeries.length ?? 0)
        }
      ]
    },
    {
      title: "Strategy Score",
      rows: [
        {
          key: "Score",
          value: fmtNum(
            (Math.max(0, metrics.totalReturnPct) * 0.4 +
              Math.max(0, 100 - metrics.maxDrawdownPct) * 0.3 +
              metrics.winRatePct * 0.3),
            2
          )
        }
      ]
    }
  ];
}

function toHtml(result: BacktestResult): string {
  const candles = result.candles;
  const visual = result.visual;
  const signals = visual?.signals ?? [];
  const indicatorSeries = visual?.indicatorSeries ?? [];

  const x = candles.map((candle) => candle.timestamp.toISOString());
  const candleTimesMs = candles.map((candle) => candle.timestamp.getTime());
  const open = candles.map((candle) => candle.open);
  const high = candles.map((candle) => candle.high);
  const low = candles.map((candle) => candle.low);
  const close = candles.map((candle) => candle.close);

  const buySignals = signals.filter((signal) => signal.action === "buy");
  const sellSignals = signals.filter((signal) => signal.action === "sell");

  const signalY = (index: number, fallback?: number): number => {
    const candle = candles[index];
    if (!candle) {
      return fallback ?? 0;
    }
    return fallback ?? candle.close;
  };

  const buyTrace = {
    x: buySignals.map((signal) => x[signal.index]),
    y: buySignals.map((signal) => signalY(signal.index, signal.entryPrice)),
    mode: "markers",
    type: "scatter",
    name: "Buy",
    marker: {
      color: "#22c55e",
      symbol: "triangle-up",
      size: 11,
      line: { color: "#052e16", width: 1 }
    },
    hovertemplate: "BUY<extra></extra>"
  };

  const sellTrace = {
    x: sellSignals.map((signal) => x[signal.index]),
    y: sellSignals.map((signal) => signalY(signal.index, signal.entryPrice)),
    mode: "markers",
    type: "scatter",
    name: "Sell",
    marker: {
      color: "#ef4444",
      symbol: "triangle-down",
      size: 11,
      line: { color: "#450a0a", width: 1 }
    },
    hovertemplate: "SELL<extra></extra>"
  };

  const priceIndicators = indicatorSeries.filter((series) => series.panel === "price");
  const oscillatorIndicators = indicatorSeries.filter(
    (series) => series.panel === "oscillator"
  );

  const priceIndicatorTraces = priceIndicators.map((series) => {
    const isSwingHighSeries = series.key.includes("swing-high");
    const isSwingLowSeries = series.key.includes("swing-low");
    const isSwingSeries = isSwingHighSeries || isSwingLowSeries;

    return {
      x,
      y: series.values,
      mode: isSwingSeries ? "markers" : "lines",
      type: "scatter",
      name: series.label,
      ...(isSwingSeries
        ? {
            marker: {
              color: series.color ?? (isSwingHighSeries ? "#fb7185" : "#34d399"),
              symbol: isSwingHighSeries ? "diamond" : "diamond-open",
              size: 9,
              line: {
                color: "#0f172a",
                width: 1
              }
            }
          }
        : {
            line: {
              color: series.color ?? "#f59e0b",
              width: 1.6
            }
          })
    };
  });

  const stopLossBoxes: Array<{
    x0: string;
    x1: string;
    y0: number;
    y1: number;
    outcome: "win" | "loss" | "flat";
  }> = [];
  const takeProfitBoxes: Array<{
    x0: string;
    x1: string;
    y0: number;
    y1: number;
    outcome: "win" | "loss" | "flat";
  }> = [];
  const remainingTrades = [...result.trades];

  for (const signal of signals) {
    const entryPrice = signal.entryPrice;
    const stopLossPrice = signal.stopLossPrice;
    const takeProfitPrice = signal.takeProfitPrice;

    if (
      entryPrice === undefined ||
      stopLossPrice === undefined ||
      takeProfitPrice === undefined ||
      signal.index < 0 ||
      signal.index >= x.length
    ) {
      continue;
    }

    const startMs = candleTimesMs[signal.index];
    const x0 = x[signal.index];

    if (startMs === undefined || !x0) {
      continue;
    }

    const expectedSide = signal.entrySide ?? (signal.action === "buy" ? "long" : "short");
    const tradeIndex = remainingTrades.findIndex(
      (trade) =>
        trade.side === expectedSide &&
        trade.entryTime.getTime() === startMs &&
        Math.abs(trade.entryPrice - entryPrice) < 1e-4
    );

    if (tradeIndex < 0) {
      continue;
    }

    const [matchedTrade] = remainingTrades.splice(tradeIndex, 1);
    if (!matchedTrade) {
      continue;
    }

    const outcome: "win" | "loss" | "flat" =
      matchedTrade.returnPct > 0 ? "win" : matchedTrade.returnPct < 0 ? "loss" : "flat";

    let x1 = matchedTrade.exitTime.toISOString();
    if (matchedTrade.exitTime.getTime() <= startMs) {
      x1 = new Date(startMs + 1).toISOString();
    }

    const slY0 = Math.min(entryPrice, stopLossPrice);
    const slY1 = Math.max(entryPrice, stopLossPrice);
    const tpY0 = Math.min(entryPrice, takeProfitPrice);
    const tpY1 = Math.max(entryPrice, takeProfitPrice);

    if (Number.isFinite(slY0) && Number.isFinite(slY1) && slY1 > slY0) {
      stopLossBoxes.push({ x0, x1, y0: slY0, y1: slY1, outcome });
    }

    if (Number.isFinite(tpY0) && Number.isFinite(tpY1) && tpY1 > tpY0) {
      takeProfitBoxes.push({ x0, x1, y0: tpY0, y1: tpY1, outcome });
    }
  }

  const oscillatorTraces = oscillatorIndicators.map((series) => ({
    x,
    y: series.values,
    mode: "lines",
    type: "scatter",
    name: series.label,
    line: {
      color: series.color ?? "#22c55e",
      width: 1.4
    }
  }));

  const equityTrace = {
    x: result.equityCurve.map((point) => point.timestamp.toISOString()),
    y: result.equityCurve.map((point) => point.equity),
    mode: "lines",
    type: "scatter",
    name: "Equity",
    line: { color: "#06b6d4", width: 2.2 }
  };

  const sectionsHtml = reportRows(result)
    .map(
      (section) => `
        <section class="report-card">
          <h3>${section.title}</h3>
          <table>
            <tbody>
              ${section.rows
                .map(
                  (row) => `
                    <tr>
                      <td>${row.key}</td>
                      <td>${row.value}</td>
                    </tr>
                  `
                )
                .join("")}
            </tbody>
          </table>
        </section>
      `
    )
    .join("");

  const payload = {
    x,
    open,
    high,
    low,
    close,
    buyTrace,
    sellTrace,
    priceIndicatorTraces,
    stopLossBoxes,
    takeProfitBoxes,
    oscillatorTraces,
    equityTrace,
    hasOscillator: oscillatorTraces.length > 0
  };

  const payloadJson = JSON.stringify(payload).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Backtest Visual Report</title>
    <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"></script>
    <style>
      :root {
        --bg: #0b1220;
        --bg-soft: #111d32;
        --panel: #15243d;
        --text: #e5edf8;
        --muted: #99abc4;
        --accent: #f59e0b;
        --line: #243a5f;
      }

      * {
        box-sizing: border-box;
      }

      body {
        margin: 0;
        font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
        color: var(--text);
        background:
          radial-gradient(1200px 600px at 10% -10%, #1f2f4c 0%, transparent 60%),
          radial-gradient(1000px 500px at 100% 0%, #1d3e50 0%, transparent 55%),
          var(--bg);
      }

      .container {
        max-width: 1320px;
        margin: 0 auto;
        padding: 24px 16px 36px;
      }

      .hero {
        background: linear-gradient(135deg, rgba(245, 158, 11, 0.22), rgba(6, 182, 212, 0.18));
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 16px;
        padding: 20px;
        margin-bottom: 18px;
      }

      h1 {
        margin: 0 0 8px;
        font-family: "Space Grotesk", "Segoe UI", sans-serif;
        letter-spacing: 0.02em;
      }

      .subtitle {
        margin: 0;
        color: var(--muted);
      }

      .chart-card,
      .report-card {
        background: rgba(21, 36, 61, 0.88);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 14px;
        padding: 14px;
        margin-bottom: 14px;
      }

      #price-chart,
      #oscillator-chart,
      #equity-chart {
        width: 100%;
        height: 440px;
      }

      #oscillator-chart {
        height: 320px;
      }

      #equity-chart {
        height: 300px;
      }

      .section-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
        gap: 12px;
      }

      .report-card h3 {
        margin: 4px 0 12px;
        font-family: "Space Grotesk", "Segoe UI", sans-serif;
      }

      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 0.95rem;
      }

      td {
        border-bottom: 1px solid var(--line);
        padding: 8px 0;
      }

      td:first-child {
        color: var(--muted);
        width: 58%;
      }

      @media (max-width: 900px) {
        #price-chart,
        #oscillator-chart,
        #equity-chart {
          height: 320px;
        }
      }
    </style>
  </head>
  <body>
    <main class="container">
      <header class="hero">
        <h1>Backtest Visual Report</h1>
        <p class="subtitle">${result.request.symbol} · ${result.request.interval} · ${result.request.strategy}</p>
      </header>

      <section class="chart-card">
        <h2>Candles + Signals + Indicators</h2>
        <div id="price-chart"></div>
      </section>

      <section class="chart-card" id="oscillator-wrap">
        <h2>Oscillator Indicators</h2>
        <div id="oscillator-chart"></div>
      </section>

      <section class="chart-card">
        <h2>Equity Curve</h2>
        <div id="equity-chart"></div>
      </section>

      <section>
        <h2>Backtest Report (Sections)</h2>
        <div class="section-grid">
          ${sectionsHtml}
        </div>
      </section>
    </main>

    <script>
      const payload = ${payloadJson};

      const baseLayout = {
        paper_bgcolor: "#0f192b",
        plot_bgcolor: "#0f192b",
        font: { color: "#e5edf8" },
        margin: { l: 40, r: 16, t: 24, b: 40 },
        xaxis: {
          showgrid: true,
          gridcolor: "rgba(148, 163, 184, 0.12)",
          zeroline: false
        },
        yaxis: {
          showgrid: true,
          gridcolor: "rgba(148, 163, 184, 0.12)",
          zeroline: false
        },
        legend: {
          orientation: "h",
          y: 1.08
        }
      };

      const candleTrace = {
        x: payload.x,
        open: payload.open,
        high: payload.high,
        low: payload.low,
        close: payload.close,
        type: "candlestick",
        name: "Price",
        increasing: { line: { color: "#22c55e" } },
        decreasing: { line: { color: "#ef4444" } }
      };

      const stopLossLegendTrace = {
        x: [null],
        y: [null],
        mode: "markers",
        type: "scatter",
        name: "Stop Loss Box",
        marker: {
          color: "rgba(239, 68, 68, 0.35)",
          symbol: "square",
          size: 12,
          line: { color: "rgba(239, 68, 68, 0.85)", width: 1 }
        },
        hoverinfo: "skip"
      };

      const takeProfitLegendTrace = {
        x: [null],
        y: [null],
        mode: "markers",
        type: "scatter",
        name: "Take Profit Box",
        marker: {
          color: "rgba(34, 197, 94, 0.32)",
          symbol: "square",
          size: 12,
          line: { color: "rgba(34, 197, 94, 0.86)", width: 1 }
        },
        hoverinfo: "skip"
      };

      const stopLossShapes = payload.stopLossBoxes.map((box) => {
        const palette =
          box.outcome === "win"
            ? {
                fill: "rgba(34, 197, 94, 0.14)",
                stroke: "rgba(74, 222, 128, 0.95)"
              }
            : box.outcome === "loss"
              ? {
                  fill: "rgba(239, 68, 68, 0.2)",
                  stroke: "rgba(248, 113, 113, 0.95)"
                }
              : {
                  fill: "rgba(250, 204, 21, 0.16)",
                  stroke: "rgba(250, 204, 21, 0.9)"
                };

        return {
          type: "rect",
          xref: "x",
          yref: "y",
          x0: box.x0,
          x1: box.x1,
          y0: box.y0,
          y1: box.y1,
          fillcolor: palette.fill,
          line: {
            color: palette.stroke,
            width: 1,
            dash: "dot"
          },
          layer: "below"
        };
      });

      const takeProfitShapes = payload.takeProfitBoxes.map((box) => {
        const palette =
          box.outcome === "win"
            ? {
                fill: "rgba(34, 197, 94, 0.2)",
                stroke: "rgba(74, 222, 128, 0.98)"
              }
            : box.outcome === "loss"
              ? {
                  fill: "rgba(239, 68, 68, 0.14)",
                  stroke: "rgba(248, 113, 113, 0.95)"
                }
              : {
                  fill: "rgba(250, 204, 21, 0.14)",
                  stroke: "rgba(250, 204, 21, 0.9)"
                };

        return {
          type: "rect",
          xref: "x",
          yref: "y",
          x0: box.x0,
          x1: box.x1,
          y0: box.y0,
          y1: box.y1,
          fillcolor: palette.fill,
          line: {
            color: palette.stroke,
            width: 1
          },
          layer: "below"
        };
      });

      Plotly.newPlot(
        "price-chart",
        [
          candleTrace,
          ...payload.priceIndicatorTraces,
          payload.buyTrace,
          payload.sellTrace,
          stopLossLegendTrace,
          takeProfitLegendTrace
        ],
        {
          ...baseLayout,
          title: "Price Action",
          xaxis: { ...baseLayout.xaxis, rangeslider: { visible: false } },
          shapes: [...stopLossShapes, ...takeProfitShapes]
        },
        { responsive: true }
      );

      if (payload.hasOscillator) {
        Plotly.newPlot(
          "oscillator-chart",
          payload.oscillatorTraces,
          {
            ...baseLayout,
            title: "Oscillator",
            xaxis: { ...baseLayout.xaxis, rangeslider: { visible: false } }
          },
          { responsive: true }
        );
      } else {
        const wrap = document.getElementById("oscillator-wrap");
        if (wrap) {
          wrap.style.display = "none";
        }
      }

      Plotly.newPlot(
        "equity-chart",
        [payload.equityTrace],
        {
          ...baseLayout,
          title: "Equity",
          xaxis: { ...baseLayout.xaxis, rangeslider: { visible: false } }
        },
        { responsive: true }
      );
    </script>
  </body>
</html>`;
}

export async function generateGraphicReport(
  result: BacktestResult,
  outputPath?: string
): Promise<{ filePath: string; fileUrl: string }> {
  const reportsDir = resolve(process.cwd(), "reports");
  await mkdir(reportsDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const finalPath = outputPath
    ? resolve(outputPath)
    : join(reportsDir, `backtest-graphic-${timestamp}.html`);

  await writeFile(finalPath, toHtml(result), "utf-8");

  return {
    filePath: finalPath,
    fileUrl: pathToFileURL(finalPath).href
  };
}

export function openGraphicReport(filePath: string): void {
  const escapedPath = `"${filePath}"`;

  if (process.platform === "win32") {
    exec(`start "" ${escapedPath}`);
    return;
  }

  if (process.platform === "darwin") {
    exec(`open ${escapedPath}`);
    return;
  }

  exec(`xdg-open ${escapedPath}`);
}
