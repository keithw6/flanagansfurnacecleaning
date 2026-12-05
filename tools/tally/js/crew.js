/* Tally Crew - the phone app. One working day at a time:
   clock in/out and breaks, vehicle and odometer, each job (times, address,
   work done, parts used, money collected, leads, photos), receipts with a
   photo, then an end-of-day check and one report file sent to the manager.
   Everything is stored on the phone (IndexedDB) until it is sent. */
(function () {
  const db = T.db('tally-crew', ['kv', 'history']);
  const S = { setup: null, me: null, day: null, tab: 'today' };
  const $ = T.$, esc = T.esc;

  const freshDay = () => ({
    kind: 'tally-day', v: T.FORMAT, id: T.uid(), date: T.today(),
    company: { id: S.setup.company.id, name: S.setup.company.name },
    employee: { id: S.me.id || '', name: S.me.name || '' },
    shift: { clockIn: '', clockOut: '', breaks: [] },
    vehicle: { unit: S.me.vehicle || '', odoStart: '', odoEnd: '', preTrip: false, preTripIssues: '' },
    jobs: [], receipts: [],
    endOfDay: { safety: '', equipment: '', lowStock: '', notes: '', tomorrow: '', signed: '' },
    sentAt: null
  });

  let saveT;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => db.put('kv', 'day', S.day), 250); };
  const saveNow = () => db.put('kv', 'day', S.day);

  /* ---------------- start up ---------------- */
  async function init() {
    S.setup = (await db.get('kv', 'setup')) || T.DEFAULT_SETUP();
    S.me = (await db.get('kv', 'me')) || { id: '', name: '', vehicle: '' };
    if (location.hash.startsWith('#setup=')) {
      try { await applySetup(T.decodeSetup(location.hash.slice(7))); T.toast('Company setup loaded: ' + S.setup.company.name); }
      catch (e) { T.toast('That setup link is damaged. Ask your manager for a new one.'); }
      history.replaceState(null, '', location.pathname + location.search);
    }
    S.day = await db.get('kv', 'day');
    if (!S.day) { S.day = freshDay(); saveNow(); }
    T.$$('.nav button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
    $('#gearBtn').addEventListener('click', openSettings);
    $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    setInterval(() => { if (S.tab === 'today') tick(); }, 20000);
    render();
    if (!S.me.name) openSettings();
    if (location.protocol.startsWith('http') && 'serviceWorker' in navigator && !window.TALLY_SINGLE) navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  async function applySetup(setup) {
    if (!setup || setup.kind !== 'tally-setup') throw new Error('not a setup');
    S.setup = Object.assign(T.DEFAULT_SETUP(), setup, { company: Object.assign(T.DEFAULT_SETUP().company, setup.company) });
    await db.put('kv', 'setup', S.setup);
    if (S.day) { S.day.company = { id: S.setup.company.id, name: S.setup.company.name }; save(); }
  }

  function go(tab) {
    S.tab = tab;
    T.$$('.nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
    T.$$('.panel').forEach(p => p.classList.toggle('on', p.id === 'p-' + tab));
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    $('#topName').textContent = S.me.name || 'Tally Crew';
    $('#topSub').textContent = (S.setup.company.name || '') + ' · ' + T.niceDate(S.day.date);
    const bj = $('#bJobs'), br = $('#bRcpt');
    bj.textContent = S.day.jobs.length; bj.classList.toggle('hide', !S.day.jobs.length);
    br.textContent = S.day.receipts.length; br.classList.toggle('hide', !S.day.receipts.length);
    ({ today: renderToday, jobs: renderJobs, receipts: renderReceipts, send: renderSend })[S.tab]();
  }

  /* ---------------- TODAY ---------------- */
  const liveMinutes = () => {
    const s = S.day.shift, now = T.nowHM();
    if (!s.clockIn) return 0;
    const gross = T.span(s.clockIn, s.clockOut || now);
    const unpaid = s.breaks.filter(b => !b.paid).reduce((a, b) => a + T.span(b.start, b.end || now), 0);
    return Math.max(0, gross - unpaid);
  };
  const state = () => {
    const s = S.day.shift;
    if (S.day.sentAt) return 'sent';
    if (!s.clockIn) return 'off';
    if (s.clockOut) return 'done';
    if (s.breaks.some(b => !b.end)) return 'break';
    return 'on';
  };
  function tick() { const el = $('#bigClock'); if (el) el.textContent = fmtHM(liveMinutes()); }
  const fmtHM = m => Math.floor(m / 60) + 'h ' + T.pad(m % 60) + 'm';

  function renderToday() {
    const d = S.day, s = d.shift, st = state(), v = d.vehicle;
    const label = { off: 'Not started', on: 'On the clock', break: 'On break', done: 'Day finished', sent: 'Sent to manager' }[st];
    const color = { off: 'var(--muted)', on: 'var(--good)', break: 'var(--warn)', done: 'var(--brand)', sent: 'var(--good)' }[st];
    let main = '';
    if (st === 'off') main = `<button class="btn btn-big btn-good" data-act="clockIn">Start my day</button>`;
    if (st === 'on') main = `<div class="grid2"><button class="btn btn-big btn-q" data-act="breakStart">Start break</button><button class="btn btn-big" data-act="clockOut">Finish day</button></div>`;
    if (st === 'break') main = `<button class="btn btn-big btn-good" data-act="breakEnd">End break, back to work</button>`;
    if (st === 'done') main = `<button class="btn btn-big" data-act="goSend">Review and send my day ›</button>`;
    if (st === 'sent') main = `<button class="btn btn-big btn-good" data-act="newDay">Start a new day</button>`;
    const t = T.dayTotals(d);
    $('#p-today').innerHTML = `
      <div class="card clock">
        <div class="state" style="color:${color}">● ${label}</div>
        <div class="big" id="bigClock">${fmtHM(liveMinutes())}</div>
        <div class="small">paid time today</div>
        <div style="margin-top:12px">${main}</div>
        <div class="times">
          <label class="fld"><span>Date</span><input type="date" data-f="date" value="${esc(d.date)}"></label>
          <label class="fld"><span>Start</span><input type="time" data-f="shift.clockIn" value="${esc(s.clockIn)}"></label>
          <label class="fld"><span>Finish</span><input type="time" data-f="shift.clockOut" value="${esc(s.clockOut)}"></label>
          <div class="fld"><span>Breaks</span><button class="btn btn-q" data-act="addBreak">+ Add break</button></div>
        </div>
        ${s.breaks.map((b, i) => `
          <div class="row" style="text-align:left;margin-top:8px">
            <label class="fld grow"><span>Break from</span><input type="time" data-f="break.${i}.start" value="${esc(b.start)}"></label>
            <label class="fld grow"><span>to</span><input type="time" data-f="break.${i}.end" value="${esc(b.end)}"></label>
            <label class="chk" style="padding-bottom:10px"><input type="checkbox" data-f="break.${i}.paid" ${b.paid ? 'checked' : ''}> Paid</label>
            <button class="btn btn-q btn-sm" style="margin-bottom:6px" data-act="delBreak" data-i="${i}" aria-label="Remove break">✕</button>
          </div>`).join('')}
        <p class="small" style="margin:10px 0 0">Wrong time? Tap it and fix it. Your manager sees the final times.</p>
      </div>

      <div class="card">
        <h3>Vehicle</h3>
        <div class="grid2">
          <label class="fld" style="grid-column:1/-1"><span>Vehicle</span>
            <select data-f="vehicle.unit"><option value="">None today</option>${S.setup.vehicles.map(x => `<option ${x === v.unit ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
          <label class="fld"><span>Odometer start (km)</span><input inputmode="numeric" data-f="vehicle.odoStart" value="${esc(v.odoStart)}" placeholder="e.g. 148210"></label>
          <label class="fld"><span>Odometer end (km)</span><input inputmode="numeric" data-f="vehicle.odoEnd" value="${esc(v.odoEnd)}"></label>
        </div>
        <label class="chk" style="margin-top:10px"><input type="checkbox" data-f="vehicle.preTrip" ${v.preTrip ? 'checked' : ''}> Walk-around done: tires, lights, fluids, load secured</label>
        <label class="fld" style="margin-top:8px"><span>Anything wrong with the vehicle?</span><input data-f="vehicle.preTripIssues" value="${esc(v.preTripIssues)}" placeholder="Leave blank if fine"></label>
        ${t.km ? `<p class="small" style="margin:8px 0 0">${t.km.toLocaleString()} km today</p>` : ''}
      </div>

      <div class="stats">
        <button class="stat" data-act="tab" data-tab="jobs" style="border:0;text-align:left;cursor:pointer"><b>${t.jobs}</b><span>Jobs</span></button>
        <button class="stat" data-act="tab" data-tab="receipts" style="border:0;text-align:left;cursor:pointer"><b>${T.money(t.receipts)}</b><span>Receipts</span></button>
        <div class="stat"><b>${t.km || 0}</b><span>km</span></div>
      </div>`;
  }

  /* ---------------- JOBS ---------------- */
  function renderJobs() {
    const jobs = S.day.jobs;
    $('#p-jobs').innerHTML = `
      <button class="btn btn-big" data-act="newJob" style="margin-bottom:12px">+ Add a job</button>
      ${jobs.length ? jobs.map((j, i) => `
        <button class="item" data-act="editJob" data-i="${i}">
          ${j.photos && j.photos[0] ? `<img src="${j.photos[0]}" alt="">` : `<div class="thumb" style="display:grid;place-items:center;font-size:1.4rem">🔧</div>`}
          <div class="t"><b>${esc(j.customer || 'Job ' + (i + 1))}</b>
            <small>${esc(j.arrive || '--:--')}–${esc(j.leave || '--:--')} · ${esc(j.type || '')}${j.parts && j.parts.length ? ' · ' + j.parts.length + ' part' + (j.parts.length > 1 ? 's' : '') : ''}</small><br>
            <small>${esc(j.address || 'No address yet')}</small></div>
          <span class="tag ${j.status === 'Completed' ? 'good' : j.status ? 'warn' : ''}">${esc(j.status || 'Open')}</span>
        </button>`).join('') : `<div class="empty">No jobs yet today.<br>Tap <b>Add a job</b> when you arrive at the first one.</div>`}`;
  }

  const jobForm = (j, i) => {
    const opt = (list, val) => list.map(x => `<option ${x === val ? 'selected' : ''}>${esc(x)}</option>`).join('');
    const statuses = ['Completed', 'Callback needed', 'Quote given', 'Parts on order', 'Customer not home', 'In progress'];
    return `
      <div class="hd"><h2>${i == null ? 'New job' : 'Job ' + (i + 1)}</h2><button class="btn btn-q btn-sm" data-act="closeSheet">Cancel</button></div>
      <div class="stack" id="jobForm">
        <label class="fld"><span>Customer name</span><input name="customer" value="${esc(j.customer)}" autocomplete="off"></label>
        <label class="fld"><span>Address</span><input name="address" value="${esc(j.address)}" autocomplete="off"></label>
        <div class="row"><button class="btn btn-q btn-sm" data-act="gps">📍 Save my location</button><span class="small" id="gpsOut">${j.gps ? 'Location saved (' + j.gps.lat.toFixed(4) + ', ' + j.gps.lng.toFixed(4) + ')' : ''}</span></div>
        <div class="grid2">
          <label class="fld"><span>Customer phone</span><input name="phone" type="tel" value="${esc(j.phone)}"></label>
          <label class="fld"><span>Work order / invoice #</span><input name="invoiceNo" value="${esc(j.invoiceNo)}"></label>
        </div>
        <label class="fld"><span>Type of job</span><select name="type">${opt(S.setup.jobTypes, j.type)}</select></label>
        <div class="grid2">
          <div class="fld"><span>Arrived</span><input type="time" name="arrive" value="${esc(j.arrive)}"><button class="btn btn-q btn-sm" data-act="nowInto" data-n="arrive">Arrived now</button></div>
          <div class="fld"><span>Left</span><input type="time" name="leave" value="${esc(j.leave)}"><button class="btn btn-q btn-sm" data-act="nowInto" data-n="leave">Leaving now</button></div>
        </div>
        <label class="fld"><span>Work done</span><textarea name="workDone" placeholder="What you did, what you found">${esc(j.workDone)}</textarea></label>

        <div class="card tight" style="margin:0">
          <h4 style="margin-top:0">Parts and materials used</h4>
          <div id="partsList">${(j.parts || []).map(partRow).join('')}</div>
          <button class="btn btn-q btn-sm" style="margin-top:8px" data-act="addPart">+ Add part</button>
          <datalist id="partsDL">${S.setup.parts.map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>
        </div>

        <label class="fld"><span>Result</span><select name="status">${opt(statuses, j.status || 'Completed')}</select></label>
        <label class="fld"><span>Job total (what the customer is charged)</span><input name="charge" inputmode="decimal" value="${esc(j.charge)}" placeholder="0.00"></label>
        <div class="grid2">
          <label class="fld"><span>Collected now</span><input name="collectedAmount" inputmode="decimal" value="${esc((j.collected || {}).amount)}" placeholder="0.00"></label>
          <label class="fld"><span>How</span><select name="collectedMethod">${opt(S.setup.payMethods, (j.collected || {}).method)}</select></label>
        </div>
        <label class="fld"><span>Sales lead or extra work spotted</span><input name="lead" value="${esc(j.lead)}" placeholder="e.g. furnace 22 yrs old, asked about a new one"></label>
        <label class="chk"><input type="checkbox" name="reviewAsked" ${j.reviewAsked ? 'checked' : ''}> I asked the customer for a review</label>

        <div>
          <span class="small" style="font-weight:600">Photos (before / after)</span>
          <div class="thumbs" id="jobPhotos">${(j.photos || []).map((p, k) => `<div class="ph"><img src="${p}" alt=""><button data-act="delJobPhoto" data-k="${k}" aria-label="Remove photo">×</button></div>`).join('')}</div>
          <label class="btn btn-q photo-btn" style="margin-top:8px">📷 Add photo<input type="file" accept="image/*" capture="environment" multiple id="jobPhotoIn"></label>
        </div>

        <button class="btn btn-big" data-act="saveJob" data-i="${i == null ? '' : i}">Save job</button>
        ${i == null ? '' : `<button class="btn btn-q" style="width:100%" data-act="delJob" data-i="${i}">Delete this job</button>`}
      </div>`;
  };
  const partRow = p => `<div class="parts-row"><input list="partsDL" class="pName" placeholder="Part or material" value="${esc(p.name)}"><input class="pQty" inputmode="decimal" value="${esc(p.qty == null ? 1 : p.qty)}" aria-label="Quantity"><button data-act="delPart" aria-label="Remove part">×</button></div>`;
  let draftJob = null;

  function readJobForm() {
    const f = $('#jobForm'), val = n => (f.querySelector(`[name=${n}]`) || {}).value || '';
    const j = draftJob;
    ['customer', 'address', 'phone', 'invoiceNo', 'type', 'arrive', 'leave', 'workDone', 'status', 'lead'].forEach(n => { j[n] = val(n).trim(); });
    j.reviewAsked = f.querySelector('[name=reviewAsked]').checked;
    j.charge = T.num(val('charge')) || '';
    j.collected = { amount: T.num(val('collectedAmount')) || '', method: val('collectedMethod') };
    j.parts = T.$$('.parts-row', f).map(r => {
      const name = r.querySelector('.pName').value.trim(), cat = S.setup.parts.find(p => p.name === name);
      return { name, qty: T.num(r.querySelector('.pQty').value) || 1, sku: cat ? cat.sku : '', unitCost: cat ? cat.cost : '' };
    }).filter(p => p.name);
    return j;
  }

  /* ---------------- RECEIPTS ---------------- */
  function renderReceipts() {
    const r = S.day.receipts, t = T.dayTotals(S.day);
    $('#p-receipts').innerHTML = `
      <label class="btn btn-big photo-btn" style="margin-bottom:8px">📷 Snap a receipt<input type="file" accept="image/*" capture="environment" id="quickRcpt"></label>
      <button class="btn btn-q" style="width:100%;margin-bottom:12px" data-act="newRcpt">Add without a photo</button>
      ${r.length ? `<div class="card tight"><div class="row" style="align-items:center"><div class="grow"><div class="small">Today</div><div class="big-total">${T.money(t.receipts)}</div></div>
        <div class="right small">${esc(S.setup.company.taxLabel)} ${T.money(t.tax)}${t.reimburse ? `<br><b style="color:var(--accent)">Owed to you ${T.money(t.reimburse)}</b>` : ''}</div></div></div>` : ''}
      ${r.length ? r.map((x, i) => `
        <button class="item" data-act="editRcpt" data-i="${i}">
          ${x.photo ? `<img src="${x.photo}" alt="">` : `<div class="thumb" style="display:grid;place-items:center">🧾</div>`}
          <div class="t"><b>${esc(x.vendor || 'Receipt')}</b><small>${esc(x.category)} · ${esc(x.paidWith)}</small></div>
          <b class="num">${T.money(T.num(x.total))}</b>
        </button>`).join('') : `<div class="empty">No receipts yet. Gas, parts, supplies: snap every one.</div>`}`;
  }

  let draftRcpt = null;
  const rcptForm = (x, i) => {
    const opt = (list, val) => list.map(v => `<option ${v === val ? 'selected' : ''}>${esc(v)}</option>`).join('');
    return `
      <div class="hd"><h2>${i == null ? 'New receipt' : 'Receipt'}</h2><button class="btn btn-q btn-sm" data-act="closeSheet">Cancel</button></div>
      <div class="stack" id="rcptForm">
        <div id="rcptPhoto">${x.photo ? `<img src="${x.photo}" alt="Receipt photo" style="width:100%;max-height:300px;object-fit:contain;border-radius:10px;background:var(--soft)">` : ''}</div>
        <label class="btn btn-q photo-btn">${x.photo ? '📷 Retake photo' : '📷 Add photo'}<input type="file" accept="image/*" capture="environment" id="rcptPhotoIn"></label>
        <label class="fld"><span>Store / vendor</span><input name="vendor" value="${esc(x.vendor)}" placeholder="e.g. Shell, Home Depot"></label>
        <label class="fld"><span>What was it for?</span><select name="category">${opt(S.setup.categories, x.category)}</select></label>
        <div class="grid2">
          <label class="fld"><span>Total paid</span><input name="total" inputmode="decimal" value="${esc(x.total)}" placeholder="0.00"></label>
          <label class="fld"><span>${esc(S.setup.company.taxLabel)} on receipt</span><input name="tax" inputmode="decimal" value="${esc(x.tax)}" placeholder="auto"></label>
        </div>
        <label class="fld ${x.category === 'Fuel' ? '' : 'hide'}" id="litresF"><span>Litres</span><input name="litres" inputmode="decimal" value="${esc(x.litres)}"></label>
        <label class="fld"><span>Paid with</span><select name="paidWith">${opt(S.setup.paidWith, x.paidWith)}</select></label>
        <label class="fld"><span>For which job? (optional)</span><select name="jobId"><option value="">General / not for one job</option>${S.day.jobs.map((j, k) => `<option value="${j.id}" ${j.id === x.jobId ? 'selected' : ''}>${esc(j.customer || 'Job ' + (k + 1))}</option>`).join('')}</select></label>
        <label class="fld"><span>Note</span><input name="note" value="${esc(x.note)}"></label>
        <button class="btn btn-big" data-act="saveRcpt" data-i="${i == null ? '' : i}">Save receipt</button>
        ${i == null ? '' : `<button class="btn btn-q" style="width:100%" data-act="delRcpt" data-i="${i}">Delete this receipt</button>`}
      </div>`;
  };
  function readRcptForm() {
    const f = $('#rcptForm'), val = n => (f.querySelector(`[name=${n}]`) || {}).value || '';
    const x = draftRcpt;
    ['vendor', 'category', 'paidWith', 'jobId', 'note'].forEach(n => { x[n] = val(n).trim(); });
    x.total = T.num(val('total'));
    x.tax = val('tax').trim() === '' ? T.taxFromTotal(x.total, T.num(S.setup.company.taxRate)) : T.num(val('tax'));
    x.litres = x.category === 'Fuel' ? T.num(val('litres')) || '' : '';
    return x;
  }

  /* ---------------- SEND ---------------- */
  function renderSend() {
    const d = S.day, e = d.endOfDay, t = T.dayTotals(d);
    const flags = T.checkDay(d, { forSend: true });
    const blockers = flags.filter(f => f.lvl === 'bad' && f.msg !== 'Not signed' && !/Safety/.test(f.msg));
    $('#p-send').innerHTML = `
      ${d.sentAt ? `<div class="flag ok" style="margin:0 0 12px">Sent ${new Date(d.sentAt).toLocaleString('en-CA', { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' })}. You can send it again if anything changed.</div>` : ''}
      <div class="card">
        <h3>${T.niceDate(d.date)}</h3>
        <div class="stats">
          <div class="stat"><b>${T.hrs(t.minutes)}</b><span>Hours</span></div>
          <div class="stat"><b>${t.jobs}</b><span>Jobs</span></div>
          <div class="stat"><b>${t.km}</b><span>km</span></div>
          <div class="stat"><b>${T.money(t.receipts)}</b><span>Receipts</span></div>
          <div class="stat"><b>${T.money(t.collected)}</b><span>Collected</span></div>
          <div class="stat"><b>${T.money(t.reimburse)}</b><span>Owed to you</span></div>
        </div>
        <h4>Check before sending</h4>
        ${flags.filter(f => f.msg !== 'Not signed').map(f => `<div class="flag ${f.lvl}">${esc(f.msg)}</div>`).join('') || '<div class="flag ok">Everything is filled in.</div>'}
      </div>
      <div class="card stack">
        <h3>End of day</h3>
        <label class="fld"><span>Any injury, near miss or property damage today?</span><textarea data-f="eod.safety" placeholder="Leave blank if none">${esc(e.safety)}</textarea></label>
        <label class="fld"><span>Equipment or vehicle that needs repair</span><input data-f="eod.equipment" value="${esc(e.equipment)}" placeholder="Leave blank if none"></label>
        <label class="fld"><span>Supplies or parts running low on the truck</span><input data-f="eod.lowStock" value="${esc(e.lowStock)}" placeholder="e.g. filters 16x25, foil tape"></label>
        <label class="fld"><span>Notes for the manager</span><textarea data-f="eod.notes">${esc(e.notes)}</textarea></label>
        <label class="fld"><span>Anything booked or needed for tomorrow</span><input data-f="eod.tomorrow" value="${esc(e.tomorrow)}"></label>
        <label class="fld"><span>Type your full name to confirm these hours and receipts are true</span><input data-f="eod.signed" value="${esc(e.signed)}" autocomplete="name"></label>
      </div>
      <button class="btn btn-big btn-good" data-act="send" ${blockers.length ? 'disabled' : ''}>📤 Send my day to ${esc(S.setup.company.managerName || 'the manager')}</button>
      ${blockers.length ? '<p class="small" style="text-align:center">Fix the red items above first.</p>' : ''}
      <p class="small" style="text-align:center">Your phone's share menu opens. Pick email or text and send the attached file.</p>
      <button class="btn btn-q" style="width:100%" data-act="copySummary">Copy a text summary</button>`;
  }

  function summaryText(d) {
    const t = T.dayTotals(d), s = d.shift, L = [];
    L.push(`${d.employee.name || 'Employee'} - ${T.niceDate(d.date)} (${d.company.name})`);
    L.push(`Hours: ${s.clockIn || '?'} to ${s.clockOut || '?'}, breaks ${t.breakMinutes} min, paid ${T.hrs(t.minutes)} h`);
    if (d.vehicle.unit) L.push(`Vehicle: ${d.vehicle.unit}, ${d.vehicle.odoStart || '?'} to ${d.vehicle.odoEnd || '?'} km (${t.km} km)`);
    L.push('', `Jobs (${t.jobs}):`);
    d.jobs.forEach((j, i) => L.push(`${i + 1}. ${j.arrive || '?'}-${j.leave || '?'} ${j.customer || ''}, ${j.address || ''} [${j.status || ''}]` + (j.parts.length ? ` Parts: ${j.parts.map(p => p.qty + ' x ' + p.name).join('; ')}` : '') + (T.num((j.collected || {}).amount) ? ` Collected ${T.money(T.num(j.collected.amount))} ${j.collected.method}` : '')));
    L.push('', `Receipts (${d.receipts.length}): ${T.money(t.receipts)}, ${S.setup.company.taxLabel} ${T.money(t.tax)}, owed to employee ${T.money(t.reimburse)}`);
    d.receipts.forEach(r => L.push(`- ${r.vendor || '?'} ${r.category} ${T.money(T.num(r.total))} (${r.paidWith})`));
    const e = d.endOfDay;
    if (e.safety) L.push('', 'SAFETY: ' + e.safety);
    if (e.equipment) L.push('Equipment: ' + e.equipment);
    if (e.lowStock) L.push('Running low: ' + e.lowStock);
    if (e.notes) L.push('Notes: ' + e.notes);
    if (e.tomorrow) L.push('Tomorrow: ' + e.tomorrow);
    L.push('', 'Signed: ' + (e.signed || '(not signed)'));
    return L.join('\n');
  }

  async function send() {
    const d = S.day;
    if (!d.endOfDay.signed.trim()) { T.toast('Type your name at the bottom to sign.'); $('[data-f="eod.signed"]').focus(); return; }
    d.employee = { id: S.me.id || '', name: S.me.name || d.endOfDay.signed };
    d.company = { id: S.setup.company.id, name: S.setup.company.name };
    d.submittedAt = new Date().toISOString();
    d.totals = T.dayTotals(d);
    const name = `Tally_${T.slug(d.employee.name)}_${d.date}.json`;
    const json = JSON.stringify(d);
    const file = new File([json], name, { type: 'application/json' });
    const text = summaryText(d);
    const subject = `Day report: ${d.employee.name}, ${T.niceDate(d.date)}`;
    let shared = false;
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: subject, text });
        shared = true;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') { T.toast('Not sent. Tap Send again when ready.'); return; }
    }
    if (!shared) {
      T.download(name, json);
      const to = S.setup.company.managerEmail || '';
      setTimeout(() => { location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text + '\n\n(Attach the file ' + name + ' from your Downloads.)')}`; }, 600);
    }
    d.sentAt = new Date().toISOString();
    await saveNow();
    await db.put('history', d.date + '|' + d.id, d);
    pruneHistory();
    T.toast('Day sent. Nice work.');
    render();
  }
  async function pruneHistory() {
    const keys = (await db.keys('history')).sort();
    const cut = T.addDays(T.today(), -45);
    for (const k of keys) if (k.split('|')[0] < cut) await db.del('history', k);
  }

  /* ---------------- SETTINGS ---------------- */
  async function openSettings() {
    const emps = S.setup.employees || [], hist = (await db.all('history')).sort((a, b) => b.date.localeCompare(a.date));
    openSheet(`
      <div class="hd"><h2>Settings</h2><button class="btn btn-q btn-sm" data-act="closeSheet">Done</button></div>
      <div class="card stack">
        <h3>You</h3>
        ${emps.length ? `<label class="fld"><span>Who are you?</span><select id="meSel"><option value="">Pick your name</option>${emps.map(e => `<option value="${e.id}" ${e.id === S.me.id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}<option value="__other">Someone else (type it)</option></select></label>` : ''}
        <label class="fld ${emps.length && S.me.id ? 'hide' : ''}" id="meNameF"><span>Your name</span><input id="meName" value="${esc(S.me.name)}" autocomplete="name"></label>
        <label class="fld"><span>Your usual vehicle</span><select id="meVeh"><option value="">None</option>${S.setup.vehicles.map(v => `<option ${v === S.me.vehicle ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <button class="btn" data-act="saveMe">Save</button>
      </div>
      <div class="card stack">
        <h3>Company</h3>
        <p class="small" style="margin:0">${S.setup.employees.length ? `Set up for <b>${esc(S.setup.company.name)}</b>. Reports go to ${esc(S.setup.company.managerName || 'the manager')} ${S.setup.company.managerEmail ? '(' + esc(S.setup.company.managerEmail) + ')' : ''}.` : 'Not set up yet. Your manager sends you a setup link or file from the office app. Until then the app uses standard job types and expense categories.'}</p>
        <label class="btn btn-q photo-btn">Load setup file<input type="file" accept=".json,application/json" id="setupIn"></label>
      </div>
      <div class="card">
        <h3>Days already sent</h3>
        ${hist.length ? hist.slice(0, 20).map(h => `<div class="row" style="align-items:center;margin-top:6px"><div class="grow">${T.niceDate(h.date)}<br><span class="small">${T.hrs(T.dayMinutes(h))} h · ${h.jobs.length} jobs · ${T.money(T.dayTotals(h).receipts)}</span></div><button class="btn btn-q btn-sm" data-act="resend" data-k="${esc(h.date + '|' + h.id)}">Send again</button></div>`).join('') : '<p class="small">None yet. Sent days are kept on this phone for 45 days.</p>'}
      </div>
      <div class="card stack">
        <h3>Try it out</h3>
        <p class="small" style="margin:0">Fills today with a made-up day so you can see how it works. It replaces anything not yet sent.</p>
        <button class="btn btn-q" data-act="sample">Load a sample day</button>
        <button class="btn btn-q" data-act="wipeDay">Clear today and start over</button>
      </div>
      <p class="small">Tally Crew keeps everything on this phone until you send it. Nothing is uploaded anywhere.</p>`);
  }

  /* ---------------- sheet ---------------- */
  function openSheet(html) { $('#sheetIn').innerHTML = html; $('#sheet').classList.add('on'); $('#sheetIn').scrollTop = 0; document.body.style.overflow = 'hidden'; }
  function closeSheet() { $('#sheet').classList.remove('on'); document.body.style.overflow = ''; draftJob = null; draftRcpt = null; }

  /* ---------------- events ---------------- */
  async function onClick(e) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act, d = S.day, i = b.dataset.i === '' || b.dataset.i == null ? null : +b.dataset.i;
    if (b.tagName === 'BUTTON') e.preventDefault();
    switch (a) {
      case 'tab': go(b.dataset.tab); break;
      case 'clockIn': if (d.date !== T.today() && !d.jobs.length && !d.receipts.length) d.date = T.today(); d.shift.clockIn = T.nowHM(); save(); render(); T.toast('Clocked in at ' + d.shift.clockIn); break;
      case 'breakStart': d.shift.breaks.push({ start: T.nowHM(), end: '', paid: false }); save(); render(); break;
      case 'breakEnd': { const br = d.shift.breaks.find(x => !x.end); if (br) br.end = T.nowHM(); save(); render(); break; }
      case 'clockOut': if (d.shift.breaks.some(x => !x.end)) d.shift.breaks.forEach(x => { if (!x.end) x.end = T.nowHM(); }); d.shift.clockOut = T.nowHM(); save(); render(); T.toast('Finished at ' + d.shift.clockOut); break;
      case 'addBreak': d.shift.breaks.push({ start: '', end: '', paid: false }); save(); render(); break;
      case 'delBreak': d.shift.breaks.splice(i, 1); save(); render(); break;
      case 'goSend': go('send'); break;
      case 'newDay':
        if (!d.sentAt && (d.jobs.length || d.receipts.length || d.shift.clockIn) && !confirm('Today has not been sent. Start a new day anyway? It will be lost.')) return;
        S.day = freshDay(); await saveNow(); go('today'); break;
      case 'newJob': draftJob = { id: T.uid(), parts: [], photos: [], arrive: T.nowHM(), type: S.setup.jobTypes[0], status: 'Completed' }; openSheet(jobForm(draftJob, null)); break;
      case 'editJob': draftJob = JSON.parse(JSON.stringify(d.jobs[i])); openSheet(jobForm(draftJob, i)); break;
      case 'nowInto': $(`[name=${b.dataset.n}]`).value = T.nowHM(); break;
      case 'addPart': $('#partsList').insertAdjacentHTML('beforeend', partRow({ name: '', qty: 1 })); T.$$('#partsList .pName').pop().focus(); break;
      case 'delPart': b.closest('.parts-row').remove(); break;
      case 'delJobPhoto': readJobForm(); draftJob.photos.splice(+b.dataset.k, 1); $('#jobPhotos').innerHTML = draftJob.photos.map((p, k) => `<div class="ph"><img src="${p}" alt=""><button data-act="delJobPhoto" data-k="${k}">×</button></div>`).join(''); break;
      case 'gps':
        if (!navigator.geolocation) { T.toast('Location is not available on this phone.'); break; }
        $('#gpsOut').textContent = 'Finding you…';
        navigator.geolocation.getCurrentPosition(p => { draftJob.gps = { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }; $('#gpsOut').textContent = 'Location saved (±' + draftJob.gps.acc + ' m)'; },
          () => { $('#gpsOut').textContent = 'Could not get location. Type the address instead.'; }, { enableHighAccuracy: true, timeout: 12000 });
        break;
      case 'saveJob': {
        const j = readJobForm();
        if (!j.customer && !j.address) { T.toast('Add a customer name or address.'); return; }
        if (i == null) d.jobs.push(j); else d.jobs[i] = j;
        d.jobs.sort((x, y) => (x.arrive || '99').localeCompare(y.arrive || '99'));
        save(); closeSheet(); render(); T.toast('Job saved'); break;
      }
      case 'delJob': if (confirm('Delete this job?')) { const id = d.jobs[i].id; d.jobs.splice(i, 1); d.receipts.forEach(r => { if (r.jobId === id) r.jobId = ''; }); save(); closeSheet(); render(); } break;
      case 'newRcpt': draftRcpt = { id: T.uid(), time: T.nowHM(), category: S.setup.categories[0], paidWith: S.setup.paidWith[0] }; openSheet(rcptForm(draftRcpt, null)); break;
      case 'editRcpt': draftRcpt = JSON.parse(JSON.stringify(d.receipts[i])); openSheet(rcptForm(draftRcpt, i)); break;
      case 'saveRcpt': {
        const x = readRcptForm();
        if (!x.total) { T.toast('Enter the total.'); $('[name=total]').focus(); return; }
        if (i == null) d.receipts.push(x); else d.receipts[i] = x;
        save(); closeSheet(); render(); T.toast('Receipt saved'); break;
      }
      case 'delRcpt': if (confirm('Delete this receipt?')) { d.receipts.splice(i, 1); save(); closeSheet(); render(); } break;
      case 'send': send(); break;
      case 'copySummary': try { await navigator.clipboard.writeText(summaryText(d)); T.toast('Summary copied'); } catch (_) { T.toast('Could not copy on this phone'); } break;
      case 'closeSheet': closeSheet(); break;
      case 'saveMe': {
        const sel = $('#meSel'), emp = sel && sel.value && sel.value !== '__other' ? S.setup.employees.find(x => x.id === sel.value) : null;
        S.me = { id: emp ? emp.id : '', name: emp ? emp.name : $('#meName').value.trim(), vehicle: $('#meVeh').value };
        if (!S.me.name) { T.toast('Enter your name.'); return; }
        await db.put('kv', 'me', S.me);
        d.employee = { id: S.me.id, name: S.me.name };
        if (!d.vehicle.unit) d.vehicle.unit = S.me.vehicle;
        save(); closeSheet(); render(); T.toast('Saved'); break;
      }
      case 'resend': { const h = await db.get('history', b.dataset.k); if (h) { const was = S.day; S.day = h; closeSheet(); await send().catch(() => {}); S.day = was; render(); } break; }
      case 'sample': if (confirm('Replace today with a sample day?')) { S.day = sampleDay(); await saveNow(); closeSheet(); go('today'); } break;
      case 'wipeDay': if (confirm('Clear everything entered today?')) { S.day = freshDay(); await saveNow(); closeSheet(); go('today'); } break;
    }
  }

  function setPath(path, value) {
    const d = S.day, p = path.split('.');
    if (p[0] === 'date') d.date = value;
    else if (p[0] === 'shift') d.shift[p[1]] = value;
    else if (p[0] === 'break') d.shift.breaks[+p[1]][p[2]] = value;
    else if (p[0] === 'vehicle') d.vehicle[p[1]] = value;
    else if (p[0] === 'eod') d.endOfDay[p[1]] = value;
    save();
  }
  function onInput(e) {
    const f = e.target.dataset.f;
    if (f && e.target.type !== 'checkbox' && e.target.tagName !== 'SELECT') setPath(f, e.target.value);
  }
  async function onChange(e) {
    const el = e.target, f = el.dataset.f;
    if (f) {
      setPath(f, el.type === 'checkbox' ? el.checked : el.value);
      // Re-render only where the screen layout depends on it; re-rendering on a
      // text field would steal focus from the next field the user tapped.
      if (el.tagName === 'SELECT' || f === 'date' || f.startsWith('shift.')) { const y = window.scrollY; render(); window.scrollTo(0, y); }
      else if (el.type === 'time') tick();
      return;
    }
    if (el.id === 'meSel') { $('#meNameF').classList.toggle('hide', el.value !== '__other' && el.value !== ''); return; }
    if (el.name === 'category' && $('#litresF')) { $('#litresF').classList.toggle('hide', el.value !== 'Fuel'); return; }
    if (el.id === 'setupIn' && el.files[0]) {
      try { await applySetup(JSON.parse(await T.readFile(el.files[0]))); T.toast('Setup loaded: ' + S.setup.company.name); openSettings(); render(); }
      catch (_) { T.toast('That is not a Tally setup file.'); }
      return;
    }
    if (el.id === 'jobPhotoIn' && el.files.length) {
      readJobForm();
      for (const file of el.files) { try { draftJob.photos.push(await T.shrinkImage(file, 1280, 0.6)); } catch (_) {} }
      $('#jobPhotos').innerHTML = draftJob.photos.map((p, k) => `<div class="ph"><img src="${p}" alt=""><button data-act="delJobPhoto" data-k="${k}">×</button></div>`).join('');
      el.value = '';
      return;
    }
    if ((el.id === 'quickRcpt' || el.id === 'rcptPhotoIn') && el.files[0]) {
      let photo;
      try { photo = await T.shrinkImage(el.files[0], 1600, 0.65); } catch (_) { T.toast('Could not read that photo.'); return; }
      if (el.id === 'quickRcpt') {
        draftRcpt = { id: T.uid(), time: T.nowHM(), category: S.setup.categories[0], paidWith: S.setup.paidWith[0], photo };
        openSheet(rcptForm(draftRcpt, null));
        setTimeout(() => { const v = $('[name=vendor]'); if (v) v.focus(); }, 200);
      } else {
        readRcptForm(); draftRcpt.photo = photo;
        $('#rcptPhoto').innerHTML = `<img src="${photo}" alt="Receipt photo" style="width:100%;max-height:300px;object-fit:contain;border-radius:10px;background:var(--soft)">`;
      }
      el.value = '';
    }
  }

  /* ---------------- sample day for demos ---------------- */
  function sampleDay() {
    const d = freshDay();
    const p = name => { const c = S.setup.parts.find(x => x.name === name); return { name, qty: 1, sku: c ? c.sku : '', unitCost: c ? c.cost : '' }; };
    d.employee = { id: S.me.id, name: S.me.name || 'Sample Employee' };
    d.shift = { clockIn: '07:32', clockOut: '16:48', breaks: [{ start: '12:05', end: '12:35', paid: false }] };
    d.vehicle = { unit: S.setup.vehicles[0] || 'Truck 1', odoStart: '148210', odoEnd: '148297', preTrip: true, preTripIssues: '' };
    const j1 = { id: T.uid(), customer: 'R. Patel', address: '42 Saddlecrest Way NE', phone: '', invoiceNo: 'W-1041', type: S.setup.jobTypes[0], arrive: '08:10', leave: '10:25', workDone: 'Full system clean, 14 vents. Replaced filter.', parts: [Object.assign(p('Furnace filter 16x25x1'), { qty: 1 })], status: 'Completed', charge: 389, collected: { amount: 389, method: 'Card' }, lead: 'Asked about a humidifier', reviewAsked: true, photos: [] };
    const j2 = { id: T.uid(), customer: 'Linda M.', address: '118 Cityscape Dr NE', phone: '', invoiceNo: 'W-1042', type: S.setup.jobTypes[0], arrive: '10:55', leave: '12:00', workDone: 'Dryer vent clean, bird nest removed at exterior hood.', parts: [p('Foil tape (roll)')], status: 'Completed', charge: 149, collected: { amount: 149, method: 'E-transfer' }, lead: '', reviewAsked: true, photos: [] };
    const j3 = { id: T.uid(), customer: 'Northgate Dental (commercial)', address: '3200 Sunridge Blvd NE', phone: '', invoiceNo: 'W-1043', type: S.setup.jobTypes[3] || 'Estimate / quote', arrive: '13:05', leave: '13:50', workDone: 'Walked 2 RTUs and ductwork for a quote.', parts: [], status: 'Quote given', collected: { amount: '', method: S.setup.payMethods[0] }, lead: 'Wants quarterly filter service too', reviewAsked: false, photos: [] };
    const j4 = { id: T.uid(), customer: 'G. Okafor', address: '77 Redstone Pk NE', phone: '', invoiceNo: 'W-1044', type: S.setup.jobTypes[0], arrive: '14:20', leave: '16:15', workDone: 'Duct clean. Blower motor noisy, bearing wear.', parts: [p('Furnace filter 16x25x1')], status: 'Callback needed', charge: 329, collected: { amount: 329, method: 'Cash' }, lead: 'Blower motor replacement quote', reviewAsked: true, photos: [] };
    d.jobs = [j1, j2, j3, j4];
    d.receipts = [
      { id: T.uid(), time: '07:45', vendor: 'Shell Country Hills', category: 'Fuel', total: 92.40, tax: T.taxFromTotal(92.40, 5), litres: 61.2, paidWith: S.setup.paidWith[0], jobId: '', note: '', photo: '' },
      { id: T.uid(), time: '12:20', vendor: 'Home Depot', category: 'Parts & materials', total: 38.17, tax: T.taxFromTotal(38.17, 5), paidWith: S.setup.paidWith.find(x => /own money/i.test(x)) || S.setup.paidWith[0], jobId: j4.id, note: 'Foil tape and clamps', photo: '' }
    ];
    d.endOfDay = { safety: '', equipment: 'Rotary brush head cracked, still usable', lowStock: 'Filters 16x25x1 (2 left)', notes: 'Okafor needs blower motor, I said office will call.', tomorrow: '', signed: '' };
    return d;
  }

  init();
})();
