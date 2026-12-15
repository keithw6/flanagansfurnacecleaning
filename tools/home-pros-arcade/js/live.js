/* Live link between Rosa and the arcade, when it runs as a claude.ai artifact.
   - Rosa's runs write her questions and the reports into this artifact's
     database: rosa/inbox and rosa/report.
   - Keith's answers go into rosa/answers, and the arcade starts the task
     "Rosa - apply Keith's arcade answers" through the Claude Code Remote
     connector. That task re-checks ServiceMonster and applies them.
   Anywhere else (a plain web page, a saved file) all of this is absent and
   the arcade falls back to the built-in snapshot.                         */
(function (root) {
  'use strict';
  const APPLY_TASK = 'trig_01RRWw3aAMFKPC6pWz4qKiGX';
  const CONNECTOR = 'Claude Code Remote';
  const has = root.claude && typeof root.claude.use === 'function';
  const dbP = has ? root.claude.use('db').catch(() => null) : Promise.resolve(null);
  const mcpP = has ? root.claude.use('mcp').catch(() => null) : Promise.resolve(null);
  const sampleP = has ? root.claude.use('sample').catch(() => null) : Promise.resolve(null);
  const assetsP = has ? root.claude.use('assets').catch(() => null) : Promise.resolve(null);
  const dlP = has ? root.claude.use('downloads').catch(() => null) : Promise.resolve(null);
  const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const timeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
  const listeners = [];
  let inboxSub = null, lastInbox;

  // Two expenses are the same one when the day, the amount and the vendor match (the same bill next month has another date).
  const vkey = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
  function sameExpense(a, b) {
    if (!a || !b || String(a.date || '').slice(0, 10) !== String(b.date || '').slice(0, 10)) return false;
    if (Math.abs(Number(a.amount || 0) - Number(b.amount || 0)) >= 0.005) return false;
    const x = vkey(a.vendor), y = vkey(b.vendor);
    return !x || !y || x === y || x.startsWith(y.slice(0, 5)) || y.startsWith(x.slice(0, 5));
  }
  const toKeithOnly = list => list.filter(Boolean).every(a => /^keith@homeprosgroup\.com$/i.test(String(a).trim()));
  async function read(id, col) {
    const db = await timeout(dbP, 10000);
    if (!db) return undefined;
    try {
      const s = await timeout(db.collection(col || 'rosa').doc(id).get(), 8000);
      // a plain, editable copy: the live database can hand back read-only objects
      return s && s.exists ? JSON.parse(JSON.stringify(s.data())) : null;
    } catch (e) { return undefined; }
  }

  root.HP_LIVE = {
    /* {report, inbox} from the database, or undefined when there is no database here. */
    async load() {
      const [report, inbox] = await Promise.all([read('report'), read('inbox')]);
      if (report === undefined && inbox === undefined) return undefined;
      watchInbox();
      return { report: report || null, inbox: inbox || null };
    },
    /* Penny's brief and this month's expenses: {brief, expenses} or undefined. */
    async penny(month) {
      const [brief, expenses, marks, accounts] = await Promise.all([read('brief', 'penny'), read('expenses-' + month, 'penny'), read('marks', 'penny'), read('accounts', 'penny')]);
      if (brief === undefined && expenses === undefined) return undefined;
      return { brief: brief || null, expenses: expenses || null, marks: marks || { jobs: {} }, accounts: accounts || { commercial: [], notCommercial: [] } };
    },
    /* Keith's answer about one job: {how: 'billed'|'paid', method, at}. */
    async markJob(wo, answer) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('penny').doc('marks'), cur = await ref.get();
      const jobs = Object.assign({}, (cur.exists && cur.data().jobs) || {});
      jobs[String(wo)] = answer;
      await ref.set({ jobs });
      return { jobs };
    },
    /* Keith's answer about one account: commercial (billed on account) or not. */
    async markAccount(acct, isCommercial) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('penny').doc('accounts'), cur = await ref.get();
      const d = cur.exists ? cur.data() : {};
      const strip = l => (l || []).filter(a => a.accountID !== acct.accountID);
      const doc = { commercial: strip(d.commercial), notCommercial: strip(d.notCommercial) };
      (isCommercial ? doc.commercial : doc.notCommercial).push({ accountID: acct.accountID, name: acct.name });
      await ref.set(doc);
      return doc;
    },
    /* Eddie's daily email check: {report, history} or undefined. */
    async eddie() {
      const [report, history] = await Promise.all([read('report', 'eddie'), read('history', 'eddie')]);
      if (report === undefined && history === undefined) return undefined;
      return { report: report || null, history: history || null };
    },
    /* Expenses for one month ('YYYY-MM'): the doc or null; undefined when there's no database here. */
    async expenses(month) { return read('expenses-' + month, 'penny'); },
    /* Expenses for several months at once: {month: doc|null}. */
    async expenseMonths(months) {
      const docs = await Promise.all(months.map(m => read('expenses-' + m, 'penny')));
      if (docs.every(d => d === undefined)) return undefined;
      const out = {}; months.forEach((m, i) => { out[m] = docs[i] || null; }); return out;
    },
    /* Every month that has receipts, any year: [{month, count, total}] newest first; undefined without a database. */
    async allExpenseMonths() {
      const db = await timeout(dbP, 6000);
      if (!db) return undefined;
      try {
        const snap = await timeout(db.collection('penny').get(), 8000);
        if (!snap) return undefined;
        return snap.docs.filter(d => d.exists && /^expenses-\d{4}-\d{2}$/.test(d.id)).map(d => {
          const items = (d.data().items || []);
          return { month: d.id.slice(9), count: items.length, total: items.reduce((t, x) => t + Number(x.amount || 0), 0) };
        }).filter(m => m.count).sort((a, b) => b.month.localeCompare(a.month));
      } catch (e) { return undefined; }
    },
    /* Statements: penny/statements = {list:[{id,name,card,period,uploadedAt,count,decided,added}]}, penny/stmt-<id> = the statement */
    async statements() { return read('statements', 'penny'); },
    async statement(id) { return read('stmt-' + id, 'penny'); },
    async saveStatement(doc) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      await db.collection('penny').doc('stmt-' + doc.id).set(doc);
      const ref = db.collection('penny').doc('statements'), cur = await ref.get();
      const list = ((cur.exists && cur.data().list) || []).filter(x => x.id !== doc.id);
      const t = doc.transactions || [];
      list.unshift({ id: doc.id, name: doc.name, card: (doc.statement || {}).card || '', holder: (doc.statement || {}).holder || '', period: (doc.statement || {}).period || '', uploadedAt: doc.uploadedAt,
        count: t.length, decided: t.filter(x => x.decision).length, added: t.filter(x => x.added).length, files: (doc.files || []).length, check: doc.check || null, owner: doc.owner || '', last4: (doc.statement || {}).last4 || '', type: (doc.statement || {}).type || 'card', deposits: (doc.deposits || []).length, fileHash: doc.fileHash || '', fileHashes: (doc.fileHashes || []).slice(-40),
        months: [...new Set(t.concat(doc.deposits || []).map(x => String(x.date || '').slice(0, 7)).filter(m => /^\d{4}-\d\d$/.test(m)))].sort() });
      await ref.set({ list: list.slice(0, 60) });
    },
    /* Money between Keith/Hannah and the business: penny/owed = {items:[{id, date, vendor, amount, who, direction:'toKeith'|'toBusiness', statementId, repaidAt}]} */
    async owed() { return read('owed', 'penny'); },
    /* Daily close: penny/days = {days: {'YYYY-MM-DD': {closedAt, receipts, expenses, noReceipts}}} */
    async days() { return read('days', 'penny'); },
    async closeDay(date, info) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('penny').doc('days'), cur = await ref.get();
      const d = cur.exists ? JSON.parse(JSON.stringify(cur.data())) : { days: {} };
      d.days = d.days || {};
      if (info) d.days[date] = info; else delete d.days[date];
      await ref.set(d);
      return d;
    },
    sameExpense,
    /* What Fused actually ran through payroll, entered by Keith: penny/payroll = {months: {'YYYY-MM': {net, gross, remit}}} */
    async payroll() { return read('payroll', 'penny'); },
    async addOwed(items) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('penny').doc('owed'), cur = await ref.get();
      const have = ((cur.exists && cur.data().items) || []).slice();
      const ids = new Set(have.map(x => x.id));
      for (const x of items) if (!ids.has(x.id) && !have.some(y => y.direction === x.direction && sameExpense(x, y))) { have.push(x); ids.add(x.id); }
      await ref.set({ items: have });
    },
    async markOwedRepaid(direction, who) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('penny').doc('owed'), cur = await ref.get();
      const at = new Date().toISOString();
      const items = ((cur.exists && cur.data().items) || []).map(x => (!x.repaidAt && x.direction === direction && (!who || x.who === who)) ? Object.assign({}, x, { repaidAt: at }) : x);
      await ref.set({ items });
      return { items };
    },
    /* Take a statement off the list (its expenses stay filed). */
    async removeStatement(id) {
      const db = await timeout(dbP, 6000);
      if (!db) return;
      const ref = db.collection('penny').doc('statements'), cur = await ref.get();
      await ref.set({ list: ((cur.exists && cur.data().list) || []).filter(x => x.id !== id) });
    },
    /* Add several expenses to one month at once. */
    /* Statement lines: anything already filed (same day, amount and vendor) is skipped, never added twice. Resolves {added, skipped}. */
    async addExpenses(month, items) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('penny').doc('expenses-' + month), cur = await ref.get();
      const doc = cur.exists ? cur.data() : { month, items: [] };
      const have = (doc.items || []).slice(), added = [], skipped = [];
      for (const x of items) { if (have.some(y => sameExpense(x, y))) skipped.push(x); else { have.push(x); added.push(x); } }
      if (added.length) await ref.set({ month, items: have });
      return { added, skipped };
    },
    /* Keep an uploaded file (statement PDF or photo). Resolves {id, url} or null. */
    async storeFile(file) {
      const assets = await timeout(assetsP, 6000);
      if (!assets) return null;
      try { const r = await assets.upload(file); return { id: r.id, url: r.url }; } catch (e) { return null; }
    },
    /* Which monthly reports have been emailed: {months: {'YYYY-MM': {sentAt, count, total, to}}} */
    /* Hank's purchase list: hank/list = {items:[{id, name, qty, supplier, note, status, addedAt}], learned:{key:{item, supplier, n, at}}} */
    async purchasing() { return read('list', 'hank'); },
    async savePurchasing(doc) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      await db.collection('hank').doc('list').set(doc);
    },
    /* Max: eddie/prospects = {contacts:[{id, type:'pm'|'agent', name, company, phone, email, area, source, addedAt}], removed:[keys], lastRun:{date, added, areas, note}}
            eddie/posts = {posts:[{id, network:'facebook'|'hpg-linkedin'|'keith-linkedin', text, photo, status:'draft'|'posted'|'skipped', createdAt, doneAt}]} */
    async max() { const [p, s, v, a] = await Promise.all([read('prospects', 'eddie'), read('posts', 'eddie'), read('reviews', 'eddie'), read('articles', 'eddie')]); if (p === undefined && s === undefined && v === undefined) return undefined; return { prospects: p || null, posts: s || null, reviews: v || null, articles: a || null }; },
    /* Change one of Max's docs: re-read it first so a change made meanwhile by Max's task is kept. */
    async maxChange(docId, fn) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('eddie').doc(docId), cur = await ref.get();
      const doc = cur.exists ? JSON.parse(JSON.stringify(cur.data())) : {};
      fn(doc);
      await ref.set(doc);
      return doc;
    },
    /* Save a text file (CSV). */
    async downloadText(filename, text, type) {
      const blob = new Blob([text], { type: type || 'text/csv' });
      const dl = await timeout(dlP, 6000);
      if (dl) { try { await dl.save({ filename, data: blob }); return true; } catch (e) { return false; } }
      try { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); return true; } catch (e) { return false; }
    },
    /* Keith's rule: nothing goes to anyone else unless he presses Send himself. Mail only to his own
       address is sent (it's a report to him); anything to anyone else becomes a Gmail DRAFT he reviews
       and sends. Resolves {ok, draft, url}. */
    /* Keith gave the team permission to read his email (Dec 15, 2026): search and read threads so a
       director can pull a customer's address, phone, quote and promised time. Read-only. */
    async searchMail(query) {
      const mcp = await timeout(mcpP, 6000);
      if (!mcp) return { ok: false, error: 'unavailable' };
      try {
        const r = await mcp.callTool('Gmail', 'search_threads', { query, pageSize: 10, view: 'THREAD_VIEW_SUMMARY' });
        const t = ((r && r.payload && r.payload.threads) || []).map(x => { const m = (x.messages || [])[0] || {}; return { threadId: x.id, subject: m.subject || '', from: m.sender || '', date: m.date || '', messages: x.messageCount || 0, snippet: String(m.snippet || '').slice(0, 200) }; });
        return { ok: true, threads: t };
      } catch (e) { return { ok: false, error: (e && e.code) || 'upstream_error' }; }
    },
    async readMail(threadId) {
      const mcp = await timeout(mcpP, 6000);
      if (!mcp) return { ok: false, error: 'unavailable' };
      try {
        const r = await mcp.callTool('Gmail', 'get_thread', { threadId, messageFormat: 'PLAIN_TEXT' });
        const ms = ((r && r.payload && r.payload.messages) || []).map(m => ({ from: m.sender || '', to: (m.toRecipients || []).join(', '), date: m.date || '', subject: m.subject || '',
          body: String(m.plaintextBody || m.snippet || '').split(/\n(?:On .{5,120}wrote:|> )/)[0].slice(0, 3000) }));
        return { ok: true, messages: ms };
      } catch (e) { return { ok: false, error: (e && e.code) || 'upstream_error' }; }
    },
    async emailText({ to, subject, body }) {
      const mcp = await timeout(mcpP, 6000);
      if (!mcp) return { ok: false, error: 'unavailable' };
      if (!toKeithOnly([to])) {
        try { const r = await mcp.callTool('Gmail', 'create_draft', { to: [to], subject, body }); return { ok: true, draft: true, url: (r && r.payload && r.payload.viewUrl) || '' }; }
        catch (e) { return { ok: false, error: (e && e.code) || 'upstream_error' }; }
      }
      try {
        const r = await mcp.callTool('Gmail', 'send_message', { to: [to], subject, body });
        const id = r && r.payload && r.payload.id;
        if (id && /@homeprosgroup\.com$/i.test(to)) { try { await mcp.callTool('Gmail', 'update_message_labels', { messageId: id, addLabelIds: ['INBOX', 'UNREAD', 'IMPORTANT'] }); } catch (e) { } }
        return { ok: true };
      } catch (e) { return { ok: false, error: (e && e.code) || 'upstream_error' }; }
    },
    /* Grace's reports: grace/morning and grace/evening = {kind, date, generatedAt, headline, sections:[{title, lines}], needsYou, problems, session} */
    /* Everything Grace needs to walk Keith through a board meeting, in one read. */
    /* Today's and tomorrow's calendar from Grace's data runner (grace/data: {day, tomorrow}), and Keith's orders */
    async rosaDay() { const [d, o] = await Promise.all([read('data', 'grace'), read('orders', 'grace')]); return { data: d, orders: o }; },
    async meeting() {
      const want = [['morning', 'grace'], ['evening', 'grace'], ['inbox', 'rosa'], ['reminders', 'rosa'], ['report', 'eddie'], ['reviews', 'eddie'], ['posts', 'eddie'], ['prospects', 'eddie'], ['brief', 'penny'], ['marks', 'penny'], ['list', 'hank'], ['notes', 'grace'], ['cleared', 'grace'], ['orders', 'grace'], ['accounts', 'penny'], ['cheques', 'penny'], ['data', 'grace'], ['payreminders', 'rosa'], ['techdays', 'grace']];
      const got = await Promise.all(want.map(([id, col]) => read(id, col)));
      if (got.every(x => x === undefined)) return undefined;
      const out = {}; want.forEach(([id, col], i) => { out[col + '/' + id] = got[i] || null; });
      return out;
    },
    /* Ask Claude (Talk to Grace). turns: [{role, content}] starting and ending on user. Rejects {code}. */
    async ask(turns, opts) {
      const s = await timeout(sampleP, 8000);
      if (!s) throw { code: 'unavailable' };
      return s(turns, Object.assign({ cache: false }, opts || {}));
    },
    /* Grace's documents: grace/docs = {items:[{id, at, kind, title, who, note, files:[{id,url,name,type,pages}], sent:[{to,cc,subject,at}]}]}.
       Saving one also puts "email it" on Grace's to-do list (grace/notes) until it's sent. */
    async graceDocs() { return read('docs', 'grace'); },
    async saveGraceDoc(d, todo) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('grace').doc('docs'), cur = await ref.get();
      const items = ((cur.exists && JSON.parse(JSON.stringify(cur.data())).items) || []).filter(x => x.id !== d.id);
      await ref.set({ items: [d, ...items].slice(0, 200) });
      if (todo) {
        const nref = db.collection('grace').doc('notes'), n = await nref.get();
        const nd = n.exists ? JSON.parse(JSON.stringify(n.data())) : { items: [] };
        nd.items = [...(nd.items || []), { id: 'n-' + d.id, docId: d.id, text: todo, status: 'open', addedAt: d.at }];
        await nref.set(nd);
      }
    },
    async markGraceDocSent(docId, sent) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection('grace').doc('docs'), cur = await ref.get();
      if (cur.exists) {
        const dd = JSON.parse(JSON.stringify(cur.data()));
        (dd.items || []).forEach(x => { if (x.id === docId) x.sent = [...(x.sent || []), sent]; });
        await ref.set(dd);
      }
      const nref = db.collection('grace').doc('notes'), n = await nref.get();
      if (n.exists) {
        const nd = JSON.parse(JSON.stringify(n.data()));
        let hit = false;
        (nd.items || []).forEach(x => { if (x.docId === docId && x.status !== 'done') { x.status = 'done'; x.doneAt = sent.at; hit = true; } });
        if (hit) await nref.set(nd);
      }
    },
    /* Email files from Keith's Gmail (sends from keith@homeprosgroup.com). files: [{filename, mimeType, bytes}] */
    async emailFiles({ to, cc, subject, body, files }) {
      const mcp = await timeout(mcpP, 6000);
      if (!mcp) return { ok: false, error: 'unavailable' };
      try {
        const args = { to: [to], subject, body, attachments: files.map(f => ({ filename: f.filename, mimeType: f.mimeType, content: b64(f.bytes) })) };
        if (cc) args.cc = [cc];
        if (!toKeithOnly([to, cc])) { const r = await mcp.callTool('Gmail', 'create_draft', args); return { ok: true, draft: true, url: (r && r.payload && r.payload.viewUrl) || '' }; }
        await mcp.callTool('Gmail', 'send_message', args);
        return { ok: true };
      } catch (e) { return { ok: false, error: (e && e.code) || 'upstream_error' }; }
    },
    /* Rosa's reminder texts: rosa/texts holds today's ready texts. Keith ticks some and presses Send:
       those become "approved" and the Twilio task sends them. Resolves {ok, how, error}. */
    async rosaTexts() { return read('texts', 'rosa'); },
    async sendTexts(keys) {
      const db = await timeout(dbP, 5000), mcp = await timeout(mcpP, 5000);
      if (!db) return { ok: false, how: 'none' };
      try {
        const ref = db.collection('rosa').doc('texts'), cur = await ref.get();
        const doc = cur.exists ? JSON.parse(JSON.stringify(cur.data())) : {};
        (doc.items || []).forEach(x => { if (keys.includes(x.wo + '|' + x.date) && (x.status === 'ready' || x.status === 'failed-start')) { x.status = 'approved'; x.approvedAt = new Date().toISOString(); } });
        await ref.set(doc);
      } catch (e) { return { ok: false, how: 'db', error: (e && e.code) || 'unavailable' }; }
      const task = root.HP_CONFIG && root.HP_CONFIG.office && root.HP_CONFIG.office.textsTask;
      if (!task || !mcp) return { ok: false, how: 'task', error: 'unavailable' };
      try { await mcp.callTool(CONNECTOR, 'fire_trigger', { trigger_id: task, text: JSON.stringify({ sendTexts: keys }) }); }
      catch (e) { return { ok: false, how: 'task', error: (e && e.code) || 'upstream_error' }; }
      return { ok: true };
    },
    /* Change any arcade doc: re-read it first so other changes are kept. fn gets a plain copy and edits it. */
    async change(col, docId, fn) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const ref = db.collection(col).doc(docId), cur = await ref.get();
      const doc = cur.exists ? JSON.parse(JSON.stringify(cur.data())) : {};
      const out = fn(doc);
      await ref.set(doc);
      return out === undefined ? doc : out;
    },
    /* Save an order Keith approved in Talk to Grace and start Grace's orders task. Resolves {ok, how, error}. */
    async startOrder(order) {
      const db = await timeout(dbP, 5000), mcp = await timeout(mcpP, 5000);
      if (!db) return { ok: false, how: 'none' };
      try {
        const ref = db.collection('grace').doc('orders'), cur = await ref.get();
        const items = ((cur.exists && JSON.parse(JSON.stringify(cur.data())).items) || []).filter(x => x.id !== order.id);
        await ref.set({ items: [order, ...items].slice(0, 100) });
      } catch (e) { return { ok: false, how: 'db', error: (e && e.code) || 'unavailable' }; }
      const task = root.HP_CONFIG && root.HP_CONFIG.office && root.HP_CONFIG.office.ordersTask;
      if (!task) return { ok: false, how: 'notask' };
      if (!mcp) return { ok: false, how: 'task', error: 'unavailable' };
      try { await mcp.callTool(CONNECTOR, 'fire_trigger', { trigger_id: task, text: JSON.stringify({ orderId: order.id }) }); }
      catch (e) { return { ok: false, how: 'task', error: (e && e.code) || 'upstream_error' }; }
      return { ok: true };
    },
    async askLimits() { const s = await timeout(sampleP, 6000); if (!s || !s.limits) return null; try { return await s.limits(); } catch (e) { return null; } },
    async graceReports() { const [m, e, c] = await Promise.all([read('morning', 'grace'), read('evening', 'grace'), read('cleared', 'grace')]); return { morning: m, evening: e, cleared: c }; },
    async reportsSent() { return read('reports', 'penny'); },
    async markReportSent(month, info) {
      const db = await timeout(dbP, 6000);
      if (!db) return;
      const ref = db.collection('penny').doc('reports'), cur = await ref.get();
      const months = Object.assign({}, (cur.exists && cur.data().months) || {});
      months[month] = info;
      await ref.set({ months });
    },
    /* Email a PDF through Keith's Gmail connector. Resolves {ok} or {ok:false, error}. */
    async emailPdf({ to, subject, body, filename, bytes }) {
      const mcp = await timeout(mcpP, 6000);
      if (!mcp) return { ok: false, error: 'unavailable' };
      try {
        const r = await mcp.callTool('Gmail', 'send_message', { to: [to], subject, body, attachments: [{ filename, mimeType: 'application/pdf', content: b64(bytes) }] });
        // Sent from keith@ to keith@: Gmail keeps only the Sent copy, so put it in the inbox too
        const id = r && r.payload && r.payload.id;
        if (id && /@homeprosgroup\.com$/i.test(to)) { try { await mcp.callTool('Gmail', 'update_message_labels', { messageId: id, addLabelIds: ['INBOX', 'UNREAD', 'IMPORTANT'] }); } catch (e) { } }
        return { ok: true };
      } catch (e) { return { ok: false, error: (e && e.code) || 'upstream_error', message: e && e.message }; }
    },
    /* Offer the PDF as a download. Resolves true when saved. */
    async download(filename, bytes) {
      const dl = await timeout(dlP, 6000);
      if (dl) { try { await dl.save({ filename, data: new Blob([bytes], { type: 'application/pdf' }) }); return true; } catch (e) { return false; } }
      try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); a.download = filename; a.click(); return true; } catch (e) { return false; }
    },
    /* Receipts. canRead: Claude can read photos here. canStore: photos can be kept. */
    async receiptAbilities() {
      const [sample, assets, db] = await Promise.all([timeout(sampleP, 6000), timeout(assetsP, 6000), timeout(dbP, 6000)]);
      let canRead = false;
      if (sample) { try { const l = await sample.limits(); canRead = !!(l && l.images); } catch (e) { } }
      return { canRead, canStore: !!assets, canSave: !!db };
    },
    /* Ask Claude to read a receipt photo. Resolves the fields it found, or rejects {code}. */
    async readReceipt(blob, categories) {
      const sample = await timeout(sampleP, 6000);
      if (!sample) throw { code: 'unavailable' };
      const today = new Date().toISOString().slice(0, 10);
      const prompt = 'The image is a photo of a business receipt for Home Pros Group, a furnace and duct cleaning company in Alberta, Canada. Today is ' + today + '. '
        + 'DATES: receipts are almost always from the last 12 months and never in the future. Many Canadian shop systems print dates year-first with a 2-digit year, e.g. Tirecraft prints "26 Sep 23" meaning 2026 Sep 23 and "26 Oct 24" meaning 2026 Oct 24; others print DD/MM/YY or MM/DD/YY. Use any other date on the receipt (inquiry date, service notes, card slip) to decide. Pick the reading that falls within the last 12 months; if more than one reading is possible and nothing settles it, set sure to false and ask about the date in "question". '
        + 'Read it and answer with JSON only, no other text: {"date":"YYYY-MM-DD or empty","vendor":"store name","total":number (the amount paid, including GST),'
        + '"gst":number (GST amount shown, 0 if none shown),"items":"short description of what was bought","paidWith":"cash|card|debit|e-transfer|unknown",'
        + '"category":"one of: ' + categories.join('; ') + '","sure":true or false (false if any number is hard to read),'
        + '"question":"one short question to ask the owner if something is unclear or the category could be more than one, else empty"}. '
        + 'Never guess a number you cannot read: use 0 and set sure to false.';
      return sample.json(prompt, { images: [blob], modelTier: 'default', cache: false });
    },
    /* Jayman cheques: penny/cheques = {items:[{id, at, photos:[{id,url}], stub, status, result, session}]} */
    async cheques() { return read('cheques', 'penny'); },
    /* Ask Claude to read a Jayman cheque stub (one or more photos). Resolves the stub, or rejects {code}. */
    async readCheque(blobs) {
      const sample = await timeout(sampleP, 6000);
      if (!sample) throw { code: 'unavailable' };
      const prompt = 'The images are photos of one Jayman Master Builders cheque remittance stub, paid to Home Pros Group (vendor b7227). '
        + 'Header: Cheque No., Cheque Date, Cheque Total. The table columns are Invoice | Date | Description | Gross Amt | Adjusts | Net Amount. '
        + 'Each purchase order takes TWO printed rows: the first has the 8-digit PO number, date and job code; the second repeats the PO number with the job ADDRESS and project name. '
        + 'Do not count the second row as a separate line. The amount block is printed offset by half a line: there is exactly one amount per PO, in order, and the last PO gets the last amount. '
        + 'The Net Amount column must add up to the Cheque Total. Each net amount divided by 1.05 is usually a round price (265, 314, 315, 363, 50...). Adjusts is normally 0.00. '
        + 'Answer with JSON only: {"chequeNo":"digits","chequeDate":"YYYY-MM-DD","chequeTotal":number,"lines":[{"po":"8 digits","address":"street address from the second row","gross":number,"adjusts":number,"net":number}],'
        + '"sure":true or false,"unclear":"which digits or fields you could not read for certain, else empty"}. '
        + 'NEVER guess a digit: if any PO digit or amount is uncertain, still give your best reading but set sure to false and name it in "unclear".';
      return sample.json(prompt, { images: blobs, modelTier: 'default', cache: false });
    },
    /* Save a cheque for Penny and start her cheque task. Resolves {ok, how, error}. */
    async sendCheque(entry) {
      const db = await timeout(dbP, 5000), mcp = await timeout(mcpP, 5000);
      if (!db) return { ok: false, how: 'none' };
      try {
        const ref = db.collection('penny').doc('cheques'), cur = await ref.get();
        const items = ((cur.exists && cur.data().items) || []).filter(x => x.id !== entry.id).concat([entry]);
        await ref.set({ items });
      } catch (e) { return { ok: false, how: 'db', error: (e && e.code) || 'unavailable' }; }
      const task = root.HP_CONFIG && root.HP_CONFIG.office && root.HP_CONFIG.office.chequeTask;
      if (!task) return { ok: false, how: 'notask' };
      if (!mcp) return { ok: false, how: 'task', error: 'unavailable' };
      try { await mcp.callTool(CONNECTOR, 'fire_trigger', { trigger_id: task, text: JSON.stringify({ chequeId: entry.id }) }); }
      catch (e) { return { ok: false, how: 'task', error: (e && e.code) || 'upstream_error' }; }
      return { ok: true };
    },
    /* Keep the photo. Resolves {id, url} or null. */
    async storeReceipt(blob) {
      const assets = await timeout(assetsP, 6000);
      if (!assets) return null;
      try { const r = await assets.upload(blob); return { id: r.id, url: r.url }; } catch (e) { return null; }
    },
    /* Add one expense to penny/expenses-YYYY-MM. Resolves the month's doc. */
    /* One receipt. Refuses one that's already filed (same day, amount and vendor) unless Keith says it's a different purchase (force). */
    async saveExpense(item, force) {
      const db = await timeout(dbP, 6000);
      if (!db) throw { code: 'unavailable' };
      const month = item.date.slice(0, 7), ref = db.collection('penny').doc('expenses-' + month);
      const cur = await ref.get();
      const doc = cur.exists ? cur.data() : { month, items: [] };
      const match = (doc.items || []).find(y => sameExpense(item, y));
      if (match && !force) throw { code: 'duplicate', match };
      const items = (doc.items || []).concat([item]);
      await ref.set({ month, items });
      return { month, items };
    },
    /* Called with the new inbox whenever Rosa changes it. */
    onInbox(fn) { listeners.push(fn); if (lastInbox !== undefined) fn(lastInbox); },
    /* Save Keith's answers and start Rosa's apply task. Resolves {ok, how, error}. */
    async send(runId, answers, text) {
      const db = await timeout(dbP, 5000), mcp = await timeout(mcpP, 5000);
      if (!db || !mcp) return { ok: false, how: 'none' };
      const at = new Date().toISOString();
      try {
        await db.collection('rosa').doc('answers').set({ runId, answers, text, at });
      } catch (e) { return { ok: false, how: 'db', error: (e && e.code) || 'unavailable' }; }
      try {
        await mcp.callTool(CONNECTOR, 'fire_trigger', { trigger_id: APPLY_TASK, text: JSON.stringify({ runId, answers, text }) });
      } catch (e) { return { ok: false, how: 'task', error: (e && e.code) || 'upstream_error' }; }
      try { await db.collection('rosa').doc('inbox').update({ status: 'sent', sentAt: at }); } catch (e) { }
      return { ok: true };
    },
  };

  async function watchInbox() {
    if (inboxSub) return;
    const db = await dbP;
    if (!db || inboxSub) return;
    inboxSub = db.collection('rosa').doc('inbox').onSnapshot(s => {
      if (s.metadata && s.metadata.fromCache) return;
      lastInbox = s.exists ? s.data() : null;
      listeners.forEach(fn => { try { fn(lastInbox); } catch (e) { } });
    }, () => { });
  }
})(window);
