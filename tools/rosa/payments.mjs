/* Rosa's payment reminders: homeowners whose invoice still shows a balance in ServiceMonster,
   for a friendly "your payment hasn't come in yet" email that Keith reviews and sends.
     NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node tools/rosa/payments.mjs
       [--commercial=FILE (penny/accounts)] [--marks=FILE (penny/marks)] [--history=FILE (rosa/payreminders)]
       [--date=YYYY-MM-DD (today)] [--out=DIR (./rosa-out)]
   Reads ServiceMonster only. Writes DIR/payments.json:
     { date, send: [...], call: [...], old: [...], skipped: [{wo, name, reason}] }
   send  one row per customer: {accountID, name, firstName, email, invoices: [{wo, done, total, balance}],
         balance, reminder: 1|2|3}: draft a reminder.
   call  no email, or already reminded 3 times: Keith calls them.
   old   over 60 days: listed for Keith to decide, never emailed automatically.
   Keith's rules: homeowners only (not Jayman, not commercial accounts on billing). First
   reminder 3 days after the job, then every 7 days while it's unpaid, up to 3.
   Jobs Keith marked "paid on site" are skipped (the payment just isn't entered yet).
   Keith's rule: never frustrate a customer who has paid. Every invoice on the send list is
   re-read on its own from ServiceMonster (balance and payments) right before it's listed, and
   paidNow lists customers who were drafted earlier but have paid since, so that draft is deleted. */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import '../home-pros-arcade/js/config.js';
import '../home-pros-arcade/js/schedule.js';
const CFG = globalThis.HP_CONFIG, O = CFG.office;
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
  for (let i = 0; i < 100; i++) {
    const r = await sm(`${p}&pageSize=500&pageIndex=${i}`);
    const items = r.items || [];
    out.push(...items);
    if (!items.length || out.length >= (r.count || 0)) break;
  }
  return out;
}
const read = f => f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
const yes = v => v === true || String(v).toLowerCase() === 'true';
const r2 = n => Math.round(n * 100) / 100;
const num = v => Number(v) || 0;
const FIRST_AFTER = 3, EVERY = 7, MAX = 3, OLD = 60;

const today = arg('date') || globalThis.HP_SCHEDULE.localNow(CFG.business.timeZone).slice(0, 10);
const jayman = new Set(O.jaymanAccounts);
const accts = read(arg('commercial')) || {};
const commercialIds = new Set((Array.isArray(accts) ? accts : accts.commercial || []).map(c => c.accountID));
const notCommercialIds = new Set((Array.isArray(accts) ? [] : accts.notCommercial || []).map(c => c.accountID));
const marks = (read(arg('marks')) || {}).jobs || {};
const hist = (read(arg('history')) || {}).sent || [];   // [{wo, accountID, at, n}]
const companyWord = /\b(inc|ltd|homes?|builders?|construction|management|property|properties|modular|heating|real estate|corp|group|developments?|services|condo|condominium|society|church|school|apartments?|hotel|motel|restaurant|clinic|centre|center|association|county|town|city of)\b/i;
const day = d => !d ? '' : /^\d{4}-/.test(d) ? d.slice(0, 10) : (([m, dd, y]) => `${y}-${m.padStart(2, '0')}-${dd.padStart(2, '0')}`)(d.split(' ')[0].split('/'));
const age = d => d ? Math.round((Date.parse(today) - Date.parse(d)) / 864e5) : null;

const F = 'fields=orderNumber,orderID,accountID,accountName,grandTotal,balanceDue,orderType,dateCompleted';
const owing = (await all(`/orders?wField=balanceDue&wOperator=gt&wValue=0&${F}`))
  .map(o => ({ wo: num(o.orderNumber), orderID: o.orderID, accountID: o.accountID, account: o.accountName || '', total: num(o.grandTotal), balance: num(o.balanceDue), type: o.orderType, done: day(o.dateCompleted) }))
  .filter(o => o.type === 'Invoice' && o.balance > 0.005 && o.accountID);

