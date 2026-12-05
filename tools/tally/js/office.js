/* Tally Office - the PC app. Takes in the day-report files the crew send from
   their phones, then works out timesheets with overtime, the expense ledger,
   job costing, and three reports: accountant, general manager and owner.
   Data lives in this browser: setup in localStorage, reports in IndexedDB. */
(function () {
  const db = T.db('tally-office', ['days', 'kv']);
  const LS = 'tally-office-setup';
  const $ = T.$, $$ = T.$$, esc = T.esc, money = T.money;
  const O = { setup: null, days: [], tab: 'inbox', from: '', to: '', preset: 'lastWeek', emp: '', status: 'all', report: 'owner', expCat: '', jobSort: 'date' };

  /* ---------------- setup & storage ---------------- */
  const loadSetup = () => {
    try { const s = JSON.parse(localStorage.getItem(LS)); if (s && s.kind === 'tally-setup') return mergeSetup(s); } catch (_) {}
    return T.DEFAULT_SETUP();
  };
  const mergeSetup = s => { const d = T.DEFAULT_SETUP(); return Object.assign(d, s, { company: Object.assign(d.company, s.company) }); };
  const saveSetup = () => { localStorage.setItem(LS, JSON.stringify(O.setup)); $('#coName').textContent = O.setup.company.name; };
  const empKey = r => r.employee.id || 'n:' + T.slug(r.employee.name).toLowerCase();
  const recKey = r => empKey(r) + '|' + r.date;
  const empFor = r => O.setup.employees.find(e => (r.employee.id && e.id === r.employee.id) || e.name.trim().toLowerCase() === (r.employee.name || '').trim().toLowerCase());
  const rateFor = r => T.num((empFor(r) || {}).payRate);
  const burden = () => 1 + T.num(O.setup.company.burdenPct) / 100;
  const tax = () => O.setup.company.taxLabel || 'Tax';

  async function init() {
    O.setup = loadSetup();
    O.days = await db.all('days');
    $('#coName').textContent = O.setup.company.name;
    $$('.tab').forEach(b => b.addEventListener('click', () => go(b.dataset.panel)));
    $('#preset').addEventListener('change', e => { O.preset = e.target.value; applyPreset(); render(); });
    ['from', 'to'].forEach(id => $('#' + id).addEventListener('change', e => { O[id] = e.target.value; O.preset = 'custom'; $('#preset').value = 'custom'; render(); }));
    $('#empFilter').addEventListener('change', e => { O.emp = e.target.value; render(); });
    $('#statusFilter').addEventListener('change', e => { O.status = e.target.value; render(); });
    $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
    $('#lightbox').addEventListener('click', () => $('#lightbox').classList.remove('on'));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); $('#lightbox').classList.remove('on'); } });
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    window.addEventListener('afterprint', () => $$('.panel').forEach(p => p.classList.remove('printing')));
    applyPreset();
    render();
  }

  function go(tab) {
    O.tab = tab;
    $$('.tab').forEach(b => b.setAttribute('aria-selected', b.dataset.panel === tab));
    $$('.panel').forEach(p => p.classList.toggle('on', p.id === 'panel-' + tab));
    render();
  }

  /* ---------------- date range ---------------- */
  function applyPreset() {
    const today = T.today(), c = O.setup.company, ws = T.weekStart(today, c.weekStart);
    const span = Math.max(1, T.num(c.payPeriodDays) || 14);
    const anchor = c.payPeriodAnchor || '2026-01-04';
    const diff = Math.floor((T.dateObj(today) - T.dateObj(anchor)) / 864e5);
    const ppStart = T.addDays(anchor, Math.floor(diff / span) * span);
    const d = T.dateObj(today);
    const all = O.days.map(x => x.report.date).sort();
    const p = {
      thisWeek: [ws, T.addDays(ws, 6)],
      lastWeek: [T.addDays(ws, -7), T.addDays(ws, -1)],
      payPeriod: [ppStart, T.addDays(ppStart, span - 1)],
      lastPayPeriod: [T.addDays(ppStart, -span), T.addDays(ppStart, -1)],
      thisMonth: [T.ymd(new Date(d.getFullYear(), d.getMonth(), 1)), T.ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0))],
      lastMonth: [T.ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), T.ymd(new Date(d.getFullYear(), d.getMonth(), 0))],
      ytd: [d.getFullYear() + '-01-01', today],
      all: [all[0] || today, all[all.length - 1] || today]
    }[O.preset];
    if (p) { O.from = p[0]; O.to = p[1]; }
    $('#from').value = O.from; $('#to').value = O.to; $('#preset').value = O.preset;
  }
  const inRange = () => O.days.filter(x => x.report.date >= O.from && x.report.date <= O.to
    && (!O.emp || empKey(x.report) === O.emp) && (O.status === 'all' || x.status === 'approved'))
    .sort((a, b) => a.report.date.localeCompare(b.report.date) || a.report.employee.name.localeCompare(b.report.employee.name));
  const rangeLabel = () => T.niceDate(O.from) + ' to ' + T.niceDate(O.to) + ', ' + O.from.slice(0, 4);

  /* ---------------- the numbers ---------------- */
  // Hours per employee with overtime. Overtime is worked out per week over every
  // stored day in that week (so a range that cuts a week still gets it right):
  // the greater of (hours over the daily limit, summed) and (hours over the weekly limit).
  function timesheets(recs) {
    const c = O.setup.company, dLim = T.num(c.otDaily) * 60, wLim = T.num(c.otWeekly) * 60;
    const byEmp = {};
    recs.forEach(x => { const k = empKey(x.report); (byEmp[k] = byEmp[k] || { key: k, name: x.report.employee.name, rate: rateFor(x.report), recs: [] }).recs.push(x); });
    Object.values(byEmp).forEach(E => {
      const weeks = {};
      E.recs.forEach(x => { const w = T.weekStart(x.report.date, c.weekStart); (weeks[w] = weeks[w] || []).push(x); });
      E.weeks = Object.keys(weeks).sort().map(w => {
        const wholeWeek = O.days.filter(y => empKey(y.report) === E.key && T.weekStart(y.report.date, c.weekStart) === w);
        const tot = wholeWeek.reduce((a, y) => a + T.dayMinutes(y.report), 0);
        const dailyOT = dLim ? wholeWeek.reduce((a, y) => a + Math.max(0, T.dayMinutes(y.report) - dLim), 0) : 0;
        const weeklyOT = wLim ? Math.max(0, tot - wLim) : 0;
        const otWeek = Math.max(dailyOT, weeklyOT);
        const inRangeMin = weeks[w].reduce((a, y) => a + T.dayMinutes(y.report), 0);
        const ot = tot ? Math.round(otWeek * inRangeMin / tot) : 0;          // share of the week's OT that falls in range
        return { week: w, days: weeks[w], minutes: inRangeMin, ot, reg: inRangeMin - ot, partial: wholeWeek.length !== weeks[w].length };
      });
      E.minutes = E.weeks.reduce((a, w) => a + w.minutes, 0);
      E.ot = E.weeks.reduce((a, w) => a + w.ot, 0);
      E.reg = E.minutes - E.ot;
      E.gross = T.round2(E.reg / 60 * E.rate + E.ot / 60 * E.rate * 1.5);
      E.cost = T.round2(E.gross * burden());
      E.km = E.recs.reduce((a, x) => a + T.km(x.report), 0);
      E.personalKm = E.recs.filter(x => /personal/i.test(x.report.vehicle.unit || '')).reduce((a, x) => a + T.km(x.report), 0);
      E.mileage = T.round2(E.personalKm * T.num(c.mileageRate));
      E.reimburse = T.round2(E.recs.reduce((a, x) => a + T.dayTotals(x.report).reimburse, 0));
      E.jobs = E.recs.reduce((a, x) => a + x.report.jobs.length, 0);
      E.jobMin = E.recs.reduce((a, x) => a + x.report.jobs.reduce((b, j) => b + T.jobMinutes(j), 0), 0);
    });
    return Object.values(byEmp).sort((a, b) => a.name.localeCompare(b.name));
  }

  function expenses(recs) {
    const rows = [];
    recs.forEach(x => x.report.receipts.forEach(r => {
      const job = x.report.jobs.find(j => j.id === r.jobId);
      rows.push({ rec: x, r, date: x.report.date, emp: x.report.employee.name, job, total: T.num(r.total), tax: T.num(r.tax), own: /own money|reimburse/i.test(r.paidWith || '') });
    }));
    return rows;
  }

  function jobs(recs) {
    const rows = [], cat = O.setup.parts;
    recs.forEach(x => x.report.jobs.forEach(j => {
      const mins = T.jobMinutes(j), rate = rateFor(x.report);
      const labour = T.round2(mins / 60 * rate * burden());
      const parts = T.round2(T.partsCost(j, cat));
      const jobRcpts = x.report.receipts.filter(r => r.jobId === j.id).reduce((a, r) => a + T.num(r.total) - T.num(r.tax), 0);
      const revenue = T.num(j.charge) || T.num((j.collected || {}).amount);
      const collected = T.num((j.collected || {}).amount);
      rows.push({ rec: x, j, date: x.report.date, emp: x.report.employee.name, mins, labour, parts, other: T.round2(jobRcpts), revenue, collected,
        owing: T.round2(Math.max(0, revenue - collected)), margin: T.round2(revenue - labour - parts - jobRcpts) });
    }));
    return rows;
  }

  function totals(recs) {
    const ts = timesheets(recs), ex = expenses(recs), jb = jobs(recs);
    const t = {
      ts, ex, jb, reports: recs.length,
      minutes: ts.reduce((a, e) => a + e.minutes, 0), ot: ts.reduce((a, e) => a + e.ot, 0),
      wages: ts.reduce((a, e) => a + e.gross, 0), labourCost: ts.reduce((a, e) => a + e.cost, 0),
      expenses: ex.reduce((a, e) => a + e.total, 0), expTax: ex.reduce((a, e) => a + e.tax, 0),
      reimburse: ts.reduce((a, e) => a + e.reimburse, 0), mileage: ts.reduce((a, e) => a + e.mileage, 0),
      km: ts.reduce((a, e) => a + e.km, 0), jobs: jb.length,
      revenue: jb.reduce((a, j) => a + j.revenue, 0), collected: jb.reduce((a, j) => a + j.collected, 0),
      owing: jb.reduce((a, j) => a + j.owing, 0),
      parts: jb.reduce((a, j) => a + j.parts, 0),
      jobMin: jb.reduce((a, j) => a + j.mins, 0)
    };
    // receipts for parts/materials already show up as parts cost when a catalogue part
    // is logged, so profit uses catalogue parts + every non-parts receipt (pre-tax).
    t.otherExp = ex.filter(e => !/parts|material/i.test(e.r.category)).reduce((a, e) => a + e.total - e.tax, 0);
    t.partsReceipts = ex.filter(e => /parts|material/i.test(e.r.category)).reduce((a, e) => a + e.total - e.tax, 0);
    t.materials = Math.max(t.parts, t.partsReceipts);
    t.gross = t.revenue - t.labourCost - t.materials - t.otherExp - t.mileage;
    t.margin = t.revenue ? t.gross / t.revenue : 0;
    t.billable = t.minutes ? t.jobMin / t.minutes : 0;
    t.flags = recs.flatMap(x => T.checkDay(x.report).map(f => Object.assign({ rec: x }, f)));
    return t;
  }

  /* ---------------- render ---------------- */
  function render() {
    $('#rangeBar').classList.toggle('hide', ['inbox', 'setup', 'backup'].includes(O.tab));
    const emps = {}; O.days.forEach(x => { emps[empKey(x.report)] = x.report.employee.name; });
    $('#empFilter').innerHTML = '<option value="">Everyone</option>' + Object.entries(emps).sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => `<option value="${esc(k)}" ${k === O.emp ? 'selected' : ''}>${esc(n)}</option>`).join('');
    const recs = inRange();
    $('#rangeNote').textContent = recs.length + ' day report' + (recs.length === 1 ? '' : 's') + ' in this period';
    ({ inbox: renderInbox, overview: renderOverview, time: renderTime, expenses: renderExpenses, jobs: renderJobs, reports: renderReports, setup: renderSetup, backup: renderBackup })[O.tab](recs);
  }

  const bars = (rows, fmt) => {
    const max = Math.max(1, ...rows.map(r => r[1]));
    return `<table class="t"><tbody>${rows.map(([label, v, extra]) => `<tr><td style="width:38%">${esc(label)}</td><td><div class="barcell" title="${esc(label)}: ${esc(fmt(v))}"><div class="b" style="width:${Math.max(0.5, v / max * 70)}%"></div><span class="v">${fmt(v)}</span></div></td>${extra != null ? `<td class="num small">${extra}</td>` : ''}</tr>`).join('')}</tbody></table>`;
  };
  const kpi = (label, value, note) => `<div class="kpi"><span>${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
  const pct = v => Math.round(v * 100) + '%';
  const empty = msg => `<div class="card" style="text-align:center;padding:40px"><p class="muted">${msg}</p></div>`;

  /* ---- INBOX ---- */
  function renderInbox() {
    const all = O.days.slice().sort((a, b) => (a.status === 'new' ? 0 : 1) - (b.status === 'new' ? 0 : 1) || b.report.date.localeCompare(a.report.date) || a.report.employee.name.localeCompare(b.report.employee.name));
    const nNew = all.filter(x => x.status === 'new').length, nFlag = all.filter(x => x.status === 'flagged').length;
    const list = O.inboxShow === 'all' ? all.slice(0, 400) : all.filter(x => x.status !== 'approved');
    $('#panel-inbox').innerHTML = `
      <div class="drop" id="drop">
        <h2 style="margin:0 0 4px">Drop the crew's day reports here</h2>
        <p style="margin:0 0 12px">The <code>Tally_Name_Date.json</code> files that arrive by email or text. Drop several at once, or</p>
        <label class="btn photo-btn">Choose files…<input type="file" id="fileIn" multiple accept=".json,application/json"></label>
      </div>
      <div class="kpis" style="margin-top:14px">
        ${kpi('Waiting for review', nNew)}${kpi('Flagged', nFlag)}${kpi('Approved', all.filter(x => x.status === 'approved').length)}${kpi('Reports stored', all.length)}
      </div>
      ${O.setup.employees.length ? missingReports() : ''}
      <div class="card">
        <div class="row" style="align-items:center;margin-bottom:8px"><h2 class="grow" style="margin:0">${O.inboxShow === 'all' ? 'All reports' : 'To review'}</h2>
          ${nNew ? `<button class="btn btn-good btn-sm" data-act="approveClean">Approve all with no problems</button>` : ''}
          <button class="btn btn-q btn-sm" data-act="inboxShow">${O.inboxShow === 'all' ? 'Show only to review' : 'Show approved too'}</button></div>
        ${list.length ? `<div class="tscroll"><table class="t"><thead><tr><th>Date</th><th>Employee</th><th class="num">Hours</th><th class="num">Jobs</th><th class="num">Receipts</th><th class="num">Collected</th><th>Problems</th><th>Sent</th><th>Status</th></tr></thead><tbody>
          ${list.map(x => { const r = x.report, t = T.dayTotals(r), f = T.checkDay(r), bad = f.filter(z => z.lvl === 'bad').length, warn = f.filter(z => z.lvl === 'warn').length; return `
            <tr class="click" data-act="open" data-k="${esc(x.key)}"><td>${T.niceDate(r.date)}</td><td>${esc(r.employee.name)}${empFor(r) ? '' : ' <span class="tag warn" title="Not in Setup, so no pay rate">new name</span>'}</td>
            <td class="num">${T.hrs(t.minutes)}</td><td class="num">${t.jobs}</td><td class="num">${money(t.receipts)}</td><td class="num">${money(t.collected)}</td>
            <td>${bad ? `<span class="tag bad">${bad} serious</span> ` : ''}${warn ? `<span class="tag warn">${warn} to check</span>` : ''}${!bad && !warn ? '<span class="small">none</span>' : ''}</td>
            <td class="small">${r.submittedAt ? new Date(r.submittedAt).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</td>
            <td><span class="tag ${x.status === 'approved' ? 'good' : x.status === 'flagged' ? 'bad' : 'warn'}">${x.status === 'new' ? 'To review' : x.status}</span></td></tr>`; }).join('')}
          </tbody></table></div>` : `<p class="muted">Nothing waiting. ${O.days.length ? '' : 'No reports yet: drop files above, or load the demo from the Backup tab to see how it works.'}</p>`}
      </div>`;
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => importFiles(e.dataTransfer.files));
  }

  // Working days in the last 7 with no report from an active employee.
  function missingReports() {
    const out = [];
    for (let k = 1; k <= 7; k++) {
      const d = T.addDays(T.today(), -k), dow = T.dateObj(d).getDay();
      if (dow === 0 || dow === 6) continue;
      O.setup.employees.filter(e => e.active !== false).forEach(e => {
        if (!O.days.some(x => x.report.date === d && empFor(x.report) === e)) out.push(e.name + ', ' + T.niceDate(d));
      });
    }
    if (!out.length) return '';
    return `<div class="card"><h3>No report received (last 7 weekdays)</h3><p class="small" style="margin:0 0 6px">Could be a day off. If not, ask them to send it again from Settings on their phone.</p>${out.slice(0, 12).map(s => `<div class="flag info">${esc(s)}</div>`).join('')}${out.length > 12 ? `<p class="small">…and ${out.length - 12} more</p>` : ''}</div>`;
  }

  async function importFiles(files) {
    let added = 0, replaced = 0, bad = 0, setupLoaded = false;
    for (const f of files) {
      try {
        const data = JSON.parse(await T.readFile(f));
        if (data.kind === 'tally-backup') { await restore(data); T.toast('Backup restored'); return; }
        if (data.kind === 'tally-setup') { O.setup = mergeSetup(data); saveSetup(); setupLoaded = true; continue; }
        const list = Array.isArray(data) ? data : [data];
        for (const r of list) {
          if (!r || r.kind !== 'tally-day' || !r.date || !r.employee) { bad++; continue; }
          r.jobs = r.jobs || []; r.receipts = r.receipts || []; r.shift = r.shift || { breaks: [] }; r.shift.breaks = r.shift.breaks || []; r.vehicle = r.vehicle || {}; r.endOfDay = r.endOfDay || {};
          const key = recKey(r), had = O.days.find(x => x.key === key);
          const rec = { key, report: r, status: 'new', note: had ? 'Replaces a version received ' + new Date(had.importedAt).toLocaleString('en-CA') : '', importedAt: new Date().toISOString() };
          await db.put('days', key, rec);
          if (had) { O.days[O.days.indexOf(had)] = rec; replaced++; } else { O.days.push(rec); added++; }
        }
      } catch (_) { bad++; }
    }
    T.toast(`${added} new report${added === 1 ? '' : 's'}` + (replaced ? `, ${replaced} replaced` : '') + (bad ? `, ${bad} file${bad === 1 ? '' : 's'} not recognised` : '') + (setupLoaded ? ', setup loaded' : ''));
    render();
  }

  /* ---- report detail ---- */
  function openReport(key) {
    const x = O.days.find(y => y.key === key); if (!x) return;
    const r = x.report, t = T.dayTotals(r), f = T.checkDay(r), emp = empFor(r), e = r.endOfDay || {};
    openModal(`
      <div class="hd"><h2>${esc(r.employee.name)} · ${T.niceDate(r.date)}</h2>
        <button class="btn btn-good btn-sm" data-act="setStatus" data-s="approved" data-k="${esc(key)}">Approve</button>
        <button class="btn btn-q btn-sm" data-act="setStatus" data-s="flagged" data-k="${esc(key)}">Flag</button>
        <button class="btn btn-q btn-sm" data-act="closeModal">Close</button></div>
      ${x.note ? `<div class="callout">${esc(x.note)}</div>` : ''}
      ${!emp ? `<div class="callout">${esc(r.employee.name)} is not in Setup yet, so there is no pay rate for labour cost. <button class="linkbtn" data-act="addEmp" data-k="${esc(key)}">Add them now</button></div>` : ''}
      <div class="kpis">${kpi('Paid hours', T.hrs(t.minutes), `${esc(r.shift.clockIn || '?')}–${esc(r.shift.clockOut || '?')}, breaks ${t.breakMinutes} min`)}${kpi('Jobs', t.jobs)}${kpi('Collected', money(t.collected))}${kpi('Receipts', money(t.receipts), tax() + ' ' + money(t.tax))}${kpi('Owed to employee', money(t.reimburse))}${kpi('Km', t.km, esc(r.vehicle.unit || ''))}</div>
      ${f.length ? `<div class="card"><h3>Problems</h3>${f.map(z => `<div class="flag ${z.lvl}">${esc(z.msg)}</div>`).join('')}</div>` : ''}
      <div class="card"><h3>Jobs</h3>${r.jobs.length ? `<div class="tscroll"><table class="t"><thead><tr><th>Time</th><th>Customer / address</th><th>Type</th><th>Work done</th><th>Parts</th><th class="num">Job total</th><th class="num">Collected</th><th>Result</th></tr></thead><tbody>
        ${r.jobs.map(j => `<tr><td class="num">${esc(j.arrive)}–${esc(j.leave)}<br><span class="small">${T.hrs(T.jobMinutes(j))} h</span></td>
          <td><b>${esc(j.customer)}</b> ${j.invoiceNo ? `<span class="small">#${esc(j.invoiceNo)}</span>` : ''}<br>${esc(j.address)}${j.gps ? ` <a class="small" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${j.gps.lat},${j.gps.lng}">map</a>` : ''}</td>
          <td>${esc(j.type)}</td><td>${esc(j.workDone)}${j.lead ? `<div class="small" style="color:var(--accent)"><b>Lead:</b> ${esc(j.lead)}</div>` : ''}</td>
          <td class="small">${(j.parts || []).map(p => esc(p.qty + ' × ' + p.name)).join('<br>')}</td>
          <td class="num">${j.charge ? money(T.num(j.charge)) : ''}</td>
          <td class="num">${T.num((j.collected || {}).amount) ? money(T.num(j.collected.amount)) + '<br><span class="small">' + esc(j.collected.method) + '</span>' : '<span class="small">' + esc((j.collected || {}).method || '') + '</span>'}</td>
          <td><span class="tag ${j.status === 'Completed' ? 'good' : 'warn'}">${esc(j.status)}</span>${j.reviewAsked ? '<br><span class="small">review asked</span>' : ''}</td></tr>
          ${(j.photos || []).length ? `<tr><td></td><td colspan="7"><div class="thumbs">${j.photos.map(p => `<img class="thumb" src="${p}" data-act="zoom" alt="Job photo">`).join('')}</div></td></tr>` : ''}`).join('')}
        </tbody></table></div>` : '<p class="muted">No jobs.</p>'}</div>
      <div class="card"><h3>Receipts</h3>${r.receipts.length ? `<div class="rcpt">${r.receipts.map(c => `<figure>${c.photo ? `<img src="${c.photo}" data-act="zoom" alt="Receipt">` : '<div style="height:150px;display:grid;place-items:center;background:var(--soft)" class="small">No photo</div>'}
        <figcaption><b>${esc(c.vendor)}</b> ${money(T.num(c.total))}<br>${esc(c.category)} · ${tax()} ${money(T.num(c.tax))}${c.litres ? ' · ' + c.litres + ' L' : ''}<br><span class="small">${esc(c.paidWith)}${c.note ? ' · ' + esc(c.note) : ''}</span></figcaption></figure>`).join('')}</div>` : '<p class="muted">No receipts.</p>'}</div>
      <div class="cols">
        <div class="card"><h3>Vehicle</h3><p>${esc(r.vehicle.unit || 'None')} · ${esc(r.vehicle.odoStart || '?')} → ${esc(r.vehicle.odoEnd || '?')} km<br>Walk-around: ${r.vehicle.preTrip ? 'done' : '<b>not done</b>'}${r.vehicle.preTripIssues ? '<br>Issue: ' + esc(r.vehicle.preTripIssues) : ''}</p></div>
        <div class="card"><h3>End of day</h3>
          ${[['Safety', e.safety], ['Equipment', e.equipment], ['Running low', e.lowStock], ['Notes', e.notes], ['Tomorrow', e.tomorrow]].filter(z => z[1]).map(z => `<p style="margin:4px 0"><b>${z[0]}:</b> ${esc(z[1])}</p>`).join('') || '<p class="muted">Nothing reported.</p>'}
          <p class="small">Signed: ${esc(e.signed || 'not signed')}</p></div>
      </div>
      <div class="row"><button class="btn btn-q btn-sm" data-act="dlReport" data-k="${esc(key)}">Download this report file</button><button class="btn btn-q btn-sm" data-act="delReport" data-k="${esc(key)}">Delete report</button></div>`);
  }

  /* ---- OVERVIEW ---- */
  function renderOverview(recs) {
    if (!recs.length) { $('#panel-overview').innerHTML = empty('No day reports in this period. Change the period above, or drop reports in the Inbox.'); return; }
    const t = totals(recs);
    const cats = {}; t.ex.forEach(e => { cats[e.r.category] = (cats[e.r.category] || 0) + e.total; });
    const weeks = {}; t.jb.forEach(j => { const w = T.weekStart(j.date, O.setup.company.weekStart); weeks[w] = (weeks[w] || 0) + j.revenue; });
    const unapproved = recs.filter(x => x.status !== 'approved').length;
    const safety = recs.filter(x => (x.report.endOfDay.safety || '').trim());
    const equip = recs.filter(x => (x.report.endOfDay.equipment || '').trim() || (x.report.vehicle.preTripIssues || '').trim());
    const callbacks = t.jb.filter(j => j.j.status === 'Callback needed');
    const leads = t.jb.filter(j => j.j.lead);
    $('#panel-overview').innerHTML = `
      <div class="kpis">
        ${kpi('Job revenue', money(t.revenue), money(t.owing) + ' not collected yet')}
        ${kpi('Labour cost', money(t.labourCost), T.hrs(t.minutes) + ' h, ' + T.hrs(t.ot) + ' h overtime')}
        ${kpi('Parts & materials', money(t.materials))}
        ${kpi('Other expenses', money(t.otherExp + t.mileage), 'before ' + tax())}
        ${kpi('Gross profit', money(t.gross), pct(t.margin) + ' of revenue')}
        ${kpi('Jobs', t.jobs, (t.jobs / Math.max(1, t.reports)).toFixed(1) + ' per tech-day')}
        ${kpi('Time on jobs', pct(t.billable), 'of paid hours')}
        ${kpi('Owed to staff', money(t.reimburse + t.mileage), 'receipts + mileage')}
      </div>
      ${unapproved ? `<div class="callout">${unapproved} report${unapproved === 1 ? '' : 's'} in this period ${unapproved === 1 ? 'is' : 'are'} not approved yet. <button class="linkbtn" data-act="tab" data-tab="inbox">Review in the Inbox</button></div>` : ''}
      <div class="cols">
        <div class="card"><h3>Paid hours by employee</h3>${bars(t.ts.map(e => [e.name, e.minutes / 60, e.ot ? T.hrs(e.ot) + ' h OT' : '']), v => v.toFixed(1) + ' h')}</div>
        <div class="card"><h3>Expenses by category</h3>${bars(Object.entries(cats).sort((a, b) => b[1] - a[1]), money)}</div>
        <div class="card"><h3>Job revenue by week</h3>${bars(Object.keys(weeks).sort().map(w => ['Week of ' + T.niceDate(w), weeks[w]]), money)}</div>
        <div class="card"><h3>Needs attention</h3>
          ${safety.map(x => `<div class="flag bad">Safety: ${esc(x.report.employee.name)}, ${T.niceDate(x.report.date)}: ${esc(x.report.endOfDay.safety)}</div>`).join('')}
          ${equip.map(x => `<div class="flag warn">Equipment: ${esc(x.report.employee.name)}: ${esc(x.report.endOfDay.equipment || x.report.vehicle.preTripIssues)}</div>`).join('')}
          ${callbacks.slice(0, 6).map(j => `<div class="flag warn">Callback: ${esc(j.j.customer)} (${esc(j.emp)}, ${T.niceDate(j.date)})</div>`).join('')}
          ${callbacks.length > 6 ? `<div class="flag info">…and ${callbacks.length - 6} more callbacks (Jobs tab)</div>` : ''}
          ${t.ex.filter(e => !e.r.photo).length ? `<div class="flag warn">${t.ex.filter(e => !e.r.photo).length} receipts have no photo</div>` : ''}
          ${!safety.length && !equip.length && !callbacks.length ? '<div class="flag ok">Nothing urgent.</div>' : ''}
        </div>
      </div>
      ${leads.length ? `<div class="card"><h3>Sales leads from the field (${leads.length})</h3><table class="t"><thead><tr><th>Date</th><th>Customer</th><th>Lead</th><th>Tech</th></tr></thead><tbody>${leads.map(j => `<tr><td>${T.niceDate(j.date)}</td><td>${esc(j.j.customer)}<br><span class="small">${esc(j.j.address)}</span></td><td>${esc(j.j.lead)}</td><td>${esc(j.emp)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  }

  /* ---- TIMESHEETS ---- */
  function renderTime(recs) {
    if (!recs.length) { $('#panel-time').innerHTML = empty('No day reports in this period.'); return; }
    const ts = timesheets(recs), c = O.setup.company;
    $('#panel-time').innerHTML = `
      <div class="toolbar"><div class="grow small">Overtime rule: over ${c.otDaily || '—'} h a day or ${c.otWeekly || '—'} h a week, whichever gives more, paid at 1.5×. Change it in Setup.</div>
        <button class="btn btn-q" data-act="csv" data-what="payroll">Payroll summary CSV</button><button class="btn btn-q" data-act="csv" data-what="time">Daily hours CSV</button><button class="btn btn-o" data-act="printPanel" data-p="time">Print</button></div>
      <div class="card"><h2>Payroll summary · ${rangeLabel()}</h2><div class="tscroll"><table class="t"><thead><tr><th>Employee</th><th class="num">Days</th><th class="num">Regular h</th><th class="num">Overtime h</th><th class="num">Rate</th><th class="num">Gross wages</th><th class="num">Receipts to repay</th><th class="num">Mileage</th></tr></thead><tbody>
        ${ts.map(e => `<tr><td>${esc(e.name)}${e.rate ? '' : ' <span class="tag warn">no pay rate</span>'}</td><td class="num">${e.recs.length}</td><td class="num">${T.hrs(e.reg)}</td><td class="num">${T.hrs(e.ot)}</td><td class="num">${e.rate ? money(e.rate) : '—'}</td><td class="num">${money(e.gross)}</td><td class="num">${money(e.reimburse)}</td><td class="num">${e.mileage ? money(e.mileage) + `<br><span class="small">${e.personalKm} km</span>` : '—'}</td></tr>`).join('')}
        <tr class="sum"><td>Total</td><td class="num">${ts.reduce((a, e) => a + e.recs.length, 0)}</td><td class="num">${T.hrs(ts.reduce((a, e) => a + e.reg, 0))}</td><td class="num">${T.hrs(ts.reduce((a, e) => a + e.ot, 0))}</td><td></td><td class="num">${money(ts.reduce((a, e) => a + e.gross, 0))}</td><td class="num">${money(ts.reduce((a, e) => a + e.reimburse, 0))}</td><td class="num">${money(ts.reduce((a, e) => a + e.mileage, 0))}</td></tr>
      </tbody></table></div><p class="small">Gross wages are an estimate from the hours and the pay rates in Setup, before vacation pay, deductions and statutory holiday pay. Your payroll system has the final numbers.</p></div>
      ${ts.map(e => `<div class="card"><h3>${esc(e.name)}</h3><div class="tscroll"><table class="t"><thead><tr><th>Date</th><th>Start</th><th>Finish</th><th class="num">Break</th><th class="num">Paid h</th><th class="num">Jobs</th><th>Vehicle</th><th class="num">Km</th><th>Status</th></tr></thead><tbody>
        ${e.weeks.map(w => w.days.map(x => { const r = x.report, m = T.dayMinutes(r); return `<tr class="click" data-act="open" data-k="${esc(x.key)}"><td>${T.niceDate(r.date)}</td><td>${esc(r.shift.clockIn)}</td><td>${esc(r.shift.clockOut)}</td><td class="num">${T.breakMinutes(r)} min</td><td class="num">${T.hrs(m)}${m > T.num(c.otDaily) * 60 && c.otDaily ? ' <span class="tag warn">OT</span>' : ''}</td><td class="num">${r.jobs.length}</td><td class="small">${esc(r.vehicle.unit || '')}</td><td class="num">${T.km(r) || ''}</td><td><span class="tag ${x.status === 'approved' ? 'good' : x.status === 'flagged' ? 'bad' : 'warn'}">${x.status}</span></td></tr>`; }).join('') +
          `<tr class="sum"><td colspan="4">Week of ${T.niceDate(w.week)}${w.partial ? ' <span class="small">(part of the week is outside this period)</span>' : ''}</td><td class="num">${T.hrs(w.minutes)}</td><td colspan="4" class="small">Regular ${T.hrs(w.reg)} h · Overtime ${T.hrs(w.ot)} h</td></tr>`).join('')}
      </tbody></table></div></div>`).join('')}`;
  }

  /* ---- EXPENSES ---- */
  function renderExpenses(recs) {
    if (!recs.length) { $('#panel-expenses').innerHTML = empty('No day reports in this period.'); return; }
    const all = expenses(recs), rows = all.filter(e => !O.expCat || e.r.category === O.expCat);
    const cats = {}; all.forEach(e => { const c = cats[e.r.category] = cats[e.r.category] || { n: 0, total: 0, tax: 0 }; c.n++; c.total += e.total; c.tax += e.tax; });
    const fuel = all.filter(e => e.r.category === 'Fuel'), litres = fuel.reduce((a, e) => a + T.num(e.r.litres), 0);
    const truckKm = recs.filter(x => !/personal/i.test(x.report.vehicle.unit || '')).reduce((a, x) => a + T.km(x.report), 0);
    $('#panel-expenses').innerHTML = `
      <div class="toolbar"><label class="fld"><span>Category</span><select id="expCat"><option value="">All categories</option>${Object.keys(cats).sort().map(c => `<option ${c === O.expCat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label><div class="grow"></div>
        <button class="btn btn-q" data-act="csv" data-what="expenses">Expense ledger CSV</button><button class="btn btn-o" data-act="printPanel" data-p="expenses">Print</button></div>
      <div class="kpis">${kpi('Total receipts', money(all.reduce((a, e) => a + e.total, 0)), all.length + ' receipts')}${kpi(tax() + ' paid (input tax credits)', money(all.reduce((a, e) => a + e.tax, 0)))}${kpi('Paid by staff, to repay', money(all.filter(e => e.own).reduce((a, e) => a + e.total, 0)))}${kpi('No photo', all.filter(e => !e.r.photo).length, 'receipts')}${litres && truckKm ? kpi('Fuel use', (litres / truckKm * 100).toFixed(1) + ' L/100 km', Math.round(litres) + ' L over ' + truckKm.toLocaleString() + ' km') : ''}</div>
      <div class="cols"><div class="card"><h3>By category</h3><table class="t"><thead><tr><th>Category</th><th class="num">Receipts</th><th class="num">Before ${tax()}</th><th class="num">${tax()}</th><th class="num">Total</th></tr></thead><tbody>
        ${Object.entries(cats).sort((a, b) => b[1].total - a[1].total).map(([c, v]) => `<tr><td>${esc(c)}</td><td class="num">${v.n}</td><td class="num">${money(v.total - v.tax)}</td><td class="num">${money(v.tax)}</td><td class="num">${money(v.total)}</td></tr>`).join('')}
        <tr class="sum"><td>Total</td><td class="num">${all.length}</td><td class="num">${money(all.reduce((a, e) => a + e.total - e.tax, 0))}</td><td class="num">${money(all.reduce((a, e) => a + e.tax, 0))}</td><td class="num">${money(all.reduce((a, e) => a + e.total, 0))}</td></tr></tbody></table></div>
        <div class="card"><h3>Spending by category</h3>${bars(Object.entries(cats).map(([c, v]) => [c, v.total]).sort((a, b) => b[1] - a[1]), money)}</div></div>
      <div class="card"><h3>Receipts${O.expCat ? ': ' + esc(O.expCat) : ''}</h3><div class="tscroll"><table class="t"><thead><tr><th></th><th>Date</th><th>Employee</th><th>Vendor</th><th>Category</th><th>Paid with</th><th>Job</th><th class="num">${tax()}</th><th class="num">Total</th></tr></thead><tbody>
        ${rows.map(e => `<tr><td>${e.r.photo ? `<img class="thumb" style="width:36px;height:36px" src="${e.r.photo}" data-act="zoom" alt="Receipt">` : '<span class="tag warn">no photo</span>'}</td><td>${T.niceDate(e.date)}</td><td>${esc(e.emp)}</td><td>${esc(e.r.vendor)}${e.r.note ? `<br><span class="small">${esc(e.r.note)}</span>` : ''}</td><td>${esc(e.r.category)}${e.r.litres ? `<br><span class="small">${e.r.litres} L</span>` : ''}</td><td class="small">${esc(e.r.paidWith)}</td><td class="small">${e.job ? esc(e.job.customer) : ''}</td><td class="num">${money(e.tax)}</td><td class="num">${money(e.total)}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  }

  /* ---- JOBS ---- */
  function renderJobs(recs) {
    if (!recs.length) { $('#panel-jobs').innerHTML = empty('No day reports in this period.'); return; }
    const rows = jobs(recs);
    const sorters = { date: (a, b) => a.date.localeCompare(b.date) || a.j.arrive.localeCompare(b.j.arrive), margin: (a, b) => a.margin - b.margin, revenue: (a, b) => b.revenue - a.revenue, time: (a, b) => b.mins - a.mins };
    rows.sort(sorters[O.jobSort] || sorters.date);
    const types = {}; rows.forEach(r => { const k = r.j.type || 'Other'; const t = types[k] = types[k] || { n: 0, mins: 0, rev: 0, margin: 0, cb: 0 }; t.n++; t.mins += r.mins; t.rev += r.revenue; t.margin += r.margin; if (r.j.status === 'Callback needed') t.cb++; });
    const parts = {}; rows.forEach(r => (r.j.parts || []).forEach(p => { const k = p.name; const x = parts[k] = parts[k] || { qty: 0, cost: 0 }; x.qty += T.num(p.qty || 1); x.cost += T.partsCost({ parts: [p] }, O.setup.parts); }));
    $('#panel-jobs').innerHTML = `
      <div class="toolbar"><label class="fld"><span>Sort</span><select id="jobSort">${[['date', 'Date'], ['margin', 'Lowest margin first'], ['revenue', 'Highest revenue first'], ['time', 'Longest first']].map(([v, l]) => `<option value="${v}" ${v === O.jobSort ? 'selected' : ''}>${l}</option>`).join('')}</select></label><div class="grow small">Labour cost = time on site × the tech's pay rate × ${burden().toFixed(2)} for employer costs. Travel time between jobs is not charged to a job.</div>
        <button class="btn btn-q" data-act="csv" data-what="jobs">Jobs CSV</button><button class="btn btn-o" data-act="printPanel" data-p="jobs">Print</button></div>
      <div class="cols">
        <div class="card"><h3>By type of job</h3><table class="t"><thead><tr><th>Type</th><th class="num">Jobs</th><th class="num">Avg time</th><th class="num">Avg revenue</th><th class="num">Avg margin</th><th class="num">Callbacks</th></tr></thead><tbody>
          ${Object.entries(types).sort((a, b) => b[1].n - a[1].n).map(([k, t]) => `<tr><td>${esc(k)}</td><td class="num">${t.n}</td><td class="num">${T.hrs(t.mins / t.n)} h</td><td class="num">${money(t.rev / t.n)}</td><td class="num">${money(t.margin / t.n)}</td><td class="num">${t.cb || ''}</td></tr>`).join('')}</tbody></table></div>
        <div class="card"><h3>Parts used</h3><table class="t"><thead><tr><th>Part</th><th class="num">Qty</th><th class="num">Cost</th></tr></thead><tbody>
          ${Object.entries(parts).sort((a, b) => b[1].qty - a[1].qty).map(([k, p]) => `<tr><td>${esc(k)}${O.setup.parts.some(c => c.name === k) ? '' : ' <span class="tag warn" title="Not in the parts list in Setup, so no cost">not in list</span>'}</td><td class="num">${p.qty}</td><td class="num">${money(p.cost)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No parts logged.</td></tr>'}</tbody></table></div>
      </div>
      <div class="card"><h3>Every job (${rows.length})</h3><div class="tscroll"><table class="t"><thead><tr><th>Date</th><th>Tech</th><th>Customer</th><th>Type</th><th class="num">Hours</th><th class="num">Revenue</th><th class="num">Labour</th><th class="num">Parts</th><th class="num">Other</th><th class="num">Margin</th><th>Result</th></tr></thead><tbody>
        ${rows.map(r => `<tr class="click" data-act="open" data-k="${esc(r.rec.key)}"><td>${T.niceDate(r.date)}</td><td>${esc(r.emp)}</td><td>${esc(r.j.customer)}<br><span class="small">${esc(r.j.address)}</span></td><td class="small">${esc(r.j.type)}</td><td class="num">${T.hrs(r.mins)}</td><td class="num">${money(r.revenue)}${r.owing ? `<br><span class="small">${money(r.owing)} owing</span>` : ''}</td><td class="num">${money(r.labour)}</td><td class="num">${money(r.parts)}</td><td class="num">${r.other ? money(r.other) : ''}</td><td class="num" style="${r.margin < 0 ? 'color:var(--bad);font-weight:700' : ''}">${money(r.margin)}</td><td><span class="tag ${r.j.status === 'Completed' ? 'good' : 'warn'}">${esc(r.j.status)}</span></td></tr>`).join('')}
      </tbody></table></div></div>`;
  }

  /* ---- REPORTS ---- */
  function renderReports(recs) {
    const kinds = [['owner', 'Owner: one-page summary'], ['gm', 'General manager: operations'], ['accountant', 'Accountant / bookkeeper pack'], ['receipts', 'Receipt book (photos, for the accountant)']];
    let body = '';
    if (!recs.length) body = empty('No day reports in this period.');
    else body = `<div class="report">${({ owner: ownerReport, gm: gmReport, accountant: accountantReport, receipts: receiptBook })[O.report](recs)}</div>`;
    $('#panel-reports').innerHTML = `
      <div class="toolbar no-print"><label class="fld"><span>Report</span><select id="reportSel">${kinds.map(([v, l]) => `<option value="${v}" ${v === O.report ? 'selected' : ''}>${l}</option>`).join('')}</select></label><div class="grow"></div>
        ${O.report === 'accountant' ? '<button class="btn btn-q" data-act="csv" data-what="payroll">Payroll CSV</button><button class="btn btn-q" data-act="csv" data-what="expenses">Expenses CSV</button><button class="btn btn-q" data-act="csv" data-what="collections">Payments CSV</button>' : ''}
        <button class="btn" data-act="printPanel" data-p="reports">Print / save as PDF</button></div>${body}`;
  }
  const head = (title, who) => `<h1>${esc(title)}</h1><p class="muted" style="margin:0 0 14px">${esc(O.setup.company.name)} · ${rangeLabel()} · prepared ${new Date().toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}${who ? ' for ' + esc(who) : ''}</p>`;
  const notApproved = recs => { const n = recs.filter(x => x.status !== 'approved').length; return n ? `<div class="callout">${n} of ${recs.length} day reports in this period are not approved yet. Figures may change.</div>` : ''; };

  function ownerReport(recs) {
    const t = totals(recs);
    const weeks = {};
    t.jb.forEach(j => { const w = T.weekStart(j.date, O.setup.company.weekStart); const x = weeks[w] = weeks[w] || { rev: 0, jobs: 0, labour: 0, min: 0 }; x.rev += j.revenue; x.jobs++; });
    t.ts.forEach(e => e.weeks.forEach(w => { const x = weeks[w.week] = weeks[w.week] || { rev: 0, jobs: 0, labour: 0, min: 0 }; x.min += w.minutes; x.labour += (w.reg / 60 * e.rate + w.ot / 60 * e.rate * 1.5) * burden(); }));
    const cb = t.jb.filter(j => j.j.status === 'Callback needed').length, leads = t.jb.filter(j => j.j.lead), reviews = t.jb.filter(j => j.j.reviewAsked).length;
    const obs = [];
    obs.push(`Revenue per paid labour hour was <b>${money(t.revenue / Math.max(1, t.minutes / 60))}</b>; labour cost was <b>${pct(t.labourCost / Math.max(1, t.revenue))}</b> of revenue.`);
    obs.push(`Crews spent <b>${pct(t.billable)}</b> of paid time on site. The rest is driving, supply runs, shop time and breaks${t.billable < 0.6 ? ': worth looking at routing and scheduling' : ''}.`);
    if (t.ot) obs.push(`Overtime: <b>${T.hrs(t.ot)} h</b> (${money(t.ts.reduce((a, e) => a + e.ot / 60 * e.rate * 0.5, 0))} in overtime premium).`);
    if (cb) obs.push(`<b>${cb}</b> callback${cb === 1 ? '' : 's'} (${pct(cb / Math.max(1, t.jobs))} of jobs). Every callback is an unpaid return trip.`);
    if (t.owing) obs.push(`<b>${money(t.owing)}</b> of job revenue was not collected on site and needs invoicing or follow-up.`);
    obs.push(`Techs asked for a review on <b>${pct(reviews / Math.max(1, t.jobs))}</b> of jobs and logged <b>${leads.length}</b> sales lead${leads.length === 1 ? '' : 's'}.`);
    const neg = t.jb.filter(j => j.margin < 0 && j.revenue > 0);
    if (neg.length) obs.push(`<b>${neg.length}</b> paid job${neg.length === 1 ? '' : 's'} lost money after labour and parts. See the Jobs tab sorted by lowest margin.`);
    return head('Owner summary', 'the owner') + notApproved(recs) + `
      <div class="kpis">${kpi('Job revenue', money(t.revenue))}${kpi('Gross profit', money(t.gross), pct(t.margin) + ' margin')}${kpi('Labour (with employer costs)', money(t.labourCost))}${kpi('Parts & materials', money(t.materials))}${kpi('Other expenses', money(t.otherExp + t.mileage))}${kpi('Jobs done', t.jobs)}</div>
      <h2>What the numbers say</h2><ul>${obs.map(o => `<li style="margin:4px 0">${o}</li>`).join('')}</ul>
      <h2>Week by week</h2><table class="t"><thead><tr><th>Week of</th><th class="num">Jobs</th><th class="num">Paid hours</th><th class="num">Revenue</th><th class="num">Labour cost</th><th class="num">Revenue per hour</th></tr></thead><tbody>
        ${Object.keys(weeks).sort().map(w => { const x = weeks[w]; return `<tr><td>${T.niceDate(w)}</td><td class="num">${x.jobs}</td><td class="num">${T.hrs(x.min)}</td><td class="num">${money(x.rev)}</td><td class="num">${money(x.labour)}</td><td class="num">${money(x.rev / Math.max(1, x.min / 60))}</td></tr>`; }).join('')}</tbody></table>
      <h2>Profit picture</h2><table class="t"><tbody>
        <tr><td>Job revenue</td><td class="num">${money(t.revenue)}</td></tr>
        <tr><td>Labour: ${T.hrs(t.minutes)} paid hours, wages ${money(t.wages)} plus ${O.setup.company.burdenPct}% employer costs</td><td class="num">−${money(t.labourCost)}</td></tr>
        <tr><td>Parts & materials (larger of parts logged on jobs and parts receipts)</td><td class="num">−${money(t.materials)}</td></tr>
        <tr><td>Fuel, supplies and other field expenses before ${tax()}</td><td class="num">−${money(t.otherExp)}</td></tr>
        ${t.mileage ? `<tr><td>Mileage paid on personal vehicles</td><td class="num">−${money(t.mileage)}</td></tr>` : ''}
        <tr class="sum"><td>Gross profit from field work</td><td class="num">${money(t.gross)}</td></tr></tbody></table>
      <p class="small">This covers only what the crew record in the field. Rent, insurance, advertising, office wages, truck payments and the owner's pay are not in it, so this is gross profit, not net profit.</p>
      ${leads.length ? `<h2>Sales leads from the field</h2><table class="t"><tbody>${leads.map(j => `<tr><td>${T.niceDate(j.date)}</td><td>${esc(j.j.customer)}</td><td>${esc(j.j.lead)}</td><td class="small">${esc(j.emp)}</td></tr>`).join('')}</tbody></table>` : ''}`;
  }

  function gmReport(recs) {
    const t = totals(recs);
    const per = t.ts.map(e => {
      const jb = t.jb.filter(j => empKey(j.rec.report) === e.key);
      return { e, days: e.recs.length, jobs: jb.length, avg: jb.length ? jb.reduce((a, j) => a + j.mins, 0) / jb.length : 0, onsite: e.minutes ? e.jobMin / e.minutes : 0, cb: jb.filter(j => j.j.status === 'Callback needed').length, rev: jb.reduce((a, j) => a + j.revenue, 0), reviews: jb.length ? jb.filter(j => j.j.reviewAsked).length / jb.length : 0, leads: jb.filter(j => j.j.lead).length, preTrip: e.recs.filter(x => x.report.vehicle.preTrip).length };
    });
    const vehicles = {};
    recs.forEach(x => { const u = x.report.vehicle.unit; if (!u) return; const v = vehicles[u] = vehicles[u] || { km: 0, days: 0, fuel: 0, litres: 0, issues: [] }; v.km += T.km(x.report); v.days++; x.report.receipts.filter(r => r.category === 'Fuel').forEach(r => { v.fuel += T.num(r.total); v.litres += T.num(r.litres); }); if (x.report.vehicle.preTripIssues) v.issues.push(x.report.vehicle.preTripIssues); });
    const parts = {}; t.jb.forEach(r => (r.j.parts || []).forEach(p => { parts[p.name] = (parts[p.name] || 0) + T.num(p.qty || 1); }));
    const notes = k => recs.filter(x => (x.report.endOfDay[k] || '').trim()).map(x => `<tr><td>${T.niceDate(x.report.date)}</td><td>${esc(x.report.employee.name)}</td><td>${esc(x.report.endOfDay[k])}</td></tr>`).join('');
    const late = recs.filter(x => x.report.submittedAt && T.ymd(new Date(x.report.submittedAt)) > x.report.date);
    const flags = t.flags.filter(f => f.lvl !== 'info');
    return head('Operations report', 'the general manager') + notApproved(recs) + `
      <div class="kpis">${kpi('Jobs', t.jobs)}${kpi('Paid hours', T.hrs(t.minutes), T.hrs(t.ot) + ' h overtime')}${kpi('Time on site', pct(t.billable))}${kpi('Callbacks', t.jb.filter(j => j.j.status === 'Callback needed').length)}${kpi('Km driven', t.km.toLocaleString())}${kpi('Safety reports', recs.filter(x => x.report.endOfDay.safety).length)}</div>
      <h2>By technician</h2><div class="tscroll"><table class="t"><thead><tr><th>Tech</th><th class="num">Days</th><th class="num">Hours</th><th class="num">Jobs</th><th class="num">Jobs/day</th><th class="num">Avg job</th><th class="num">On site</th><th class="num">Revenue</th><th class="num">Callbacks</th><th class="num">Review asked</th><th class="num">Leads</th><th class="num">Walk-arounds</th></tr></thead><tbody>
        ${per.map(p => `<tr><td>${esc(p.e.name)}</td><td class="num">${p.days}</td><td class="num">${T.hrs(p.e.minutes)}</td><td class="num">${p.jobs}</td><td class="num">${(p.jobs / Math.max(1, p.days)).toFixed(1)}</td><td class="num">${T.hrs(p.avg)} h</td><td class="num">${pct(p.onsite)}</td><td class="num">${money(p.rev)}</td><td class="num">${p.cb}</td><td class="num">${pct(p.reviews)}</td><td class="num">${p.leads}</td><td class="num">${p.preTrip}/${p.days}</td></tr>`).join('')}</tbody></table></div>
      <h2>Revenue by technician</h2>${bars(per.map(p => [p.e.name, p.rev]), money)}
      <h2>Vehicles</h2><table class="t"><thead><tr><th>Vehicle</th><th class="num">Days</th><th class="num">Km</th><th class="num">Fuel</th><th class="num">L/100 km</th><th>Reported problems</th></tr></thead><tbody>
        ${Object.entries(vehicles).map(([u, v]) => `<tr><td>${esc(u)}</td><td class="num">${v.days}</td><td class="num">${v.km.toLocaleString()}</td><td class="num">${money(v.fuel)}</td><td class="num">${v.litres && v.km ? (v.litres / v.km * 100).toFixed(1) : '—'}</td><td class="small">${esc(v.issues.join('; '))}</td></tr>`).join('')}</tbody></table>
      <h2>Parts used (for restocking)</h2><table class="t"><thead><tr><th>Part</th><th class="num">Used</th></tr></thead><tbody>${Object.entries(parts).sort((a, b) => b[1] - a[1]).map(([k, q]) => `<tr><td>${esc(k)}</td><td class="num">${q}</td></tr>`).join('')}</tbody></table>
      ${notes('lowStock') ? `<h2>Reported running low</h2><table class="t"><tbody>${notes('lowStock')}</tbody></table>` : ''}
      ${notes('equipment') ? `<h2>Equipment needing repair</h2><table class="t"><tbody>${notes('equipment')}</tbody></table>` : ''}
      ${notes('safety') ? `<h2>Safety: injuries, near misses, damage</h2><table class="t"><tbody>${notes('safety')}</tbody></table><p class="small">Check whether any of these must be reported to your workers' compensation board or to OHS.</p>` : ''}
      <h2>Callbacks and open jobs</h2><table class="t"><tbody>${t.jb.filter(j => j.j.status !== 'Completed' && j.j.status !== 'Quote given').map(j => `<tr><td>${T.niceDate(j.date)}</td><td>${esc(j.j.customer)}<br><span class="small">${esc(j.j.address)}</span></td><td>${esc(j.j.status)}</td><td class="small">${esc(j.j.workDone)}</td><td>${esc(j.emp)}</td></tr>`).join('') || '<tr><td class="muted">None.</td></tr>'}</tbody></table>
      <h2>Paperwork</h2><p>${late.length} of ${recs.length} reports were sent the day after or later. ${flags.length} items flagged on reports (missing times, missing photos, no breaks, odometer gaps).</p>
      ${flags.length ? `<table class="t"><tbody>${flags.slice(0, 40).map(f => `<tr><td>${T.niceDate(f.rec.report.date)}</td><td>${esc(f.rec.report.employee.name)}</td><td>${esc(f.msg)}</td></tr>`).join('')}</tbody></table>` : ''}`;
  }

  function accountantReport(recs) {
    const t = totals(recs), c = O.setup.company;
    const cats = {}; t.ex.forEach(e => { const k = cats[e.r.category] = cats[e.r.category] || { n: 0, total: 0, tax: 0 }; k.n++; k.total += e.total; k.tax += e.tax; });
    const paidWith = {}; t.ex.forEach(e => { paidWith[e.r.paidWith] = (paidWith[e.r.paidWith] || 0) + e.total; });
    const methods = {}; t.jb.forEach(j => { const m = (j.j.collected || {}).method || 'Unknown'; const x = methods[m] = methods[m] || { n: 0, amt: 0 }; x.n++; x.amt += j.collected; });
    const owed = t.ts.filter(e => e.reimburse || e.mileage);
    const nophoto = t.ex.filter(e => !e.r.photo);
    return head('Bookkeeping pack', 'the accountant') + notApproved(recs) + `
      <p>From the employees' daily reports. Every receipt has the photo the employee took; the <b>Receipt book</b> report prints them all. CSV files of every table are on the buttons above.</p>
      <h2>1. Payroll hours</h2><table class="t"><thead><tr><th>Employee</th><th class="num">Regular h</th><th class="num">Overtime h</th><th class="num">Rate</th><th class="num">Est. gross</th></tr></thead><tbody>
        ${t.ts.map(e => `<tr><td>${esc(e.name)}</td><td class="num">${T.hrs(e.reg)}</td><td class="num">${T.hrs(e.ot)}</td><td class="num">${e.rate ? money(e.rate) : '—'}</td><td class="num">${money(e.gross)}</td></tr>`).join('')}
        <tr class="sum"><td>Total</td><td class="num">${T.hrs(t.minutes - t.ot)}</td><td class="num">${T.hrs(t.ot)}</td><td></td><td class="num">${money(t.wages)}</td></tr></tbody></table>
      <p class="small">Overtime: over ${c.otDaily} h/day or ${c.otWeekly} h/week, whichever is greater, at 1.5×. Gross is before vacation pay, stat holiday pay and deductions.</p>
      <h2>2. Owed to employees (not payroll)</h2>${owed.length ? `<table class="t"><thead><tr><th>Employee</th><th class="num">Receipts they paid</th><th class="num">Mileage (personal vehicle)</th><th class="num">Total to repay</th></tr></thead><tbody>
        ${owed.map(e => `<tr><td>${esc(e.name)}</td><td class="num">${money(e.reimburse)}</td><td class="num">${e.mileage ? money(e.mileage) + ` <span class="small">(${e.personalKm} km × ${money(T.num(c.mileageRate))})</span>` : '—'}</td><td class="num">${money(e.reimburse + e.mileage)}</td></tr>`).join('')}</tbody></table>` : '<p>Nothing owed.</p>'}
      <h2>3. Expenses by category</h2><table class="t"><thead><tr><th>Category</th><th class="num">Receipts</th><th class="num">Before ${tax()}</th><th class="num">${tax()} (ITC)</th><th class="num">Total</th></tr></thead><tbody>
        ${Object.entries(cats).sort((a, b) => b[1].total - a[1].total).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.n}</td><td class="num">${money(v.total - v.tax)}</td><td class="num">${money(v.tax)}</td><td class="num">${money(v.total)}</td></tr>`).join('')}
        <tr class="sum"><td>Total</td><td class="num">${t.ex.length}</td><td class="num">${money(t.expenses - t.expTax)}</td><td class="num">${money(t.expTax)}</td><td class="num">${money(t.expenses)}</td></tr></tbody></table>
      <p class="small">${tax()} is what the employee entered or, where left blank, ${c.taxRate}% backed out of the total. Check against the receipt photo before claiming input tax credits.</p>
      <h2>4. How expenses were paid</h2><table class="t"><tbody>${Object.entries(paidWith).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money(v)}</td></tr>`).join('')}</tbody></table>
      <p class="small">Company card amounts should match the card statement; use these to reconcile.</p>
      <h2>5. Money collected in the field</h2><table class="t"><thead><tr><th>Method</th><th class="num">Jobs</th><th class="num">Amount</th></tr></thead><tbody>
        ${Object.entries(methods).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.n}</td><td class="num">${money(v.amt)}</td></tr>`).join('')}
        <tr class="sum"><td>Total collected</td><td class="num">${t.jobs}</td><td class="num">${money(t.collected)}</td></tr></tbody></table>
      <p>Job revenue recorded: <b>${money(t.revenue)}</b>; not collected on site: <b>${money(t.owing)}</b> (should appear as invoices / receivables). Cash and cheques should match deposits.</p>
      <h2>6. Mileage log</h2><p>${t.km.toLocaleString()} km recorded in the period, from odometer readings on each day report (CSV has every trip day).</p>
      ${nophoto.length ? `<h2>7. Receipts with no photo (${nophoto.length})</h2><table class="t"><tbody>${nophoto.map(e => `<tr><td>${T.niceDate(e.date)}</td><td>${esc(e.emp)}</td><td>${esc(e.r.vendor)}</td><td>${esc(e.r.category)}</td><td class="num">${money(e.total)}</td></tr>`).join('')}</tbody></table>` : ''}`;
  }

  function receiptBook(recs) {
    const ex = expenses(recs);
    return head('Receipt book', 'the accountant') + `<p>${ex.length} receipts, ${money(ex.reduce((a, e) => a + e.total, 0))} in total. Print with "Save as PDF" to send.</p>
      <div class="rcpt" style="grid-template-columns:repeat(3,1fr)">${ex.map((e, i) => `<figure style="break-inside:avoid">${e.r.photo ? `<img src="${e.r.photo}" style="height:auto;max-height:260px;object-fit:contain;background:#fff" alt="Receipt">` : '<div style="height:120px;display:grid;place-items:center;background:#f3f3f3">No photo</div>'}
        <figcaption><b>#${i + 1} ${esc(e.r.vendor)}</b> ${money(e.total)}<br>${T.niceDate(e.date)} · ${esc(e.emp)}<br>${esc(e.r.category)} · ${tax()} ${money(e.tax)}<br>${esc(e.r.paidWith)}${e.job ? '<br>Job: ' + esc(e.job.customer) : ''}</figcaption></figure>`).join('')}</div>`;
  }

  /* ---- CSV ---- */
  function exportCsv(what) {
    const recs = inRange(), name = `${T.slug(O.setup.company.name)}_${what}_${O.from}_to_${O.to}.csv`;
    let rows;
    if (what === 'payroll') {
      rows = [['Employee', 'Days', 'Regular hours', 'Overtime hours', 'Rate', 'Est gross wages', 'Receipts to repay', 'Personal km', 'Mileage allowance']];
      timesheets(recs).forEach(e => rows.push([e.name, e.recs.length, T.hrs(e.reg), T.hrs(e.ot), e.rate, e.gross.toFixed(2), e.reimburse.toFixed(2), e.personalKm, e.mileage.toFixed(2)]));
    } else if (what === 'time') {
      rows = [['Date', 'Employee', 'Start', 'Finish', 'Break minutes', 'Paid hours', 'Jobs', 'Vehicle', 'Odometer start', 'Odometer end', 'Km', 'Status']];
      recs.forEach(x => { const r = x.report; rows.push([r.date, r.employee.name, r.shift.clockIn, r.shift.clockOut, T.breakMinutes(r), T.hrs(T.dayMinutes(r)), r.jobs.length, r.vehicle.unit, r.vehicle.odoStart, r.vehicle.odoEnd, T.km(r), x.status]); });
    } else if (what === 'expenses') {
      rows = [['Date', 'Employee', 'Vendor', 'Category', 'Paid with', 'Before tax', tax(), 'Total', 'Litres', 'Job invoice', 'Job customer', 'Photo', 'Note']];
      expenses(recs).forEach(e => rows.push([e.date, e.emp, e.r.vendor, e.r.category, e.r.paidWith, (e.total - e.tax).toFixed(2), e.tax.toFixed(2), e.total.toFixed(2), e.r.litres || '', e.job ? e.job.invoiceNo : '', e.job ? e.job.customer : '', e.r.photo ? 'yes' : 'no', e.r.note || '']));
    } else if (what === 'jobs') {
      rows = [['Date', 'Tech', 'Invoice', 'Customer', 'Address', 'Type', 'Arrive', 'Leave', 'Hours', 'Result', 'Revenue', 'Collected', 'Method', 'Owing', 'Parts', 'Parts cost', 'Labour cost', 'Other job costs', 'Margin', 'Lead', 'Review asked']];
      jobs(recs).forEach(r => rows.push([r.date, r.emp, r.j.invoiceNo, r.j.customer, r.j.address, r.j.type, r.j.arrive, r.j.leave, T.hrs(r.mins), r.j.status, r.revenue.toFixed(2), r.collected.toFixed(2), (r.j.collected || {}).method, r.owing.toFixed(2), (r.j.parts || []).map(p => p.qty + ' x ' + p.name).join('; '), r.parts.toFixed(2), r.labour.toFixed(2), r.other.toFixed(2), r.margin.toFixed(2), r.j.lead, r.j.reviewAsked ? 'yes' : 'no']));
    } else if (what === 'collections') {
      rows = [['Date', 'Tech', 'Invoice', 'Customer', 'Job total', 'Collected', 'Method', 'Owing']];
      jobs(recs).forEach(r => rows.push([r.date, r.emp, r.j.invoiceNo, r.j.customer, r.revenue.toFixed(2), r.collected.toFixed(2), (r.j.collected || {}).method, r.owing.toFixed(2)]));
    }
    T.download(name, '﻿' + T.csv(rows), 'text/csv');
  }

  /* ---- SETUP ---- */
  function renderSetup() {
    const s = O.setup, c = s.company;
    const f = (k, label, type, note) => `<label class="fld"><span>${label}</span><input data-co="${k}" type="${type || 'text'}" value="${esc(c[k])}">${note ? `<small class="small">${note}</small>` : ''}</label>`;
    const crewUrl = c.crewUrl || (location.protocol.startsWith('http') ? new URL('crew.html', location.href).href : '');
    $('#panel-setup').innerHTML = `
      <div class="card"><h2>Send the setup to the crew's phones</h2>
        <p>The phones get the company name, the manager's contact, the employee names, vehicles, job types, expense categories and the parts list. <b>Pay rates stay on this computer.</b></p>
        <div class="row"><label class="fld grow"><span>Web address of the crew app</span><input data-co="crewUrl" value="${esc(crewUrl)}" placeholder="https://yourcompany.github.io/…/crew.html"></label>
          <button class="btn" data-act="copyLink">Copy setup link</button><button class="btn btn-q" data-act="dlSetup">Download setup file</button></div>
        <p class="small">Text or email the link to each employee. Opening it on their phone loads the setup. If the crew app is not on the web yet, send the setup file instead and they load it from Settings.</p></div>
      <div class="cols">
        <div class="card stack"><h2>Company</h2>
          ${f('name', 'Company name')}
          <div class="grid2">${f('managerName', 'Reports go to (name)')}${f('managerEmail', 'Manager email', 'email')}</div>
          <div class="grid3">${f('taxLabel', 'Sales tax name')}${f('taxRate', 'Tax rate %', 'number')}${f('mileageRate', 'Mileage $/km', 'number', 'Check this year\'s CRA rate')}</div>
          <div class="grid3">${f('otDaily', 'Overtime after h/day', 'number')}${f('otWeekly', 'Overtime after h/week', 'number')}${f('burdenPct', 'Employer costs on wages %', 'number', 'CPP, EI, WCB, vacation pay')}</div>
          <div class="grid3"><label class="fld"><span>Week starts</span><select data-co="weekStart">${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => `<option value="${i}" ${+c.weekStart === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
            ${f('payPeriodDays', 'Pay period length (days)', 'number')}${f('payPeriodAnchor', 'A pay period start date', 'date')}</div>
          <p class="small">Defaults follow Alberta: 8 h/day or 44 h/week overtime and 5% GST. Change them for another province or state.</p>
        </div>
        <div class="card"><h2>Employees</h2>
          <table class="t"><thead><tr><th>Name</th><th>Role</th><th>Pay $/h</th><th>Active</th><th></th></tr></thead><tbody>
          ${s.employees.map((e, i) => `<tr><td><input data-emp="${i}" data-k="name" value="${esc(e.name)}"></td><td><input data-emp="${i}" data-k="role" value="${esc(e.role || '')}"></td><td><input data-emp="${i}" data-k="payRate" type="number" step="0.25" style="width:90px" value="${esc(e.payRate || '')}"></td><td><input type="checkbox" data-emp="${i}" data-k="active" ${e.active !== false ? 'checked' : ''}></td><td><button class="btn btn-q btn-sm" data-act="delEmp" data-i="${i}">✕</button></td></tr>`).join('')}
          </tbody></table><button class="btn btn-q btn-sm" style="margin-top:8px" data-act="addEmpRow">+ Add employee</button></div>
      </div>
      <div class="card"><h2>Parts and materials list</h2><p class="small">The phones offer these names so spelling stays consistent. Cost is what you pay; it is used for job costing.</p>
        <div class="tscroll"><table class="t"><thead><tr><th>Code</th><th>Name</th><th>Unit</th><th>Your cost</th><th>Sell price</th><th></th></tr></thead><tbody>
        ${s.parts.map((p, i) => `<tr><td><input data-part="${i}" data-k="sku" value="${esc(p.sku)}" style="width:110px"></td><td><input data-part="${i}" data-k="name" value="${esc(p.name)}"></td><td><input data-part="${i}" data-k="unit" value="${esc(p.unit || '')}" style="width:70px"></td><td><input data-part="${i}" data-k="cost" type="number" step="0.01" value="${esc(p.cost)}" style="width:100px"></td><td><input data-part="${i}" data-k="price" type="number" step="0.01" value="${esc(p.price)}" style="width:100px"></td><td><button class="btn btn-q btn-sm" data-act="delPartRow" data-i="${i}">✕</button></td></tr>`).join('')}
        </tbody></table></div><button class="btn btn-q btn-sm" style="margin-top:8px" data-act="addPartRow">+ Add part</button></div>
      <div class="card"><h2>Lists on the phone</h2><p class="small">One per line.</p><div class="grid3">
        ${[['vehicles', 'Vehicles'], ['jobTypes', 'Types of job'], ['categories', 'Expense categories'], ['paidWith', 'Ways to pay for a receipt'], ['payMethods', 'Ways a customer pays']].map(([k, l]) => `<label class="fld"><span>${l}</span><textarea data-list="${k}" rows="7">${esc(s[k].join('\n'))}</textarea></label>`).join('')}
      </div><p class="small">Keep the words "own money" in the way an employee pays out of pocket: that is how the app knows to repay them. Keep "Fuel" as a category name to get litres and L/100 km.</p></div>`;
  }

  /* ---- BACKUP ---- */
  function renderBackup() {
    $('#panel-backup').innerHTML = `
      <div class="cols">
        <div class="card stack"><h2>Backup</h2><p>One file with the setup and every day report, photos included. Keep a copy somewhere other than this computer.</p>
          <button class="btn" data-act="backup">Download backup</button>
          <label class="btn btn-q photo-btn">Restore from a backup…<input type="file" id="restoreIn" accept=".json,application/json"></label>
          <p class="small">${O.days.length} day reports stored.</p></div>
        <div class="card stack"><h2>Demo data</h2><p>Loads a made-up furnace and duct company with four employees and three weeks of day reports, so you can see every screen and report before the crew starts. <b>It replaces what is here now.</b></p>
          <button class="btn btn-o" data-act="demo">Load demo company</button>
          <h3 style="margin-top:16px">Start fresh</h3><p class="small">Deletes every day report. The setup stays.</p>
          <button class="btn btn-bad" data-act="wipe">Delete all day reports</button></div>
      </div>`;
  }
  async function restore(data) {
    if (data.setup) { O.setup = mergeSetup(data.setup); saveSetup(); }
    await db.clear('days');
    O.days = [];
    for (const rec of data.days || []) { await db.put('days', rec.key, rec); O.days.push(rec); }
    applyPreset(); render();
  }

  /* ---------------- modal ---------------- */
  function openModal(html) { $('#modalIn').innerHTML = html; $('#modal').classList.add('on'); $('#modal').scrollTop = 0; }
  function closeModal() { $('#modal').classList.remove('on'); }

  /* ---------------- events ---------------- */
  async function onClick(e) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act, k = b.dataset.k;
    switch (a) {
      case 'tab': go(b.dataset.tab); break;
      case 'open': openReport(k); break;
      case 'closeModal': closeModal(); break;
      case 'zoom': { const lb = $('#lightbox'); lb.querySelector('img').src = b.src; lb.classList.add('on'); break; }
      case 'inboxShow': O.inboxShow = O.inboxShow === 'all' ? '' : 'all'; render(); break;
      case 'setStatus': {
        const x = O.days.find(y => y.key === k);
        if (b.dataset.s === 'flagged') { const n = prompt('What is wrong with this report? (kept as a note)', x.note || ''); if (n == null) return; x.note = n; }
        x.status = b.dataset.s; await db.put('days', k, x); closeModal(); render(); T.toast(b.dataset.s === 'approved' ? 'Approved' : 'Flagged'); break;
      }
      case 'approveClean': {
        let n = 0;
        for (const x of O.days.filter(y => y.status === 'new' && !T.checkDay(y.report).some(f => f.lvl !== 'info'))) { x.status = 'approved'; await db.put('days', x.key, x); n++; }
        render(); T.toast(n + ' approved. Reports with problems are left for you to open.'); break;
      }
      case 'addEmp': { const x = O.days.find(y => y.key === k); O.setup.employees.push({ id: x.report.employee.id || 'e-' + T.uid(), name: x.report.employee.name, role: '', payRate: '', active: true }); saveSetup(); closeModal(); go('setup'); T.toast('Added. Enter their pay rate.'); break; }
      case 'dlReport': { const x = O.days.find(y => y.key === k); T.download(`Tally_${T.slug(x.report.employee.name)}_${x.report.date}.json`, JSON.stringify(x.report)); break; }
      case 'delReport': if (confirm('Delete this day report? This cannot be undone.')) { await db.del('days', k); O.days = O.days.filter(y => y.key !== k); closeModal(); render(); } break;
      case 'csv': exportCsv(b.dataset.what); break;
      case 'printPanel': { const p = $('#panel-' + b.dataset.p); p.classList.add('printing'); window.print(); setTimeout(() => p.classList.remove('printing'), 1500); break; }
      case 'addEmpRow': O.setup.employees.push({ id: 'e-' + T.uid(), name: '', role: '', payRate: '', active: true }); saveSetup(); render(); break;
      case 'delEmp': if (confirm('Remove ' + (O.setup.employees[+b.dataset.i].name || 'this employee') + '? Their past reports stay, but lose their pay rate. Untick Active instead to keep it.')) { O.setup.employees.splice(+b.dataset.i, 1); saveSetup(); render(); } break;
      case 'addPartRow': O.setup.parts.push({ sku: '', name: '', unit: 'ea', cost: '', price: '' }); saveSetup(); render(); break;
      case 'delPartRow': O.setup.parts.splice(+b.dataset.i, 1); saveSetup(); render(); break;
      case 'dlSetup': T.download(`Tally-setup_${T.slug(O.setup.company.name)}.json`, JSON.stringify(T.decodeSetup(T.encodeSetup(O.setup)))); break;
      case 'copyLink': {
        const base = $('[data-co=crewUrl]').value.trim();
        if (!/^https?:\/\//.test(base)) { T.toast('Put the crew app on the web first, or send the setup file.'); return; }
        const link = base.split('#')[0] + '#setup=' + T.encodeSetup(O.setup);
        try { await navigator.clipboard.writeText(link); T.toast('Link copied. Paste it into a text or email to each employee.'); } catch (_) { prompt('Copy this link:', link); }
        break;
      }
      case 'backup': T.download(`Tally-backup_${T.slug(O.setup.company.name)}_${T.today()}.json`, JSON.stringify({ kind: 'tally-backup', v: T.FORMAT, savedAt: new Date().toISOString(), setup: O.setup, days: O.days })); break;
      case 'demo': {
        if (O.days.length && !confirm('Replace the current setup and all ' + O.days.length + ' day reports with the demo?')) return;
        const setup = T.demoSetup(), days = T.demoDays(setup, T.today());
        days.forEach(d => d.receipts.forEach(r => { if (r.photo === 'demo') r.photo = T.demoReceiptImage(r, d.date); }));
        O.setup = setup; saveSetup();
        await db.clear('days'); O.days = [];
        for (const d of days) {
          const rec = { key: recKey(d), report: d, status: d.date < T.addDays(T.today(), -3) && !T.checkDay(d).some(f => f.lvl !== 'info') ? 'approved' : 'new', note: '', importedAt: new Date().toISOString() };
          await db.put('days', rec.key, rec); O.days.push(rec);
        }
        O.preset = 'all'; applyPreset(); go('overview'); T.toast('Demo loaded: ' + days.length + ' day reports'); break;
      }
      case 'wipe': if (confirm('Delete all ' + O.days.length + ' day reports? Download a backup first if you might need them.')) { await db.clear('days'); O.days = []; render(); } break;
    }
  }

  async function onChange(e) {
    const el = e.target;
    if (el.id === 'fileIn') { importFiles(el.files); return; }
    if (el.id === 'restoreIn' && el.files[0]) {
      try { const data = JSON.parse(await T.readFile(el.files[0])); if (data.kind !== 'tally-backup') throw 0; if (confirm('Replace everything here with this backup (' + (data.days || []).length + ' day reports)?')) { await restore(data); T.toast('Backup restored'); } }
      catch (_) { T.toast('That is not a Tally backup file.'); }
      return;
    }
    if (el.id === 'reportSel') { O.report = el.value; render(); return; }
    if (el.id === 'expCat') { O.expCat = el.value; render(); return; }
    if (el.id === 'jobSort') { O.jobSort = el.value; render(); return; }
    const s = O.setup;
    if (el.dataset.co) { const k = el.dataset.co; s.company[k] = el.type === 'number' || k === 'weekStart' ? T.num(el.value) : el.value.trim(); saveSetup(); if (/payPeriod|weekStart/.test(k)) applyPreset(); T.toast('Saved'); return; }
    if (el.dataset.emp != null) { const x = s.employees[+el.dataset.emp]; x[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.dataset.k === 'payRate' ? T.num(el.value) : el.value.trim(); saveSetup(); T.toast('Saved'); return; }
    if (el.dataset.part != null) { const x = s.parts[+el.dataset.part]; x[el.dataset.k] = el.type === 'number' ? T.num(el.value) : el.value.trim(); saveSetup(); T.toast('Saved'); return; }
    if (el.dataset.list) { s[el.dataset.list] = el.value.split('\n').map(v => v.trim()).filter(Boolean); saveSetup(); T.toast('Saved'); }
  }

  init();
})();
