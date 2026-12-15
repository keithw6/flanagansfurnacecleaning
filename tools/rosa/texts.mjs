/* Rosa's reminder texts, sent through the Home Pros Twilio line (587-402-6304).
     NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node tools/rosa/texts.mjs FILE [--out=RESULTS]
   FILE is the arcade's rosa/texts doc. Sends ONLY items with status "approved" (Keith ticked them
   and pressed Send on Rosa's desk), never one whose WO and date are already in `sent`, and only
   between 8 AM and 8 PM Alberta time. The Twilio login is injected by the network proxy (it is
   never in this repo). Writes RESULTS (default rosa-out/texts-result.json):
     { at, results: [{wo, date, name, to, ok, sid?, status?, error?}] }  */
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
const FROM = '+15874026304';
const AUTH = 'Basic ' + Buffer.from('proxy:injected').toString('base64');
const file = process.argv[2];
const out = (process.argv.find(a => a.startsWith('--out=')) || '--out=rosa-out/texts-result.json').slice(6);
if (!file) { console.error('usage: texts.mjs rosa-texts.json [--out=FILE]'); process.exit(2); }
const doc = JSON.parse(readFileSync(file, 'utf8'));
const hour = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
if (hour < 8 || hour >= 20) { console.error(`It's ${hour}:00 in Alberta: texts only go out 8 AM to 8 PM. Nothing sent.`); process.exit(3); }
const done = new Set((doc.sent || []).filter(x => x.ok).map(x => `${x.wo}|${x.date}`));
async function tw(path, body) {
  const r = await fetch('https://api.twilio.com/2010-04-01' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: AUTH, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, body: body ? new URLSearchParams(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status} ${j.code || ''} ${j.message || ''}`.trim());
  return j;
}
const acct = (await tw('/Accounts.json')).accounts[0].sid;
const results = [];
for (const t of (doc.items || []).filter(x => x.status === 'approved')) {
  const key = `${t.wo}|${t.date}`;
  if (done.has(key)) { results.push({ wo: t.wo, date: t.date, name: t.name, to: t.to, ok: false, error: 'already texted' }); continue; }
  if (!/^\+1\d{10}$/.test(t.to || '') || !String(t.text || '').trim()) { results.push({ wo: t.wo, date: t.date, name: t.name, to: t.to, ok: false, error: 'bad number or empty text' }); continue; }
  try {
    const m = await tw(`/Accounts/${acct}/Messages.json`, { To: t.to, From: FROM, Body: String(t.text).slice(0, 640) });
    results.push({ wo: t.wo, date: t.date, name: t.name, to: t.to, ok: true, sid: m.sid, status: m.status });
    done.add(key);
  } catch (e) { results.push({ wo: t.wo, date: t.date, name: t.name, to: t.to, ok: false, error: String(e.message || e).slice(0, 200) }); }
}
// a few seconds later, pick up delivery failures (landline, bad number)
await new Promise(r => setTimeout(r, 8000));
for (const r of results.filter(x => x.ok)) {
  try { const m = await tw(`/Accounts/${acct}/Messages/${r.sid}.json`); r.status = m.status; if (['failed', 'undelivered'].includes(m.status)) { r.ok = false; r.error = `not delivered (${m.error_code || m.status}${m.error_code === 30006 ? ': landline' : ''})`; } } catch (e) { }
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), results }, null, 1));
for (const r of results) console.log(`${r.ok ? 'SENT' : 'FAIL'}  WO ${r.wo}  ${r.to}  ${r.name}${r.error ? ': ' + r.error : ''}`);
console.log('wrote', out);
