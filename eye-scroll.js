/* ---------------- SideStep Website — Calm Monochrome ASCII Eye Engine ----------------
   Refined, subdued B&W OLED aesthetic:
   - Anchored strictly at screen center (no autonomous sliding, drifting, or shockwaves)
   - Softened graphite-silver brightness so foreground Liquid Glass & text stay effortless to read
   - Slow, weighty C² eyelid opening scrubbed smoothly by page scroll
   - Calm cursor-only gaze tracking (rests completely still when cursor stops)
   - Bounded ~15.5k glyph grid keeps 1080p/2K/4K locked at 60 FPS. */
(function(){
  const canvas = document.getElementById('eyeCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: true });

  const RAMP = ' .·:;-=+*x#%8&@M';
  const NR = RAMP.length;
  const LEVELS = 18;

  let W = 0, H = 0, dpr = 1;
  let cw = 6, ch = 9, cwd = 6, chd = 9, cols = 0, rows = 0;
  let atlas = null, atlasKey = '';

  let skinCluster = new Float32Array(0);
  let skinFine = new Float32Array(0);
  let colX = new Float32Array(0);
  let colQ = new Float32Array(0);
  let colTop = new Float32Array(0);
  let colBot = new Float32Array(0);
  let colFold = new Float32Array(0);

  const LUT_N = 1024;
  const fiberMain = new Float32Array(LUT_N);
  const fiberReach = new Float32Array(LUT_N);
  const fiberFine = new Float32Array(LUT_N);

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function smoothstep(e0, e1, x){
    const t = clamp((x - e0) / ((e1 - e0) || 1e-6), 0, 1);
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

  (function initFibers(){
    const K1 = 36, K2 = 60;
    const knots1 = new Float32Array(K1);
    const knotsR = new Float32Array(K1);
    const knots2 = new Float32Array(K2);
    for (let i = 0; i < K1; i++){
      knots1[i] = hash2(i * 3.17, 11.3);
      knotsR[i] = 0.54 + 0.42 * hash2(i * 5.71, 29.9);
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
      const sp1 = sampleSpline(knots1, K1, u);
      const sp2 = sampleSpline(knots2, K2, u);
      const wave = 0.5 + 0.5 * Math.cos(th * 32 + Math.sin(th * 7) * 1.45);
      const raw = sp1 * 0.50 + wave * 0.34 + sp2 * 0.16;
      fiberMain[i] = smoothstep(0.28, 0.76, raw);
      fiberReach[i] = sampleSpline(knotsR, K1, (u + 0.013) % 1);
      fiberFine[i] = 0.5 + 0.5 * Math.cos(th * 78 + sp2 * 4.2);
    }
  })();

  function buildAtlas(){
    const key = `${cwd}|${chd}`;
    if (key === atlasKey && atlas) return false;
    atlasKey = key;

    atlas = document.createElement('canvas');
    atlas.width = NR * cwd;
    atlas.height = LEVELS * chd;
    const a = atlas.getContext('2d');
    a.font = Math.max(7, Math.round(chd * 0.95)) + 'px "Cascadia Mono", "JetBrains Mono", Consolas, ui-monospace, monospace';
    a.textAlign = 'center';
    a.textBaseline = 'middle';

    // Subdued, soft graphite-silver monochrome ramp (gentle on the eyes, never glaring)
    for (let l = 0; l < LEVELS; l++){
      const lf = l / (LEVELS - 1);
      const lum = Math.round(172 + 46 * Math.pow(lf, 1.25));
      const alpha = 0.03 + Math.pow(lf, 0.96) * 0.50;
      a.fillStyle = `rgba(${lum},${lum},${lum + 2},${Math.min(0.56, alpha).toFixed(3)})`;
      const cy = l * chd + chd * 0.52;
      for (let i = 1; i < NR; i++){
        a.fillText(RAMP[i], i * cwd + cwd * 0.5, cy);
      }
    }
    return true;
  }

  function fit(){
    dpr = Math.min(1.25, window.devicePixelRatio || 1);
    W = window.innerWidth || 1;
    H = window.innerHeight || 1;
    canvas.width = Math.max(1, Math.floor(W * dpr));
    canvas.height = Math.max(1, Math.floor(H * dpr));

    const targetCells = 15400;
    cw = clamp(Math.sqrt((W * H) / (targetCells * 1.48)), 6.0, 10.5);
    ch = cw * 1.48;
    cwd = Math.max(4, Math.round(cw * dpr));
    chd = Math.max(6, Math.round(ch * dpr));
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
    atlasKey = '';
    dirty = true;
  }

  let targetOpen = 0.05;
  let open = 0.05;
  let tgx = 0, tgy = 0, mgx = 0, mgy = 0, gx = 0, gy = 0;
  let blinkAt = 0;
  let raf = 0, lastTick = 0, lastDraw = 0, dirty = true;

  function blinkAmount(now){
    if (!blinkAt) return 0;
    const el = now - blinkAt;
    const cDur = 95, oDur = 175;
    if (el >= cDur + oDur){ blinkAt = 0; return 0; }
    if (el < cDur) return 0.5 - 0.5 * Math.cos(Math.PI * (el / cDur));
    return 0.5 + 0.5 * Math.cos(Math.PI * ((el - cDur) / oDur));
  }

  function step(now){
    const dt = lastTick ? Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000)) : (1 / 60);
    lastTick = now;
    let active = false;

    // Weighty, slow, graceful eyelid damping (never twitchy or abrupt)
    const ko = 1 - Math.exp(-dt * 5.6);
    if (Math.abs(targetOpen - open) > 0.0004){
      open += (targetOpen - open) * ko;
      active = true;
    } else if (open !== targetOpen){
      open = targetOpen;
      active = true;
    }

    // Calm cursor-only gaze tracking: zero autonomous wandering when cursor stops
    const k1 = 1 - Math.exp(-dt * 10.5);
    const k2 = 1 - Math.exp(-dt * 6.8);
    mgx += (tgx - mgx) * k1;
    mgy += (tgy - mgy) * k1;
    const pgx = gx, pgy = gy;
    gx += (mgx - gx) * k2;
    gy += (mgy - gy) * k2;
    if (Math.abs(gx - pgx) + Math.abs(gy - pgy) > 0.00008 || Math.abs(tgx - gx) + Math.abs(tgy - gy) > 0.0004){
      if (open > 0.03) active = true;
    }

    if (blinkAt) active = true;
    return active;
  }

  function render(now){
    buildAtlas();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!W || !H || !cols || !rows) return;

    // Eye stays completely anchored in the center of the viewport
    const cx = W * 0.50;
    const cy = H * 0.50;
    const a = Math.min(W * 0.42, H * 0.82);
    const b = a * 0.52;

    const blink = blinkAmount(now);
    const eo = clamp(open, 0, 1) * (1 - blink * 0.98);

    for (let x = 0; x < cols; x++){
      const px = (x + 0.5) * cw;
      const X = (px - cx) / a;
      colX[x] = X;
      const q = 1 - X * X;
      colQ[x] = q;
      if (q > 0){
        const sq = Math.sqrt(q);
        const archTop = Math.pow(q, 0.70) * (1 - 0.05 * X);
        const archBot = Math.pow(q, 0.78) * (1 + 0.04 * X);
        const closedCurve = 0.16 * Math.pow(q, 0.82);
        const topN = closedCurve + (-0.96 * archTop - closedCurve) * eo;
        const botN = closedCurve + (0.88 * archBot - closedCurve) * eo;
        colTop[x] = cy + topN * b;
        colBot[x] = cy + botN * b;
        colFold[x] = cy + ((-0.44 + (-1.26 + 0.44) * eo) * archTop - 0.05 * sq) * b;
      } else {
        colTop[x] = cy;
        colBot[x] = cy;
        colFold[x] = cy;
      }
    }

    const gazeX = clamp(gx, -1, 1);
    const gazeY = clamp(gy, -1, 1);
    const icx = cx + gazeX * a * 0.28;
    const icy = cy + gazeY * b * 0.24;
    const R = b * 0.94;
    const R2 = R * R;
    const pupilRatio = 0.38 + (1 - clamp(open, 0, 1)) * 0.16;
    const Rp = R * pupilRatio;
    const pcx = cx + gazeX * a * 0.266;
    const pcy = cy + gazeY * b * 0.228;

    const gMag = Math.min(1, Math.hypot(gazeX, gazeY));
    const gCos = gMag > 0.001 ? gazeX / gMag : 1;
    const gSin = gMag > 0.001 ? gazeY / gMag : 0;
    const foreshorten = 1 / (1 - 0.13 * gMag * gMag);

    const c1x = pcx - Rp * 0.38 - gazeX * Rp * 0.14;
    const c1y = pcy - Rp * 0.32 - gazeY * Rp * 0.12;
    const c1r = Rp * 0.24;
    const c2x = pcx + Rp * 0.36 - gazeX * Rp * 0.12;
    const c2y = pcy + Rp * 0.34 - gazeY * Rp * 0.10;
    const c2r = Rp * 0.14;

    const aaSpan = ch * 0.72;
    const lashThick = ch * (1.12 + 0.34 * eo);
    const invLutScale = LUT_N / (Math.PI * 2);

    for (let y = 0; y < rows; y++){
      const py = (y + 0.5) * ch;
      const Ynorm = (py - cy) / b;
      const rowOff = y * cols;

      for (let x = 0; x < cols; x++){
        const X = colX[x];
        const ellDist2 = X * X * 0.76 + Ynorm * Ynorm * 0.28;
        if (ellDist2 > 1.62) continue;

        const idx = rowOff + x;
        const clus = skinCluster[idx];
        const fine = skinFine[idx];
        const q = colQ[x];
        const px = (x + 0.5) * cw;

        const vig = smoothstep(1.58, 0.32, ellDist2);
        const clusterPatch = smoothstep(0.50, 0.84, clus);
        let skinBr = (0.010 + 0.10 * clusterPatch * (0.65 + 0.35 * fine)) * vig;

        let openCov = 0;
        let lashDark = 1;

        if (q > 0){
          const topY = colTop[x];
          const botY = colBot[x];
          const cornerFade = smoothstep(0, 0.045, q);

          const dFold = Math.abs(py - colFold[x]);
          const foldLine = (1 - smoothstep(0, ch * 1.4, dFold)) * cornerFade;
          const belowBot = py - botY;
          const lowerRidge = smoothstep(0, ch * 1.8, belowBot) * (1 - smoothstep(ch * 1.8, b * 0.55, belowBot)) * cornerFade;
          const aboveTop = topY - py;
          const upperLid = smoothstep(0, ch * 1.6, aboveTop) * (1 - smoothstep(ch * 1.6, b * 0.46, aboveTop)) * cornerFade;

          skinBr += (lowerRidge * (0.11 + 0.14 * clus) + upperLid * (0.08 + 0.10 * clus)) * vig;
          skinBr *= (1 - 0.55 * foldLine);

          const dTop = py - topY;
          const dBot = botY - py;
          const inDist = dTop < dBot ? dTop : dBot;
          const lidDist = Math.min(Math.abs(dTop), Math.abs(dBot));
          const lashBand = (1 - smoothstep(ch * 0.15, lashThick, lidDist)) * cornerFade;

          if (eo < 0.055){
            const seam = (1 - smoothstep(0, ch * 1.1, Math.abs(py - topY))) * cornerFade;
            const lashHi = (1 - smoothstep(ch * 0.4, ch * 2.1, Math.abs(py - topY - ch * 1.1))) * cornerFade;
            skinBr = skinBr * (1 - 0.72 * seam) + lashHi * 0.21 * (0.7 + 0.3 * clus);
          } else {
            lashDark = 1 - 0.86 * lashBand;
          }

          openCov = smoothstep(-aaSpan, aaSpan, inDist) * cornerFade * smoothstep(0.005, 0.06, eo);
        }

        let br = skinBr * lashDark;

        if (openCov > 0.004){
          const rdx = px - icx, rdy = py - icy;
          const along = rdx * gCos + rdy * gSin;
          const perp = -rdx * gSin + rdy * gCos;
          const fdx = (along * foreshorten) * gCos - perp * gSin;
          const fdy = (along * foreshorten) * gSin + perp * gCos;
          const d2 = fdx * fdx + fdy * fdy;

          const span = Math.max(ch * 2, colBot[x] - colTop[x]);
          const uOpen = (py - colTop[x]) / span;
          const lidShadow = smoothstep(0.0, 0.27, uOpen) * (0.82 + 0.18 * smoothstep(1.0, 0.78, uOpen));

          let eyeBr = 0;

          if (d2 < R2 * 1.06){
            const d = Math.sqrt(d2);
            const pdx = px - pcx, pdy = py - pcy;
            const palong = pdx * gCos + pdy * gSin;
            const pperp = -pdx * gSin + pdy * gCos;
            const dp = Math.hypot(palong * foreshorten, pperp);

            const irisMask = 1 - smoothstep(R * 0.965, R * 1.025, d);
            const pupilMask = 1 - smoothstep(Rp - ch * 0.48, Rp + ch * 0.48, dp);

            let irisBr = 0;
            if (irisMask > 0.005 && pupilMask < 0.995){
              const rNorm = clamp((d - Rp) / Math.max(1, R * 0.97 - Rp), 0, 1);
              let ang = (Math.atan2(fdy, fdx) + Math.PI) * invLutScale;
              if (ang < 0) ang += LUT_N;
              const i0 = ang | 0;
              const frac = ang - i0;
              const i1 = (i0 + 1) & (LUT_N - 1);
              const i0m = i0 & (LUT_N - 1);

              const fMain = fiberMain[i0m] + (fiberMain[i1] - fiberMain[i0m]) * frac;
              const fReach = fiberReach[i0m] + (fiberReach[i1] - fiberReach[i0m]) * frac;
              const fFine = fiberFine[i0m] + (fiberFine[i1] - fiberFine[i0m]) * frac;

              const radialFade = 1 - smoothstep(fReach - 0.18, fReach + 0.06, rNorm);
              const collarette = 1 - smoothstep(0.01, 0.26, rNorm);
              const spoke = clamp(fMain * radialFade * 0.90 + collarette * 0.54 + fFine * radialFade * 0.20, 0, 1);
              const limbal = 1 - 0.88 * smoothstep(0.80, 0.97, rNorm);
              const stromaBr = 0.68 + 0.10 * fFine;
              irisBr = (stromaBr * (1 - spoke * 0.62)) * limbal * lidShadow;
            }

            let scleraBr = 0;
            if (irisMask < 0.995){
              const sphere = Math.max(0.20, 1 - 0.56 * X * X - 0.14 * Ynorm * Ynorm);
              scleraBr = (0.56 + 0.08 * clus) * sphere * lidShadow;
            }

            eyeBr = (scleraBr * (1 - irisMask) + irisBr * irisMask) * (1 - pupilMask);

            const dc1 = Math.hypot(px - c1x, py - c1y);
            if (dc1 < c1r * 1.6){
              const gl1 = 1 - smoothstep(0, c1r * 1.45, dc1);
              const core1 = 1 - smoothstep(0, c1r * 0.65, dc1);
              eyeBr = Math.min(1, eyeBr + (gl1 * 0.52 + core1 * 0.42) * 0.82);
            }
            const dc2 = Math.hypot(px - c2x, py - c2y);
            if (dc2 < c2r * 1.7){
              const gl2 = 1 - smoothstep(0, c2r * 1.5, dc2);
              eyeBr = Math.min(1, eyeBr + gl2 * 0.66);
            }
          } else {
            const sphere = Math.max(0.18, 1 - 0.58 * X * X - 0.15 * Ynorm * Ynorm);
            const dIris = Math.sqrt(d2) / R;
            const irisAO = 0.88 + 0.12 * smoothstep(1.0, 1.22, dIris);
            eyeBr = (0.55 + 0.08 * clus - 0.03 * fine) * sphere * lidShadow * irisAO;
            const cornerZone = smoothstep(0.52, 0.92, Math.abs(X));
            if (cornerZone > 0.01){
              eyeBr *= (1 - cornerZone * 0.26);
            }
          }

          eyeBr *= lashDark;
          br = br * (1 - openCov) + eyeBr * openCov;
        }

        if (br <= 0.032) continue;
        const bClamped = br > 1 ? 1 : br;
        const ci = Math.min(NR - 1, Math.max(1, Math.round(bClamped * (NR - 1))));
        const lv = Math.min(LEVELS - 1, (bClamped * (LEVELS - 0.001)) | 0);

        ctx.drawImage(
          atlas,
          ci * cwd, lv * chd, cwd, chd,
          x * cwd, y * chd, cwd, chd
        );
      }
    }
  }

  function loop(now){
    raf = 0;
    if (document.hidden) return;
    const moving = step(now);
    if (dirty || (moving && (now - lastDraw >= 16))){
      dirty = false;
      lastDraw = now;
      render(now);
    }
    if (moving){
      raf = requestAnimationFrame(loop);
    }
  }

  function kick(){
    if (!raf && !document.hidden){
      lastTick = 0;
      raf = requestAnimationFrame(loop);
    }
  }

  window.addEventListener('pointermove', (e) => {
    const cx = (W || innerWidth) * 0.50;
    const cy = (H || innerHeight) * 0.50;
    tgx = clamp((e.clientX - cx) / ((W || innerWidth) * 0.46), -1, 1);
    tgy = clamp((e.clientY - cy) / ((H || innerHeight) * 0.44), -1, 1);
    kick();
  }, { passive: true });

  document.addEventListener('visibilitychange', () => { if (!document.hidden){ dirty = true; kick(); } });
  window.addEventListener('resize', () => { fit(); render(performance.now()); kick(); });

  window.SiteEye = {
    setScroll(openVal){
      targetOpen = clamp(openVal, 0, 1);
      dirty = true;
      kick();
    },
    triggerBlink(){
      blinkAt = performance.now();
      kick();
    }
  };

  fit();
  render(performance.now());
})();
