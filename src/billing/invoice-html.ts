import type { schema } from "@/db";
import { esc } from "@/sites/escape";
import { formatMoney } from "./catalog";

type Invoice = typeof schema.invoices.$inferSelect;
const TITLES = { purchase: "Tax invoice", credit_note: "Credit note", client: "Invoice" };

/** Print-ready page. The browser's own print dialog turns it into a PDF. */
export function invoiceHtml(i: Invoice) {
  const m = (v: number) => esc(formatMoney(v, i.currency));
  const party = (label: string, p: Invoice["seller"]) => `<section><h2>${label}</h2><p><strong>${esc(p.name)}</strong></p>
    ${[p.address, [p.state, p.country].filter(Boolean).join(", "), p.email].filter(Boolean).map((x) => `<p>${esc(x!)}</p>`).join("")}
    ${p.taxId ? `<p>Tax ID ${esc(p.taxId)}</p>` : ""}</section>`;
  const net = i.lines.reduce((a, l) => a + l.amountMinor, 0);
  const title = i.kind === "purchase" && !i.seller.taxId ? "Invoice" : TITLES[i.kind];
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(title)} ${esc(i.number)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;color:#13203a;max-width:760px;margin:48px auto;padding:0 24px}
header{display:flex;justify-content:space-between;align-items:end;border-bottom:3px solid #1b3fa0;padding-bottom:16px}
h1{margin:0;font-size:30px}h2{font-size:14px;margin:0 0 4px;color:#53607a}p{margin:0}
.parties{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin:28px 0}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th{text-align:left;color:#53607a;font-weight:500}
th,td{padding:10px 0;border-bottom:1px solid #d9dfeb}th:not(:first-child),td:not(:first-child){text-align:right}
tfoot td{border:0;padding:6px 0}tfoot tr:last-child td{font-weight:700;font-size:19px;border-top:2px solid #13203a;padding-top:10px}
button{margin-top:28px;font:inherit;padding:9px 16px;border:0;border-radius:4px;background:#1b3fa0;color:#fff;cursor:pointer}@media print{button{display:none}}
</style>
<header><h1>${esc(title)}</h1><div><p><strong>${esc(i.number)}</strong></p><p>${i.createdAt.toLocaleDateString("en-IN", { dateStyle: "long" })}</p></div></header>
<div class="parties">${party("From", i.seller)}${party("Billed to", i.buyer)}</div>
<table><thead><tr><th>Item</th><th>Quantity</th><th>Rate</th><th>Amount</th></tr></thead>
<tbody>${i.lines.map((l) => `<tr><td>${esc(l.description)}</td><td>${l.quantity}</td><td>${m(l.unitMinor)}</td><td>${m(l.amountMinor)}</td></tr>`).join("")}</tbody>
<tfoot><tr><td colspan="3">Subtotal</td><td>${m(net)}</td></tr>
${i.taxes.map((t) => `<tr><td colspan="3">${esc(t.label)}</td><td>${m(t.amountMinor)}</td></tr>`).join("")}
<tr><td colspan="3">Total</td><td>${m(i.totalMinor)}</td></tr></tfoot></table>
${i.note ? `<p style="margin-top:20px">${esc(i.note)}</p>` : ""}
<button onclick="print()">Print or save as PDF</button></html>`;
}
