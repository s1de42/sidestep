/* ---------------- SideStep Website — Liquid Glass Choreography & Smooth Scroll ---------------- */
(function(){
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / ((e1 - e0) || 1e-6), 0, 1);
    return t * t * (3 - 2 * t);
  };

  /* ---------- 1. Smooth, Unhurried Eye Scroll Timeline ---------- */
  const topbar = $('#topbar');
  const heroTrack = $('#awakening');
  const heroTitle = $('#heroTitle');
  const beat0 = $('#beat0');
  const beat1 = $('#beat1');
  const beat2 = $('#beat2');
  const scrollCue = $('#scrollCue');
  const eyeLayer = $('#eyeLayer');
  const scrollBar = $('#scrollBar');
  const hudOpen = $('#hudOpen');
  const hudState = $('#hudState');
  const clientSec = $('#client-sec');
  const mockWin = $('#mockWin');
  const featuresSec = $('#features-sec');
  const archSec = $('#arch-sec');
  const downloadSec = $('#download-sec');

  let rawY = window.scrollY || 0;
  let smoothY = rawY;
  let lastSmoothY = rawY;
  let scrollVelBoost = 0;
  let scrollRAF = 0;

  function applyTimeline(y){
    const vh = window.innerHeight || 1;
    const docH = Math.max(1, document.documentElement.scrollHeight - vh);
    const pageP = clamp(y / docH, 0, 1);
    if (scrollBar) scrollBar.style.transform = `scaleX(${pageP.toFixed(4)})`;
    if (topbar) topbar.classList.toggle('scrolled', y > 36);

    // Pinned hero progress p in [0, 1] (hero-track is 420vh -> generous reading plateaus)
    const trackH = heroTrack ? Math.max(1, heroTrack.offsetHeight - vh) : vh * 3.2;
    const p = clamp(y / trackH, 0, 1);

    // Smooth, unhurried eye opening across p: 0.02 -> 0.36
    const eyeOpen = 0.05 + 0.95 * smoothstep(0.02, 0.36, p);
    if (window.SiteEye){
      SiteEye.setScroll(eyeOpen);
    }

    if (hudOpen) hudOpen.textContent = String(Math.round(eyeOpen * 100)).padStart(2, '0') + '%';
    if (hudState){
      hudState.textContent = eyeOpen < 0.15 ? 'DORMANT' : eyeOpen < 0.88 ? 'AWAKENING' : 'TUNNEL_UP';
    }

    // Beat 0 (Hero title) dissolves gracefully as eyelids begin to part
    if (beat0){
      const b0 = 1 - smoothstep(0.02, 0.16, p);
      const sc = 1 + (1 - b0) * 0.06;
      beat0.style.opacity = b0.toFixed(3);
      beat0.style.transform = `scale(${sc.toFixed(3)}) translateY(${(-(1 - b0) * 24).toFixed(1)}px)`;
      beat0.style.filter = b0 < 0.98 ? `blur(${((1 - b0) * 8).toFixed(1)}px)` : 'none';
      beat0.style.pointerEvents = b0 > 0.25 ? 'auto' : 'none';
      if (heroTitle){
        heroTitle.style.letterSpacing = `${(-0.035 + (1 - b0) * 0.022).toFixed(4)}em`;
      }
    }
    if (scrollCue){
      scrollCue.style.opacity = (1 - smoothstep(0.01, 0.09, p)).toFixed(3);
    }

    // Beat 1 Liquid Glass card: fades in 0.15->0.23, holds solid 0.23->0.50, fades out 0.50->0.58
    if (beat1){
      const in1 = smoothstep(0.15, 0.23, p) * (1 - smoothstep(0.50, 0.58, p));
      beat1.style.opacity = in1.toFixed(3);
      beat1.style.transform = `translate3d(${(-(1 - in1) * 12).toFixed(1)}px, ${((1 - in1) * 18).toFixed(1)}px, 0) scale(${(0.97 + in1 * 0.03).toFixed(3)})`;
      beat1.style.filter = in1 < 0.96 ? `blur(${((1 - in1) * 4).toFixed(1)}px)` : 'none';
    }

    // Beat 2 Liquid Glass card: fades in 0.56->0.64, holds solid 0.64->0.90, fades out 0.90->0.98
    if (beat2){
      const in2 = smoothstep(0.56, 0.64, p) * (1 - smoothstep(0.90, 0.98, p));
      beat2.style.opacity = in2.toFixed(3);
      beat2.style.transform = `translate3d(${((1 - in2) * 12).toFixed(1)}px, ${((1 - in2) * 18).toFixed(1)}px, 0) scale(${(0.97 + in2 * 0.03).toFixed(3)})`;
      beat2.style.filter = in2 < 0.96 ? `blur(${((1 - in2) * 4).toFixed(1)}px)` : 'none';
    }

    // Subdued atmospheric background opacity (0.62 in hero -> 0.22 behind lower sections)
    if (eyeLayer){
      const afterHero = heroTrack ? smoothstep(trackH * 0.85, trackH + vh * 0.42, y) : 0;
      let nearFooter = 0;
      if (downloadSec){
        const dr = downloadSec.getBoundingClientRect();
        nearFooter = smoothstep(vh * 0.95, vh * 0.30, dr.top);
      }
      const baseOp = 0.62 - afterHero * 0.40 + nearFooter * 0.12;
      eyeLayer.style.opacity = clamp(baseOp, 0.20, 0.62).toFixed(3);
    }

    // 3D perspective entrance on the Liquid Glass client window
    if (clientSec && mockWin){
      const r = clientSec.getBoundingClientRect();
      const enter = smoothstep(vh * 0.95, vh * 0.20, r.top);
      const rotX = (1 - enter) * 12;
      const sc = 0.93 + enter * 0.07;
      mockWin.style.transform = `rotateX(${rotX.toFixed(2)}deg) scale(${sc.toFixed(3)})`;
      mockWin.style.opacity = (0.35 + enter * 0.65).toFixed(3);
    }

    // Subtle parallax float on section headers
    [featuresSec, archSec].forEach((sec) => {
      if (!sec) return;
      const head = $('.sec-head', sec);
      if (!head) return;
      const r = sec.getBoundingClientRect();
      const prog = clamp((vh * 0.8 - r.top) / (vh * 1.1), 0, 1);
      head.style.transform = `translate3d(0, ${((1 - prog) * 14).toFixed(1)}px, 0)`;
    });
  }

  function tickScroll(){
    scrollRAF = 0;
    rawY = window.scrollY || 0;
    // Smooth, weighty scroll interpolation (0.11)
    smoothY += (rawY - smoothY) * 0.11;
    const vel = smoothY - lastSmoothY;
    lastSmoothY = smoothY;
    scrollVelBoost = Math.max(scrollVelBoost * 0.9, Math.min(4.5, Math.abs(vel) * 0.12));

    if (Math.abs(rawY - smoothY) < 0.25){
      smoothY = rawY;
    } else {
      scrollRAF = requestAnimationFrame(tickScroll);
    }
    applyTimeline(smoothY);
  }

  window.addEventListener('scroll', () => {
    rawY = window.scrollY || 0;
    if (!scrollRAF) scrollRAF = requestAnimationFrame(tickScroll);
  }, { passive: true });
  window.addEventListener('resize', () => applyTimeline(window.scrollY || 0));
  applyTimeline(rawY);

  /* ---------- 2. Kinetic Infinite Telemetry Marquee (pauses on hover & reduced motion) ---------- */
  const tickerTrack = $('#tickerTrack');
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (tickerTrack && !reducedMotion){
    let tickerX = 0;
    let tickerPaused = false;
    let lastT = performance.now();
    const tickerStrip = tickerTrack.parentElement;
    if (tickerStrip){
      tickerStrip.addEventListener('pointerenter', () => { tickerPaused = true; });
      tickerStrip.addEventListener('pointerleave', () => { tickerPaused = false; });
    }
    function stepTicker(now){
      const dt = Math.min(0.05, (now - lastT) * 0.001);
      lastT = now;
      if (!document.hidden && !tickerPaused){
        scrollVelBoost *= Math.exp(-dt * 3.5);
        const speed = 34 + scrollVelBoost * 48;
        tickerX -= speed * dt;
        const half = tickerTrack.scrollWidth * 0.5;
        if (half > 0 && -tickerX >= half) tickerX += half;
        tickerTrack.style.transform = `translate3d(${tickerX.toFixed(1)}px,0,0)`;
      }
      requestAnimationFrame(stepTicker);
    }
    requestAnimationFrame(stepTicker);
  }

  /* ---------- 3. Liquid Glass Specular Rim Tracking & 3D Card Tilt (No button motion) ---------- */
  const spot = $('#spotlight');
  const liquidEls = $$('.liquid');
  let sx = innerWidth * 0.5, sy = innerHeight * 0.5, stx = sx, sty = sy, sVis = false, sRAF = 0;

  function spotTick(){
    sRAF = 0;
    if (!sVis) return;
    sx += (stx - sx) * 0.14;
    sy += (sty - sy) * 0.14;
    if (spot) spot.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0)`;
    if (Math.abs(stx - sx) + Math.abs(sty - sy) > 0.3) sRAF = requestAnimationFrame(spotTick);
  }

  window.addEventListener('pointermove', (e) => {
    stx = e.clientX; sty = e.clientY;
    if (spot && !sVis){ spot.classList.add('on'); sVis = true; }
    if (!sRAF) sRAF = requestAnimationFrame(spotTick);

    const vh = window.innerHeight || 1;
    for (let i = 0; i < liquidEls.length; i++){
      const el = liquidEls[i];
      const r = el.getBoundingClientRect();
      if (r.bottom < -60 || r.top > vh + 60) continue;
      el.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
      el.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
    }
  }, { passive: true });

  // Gentle 3D tilt on feature & spec cards only
  $$('.tilt-card').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      const nx = (e.clientX - r.left) / Math.max(1, r.width) - 0.5;
      const ny = (e.clientY - r.top) / Math.max(1, r.height) - 0.5;
      card.style.setProperty('--rx', `${(-ny * 6.5).toFixed(2)}deg`);
      card.style.setProperty('--ry', `${(nx * 7.5).toFixed(2)}deg`);
    });
    card.addEventListener('pointerleave', () => {
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    });
  });

  /* ---------- 4. Word-Mask Blur-Up Reveals, Scramble & Counters ---------- */
  $$('[data-words]').forEach((h) => {
    const words = h.textContent.trim().split(/\s+/);
    h.innerHTML = words.map((w, idx) =>
      `<span class="w-mask"><span class="w-in" style="--wd:${idx * 55}ms">${w}</span></span>`
    ).join(' ');
    h.classList.add('words-ready');
  });

  const GLYPHS = '!<>-_\\/[]{}=+*^?#0123456789ABCDEF';
  function scramble(el){
    const target = el.dataset.orig || el.textContent;
    el.dataset.orig = target;
    const start = performance.now(), dur = 540;
    function frame(now){
      const p = Math.min(1, (now - start) / dur);
      const rev = Math.floor(p * target.length);
      let out = target.slice(0, rev);
      for (let i = rev; i < target.length; i++){
        out += target[i] === ' ' ? ' ' : GLYPHS[(Math.random() * GLYPHS.length) | 0];
      }
      el.textContent = out;
      if (p < 1) requestAnimationFrame(frame);
      else el.textContent = target;
    }
    requestAnimationFrame(frame);
  }

  function animateCounter(el){
    const target = parseFloat(el.dataset.count || '0');
    const suffix = el.dataset.suffix || '';
    const dec = parseInt(el.dataset.dec || '0', 10);
    if (target === 0){
      el.textContent = (0).toFixed(dec) + suffix;
      return;
    }
    const start = performance.now(), dur = 950;
    function frame(now){
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = (target * eased).toFixed(dec) + suffix;
      if (t < 1) requestAnimationFrame(frame);
      else el.textContent = target.toFixed(dec) + suffix;
    }
    requestAnimationFrame(frame);
  }

  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (!en.isIntersecting) return;
      const el = en.target;
      if (el.classList.contains('fcard')){
        el.classList.add('in');
      } else if (el.classList.contains('words-ready')){
        el.classList.add('in');
      } else if (el.hasAttribute('data-scramble')){
        scramble(el);
      } else if (el.hasAttribute('data-count')){
        animateCounter(el);
      }
      io.unobserve(el);
    });
  }, { threshold: 0.15 });

  $$('.fcard').forEach((c, i) => {
    c.style.transitionDelay = `${(i % 3) * 75}ms`;
    io.observe(c);
  });
  $$('.words-ready').forEach(el => io.observe(el));
  $$('[data-scramble]').forEach(el => io.observe(el));
  $$('[data-count]').forEach(el => io.observe(el));

  /* ---------- 5. Live Animated ASCII Packet Flow Diagram ---------- */
  const pipeEl = $('#pipeAscii');
  let pipeStep = 0;
  function wire(len, pos, glyph){
    const chars = new Array(len).fill('─');
    const idx = ((pos % len) + len) % len;
    chars[idx] = `<span class="pulse-wire">${glyph}</span>`;
    return chars.join('');
  }
  function renderPipe(){
    if (!pipeEl) return;
    const w1 = wire(9, pipeStep, '◈');
    const w2 = wire(9, pipeStep + 3, '×');
    const w3 = wire(9, pipeStep + 6, '●');
    pipeEl.innerHTML =
      `<span class="hi">[ ПРИЛОЖЕНИЯ WINDOWS ]</span>\n` +
      `   │\n` +
      `   ├──▶ <span class="hi">sniff + find_process</span> (TLS SNI / HTTP / .exe)\n` +
      `   │       │\n` +
      `   │       ├──▶ <span class="hi">[ ПРАВИЛА: AI / YouTube / Discord ]</span> ${w1}▶ <span class="hi">VLESS Reality · Hysteria2 (шифрование)</span>\n` +
      `   │       ├──▶ [ ПРАВИЛА: AdBlock EasyList ]       ${w2}▶ DROP (0 трекеров и рекламы)\n` +
      `   │       └──▶ [ ИГРЫ · RU · ЛОКАЛЬНАЯ СЕТЬ ]      ${w3}▶ DIRECT (прямой маршрут · 1 мс)`;
  }
  renderPipe();
  setInterval(() => {
    if (!document.hidden){
      pipeStep = (pipeStep + 1) % 9;
      renderPipe();
    }
  }, 160);

  /* ---------- 6. Interactive Monochrome Mini-SideStep Client Demo ---------- */
  const SERVERS = [
    { name: 'Netherlands', title: 'Netherlands, Amsterdam', proto: 'VLESS Reality', ping: 18 },
    { name: 'Germany', title: 'Germany, Frankfurt', proto: 'Hysteria2', ping: 23 },
    { name: 'Finland', title: 'Finland, Helsinki', proto: 'VLESS gRPC', ping: 14 }
  ];
  const RAMP = ' .:-=+*#%@';
  const SPIN = ['|', '/', '-', '\\'];
  const STEPS = ['resolving host', 'tls / reality handshake', 'loading routing rules', 'verifying tunnel'];
  let dIdx = 0, dState = 'on', dProg = 1, dTick = 0;
  let dHist = [18, 32, 46, 55, 42, 68, 74, 61, 84, 79, 91, 85, 72, 88, 94, 82, 77, 86, 92, 84];

  function bar(p){
    const w = 20, n = Math.round(clamp(p, 0, 1) * w);
    return '[' + '#'.repeat(n) + '.'.repeat(w - n) + ']';
  }
  function spark(){
    const max = Math.max(10, ...dHist);
    return dHist.slice(-20).map(v => RAMP[Math.min(RAMP.length - 1, Math.round((v / max) * (RAMP.length - 1)))]).join('');
  }

  function renderDemo(){
    const s = SERVERS[dIdx];
    const pill = $('#demoPill'), pillTxt = $('#demoPillTxt'), shield = $('#demoShield');
    const title = $('#demoHeroTitle'), sub = $('#demoHeroSub'), term = $('#demoTerm');
    const btn = $('#demoToggleBtn'), pingTxt = $('#demoPingTxt'), srvName = $('#demoSrvName');
    const downEl = $('#demoDown'), upEl = $('#demoUp');
    if (!term) return;

    pill.classList.remove('on', 'busy');
    shield.classList.toggle('on', dState === 'on');
    srvName.textContent = s.name;
    pingTxt.textContent = `пинг ${s.ping} мс`;

    $$('.mw-srv-row').forEach((r, idx) => r.classList.toggle('sel', idx === dIdx));

    if (dState === 'connecting'){
      pill.classList.add('busy');
      pillTxt.textContent = '[ ПОДКЛЮЧЕНИЕ ]';
      title.textContent = 'Подключение…';
      sub.textContent = 'Устанавливаем туннель до ' + s.title;
      btn.textContent = 'Отмена';
      btn.classList.remove('primary');
      downEl.textContent = '0.0 Мбит/с';
      upEl.textContent = '0.0 Мбит/с';
      const spin = SPIN[dTick % SPIN.length];
      const step = STEPS[Math.min(STEPS.length - 1, Math.floor(dProg * STEPS.length))];
      const pct = String(Math.floor(dProg * 100)).padStart(3, ' ');
      term.innerHTML =
        `$ sidestep connect <span class="hi">${s.title}</span>\n` +
        `<span class="warn">${spin}</span> <span class="hi">${bar(dProg)} ${pct}%</span>\n` +
        `&gt; ${step}...`;
    } else if (dState === 'on'){
      pill.classList.add('on');
      pillTxt.textContent = '[ ЗАЩИЩЕНО ]';
      title.textContent = s.title;
      sub.textContent = `Трафик шифруется · ${s.proto} · IP скрыт`;
      btn.textContent = 'Отключить';
      btn.classList.remove('primary');
      const down = dHist[dHist.length - 1];
      downEl.textContent = down.toFixed(1) + ' Мбит/с';
      upEl.textContent = (down * 0.34).toFixed(1) + ' Мбит/с';
      term.innerHTML =
        `$ sidestep status\n` +
        `&gt; tunnel <span class="ok">UP</span>   <span class="hi">${bar(1)} 100%</span>\n` +
        `&gt; rx <span class="hi">[${spark()}]</span> ${down.toFixed(1)} Mbit/s_`;
    } else {
      pillTxt.textContent = '[ НЕ ПОДКЛЮЧЕНО ]';
      title.textContent = 'Готово к подключению';
      sub.textContent = `Выбран: ${s.title} · ${s.proto}`;
      btn.textContent = 'Подключить';
      btn.classList.add('primary');
      downEl.textContent = '0.0 Мбит/с';
      upEl.textContent = '0.0 Мбит/с';
      term.innerHTML =
        `$ sidestep status\n` +
        `&gt; tunnel DOWN ${bar(0)}\n` +
        `&gt; ready · ${s.title}_`;
    }
  }

  let connTimer = 0;
  function startDemoConnect(){
    clearInterval(connTimer);
    dState = 'connecting';
    dProg = 0.08;
    renderDemo();
    connTimer = setInterval(() => {
      dTick++;
      dProg += 0.15;
      if (dProg >= 1){
        clearInterval(connTimer);
        dState = 'on';
        if (window.SiteEye) SiteEye.triggerBlink();
      }
      renderDemo();
    }, 85);
  }

  const toggleBtn = $('#demoToggleBtn');
  if (toggleBtn){
    toggleBtn.addEventListener('click', () => {
      clearInterval(connTimer);
      if (dState === 'on' || dState === 'connecting'){
        dState = 'off';
        renderDemo();
      } else {
        startDemoConnect();
      }
    });
  }

  const srvBox = $('#demoServers');
  if (srvBox){
    srvBox.addEventListener('click', (e) => {
      const row = e.target.closest('.mw-srv-row');
      if (!row) return;
      dIdx = Number(row.dataset.idx) || 0;
      startDemoConnect();
    });
  }

  setInterval(() => {
    if (dState === 'on' && !document.hidden){
      const next = clamp((dHist[dHist.length - 1] || 70) + (Math.random() - 0.48) * 26, 24, 118);
      dHist.push(next);
      if (dHist.length > 24) dHist.shift();
      renderDemo();
    }
  }, 1100);

  renderDemo();

  // Auto-resolve direct .exe link from GitHub Releases API (never needs manual site updates)
  const dlBtns = $$('[data-dl-latest]');
  if (dlBtns.length && window.fetch){
    fetch('https://api.github.com/repos/s1de42/sidestep/releases/latest')
      .then(r => r.ok ? r.json() : null)
      .then(rel => {
        const asset = rel && Array.isArray(rel.assets) && rel.assets.find(a => /_x64-setup\.exe$/i.test(a.name));
        if (asset && asset.browser_download_url){
          dlBtns.forEach(a => { a.href = asset.browser_download_url; });
        }
      })
      .catch(() => {});
  }
})();
