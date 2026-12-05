/* Tally: shared by the phone app (crew.html) and the office app (office.html).
   The data formats, the default company setup, the hour and tax maths, the
   image shrinker and a tiny IndexedDB store. No network calls anywhere. */
window.T = window.T || {};

T.FORMAT = 1;            // bump if the day-report format changes
T.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
T.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
T.$ = (sel, root) => (root || document).querySelector(sel);
T.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
T.num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : 0; };
T.round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
T.money = n => (n < 0 ? '-$' : '$') + Math.abs(T.round2(n || 0)).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
T.hrs = mins => (Math.round((mins || 0) / 6) / 10).toFixed(1);            // minutes -> "7.5"
T.pad = n => String(n).padStart(2, '0');
T.today = () => { const d = new Date(); return d.getFullYear() + '-' + T.pad(d.getMonth() + 1) + '-' + T.pad(d.getDate()); };
T.nowHM = () => { const d = new Date(); return T.pad(d.getHours()) + ':' + T.pad(d.getMinutes()); };
T.toMin = hm => { if (!hm || !/^\d{1,2}:\d{2}/.test(hm)) return null; const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
T.span = (a, b) => { const x = T.toMin(a), y = T.toMin(b); if (x == null || y == null) return 0; return y >= x ? y - x : y + 1440 - x; };
T.dateObj = ymd => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); };
T.ymd = d => d.getFullYear() + '-' + T.pad(d.getMonth() + 1) + '-' + T.pad(d.getDate());
T.addDays = (ymd, n) => { const d = T.dateObj(ymd); d.setDate(d.getDate() + n); return T.ymd(d); };
T.niceDate = ymd => ymd ? T.dateObj(ymd).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }) : '';
T.weekStart = (ymd, startDow) => { const d = T.dateObj(ymd); const diff = (d.getDay() - (startDow || 0) + 7) % 7; d.setDate(d.getDate() - diff); return T.ymd(d); };

/* ---------- default company setup (any business can change all of it) ---------- */
T.DEFAULT_SETUP = () => ({
  kind: 'tally-setup', v: T.FORMAT,
  company: {
    id: 'co-' + T.uid(), name: 'My Company', managerName: '', managerEmail: '', managerPhone: '',
    taxLabel: 'GST', taxRate: 5, currency: 'CAD',
    mileageRate: 0.72, otDaily: 8, otWeekly: 44, weekStart: 0, payPeriodDays: 14, payPeriodAnchor: '2026-01-04',
    burdenPct: 15, crewUrl: ''
  },
  employees: [],           // {id, name, role, active}      (pay rates live only in the office app)
  vehicles: ['Truck 1', 'Truck 2', 'Personal vehicle'],
  jobTypes: ['Service call', 'Installation', 'Maintenance', 'Estimate / quote', 'Warranty / callback', 'Shop / admin'],
  categories: ['Fuel', 'Parts & materials', 'Supplies', 'Tools & equipment', 'Meals (travel)', 'Parking & tolls', 'Vehicle repair', 'Disposal fees', 'Other'],
  paidWith: ['Company card', 'Company account (charge)', 'My own money (reimburse me)', 'Petty cash'],
  payMethods: ['Not collected (invoice later)', 'Card', 'Cash', 'Cheque', 'E-transfer', 'Financing'],
  parts: []                // {sku, name, unit, cost, price}
});

/* ---------- maths on one day report ---------- */
T.dayMinutes = day => {
  const s = day.shift || {};
  const gross = (s.clockIn && s.clockOut) ? T.span(s.clockIn, s.clockOut) : 0;
  const unpaid = (s.breaks || []).filter(b => !b.paid).reduce((a, b) => a + T.span(b.start, b.end), 0);
  return Math.max(0, gross - unpaid);
};
T.breakMinutes = day => ((day.shift || {}).breaks || []).reduce((a, b) => a + T.span(b.start, b.end), 0);
T.km = day => { const v = day.vehicle || {}; const k = T.num(v.odoEnd) - T.num(v.odoStart); return v.odoEnd && v.odoStart && k > 0 ? k : 0; };
T.jobMinutes = j => T.span(j.arrive, j.leave);
T.partsCost = (j, catalog) => (j.parts || []).reduce((a, p) => {
  const c = p.unitCost != null && p.unitCost !== '' ? T.num(p.unitCost) : ((catalog || []).find(x => x.sku && x.sku === p.sku || x.name === p.name) || {}).cost || 0;
  return a + c * T.num(p.qty || 1);
}, 0);
T.taxFromTotal = (total, rate) => T.round2(total * rate / (100 + rate));
T.dayTotals = day => {
  const r = day.receipts || [];
  return {
    minutes: T.dayMinutes(day), breakMinutes: T.breakMinutes(day), km: T.km(day),
    jobs: (day.jobs || []).length,
    receipts: T.round2(r.reduce((a, x) => a + T.num(x.total), 0)),
    tax: T.round2(r.reduce((a, x) => a + T.num(x.tax), 0)),
    reimburse: T.round2(r.filter(x => /own money|reimburse/i.test(x.paidWith || '')).reduce((a, x) => a + T.num(x.total), 0)),
    collected: T.round2((day.jobs || []).reduce((a, j) => a + T.num((j.collected || {}).amount), 0)),
    parts: (day.jobs || []).reduce((a, j) => a + (j.parts || []).reduce((b, p) => b + T.num(p.qty || 1), 0), 0)
  };
};

