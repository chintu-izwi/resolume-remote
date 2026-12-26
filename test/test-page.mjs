// Tests the page in a real (hidden) browser with real finger touches, on a pretend Arena. Run: node test/test-page.mjs [folder for pictures]
// It runs its three parts side by side; one part alone: --part=1
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeArena } from './fake-arena.mjs';

const part = +(process.argv.find(a => a.startsWith('--part=')) || '').slice(7), shots = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!part) {
  const all = await Promise.all([1, 2, 3].map(p => new Promise(ok => { const c = spawn(process.execPath, [fileURLToPath(import.meta.url), '--part=' + p, ...(shots ? [shots] : [])]); let t = ''; c.stdout.on('data', d => t += d); c.stderr.on('data', d => t += d); c.on('close', code => { console.log(t); ok(code); }); })));
  console.log(all.some(Boolean) ? 'SOMETHING IS WRONG, see above' : 'All parts good'); process.exit(all.some(Boolean) ? 1 : 0);
}
const A = 8121 + part * 10, S = A + 1, D = A + 2, base = `http://127.0.0.1:${S}/`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-page-')), wait = ms => new Promise(r => setTimeout(r, ms));
let bad = 0; const check = (ok, what, more = '') => { console.log((ok ? '  ok    ' : '  WRONG ') + what + (ok ? '' : '  ' + more)); if (!ok) bad++; };
const until = async (fn, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await wait(40); } return false; };

let arena = fakeArena(A); await arena.ready;
const strobe = () => arena.top.video.effects[0].params.Opacity, blur = () => arena.top.video.effects[1].params.Opacity, master = () => arena.top.master;
const P = (x, y, w, h, o) => ({ x, y, w, h, color: '#ff5c6c', ...o });
const strobeHold = { type: 'param', scope: 'comp', path: ['video', 'effects', 0, 'params', 'Opacity'], plabel: 'Strobe › Opacity', style: 'hold', on: 100, off: 0, label: 'STROBE' };
const pages = () => ({ rev: 1, pages: [
  { name: 'Drops', cols: 4, rows: 6, widgets: [P(1, 1, 2, 2, strobeHold), P(3, 1, 2, 2, { type: 'param', scope: 'comp', path: ['master'], plabel: 'General › Master', style: 'hold', on: 0, off: 100, label: 'BLACKOUT' }),
    P(1, 3, 1, 1, { type: 'clip', layer: 1, clip: 1 }), P(2, 3, 1, 1, { type: 'clip', layer: 1, clip: 1, label: 'WELCOME', lid: arena.layers[0].id, cid: arena.decks[0]._rows[0][0].id }), P(3, 3, 2, 1, { type: 'clearAll' }),
    P(1, 4, 1, 3, { type: 'fader', target: 'layerMaster', layer: 1, style: 'vfader', label: 'L1' }), P(2, 4, 1, 1, { type: 'clip', layer: 1, clip: 6, label: 'EMPTY' }), P(3, 4, 2, 1, { type: 'black', secs: 1 }), P(3, 5, 2, 1, { type: 'step', dir: 1 }), P(3, 6, 2, 1, { type: 'tap' })] },
  { name: 'Layers', cols: 10, rows: 6, widgets: arena.layers.flatMap((_, i) => [P(i + 1, 1, 1, 4, { type: 'fader', target: 'layerMaster', layer: i + 1, style: 'vfader', label: 'L' + (i + 1) }), P(i + 1, 5, 1, 1, { type: 'bypass', layer: i + 1, label: 'B' }), P(i + 1, 6, 1, 1, { type: 'solo', layer: i + 1, label: 'S' })]) }] });
