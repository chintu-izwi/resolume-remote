// Tests the server on a pretend Arena, in a throwaway folder. Run: node test/test-server.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { fakeArena } from './fake-arena.mjs';

const A = 8111, S = 8112, base = `http://127.0.0.1:${S}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-test-')), wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const check = (ok, what, more = "") => { console.log((ok ? "  ok    " : "  WRONG ") + what + (ok ? "" : "  " + more)); if (!ok) bad++; };
const until = async (fn, ms = 9000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(50); } return false; };

let arena = fakeArena(A); await arena.ready;
const L = { rev: 1, pages: [{ name: 'One', widgets: [] }] };
fs.writeFileSync(path.join(dir, 'layout.json'), JSON.stringify(L));
fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ pin: '123456', key: 'abc123' }));   // left over from 2.0, when there was a PIN
const start = () => spawn(process.execPath, [new URL('../server.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1').replace(/%20/g, ' '), '--port', S, '--arena', `127.0.0.1:${A}`, '--data', dir], { stdio: ['ignore', 'pipe', 'inherit'] });
let srv = start();
await until(() => fetch(base + '/').then(r => r.ok, () => false));

// this PC's own Wi-Fi address counts as "another device"
const lan = Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address;
const put = (l, rev) => fetch(base + '/layout.json', { method: 'PUT', headers: { 'x-base-rev': rev }, body: typeof l === 'string' ? l : JSON.stringify(l) });
const phone = () => new Promise(ok => { const ws = new WebSocket(`ws://127.0.0.1:${S}/`), p = { ws, got: [], say: o => ws.send(JSON.stringify(o)) }; ws.onmessage = e => { const m = JSON.parse(e.data); p.got.push(m); if (m.layers) p.comp = m; }; ws.onopen = () => ok(p); });
// a phone whose Wi-Fi dies: it says something, then goes silent without closing
const rawPhone = msgs => new Promise(ok => { const s = net.connect(S, '127.0.0.1', () => { s.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${S}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`); });
  s.once('data', async () => { await wait(500); for (const m of msgs) { const b = Buffer.from(JSON.stringify(m)); s.write(Buffer.concat([Buffer.from([0x81, 0x80 | 126, b.length >> 8, b.length & 255, 0, 0, 0, 0]), b])); } ok(s); }); s.on('error', () => {}); });

try {
  const p = await phone(); check(await until(() => p.comp), 'the composition reaches the phone');
  const master = arena.top.master, byId = q => `/parameter/by-id/${q.id}`;

  p.say({ action: 'set', parameter: byId(master), value: 0, release: 1 }); await until(() => master.value === 0);
  check(arena.log.at(-1).release === undefined, 'Arena gets a plain message');
  p.ws.close(); check(await until(() => master.value === 1, 2000), 'page closed while BLACKOUT is held: the wall comes back');

  const strobe = arena.top.video.effects[0].params.Opacity;
  const dead = await rawPhone([{ action: 'set', parameter: byId(strobe), value: 1, release: 0 }]); await until(() => strobe.value === 1);
  check(strobe.value === 1, 'STROBE is held'); const t = Date.now();
  check(await until(() => strobe.value === 0, 10000), `Wi-Fi dies while STROBE is held: it stops by itself (${((Date.now() - t) / 1000).toFixed(1)} s)`); dead.destroy();

  const q = await phone(); await until(() => q.comp);
  q.say({ action: 'set', parameter: byId(master), value: 0, release: 1 }); q.say({ action: 'set', parameter: byId(master), value: 0.5 }); await wait(200); q.ws.close(); await wait(500);
  check(master.value === 0.5, 'a normal fader move is not taken back when the phone leaves');

  // 2.3: a hold always ends, whatever goes away
  const near = (a, b) => Math.abs(a - b) < 1e-6, black = (secs = 0) => ({ action: 'black', parameter: byId(master), from: master.value, secs });
  let h = await phone(); await until(() => h.comp);
  const letgo = { action: 'set', parameter: byId(strobe), letgo: true, on: 1, value: 0 };
  h.say({ action: 'set', parameter: byId(strobe), value: 1, release: 0 }); await until(() => strobe.value === 1); arena.dropLines(); await wait(150); h.say(letgo);
  check(strobe.value === 1 && await until(() => strobe.value === 0, 4000), 'STROBE let go while the line to Arena is down: it stops when the line is back');
  h.say({ action: 'set', parameter: byId(strobe), value: 1, release: 0 }); await until(() => strobe.value === 1); arena.dropLines(); h.say(letgo); arena.set(strobe, 0.3); await wait(2200);
  check(strobe.value === 0.3, '... but a level someone set in Arena meanwhile stays', strobe.value);
  arena.set(strobe, 0); h.say({ action: 'set', parameter: byId(strobe), value: 1, release: 0 }); await until(() => strobe.value === 1); srv.kill(); await wait(300); srv = start(); await until(() => fetch(base + '/').then(r => r.ok, () => false));
  h = await phone(); h.say(letgo); check(await until(() => strobe.value === 0, 3000), 'STROBE held while this server is closed and started again: it stops'); await until(() => h.comp);
  arena.set(master, 0.6); h.say(black()); await until(() => master.value === 0); h.say({ action: 'set', parameter: byId(master), letgo: true, on: 0, value: 0.6 }); await wait(300);
  check(master.value === 0, 'a late let go of BLACKOUT does not undo a fade to black');

  // 2.3: fade to black goes by the real level
  await wait(1100); arena.set(master, 0.8); h.say(black()); check(await until(() => master.value === 0, 1000), 'brought back in Arena itself, then fade to black: black at the first tap', master.value);
  await wait(1100); h.say(black()); check(await until(() => near(master.value, 0.8), 1000), '... and back to 80%', master.value);
  h.say({ ...black(), from: 0 }); await wait(150); check(master.value === 0, 'a quick second tap, before the phone heard the level: black again', master.value);
  await wait(1100); arena.set(master, 0.6); h.say({ action: 'set', parameter: byId(master), value: 0, keep: 0.6 }); await until(() => master.value === 0); h.say(black());
  check(await until(() => near(master.value, 0.6), 1000), 'BLACKOUT clicked on at 60%, then brought back: 60%', master.value);
  h.say(black(1)); await wait(400); h.say(black(1)); check(master.value > 0.05 && await until(() => near(master.value, 0.6), 2000), 'fade turned round halfway: back to 60%', master.value);
  h.ws.close(); arena.set(master, 0.5); await wait(400);

  const idle = [1, 2, 3].map(() => net.connect(S, '127.0.0.1')); await wait(200); const t0 = Date.now(); await fetch(base + '/'); const ms = Date.now() - t0;
  check(ms < 500, `three silent connections do not hold up the page (${ms} ms)`); idle.forEach(s => s.destroy());

  const r = await phone(); await until(() => r.comp); await arena.stop();
  check(await until(() => r.got.some(m => m.type === 'rr' && m.arena === false && m.why === 'closed')), 'Arena closed: the phone is told');
  const other = http.createServer((_, s) => s.end('REAPER')); await new Promise(ok => other.listen(A, '127.0.0.1', ok));
  check(await until(() => r.got.some(m => m.why === 'other')), 'another program on that port: the phone is told'); other.closeAllConnections(); await new Promise(ok => other.close(ok));
  r.comp = null; arena = fakeArena(A); await arena.ready; check(await until(() => r.comp), 'Arena opened again: the phone goes on by itself'); r.ws.close();

  check((await put({ rev: 2, pages: L.pages }, 1)).ok, 'pages are saved');
  const c = await put({ rev: 3, pages: [{ name: 'Other', widgets: [] }] }, 1); check(c.status === 409 && (await c.json()).rev === 2, 'an old phone can not overwrite newer pages');
  check((await put('{"pages":', 2)).status === 400 && (await put({ pages: [{}] }, 2)).status === 400, 'damaged pages are refused');
  fs.writeFileSync(path.join(dir, 'layout.json'), '{"rev":2,"pa'); const back = await (await fetch(base + '/layout.json')).json();
  check(back.pages?.[0].name === 'One' && fs.readdirSync(dir).some(n => n.includes('damaged')), 'a damaged file is put aside and the last copy comes back');

  const via = (host, headers = {}, opt = {}) => new Promise(ok => { const q = http.request({ host, port: S, path: opt.path || '/layout.json', method: opt.method || 'GET', headers }, s => { s.resume(); ok({ code: s.statusCode, cookie: s.headers['set-cookie']?.[0] }); }); q.on('error', () => ok({ code: 0 })); q.end(opt.body); });
  check((await via('127.0.0.1', { host: 'some.site' })).code === 403 && (await via('127.0.0.1', { origin: 'https://some.site' }, { method: 'PUT', body: '{}' })).code === 403, 'other web sites are refused');
  check((await via('127.0.0.1', {}, { path: '/remote.json' })).code === 404 && (await via('127.0.0.1', {}, { path: '/../server.mjs' })).code === 404 && (await via('127.0.0.1', {}, { path: '/%zz' })).code === 404, 'no other file can be read');
  check((await via('127.0.0.1', {}, { path: '/arena/api/v1/composition/monitors' })).code === 200 && (await via('127.0.0.1', {}, { path: '/arena/api/v1/composition' })).code === 404, 'only pictures are passed on from Arena');
  if (lan) {
    check((await via(lan)).code === 200, 'another device gets in without a PIN');
    check((await via(lan, {}, { path: '/settings', method: 'PUT', body: '{"arena":"10.0.0.9:80"}' })).code === 403, '... but can not send the remote to another computer');
    check((await via(lan, { origin: 'https://some.site' })).code === 403, '... and a web site opened on it is still refused');
  } else console.log('  --    no network: another device was not tested');
} finally { srv.kill(); await arena.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
console.log(bad ? `\n${bad} WRONG` : '\nAll good'); process.exit(bad ? 1 : 0);
