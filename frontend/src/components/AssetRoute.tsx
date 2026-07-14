import { shortAddress, tokenMark } from "../lib/format";

interface Asset { symbol: string; address: string; decimals: number }

export function AssetRoute({ heading, input, output, inputCaption, inputValue, outputCaption, outputValue, outputNote }: {
  heading: string;
  input: Asset;
  output: Asset;
  inputCaption: string;
  inputValue: string;
  outputCaption: string;
  outputValue: string;
  outputNote?: string;
}) {
  return <section className="swap-route" aria-label="Trade assets">
    <div className="swap-route-heading"><span>Trade route</span><strong>{heading}</strong></div>
    <div className="swap-route-asset sell-asset"><span className="asset-token-mark">{tokenMark(input.symbol)}</span><div className="route-identity"><span>Sell token</span><strong>{input.symbol}</strong><small>{input.decimals} decimals · {shortAddress(input.address)}</small></div><div className="route-value"><span>{inputCaption}</span><strong>{inputValue || "-"} {input.symbol}</strong></div></div>
    <div className="swap-route-divider"><span>↓</span></div>
    <div className="swap-route-asset buy-asset"><span className="asset-token-mark">{tokenMark(output.symbol)}</span><div className="route-identity"><span>Buy token</span><strong>{output.symbol}</strong><small>{output.decimals} decimals · {shortAddress(output.address)}</small></div><div className="route-value receive-value"><span>{outputCaption}</span><strong>{outputValue || "-"} {output.symbol}</strong>{outputNote && <small>{outputNote}</small>}</div></div>
  </section>;
}