/* Things that are missing or odd. Used on the phone before sending and in the office inbox. */
T.checkDay = (day, opts) => {
  const out = [], s = day.shift || {}, o = opts || {};
  if (!s.clockIn) out.push({ lvl: 'bad', msg: 'No start time' });
  if (!s.clockOut) out.push({ lvl: 'bad', msg: 'No finish time' });
  const m = T.dayMinutes(day);
  if (m > 12 * 60) out.push({ lvl: 'warn', msg: 'Shift over 12 hours (' + T.hrs(m) + ' h)' });
  if (m > 5 * 60 && T.breakMinutes(day) === 0) out.push({ lvl: 'warn', msg: 'No break recorded on a shift over 5 hours' });
  (day.jobs || []).forEach((j, i) => {
    const n = 'Job ' + (i + 1) + (j.customer ? ' (' + j.customer + ')' : '');
    if (!j.arrive || !j.leave) out.push({ lvl: 'warn', msg: n + ': arrive or leave time missing' });
    if (!j.address) out.push({ lvl: 'warn', msg: n + ': no address' });
    if (j.status === 'Callback needed') out.push({ lvl: 'info', msg: n + ': callback needed' });
  });
  (day.receipts || []).forEach(r => {
    if (!r.photo) out.push({ lvl: 'warn', msg: 'Receipt ' + (r.vendor || '') + ' ' + T.money(T.num(r.total)) + ': no photo' });
    if (!T.num(r.total)) out.push({ lvl: 'bad', msg: 'Receipt ' + (r.vendor || '') + ': no amount' });
  });
  const v = day.vehicle || {};
  if (v.unit && !/personal/i.test(v.unit) && (!v.odoStart || !v.odoEnd)) out.push({ lvl: 'warn', msg: 'Odometer start or end missing' });
  if (T.num(v.odoEnd) && T.num(v.odoStart) && T.num(v.odoEnd) < T.num(v.odoStart)) out.push({ lvl: 'bad', msg: 'Odometer end is lower than start' });
  const e = day.endOfDay || {};
  if (e.safety && e.safety.trim()) out.push({ lvl: 'bad', msg: 'Safety incident reported' });
  if (e.equipment && e.equipment.trim()) out.push({ lvl: 'info', msg: 'Equipment or vehicle issue reported' });
  if (o.forSend && !e.signed) out.push({ lvl: 'bad', msg: 'Not signed' });
  return out;
};

/* ---------- photos: shrink before storing so a day's report stays small ---------- */
T.shrinkImage = (file, maxSide, quality) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onerror = reject;
  fr.onload = () => {
    const img = new Image();
    img.onerror = reject;
    img.onload = () => {
      const k = Math.min(1, (maxSide || 1400) / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', quality || 0.62));
    };
    img.src = fr.result;
  };
  fr.readAsDataURL(file);
});

/* ---------- files ---------- */
T.download = (name, text, type) => {
  const blob = text instanceof Blob ? text : new Blob([text], { type: type || 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
T.csv = rows => rows.map(r => r.map(v => {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}).join(',')).join('\r\n');
T.readFile = file => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsText(file); });
T.slug = s => String(s || '').trim().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

/* Setup travels to phones as a file or as a link: crew.html#setup=<base64>. */
T.encodeSetup = setup => {
  const lean = Object.assign({}, setup, { employees: (setup.employees || []).filter(e => e.active !== false).map(e => ({ id: e.id, name: e.name, role: e.role || '' })) });
  return btoa(unescape(encodeURIComponent(JSON.stringify(lean))));
};
T.decodeSetup = b64 => JSON.parse(decodeURIComponent(escape(atob(b64))));

/* ---------- tiny IndexedDB key/value store (localStorage is too small for photos) ---------- */
T.db = (name, stores) => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => stores.forEach(s => { if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = (store, mode, fn) => open().then(db => new Promise((res, rej) => {
    const t = db.transaction(store, mode), s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  }));
  return {
    get: (s, k) => tx(s, 'readonly', st => st.get(k)),
    put: (s, k, v) => tx(s, 'readwrite', st => st.put(v, k)),
    del: (s, k) => tx(s, 'readwrite', st => st.delete(k)),
    all: s => tx(s, 'readonly', st => st.getAll()),
    keys: s => tx(s, 'readonly', st => st.getAllKeys()),
    clear: s => tx(s, 'readwrite', st => st.clear())
  };
};

T.toast = msg => {
  let t = T.$('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('on');
  clearTimeout(T._tt); T._tt = setTimeout(() => t.classList.remove('on'), 2600);
};
