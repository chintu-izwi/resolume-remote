// Resolume Remote, made by Chintu (https://github.com/chintu-izwi). MIT license.
// Resolume Remote server: gives the page to the phones and stands between them and Arena.
// It is in the middle so that a phone that drops off the Wi-Fi can not leave STROBE or BLACKOUT stuck on.
// Run: node server.mjs [--port 8090] [--arena 127.0.0.1:8080] [--data <folder>]
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { attachWebSocketServer, allowed } from './lib/ws_server.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const PORT = +arg('port', 8090);
const DATA = path.resolve(arg('data', ROOT));
const LAYOUT = path.join(DATA, 'layout.json'), COPIES = path.join(DATA, 'layout-copies'), CONFIG = path.join(DATA, 'remote.json');

// ---------- files ----------
// Written next to the file first, then swapped in, so a power cut can not leave half a file.
function saveFile(file, text) { const t = file + '.tmp'; fs.writeFileSync(t, text); fs.renameSync(t, file); }

fs.mkdirSync(DATA, { recursive: true });
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch {}
const saveConfig = () => saveFile(CONFIG, JSON.stringify({ arena: cfg.arena }, null, 1));

const goodLayout = l => l && Array.isArray(l.pages) && l.pages.length > 0 && l.pages.every(p => p && Array.isArray(p.widgets));
const parse = t => { try { return JSON.parse(t); } catch { return null; } };
function readLayout() {
  let t; try { t = fs.readFileSync(LAYOUT, 'utf8'); } catch { return null; }
  const l = parse(t); if (goodLayout(l)) return l;
  // damaged: put it aside and take the newest good copy
  try { fs.renameSync(LAYOUT, LAYOUT.replace('.json', `.damaged-${Date.now()}.json`)); } catch {}
  let names = []; try { names = fs.readdirSync(COPIES).filter(n => n.endsWith('.json')).sort().reverse(); } catch {}
  for (const n of names) {
    const c = parse(fs.readFileSync(path.join(COPIES, n), 'utf8'));
    if (goodLayout(c)) { console.log(`  Your pages file was damaged. Took the copy ${n}.`); saveFile(LAYOUT, JSON.stringify(c)); return c; }
  }
  return null;
}
function copyLayout() {   // the pages as they were before today's first change; 30 days are kept
  const today = path.join(COPIES, new Date().toLocaleDateString('sv') + '.json');
  if (fs.existsSync(today) || !fs.existsSync(LAYOUT)) return;
  fs.mkdirSync(COPIES, { recursive: true }); fs.copyFileSync(LAYOUT, today);
  fs.readdirSync(COPIES).sort().reverse().slice(30).forEach(n => fs.unlinkSync(path.join(COPIES, n)));
}

// ---------- where Arena is ----------
// Arena writes its own web server port in its preferences, so nobody has to type it.
function arenaAddress() {
  const set = arg('arena', cfg.arena); if (set) return set;
  try {
    const x = fs.readFileSync(path.join(os.homedir(), 'Documents', 'Resolume Arena', 'Preferences', 'server.xml'), 'utf8');
    return '127.0.0.1:' + (x.match(/<ServerController[^>]*\bport="(\d+)"/) || [, 8080])[1];
  } catch { return '127.0.0.1:8080'; }
}
// Why is there no connection? REAPER's web remote uses port 8080 too, so "something answers" is not enough.
async function whyNot() {
  try {
    const r = await fetch(`http://${arenaAddress()}/api/v1/product`, { signal: AbortSignal.timeout(1500) });
    if (r.ok && /arena|avenue/i.test((await r.json()).name)) return '';
  } catch (e) { if (e.name === 'TypeError' || e.name === 'TimeoutError') return 'closed'; }
  return 'other';
}

// ---------- who may use it ----------
// No PIN (not wanted): every device on this Wi-Fi can use the remote. Web pages from outside can not, see allowed().
const isHere = req => /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(req.socket.remoteAddress || '');
const urls = () => Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => `http://${a.address}:${PORT}`);
function qr(text) {
  try { const q = createRequire(import.meta.url)('./lib/qrcode.js')(0, 'M'); q.addData(text); q.make(); return q.createDataURL(5, 2); } catch { return ''; }
}

// ---------- web ----------
const body = (req, max) => new Promise((ok, no) => {
  const b = []; let n = 0;
  req.on('data', d => { if ((n += d.length) > max) { no(new Error('too big')); req.destroy(); } else b.push(d); });
  req.on('end', () => ok(Buffer.concat(b).toString('utf8'))); req.on('error', no);
});
// Only these addresses of Arena are passed on: pictures. Everything that changes something goes through the socket.
const PICTURES = /^\/api\/v1\/composition\/(clips\/by-id\/\d+\/thumbnail|monitors(\/\d+\/snapshot\.jpg)?)$/;

async function picture(to) {
  const r = await fetch(`http://${arenaAddress()}${to}`, { signal: AbortSignal.timeout(4000) });
  return { status: r.status, data: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'application/octet-stream' };
}
// Arena draws a live picture at full size, so however many phones look, it is asked at most twice a second.
const shots = new Map();
function shared(to) {
  const s = shots.get(to); if (s && Date.now() - s.at < 500) return s.job;
  const job = picture(to); shots.set(to, { at: Date.now(), job }); return job;
}

