/* ---------------- Ultra-smooth ASCII Eye Background ----------------
   High-density character-grid eye inspired by photographic ASCII art:
   - Closed at rest (0% CPU — loop sleeps completely once settled)
   - Gently stirs while connecting, blooms smoothly open when connected
   - Follows cursor at full display refresh rate (60–144+ FPS) with
     C² dual-stage exponential gaze smoothing & critically-damped eyelid spring
   - Sub-cell signed-distance anti-aliasing + 16-level × 5-tint glyph atlas
     eliminates row-snapping and staircase edges
   - Iris radial spokes adopt the live app --accent colour (with high-contrast
     monochrome fallback when --accent is white/grey).
   API: EyeBG.fit(), EyeBG.draw(), EyeBG.invalidate(),
        EyeBG.setState(st), EyeBG.setAnimated(on) */
(function(){
  const canvas = document.getElementById('bgCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: true });

  const RAMP = ' .·:;-=+*x#%8&@M';
  const NR = RAMP.length;
  const LEVELS = 16;
  const MIXES = 5; // 0 = monochrome ink .. 4 = full accent colour

  let W = 0, H = 0, dpr = 1;
  let cw = 6, ch = 9, cwd = 6, chd = 9, cols = 0, rows = 0;
  let atlas = null, atlasKey = '', accentSat = 0;

  // Precomputed per-grid static organic noise & per-column geometry buffers
  let skinCluster = new Float32Array(0);
  let skinFine = new Float32Array(0);
  let colX = new Float32Array(0);
  let colQ = new Float32Array(0);
  let colTop = new Float32Array(0);
  let colBot = new Float32Array(0);
  let colFold = new Float32Array(0);
  let colBag = new Float32Array(0);

  // Smooth C1 radial iris fiber lookup tables (1024 angular samples)
  const LUT_N = 1024;
  const fiberMain = new Float32Array(LUT_N);
  const fiberReach = new Float32Array(LUT_N);
  const fiberFine = new Float32Array(LUT_N);

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function smoothstep(e0, e1, x){
    const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function hash2(x, y){
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }
  function vnoise(x, y){
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
  }

  // Build organic radial iris spoke tables once at boot
  (function initFibers(){
    const K1 = 32, K2 = 54;
    const knots1 = new Float32Array(K1);
    const knotsR = new Float32Array(K1);
    const knots2 = new Float32Array(K2);
    for (let i = 0; i < K1; i++){
      knots1[i] = hash2(i * 3.17, 11.3);
      knotsR[i] = 0.58 + 0.38 * hash2(i * 5.71, 29.9);
    }
    for (let i = 0; i < K2; i++) knots2[i] = hash2(i * 7.13, 43.7);

    const sampleSpline = (arr, K, u) => {
      const f = u * K;
      const i0 = Math.floor(f) % K;
      const i1 = (i0 + 1) % K;
      const t = f - Math.floor(f);
      const s = t * t * (3 - 2 * t);
      return arr[i0] + (arr[i1] - arr[i0]) * s;
    };

    for (let i = 0; i < LUT_N; i++){
      const u = i / LUT_N;
      const th = u * Math.PI * 2;
      // Rich organic multi-spoke profile like real iris crypts
      const sp1 = sampleSpline(knots1, K1, u);
      const sp2 = sampleSpline(knots2, K2, u);
      const wave = 0.5 + 0.5 * Math.cos(th * 30 + Math.sin(th * 7) * 1.4);
      const raw = sp1 * 0.52 + wave * 0.33 + sp2 * 0.15;
      fiberMain[i] = smoothstep(0.30, 0.76, raw);
      fiberReach[i] = sampleSpline(knotsR, K1, (u + 0.013) % 1);
      fiberFine[i] = 0.5 + 0.5 * Math.cos(th * 76 + sp2 * 4.2);
    }
  })();

  /* ---------- Theme & Accent Glyph Atlas ---------- */
  function accentRGB(){
    const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
    if (!m) return [255, 255, 255];
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const isLight = () => document.documentElement.dataset.theme === 'light';

  function buildAtlas(){
    const light = isLight();
    const acc = accentRGB();
    const key = [light ? 1 : 0, acc[0], acc[1], acc[2], cwd, chd].join('|');
    if (key === atlasKey && atlas) return false;
    atlasKey = key;

    const maxC = Math.max(acc[0], acc[1], acc[2]);
    const minC = Math.min(acc[0], acc[1], acc[2]);
    accentSat = maxC > 0 ? (maxC - minC) / 255 : 0;

    if (!atlas) atlas = document.createElement('canvas');
    atlas.width = NR * cwd;
    atlas.height = MIXES * LEVELS * chd;
    const a = atlas.getContext('2d');
    a.font = Math.max(7, Math.round(chd * 0.96)) + 'px "Cascadia Mono", Consolas, ui-monospace, monospace';
    a.textAlign = 'center';
    a.textBaseline = 'middle';

    const ink = light ? [24, 25, 32] : [236, 238, 244];
    // Boost vividness slightly so dark/mid accents glow crisply on black
    const accBright = light ? acc : [
      Math.min(255, Math.round(acc[0] * 1.08 + 8)),
      Math.min(255, Math.round(acc[1] * 1.08 + 8)),
      Math.min(255, Math.round(acc[2] * 1.08 + 8))
    ];

    for (let m = 0; m < MIXES; m++){
      const mf = m / (MIXES - 1);
      const r = Math.round(ink[0] + (accBright[0] - ink[0]) * mf);
      const g = Math.round(ink[1] + (accBright[1] - ink[1]) * mf);
      const b = Math.round(ink[2] + (accBright[2] - ink[2]) * mf);
      for (let l = 0; l < LEVELS; l++){
        const lf = l / (LEVELS - 1);
        const baseAlpha = 0.08 + Math.pow(lf, 0.88) * 0.90;
        const alpha = baseAlpha * (light ? 0.56 : (0.84 + mf * 0.14));
        a.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
        const cy = (m * LEVELS + l) * chd + chd * 0.52;
        for (let i = 1; i < NR; i++){
          a.fillText(RAMP[i], i * cwd + cwd * 0.5, cy);
        }
      }
    }
    return true;
  }

  /* ---------- Layout & Static Noise Precomputation ---------- */
  function fit(){
    dpr = Math.min(1.25, window.devicePixelRatio || 1);
    W = window.innerWidth || 1;
    H = window.innerHeight || 1;
    canvas.width = Math.max(1, Math.floor(W * dpr));
    canvas.height = Math.max(1, Math.floor(H * dpr));

    // Keep total grid cells bounded (~15.5k) so fullscreen 1080p/1440p stays 60fps
    const targetCells = 15500;
    cw = clamp(Math.sqrt((W * H) / (targetCells * 1.48)), 5.8, 10.5);
    ch = cw * 1.48;
    cwd = Math.max(4, Math.round(cw * dpr));
    chd = Math.max(6, Math.round(ch * dpr));
    // Match logical cell size to exact device pixels so blits are razor-sharp
    cw = cwd / dpr;
    ch = chd / dpr;
    cols = Math.ceil(canvas.width / cwd);
    rows = Math.ceil(canvas.height / chd);

    const total = cols * rows;
    skinCluster = new Float32Array(total);
    skinFine = new Float32Array(total);
    for (let y = 0; y < rows; y++){
      for (let x = 0; x < cols; x++){
        const idx = y * cols + x;
        // Multi-octave organic ASCII clustering like the reference artwork
        const c1 = vnoise(x * 0.085 + 3.1, y * 0.13 + 7.4);
        const c2 = vnoise(x * 0.21 + 19.7, y * 0.29 + 2.3);
        skinCluster[idx] = c1 * 0.68 + c2 * 0.32;
        skinFine[idx] = hash2(x, y);
      }
    }

    colX = new Float32Array(cols);
    colQ = new Float32Array(cols);
    colTop = new Float32Array(cols);
    colBot = new Float32Array(cols);
    colFold = new Float32Array(cols);
    colBag = new Float32Array(cols);

    atlasKey = '';
    dirty = true;
  }

  /* ---------- Animation State & Smooth Physics ---------- */
  let state = 'off', animated = true;
  let open = 0, openVel = 0;          // critically-damped eyelid spring
  let tgx = 0, tgy = 0;               // raw normalized mouse target
  let mgx = 0, mgy = 0;               // stage-1 smoothed target
  let gx = 0, gy = 0;                 // stage-2 actual eyeball gaze
  let hasMouse = false, lastMoveAt = 0;
  let blinkAt = 0, nextBlink = 0;
  let raf = 0, lastTick = 0, lastDraw = 0, lastStyleCheck = 0, dirty = true;
  const t0 = performance.now();

  function openTarget(){
    if (state === 'on') return 1;
    if (state === 'connecting') return 0.20;
    return 0;
  }

  function blinkAmount(now){
    if (!blinkAt) return 0;
    const elapsed = now - blinkAt;
    const closeDur = 88, openDur = 155;
    if (elapsed >= closeDur + openDur){
      blinkAt = 0;
      return 0;
    }
    if (elapsed < closeDur){
      const u = elapsed / closeDur;
      return 0.5 - 0.5 * Math.cos(Math.PI * u);
    }
    const v = (elapsed - closeDur) / openDur;
    return 0.5 + 0.5 * Math.cos(Math.PI * v);
  }

  function stepPhysics(now){
    const dt = lastTick ? Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000)) : (1 / 60);
    lastTick = now;
    let active = false;

    // 1. Critically-damped spring for eyelid openness: C² continuous at all times
    const tgt = openTarget();
    const omega = tgt > open ? (state === 'on' ? 3.8 : 5.2) : 8.8;
    const diff = open - tgt;
    const accel = -omega * omega * diff - 2 * omega * openVel;
    openVel += accel * dt;
    open += openVel * dt;
    if (Math.abs(open - tgt) < 0.00035 && Math.abs(openVel) < 0.0015){
      open = tgt;
      openVel = 0;
    } else {
      active = true;
    }
    const clOpen = clamp(open, 0, 1);

    // 2. Living gaze target (cursor tracking + gentle organic micro-drift when idle)
    let aimX = tgx, aimY = tgy;
    const idleFor = now - lastMoveAt;
    if (state === 'connecting'){
      aimX = Math.sin(now * 0.0021) * 0.28;
      aimY = Math.cos(now * 0.0016) * 0.08;
      active = true;
    } else if (!hasMouse || idleFor > 2600){
      const blend = hasMouse ? smoothstep(2600, 5200, idleFor) : 1;
      const driftX = Math.sin(now * 0.00043) * 0.34 + Math.sin(now * 0.0011) * 0.08;
      const driftY = Math.sin(now * 0.00061 + 1.1) * 0.20;
      aimX = aimX * (1 - blend * 0.65) + driftX * (blend * 0.65);
      aimY = aimY * (1 - blend * 0.65) + driftY * (blend * 0.65);
      if (clOpen > 0.02) active = true;
    } else if (clOpen > 0.02){
      // Subtle physiological micro-drift keeps the open eye feeling alive
      aimX += Math.sin(now * 0.0017) * 0.012;
      aimY += Math.cos(now * 0.0023) * 0.010;
    }

    // Dual-stage exponential filter => zero velocity kink on mouse jumps
    const k1 = 1 - Math.exp(-dt * 16);
    const k2 = 1 - Math.exp(-dt * 10.5);
    mgx += (aimX - mgx) * k1;
    mgy += (aimY - mgy) * k1;
    const prevGx = gx, prevGy = gy;
    gx += (mgx - gx) * k2;
    gy += (mgy - gy) * k2;
    if (clOpen > 0.01 && (Math.abs(gx - aimX) + Math.abs(gy - aimY) > 0.0005 || Math.abs(gx - prevGx) + Math.abs(gy - prevGy) > 0.00008)){
      active = true;
    }

    // 3. Natural smooth blinking while connected
    if (state === 'on' && clOpen > 0.96){
      if (!nextBlink) nextBlink = now + 3200 + Math.random() * 4500;
      if (now >= nextBlink){
        blinkAt = now;
        nextBlink = now + 4200 + Math.random() * 5500;
      }
      // Subtle pupil breathing keeps gentle life at ~60fps only when visible,
      // check pupil breath delta slowly
      active = true;
    }
    if (blinkAt) active = true;
    return active;
  }

  /* ---------- Frame Renderer ---------- */
  function render(now){
    buildAtlas();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!W || !H || !cols || !rows) return;

    const t = (now - t0) * 0.001;
    const cx = W * 0.50;
    const cy = H * 0.51;
    const a = Math.min(W * 0.43, H * 0.86); // horizontal half-span of eye
    const b = a * 0.53;                     // vertical scale of almond opening

    const blink = blinkAmount(now);
    let eo = clamp(open, 0, 1) * (1 - blink * 0.98);
    if (state === 'connecting'){
      eo = clamp(eo + Math.sin(t * 3.4) * 0.035, 0.04, 1);
    }

    // Precompute eyelid curves per column once (200 cols vs 17,000 cells!)
    for (let x = 0; x < cols; x++){
      const px = (x + 0.5) * cw;
      const X = (px - cx) / a;
      colX[x] = X;
      const q = 1 - X * X;
      colQ[x] = q;
      if (q > 0){
        const sq = Math.sqrt(q);
        const archTop = Math.pow(q, 0.70) * (1 - 0.055 * X);
        const archBot = Math.pow(q, 0.78) * (1 + 0.045 * X);
        const closedCurve = 0.19 * Math.pow(q, 0.82);
        const topN = closedCurve + (-0.96 * archTop - closedCurve) * eo;
        const botN = closedCurve + (0.88 * archBot - closedCurve) * eo;
        colTop[x] = cy + topN * b;
        colBot[x] = cy + botN * b;
        // Upper eyelid crease & lower eyelid ridge shift naturally with lid
        colFold[x] = cy + ((-0.46 + (-1.28 + 0.46) * eo) * archTop - 0.05 * sq) * b;
        colBag[x] = cy + ((0.52 + (1.16 - 0.52) * eo) * archBot + 0.04 * sq) * b;
      } else {
        colTop[x] = cy;
        colBot[x] = cy;
        colFold[x] = cy;
        colBag[x] = cy;
      }
    }

    // Eyeball & Iris 3D gaze geometry
    const gazeX = clamp(gx, -1, 1);
    const gazeY = clamp(gy, -1, 1);
    const icx = cx + gazeX * a * 0.34;
    const icy = cy + gazeY * b * 0.30;
    const R = b * 0.94;
    const R2 = R * R;
    // Pupil contracts smoothly as the eye opens to light, plus subtle living pulse
    const pupilRatio = 0.385 + (1 - clamp(open, 0, 1)) * 0.14 + Math.sin(t * 1.55) * 0.011;
    const Rp = R * pupilRatio;
    // Slight anterior-chamber parallax: pupil shifts slightly less than limbal ring
    const pcx = cx + gazeX * a * 0.322;
    const pcy = cy + gazeY * b * 0.284;
    // Spherical foreshortening along gaze direction
    const gMag = Math.min(1, Math.hypot(gazeX, gazeY));
    const gCos = gMag > 0.001 ? gazeX / gMag : 1;
    const gSin = gMag > 0.001 ? gazeY / gMag : 0;
    const foreshorten = 1 / (1 - 0.14 * gMag * gMag);

    // Two soft circular corneal catchlights (matching reference photo positions)
    const c1x = pcx - Rp * 0.38 - gazeX * Rp * 0.14;
    const c1y = pcy - Rp * 0.32 - gazeY * Rp * 0.12;
    const c1r = Rp * 0.26;
    const c1MaxSq = (c1r * 1.6) * (c1r * 1.6);
    const c2x = pcx + Rp * 0.36 - gazeX * Rp * 0.12;
    const c2y = pcy + Rp * 0.34 - gazeY * Rp * 0.10;
    const c2r = Rp * 0.16;
    const c2MaxSq = (c2r * 1.7) * (c2r * 1.7);

    const aaSpan = ch * 0.72;
    const lashThick = ch * (1.15 + 0.35 * eo);
    const monoAccent = accentSat < 0.10;
    const invLutScale = LUT_N / (Math.PI * 2);

    for (let y = 0; y < rows; y++){
      const py = (y + 0.5) * ch;
      const Ynorm = (py - cy) / b;
      const rowOff = y * cols;

      for (let x = 0; x < cols; x++){
        const X = colX[x];
        // Quick radial vignette reject far outside eye region
        const ellDist2 = X * X * 0.72 + Ynorm * Ynorm * 0.26;
        if (ellDist2 > 1.75) continue;

        const idx = rowOff + x;
        const clus = skinCluster[idx];
        const fine = skinFine[idx];
        const q = colQ[x];
        const px = (x + 0.5) * cw;

        // 1. Surrounding eyelid skin & clustered ASCII shadow texture
        const vig = smoothstep(1.72, 0.35, ellDist2);
        const clusterPatch = smoothstep(0.46, 0.82, clus);
        let skinBr = (0.02 + 0.20 * clusterPatch * (0.65 + 0.35 * fine)) * vig;
        let skinMix = (clus < 0.44 && fine > 0.35) ? 0.55 : 0.0;

        let openCov = 0;
        let lashDark = 1;

        if (q > 0){
          const topY = colTop[x];
          const botY = colBot[x];
          const cornerFade = smoothstep(0, 0.045, q);

          // Upper eyelid fold & lower eyelid fullness highlight (like reference photo)
          const dFold = Math.abs(py - colFold[x]);
          const foldLine = (1 - smoothstep(0, ch * 1.4, dFold)) * cornerFade;
          // Soft highlight on lower lid ridge just below bottom lash line
          const belowBot = py - botY;
          const lowerRidge = smoothstep(0, ch * 1.8, belowBot) * (1 - smoothstep(ch * 1.8, b * 0.58, belowBot)) * cornerFade;
          // Soft highlight on upper lid platform between lash line and fold
          const aboveTop = topY - py;
          const upperLid = smoothstep(0, ch * 1.6, aboveTop) * (1 - smoothstep(ch * 1.6, b * 0.48, aboveTop)) * cornerFade;

          skinBr += (lowerRidge * (0.18 + 0.22 * clus) + upperLid * (0.11 + 0.14 * clus)) * vig;
          // Subtle dark crease along upper eyelid fold
          skinBr *= (1 - 0.58 * foldLine);
          if (clus > 0.58 && lowerRidge > 0.2) skinMix *= 0.25;

          // Distance to upper/lower lash lines
          const dTop = py - topY;
          const dBot = botY - py;
          const inDist = dTop < dBot ? dTop : dBot;
          const lidDist = Math.min(Math.abs(dTop), Math.abs(dBot));

          // Dark lash margin framing the eye (eliminates white jagged staircases)
          const lashBand = (1 - smoothstep(ch * 0.15, lashThick, lidDist)) * cornerFade;
          // When eye is closed, render a sleek sculpted closed-lid seam
          if (eo < 0.05){
            const seam = (1 - smoothstep(0, ch * 1.1, Math.abs(py - topY))) * cornerFade;
            const lashHighlight = (1 - smoothstep(ch * 0.5, ch * 2.2, Math.abs(py - topY - ch * 1.15))) * cornerFade;
            skinBr = skinBr * (1 - 0.75 * seam) + lashHighlight * 0.24 * (0.7 + 0.3 * clus);
          } else {
            lashDark = 1 - 0.86 * lashBand;
          }

          openCov = smoothstep(-aaSpan, aaSpan, inDist) * cornerFade * smoothstep(0.005, 0.06, eo);
        }

        let br = skinBr * lashDark;
        let mix = skinMix;

        // 2. Interior of the open eye (sclera, limbal ring, iris spokes, pupil, catchlights)
        if (openCov > 0.004){
          // Project onto tilted iris plane for authentic 3D gaze foreshortening
          const rdx = px - icx, rdy = py - icy;
          const along = rdx * gCos + rdy * gSin;
          const perp = -rdx * gSin + rdy * gCos;
          const fdx = (along * foreshorten) * gCos - perp * gSin;
          const fdy = (along * foreshorten) * gSin + perp * gCos;
          const d2 = fdx * fdx + fdy * fdy;

          // Upper & lower eyelid cast shadow across eyeball sphere
          const span = Math.max(ch * 2, colBot[x] - colTop[x]);
          const uOpen = (py - colTop[x]) / span;
          const lidShadow = smoothstep(0.0, 0.26, uOpen) * (0.82 + 0.18 * smoothstep(1.0, 0.78, uOpen));

          let eyeBr = 0, eyeMix = 0;

          if (d2 < R2 * 1.06){
            const d = Math.sqrt(d2);
            // Pupil distance with slight anterior-chamber offset
            const pdx = (px - pcx), pdy = (py - pcy);
            const palong = pdx * gCos + pdy * gSin;
            const pperp = -pdx * gSin + pdy * gCos;
            const paf = palong * foreshorten;
            const dp = Math.sqrt(paf * paf + pperp * pperp);

            // Smooth sclera -> outer dark limbal ring transition
            const irisMask = 1 - smoothstep(R * 0.965, R * 1.025, d);
            const pupilMask = 1 - smoothstep(Rp - ch * 0.48, Rp + ch * 0.48, dp);

            // Iris shading (bright silver-white stroma + rich accent radial spokes)
            let irisBr = 0, irisMix = 0;
            if (irisMask > 0.005 && pupilMask < 0.995){
              const rNorm = clamp((d - Rp) / Math.max(1, R * 0.97 - Rp), 0, 1);
              // Smooth interpolated angle lookup in precomputed fiber LUT
              let ang = (Math.atan2(fdy, fdx) + Math.PI) * invLutScale;
              if (ang < 0) ang += LUT_N;
              const i0 = ang | 0;
              const frac = ang - i0;
              const i1 = (i0 + 1) & (LUT_N - 1);
              const i0m = i0 & (LUT_N - 1);

              const fMain = fiberMain[i0m] + (fiberMain[i1] - fiberMain[i0m]) * frac;
              const fReach = fiberReach[i0m] + (fiberReach[i1] - fiberReach[i0m]) * frac;
              const fFine = fiberFine[i0m] + (fiberFine[i1] - fiberFine[i0m]) * frac;

              // Spokes radiate from pupil out to varying reach lengths (0.58..0.96)
              const radialFade = 1 - smoothstep(fReach - 0.18, fReach + 0.06, rNorm);
              // Rich collarette ring hugging the pupil
              const collarette = 1 - smoothstep(0.02, 0.24, rNorm);
              const spoke = clamp(fMain * radialFade * 0.92 + collarette * 0.62 + fFine * radialFade * 0.18, 0, 1);

              // Dark limbal ring framing outer edge of iris (rNorm = 0.85..1.0)
              const limbal = 1 - 0.86 * smoothstep(0.82, 0.97, rNorm);

              // Bright white/silver iris stroma between spokes
              const stromaBr = 0.78 + 0.12 * fFine;
              if (monoAccent){
                // High-contrast monochrome spokes when accent is white/grey
                irisBr = (stromaBr * (1 - spoke * 0.62)) * limbal * lidShadow;
                irisMix = 0;
              } else {
                // Vivid accent spokes over bright white stroma (matching reference photo!)
                const spokeStrength = smoothstep(0.18, 0.78, spoke);
                irisMix = spokeStrength * smoothstep(0.98, 0.86, rNorm);
                const spokeBr = 0.58 + 0.24 * spoke;
                irisBr = (stromaBr * (1 - spokeStrength) + spokeBr * spokeStrength) * limbal * lidShadow;
              }
            }

            // Sclera value just outside iris edge for seamless anti-aliasing
            let scleraBr = 0;
            if (irisMask < 0.995){
              const sphere = Math.max(0.22, 1 - 0.56 * X * X - 0.14 * Ynorm * Ynorm);
              scleraBr = (0.72 + 0.10 * clus) * sphere * lidShadow;
            }

            // Blend sclera -> iris -> pitch-black pupil smoothly
            eyeBr = scleraBr * (1 - irisMask) + irisBr * irisMask;
            eyeMix = irisMix * irisMask;
            eyeBr *= (1 - pupilMask);
            eyeMix *= (1 - pupilMask);

            // Soft round corneal catchlights gliding over pupil/iris (squared-distance early reject)
            const dc1x = px - c1x, dc1y = py - c1y;
            const dc1Sq = dc1x * dc1x + dc1y * dc1y;
            if (dc1Sq < c1MaxSq){
              const dc1 = Math.sqrt(dc1Sq);
              const gl1 = 1 - smoothstep(0, c1r * 1.45, dc1);
              const core1 = 1 - smoothstep(0, c1r * 0.65, dc1);
              const hl = gl1 * 0.55 + core1 * 0.45;
              eyeBr = Math.min(1, eyeBr + hl * 0.96);
              eyeMix *= (1 - hl);
            }
            const dc2x = px - c2x, dc2y = py - c2y;
            const dc2Sq = dc2x * dc2x + dc2y * dc2y;
            if (dc2Sq < c2MaxSq){
              const dc2 = Math.sqrt(dc2Sq);
              const gl2 = 1 - smoothstep(0, c2r * 1.5, dc2);
              eyeBr = Math.min(1, eyeBr + gl2 * 0.82);
              eyeMix *= (1 - gl2);
            }
          } else {
            // Bright 3D-shaded white sclera with subtle corner vascular texture
            const sphere = Math.max(0.18, 1 - 0.58 * X * X - 0.15 * Ynorm * Ynorm);
            // Soft ambient occlusion ring just outside the dark limbal ring
            const dIris = Math.sqrt(d2) / R;
            const irisAO = 0.88 + 0.12 * smoothstep(1.0, 1.22, dIris);
            eyeBr = (0.72 + 0.11 * clus - 0.04 * fine) * sphere * lidShadow * irisAO;

            // Subtle organic corner shading / accent veins near inner & outer canthus
            const cornerZone = smoothstep(0.50, 0.92, Math.abs(X));
            if (cornerZone > 0.01){
              const vein = smoothstep(0.56, 0.84, clus) * cornerZone;
              eyeMix = monoAccent ? 0 : vein * 0.85;
              eyeBr *= (1 - cornerZone * 0.24);
            }
          }

          // Smooth anti-aliased composite of eyeball interior over dark lash line
          eyeBr *= lashDark;
          br = br * (1 - openCov) + eyeBr * openCov;
          mix = mix * (1 - openCov) + eyeMix * openCov;
        }

        // Map continuous brightness & colour mix into the 16×16×5 glyph atlas
        if (br <= 0.032) continue;
        const bClamped = br > 1 ? 1 : br;
        const ci = Math.min(NR - 1, Math.max(1, Math.round(bClamped * (NR - 1))));
        const lv = Math.min(LEVELS - 1, (bClamped * (LEVELS - 0.001)) | 0);
        const mi = monoAccent ? 0 : Math.min(MIXES - 1, Math.round(clamp(mix, 0, 1) * (MIXES - 1)));

        ctx.drawImage(
          atlas,
          ci * cwd, (mi * LEVELS + lv) * chd, cwd, chd,
          x * cwd, y * chd, cwd, chd
        );
      }
    }
  }

  /* ---------- RAF Loop (60 FPS when active, 22 FPS gentle idle breath, 0 FPS closed) ---------- */
  function loop(now){
    raf = 0;
    if (!animated || document.hidden) return;
    const moving = stepPhysics(now);
    const activeMotion = blinkAt || Math.abs(open - openTarget()) > 0.002 || (hasMouse && (now - lastMoveAt) < 1200) || state === 'connecting';
    const minInterval = activeMotion ? 16 : 45;
    if (dirty || (moving && (now - lastDraw >= minInterval))){
      dirty = false;
      lastDraw = now;
      render(now);
    }
    if (moving || state !== 'off'){
      raf = requestAnimationFrame(loop);
    }
  }

  function kick(){
    if (!raf && animated && !document.hidden){
      lastTick = 0;
      raf = requestAnimationFrame(loop);
    }
  }

  function drawStatic(){
    open = openTarget();
    openVel = 0;
    gx = mgx = 0;
    gy = mgy = 0;
    blinkAt = 0;
    render(performance.now());
  }

  document.addEventListener('pointermove', (e) => {
    hasMouse = true;
    lastMoveAt = performance.now();
    const cx = (W || innerWidth) * 0.50;
    const cy = (H || innerHeight) * 0.51;
    tgx = clamp((e.clientX - cx) / ((W || innerWidth) * 0.44), -1, 1);
    tgy = clamp((e.clientY - cy) / ((H || innerHeight) * 0.42), -1, 1);
    if (open > 0.01) kick();
  }, { passive: true });

  document.addEventListener('pointerleave', () => { hasMouse = false; });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden){
      if (raf){ cancelAnimationFrame(raf); raf = 0; }
      canvas.width = 1;
      canvas.height = 1;
    } else {
      fit();
      render(performance.now());
      kick();
    }
  });
  window.addEventListener('resize', () => {
    fit();
    if (animated){ render(performance.now()); kick(); } else drawStatic();
  });

  window.EyeBG = {
    fit,
    draw(){
      dirty = true;
      if (animated){ render(performance.now()); kick(); } else drawStatic();
    },
    invalidate(){
      atlasKey = '';
      dirty = true;
      if (animated){ render(performance.now()); kick(); } else drawStatic();
    },
    setState(st){
      st = st === 'error' ? 'off' : (st || 'off');
      if (st === state) return;
      state = st;
      nextBlink = 0;
      dirty = true;
      if (animated) kick(); else drawStatic();
    },
    setAnimated(on){
      animated = !!on;
      dirty = true;
      if (animated) kick();
      else {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        drawStatic();
      }
    }
  };

  fit();
  render(performance.now());
  kick();
})();
