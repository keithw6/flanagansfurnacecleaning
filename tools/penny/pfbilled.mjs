/* Profit First "billed" numbers: what was invoiced this month, how much of it is paid, how much is still to come.
     NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node tools/penny/pfbilled.mjs [--date=YYYY-MM-DD] [--start=YYYY-MM-DD] [--out=FILE]
   Reads ServiceMonster only. Prints (and with --out writes to FILE) the JSON for penny/pfbilled:
     {from, to, total, count, collected, owed, groups: [{name, count, billed, owed, who?}], note, builtAt}
   Billed = invoices (orderType Invoice, or any Jayman order) whose Date Completed is from the 1st of the
   month (or --start, the Profit First start date, if later) to --date, GST included.
   Collected = billed minus balance due. Profit First itself still runs on deposits (money collected). */
import { writeFileSync } from 'fs';
const AUTH = 'Basic ' + (process.env.SM_API_TOKEN || 'proxy-injected');
const arg = k => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');
async function sm(p) {
  const r = await fetch('https://api.servicemonster.net/v1' + p, { headers: { Authorization: AUTH } });
  const t = await r.text();
  if (!r.ok) throw new Error(`GET ${p} -> ${r.status}: ${t.slice(0, 200)}`);
  return JSON.parse(t);
}
async function all(p) {
  const out = [];
  for (let i = 0; i < 40; i++) {
    const r = await sm(`${p}&pageSize=500&pageIndex=${i}`);
    const items = r.items || [];
    out.push(...items);
    if (!items.length || out.length >= (r.count || 0)) break;
  }
  return out;
}
const JAYMAN = '1b833231-89e7-11e7-8c1a-fec578518208';
const r2 = n => Math.round(n * 100) / 100, num = v => Number(v) || 0;
const iso = d => !d ? '' : /^\d{4}-/.test(d) ? d.slice(0, 10) : (([m, dd, y]) => `${y}-${m.padStart(2, '0')}-${dd.padStart(2, '0')}`)(d.split(' ')[0].split('/'));
const us = s => { const [y, m, d] = s.split('-'); return `${m}/${d}/${y}`; };
const date = arg('date') || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' });
const start = arg('start');
const from = start && start > date.slice(0, 8) + '01' && start <= date ? start : date.slice(0, 8) + '01';
const prev = new Date(Date.parse(from + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
const F = 'fields=orderNumber,orderID,accountID,accountName,grandTotal,balanceDue,orderType,dateCompleted';
const orders = (await all(`/orders?wField=dateCompleted&wOperator=gt&wValue=${us(prev)}&${F}`))
  .map(o => ({ ...o, day: iso(o.dateCompleted), grandTotal: num(o.grandTotal), balanceDue: num(o.balanceDue) }))
  .filter(o => o.day >= from && o.day <= date && o.orderType !== 'Voided' && (o.orderType === 'Invoice' || o.accountID === JAYMAN));
const sum = (a, k) => r2(a.reduce((s, o) => s + o[k], 0));
const who = a => {
  const m = {};
  a.forEach(o => { const n = (o.accountName || '?').trim(); m[n] = r2((m[n] || 0) + o.balanceDue); });
  const e = Object.entries(m).sort((x, y) => y[1] - x[1]);
  return e.slice(0, 6).map(([n, v]) => `${n} $${v.toFixed(2)}`).join(', ') + (e.length > 6 ? ', and others' : '');
};
const jay = orders.filter(o => o.accountID === JAYMAN);
const owing = orders.filter(o => o.accountID !== JAYMAN && o.balanceDue > 0.004);
const paid = orders.filter(o => o.accountID !== JAYMAN && o.balanceDue <= 0.004);
const groups = [];
if (jay.length) groups.push({ name: 'Jayman (paid on their terms)', count: jay.length, billed: sum(jay, 'grandTotal'), owed: sum(jay, 'balanceDue') });
if (owing.length) groups.push({ name: 'Others, billed and not paid yet', count: owing.length, billed: sum(owing, 'grandTotal'), owed: sum(owing, 'balanceDue'), who: who(owing) });
if (paid.length) groups.push({ name: 'Paid in full', count: paid.length, billed: sum(paid, 'grandTotal'), owed: 0 });
const total = sum(orders, 'grandTotal'), owed = sum(orders, 'balanceDue');
const out = {
  from, to: date, total, count: orders.length, collected: r2(total - owed), owed, groups,
  note: `From ServiceMonster invoices dated ${from} to ${date} (GST included). Money paid this month for earlier invoices is in Collected but not here.`,
  builtAt: new Date().toISOString(),
};
const file = arg('out');
if (file) writeFileSync(file, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