const server = http.createServer(async (req, res) => {
  const send = (code, data, type = 'application/json', extra = {}) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', ...extra });
    res.end(type === 'application/json' ? JSON.stringify(data) : data);
  };
  try {
    if (!allowed(req.headers)) return send(403, { error: 'Not from here' });
    const p = req.url.split('?')[0], m = req.method;
    if (m === 'GET' && (p === '/' || p === '/index.html')) return send(200, fs.readFileSync(path.join(ROOT, 'index.html')), 'text/html; charset=utf-8');
    if (p === '/layout.json') {
      if (m === 'GET') { const l = readLayout(); return l ? send(200, l) : send(404, { error: 'No pages yet' }); }
      if (m === 'PUT') {
        const l = parse(await body(req, 2e6)); if (!goodLayout(l)) return send(400, { error: 'Bad layout' });
        // the page says which version it started from; if another device saved since, nothing is overwritten
        const now = readLayout();
        if (now && String(now.rev ?? '') !== String(req.headers['x-base-rev'] ?? '')) return send(409, now);
        copyLayout(); saveFile(LAYOUT, JSON.stringify(l)); return send(200, { ok: true });
      }
    }
    if (p === '/settings') {
      if (m === 'PUT') {
        if (!isHere(req)) return send(403, { error: `Change this on the PC itself, at http://localhost:${PORT}` });   // or anyone could send the remote to another computer
        const a = String((parse(await body(req, 500)) || {}).arena || '').trim();
        if (a && !/^[\w.-]+:\d{1,5}$/.test(a)) return send(400, { error: 'That is not an address' });
        if (a) cfg.arena = a; else delete cfg.arena;
        saveConfig(); for (const l of links) l.again();
      }
      const list = urls();
      return send(200, { arena: arenaAddress(), auto: !cfg.arena, urls: list, qr: list[0] ? qr(list[0]) : '' });
    }
    if (m === 'GET' && p.startsWith('/arena/')) {
      const to = p.slice(6); if (!PICTURES.test(to)) return send(404, { error: 'Not found' });
      const r = await (to.endsWith('.jpg') ? shared(to) : picture(to));
      const keep = to.endsWith('thumbnail') && r.status === 200 && req.url.includes('?t=');   // the address changes when the picture does
      return send(r.status, r.data, r.type, keep ? { 'Cache-Control': 'private, max-age=86400' } : {});
    }
    send(404, { error: 'Not found' });
  } catch (e) { send(e.name === 'TypeError' || e.name === 'TimeoutError' ? 502 : 400, { error: 'That did not work' }); }
});

// ---------- fades run here, so they stay smooth and finish even when the phone leaves ----------
const fades = new Map(), before = new Map();   // parameter -> running fade; parameter -> its level before it went to black
const kept = new Map();                        // parameter clicked on (not held) -> the value to go back to; every phone can click it off again
const ended = new Map();                       // parameter -> where the last fade ended and when; a phone hears that a moment later
const owed = new Map();                        // parameter -> a hold that ended while Arena could not hear it
const stopFade = p => { clearInterval(fades.get(p)?.timer); fades.delete(p); ended.delete(p); };
function black(p, from, secs, put) {   // to black, or back to where it was
  const f = fades.get(p), e = ended.get(p);
  if (f) from = f.now; else if (e && Date.now() - e.at < 1000) from = e.level;
  // only the real level counts: the picture may have been brought back in Arena itself since the last fade
  const back = f ? before.has(p) : from <= 0.001, held = [...links].find(l => l.held.has(p))?.held.get(p).back.value;
  const to = back ? held ?? kept.get(p) ?? before.get(p) ?? 1 : 0;
  if (back) before.delete(p); else before.set(p, f ? f.to : from);
  kept.delete(p); stopFade(p);
  const t0 = Date.now(), run = { to, now: from }, step = () => {
    const k = secs > 0 ? Math.min(1, (Date.now() - t0) / (secs * 1000)) : 1;
    put(run.now = from + (to - from) * k); if (k >= 1) { stopFade(p); ended.set(p, { level: to, at: Date.now() }); }
  };
  run.timer = setInterval(step, 40); fades.set(p, run); step();
}