fs.writeFileSync(path.join(dir, 'layout.json'), JSON.stringify(pages()));
const startServer = () => spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.mjs'), '--port', S, '--arena', `127.0.0.1:${A}`, '--data', dir], { stdio: 'ignore' });
let srv = startServer();
await until(() => fetch(base).then(r => r.ok, () => false));

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(f => fs.existsSync(f));
const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${D}`, `--user-data-dir=${path.join(dir, 'browser')}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
let targets; await until(async () => { try { targets = await (await fetch(`http://127.0.0.1:${D}/json`)).json(); return targets.some(t => t.type === 'page'); } catch { return false; } }, 20000);
const cdp = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => cdp.onopen = r);
let n = 0; const calls = new Map(), errors = [];
cdp.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { calls.get(m.id)?.(m); calls.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
const cmd = (method, params = {}) => new Promise(r => { calls.set(++n, r); cdp.send(JSON.stringify({ id: n, method, params })); });
const js = async expression => { const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(expression + ' -> ' + r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const size = (width, height) => cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
const go = async (url = base) => { await cmd('Page.navigate', { url }); await wait(300); return until(() => js(`document.readyState === 'complete' && !document.body.classList.contains('off')`)); };
const shot = async name => { if (shots) fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from((await cmd('Page.captureScreenshot')).result.data, 'base64')); };
// fingers
const down = new Map(), send = type => cmd('Input.dispatchTouchEvent', { type, touchPoints: [...down].map(([id, [x, y]]) => ({ id, x, y })) });
const press = async (id, [x, y]) => { down.set(id, [x, y]); await send('touchStart'); };
const slide = async (id, x, y) => { const [a, b] = down.get(id); for (let i = 1; i <= 8; i++) { down.set(id, [a + (x - a) * i / 8, b + (y - b) * i / 8]); await send('touchMove'); await wait(12); } };
const lift = async id => { down.delete(id); await send(down.size ? 'touchMove' : 'touchEnd'); };   // the browser lifts the finger that is missing
const tap = async (at, id = 1) => { await press(id, at); await wait(40); await lift(id); await wait(80); };
const box = q => js(`(() => { const e = ${q}; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height, r.x, r.y]; })()`);
const w = label => box(`[...document.querySelectorAll('#cgrid .w')].find(e => e.innerText.includes(${JSON.stringify(label)}))`);
const tab = v => js(`document.querySelector('nav [data-view=${v}]').click()`), pageTab = i => js(`document.querySelectorAll('#pages .chip')[${i}].click()`);
const sent = f => arena.log.filter(f).length, fired = () => arena.log.filter(m => /\/connect$/.test(m.parameter) && m.value === true);

try {
  await cmd('Page.enable'); await cmd('Runtime.enable'); await size(390, 760); await cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  check(await go(), 'the page connects'); await tab('custom'); await wait(200); if (part === 1) await shot('drops');

  if (part === 1) {
  // 1, 2: holds
  let s = await w('STROBE'), b = await w('BLACKOUT');
  await press(1, s); await until(() => strobe().value === 1); arena.pushComp(); await wait(200); await lift(1);
  check(await until(() => strobe().value === 0, 1500), 'STROBE held while Resolume sends a new show: it stops');
  master().value = 0.6; arena.pushComp(); await wait(200); b = await w('BLACKOUT');
  await press(1, b); await until(() => master().value === 0);
  const l = pages(); l.rev = 2; l.pages[1].name = 'Mixer'; await fetch(base + 'layout.json', { method: 'PUT', headers: { 'x-base-rev': '1' }, body: JSON.stringify(l) }); await wait(3200); await lift(1);
  check(await until(() => master().value === 0.6, 1500), 'BLACKOUT held while someone saves a page: the wall comes back, at 60%', master().value);
  check(await until(() => js(`document.querySelectorAll('#pages .chip')[1].textContent === 'Mixer'`)), 'the saved page appears after the finger lifts');
  for (let i = 0; i < 3; i++) { await press(1, b); await wait(20); await lift(1); await wait(20); }
  check(await until(() => master().value === 0.6, 1500), 'BLACKOUT pressed quickly three times: still 60%', master().value);
  const other = await new Promise(ok => { const x = new WebSocket(`ws://127.0.0.1:${S}/`); x.onmessage = () => ok(x); });
  await press(1, b); await until(() => master().value === 0);
  other.send(JSON.stringify({ action: 'set', parameter: '/parameter/by-id/' + master().id, value: 0, release: 1 })); await wait(150); await lift(1); await wait(300);
  check(master().value === 0, 'two phones hold BLACKOUT, one lets go: it stays black'); other.close();
  check(await until(() => master().value === 0.6, 2000), '... and the second one brings back the right level', master().value);
  await press(1, b); await until(() => master().value === 0); await cmd('Page.navigate', { url: base });
  check(await until(() => master().value === 0.6, 3000), 'page reloaded while BLACKOUT is held: the wall comes back', master().value); down.clear(); await send('touchCancel'); await go();

  // hold or click
  const lit = q => js(`[...document.querySelectorAll('#cgrid .w')].find(e => e.innerText.includes('${q}')).classList.contains('on')`);
  await tap(await box(`document.querySelector('#btnMode')`)); await wait(150); await shot('click');
  s = await w('STROBE'); b = await w('BLACKOUT'); arena.set(master(), 0.6); await wait(100);
  await tap(b); await wait(300); check(master().value === 0 && await lit('BLACKOUT'), 'Click: one tap puts BLACKOUT on, it stays and is lit', master().value);
  await tap(b); check(await until(() => master().value === 0.6, 1000), '... and the next tap goes back to 60%', master().value);
  await tap(b); await tap(b); await tap(b); await wait(200); check(master().value === 0, 'three quick taps: on', master().value);
  await go(); await wait(300); check(master().value === 0 && await js(`document.querySelector('#btnMode').textContent`) === 'Click', 'page opened again: still black, still Click');
  await tap(await w('BLACKOUT')); check(await until(() => master().value === 0.6, 1000), '... and it still knows the 60%', master().value);
  await press(1, s); await press(2, b); await lift(1); await lift(2); await wait(200); check(strobe().value === 1 && master().value === 0, 'two fingers click two buttons'); await tap(s); await tap(b); await wait(200); check(strobe().value === 0 && master().value === 0.6, '... and both off again');
  await tap(await box(`document.querySelector('#btnMode')`)); await wait(150); await press(1, s); await until(() => strobe().value === 1, 1000); await lift(1); check(await until(() => strobe().value === 0, 1000), 'back to Hold: letting go stops it');

  // 8, 9: several fingers
  await wait(300); s = await w('STROBE'); const clip = await w('D1 L1 C1'); arena.log.length = 0;
  await press(1, s); await wait(60); await press(2, clip); await wait(60); await lift(2); await wait(100);
  check(fired().length === 1 && strobe().value === 1, 'a clip starts while the other thumb holds STROBE', JSON.stringify(arena.log)); await lift(1);
  check(await until(() => strobe().value === 0, 1000), '... and STROBE stops afterwards');
  check(sent(m => /\/connect$/.test(m.parameter) && m.value === false) === 1, 'the clip also hears the let go (Piano clips)');
  const f = await w('L1\n').catch(() => null) || await box(`[...document.querySelectorAll('.t-vfader')][0]`), L1 = arena.layers[0].master;
  arena.set(L1, 0.5); await wait(100); await press(1, [f[0], f[1]]); await slide(1, f[0], f[1] - 12); await press(2, [f[0], f[1] + 60]); await slide(1, f[0], f[1] - 13); await wait(150);
  check(Math.abs(L1.value - 0.5) < 0.12, 'a second finger on a fader does not make it leap', L1.value); await lift(2); await lift(1);

  // 4, 5: the right thing
  arena.selectDeck(1); await wait(400); arena.log.length = 0;
  check(await js(`[...document.querySelectorAll('#cgrid .w')].find(e => e.innerText.includes('WELCOME')).classList.contains('missing')`), 'other deck: the WELCOME button is dimmed');
  await tap(await w('WELCOME')); check(fired().length === 0, '... and fires nothing');
  check(await js(`[...document.querySelectorAll('#cgrid .w')].some(e => e.innerText.includes('D2 L1 C1'))`), 'a button without a label shows the name of what it fires now');
  await tap(await w('EMPTY')); check(fired().length === 0, 'a button on an empty place does not clear the layer');
  arena.selectDeck(0); await wait(400); arena.log.length = 0; await tap(await w('WELCOME'));
  check(fired().length === 1 && fired()[0].parameter.includes(String(arena.decks[0]._rows[0][0].id)), 'back on its deck WELCOME fires its own clip');
  const fxs = arena.top.video.effects, st = fxs.shift(); arena.pushComp(); await wait(300); await press(1, await w('STROBE')); await wait(150); await lift(1);
  check(fxs[0].params.Opacity.value === 0, 'STROBE missing in this show: it does not move Blur instead'); fxs.unshift(st); arena.pushComp(); await wait(300);

  // 18, features
  arena.log.length = 0; const ca = await w('Clear all'); await tap(ca); const once = sent(m => /disconnect-all/.test(m.parameter)); await press(1, ca); await wait(750); await lift(1); await wait(100);
  check(once === 0 && sent(m => /disconnect-all/.test(m.parameter) && m.value) === 1, 'Clear all needs a long press');
  await tap(await w('Fade to black')); await wait(400); const mid = master().value; check(mid > 0.02 && mid < 0.58 && await until(() => master().value === 0, 2000), 'fade to black goes smoothly', mid);
  await tap(await w('Fade to black')); check(await until(() => Math.abs(master().value - 0.6) < 1e-6, 2500), '... and back to 60%', master().value);
  arena.log.length = 0; await tap(await w('Next')); await tap(await w('Next')); check(fired().length === 2 && fired()[1].parameter.includes('columns/by-id/' + arena.columns[1].id), 'Next column twice: goes to column 2', JSON.stringify(fired()));
  await press(1, await w('TAP')); await wait(120); check(sent(m => m.parameter.includes(String(arena.top.tempocontroller.tempo_tap.id)) && m.value) === 1, 'TAP counts on the touch itself'); await lift(1);

  }
  if (part === 1) {
  // 2.3: a page wider than the phone is swiped, a page that fits starts clips on the touch itself
  await pageTab(0); await wait(200); arena.log.length = 0; await press(1, await w('D1 L1 C1')); await wait(100); check(fired().length === 1, 'a page that fits: the clip starts on the touch'); await lift(1); await wait(150);
  const l3 = pagesNow(); l3.rev = 9; l3.pages.push({ name: 'Wide', cols: 10, rows: 6, widgets: Array.from({ length: 10 }, (_, i) => P(i + 1, 1, 1, 1, { type: 'clip', layer: 1, clip: i + 1 })) });
  await fetch(base + 'layout.json', { method: 'PUT', headers: { 'x-base-rev': String(pagesNow().rev) }, body: JSON.stringify(l3) }); await until(() => js(`document.querySelectorAll('#pages .chip').length === 3`)); await pageTab(2); await wait(200);
  arena.log.length = 0; const c5 = await w('D1 L1 C5'); await press(1, c5); await slide(1, c5[0] - 130, c5[1]); await lift(1); await wait(200);
  check(fired().length === 0 && await js(`document.querySelector('#device').scrollLeft`) > 50, 'swiping a wide page scrolls it and starts nothing', JSON.stringify(fired()));
  await tap(await w('D1 L1 C5')); check(await until(() => fired().length === 1, 1000), '... and a tap there still starts the clip');
  // 2.3: the black window closed while STROBE is held
  await pageTab(0); await wait(200); await press(1, await w('STROBE')); await until(() => strobe().value === 1); srv.kill(); await lift(1); await wait(300); srv = startServer();
  check(strobe().value === 1 && await until(() => strobe().value === 0, 9000), 'Start Remote closed while STROBE is held, opened again: STROBE stops', strobe().value);
  }
  if (part === 2) {
  // 3, 7: grid and sliders
  await tab('clips'); await wait(200); await shot('clips');
  await js(`document.querySelectorAll('.clips')[0].scrollLeft = 900`); await wait(200); arena.log.length = 0;
  const target = await js(`(() => { const e = document.elementFromPoint(200, document.querySelectorAll('.clips')[0].getBoundingClientRect().y + 25).closest('.clip'); const r = e.getBoundingClientRect(); return [r.x + 40, r.y + 25, +e.querySelector('.thumb').dataset.clip]; })()`);
  await press(1, target); arena.pushComp(); await wait(200); await lift(1); await wait(200);
  check(fired().length === 1 && fired()[0].parameter.includes(String(target[2])), 'an update between touch and lift: still the clip you touched', JSON.stringify(fired()));
  check(await js(`document.querySelectorAll('.clips')[0].scrollLeft`) > 800, 'and the row does not jump back');
  arena.log.length = 0; await press(1, target); await slide(1, target[0] - 120, target[1]); await lift(1); await wait(150); check(fired().length === 0, 'scrolling a row fires nothing');
  const m = await box(`document.querySelector('#master')`); const was = master().value; await tap([m[4] + 10, m[1]]); check(master().value === was, 'a brush of the Master slider does not move it', master().value);
  await press(1, [m[0], m[1]]); await slide(1, m[0] - 60, m[1]); await lift(1); await wait(500); check(master().value < was && master().value > was - 0.4, 'sliding it does, from where it was', master().value);
  await tab('layers'); await wait(200); await shot('layers'); arena.log.length = 0;
  const r = await box(`document.querySelectorAll('#layerCards .row')[4]`); await press(1, [r[0], r[1]]); await slide(1, r[0] + 4, r[1] - 150); await lift(1); await wait(300);
  check(sent(x => x.action === 'set') === 0, 'scrolling over the layer sliders moves none of them'); check(await js(`document.querySelector('#layerCards h3 span').textContent`) === 'Group: Group 1', 'layer groups are shown');
  arena.set(arena.decks[0]._rows[9][4].connected, 'Connected'); await tab('clips'); check(await until(() => js(`document.querySelector('.layer-head .now').textContent.includes('D1 L10 C5')`)), 'the playing clip is named');

  // time left, pause, restart
  const T10 = arena.decks[0]._rows[9][4].transport, dirOf = () => T10.controls.playdirection.index, left = () => js(`document.querySelector('.layer-head .left').textContent`), secs = async () => { const [a, b] = (await left()).split(':'); return a * 60 + +b; };
  const y1 = await js(`document.querySelectorAll('.layer-row')[1].getBoundingClientRect().y`);
  T10.position.value = 40000; check(await until(async () => Math.abs(await secs() - 59) <= 1, 2500), 'time left is shown', await left());
  const s1 = await secs(); await wait(3000); const s2 = await secs(); check(s1 - s2 >= 2 && s1 - s2 <= 4, 'it counts down with the clip', s1 + ' -> ' + s2); await shot('time');
  const pp = await box(`document.querySelector('.layer-head .pause')`); check(pp[2] >= 44 && pp[3] >= 44, 'pause is a fingertip big');
  await tap(pp); check(await until(() => dirOf() === 1, 1000), 'pause stops the clip'); await wait(1300); const h1 = await left(); await wait(1500); check(await left() === h1, '... and the time stands still', h1 + ' / ' + await left());
  await tap(pp); check(await until(() => dirOf() === 2, 1000), 'play goes on'); T10.controls.speed.value = 2; arena.set(T10.controls.speed, 2); await wait(300); const fast = await secs(); check(fast < s2 / 1.7, 'at double speed half the time is left', fast + ' / ' + s2); arena.set(T10.controls.speed, 1);
  await tap(pp); await until(() => dirOf() === 1); await tap(await box(`document.querySelector('.layer-head .again')`)); check(await until(() => dirOf() === 2 && T10.position.value < 2000, 1000), 'restart plays from the start, also from pause', T10.position.value);
  arena.set(arena.decks[0]._rows[9][4].connected, 'Disconnected'); await wait(200); check(await left() === '' && !await js(`document.querySelector('.layer-head').classList.contains('timed')`), 'no clip: no time and no buttons');
  check(await js(`document.querySelectorAll('.layer-row')[1].getBoundingClientRect().y`) === y1, 'the rows below never move when a clip starts or stops');
  arena.selectDeck(1); await wait(200); T10.position.value = 0; arena.selectDeck(0); await wait(200);

  await tab('master'); await wait(150); await shot('master');

  // 20: deck and back
  arena.selectDeck(1); await wait(300); arena.selectDeck(0); await wait(400); arena.set(arena.decks[0]._rows[0][1].connected, 'Connected'); await wait(200);
  check(await js(`document.querySelector('[data-clip="${arena.decks[0]._rows[0][1].id}"]').closest('.clip').classList.contains('connected')`), 'deck changed and back: clips still show what plays');

  // 19: sizes
  await tab('custom'); await pageTab(1); await wait(200); await shot('mixer');
  const small = () => js(`[...document.querySelectorAll('#cgrid .w')].map(e => e.getBoundingClientRect()).filter(r => r.width < 43.5 || r.height < 43.5).length`);
  check(await small() === 0, 'ten layers on a phone: every button is a fingertip wide'); check(await js(`document.querySelector('#device').scrollWidth > document.querySelector('#device').clientWidth && document.documentElement.scrollWidth <= innerWidth`), '... and the page scrolls sideways');
  // 2.3: Arena hangs without closing the line
  await wait(1200); arena.freeze(true); check(await until(() => js(`document.querySelector('#bar').textContent.includes('HANGS') && document.body.classList.contains('off')`), 7000), 'Arena hangs: a red line says so');
  arena.freeze(false); check(await until(() => js(`!document.body.classList.contains('off')`), 3000), '... and it goes away when Arena is back');
  await size(740, 340); await wait(300); await shot('sideways'); check(await small() === 0, 'phone on its side: big enough too'); await size(390, 760); await pageTab(0); await wait(200);

  }
  if (part === 3) {
  // 22: demo keeps its hands off
  await go(base + '?demo'); await tab('custom'); await js(`document.querySelector('#btnEdit').click(); document.querySelector('#pgStarter').click(); document.querySelector('#galAll').click()`); await wait(900);
  await js(`document.querySelector('#btnEdit').click()`); const names = await js(`[...document.querySelectorAll('#pages .chip')].map(e => e.textContent)`), mess = [];
  for (let i = 2; i < names.length; i++) { await pageTab(i); await wait(60); mess.push(...await js(`(() => { const r = [...document.querySelectorAll('#cgrid .w')].map(e => [e.innerText.trim().split('\\n').pop(), e.getBoundingClientRect()]); return r.flatMap(([a, p], i) => r.slice(i + 1).filter(([, q]) => p.x + 3 < q.right && q.x + 3 < p.right && p.y + 3 < q.bottom && q.y + 3 < p.bottom).map(([b]) => ${JSON.stringify(names[i])} + ': ' + a + ' / ' + b)); })()`)); }
  check(names.length === 9 && mess.length === 0, 'gallery pages: nothing lies on top of something else', mess.join('; ')); await js(`document.querySelector('#btnEdit').click()`);
  check(await js(`document.querySelectorAll('#pages .chip').length`) === 9 && JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')).pages.length === 2, 'the demo adds pages for itself only'); await shot('demo'); await go(); await tab('custom'); await wait(200);
  check(await js(`document.querySelectorAll('#pages .chip').length`) === 2, '... and they are gone afterwards');

  // editor: a label ties the button to the clip
  await js(`(() => { const set = (n, v) => { const d = [...document.querySelectorAll('#edForm .f')].find(x => x.firstChild.textContent.startsWith(n)), i = d.querySelector('select,input'); i.value = v; (i.oninput || i.onchange).call(i); };
    document.querySelector('#btnEdit').click(); document.querySelector('.w.add').click(); set('Layer', 2); set('Clip', 3); set('Label', 'SONG'); document.querySelector('#edSave').click(); document.querySelector('#btnEdit').click(); })()`); await wait(700);
  const song = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')).pages[0].widgets.at(-1);
  check(song.label === 'SONG' && song.cid === arena.decks[0]._rows[1][2].id && song.lid === arena.layers[1].id, 'a labelled button remembers its own clip', JSON.stringify(song));

  // another device, without a PIN
  const lan = Object.values(os.networkInterfaces()).flat().find(x => x.family === 'IPv4' && !x.internal)?.address;
  if (lan) {
    check(await go(`http://${lan}:${S}/`), 'another device connects without a PIN'); await js(`document.querySelector('#btnConn').click()`);
    check(await until(() => js(`!!document.querySelector('#connPhone img')`)), 'the QR code is shown'); await js(`document.querySelector('#inArena').value = '10.0.0.9:80'; document.querySelector('#btnGo').click()`);
    check(await until(() => js(`document.querySelector('#err').textContent.includes('on the PC itself')`)), 'the address of Resolume is changed on the PC only'); await go(); await tab('custom'); await wait(200);
  } else console.log('  --    no network: another device was not tested');

  // 6, 11, 12, 16: no connection
  srv.kill(); check(await until(() => js(`document.querySelector('#bar').textContent.includes('NOT CONNECTED') && document.body.classList.contains('off')`), 6000), 'server gone: a red line says so'); await shot('offline');
  await js(`document.querySelector('#btnEdit').click(); document.querySelector('.w.add').click(); document.querySelector('#edSave').click(); document.querySelector('#btnEdit').click()`); await wait(600);
  arena.log.length = 0; await tap(await w('STROBE')); const count = pagesNow().pages[0].widgets.length; srv = startServer();
  check(await until(() => pagesNow().pages[0].widgets.length === count + 1, 9000), 'a page changed without connection is saved when the PC is back');
  check(await until(() => js(`!document.body.classList.contains('off')`)) && arena.log.length === 0, 'it connects again, and the tap from before does nothing', JSON.stringify(arena.log));
  await arena.stop(); check(await until(() => js(`document.querySelector('#bar').textContent.includes('RESOLUME IS NOT ANSWERING')`)), 'Arena closed: the line says that');
  await js(`document.querySelector('#bar').click()`); await wait(300); await js(`document.querySelector('#inArena').value = '192.168.1.50'`); await wait(3500); check(await js(`document.querySelector('#inArena').value`) === '192.168.1.50', 'what you type in the address box stays'); await shot('help');
  await js(`document.querySelector('#btnConnClose').click()`); arena = fakeArena(A); await arena.ready; check(await until(() => js(`!document.body.classList.contains('off')`)), 'Arena opened again: it goes on by itself');

  // 15: a bad page in the phone
  await js(`localStorage.setItem('rr.layout', '{"rev":5,"pages":[{"name":"x"},null,{"widgets":[null,{"type":"nonsense"}]}]}'); localStorage.setItem('rr.unsent', '')`); check(await go(), 'a damaged page in the phone does not stop the remote');
  }
  check(errors.length === 0, 'no errors in the page', errors.join(' | '));
} catch (e) { check(false, 'the test itself stopped', e.stack); }
finally { cdp.close(); browser.kill(); srv.kill(); await arena.stop(); await wait(500); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} }
function pagesNow() { try { return JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')); } catch { return { pages: [{ widgets: [] }] }; } }
console.log(bad ? `\n${bad} WRONG` : '\nAll good'); process.exit(bad ? 1 : 0);
