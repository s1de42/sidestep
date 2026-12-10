/* ---------------- ASCII / terminal effects ----------------
   - scrambleText(): "decrypt" effect — random glyphs settle into the real text
   - asciiTerm: small terminal panel inside the status card that shows a
     spinner + [#####.....] progress bar while connecting, a live ASCII
     sparkline while connected and a glitchy FAIL bar on error.
   Loaded before app.js; app.js calls heroText() and asciiTerm.render(). */
(function(){
  const GLYPHS = '!<>-_\\/[]{}=+*^?#$%&@ABCDEFXYZ0123456789';
  const SPIN = ['|', '/', '-', '\\'];
  const RAMP = ' .:-=+*#%@';
  const BAR_W = 22;

  const animOn = () => !document.documentElement.classList.contains('no-anim')
    && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ---------- decrypt / scramble ---------- */
  const jobs = new WeakMap();
  function scrambleText(el, text, opts){
    if (!el) return;
    text = String(text == null ? '' : text);
    const prev = jobs.get(el);
    if (prev){ cancelAnimationFrame(prev.raf); jobs.delete(el); }
    if (!animOn()){ el.textContent = text; return; }
    const dur = (opts && opts.duration) || Math.min(900, 260 + text.length * 26);
    const start = performance.now();
    const job = { target: text, raf: 0 };
    jobs.set(el, job);
    let lastSwap = 0, noise = '';
    const step = (now) => {
      const p = Math.min(1, (now - start) / dur);
      const reveal = Math.floor(p * text.length);
      if (now - lastSwap > 45 || !noise){
        noise = '';
        for (let i = 0; i < text.length; i++) noise += GLYPHS[(Math.random() * GLYPHS.length) | 0];
        lastSwap = now;
      }
      let out = text.slice(0, reveal);
      for (let i = reveal; i < text.length; i++) out += text[i] === ' ' ? ' ' : noise[i];
      el.textContent = out;
      if (p < 1) job.raf = requestAnimationFrame(step);
      else { el.textContent = text; jobs.delete(el); }
    };
    job.raf = requestAnimationFrame(step);
  }

  /* Sets text; scrambles only when asked (state change) and never fights an
     in-flight animation that already targets the same string. */
  function heroText(el, text, animate){
    if (typeof el === 'string') el = document.querySelector(el);
    if (!el) return;
    const job = jobs.get(el);
    if (animate){ scrambleText(el, text); return; }
    if (job && job.target === text) return;
    if (job){ cancelAnimationFrame(job.raf); jobs.delete(el); }
    if (el.textContent !== text) el.textContent = text;
  }

  /* ---------- terminal panel ---------- */
  const STEPS = [
    'resolving host',
    'tcp handshake',
    'tls / reality negotiation',
    'loading routing rules',
    'starting tun interface',
    'verifying tunnel'
  ];

  const T = {
    state: 'off',
    progress: 0,
    tick: 0,
    timer: 0,
    title: '',
    error: '',
    history: [],
    flashUntil: 0
  };

  function el(){ return document.getElementById('asciiTerm'); }
  function esc(s){ return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function clip(s, n){ s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function bar(p, fillCh, emptyCh){
    const n = Math.round(Math.max(0, Math.min(1, p)) * BAR_W);
    return '[' + (fillCh || '#').repeat(n) + (emptyCh || '.').repeat(BAR_W - n) + ']';
  }

  function sparkline(arr, width){
    const data = (arr || []).slice(-width);
    while (data.length < width) data.unshift(0);
    const max = Math.max(0.5, ...data);
    return data.map(v => RAMP[Math.min(RAMP.length - 1, Math.round((v / max) * (RAMP.length - 1)))]).join('');
  }

  function cursor(){ return '<span class="at-cur">_</span>'; }

  function line(prompt, html, cls){
    return '<div class="at-line' + (cls ? ' ' + cls : '') + '"><span class="at-p">' + prompt + '</span>' + html + '</div>';
  }

  function draw(){
    const box = el();
    if (!box) return;
    const st = T.state;
    const spin = SPIN[T.tick % SPIN.length];
    let html = '';

    if (st === 'connecting'){
      const idx = Math.min(STEPS.length - 1, Math.floor(T.progress * STEPS.length));
      const pct = String(Math.floor(T.progress * 100)).padStart(3, ' ');
      const dots = '.'.repeat(1 + (T.tick >> 1) % 3).padEnd(3, ' ');
      html += line('$', ' sidestep connect <b>' + esc(clip(T.title, 28)) + '</b>');
      html += line(spin, ' <span class="at-bar">' + bar(T.progress) + '</span> <span class="at-pct">' + pct + '%</span>', 'at-busy');
      html += line('&gt;', ' ' + STEPS[idx] + dots);
    } else if (st === 'on'){
      const flash = performance.now() < T.flashUntil;
      const sp = sparkline(T.history, BAR_W);
      const down = (T.down || 0).toFixed(1);
      html += line('$', ' sidestep status');
      html += line('&gt;', ' tunnel <span class="at-ok">UP</span>   <span class="at-bar">' + bar(1) + '</span> <span class="at-pct">100%</span>', flash ? 'at-flash' : '');
      html += line('&gt;', ' rx <span class="at-spark">[' + esc(sp) + ']</span> ' + down + ' Mbit/s' + cursor());
    } else if (st === 'error'){
      const p = Math.max(0.18, T.progress);
      const n = Math.round(p * BAR_W);
      const broken = '[' + '#'.repeat(n) + 'X'.repeat(Math.min(3, BAR_W - n)) + '.'.repeat(Math.max(0, BAR_W - n - 3)) + ']';
      html += line('$', ' sidestep connect <b>' + esc(clip(T.title, 28)) + '</b>');
      html += line('x', ' <span class="at-bar">' + broken + '</span> <span class="at-bad">FAIL</span>', 'at-err');
      html += line('&gt;', ' <span class="at-bad">error:</span> ' + esc(clip(T.error, 60)) + cursor());
    } else {
      html += line('$', ' sidestep status');
      html += line('&gt;', ' tunnel <span class="at-dim">DOWN</span> <span class="at-bar at-dim">' + bar(0) + '</span>');
      html += line('&gt;', T.title ? ' ready · ' + esc(clip(T.title, 34)) + cursor() : ' no server · add a link' + cursor());
    }
    box.innerHTML = html;
  }

  function loop(){
    T.tick++;
    if (T.state === 'connecting'){
      // ease toward 95% — the real "done" comes from the backend
      T.progress += (0.95 - T.progress) * 0.035 + 0.002;
      if (T.progress > 0.95) T.progress = 0.95;
    }
    draw();
  }

  function setTimer(ms){
    clearInterval(T.timer);
    T.timer = 0;
    if (ms && animOn() && !document.hidden) T.timer = setInterval(loop, ms);
  }

  function intervalFor(st){
    if (st === 'connecting') return 90;
    if (st === 'on') return 1000;
    return 0;
  }

  const asciiTerm = {
    render(st, opts){
      opts = opts || {};
      const changed = st !== T.state;
      if (opts.title != null) T.title = opts.title;
      if (opts.error != null) T.error = opts.error;
      if (changed){
        if (st === 'connecting') T.progress = 0;
        if (st === 'on'){ T.flashUntil = performance.now() + 900; }
        T.state = st;
        const box = el();
        if (box){
          box.classList.remove('glitch');
          if (st === 'error' && animOn()){ void box.offsetWidth; box.classList.add('glitch'); }
        }
        setTimer(intervalFor(st));
      }
      if (!T.timer || changed) draw();
    },
    traffic(down, history){
      T.down = down;
      T.history = history || [];
      if (T.state === 'on') draw();
    },
    refresh(){ setTimer(intervalFor(T.state)); draw(); }
  };

  document.addEventListener('visibilitychange', () => asciiTerm.refresh());

  // boot accent: brand name decrypts on launch
  const brand = document.querySelector('.brand b');
  if (brand) setTimeout(() => scrambleText(brand, brand.textContent, { duration: 700 }), 120);

  /* ---------- clean custom select for select.field ---------- */
  (function initCustomSelects(){
    const valDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    let openWrap = null, openMenu = null;
    function closeOpen(){
      if (openWrap) openWrap.classList.remove('open');
      if (openMenu) openMenu.classList.remove('open');
      openWrap = null; openMenu = null;
    }
    document.querySelectorAll('select.field').forEach((sel) => {
      if (sel.dataset.csel) return;
      sel.dataset.csel = '1';
      const wrap = document.createElement('div');
      wrap.className = 'cselect';
      const inlineStyle = sel.getAttribute('style');
      if (inlineStyle) wrap.setAttribute('style', inlineStyle);
      sel.parentNode.insertBefore(wrap, sel);
      sel.style.display = 'none';
      wrap.appendChild(sel);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'field cselect-btn';
      btn.innerHTML = '<span class="cs-val"></span><svg viewBox="0 0 12 12"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
      wrap.appendChild(btn);
      const labelEl = btn.querySelector('.cs-val');

      const menu = document.createElement('div');
      menu.className = 'cselect-menu';
      document.body.appendChild(menu);

      function sync(){
        const opt = sel.options[sel.selectedIndex] || sel.options[0];
        labelEl.textContent = opt ? opt.textContent : '';
        menu.querySelectorAll('.cselect-opt').forEach((b) => {
          b.classList.toggle('sel', b.dataset.val === sel.value);
        });
      }

      function rebuild(){
        menu.innerHTML = '';
        Array.from(sel.options).forEach((o) => {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'cselect-opt' + (o.value === sel.value ? ' sel' : '');
          item.dataset.val = o.value;
          item.textContent = o.textContent;
          item.addEventListener('click', (e) => {
            e.stopPropagation();
            const changed = sel.value !== o.value;
            valDesc.set.call(sel, o.value);
            sync();
            closeOpen();
            if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
          });
          menu.appendChild(item);
        });
        sync();
      }

      if (valDesc && valDesc.get && valDesc.set){
        Object.defineProperty(sel, 'value', {
          configurable: true,
          get(){ return valDesc.get.call(this); },
          set(v){ valDesc.set.call(this, v); sync(); }
        });
      }
      sel.addEventListener('change', sync);
      rebuild();

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (openWrap === wrap){ closeOpen(); return; }
        closeOpen();
        rebuild();
        const r = btn.getBoundingClientRect();
        menu.style.minWidth = Math.round(r.width) + 'px';
        menu.style.left = Math.round(r.left) + 'px';
        menu.style.top = Math.round(r.bottom + 4) + 'px';
        wrap.classList.add('open');
        menu.classList.add('open');
        openWrap = wrap; openMenu = menu;
        const mr = menu.getBoundingClientRect();
        if (mr.bottom > window.innerHeight - 8){
          menu.style.top = Math.max(8, Math.round(r.top - mr.height - 4)) + 'px';
        }
      });

      btn.addEventListener('keydown', (e) => {
        if (e.key === 'Escape'){ closeOpen(); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp'){
          e.preventDefault();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          const next = Math.max(0, Math.min(sel.options.length - 1, sel.selectedIndex + dir));
          if (next !== sel.selectedIndex){
            sel.selectedIndex = next;
            sync();
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
      });
    });
    document.addEventListener('click', closeOpen);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeOpen(); });
    window.addEventListener('resize', closeOpen);
    const content = document.querySelector('.content');
    if (content) content.addEventListener('scroll', closeOpen, { passive: true });
  })();

  window.scrambleText = scrambleText;
  window.heroText = heroText;
  window.asciiTerm = asciiTerm;
})();