const send = [], call = [], old = [], skipped = [];
const byAcct = new Map();
for (const o of owing) {
  if (jayman.has(o.accountID)) continue;   // Jayman pays by cheque on its own schedule
  if ((marks[String(o.wo)] || {}).how === 'paid') { skipped.push({ wo: o.wo, name: o.account, reason: 'Keith marked it paid on site (payment not entered in ServiceMonster yet)' }); continue; }
  if (commercialIds.has(o.accountID)) { skipped.push({ wo: o.wo, name: o.account, reason: 'commercial account on billing' }); continue; }
  const a = age(o.done);
  if (a == null) { skipped.push({ wo: o.wo, name: o.account, reason: 'no completed date' }); continue; }
  if (a < FIRST_AFTER) { skipped.push({ wo: o.wo, name: o.account, reason: `done ${a} day(s) ago: first reminder after ${FIRST_AFTER} days` }); continue; }
  if (a > OLD) { old.push({ wo: o.wo, name: o.account, accountID: o.accountID, done: o.done, days: a, balance: o.balance }); continue; }
  if (!byAcct.has(o.accountID)) byAcct.set(o.accountID, []);
  byAcct.get(o.accountID).push(o);
}
// customers drafted before whose invoices are now paid in ServiceMonster: their draft must not go out
const owingWos = new Set(owing.map(o => String(o.wo)));
const paidNow = [];
for (const h of hist.filter(h => h.drafted && (Date.parse(today) - Date.parse(String(h.at).slice(0, 10))) / 864e5 <= 30)) {
  if (owingWos.has(String(h.wo)) || paidNow.some(p => String(p.wo) === String(h.wo))) continue;
  paidNow.push({ wo: h.wo, name: h.name || '', draftedAt: String(h.at).slice(0, 10) });
}
// double-check one invoice on its own: still an invoice, still a balance, and no payment recorded against the balance
async function stillOwing(o) {
  try {
    const f = await sm(`/orders/${o.orderID}?fields=orderNumber,orderType,grandTotal,balanceDue,voided`);
    if (yes(f.voided) || f.orderType !== 'Invoice') return { ok: false, why: 'no longer an open invoice' };
    const bal = num(f.balanceDue);
    if (bal <= 0.005) return { ok: false, why: 'shows paid in ServiceMonster now' };
    o.balance = bal; o.total = num(f.grandTotal) || o.total;
    return { ok: true };
  } catch (e) { return { ok: false, why: "couldn't re-check it in ServiceMonster (not emailed to be safe)" }; }
}
for (const [accountID, list] of byAcct) {
  let acc;
  try { acc = await sm(`/accounts/${accountID}?fields=accountName,firstName,lastName,companyName,commercial,doNotEmail,email,phone1,phone2`); }
  catch (e) { list.forEach(o => skipped.push({ wo: o.wo, name: o.account, reason: 'could not read the account' })); continue; }
  const name = acc.accountName || list[0].account;
  if (yes(acc.commercial)) { list.forEach(o => skipped.push({ wo: o.wo, name, reason: 'commercial in ServiceMonster' })); continue; }
  if (!notCommercialIds.has(accountID) && ((acc.companyName || '').trim() || companyWord.test(name))) { list.forEach(o => skipped.push({ wo: o.wo, name, reason: 'looks like a company: not emailed (homeowners only)' })); continue; }
  // reminder history: how many times, and when last, for these invoices
  const past = hist.filter(h => list.some(o => String(o.wo) === String(h.wo)));
  const n = past.reduce((m, h) => Math.max(m, num(h.n)), 0);
  const last = past.reduce((m, h) => (h.at || '') > m ? h.at : m, '');
  const invoices = list.sort((x, y) => x.done.localeCompare(y.done)).map(o => ({ wo: o.wo, done: o.done, total: r2(o.total), balance: r2(o.balance) }));
  const balance = r2(list.reduce((s, o) => s + o.balance, 0));
  const firstName = String(acc.firstName || '').trim() || (name.includes(',') ? name.split(',')[1].trim().split(' ')[0] : name.split(' ')[0]);
  const phone = acc.phone1 || acc.phone2 || '';
  if (last && age(last.slice(0, 10)) < EVERY) { list.forEach(o => skipped.push({ wo: o.wo, name, reason: `reminded ${last.slice(0, 10)}: next one after ${EVERY} days` })); continue; }
  if (n >= MAX) { call.push({ accountID, name, firstName, phone, invoices, balance, reason: `already reminded ${n} times by email` }); continue; }
  // re-check each invoice on its own right before listing it
  const checks = await Promise.all(list.map(stillOwing));
  checks.forEach((c, k) => { if (!c.ok) skipped.push({ wo: list[k].wo, name, reason: c.why }); });
  const live = list.filter((o, k) => checks[k].ok);
  if (!live.length) continue;
  if (live.length !== list.length) { invoices.splice(0, invoices.length, ...live.map(o => ({ wo: o.wo, done: o.done, total: r2(o.total), balance: r2(o.balance) }))); }
  else invoices.forEach((iv, k) => { iv.balance = r2(live.find(o => o.wo === iv.wo).balance); });
  const email = yes(acc.doNotEmail) ? '' : String(acc.email || '').split(/[;, ]+/).find(e => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e));
  if (!email) { call.push({ accountID, name, firstName, phone, invoices, balance, reason: yes(acc.doNotEmail) ? 'Do not email' : 'no email address' }); continue; }
  send.push({ accountID, name, firstName, lastName: String(acc.lastName || '').trim(), email, invoices, balance: r2(invoices.reduce((t, i) => t + i.balance, 0)), reminder: n + 1, checkedAt: new Date().toISOString() });
}
const out = arg('out') || 'rosa-out';
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'payments.json'), JSON.stringify({ date: today, send, call, old, skipped, paidNow }, null, 2));
const $ = n => '$' + n.toFixed(2);
console.log(`${today}: ${send.length} payment reminder(s) to draft, ${call.length} to call, ${old.length} over ${OLD} days (listed only), ${skipped.length} skipped`);
for (const r of send) console.log(`  DRAFT #${r.reminder}  ${r.name}  ${$(r.balance)}  WO ${r.invoices.map(i => i.wo).join(', ')}`);
for (const r of call) console.log(`  CALL  ${r.name}  ${r.phone}  ${$(r.balance)}  (${r.reason})`);
for (const r of paidNow) console.log(`  PAID SINCE DRAFT  WO ${r.wo}  ${r.name}  (drafted ${r.draftedAt}): delete that draft`);
for (const r of old) console.log(`  OLD   WO ${r.wo}  ${r.name}  ${r.days} days  ${$(r.balance)}`);
console.log(`wrote ${join(out, 'payments.json')}`);
