'use strict';

/* SideStep — traffic window */

const $ = (s) => document.querySelector(s);

const TAURI = window.__TAURI__;
const invoke = TAURI && TAURI.core ? TAURI.core.invoke : null;
const tauriWin = TAURI && TAURI.window ? TAURI.window.getCurrentWindow() : null;
const DEMO = !invoke;

const CHANNEL = 'sidestep-traffic';
const HIST = 180;
const histDown = new Array(HIST).fill(0);
const histUp = new Array(HIST).fill(0);

let servers = [];
let last = { down: 0, up: 0, at: 0 };
let peak = 0;
let target = { down: 0, up: 0 };
let shown = { down: 0, up: 0 };

function fmtSpeed(v){
  if (!isFinite(v) || v <= 0) return '0.0';
  if (v >= 1000) return (v / 1000).toFixed(2);
  return v.toFixed(1);
}
function fmtBytes(n){
  if (!n) return '0 B';
  const units = ['B', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = 0, v = n;
  while (v >= 1024 && i < units.length - 1){ v /= 1024; i++; }
  return (v >= 100 ? v.toFixed(0) : v.toFixed(v >= 10 ? 1 : 2)) + ' ' + units[i];
}
function fmtTime(s){
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
  return h ? h + ':' + mm + ':' + ss : mm + ':' + ss;
}
function serverTitle(s){
  if (!s) return '';
  return s.country && s.country !== 'Сервер' ? s.country : s.name;
}
function setText(el, value){
  if (el && el.textContent !== value) el.textContent = value;
}
function setHtml(el, value){
  if (!el) return;
  if (el._last !== value){ el._last = value; el.innerHTML = value; }
}

/* ---------------- data ---------------- */
function applyPayload(p){
  if (!p) return;
  if (Array.isArray(p.servers)) servers = p.servers;
  const conn = p.connection || p;
  const state = conn.state || 'off';
  const srv = servers.find(s => s.id === conn.serverId);

  const pill = $('#twState');
  if (pill) pill.classList.toggle('on', state === 'on');
  setText($('#twStateText'), state === 'on' ? 'Защищено' : state === 'connecting' ? 'Подключение…' : state === 'error' ? 'Ошибка' : 'Не подключено');
  setText($('#twServer'), srv ? (serverTitle(srv) + ' · ' + srv.protocol + ' · ' + srv.host) : '—');

  const now = Date.now();
  let down = 0, up = 0;
  if (state === 'on' && last.at && conn.down >= last.down && conn.up >= last.up){
    const dt = Math.max(0.25, (now - last.at) / 1000);
    down = (conn.down - last.down) * 8 / 1e6 / dt;
    up = (conn.up - last.up) * 8 / 1e6 / dt;
  }
  if (state === 'on') last = { down: conn.down || 0, up: conn.up || 0, at: now };
  else if (state !== 'connecting'){ last = { down: 0, up: 0, at: 0 }; }
  if (state !== 'on'){ down = 0; up = 0; }

  target = { down, up };
  histDown.push(down); histDown.shift();
  histUp.push(up); histUp.shift();
  peak = Math.max(peak, down, up);

  setText($('#twTotalDown'), fmtBytes(conn.down || 0));
  setText($('#twTotalUp'), fmtBytes(conn.up || 0));
  setHtml($('#twPeak'), fmtSpeed(peak) + ' <small>Мбит/с</small>');
  setText($('#twSession'), fmtTime(conn.since ? (now - conn.since) / 1000 : 0));

  const totalSec = conn.since ? Math.max(1, (now - conn.since) / 1000) : 0;
  const avg = totalSec ? ((conn.down || 0) + (conn.up || 0)) * 8 / 1e6 / totalSec : 0;
  setHtml($('#twAvg'), fmtSpeed(avg) + ' <small>Мбит/с</small>');

  setText($('#twFoot'), srv
    ? (srv.protocol + ' · ' + srv.host + ':' + srv.port + (srv.ping != null ? ' · ' + srv.ping + ' мс' : '') + ' · ' + serverTitle(srv))
    : 'Сервер не выбран');
  kickSpeeds();
}

let speedRAF = 0;
function paintSpeeds(){
  speedRAF = 0;
  if (document.hidden) return;
  shown.down += (target.down - shown.down) * 0.16;
  shown.up += (target.up - shown.up) * 0.16;
  const settleDown = Math.abs(target.down - shown.down) < 0.004;
  const settleUp = Math.abs(target.up - shown.up) < 0.004;
  if (settleDown) shown.down = target.down;
  if (settleUp) shown.up = target.up;
  setHtml($('#twDown'), fmtSpeed(shown.down) + ' <small>Мбит/с</small>');
  setHtml($('#twUp'), fmtSpeed(shown.up) + ' <small>Мбит/с</small>');
  if (!settleDown || !settleUp) speedRAF = requestAnimationFrame(paintSpeeds);
}
function kickSpeeds(){
  if (!speedRAF && !document.hidden) speedRAF = requestAnimationFrame(paintSpeeds);
}

let demoConn = null;

function startDemo(){
  setInterval(() => {
    if (!demoConn) return;
    if (demoConn.state === 'on'){
      applyPayload({ connection: { ...demoConn, down: (demoConn.down || 0) + Math.floor(200000 + Math.random() * 2_500_000), up: (demoConn.up || 0) + Math.floor(40000 + Math.random() * 900_000) }, servers: demoConn.servers });
    } else {
      applyPayload(demoConn);
    }
  }, 1000);
}

async function boot(){
  if (!DEMO){
    // The main window pushes state over IPC; no extra load on the core.
    try {
      new BroadcastChannel(CHANNEL).onmessage = (ev) => applyPayload(ev.data);
    } catch (_) {}
  }
  try {
    if (!DEMO){
      const st = await invoke('get_state');
      applyPayload(st);
    }
  } catch (_) {}
  if (DEMO){
    demoConn = {
      connection: { state: 'on', serverId: 'demo', since: Date.now() - 1000 * 60 * 3, down: 0, up: 0 },
      servers: [
        { id: 'demo', name: 'Нидерланды · Амстердам', country: '🇳🇱 Амстердам', code: 'NL', host: 'nl.example.com', port: 443, protocol: 'VLESS · Reality', ping: 34 },
        { id: 'demo2', name: 'Германия · Франкфурт', country: '🇩🇪 Франкфурт', code: 'DE', host: 'de.example.com', port: 443, protocol: 'Hysteria2', ping: 48 }
      ]
    };
    applyPayload(demoConn);
    startDemo();
  }
}

/* ---------------- chart ---------------- */
const cv = $('#chart');
const ctx = cv.getContext('2d');

function fit(){
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.floor(r.width * dpr));
  cv.height = Math.max(1, Math.floor(r.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawChart();
}

function css(name){
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function drawChart(){
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = css('--line');
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++){
    const y = Math.round(h * i / 5) + .5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  const cols = 6;
  for (let i = 1; i < cols; i++){
    const x = Math.round(w * i / cols) + .5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }

  const top = Math.max(0, ...histDown, ...histUp);
  const max = Math.max(5, top) * 1.15;
  const step = w / (HIST - 1);
  const y = v => h - 18 - (v / max) * (h - 34);

  const series = [
    { data: histDown, color: css('--ok') },
    { data: histUp, color: css('--accent') }
  ];
  for (const s of series){
    const pts = s.data.map((v, i) => [i * step, y(v)]);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, hexA(s.color, .18));
    grad.addColorStop(1, hexA(s.color, 0));
    ctx.beginPath();
    ctx.moveTo(0, h);
    pts.forEach(p => ctx.lineTo(p[0], p[1]));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.4;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  setText($('#chartMax'), 'макс ' + fmtSpeed(top) + ' Мбит/с');
}

function hexA(color, a){
  const c = String(color || '').trim();
  if (c.startsWith('#')){
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map(x => x + x).join('');
    const n = parseInt(hex, 16);
    if (Number.isFinite(n)) return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  return c || `rgba(255,255,255,${a})`;
}

window.addEventListener('resize', fit);
setInterval(() => { if (!document.hidden) drawChart(); }, 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden){ drawChart(); kickSpeeds(); }
});

/* ---------------- titlebar ---------------- */
const closeBtn = $('#winClose');
const minBtn = $('#winMin');
if (tauriWin){
  closeBtn.addEventListener('click', () => tauriWin.close());
  if (minBtn) minBtn.addEventListener('click', () => tauriWin.minimize());
} else {
  closeBtn.addEventListener('click', () => window.close());
  if (minBtn) minBtn.addEventListener('click', () => {});
}

/* ---------------- spotlight ---------------- */
const spotEl = document.getElementById('spot');
let sx = innerWidth / 2, sy = innerHeight / 2, tx = sx, ty = sy, spotOn = false, spotRAF = 0;
function spotLoop(){
  spotRAF = 0;
  if (document.hidden || !spotOn) return;
  sx += (tx - sx) * 0.12;
  sy += (ty - sy) * 0.12;
  if (spotEl) spotEl.style.transform = 'translate3d(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px,0)';
  if (Math.abs(tx - sx) + Math.abs(ty - sy) > 0.3) spotRAF = requestAnimationFrame(spotLoop);
}
document.addEventListener('pointermove', (e) => {
  tx = e.clientX; ty = e.clientY;
  if (spotEl && !spotOn){ spotEl.style.opacity = '1'; spotOn = true; }
  if (!spotRAF && !document.hidden) spotRAF = requestAnimationFrame(spotLoop);
}, { passive: true });
document.addEventListener('pointerleave', () => {
  if (spotEl){ spotEl.style.opacity = '0'; spotOn = false; }
  if (spotRAF){ cancelAnimationFrame(spotRAF); spotRAF = 0; }
});

requestAnimationFrame(fit);
kickSpeeds();
boot();
