/* Rosa: rearrange a day when jobs aren't ready. Reads ServiceMonster; changes a job's time only
   with --approved, and only into a slot that is free on BOTH routes (one truck works New Home and
   Edmonton Residential). Never deletes or cancels anything.
     NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node tools/rosa/move-job.mjs <command>
   day <YYYY-MM-DD>                          -> the day's calendar: route, time, kind, customer/address, job id
   check <jobID> <YYYY-MM-DD> <HH:MM>        -> is that time free for this job? (keeps the job's length)
   move <jobID> <YYYY-MM-DD> <HH:MM> --approved
                                             -> re-checks, then moves the job, then reads it back
   Warranty calls (TIMED) never move unless Keith's order names them. */
const SM = 'https://api.servicemonster.net/v1';
const AUTH = 'Basic ' + (process.env.SM_API_TOKEN || 'proxy-injected');
const NEW_HOME = '9fb1dbd4-3227-11ed-8205-8d92ba0c912a', RESIDENTIAL = 'ff14fbca-dc45-11e3-b8c3-d9b28ac835cd';
const MAX_NEW_HOME = 4;
async function sm(path, init = {}) {
  const res = await fetch(SM + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: AUTH } });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { return text; }
}
const list = d => (Array.isArray(d) ? d : d.items || []);
const min = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// ServiceMonster gives "12/15/2026 8:30 AM" on /jobs and ISO on /scheduling: make both "2026-12-15T08:30"
function iso(v) {
  const s = String(v || ''), m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?/i);
  if (!m) return s.slice(0, 16);
  let h = +m[4]; if (m[6]) { const pm = /p/i.test(m[6]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}T${String(h).padStart(2, '0')}:${m[5]}`;
}
const clock = s => iso(s).slice(11, 16);
const routeName = id => id === NEW_HOME ? 'New Home' : id === RESIDENTIAL ? 'Residential' : 'other';

async function day(date) {
  const d = await sm(`/scheduling?startDate=${date}&endDate=${date}&getJobColor=false`);
  return list(d).filter(i => !/cancel/i.test(i.status || '') && String(i.startDateTime || '').slice(0, 10) === date)
    .map(i => ({ id: i.itemID, type: i.itemType, route: routeName(i.routeID), routeID: i.routeID, start: clock(i.startDateTime), end: clock(i.endDateTime),
      who: i.accountName || i.subject || '', address: [i.address1, i.city].filter(Boolean).join(', '), status: i.status || '', subject: i.subject || '',
      timed: /warrant|timed/i.test(`${i.subject || ''} ${i.note || ''}`), accountID: i.accountID || '' }))
    .sort((a, b) => a.start.localeCompare(b.start));
}
async function named(items) {
  const names = {};
  for (const i of items) if (i.accountID && !names[i.accountID]) { try { names[i.accountID] = (await sm(`/accounts/${i.accountID}?fields=accountName`)).accountName || ''; } catch (e) { names[i.accountID] = ''; } }
  return items.map(i => ({ ...i, who: i.who || names[i.accountID] || '' }));
}
async function check(jobID, date, time) {
  const job = await sm(`/jobs/${jobID}`);
  const st = iso(job.estDateTimeStart), en = iso(job.estDateTimeEnd);
  const len = Math.max(30, Math.round((Date.parse(en + ':00Z') - Date.parse(st + ':00Z')) / 60000)) || 120;
  const a = min(time), b = a + len;
  const items = (await day(date)).filter(i => i.id !== jobID && (i.routeID === NEW_HOME || i.routeID === RESIDENTIAL));
  const clash = items.filter(i => min(i.start) < b && min(i.end) > a);
  const isNewHome = job.routeID === NEW_HOME;
  const nh = items.filter(i => i.routeID === NEW_HOME && i.type === 'Job').length;
  const why = clash.length ? `clashes with ${clash.map(c => `${c.start}-${c.end} ${c.route} ${c.who || c.subject}`).join('; ')}`
    : isNewHome && st.slice(0, 10) !== date && nh >= MAX_NEW_HOME ? `${date} already has ${nh} New Home calls (max ${MAX_NEW_HOME})` : '';
  return { ok: !why, why, job: { id: jobID, from: `${st.slice(0, 10)} ${st.slice(11)}-${en.slice(11)}`, route: routeName(job.routeID), minutes: len },
    to: `${date} ${time}-${hhmm(b)}` };
}
const [cmd, ...args] = process.argv.slice(2);
const approved = process.argv.includes('--approved');
if (cmd === 'day' && args[0]) console.log(JSON.stringify(await named(await day(args[0])), null, 1));
else if (cmd === 'check' && args[2]) console.log(JSON.stringify(await check(args[0], args[1], args[2]), null, 1));
else if (cmd === 'move' && args[2]) {
  const c = await check(args[0], args[1], args[2]);
  if (!c.ok) { console.log(JSON.stringify({ moved: false, ...c }, null, 1)); process.exit(2); }
  if (!approved) { console.log(JSON.stringify({ moved: false, wouldMove: c, note: 'add --approved to move it' }, null, 1)); process.exit(0); }
  const end = hhmm(min(args[2]) + c.job.minutes);
  await sm(`/jobs/${args[0]}`, { method: 'PATCH', body: JSON.stringify({ estDateTimeStart: `${args[1]}T${args[2]}:00`, estDateTimeEnd: `${args[1]}T${end}:00` }) });
  const back = await sm(`/jobs/${args[0]}`);
  const bs = iso(back.estDateTimeStart), be = iso(back.estDateTimeEnd);
  console.log(JSON.stringify({ moved: bs === `${args[1]}T${args[2]}`, from: c.job.from, now: `${bs.slice(0, 10)} ${bs.slice(11)}-${be.slice(11)}` }, null, 1));
} else { console.log('usage: day <date> | check <jobID> <date> <HH:MM> | move <jobID> <date> <HH:MM> --approved'); process.exit(1); }
