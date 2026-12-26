// A pretend Resolume for the tests: same messages as Arena 7.28 (see its own rest\docs and rest\example).
import http from 'node:http';
import { attachWebSocketServer } from '../lib/ws_server.mjs';

export function fakeArena(port, { layers: NL = 10, columns: NC = 20 } = {}) {
  let nid = 1700000000000; const params = {}, log = [], subs = new Map();
  const P = (value, extra = {}) => { const p = { id: nid++, valuetype: typeof value === 'boolean' ? 'ParamBoolean' : typeof value === 'number' ? 'ParamRange' : 'ParamString', value, ...extra }; params[p.id] = p; return p; };
  const R = (v, max = 1, min = 0) => P(v, { min, max }), E = () => { const p = { id: nid++, valuetype: 'ParamEvent' }; params[p.id] = p; return p; };
  const STATES = ['Empty', 'Disconnected', 'Previewing', 'Connected', 'Connected & previewing'];
  const state = i => P(STATES[i], { valuetype: 'ParamState', index: i, options: STATES });
  const fx = (name, ps) => ({ id: nid++, name, display_name: name, bypassed: P(false), params: ps, mixer: { Opacity: ps.Opacity || R(0) } });
  const clip = (d, l, c) => ({ id: nid++, name: P((l + c) % 7 ? `D${d} L${l} C${c}` : ''), connected: state((l + c) % 7 ? 1 : 0), selected: P(false), thumbnail: { size: 1, last_update: '1', is_default: false },
    transport: { position: P(0, { min: 0, max: 100000, in: 0, out: 100000 }), controls: { speed: R(1, 10), playdirection: P('>', { valuetype: 'ParamChoice', index: 2, options: ['<', '||', '>'] }) } } });
  const decks = [1, 2, 3].map(d => ({ id: nid++, closed: false, name: P('Deck ' + d), selected: P(d === 1), _rows: Array.from({ length: NL }, (_, l) => Array.from({ length: NC }, (_, c) => clip(d, l + 1, c + 1))) }));
  let deck = decks[0];
  const layers = Array.from({ length: NL }, (_, l) => ({ id: nid++, name: P('Layer #'), selected: P(false), bypassed: P(false), solo: P(false), master: R(1), video: { opacity: R(1), effects: [] }, transition: { duration: P(1, { min: 0, max: 10, view: { suffix: ' s' } }) } }));
  const columns = Array.from({ length: NC }, () => ({ id: nid++, name: P('Column #'), connected: state(1), selected: P(false) }));
  const groups = [{ id: nid++, name: P('Group #'), bypassed: P(false), solo: P(false), master: R(1), speed: R(1, 10), layers: layers.slice(0, 2), columns: columns.map(() => ({ id: nid++, name: P('Column #'), connected: state(1) })) }];
  const top = { name: P('Fake Set'), master: R(1), speed: R(1, 10), bypassed: P(false), selected: P(true), crossfader: { id: nid++, phase: R(0, 1, -1) },
    tempocontroller: { tempo: R(120, 500, 20), tempo_tap: E(), resync: E() },
    video: { opacity: R(1), effects: [fx('Strobe', { Opacity: R(0), Frequency: R(0.5) }), fx('Blur', { Opacity: R(0) })] }, dashboard: {} };
  const comp = () => ({ ...top, decks: decks.map(({ _rows, ...d }) => d), columns, layergroups: groups, layers: layers.map((l, i) => ({ ...l, clips: deck._rows[i] })) });

  const send = (p, type = 'parameter_update') => { for (const [c, s] of subs) if (s.has(p.id)) c.sendJson({ type, path: '/composition/some/name', ...p }); };
  const set = (p, v) => { if (p.options && typeof v === 'number') v = p.options[v]; p.value = v; if (p.options) p.index = p.options.indexOf(v); send(p); };
  const fire = (row, c) => row.forEach(x => { if (x.connected.index) set(x.connected, x === c ? 'Connected' : 'Disconnected'); });
  const clockwork = setInterval(() => deck._rows.flat().forEach(k => { const t = k.transport; if (k.connected.index === 3 && t.controls.playdirection.index === 2) t.position.value = (t.position.value + 100) % 100000; }), 100);
  const pushComp = () => { for (const c of subs.keys()) c.sendJson(comp()); };

  const server = http.createServer((q, r) => {
    if (q.url === '/api/v1/product') { r.setHeader('content-type', 'application/json'); return r.end('{"name":"Arena","major":7,"minor":28,"micro":1,"revision":1}'); }
    if (q.url === '/api/v1/composition/monitors') { r.setHeader('content-type', 'application/json'); return r.end('[{"id":7,"name":"Composition"}]'); }
    if (/thumbnail$|snapshot\.jpg$/.test(q.url)) { r.setHeader('content-type', 'image/svg+xml'); return r.end('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#356"/><circle cx="80" cy="45" r="25" fill="#9cf"/></svg>'); }
    r.statusCode = 404; r.end();
  });
  const wss = attachWebSocketServer(server, c => {
    subs.set(c, new Set()); c.on('close', () => subs.delete(c)); c.sendJson(comp());
    c.on('message', t => {
      const m = JSON.parse(t), path = m.parameter, id = +(path.match(/^\/parameter\/by-id\/(\d+)$/) || [])[1], p = params[id];
      if (!/subscribe|get/.test(m.action)) log.push(m);
      if (id && !p) return c.sendJson({ error: 'not found', path });
      if (m.action === 'subscribe') { subs.get(c).add(id); return c.sendJson({ type: 'parameter_subscribed', path: '/composition/some/name', ...p }); }
      if (m.action === 'get') return c.sendJson({ type: 'parameter_get', path: '/composition/some/name', ...p });
      if (m.action === 'unsubscribe') return subs.get(c).delete(id);
      if (m.action === 'set') return set(p, m.value);
      if (m.action !== 'trigger' || m.value === false) return;
      let x;
      if ((x = path.match(/^\/composition\/clips\/by-id\/(\d+)\/connect$/))) { const row = deck._rows.find(r => r.some(k => k.id === +x[1])); if (!row) return c.sendJson({ error: 'clip not found' }); return fire(row, row.find(k => k.id === +x[1])); }
      if ((x = path.match(/^\/composition\/layers\/(\d+)\/clips\/(\d+)\/connect$/))) return fire(deck._rows[x[1] - 1], deck._rows[x[1] - 1][x[2] - 1]);
      if ((x = path.match(/^\/composition\/columns\/by-id\/(\d+)\/connect$/))) { const i = columns.findIndex(k => k.id === +x[1]); columns.forEach((k, n) => set(k.connected, n === i ? 'Connected' : 'Disconnected')); return deck._rows.forEach(r => fire(r, r[i])); }
      if ((x = path.match(/^\/composition\/layers\/by-id\/(\d+)\/clear$/))) return fire(deck._rows[layers.findIndex(k => k.id === +x[1])], null);
      if (path === '/composition/disconnect-all') return deck._rows.forEach(r => fire(r, null));
      if ((x = path.match(/^\/composition\/decks\/by-id\/(\d+)\/select$/))) { deck = decks.find(k => k.id === +x[1]); decks.forEach(k => k.selected.value = k === deck); return pushComp(); }
    });
  });
  let stuck = 0;   // Arena hangs: it hears nothing and says nothing, but the line stays open
  const freeze = on => { clearInterval(stuck); for (const c of wss.clients) on ? c.socket.pause() : c.socket.resume(); if (on) stuck = setInterval(() => { for (const c of wss.clients) c.lastSeen = Date.now(); }, 200); };
  const ready = new Promise(ok => server.listen(port, '127.0.0.1', ok));
  return { ready, log, comp, pushComp, top, layers, decks, columns, groups, rows: () => deck._rows, set, clients: wss.clients,
    freeze, dropLines() { for (const c of wss.clients) c.socket.destroy(); },
    selectDeck(i) { deck = decks[i]; decks.forEach(k => k.selected.value = k === deck); pushComp(); },
    stop: () => new Promise(ok => { clearInterval(clockwork); clearInterval(stuck); for (const c of wss.clients) c.socket.destroy(); server.close(ok); server.closeAllConnections(); }) };
}
