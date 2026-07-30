import { dispose, init, type Chart } from "klinecharts";
import { startTransition, useEffect, useRef, useState } from "react";
import { formatUnits } from "../../amount-utils.mjs";
import { useMemeCandles } from "../hooks/useMarketQueries";
import type { MemeLaunch, MemeMarketStatsResponse } from "../types";

const intervals = ["1m", "5m", "15m", "1h", "4h", "1d"];

function numericUnits(value: string, decimals: number) {
  return Number(formatUnits(value, decimals));
}

export function MemeCurveChart({
  apiBase,
  launch,
  stats,
}: {
  apiBase: string;
  launch: MemeLaunch;
  stats?: MemeMarketStatsResponse;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const [interval, setInterval] = useState("5m");
  const candles = useMemeCandles(apiBase, launch.launchId, interval);

  useEffect(() => {
    if (!hostRef.current) return;
    const chart = init(hostRef.current, {
      decimalFoldThreshold: 10,
      styles: {
        grid: { horizontal: { color: "#202627" }, vertical: { color: "#202627" } },
        candle: { bar: { upColor: "#34d6a0", downColor: "#ff647c", noChangeColor: "#7f8a8c" } },
        xAxis: { axisLine: { color: "#2b3132" }, tickText: { color: "#7f8a8c" } },
        yAxis: { axisLine: { color: "#2b3132" }, tickText: { color: "#7f8a8c" } },
      },
    });
    if (!chart) return;
    chartRef.current = chart;
    chart.createIndicator("MA", false, { id: "candle_pane" });
    chart.createIndicator("VOL");
    const resize = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => chart.resize());
    resize?.observe(hostRef.current);
    return () => {
      resize?.disconnect();
      dispose(chart);
      chartRef.current = null;
    };
  }, [launch.launchId]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !candles.data) return;
    chart.setPriceVolumePrecision(8, Math.min(launch.decimals, 8));
    chart.applyNewData(candles.data.candles.map((candle) => ({
      timestamp: Number(candle.startTime),
      open: numericUnits(candle.open, candles.data.priceDecimals),
      high: numericUnits(candle.high, candles.data.priceDecimals),
      low: numericUnits(candle.low, candles.data.priceDecimals),
      close: numericUnits(candle.close, candles.data.priceDecimals),
      volume: numericUnits(candle.baseVolume, launch.decimals),
      turnover: numericUnits(candle.quoteVolume, 8),
    })));
  }, [candles.data, launch.decimals]);

  return <section className="meme-curve-chart" aria-label="Curve price and volume chart">
    <div className="meme-chart-header">
      <div className="meme-chart-title">
        <span className="meme-eyebrow">CURVE MARKET</span>
        <h3>{launch.symbol} / APT</h3>
        <small>{stats?.priceSource === "last_trade" ? "Last execution" : "Curve spot"} · Candles + MA / VOL</small>
      </div>
      <button className="chart-latest" type="button" onClick={() => chartRef.current?.scrollToRealTime(220)}>Latest</button>
      <div className="timeframe-tabs meme-timeframe-tabs" role="tablist" aria-label="Curve chart interval">
        {intervals.map((value) => <button
          className={interval === value ? "active" : ""}
          key={value}
          type="button"
          role="tab"
          aria-selected={interval === value}
          onClick={() => startTransition(() => setInterval(value))}
        >{value}</button>)}
      </div>
    </div>
    <div className="meme-chart-stage">
      <div ref={hostRef} className="meme-kline-chart" role="img" aria-label={`${launch.symbol} and APT curve candlestick chart`} />
      {!candles.isPending && (candles.data?.candles.length ?? 0) === 0 && <div className="meme-chart-empty"><strong>No curve candles yet</strong><span>The first curve execution starts the OHLCV history.</span></div>}
      {candles.isFetching && candles.data && <span className="panel-sync">Updating</span>}
      {candles.error instanceof Error && <span className="meme-chart-error">Chart unavailable: {candles.error.message}</span>}
    </div>
  </section>;
}
