/* Rosa: add techs' job notes from the Daily Tech Tool to the work order in ServiceMonster.

   Keith (Dec 17, 2026): every note a tech sends Rosa about a job goes on that job's work order,
   in BOTH the job's Admin Note (internal) and the work order's Note, so it's on file later.

   Usage:
     NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt \
       node tools/rosa/sm-notes.mjs notes.json [--write]
   notes.json: [{id, jobID, orderNumber?, tech, at (ISO), text}]
   Without --write it only shows what it would add. Prints JSON: one result per note
   {id, ok, wo, added: [...], skipped?, error?}.

   Only ever APPENDS a line; never removes or rewrites what is already in either note.
   A note whose line is already there is skipped (safe to run twice).
   The ServiceMonster login is injected by the network proxy (api.servicemonster.net).
   Elsewhere, set SM_API_TOKEN to base64("username:password"). */
import { readFileSync } from 'fs';

const SM = 'https://api.servicemonster.net/v1';
const AUTH = 'Basic ' + (process.env.SM_API_TOKEN || 'proxy-injected');
const write = process.argv.includes('--write');
const notes = JSON.parse(readFileSync(process.argv[2], 'utf8'));

async function sm(path, init = {}) {
  const res = await fetch(SM + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: AUTH } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${path} -> ${res.status}: ${text.slice(0, 200)}`);
  try { return JSON.parse(text); } catch { return text; }
}
const when = iso => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Edmonton', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/\./g, '');
const clean = s => String(s || '').replace(/\r/g, '').replace(/\s+\n/g, '\n').trim().slice(0, 2000);
const append = (old, line) => (old && String(old).trim() ? String(old).replace(/\s+$/, '') + '\n\n' : '') + line;

const out = [];
for (const n of notes) {
  const r = { id: n.id, ok: false, wo: n.orderNumber || '', added: [] };
  try {
    if (!n.jobID || !clean(n.text)) throw new Error('no job or no text');
    const line = `Tech note (${n.tech || 'tech'}, ${when(n.at)}): ${clean(n.text)}`;
    const job = await sm(`/jobs/${encodeURIComponent(n.jobID)}`);
    if (!job || !job.orderID) throw new Error('job not found in ServiceMonster');
    const order = await sm(`/orders/${encodeURIComponent(job.orderID)}`);
    r.wo = String(order.orderNumber || r.wo);
    if (n.orderNumber && String(order.orderNumber) !== String(n.orderNumber)) throw new Error(`job is on WO ${order.orderNumber}, note says WO ${n.orderNumber}`);
    const has = s => String(s || '').includes(line);
    if (!has(job.adminNote)) { if (write) await sm(`/jobs/${job.jobID || n.jobID}`, { method: 'PATCH', body: JSON.stringify({ adminNote: append(job.adminNote, line) }) }); r.added.push('job admin note'); }
    if (!has(order.note)) { if (write) await sm(`/orders/${job.orderID}`, { method: 'PATCH', body: JSON.stringify({ note: append(order.note, line) }) }); r.added.push('work order note'); }
    if (!r.added.length) r.skipped = 'already on the work order';
    if (write) {   // read back: both notes must now carry the line
      const j2 = await sm(`/jobs/${job.jobID || n.jobID}`), o2 = await sm(`/orders/${job.orderID}`);
      if (!has(j2.adminNote) || !has(o2.note)) throw new Error('saved, but the line is not in both notes on read-back');
    }
    r.ok = true; r.line = line;
  } catch (e) { r.error = String(e.message || e); }
  out.push(r);
}
console.log(JSON.stringify({ write, results: out }, null, 1));
