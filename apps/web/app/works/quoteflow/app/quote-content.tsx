import { money, type Snapshot } from "./types";
export function QuoteContent({ snapshot: s, internal = false }: { snapshot: Snapshot; internal?: boolean }) {
  const sections = [...new Set(s.items.map((i) => i.section))];
  return <>
    <div className="qf-sections">{sections.map((section) => <section key={section}><h3>{section}</h3>{s.items.filter((i) => i.section === section).map((item, index) => <div className="qf-line" key={`${item.catalog_id}-${index}`}><div><strong>{item.name}</strong><p>{item.description}</p><small>{item.quantity} {item.unit} × {money(item.unit_price)}{item.discount > 0 && ` · 折扣 ${money(item.discount)}`}</small></div><strong className="qf-number">{money(item.subtotal)}</strong></div>)}</section>)}</div>
    <div className="qf-totals"><div><span>未稅小計</span><span>{money(s.subtotal)}</span></div><div><span>稅額</span><span>{money(s.tax)}</span></div><div className="qf-grand"><span>含稅總價</span><strong>{money(s.total)}</strong></div></div>
    {internal && s.total_cost !== undefined && <details className="qf-disclosure"><summary>成本與毛利 <span>{s.margin_percent}%</span></summary><div className="qf-metrics"><div><small>成本</small><strong>{money(s.total_cost)}</strong></div><div><small>未稅售價</small><strong>{money(s.subtotal)}</strong></div><div><small>毛利</small><strong>{money(s.margin ?? 0)}</strong></div></div></details>}
    <div className="qf-terms"><h4>付款條件</h4><p>{s.payment_terms}</p>{s.notes && <><h4>備註</h4><p>{s.notes}</p></>}</div>
  </>;
}
