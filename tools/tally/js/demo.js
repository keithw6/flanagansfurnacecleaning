/* Sample company and three weeks of made-up crew reports, so the office app
   can be shown before anyone has used the phone app. Seeded, so the same
   numbers come out every time for the same end date. Everything here is fake. */
window.T = window.T || {};

T.demoSetup = () => {
  const s = T.DEFAULT_SETUP();
  s.company = Object.assign(s.company, {
    id: 'co-demo', name: 'Sample Furnace & Duct Co. (demo)', managerName: 'Office Manager', managerEmail: 'office@example.com',
    burdenPct: 15
  });
  s.employees = [
    { id: 'e-dan', name: 'Dan Kowalski', role: 'Lead tech', payRate: 34, active: true },
    { id: 'e-maria', name: 'Maria Santos', role: 'Tech', payRate: 29, active: true },
    { id: 'e-jordan', name: 'Jordan Lee', role: 'Tech', payRate: 27, active: true },
    { id: 'e-tyler', name: 'Tyler Brandt', role: 'Apprentice', payRate: 21, active: true }
  ];
  s.vehicles = ['Truck 1 (Ford Transit)', 'Truck 2 (Ford Transit)', 'Truck 3 (Ram ProMaster)', 'Personal vehicle'];
  s.jobTypes = ['Furnace & duct cleaning', 'Dryer vent cleaning', 'Furnace tune-up', 'Commercial duct cleaning', 'Estimate / quote', 'Warranty / callback', 'Shop / admin'];
  s.parts = [
    { sku: 'FLT-16251', name: 'Furnace filter 16x25x1', unit: 'ea', cost: 7.80, price: 24 },
    { sku: 'FLT-20251', name: 'Furnace filter 20x25x1', unit: 'ea', cost: 8.40, price: 26 },
    { sku: 'FLT-MERV13', name: 'MERV 13 pleated filter', unit: 'ea', cost: 18.50, price: 49 },
    { sku: 'TAPE-FOIL', name: 'Foil tape (roll)', unit: 'roll', cost: 11.20, price: 0 },
    { sku: 'DV-HOOD', name: 'Dryer vent hood (louvered)', unit: 'ea', cost: 16.00, price: 59 },
    { sku: 'DV-4FLEX', name: 'Dryer duct 4in semi-rigid 8ft', unit: 'ea', cost: 12.75, price: 45 },
    { sku: 'SAN-1L', name: 'Duct sanitizer (1 L)', unit: 'L', cost: 21.00, price: 89 },
    { sku: 'HUM-PAD', name: 'Humidifier pad', unit: 'ea', cost: 9.90, price: 35 },
    { sku: 'IGN-HSI', name: 'Hot surface igniter', unit: 'ea', cost: 38.00, price: 145 }
  ];
  return s;
};

