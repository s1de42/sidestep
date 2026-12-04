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
  const country = s.country && s.country !== 'Сервер' ? s.country : s.name;
  return country;
}

/* ---------------- data ---------------- */
function applyPayload(p){
  if (!p) return;
  if (Array.isArray(p.servers)) servers = p.servers;
  const conn = p.connection || p;
  const state = conn.state || 'off';
  const srv = servers.find(s => s.id === conn.serverId);

  $('#twState').classList.toggle('on', state === 'on');
  $('#twStateText').textContent = state === 'on' ? 'Защищено' : state === 'connecting' ? 'Подключение…' : state === 'error' ? 'Ошибка' : 'Не подключено';
  $('#twServer').textContent = srv ? (serverTitle(srv) + ' · ' + srv.protocol + ' · ' + srv.host) : '—';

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

  histDown.push(down); histDown.shift();
  histUp.push(up); histUp.shift();
  peak = Math.max(peak, down, up);

  $('#twDown').innerHTML = fmtSpeed(down) + ' <small>Мбит/с</small>';
  $('#twUp').innerHTML = fmtSpeed(up) + ' <small>Мбит/с</small>';
  $('#twTotalDown').textContent = fmtBytes(conn.down || 0);
  $('#twTotalUp').textContent = fmtBytes(conn.up || 0);
  $('#twPeak').innerHTML = fmtSpeed(peak) + ' <small>Мбит/с</small>';
  $('#twSession').textContent = fmtTime(conn.since ? (now - conn.since) / 1000 : 0);

  const totalSec = conn.since ? Math.max(1, (now - conn.since) / 1000) : 0;
  const avg = totalSec ? ((conn.down || 0) + (conn.up || 0)) * 8 / 1e6 / totalSec : 0;
  $('#twAvg').innerHTML = fmtSpeed(avg) + ' <small>Мбит/с</small>';

  const srvName = srv ? serverTitle(srv) : '';
  $('#twFoot').textContent = srv
    ? (srv.protocol + ' · ' + srv.host + ':' + srv.port + (srv.ping != null ? ' · ' + srv.ping + ' мс' : '') + ' · ' + srvName)
    : 'Сервер не выбран';
}

let demoConn = null;

function startDemo(){
  setInterval(() => {
    if (!demoConn) return;
    if (demoConn.state === 'on'){
      applyPayload({ ...demoConn, down: (demoConn.down || 0) + Math.floor(200000 + Math.random() * 2_500_000), up: (demoConn.up || 0) + Math.floor(40000 + Math.random() * 900_000) });
    } else {
      applyPayload(demoConn);
    }
  }, 1000);
}

async function boot(){
  if (!DEMO){
    // Prefer IPC from the main window (fast, no extra load on the core).
    new BroadcastChannel(CHANNEL).onmessage = (ev) => applyPayload(ev.data);
  }
  try {
    if (!DEMO){
      const st = await invoke('get_state');
      applyPayload(st);
    }
  } catch (_) {}
  if (DEMO){
    demoConn = { state: 'on', serverId: 'demo', since: Date.now() - 1000 * 60 * 3, down: 0, up: 0,
      servers: [
        { id: 'demo', name: 'Нидерланды · Амстердам', country: '🇳🇱 Амстердам', code: 'NL', host: 'nl.example.com', port: 443, protocol: 'VLESS · Reality', ping: 34 },
        { id: 'demo2', name: 'Германия · Франкфурт', country: '🇩🇪 Франкфурт', code: 'DE', host: 'de.example.com', port: 443, protocol: 'Hysteria2', ping: 48 }
      ] };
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

  // grid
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

  const max = Math.max(5, ...histDown, ...histUp) * 1.15;
  const step = w / (HIST - 1);
  const y = v => h - 6 - (v / max) * (h - 18);

  const series = [
    { data: histDown, color: css('--ok') },
    { data: histUp, color: css('--accent') }
  ];
  for (const s of series){
    const pts = s.data.map((v, i) => [i * step, y(v)]);
    // fill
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

  // last label
  const dl = histDown[HIST - 1], ul = histUp[HIST - 1];
  ctx.save();
  ctx.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
  ctx.font = '10px Consolas, monospace';
  ctx.fillStyle = css('--dim');
  ctx.fillText(fmtSpeed(max) + ' Мбит/с', 8, 14);
  ctx.restore();
  void dl; void ul;
}

function hexA(color, a){
  const c = color.trim();
  if (c.startsWith('#')){
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map(x => x + x).join('');
    const n = parseInt(hex, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  return c;
}

window.addEventListener('resize', fit);
setInterval(drawChart, 1000);

/* ---------------- background flow ---------------- */
const bg = $('#bgCanvas');
const bctx = bg.getContext('2d');
let t = 0;
function bgFit(){
  const dpr = window.devicePixelRatio || 1;
  bg.width = Math.floor(innerWidth * dpr);
  bg.height = Math.floor(innerHeight * dpr);
  bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function bgDraw(){
  const w = innerWidth, h = innerHeight;
  bctx.clearRect(0, 0, w, h);
  const dark = document.documentElement.dataset.theme !== 'light';
  const base = dark ? '255,255,255' : '0,0,0';
  // sine wave
  const midY = h * .42;
  for (let layer = 0; layer < 2; layer++){
    bctx.beginPath();
    for (let x = 0; x <= w; x += 6){
      const env = Math.exp(-Math.pow((x - w / 2) / (w * .42), 2));
      const yy = midY + Math.sin(x * .012 + t * .02 + layer * 1.7) * (18 + layer * 10)
        + Math.sin(x * .031 - t * .05) * 7;
      if (x === 0) bctx.moveTo(x, yy); else bctx.lineTo(x, yy);
      void env;
    }
    const g = bctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, `rgba(${base},0)`);
    g.addColorStop(.5, `rgba(${base},${layer ? .18 : .32})`);
    g.addColorStop(1, `rgba(${base},0)`);
    bctx.strokeStyle = g;
    bctx.lineWidth = layer ? 1 : 1.6;
    bctx.shadowBlur = layer ? 0 : 14;
    bctx.shadowColor = `rgba(${base},.55)`;
    bctx.stroke();
  }
  // travelling particles
  for (let i = 0; i < 26; i++){
    const ph = (t * .004 + i * .137) % 1;
    const x = ph * w;
    const env = Math.exp(-Math.pow((x - w / 2) / (w * .46), 2));
    const yy = midY + Math.sin(x * .012 + t * .02) * 18 + Math.sin(x * .031 - t * .05) * 7;
    bctx.beginPath();
    bctx.arc(x, yy, 1.2 + env * 1.2, 0, Math.PI * 2);
    bctx.fillStyle = `rgba(${base},${.12 + env * .5})`;
    bctx.fill();
  }
  t++;
}
function bgLoop(){
  if (!document.documentElement.classList.contains('no-anim')){
    bgDraw();
    requestAnimationFrame(bgLoop);
  } else {
    bgDraw();
  }
}

/* ---------------- titlebar ---------------- */
if (tauriWin){
  $('#winClose').addEventListener('click', () => tauriWin.close());
} else {
  $('#winClose').addEventListener('click', () => window.close());
}

bgFit();
window.addEventListener('resize', bgFit);
document.addEventListener('pointermove', (e) => {
  document.body.style.setProperty('--mx', e.clientX + 'px');
  document.body.style.setProperty('--my', e.clientY + 'px');
}, { passive: true });
bgLoop();
fit();
boot();
