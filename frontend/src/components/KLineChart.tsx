import { dispose, init, type Chart } from "klinecharts";
import { startTransition, useEffect, useRef, useState } from "react";
import { marketChartPrecision, toKLineData } from "../../kline-utils.mjs";
import { useCandles } from "../hooks/useMarketQueries";
import type { Market } from "../types";

const intervals = ["1m", "5m", "10m", "30m", "1h", "1d"];

export function KLineChart({ apiBase, market }: { apiBase: string; market: Market }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const [interval, setInterval] = useState("5m");
  const candles = useCandles(apiBase, market.id, interval);

  useEffect(() => {
    if (!hostRef.current) return;
    const chart = init(hostRef.current, {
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
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(hostRef.current);
    return () => {
      resize.disconnect();
      dispose(chart);
      chartRef.current = null;
    };
  }, [market.id]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !candles.data) return;
    const precision = marketChartPrecision(market);
    chart.setPriceVolumePrecision(precision.price, precision.volume);
    chart.applyNewData(toKLineData(candles.data.candles, market));
  }, [candles.data, market]);

  return <section className="market-chart" aria-label="Price and volume chart">
    <div className="chart-header">
      <div className="chart-title"><h1>Market chart</h1><span className="chart-legend"><i />Candles + MA / VOL</span></div>
      <button className="chart-latest" type="button" onClick={() => chartRef.current?.scrollToRealTime(220)}>Latest</button>
      <div className="timeframe-tabs" role="tablist" aria-label="Chart interval">
        {intervals.map((value) => <button className={interval === value ? "active" : ""} key={value} type="button" role="tab" aria-selected={interval === value} onClick={() => startTransition(() => setInterval(value))}>{value}</button>)}
      </div>
    </div>
    <div className="chart-stage">
      <div ref={hostRef} className="market-kline-chart" role="img" aria-label={`${market.baseSymbol} and ${market.quoteSymbol} candlestick chart`} />
      {!candles.isPending && (candles.data?.candles.length ?? 0) === 0 && <p className="chart-empty">Waiting for trades</p>}
      {candles.isFetching && candles.data && <span className="panel-sync">Updating</span>}
    </div>
  </section>;
}