T.demoDays = (setup, endYmd) => {
  let seed = 0; for (const ch of endYmd) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const between = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const hm = m => T.pad(Math.floor(m / 60) % 24) + ':' + T.pad(m % 60);
  const streets = ['Saddlecrest Way NE', 'Cityscape Dr NE', 'Redstone Pk NE', 'Skyview Ranch Rd NE', 'Taradale Dr NE', 'Coventry Hills Way NE', 'Panorama Hills Blvd NW', 'Cranston Ave SE', 'Mahogany Blvd SE', 'Auburn Bay Dr SE', 'Copperfield Gate SE', 'Cornerstone Ave NE', 'McKenzie Towne Dr SE', 'New Brighton Way SE', 'Seton Blvd SE'];
  const names = ['R. Patel', 'Linda M.', 'G. Okafor', 'S. Nguyen', 'B. Fraser', 'K. Dhillon', 'M. Tremblay', 'A. Haddad', 'J. Robertson', 'P. Castillo', 'D. Wong', 'E. Kaur', 'T. Mbeki', 'C. Lavoie', 'H. Yusuf', 'N. Bergstrom'];
  const commercial = ['Northgate Dental', 'Sunridge Yoga Studio', 'Bow Valley Daycare', 'Prairie Auto Body', 'Eastside Church'];
  const fuelStations = ['Shell Country Hills', 'Petro-Canada Metis Trail', 'Co-op Gas Bar Saddletowne', 'Esso 36 St NE', 'Costco Gas NE'];
  const supply = ['Home Depot', 'Lowe\'s', 'Emco HVAC Supply', 'Wolseley Mechanical', 'Canadian Tire'];
  const leads = ['Furnace 20+ yrs old, wants a replacement quote', 'Asked about a humidifier', 'Interested in a yearly maintenance plan', 'Neighbour wants duct cleaning too', 'Asked about AC install for spring', 'Wants air purifier pricing'];
  const job = setup.jobTypes, pay = setup.payMethods;
  const parts = setup.parts;
  const ownMoney = setup.paidWith.find(x => /own money/i.test(x)) || setup.paidWith[0];
  let wo = 2100;
  const out = [];
  const crew = setup.employees.filter(e => e.id !== 'e-tyler');
  for (let k = 21; k >= 1; k--) {
    const date = T.addDays(endYmd, -k), dow = T.dateObj(date).getDay();
    if (dow === 0) continue;
    const working = dow === 6 ? [pick(crew)] : setup.employees;
    working.forEach((emp, ei) => {
      if (dow !== 6 && rnd() < 0.06) return;               // the odd day off
      const start = between(7 * 60 + 15, 8 * 60);
      let t = start + between(20, 40);
      const jobs = [], receipts = [];
      const nJobs = emp.id === 'e-tyler' ? between(3, 4) : dow === 6 ? between(2, 3) : between(3, 5);
      for (let n = 0; n < nJobs; n++) {
        const comm = rnd() < 0.05;
        const type = comm ? job[3] : rnd() < 0.08 ? job[4] : rnd() < 0.06 ? job[5] : rnd() < 0.25 ? job[1] : rnd() < 0.15 ? job[2] : job[0];
        const dur = type === job[0] ? between(95, 150) : type === job[1] ? between(45, 75) : type === job[3] ? between(150, 240) : type === job[4] ? between(30, 50) : between(50, 90);
        const used = [];
        if (type === job[0] || type === job[2]) used.push({ name: rnd() < 0.7 ? parts[0].name : parts[1].name, qty: 1 });
        if (type === job[0] && rnd() < 0.3) used.push({ name: parts[6].name, qty: 1 });
        if (type === job[1]) { used.push({ name: parts[3].name, qty: 1 }); if (rnd() < 0.35) used.push({ name: parts[4].name, qty: 1 }); if (rnd() < 0.3) used.push({ name: parts[5].name, qty: 1 }); }
        if (type === job[2] && rnd() < 0.15) used.push({ name: parts[8].name, qty: 1 });
        if (rnd() < 0.08) used.push({ name: parts[7].name, qty: 1 });
        used.forEach(u => { const c = parts.find(p => p.name === u.name); u.sku = c.sku; u.unitCost = c.cost; });
        const base = type === job[0] ? pick([329, 349, 389, 419]) : type === job[1] ? pick([129, 149, 169]) : type === job[2] ? pick([149, 169]) : type === job[3] ? pick([950, 1400, 1850]) : 0;
        const status = type === job[4] ? 'Quote given' : rnd() < 0.03 ? 'Callback needed' : rnd() < 0.03 ? 'Parts on order' : 'Completed';
        const method = base === 0 ? pay[0] : comm ? pay[0] : pick([pay[1], pay[1], pay[1], pay[1], pay[4], pay[4], pay[4], pay[2], pay[3], pay[0]]);
        jobs.push({
          id: T.uid(), customer: comm ? pick(commercial) : pick(names), address: between(10, 399) + ' ' + pick(streets), phone: '',
          invoiceNo: 'W-' + (wo++), type, arrive: hm(t), leave: hm(t + dur), workDone: '', parts: used, status,
          charge: base || '', collected: { amount: method === pay[0] ? '' : base, method },
          lead: rnd() < 0.16 ? pick(leads) : '', reviewAsked: rnd() < 0.72, photos: []
        });
        t += dur + between(15, 40);
        if (n === 1) t += 30;                                     // lunch
      }
      const end = t + between(5, 25);
      const unit = setup.vehicles[(setup.employees.indexOf(emp)) % 3];
      const odo = 140000 + setup.employees.indexOf(emp) * 23000 + (21 - k) * 95;
      const km = between(55, 140);
      if (rnd() < 0.55) {
        const total = T.round2(between(6000, 11500) / 100), litres = T.round2(total / 1.49);
        receipts.push({ id: T.uid(), time: hm(start + 10), vendor: pick(fuelStations), category: 'Fuel', total, tax: T.taxFromTotal(total, 5), litres, paidWith: setup.paidWith[0], jobId: '', note: '', photo: rnd() < 0.92 ? 'demo' : '' });
      }
      if (rnd() < 0.3) {
        const total = T.round2(between(1200, 9500) / 100);
        receipts.push({ id: T.uid(), time: hm(start + 200), vendor: pick(supply), category: rnd() < 0.6 ? 'Parts & materials' : 'Supplies', total, tax: T.taxFromTotal(total, 5), paidWith: rnd() < 0.4 ? ownMoney : setup.paidWith[0], jobId: rnd() < 0.5 && jobs[1] ? jobs[1].id : '', note: '', photo: rnd() < 0.85 ? 'demo' : '' });
      }
      if (rnd() < 0.08) {
        const total = T.round2(between(1400, 2600) / 100);
        receipts.push({ id: T.uid(), time: '12:30', vendor: pick(['Tim Hortons', 'Subway', 'A&W']), category: 'Meals (travel)', total, tax: T.taxFromTotal(total, 5), paidWith: ownMoney, jobId: '', note: 'Long commercial day', photo: 'demo' });
      }
      if (rnd() < 0.05) {
        const total = T.round2(between(800, 2500) / 100);
        receipts.push({ id: T.uid(), time: '15:00', vendor: 'City of Calgary Landfill', category: 'Disposal fees', total, tax: 0, paidWith: setup.paidWith[0], jobId: '', note: '', photo: 'demo' });
      }
      const day = {
        kind: 'tally-day', v: T.FORMAT, id: T.uid(), date,
        company: { id: setup.company.id, name: setup.company.name },
        employee: { id: emp.id, name: emp.name },
        shift: { clockIn: hm(start), clockOut: hm(end), breaks: [{ start: '12:00', end: '12:30', paid: false }] },
        vehicle: { unit, odoStart: String(odo), odoEnd: String(odo + km), preTrip: rnd() < 0.9, preTripIssues: '' },
        jobs, receipts,
        endOfDay: { safety: '', equipment: '', lowStock: '', notes: '', tomorrow: '', signed: emp.name },
        submittedAt: new Date(T.dateObj(date).getTime() + (end / 60 + rnd()) * 3600000).toISOString()
      };
      if (k === 9 && ei === 1) day.endOfDay.safety = 'Cut hand on sheet-metal duct edge. First aid kit used, no clinic visit. Wearing gloves now.';
      if (rnd() < 0.06) day.endOfDay.equipment = pick(['Truck check-engine light came on', 'Rotary brush head cracked', 'Vacuum hose split near the cuff', 'Inverter tripping']);
      if (rnd() < 0.12) day.endOfDay.lowStock = pick(['Filters 16x25x1', 'Foil tape', 'Dryer vent hoods', 'Sanitizer']);
      if (k <= 2 && ei === 2) day.shift.breaks = [];
      if (k === 4 && ei === 0) day.vehicle.odoEnd = '';
      out.push(day);
    });
  }
  return out;
};

