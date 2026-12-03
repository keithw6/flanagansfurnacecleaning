/* DUCT DASH: the second counter game. You're the Home Pros duct robot, vacuuming the dust out
   of a house's ductwork. Dust bunnies roam the ducts: touch one and you lose a robot. Grab a
   HEPA filter and for a few seconds the bunnies get dizzy and you can suck them up. The floor
   registers on each side connect, and every so often the furnace kicks on and blows the
   bunnies along faster. Clear every duct to finish the house; each house is a bit faster.
   HP_DUCT.mount(el, { sound, onBook }) draws the game into el and returns { stop }.          */
(function (root) {
  'use strict';
  const T = 8;                                  // tile size in logical pixels
  const MAZE = [
    '###################',
    '#........#........#',
    '#o##.###.#.###.##o#',
    '#.##.###.#.###.##.#',
    '#.................#',
    '#.##.#.#####.#.##.#',
    '#....#...#...#....#',
    '####.###...###.####',
    '####.####-####.####',
    'V......#GGG#......V',
    '####.#.#####.#.####',
    '####.#.......#.####',
    '####.#.#####.#.####',
    '#........#........#',
    '#.##.###.#.###.##.#',
    '#o.#.....P.....#.o#',
    '##.#.#.#####.#.#.##',
    '#....#...#...#....#',
    '#.######.#.######.#',
    '#.................#',
    '###################',
  ];
  const COLS = MAZE[0].length, ROWS = MAZE.length;
  const HUD = 12, FOOT = 10, W = COLS * T, H = ROWS * T + HUD + FOOT;
  const KEY_HI = 'hp-duct-hi';
  const DIRS = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
  const ORDER = ['up', 'left', 'down', 'right'];
  const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
  const DOOR = { c: 9, r: 8 }, OUT = { c: 9, r: 7 }, HOME = { c: 9, r: 9 }, START = { c: 9, r: 15 }, BONUS_AT = { c: 9, r: 11 };
  const BONUS = [['LEGO', 100, '#e23b3b'], ['SOCK', 300, '#f2f2f2'], ['HAIRBALL', 500, '#8a6a4a'], ['DRYWALL', 700, '#d9d4c7'], ['TOY CAR', 1000, '#3a7bd5']];
  const BUNNIES = [
    { name: 'FLUFF', tint: '#d6d9d6', mode: 'chase', wait: 0 },
    { name: 'LINT', tint: '#c9a97a', mode: 'ahead', wait: 3 },
    { name: 'CLUMP', tint: '#8f9590', mode: 'wander', wait: 7 },
    { name: 'PUFF', tint: '#e8b9c9', mode: 'shy', wait: 11 },
  ];
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } },
  };
  const cell = (c, r) => (r < 0 || r >= ROWS || c < 0 || c >= COLS) ? '#' : MAZE[r][c];
  const center = (c, r) => ({ x: c * T + T / 2, y: r * T + T / 2 + HUD });

  function mount(el, opts = {}) {
    const snd = opts.sound || {}, play = k => { try { snd[k] && snd[k](); } catch (e) { } };
    el.innerHTML = `<div class="dd-wrap">
      <canvas class="dd-cv" width="${W}" height="${H}" aria-label="Duct Dash game"></canvas>
      <div class="dd-pad" aria-label="Controls">
        <button type="button" class="dd-b up" data-d="up" aria-label="Up">&#9650;</button>
        <button type="button" class="dd-b left" data-d="left" aria-label="Left">&#9664;</button>
        <button type="button" class="dd-b right" data-d="right" aria-label="Right">&#9654;</button>
        <button type="button" class="dd-b down" data-d="down" aria-label="Down">&#9660;</button>
      </div>
      <p class="dd-help">Arrow keys, WASD, swipe, or the buttons. Clear the dust, dodge the dust bunnies, grab a HEPA filter to suck them up. <b>Clear a whole house and win 5% off your duct cleaning.</b></p>
      <div class="dd-end" hidden><button type="button" class="qa send dd-book">Book a real duct cleaning</button> <button type="button" class="qa dd-again">Play again</button></div>
    </div>`;
    const cv = el.querySelector('canvas'), g = cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    let raf = 0, last = 0, live = true;
    let game = null;
    const hi = () => Number(store.get(KEY_HI) || 0);

    function newGame() {
      game = { score: 0, lives: 3, level: 1, state: 'title', t: 0, msg: '' };
      newLevel();
      game.state = 'title';
    }
    function newLevel() {
      game.dust = MAZE.map(row => row.split('').map(ch => ch === '.' ? 1 : ch === 'o' ? 2 : 0));
      game.left = game.dust.flat().filter(Boolean).length;
      game.eaten = 0; game.bonus = null; game.bonusShown = 0;
      resetActors();
    }
    function resetActors() {
      const s = center(START.c, START.r);
      game.p = { x: s.x, y: s.y, c: START.c, r: START.r, dir: null, want: null, spin: 0 };
      game.b = BUNNIES.map((d, i) => {
        const home = i === 0 ? center(OUT.c, OUT.r) : center(8 + (i - 1), HOME.r);
        return { ...d, i, x: home.x, y: home.y, c: i === 0 ? OUT.c : 8 + (i - 1), r: i === 0 ? OUT.r : HOME.r, dir: 'left', state: i === 0 ? 'out' : 'home', release: game.t + d.wait * Math.max(0.5, 1 - (game.level - 1) * 0.15), dizzy: 0, bob: 0 };
      });
      game.fright = 0; game.chain = 0; game.blower = game.t + 18; game.blowing = 0;
      game.ready = 1.6;
    }
    const lvlSpeed = () => 1 + Math.min(0.5, (game.level - 1) * 0.08);

    // --------------------------------------------------------------- movement
    const passable = (c, r, who) => { const ch = cell(c, r); return ch !== '#' && (who === 'p' ? ch !== '-' && ch !== 'G' : true); };
    // move an actor `dist` pixels along its direction, calling pick() at each tile centre
    function travel(e, dist, pick) {
      let guard = 0;
      while (dist > 0.0001 && guard++ < 8) {
        const cc = center(e.c, e.r);
        const atCenter = Math.abs(e.x - cc.x) < 0.01 && Math.abs(e.y - cc.y) < 0.01;
        if (atCenter) {
          const d = pick(e);
          if (!d) return;
          e.dir = d;
          // floor registers: going out one side comes in the other
          if (cell(e.c, e.r) === 'V' && ((e.c === 0 && d === 'left') || (e.c === COLS - 1 && d === 'right'))) {
            e.c = e.c === 0 ? COLS - 1 : 0; const n = center(e.c, e.r); e.x = n.x; e.y = n.y; continue;
          }
          const v = DIRS[d]; e.c += v.x; e.r += v.y;
        } else if (!e.dir) return;
        const tgt = center(e.c, e.r), dx = tgt.x - e.x, dy = tgt.y - e.y, gap = Math.abs(dx) + Math.abs(dy);
        if (dist >= gap) { e.x = tgt.x; e.y = tgt.y; dist -= gap; }
        else { e.x += Math.sign(dx) * dist; e.y += Math.sign(dy) * dist; dist = 0; }
      }
    }
    const open = (e, d, who) => { const v = DIRS[d]; const nc = e.c + v.x, nr = e.r + v.y; if (cell(e.c, e.r) === 'V' && (nc < 0 || nc >= COLS)) return true; return passable(nc, nr, who); };
    function pickPlayer(p) {
      if (p.want && open(p, p.want, 'p')) return p.want;
      if (p.dir && open(p, p.dir, 'p')) return p.dir;
      return null;
    }
    const dist2 = (a, b) => (a.c - b.c) ** 2 + (a.r - b.r) ** 2;
    function targetFor(b) {
      const p = game.p, pd = DIRS[p.dir || 'left'];
      if (b.state === 'eyes') return DOOR;
      if (b.state === 'leave') return OUT;
      if (game.fright > 0 && b.dizzy) return { c: Math.floor(Math.random() * COLS), r: Math.floor(Math.random() * ROWS) };
      if (b.mode === 'chase') return { c: p.c, r: p.r };
      if (b.mode === 'ahead') return { c: p.c + pd.x * 3, r: p.r + pd.y * 3 };
      if (b.mode === 'shy') return dist2(b, p) > 36 ? { c: p.c, r: p.r } : { c: 1, r: ROWS - 2 };
      return Math.random() < 0.5 ? { c: p.c, r: p.r } : { c: Math.floor(Math.random() * COLS), r: Math.floor(Math.random() * ROWS) };
    }
    function pickBunny(b) {
      if (b.state === 'eyes' && b.c === DOOR.c && b.r === DOOR.r) { b.state = 'enter'; }
      if (b.state === 'enter') { if (b.r < HOME.r) return 'down'; b.state = 'leave'; b.dizzy = 0; return 'up'; }
      if (b.state === 'leave' && b.c === OUT.c && b.r === OUT.r) b.state = 'out';
      const tgt = targetFor(b), who = b.state === 'out' ? 'bo' : 'b';
      let best = null, bd = Infinity;
      for (const d of ORDER) {
        if (d === OPP[b.dir] && (b.state === 'out' || b.state === 'eyes')) continue;
        const v = DIRS[d], nc = b.c + v.x, nr = b.r + v.y, ch = cell(nc, nr);
        if (!open(b, d, who)) continue;
        if (b.state === 'out' && (ch === '-' || ch === 'G')) continue;   // out bunnies stay out of the house
        const s = (nc - tgt.c) ** 2 + (nr - tgt.r) ** 2;
        if (s < bd) { bd = s; best = d; }
      }
      return best || OPP[b.dir];
    }

    // ----------------------------------------------------------------- update
    function update(dt) {
      game.t += dt;
      if (game.state !== 'play') { if (game.state === 'dying' && (game.t - game.at) > 1.6) afterDeath(); if (game.state === 'clear' && (game.t - game.at) > 2.2) { game.level++; newLevel(); game.state = 'play'; } return; }
      if (game.ready > 0) { game.ready -= dt; return; }
      const p = game.p, sp = lvlSpeed();
      p.spin += dt * 14;
      travel(p, 6.2 * sp * T * dt, pickPlayer);
      // eat
      const here = game.dust[p.r] && game.dust[p.r][p.c];
      const cc = center(p.c, p.r);
      if (here && Math.abs(p.x - cc.x) < 3 && Math.abs(p.y - cc.y) < 3) {
        game.dust[p.r][p.c] = 0; game.left--; game.eaten++;
        if (here === 2) { game.score += 50; game.fright = Math.max(2.5, 7 - (game.level - 1) * 0.7); game.chain = 0; game.b.forEach(b => { if (b.state === 'out' || b.state === 'home' || b.state === 'leave') { b.dizzy = 1; if (b.state === 'out') b.dir = OPP[b.dir]; } }); play('select'); }
        else { game.score += 10; if (game.eaten % 6 === 0) play('blip'); }
        if ((game.eaten === 60 || game.eaten === 130) && !game.bonus) { const k = BONUS[Math.min(BONUS.length - 1, game.level - 1)]; game.bonus = { name: k[0], pts: k[1], color: k[2], until: game.t + 9 }; }
        if (game.left <= 0) {
          game.state = 'clear'; game.at = game.t; play('win');
          // first house cleared: 5% off a real cleaning
          if (!game.won) { game.won = true; let pr = null; try { pr = opts.onWin && opts.onWin(); } catch (e) { } game.prize = pr || { pct: 5 }; showEnd(true); }
          return;
        }
      }
      if (game.bonus) {
        if (game.t > game.bonus.until) game.bonus = null;
        else if (p.c === BONUS_AT.c && p.r === BONUS_AT.r) { game.score += game.bonus.pts; game.pop = { text: String(game.bonus.pts), x: p.x, y: p.y, until: game.t + 1 }; game.bonus = null; play('win'); }
      }
      if (game.fright > 0) { game.fright -= dt; if (game.fright <= 0) game.b.forEach(b => { b.dizzy = 0; }); }
      // the furnace kicks on now and then: the air blows the bunnies along faster
      if (!game.blowing && game.t > game.blower) { game.blowing = 4.5; }
      if (game.blowing) { game.blowing -= dt; if (game.blowing <= 0) { game.blowing = 0; game.blower = game.t + 16 + Math.random() * 8; } }
      for (const b of game.b) {
        b.bob += dt * 6;
        if (b.state === 'home') { if (game.t >= b.release) { b.state = 'leave'; } else continue; }
        let s = b.state === 'eyes' ? 12 : b.dizzy && game.fright > 0 ? 3.4 : 5.6 * sp * (game.blowing ? 1.3 : 1);
        if (cell(b.c, b.r) === 'V' || b.c <= 1 || b.c >= COLS - 2) s *= b.state === 'eyes' ? 1 : 0.6;   // slow in the registers
        travel(b, s * T * dt, pickBunny);
        if (b.state === 'eyes') continue;
        if (Math.abs(b.x - p.x) < 5 && Math.abs(b.y - p.y) < 5) {
          if (b.dizzy && game.fright > 0) {
            const pts = 200 * Math.pow(2, game.chain++); game.score += pts; b.state = 'eyes'; b.dizzy = 0;
            game.pop = { text: String(pts), x: b.x, y: b.y, until: game.t + 1 }; play('win');
          } else { die(); return; }
        }
      }
    }
    function die() { game.state = 'dying'; game.at = game.t; game.lives--; play('error'); }
    function afterDeath() {
      if (game.lives <= 0) { game.state = 'over'; game.at = game.t; if (game.score > hi()) store.set(KEY_HI, game.score); showEnd(true); return; }
      resetActors(); game.state = 'play';
    }
    function showEnd(on) {
      const e = el.querySelector('.dd-end'); if (!e) return;
      e.hidden = !(on || (game && game.won));
      const bk = el.querySelector('.dd-book'), ag = el.querySelector('.dd-again');
      if (bk) bk.textContent = game && game.prize ? `Book with my ${game.prize.pct}% off` : 'Book a real duct cleaning';
      if (ag) ag.hidden = !(game && game.state === 'over');
    }

    // ------------------------------------------------------------------- draw
    function px(x, y, w, h, c) { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); }
    function drawMaze() {
      px(0, 0, W, H, '#0d110f');
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const ch = MAZE[r][c], x = c * T, y = r * T + HUD;
        if (ch === '#') {
          // galvanized sheet metal: lighter seam on the side facing a duct, rivets
          px(x, y, T, T, '#5b6266');
          if (cell(c, r - 1) !== '#') px(x, y, T, 1, '#a9b1b5');
          if (cell(c, r + 1) !== '#') px(x, y + T - 1, T, 1, '#2e3436');
          if (cell(c - 1, r) !== '#') px(x, y, 1, T, '#8c9498');
          if (cell(c + 1, r) !== '#') px(x + T - 1, y, 1, T, '#3c4346');
          if ((c + r) % 3 === 0) px(x + 3, y + 3, 1, 1, '#c3cacd');
        } else {
          px(x, y, T, T, '#1a201c');
          if (ch === '-') px(x, y + 3, T, 2, '#d9a441');
          if (ch === 'V') { for (let k = 1; k < T; k += 2) px(x + 1, y + k, T - 2, 1, '#3b4a40'); }
        }
      }
      // the bunny nest behind the return-air grille
      px(8 * T, 9 * T + HUD, 3 * T, T, '#241d1f');
    }
    function drawDust() {
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const d = game.dust[r][c]; if (!d) continue;
        const { x, y } = center(c, r);
        if (d === 1) px(x - 1, y - 1, 2, 2, '#b8a98d');
        else if (Math.floor(game.t * 4) % 2 === 0 || game.state !== 'play') {
          // HEPA filter: white pleated square
          px(x - 3, y - 3, 6, 6, '#f4f4f0'); px(x - 3, y - 1, 6, 1, '#b9c2c6'); px(x - 3, y + 1, 6, 1, '#b9c2c6'); px(x - 3, y - 3, 6, 1, '#3faa35');
        }
      }
    }
    function drawRobot(p, dead) {
      const x = Math.round(p.x), y = Math.round(p.y), a = dead ? (game.t - game.at) * 12 : 0;
      // round robot vacuum, Home Pros green, dark bumper on the front
      g.fillStyle = dead && Math.floor((game.t - game.at) * 8) % 2 ? '#2a5a26' : '#3faa35';
      g.beginPath(); g.arc(x, y, 3.6, 0, Math.PI * 2); g.fill();
      px(x - 1, y - 1, 2, 2, '#e8f5e4');
      const d = DIRS[p.dir || 'right'], ang = Math.atan2(d.y, d.x) + a;
      g.strokeStyle = '#101510'; g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, 3.4, ang - 0.9, ang + 0.9); g.stroke();
      // spinning side brushes at the front corners
      for (const s of [-0.75, 0.75]) {
        const bx = x + Math.cos(ang + s) * 3.8, by = y + Math.sin(ang + s) * 3.8, k = p.spin + s * 3;
        g.strokeStyle = '#ffd34d'; g.lineWidth = 0.7; g.beginPath();
        g.moveTo(bx - Math.cos(k) * 1.4, by - Math.sin(k) * 1.4); g.lineTo(bx + Math.cos(k) * 1.4, by + Math.sin(k) * 1.4); g.stroke();
      }
    }
    function drawBunny(b) {
      const x = Math.round(b.x), y = Math.round(b.y + (b.state === 'home' ? Math.sin(b.bob) : 0));
      if (b.state === 'eyes') { px(x - 3, y - 1, 2, 2, '#fff'); px(x + 1, y - 1, 2, 2, '#fff'); px(x - 2, y, 1, 1, '#123'); px(x + 2, y, 1, 1, '#123'); return; }
      const dizzy = b.dizzy && game.fright > 0, flash = dizzy && game.fright < 1.8 && Math.floor(game.t * 8) % 2;
      const body = dizzy ? (flash ? '#ffffff' : '#7f9fd6') : b.tint;
      // fluffy round body with two ears
      g.fillStyle = body; g.beginPath(); g.arc(x, y + 0.5, 3.4, 0, Math.PI * 2); g.fill();
      const ear = Math.sin(b.bob) > 0 ? 0 : 1;
      px(x - 3, y - 6 + ear, 2, 3, body); px(x + 1, y - 6, 2, 3, body);
      px(x - 3, y - 4, 1, 1, '#ff8fb3'); px(x + 2, y - 4, 1, 1, '#ff8fb3');
      if (dizzy) { px(x - 2, y - 1, 1, 1, '#fff'); px(x + 1, y - 1, 1, 1, '#fff'); px(x - 1, y + 1, 3, 1, '#fff'); }
      else { px(x - 2, y - 1, 2, 2, '#fff'); px(x + 1, y - 1, 2, 2, '#fff'); const d = DIRS[b.dir] || { x: 0, y: 0 }; px(x - 2 + (d.x > 0 ? 1 : 0), y - 1 + (d.y > 0 ? 1 : 0), 1, 1, '#111'); px(x + 1 + (d.x > 0 ? 1 : 0), y - 1 + (d.y > 0 ? 1 : 0), 1, 1, '#111'); }
      // stray fluff
      px(x - 4, y + 2, 1, 1, body); px(x + 3, y + 3, 1, 1, body);
    }
    function text(s, x, y, c, align) { g.fillStyle = c || '#fff'; g.font = '6px monospace'; g.textAlign = align || 'left'; g.textBaseline = 'top'; g.fillText(s, x, y); }
    function draw() {
      drawMaze(); drawDust();
      if (game.bonus) { const { x, y } = center(BONUS_AT.c, BONUS_AT.r); px(x - 3, y - 2, 6, 4, game.bonus.color); px(x - 3, y - 2, 6, 1, '#fff'); }
      if (game.state !== 'over') game.b.forEach(drawBunny);
      if (game.state !== 'over' && game.state !== 'clear') drawRobot(game.p, game.state === 'dying');
      if (game.state === 'clear' && Math.floor(game.t * 4) % 2) drawRobot(game.p);
      if (game.pop && game.t < game.pop.until) text(game.pop.text, game.pop.x, game.pop.y - 8, '#7fd6ff', 'center');
      // HUD
      px(0, 0, W, HUD, '#0a0d0b');
      text('SCORE ' + game.score, 2, 3, '#fff');
      text('HI ' + Math.max(hi(), game.score), W / 2, 3, '#ffd34d', 'center');
      text('HOUSE ' + game.level, W - 2, 3, '#7fd66f', 'right');
      const fy = ROWS * T + HUD;
      px(0, fy, W, FOOT, '#0a0d0b');
      for (let i = 0; i < Math.max(0, game.lives - (game.state === 'play' || game.state === 'title' ? 1 : 0)); i++) { g.fillStyle = '#3faa35'; g.beginPath(); g.arc(6 + i * 9, fy + 5, 3, 0, Math.PI * 2); g.fill(); }
      if (game.blowing && game.state === 'play') text('FURNACE ON: AIR BLOWING!', W - 2, fy + 2, Math.floor(game.t * 6) % 2 ? '#ff9b5e' : '#ffd34d', 'right');
      else if (game.fright > 0 && game.state === 'play') text('HEPA POWER ' + Math.ceil(game.fright), W - 2, fy + 2, '#7fd6ff', 'right');
      // banners
      const mid = HUD + 11 * T + 1;
      if (game.state === 'title') {
        px(10, HUD + 40, W - 20, 68, 'rgba(10,13,11,.92)');
        text('DUCT DASH', W / 2, HUD + 46, '#3faa35', 'center');
        text('Vacuum every duct clean.', W / 2, HUD + 60, '#fff', 'center');
        text('Dodge the dust bunnies.', W / 2, HUD + 69, '#fff', 'center');
        text('HEPA filter = suck them up!', W / 2, HUD + 78, '#7fd6ff', 'center');
        text('Clear a house: 5% OFF!', W / 2, HUD + 86, '#ffd34d', 'center');
        if (Math.floor(game.t * 2) % 2) text('TAP OR PRESS A KEY TO START', W / 2, HUD + 96, '#fff', 'center');
      } else if (game.state === 'play' && game.ready > 0) text('READY!', W / 2, mid, '#ffd34d', 'center');
      else if (game.state === 'clear') { text('DUCTS CLEAN!', W / 2, mid - 6, '#7fd66f', 'center'); if (game.won && game.level === 1) text('YOU WON 5% OFF!', W / 2, mid + 4, '#ffd34d', 'center'); }
      else if (game.state === 'over') {
        px(14, HUD + 50, W - 28, 44, 'rgba(10,13,11,.92)');
        text('GAME OVER', W / 2, HUD + 56, '#ff7a6b', 'center');
        text('SCORE ' + game.score, W / 2, HUD + 68, '#fff', 'center');
        text(game.score >= hi() && game.score > 0 ? 'NEW HIGH SCORE!' : 'HIGH ' + hi(), W / 2, HUD + 78, '#ffd34d', 'center');
      }
    }

    // --------------------------------------------------------------- controls
    function start() {
      if (game.state === 'title') { game.state = 'play'; game.ready = 1.6; play('select'); }
      else if (game.state === 'over') { const won = game.won, prize = game.prize; newGame(); game.won = won; game.prize = prize; showEnd(false); game.state = 'play'; play('select'); }
    }
    function steer(d) {
      if (!game) return;
      if (game.state === 'title' || game.state === 'over') start();
      const p = game.p; p.want = d;
      // turning around can happen any time, not just at a junction
      if (p.dir && d === OPP[p.dir]) { const cc = center(p.c, p.r); if (Math.abs(p.x - cc.x) > 0.01 || Math.abs(p.y - cc.y) > 0.01) { const v = DIRS[p.dir]; p.c -= v.x; p.r -= v.y; p.dir = d; } }
    }
    const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right' };
    const onKey = e => {
      if (!live || !el.isConnected || el.offsetParent === null) return;
      const d = KEYS[e.key];
      if (d) { e.preventDefault(); steer(d); }
      else if ((e.key === 'Enter' || e.key === ' ') && (game.state === 'title' || game.state === 'over')) { e.preventDefault(); start(); }
    };
    window.addEventListener('keydown', onKey);
    el.querySelectorAll('.dd-b').forEach(b => b.addEventListener('pointerdown', e => { e.preventDefault(); steer(b.dataset.d); }));
    let touch = null;
    cv.addEventListener('pointerdown', e => { touch = { x: e.clientX, y: e.clientY }; if (game.state === 'title' || game.state === 'over') start(); });
    cv.addEventListener('pointermove', e => {
      if (!touch) return;
      const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
      steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
      touch = { x: e.clientX, y: e.clientY };
    });
    cv.addEventListener('pointerup', () => { touch = null; });
    cv.style.touchAction = 'none';
    el.querySelector('.dd-again').onclick = () => { start(); };
    el.querySelector('.dd-book').onclick = () => { if (opts.onBook) opts.onBook(null); };

    function frame(ts) {
      if (!live) return;
      const dt = Math.min(0.05, last ? (ts - last) / 1000 : 0); last = ts;
      update(dt); draw();
      raf = requestAnimationFrame(frame);
    }
    newGame();
    raf = requestAnimationFrame(frame);
    return {
      stop() { live = false; cancelAnimationFrame(raf); window.removeEventListener('keydown', onKey); },
      peek: () => game,
    };
  }

  root.HP_DUCT = { mount, MAZE };
})(window);