// ---------- one line to Arena for every phone ----------
const links = new Set();
attachWebSocketServer(server, phone => {
  let arena = null, up = false, timer = 0, gone = false, fading = 0;
  const held = new Map();   // what this phone is holding right now -> { on: the value it holds, back: the message that lets it go }
  const delays = [];        // how long the last messages were on the way (only compared with each other: the clocks differ)
  const put = o => { if (up) arena.send(JSON.stringify(o)); };
  const ask = p => put({ action: 'get', parameter: p });
  const tell = async () => { const why = await whyNot(); if (!up && !gone) phone.sendJson({ type: 'rr', arena: false, why, at: arenaAddress() }); };
  const open = () => {
    clearTimeout(timer); if (gone) return;
    const ws = arena = new WebSocket(`ws://${arenaAddress()}/api/v1`);
    ws.onopen = () => { if (ws !== arena) return ws.close(); up = true; for (const [p, h] of owed) if (h.back.action === 'set') ask(p); else { owed.delete(p); put(h.back); } };
    ws.onmessage = e => {
      if (ws !== arena || typeof e.data !== 'string') return;
      if (owed.size) settle(parse(e.data));
      if (phone.socket.writableLength > 2e7) return phone.socket.destroy();   // a phone that can not keep up starts again
      phone.sendText(e.data);
    };
    ws.onerror = () => {};
    ws.onclose = () => { if (ws !== arena) return; up = false; if (!gone) { tell(); timer = setTimeout(open, 1500); } };
  };
  const elsewhere = p => [...links].find(l => l.held !== held && l.held.has(p))?.held.get(p);   // another phone holds the same thing
  // Lets go. When Arena can not hear it now, or this server was started again since (then "late" is what the phone remembers), it is owed.
  const release = (p, late) => {
    const h = held.get(p) || late, sure = held.has(p) && up && arena.readyState === 1; held.delete(p);
    if (!h || elsewhere(p)) return;
    if (sure) return put(h.back);
    owed.set(p, h); ask(p);
  };
  // Arena tells the value of something owed: put it back only when it is still on, and not when someone made it black on purpose.
  const settle = m => {
    const p = '/parameter/by-id/' + m?.id, h = owed.get(p); if (!h || m.value === undefined) return;
    owed.delete(p); if ((m.value === h.on || Math.abs(m.value - h.on) < 1e-4) && !kept.has(p) && !before.has(p) && !elsewhere(p)) put(h.back);
  };
  const letGo = () => { for (const p of [...held.keys()]) release(p); };
  const link = { held, again() { letGo(); const old = arena; arena = null; up = false; old?.close(); open(); } };
  links.add(link);
  // a live phone answers a ping every second; when it goes quiet, what it held is let go before the line itself is given up
  const watch = setInterval(() => { if (held.size && Date.now() - phone.lastSeen > 2200) letGo(); }, 250);

  phone.on('message', text => {
    const msg = parse(text); if (!msg || typeof msg !== 'object') return;
    let late = false;
    if (typeof msg.t === 'number') { delays.push(Date.now() - msg.t); if (delays.length > 30) delays.shift(); late = delays.at(-1) - Math.min(...delays) > 1500; }
    if (msg.action === 'ping') return phone.sendJson({ type: 'rr', pong: true, n: msg.n, arena: up });
    if (typeof msg.parameter !== 'string') return;
    const { action, parameter: p, value } = msg;
    if (msg.letgo) return release(p, action === 'set' && value !== undefined ? { on: msg.on, back: { action, parameter: p, value } } : undefined);
    if (!up) { if (action === 'trigger' && value === false) release(p); return; }
    if (/^(subscribe|unsubscribe|get)$/.test(action)) return put({ action, parameter: p });
    if (action === 'trigger' && value === false) { held.delete(p); return put({ action, parameter: p, value }); }
    if (late) return phone.sendJson({ type: 'rr', late: true });   // a tap that was stuck in bad Wi-Fi must not change the wall seconds later
    if (action === 'black') { const secs = Math.max(0, Math.min(30, +msg.secs || 0)); fading = Date.now() + secs * 1000; return black(p, Math.max(0, Math.min(1, +msg.from || 0)), secs, v => put({ action: 'set', parameter: p, value: v })); }
    if (action === 'set') {
      stopFade(p); if (msg.release === undefined) { before.delete(p); held.delete(p); }
      else { owed.delete(p); held.set(p, elsewhere(p) || { on: value, back: { action, parameter: p, value: msg.release } }); }
      if (msg.keep !== undefined) kept.set(p, msg.keep);
      const to = msg.back && kept.has(p) ? kept.get(p) : value;
      if (msg.keep === undefined && msg.release === undefined) kept.delete(p);
      return put({ action, parameter: p, value: to });
    }
    if (action === 'trigger') { if (value === true) held.set(p, { back: { action, parameter: p, value: false } }); return put(value === undefined ? { action, parameter: p } : { action, parameter: p, value }); }
  });
  phone.on('close', () => {
    if (gone) return; gone = true; clearTimeout(timer); clearInterval(watch);
    letGo(); links.delete(link); const ws = arena; setTimeout(() => { up = false; ws?.close(); }, Math.max(0, fading - Date.now()) + 300);
  });
  open();
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log(`\n  Port ${PORT} is already in use. Resolume Remote is probably open already: look for its other black window.\n`); process.exit(3); }
  throw e;
});
server.listen(PORT, () => {
  console.log(`\n  Resolume Remote is running. Keep this window open.\n\n  On your phone (same Wi-Fi) open:`);
  urls().forEach(u => console.log('    ' + u));
  console.log(`  On this computer:  http://localhost:${PORT}\n  Looking for Resolume at ${arenaAddress()}\n`);
});