/* A fake receipt picture so the demo's receipt viewer has something to show. */
T.demoReceiptImage = (r, date) => {
  const c = document.createElement('canvas'); c.width = 260; c.height = 380;
  const g = c.getContext('2d');
  g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, 260, 380);
  g.fillStyle = '#222'; g.font = 'bold 17px monospace'; g.textAlign = 'center';
  g.fillText(r.vendor.slice(0, 22), 130, 40);
  g.font = '12px monospace'; g.fillText(date + '  ' + (r.time || ''), 130, 62);
  g.textAlign = 'left'; g.font = '13px monospace';
  const sub = r.total - r.tax;
  const lines = r.category === 'Fuel' ? [['REGULAR ' + (r.litres || '') + ' L', sub]] : [[r.category.toUpperCase().slice(0, 18), sub]];
  let y = 110; lines.forEach(([a, b]) => { g.fillText(a, 18, y); g.textAlign = 'right'; g.fillText(b.toFixed(2), 242, y); g.textAlign = 'left'; y += 22; });
  g.fillText('GST 5%', 18, y + 10); g.textAlign = 'right'; g.fillText(r.tax.toFixed(2), 242, y + 10);
  g.font = 'bold 15px monospace'; g.textAlign = 'left'; g.fillText('TOTAL', 18, y + 44); g.textAlign = 'right'; g.fillText('$' + r.total.toFixed(2), 242, y + 44);
  g.font = '11px monospace'; g.textAlign = 'center'; g.fillStyle = '#777'; g.fillText('SAMPLE RECEIPT - DEMO DATA', 130, 350);
  g.strokeStyle = '#bbb'; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(14, 84); g.lineTo(246, 84); g.stroke();
  return c.toDataURL('image/jpeg', 0.7);
};
