/* 1:1 KernelSU + Miuix 0.9.5-rc06 physics, jiggle, glass refraction, morphing popups, and overscroll engine */
(function () {
  const root = document.documentElement;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const haptics = (ms = 8) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (_) {} };

  /* MiuixEasing.kt: folmeSpring(damping, response) -> { k, zeta } */
  function folme(damping, response) {
    const omega = (2 * Math.PI) / Math.max(0.01, response);
    return { k: omega * omega, z: damping };
  }

  /* Unified spring animation pool so idle CPU usage is 0% */
  const activeJobs = new Set();
  let poolRaf = 0, poolLast = 0;
  function tickPool(now) {
    const dt = Math.min(0.032, Math.max(0.001, (now - poolLast) / 1000));
    poolLast = now;
    for (const job of [...activeJobs]) {
      if (!job(dt, now)) activeJobs.delete(job);
    }
    poolRaf = activeJobs.size ? requestAnimationFrame(tickPool) : 0;
  }
  function addJob(fn) {
    activeJobs.add(fn);
    if (!poolRaf) {
      poolLast = performance.now();
      poolRaf = requestAnimationFrame(tickPool);
    }
  }
  function stepSpring(s, dt) {
    if (reducedMotion()) { s.v = s.t; s.d = 0; return false; }
    const steps = 4, sub = dt / steps, sk = 2 * s.z * Math.sqrt(s.k);
    for (let i = 0; i < steps; i++) {
      s.d += (-s.k * (s.v - s.t) - sk * s.d) * sub;
      s.v += s.d * sub;
    }
    const eps = s.eps || 0.001;
    if (Math.abs(s.v - s.t) <= eps && Math.abs(s.d) <= eps * 10) {
      s.v = s.t;
      s.d = 0;
      return false;
    }
    return true;
  }
  const makeSpring = (v, spec, eps = 0.001) => ({ v, t: v, d: 0, k: spec.k, z: spec.z, eps });

  /* =========================================================================
     1. Kyant SDF Capsule Displacement Maps for Glass Surfaces
     ========================================================================= */
  const svgHost = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svgHost.setAttribute('style', 'position:absolute;width:0;height:0;pointer-events:none');
  svgHost.setAttribute('aria-hidden', 'true');
  document.body.appendChild(svgHost);

  function buildDisplacementMap(w, h, height, depth, rad = h / 2) {
    if (!w || !h) return '';
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d'), img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
        const ax = Math.abs(px) - (w / 2 - rad), ay = Math.abs(py) - (h / 2 - rad);
        const qx = Math.max(ax, 0), qy = Math.max(ay, 0), i = (y * w + x) * 4;
        const sd = Math.min(Math.hypot(qx, qy) + Math.min(Math.max(ax, ay), 0) - rad, 0);
        let dx = 0, dy = 0;
        if (-sd < height) {
          const t = 1 + sd / height;
          const m = 1 - Math.sqrt(Math.max(0, 1 - t * t));
          const cl = Math.hypot(px, py) || 1, corner = qx || qy;
          const nx = Math.sign(px) * (corner ? qx : +(ax > ay));
          const ny = Math.sign(py) * (corner ? qy : +(ay >= ax));
          const l = Math.hypot(nx, ny) || 1;
          const gx = nx / l + depth * px / cl, gy = ny / l + depth * py / cl;
          const n = Math.hypot(gx, gy) || 1;
          dx = -m * gx / n; dy = -m * gy / n;
        }
        img.data.set([128 + 127 * dx, 128 + 127 * dy, 128, 255], i);
      }
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL();
  }

  function applyGlassFilter(el, rad) {
    if (!el || root.classList.contains('m-no-blur')) {
      if (el) { el.style.backdropFilter = ''; el.style.webkitBackdropFilter = ''; }
      return;
    }
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (!w || !h) return;
    const id = 'lg-f-' + (el.id || 'panel');
    let s = document.getElementById(id + '-svg');
    if (!s) {
      s = svgHost.cloneNode(false);
      s.id = id + '-svg';
      document.body.appendChild(s);
    }
    s.innerHTML = `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage href="${buildDisplacementMap(w, h, 20, 0, rad)}" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="28" xChannelSelector="R" yChannelSelector="G"/></filter>`;
    const bf = `blur(24px) saturate(var(--g-sat)) url(#${id})`;
    el.style.webkitBackdropFilter = bf;
    el.style.backdropFilter = bf;
  }

  /* =========================================================================
     2. Bottom Bar: Dual Mode ('default' GlassNavigationBar & 'ios' FloatingBottomBar)
     ========================================================================= */
  const nav = document.querySelector('.m-glass-nav');
  if (nav) {
    const btns = [...nav.querySelectorAll('.m-nav-item')], N = btns.length;
    const mk = c => { const d = document.createElement('div'); d.className = c; return d; };
    const base = mk('lg-base');
    const navInd = mk('lg-nav-ind');
    const items = mk('lg-row lg-items');
    const tint = mk('lg-row lg-tint');
    const pill = mk('lg-pill');
    items.append(...btns);
    tint.setAttribute('aria-hidden', 'true');
    tint.inert = true;
    nav.append(base, navInd, items, tint, pill);

    const activeIdx = () => Math.max(0, btns.findIndex(b => b.classList.contains('active')));
    const copyTint = () => { tint.innerHTML = items.innerHTML.replace(/ (id|onclick)="[^"]*"/g, ''); };

    // iOS DampedDragAnimation state
    const iosVal = makeSpring(activeIdx(), { k: 1000, z: 1 }, 0.001);
    const iosSx = makeSpring(1, { k: 250, z: 0.6 }, 0.001);
    const iosSy = makeSpring(1, { k: 250, z: 0.7 }, 0.001);
    const iosPr = makeSpring(0, { k: 1000, z: 1 }, 0.001);
    const iosVel = makeSpring(0, { k: 300, z: 0.5 }, 0.01);
    const iosOff = makeSpring(0, { k: 300, z: 1 }, 0.1);
    const iosAll = [iosVal, iosSx, iosSy, iosPr, iosVel, iosOff];

    // Default GlassNavigationBar dual-edge stretching state
    const NAV_IND_SPEC = folme(0.7, 0.4);
    const NAV_TRAIL_SPEC = folme(0.75, 0.5);
    const PRESS_DOWN_SPEC = folme(0.99, 0.15);
    const PRESS_UP_SPEC = folme(0.99, 0.30);
    const defLeft = makeSpring(0, NAV_IND_SPEC, 0.2);
    const defRight = makeSpring(0, NAV_IND_SPEC, 0.2);
    const defScale = makeSpring(1, PRESS_UP_SPEC, 0.001);
    let defInit = false, drag = false, lastX = 0, lens = null, lastTargetIdx = activeIdx();

    const isIosBar = () => root.dataset.bar === 'ios';
    const setIosPress = on => { iosSx.t = iosSy.t = on ? 78 / 56 : 1; iosPr.t = on ? 1 : 0; };

    function setDefTargets(idx, immediate = false) {
      const W = nav.offsetWidth;
      if (!W) return;
      const padH = 8, overhang = 5;
      const slot = Math.max(0, (W - padH * 2) / N);
      const tL = padH - overhang + idx * slot;
      const tR = padH + overhang + (idx + 1) * slot;
      if (immediate || !defInit) {
        defLeft.v = defLeft.t = tL; defLeft.d = 0;
        defRight.v = defRight.t = tR; defRight.d = 0;
        defInit = true;
      } else {
        const movingRight = tL > defLeft.v;
        defLeft.k = (movingRight ? NAV_TRAIL_SPEC : NAV_IND_SPEC).k;
        defLeft.z = (movingRight ? NAV_TRAIL_SPEC : NAV_IND_SPEC).z;
        defRight.k = (movingRight ? NAV_IND_SPEC : NAV_TRAIL_SPEC).k;
        defRight.z = (movingRight ? NAV_IND_SPEC : NAV_TRAIL_SPEC).z;
        defLeft.t = tL;
        defRight.t = tR;
      }
    }

    function paintBar() {
      const W = nav.offsetWidth;
      if (!W) return;
      const blurOff = root.classList.contains('m-no-blur');
      if (isIosBar()) {
        navInd.style.display = 'none';
        pill.style.display = '';
        tint.style.display = '';
        const w = (W - 8) / N, p = clamp(iosPr.v, 0, 1), v = iosVel.v / 10;
        const a = iosSx.v / (1 - clamp(v * 0.75, -0.2, 0.2));
        const b = iosSy.v * (1 - clamp(v * 0.25, -0.2, 0.2));
        const cx = 4 + (iosVal.v + 0.5) * w, l = cx - w * a / 2, r = cx + w * a / 2;
        const f = clamp(iosOff.v / W, -1, 1);
        nav.style.transform = `translateX(${4 * Math.sign(f) * (1 - (1 - Math.abs(f)) ** 2)}px) scale(${1 + 16 / W * p})`;
        pill.style.width = w + 'px';
        pill.style.transform = `translateX(${iosVal.v * w}px) scale(${a}, ${b})`;
        const clip = `inset(${32 - 28 * b}px ${W - r}px ${32 - 28 * b}px ${l}px round 999px)`;
        const mask = `linear-gradient(90deg, #000 ${l}px, #0000 ${l}px, #0000 ${r}px, #000 ${r}px)`;
        tint.style.webkitClipPath = clip;
        tint.style.clipPath = clip;
        items.style.webkitMaskImage = mask;
        items.style.maskImage = mask;
        tint.style.setProperty('--s', 1 + 0.2 * p);
        nav.style.setProperty('--p', p);
        nav.style.setProperty('--hx', cx + 'px');
        pill.style.webkitBackdropFilter = !blurOff && p > 0.01 ? 'url(#lg-pill)' : 'none';
        pill.style.backdropFilter = !blurOff && p > 0.01 ? 'url(#lg-pill)' : 'none';
        if (lens) lens.forEach((m, i) => m.setAttribute('scale', 28 * p * (1.15 - 0.15 * i)));
      } else {
        pill.style.display = 'none';
        tint.style.display = 'none';
        navInd.style.display = '';
        nav.style.transform = '';
        items.style.webkitMaskImage = '';
        items.style.maskImage = '';
        if (!defInit) setDefTargets(activeIdx(), true);
        const l = defLeft.v, r = Math.max(l + 12, defRight.v);
        navInd.style.left = l + 'px';
        navInd.style.width = (r - l) + 'px';
        navInd.style.transform = `scale(${defScale.v})`;
      }
    }

    let barJobActive = false;
    function kickBar() {
      if (barJobActive) return;
      barJobActive = true;
      addJob(dt => {
        let busy = drag;
        if (isIosBar()) {
          iosVel.t = iosVal.d / Math.max(1, N - 1);
          for (const s of iosAll) if (stepSpring(s, dt)) busy = true;
          if (!drag && iosPr.t && Math.abs(iosVal.v - iosVal.t) < 0.05) setIosPress(false);
        } else {
          if (stepSpring(defLeft, dt)) busy = true;
          if (stepSpring(defRight, dt)) busy = true;
          if (stepSpring(defScale, dt)) busy = true;
        }
        paintBar();
        if (!busy) barJobActive = false;
        return busy;
      });
    }

    function buildBarFilters() {
      const W = nav.offsetWidth, w = Math.round((W - 8) / N);
      if (!W || !w) return;
      const open = (id, fw, fh) => `<filter id="${id}" x="0" y="0" width="${fw}" height="${fh}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">`;
      const image = (href, fw, fh) => `<feImage href="${href}" x="0" y="0" width="${fw}" height="${fh}" preserveAspectRatio="none" result="m"/>`;
      const disp = (src, out) => `<feDisplacementMap in="${src}" in2="m" scale="0" xChannelSelector="R" yChannelSelector="G" result="${out}"/>`;
      const only = (src, row, out) => `<feColorMatrix in="${src}" values="${[0, 1, 2].map(r => [0, 1, 2].map(c => +(r === row && c === row)).join(' ') + ' 0 0').join(' ')} 0 0 0 1 0" result="${out}"/>`;
      svgHost.innerHTML =
        open('lg-bar', W, 64) +
        image(buildDisplacementMap(W, 64, 24, 0), W, 64) + '<feDisplacementMap in="SourceGraphic" in2="m" scale="36" xChannelSelector="R" yChannelSelector="G"/></filter>' +
        open('lg-pill', w, 56) + image(buildDisplacementMap(w, 56, 10, 1), w, 56) +
        [0, 1, 2].map(i => disp('SourceGraphic', 'd' + i) + only('d' + i, i, 'c' + i)).join('') +
        '<feBlend in="c0" in2="c1" mode="screen" result="rg"/><feBlend in="rg" in2="c2" mode="screen"/></filter>';
      lens = [...svgHost.querySelectorAll('#lg-pill feDisplacementMap')];
      if (!isIosBar()) setDefTargets(activeIdx(), true);
      paintBar();
    }

    const indexAt = x => {
      const r = nav.getBoundingClientRect();
      return clamp(Math.floor(((x - r.left) / Math.max(1, r.width)) * N), 0, N - 1);
    };

    nav.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      drag = true; lastX = e.clientX;
      try { nav.setPointerCapture(e.pointerId); } catch (_) {}
      const idx = indexAt(e.clientX);
      lastTargetIdx = idx;
      if (isIosBar()) {
        iosVal.t = idx;
        if (!root.classList.contains('m-no-blur')) setIosPress(true);
      } else {
        navInd.classList.add('pressed');
        defScale.k = PRESS_DOWN_SPEC.k; defScale.z = PRESS_DOWN_SPEC.z;
        defScale.t = Math.max((48 - 10) / 48, 0.9);
        setDefTargets(idx, false);
      }
      kickBar();
    });

    nav.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - lastX, w = nav.getBoundingClientRect().width / N;
      lastX = e.clientX;
      if (isIosBar()) {
        iosVal.t = clamp(iosVal.t + dx / w, 0, N - 1);
        iosOff.t += dx; iosOff.v = iosOff.t;
      } else {
        const idx = indexAt(e.clientX);
        if (idx !== lastTargetIdx) {
          lastTargetIdx = idx;
          setDefTargets(idx, false);
          haptics(5);
        }
      }
      kickBar();
    });

    const endBar = select => () => {
      if (!drag) return;
      drag = false;
      if (isIosBar()) {
        iosOff.t = 0;
        const i = select ? Math.round(iosVal.t) : activeIdx();
        iosVal.t = i;
        if (select && btns[i]) btns[i].click();
      } else {
        navInd.classList.remove('pressed');
        defScale.k = PRESS_UP_SPEC.k; defScale.z = PRESS_UP_SPEC.z;
        defScale.t = 1;
        const i = select ? lastTargetIdx : activeIdx();
        setDefTargets(i, false);
        if (select && btns[i]) btns[i].click();
      }
      kickBar();
    };
    nav.addEventListener('pointerup', endBar(true));
    nav.addEventListener('pointercancel', endBar(false));

    new MutationObserver(() => {
      copyTint();
      const act = activeIdx();
      if (!drag) {
        if (iosVal.t !== act) {
          iosVal.t = act;
          if (isIosBar() && !root.classList.contains('m-no-blur')) setIosPress(true);
        }
        setDefTargets(act, false);
      }
      kickBar();
    }).observe(items, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

    new MutationObserver(() => {
      if (root.classList.contains('m-no-blur')) setIosPress(false);
      setDefTargets(activeIdx(), true);
      paintBar();
    }).observe(root, { attributes: true, attributeFilter: ['class', 'data-bar'] });

    new ResizeObserver(buildBarFilters).observe(nav);
    copyTint();
    buildBarFilters();
  }

  /* =========================================================================
     3. Miuix PressFeedback (Tilt 8deg, Sink 0.94, glassPress) & MiuixIndication
     ========================================================================= */
  const TILT_SPEC = { k: 400, z: 0.6 };
  const SINK_SPEC = { k: 600, z: 0.8 };
  const GP_DOWN = folme(0.99, 0.15);
  const GP_UP = folme(0.99, 0.30);
  const pressState = new WeakMap();

  function getPressState(el) {
    let st = pressState.get(el);
    if (!st) {
      st = {
        rx: makeSpring(0, TILT_SPEC, 0.05),
        ry: makeSpring(0, TILT_SPEC, 0.05),
        sc: makeSpring(1, SINK_SPEC, 0.001),
        ox: 50, oy: 50, persp: 1000, running: false
      };
      pressState.set(el, st);
    }
    return st;
  }

  function runPressAnim(el) {
    const st = getPressState(el);
    if (st.running) return;
    st.running = true;
    addJob(dt => {
      const b1 = stepSpring(st.rx, dt);
      const b2 = stepSpring(st.ry, dt);
      const b3 = stepSpring(st.sc, dt);
      if (el.matches('.m-status-card')) {
        el.style.transformOrigin = `${st.ox}% ${st.oy}%`;
        el.style.transform = (Math.abs(st.rx.v) < 0.02 && Math.abs(st.ry.v) < 0.02 && st.rx.t === 0 && st.ry.t === 0)
          ? ''
          : `perspective(${st.persp}px) rotateX(${st.rx.v.toFixed(2)}deg) rotateY(${st.ry.v.toFixed(2)}deg)`;
      } else {
        el.style.transform = (Math.abs(st.sc.v - 1) < 0.0005 && st.sc.t === 1)
          ? ''
          : `scale(${st.sc.v.toFixed(4)})`;
      }
      if (!b1 && !b2 && !b3) { st.running = false; return false; }
      return true;
    });
  }

  let heldEl = null, heldIndEl = null, indTimer = 0;
  function releasePress() {
    if (heldEl) {
      const st = getPressState(heldEl);
      if (heldEl.matches('.m-status-card')) {
        st.rx.t = 0; st.ry.t = 0;
      } else if (heldEl.matches('.m-icon-btn, .m-btn, .m-search-close, .m-seg button')) {
        st.sc.k = GP_UP.k; st.sc.z = GP_UP.z;
        st.sc.t = 1;
      } else {
        st.sc.k = SINK_SPEC.k; st.sc.z = SINK_SPEC.z;
        st.sc.t = 1;
      }
      runPressAnim(heldEl);
      heldEl = null;
    }
    if (heldIndEl) {
      const target = heldIndEl;
      heldIndEl = null;
      clearTimeout(indTimer);
      indTimer = setTimeout(() => target.classList.remove('is-pressed'), 100);
    }
  }

  addEventListener('pointerdown', e => {
    const ind = e.target.closest('.m-indication, .m-dd-item');
    if (ind && !e.target.closest('.q') && !e.target.closest('.m-switch')) {
      clearTimeout(indTimer);
      ind.classList.add('is-pressed');
      heldIndEl = ind;
    }
    if (e.target.closest('.q') || e.target.closest('.m-switch') || e.target.closest('.m-slider-wrap')) return;
    const el = e.target.closest('.m-status-card, .m-stat-box, .m-notice, .m-info-card, #appList .m-card, .m-icon-btn, .m-btn, .m-search-close, .m-seg button');
    if (!el) return;
    heldEl = el;
    const r = el.getBoundingClientRect();
    const st = getPressState(el);
    const sizeRatio = Math.max(1, Math.max(r.width, r.height) / 160);
    const strength = 2 / (1 + sizeRatio);
    if (el.matches('.m-status-card')) {
      const leftHalf = e.clientX < r.left + r.width / 2;
      const topHalf = e.clientY < r.top + r.height / 2;
      st.ox = leftHalf ? 100 : 0;
      st.oy = topHalf ? 100 : 0;
      st.persp = Math.round(12 * (window.devicePixelRatio || 2) * sizeRatio * 12);
      st.rx.t = (topHalf ? 8 : -8) * strength;
      st.ry.t = (leftHalf ? -8 : 8) * strength;
    } else if (el.matches('.m-icon-btn, .m-btn, .m-search-close, .m-seg button')) {
      const shorter = Math.min(r.width, r.height);
      const targetScale = shorter > 0 ? Math.max((shorter - 10) / shorter, 0.90) : 0.94;
      st.sc.k = GP_DOWN.k; st.sc.z = GP_DOWN.z;
      st.sc.t = targetScale;
    } else {
      st.sc.k = SINK_SPEC.k; st.sc.z = SINK_SPEC.z;
      st.sc.t = 1 + (0.94 - 1) * strength;
    }
    runPressAnim(el);
  }, { passive: true });
  addEventListener('pointerup', releasePress, { passive: true });
  addEventListener('pointercancel', releasePress, { passive: true });
  addEventListener('scroll', releasePress, { passive: true });

  /* =========================================================================
     4. Segmented Control Spring Thumb (GlassMotion.default 0.95, 0.35s)
     ========================================================================= */
  const SEG_SPEC = folme(0.95, 0.35);
  const segSpring = makeSpring(0, SEG_SPEC, 0.002);
  let segRunning = false;
  function setSegIndex(idx, immediate = false) {
    const thumb = document.getElementById('thumb');
    if (!thumb) return;
    if (idx < 0) { thumb.style.opacity = '0'; return; }
    thumb.style.opacity = '1';
    if (immediate || reducedMotion()) {
      segSpring.v = segSpring.t = idx; segSpring.d = 0;
      thumb.style.transform = `translateX(${idx * 100}%)`;
      return;
    }
    segSpring.t = idx;
    if (segRunning) return;
    segRunning = true;
    addJob(dt => {
      const busy = stepSpring(segSpring, dt);
      thumb.style.transform = `translateX(${(segSpring.v * 100).toFixed(2)}%)`;
      if (!busy) { segRunning = false; return false; }
      return true;
    });
  }

  /* =========================================================================
     5. Miuix Draggable + Spring Switch (Switch.kt) & Slider (Slider.kt)
     ========================================================================= */
  const SW_POS_SPEC = folme(0.6, 0.346);
  const SW_SCALE_SPEC = { k: 987, z: 0.6 };

  function attachSwitch(rowOrSwitch, getChecked, onToggle) {
    const sw = rowOrSwitch.classList.contains('m-switch') ? rowOrSwitch : rowOrSwitch.querySelector('.m-switch');
    if (!sw || sw._miuixBound) return;
    sw._miuixBound = true;
    const thumb = sw.querySelector('.m-slider, .m-switch-thumb');
    if (!thumb) return;
    const pos = makeSpring(getChecked() ? 1 : 0, SW_POS_SPEC, 0.001);
    const sc = makeSpring(1, SW_SCALE_SPEC, 0.001);
    let dragging = false, startX = 0, startPos = 0, curPos = 0, moved = false, running = false, lastHap = null;
    const render = () => {
      thumb.style.transform = `translateX(${(pos.v * 21).toFixed(2)}px) scale(${sc.v.toFixed(3)})`;
    };
    const kick = () => {
      if (running) return;
      running = true;
      addJob(dt => {
        let b = false;
        if (!dragging) b = stepSpring(pos, dt) || b;
        b = stepSpring(sc, dt) || b;
        render();
        if (!b && !dragging) { running = false; return false; }
        return true;
      });
    };
    sw._sync = immediate => {
      const target = getChecked() ? 1 : 0;
      if (immediate) { pos.v = pos.t = target; pos.d = 0; render(); }
      else { pos.t = target; kick(); }
    };
    sw._sync(true);

    sw.addEventListener('pointerdown', e => {
      e.stopPropagation();
      dragging = true; moved = false; startX = e.clientX;
      startPos = pos.v; curPos = startPos; lastHap = null;
      sc.t = 1.127;
      try { sw.setPointerCapture(e.pointerId); } catch (_) {}
      kick();
    });
    sw.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 3) moved = true;
      curPos = clamp(startPos + dx / 21, 0, 1);
      pos.v = pos.t = curPos;
      if ((curPos === 0 || curPos === 1) && lastHap !== curPos) {
        lastHap = curPos;
        haptics(6);
      }
      render();
    });
    const finish = ok => e => {
      if (!dragging) return;
      e.stopPropagation();
      dragging = false;
      sc.t = 1;
      const wasChecked = Boolean(getChecked());
      const next = moved ? (curPos >= 0.5) : !wasChecked;
      if (ok && next !== wasChecked) {
        onToggle(next);
      } else if (ok && !moved) {
        onToggle(!wasChecked);
      }
      pos.t = getChecked() ? 1 : 0;
      kick();
    };
    sw.addEventListener('pointerup', finish(true));
    sw.addEventListener('pointercancel', finish(false));
    sw.addEventListener('click', e => e.stopPropagation());
  }

  function syncSwitches(immediate = false) {
    document.querySelectorAll('.m-switch').forEach(sw => {
      if (sw._sync) sw._sync(immediate);
    });
  }

  function attachSlider(wrap, opts) {
    const { min, max, keyPoints, magnet, getValue, onInput, onCommit } = opts;
    const fill = wrap.querySelector('.m-slider-fill');
    const thumb = wrap.querySelector('.m-slider-thumb');
    const dots = [...wrap.querySelectorAll('.m-slider-dot')];
    const span = max - min;
    const frac = makeSpring((getValue() - min) / span, folme(1, 0.25), 0.0005);
    const thScale = makeSpring(1, SW_SCALE_SPEC, 0.001);
    let dragging = false, running = false, lastMagnet = null;

    function resolve(f) {
      let best = f;
      if (keyPoints) {
        for (const kp of keyPoints) {
          const kf = (kp - min) / span;
          if (Math.abs(f - kf) <= magnet / span) { best = kf; break; }
        }
      }
      return clamp(best, 0, 1);
    }

    function render() {
      const f = clamp(frac.v, 0, 1);
      const pct = (f * 100).toFixed(2) + '%';
      const w = wrap.offsetWidth || 260;
      const thumbX = 14 + f * Math.max(0, w - 28);
      if (fill) fill.style.width = `${Math.max(28, thumbX + 14)}px`;
      if (thumb) {
        thumb.style.left = `${thumbX}px`;
        thumb.style.transform = `translateX(-50%) scale(${thScale.v.toFixed(3)})`;
      }
      dots.forEach(d => {
        const df = Number(d.dataset.f);
        d.classList.toggle('active', df <= f + 0.001);
      });
    }

    function kick() {
      if (running) return;
      running = true;
      addJob(dt => {
        let b = false;
        if (!dragging) b = stepSpring(frac, dt) || b;
        b = stepSpring(thScale, dt) || b;
        render();
        if (!b && !dragging) { running = false; return false; }
        return true;
      });
    }

    function updateFromX(clientX) {
      const r = wrap.getBoundingClientRect();
      const raw = clamp((clientX - r.left - 14) / Math.max(1, r.width - 28), 0, 1);
      const snapped = resolve(raw);
      frac.v = frac.t = snapped;
      const val = min + snapped * span;
      if (keyPoints) {
        const hit = keyPoints.find(kp => Math.abs(val - kp) < 0.001);
        if (hit !== undefined && lastMagnet !== hit) { lastMagnet = hit; haptics(6); }
        else if (hit === undefined) lastMagnet = null;
      }
      render();
      onInput(val);
    }

    wrap.addEventListener('pointerdown', e => {
      dragging = true; thScale.t = 1.127;
      try { wrap.setPointerCapture(e.pointerId); } catch (_) {}
      updateFromX(e.clientX);
      kick();
    });
    wrap.addEventListener('pointermove', e => {
      if (dragging) updateFromX(e.clientX);
    });
    const end = () => {
      if (!dragging) return;
      dragging = false; thScale.t = 1;
      onCommit(min + clamp(frac.v, 0, 1) * span);
      kick();
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
    wrap._sync = v => { frac.t = clamp((v - min) / span, 0, 1); kick(); };
    new ResizeObserver(render).observe(wrap);
    render();
  }

  /* =========================================================================
     6. Morphing Popups (GlassTransformPopup & GlassDropdownPopup) & GlassDialog
     ========================================================================= */
  const ddBg = document.getElementById('ddBg');
  const ddMenu = document.getElementById('ddMenu');
  let popupAnimId = 0, popupCloseFn = null;

  function placePopupRect(anchorRect, endW, endH, margin = 12) {
    const vw = window.innerWidth, vh = window.innerHeight;
    const scale = parseFloat(getComputedStyle(root).getPropertyValue('--m-scale')) || 1;
    const maxBottom = vh - margin - (parseFloat(getComputedStyle(root).getPropertyValue('--m-inset-bot')) || 0);
    const left = clamp(anchorRect.right - endW, margin, vw - endW - margin);
    const alignTop = anchorRect.bottom + 4 + endH <= maxBottom || (maxBottom - anchorRect.bottom) >= (anchorRect.top - margin);
    const top = alignTop
      ? clamp(anchorRect.bottom + 4, margin, maxBottom - endH)
      : clamp(anchorRect.top - endH - 4, margin, maxBottom - endH);
    return { left, top, alignTop, scale };
  }

  function openMenuInternal(anchorEl, html, mode, onPick) {
    if (!ddBg || !ddMenu) return;
    popupAnimId++;
    const myId = popupAnimId;
    ddMenu.innerHTML = html;
    ddMenu.style.cssText = 'visibility:hidden;left:0;top:0;width:auto;height:auto;transform:none;filter:none;opacity:1;';
    ddBg.classList.add('open');

    const endW = clamp(ddMenu.offsetWidth, 200, 288);
    const endH = Math.min(ddMenu.offsetHeight || 180, 416);
    const anchorRect = anchorEl.getBoundingClientRect();
    const { left, top, alignTop } = placePopupRect(anchorRect, endW, endH);
    const endRight = left + endW;
    const endBottom = top + endH;

    ddMenu.style.visibility = '';
    applyGlassFilter(ddMenu, 24);

    if (reducedMotion()) {
      ddMenu.style.left = left + 'px';
      ddMenu.style.top = top + 'px';
      ddMenu.style.width = endW + 'px';
      ddMenu.style.height = endH + 'px';
      ddMenu.style.borderRadius = '24px';
    } else if (mode === 'transform') {
      /* GlassTransformPopup: morph directly from anchor button circle */
      const morphSpec = folme(0.82, 0.33);
      const prog = makeSpring(0, morphSpec, 0.001);
      prog.t = 1;
      let start = performance.now();
      addJob(dt => {
        if (popupAnimId !== myId) return false;
        const busy = stepSpring(prog, dt);
        const t = Math.max(0, prog.v);
        const fade = clamp((performance.now() - start) / 200, 0, 1);
        const curW = lerp(anchorRect.width, endW, t);
        const curH = lerp(anchorRect.height, endH, t);
        const curL = lerp(anchorRect.left, left, t);
        const curT = lerp(anchorRect.top, top, t);
        const r = lerp(anchorRect.height / 2, 24, clamp(t, 0, 1));
        ddMenu.style.left = curL.toFixed(1) + 'px';
        ddMenu.style.top = curT.toFixed(1) + 'px';
        ddMenu.style.width = curW.toFixed(1) + 'px';
        ddMenu.style.height = curH.toFixed(1) + 'px';
        ddMenu.style.borderRadius = r.toFixed(1) + 'px';
        ddMenu.style.opacity = fade.toFixed(3);
        if (!busy) {
          ddMenu.style.width = endW + 'px';
          ddMenu.style.height = '';
          ddMenu.style.maxHeight = '416px';
          return false;
        }
        return true;
      });
    } else {
      /* GlassDropdownPopup: asymmetric arcBounds(0.8, 0.35) + arcPosition(0.8, 0.22), wide-and-flat first */
      const sizeS = makeSpring(0, folme(0.8, 0.35), 0.001); sizeS.t = 1;
      const posS = makeSpring(0, folme(0.8, 0.22), 0.001); posS.t = 1;
      const endRatio = endW > 0 ? endH / endW : 1;
      const start = performance.now();
      addJob(dt => {
        if (popupAnimId !== myId) return false;
        const b1 = stepSpring(sizeS, dt);
        const b2 = stepSpring(posS, dt);
        const t = Math.max(0, sizeS.v), pt = Math.max(0, posS.v);
        const fade = clamp((performance.now() - start) / 50, 0, 1);
        const w = endW * (0.69 + 0.31 * t);
        const ratio = 0.2 + (endRatio - 0.2) * t;
        const h = w * ratio;
        const curL = endRight - w;
        const pivotY = alignTop ? 0 : 1;
        const curT = top + (endH - h) * pivotY;
        const r = lerp(12, 24, clamp(t, 0, 1));
        ddMenu.style.left = curL.toFixed(1) + 'px';
        ddMenu.style.top = curT.toFixed(1) + 'px';
        ddMenu.style.width = w.toFixed(1) + 'px';
        ddMenu.style.height = h.toFixed(1) + 'px';
        ddMenu.style.borderRadius = r.toFixed(1) + 'px';
        ddMenu.style.opacity = t < 0.1 ? '0' : fade.toFixed(3);
        if (!b1 && !b2) {
          ddMenu.style.width = endW + 'px';
          ddMenu.style.height = '';
          ddMenu.style.maxHeight = '416px';
          return false;
        }
        return true;
      });
    }

    popupCloseFn = () => {
      if (!ddBg.classList.contains('open')) return;
      popupAnimId++;
      const myCloseId = popupAnimId;
      if (reducedMotion()) { ddBg.classList.remove('open'); return; }
      const exitSpec = mode === 'transform' ? folme(0.82, 0.22) : folme(0.8, 0.22);
      const prog = makeSpring(1, exitSpec, 0.002); prog.t = 0;
      const start = performance.now();
      const dur = mode === 'transform' ? 150 : 200;
      addJob(dt => {
        if (popupAnimId !== myCloseId) return false;
        const busy = stepSpring(prog, dt);
        const elapsed = performance.now() - start;
        const fade = clamp(1 - elapsed / dur, 0, 1);
        const t = clamp(prog.v, 0, 1);
        if (mode === 'transform') {
          ddMenu.style.left = lerp(anchorRect.left, left, t).toFixed(1) + 'px';
          ddMenu.style.top = lerp(anchorRect.top, top, t).toFixed(1) + 'px';
          ddMenu.style.width = lerp(anchorRect.width, endW, t).toFixed(1) + 'px';
          ddMenu.style.height = lerp(anchorRect.height, endH, t).toFixed(1) + 'px';
          ddMenu.style.borderRadius = lerp(anchorRect.height / 2, 24, t).toFixed(1) + 'px';
        } else {
          const w = endW * (0.69 + 0.31 * t);
          const h = w * (0.2 + ((endH / endW) - 0.2) * t);
          ddMenu.style.left = (endRight - w).toFixed(1) + 'px';
          ddMenu.style.top = (top + (endH - h) * (alignTop ? 0 : 1)).toFixed(1) + 'px';
          ddMenu.style.width = w.toFixed(1) + 'px';
          ddMenu.style.height = h.toFixed(1) + 'px';
          ddMenu.style.filter = `blur(${((1 - fade) * 14).toFixed(1)}px)`;
        }
        ddMenu.style.opacity = fade.toFixed(3);
        if (fade <= 0 || !busy) {
          ddBg.classList.remove('open');
          ddMenu.style.filter = '';
          return false;
        }
        return true;
      });
    };

    ddMenu.onclick = e => {
      const item = e.target.closest('[data-v]');
      if (!item) return;
      haptics(6);
      closePopup();
      onPick(item.dataset.v, item);
    };
  }

  function closePopup() {
    if (popupCloseFn) { const fn = popupCloseFn; popupCloseFn = null; fn(); }
    else if (ddBg) ddBg.classList.remove('open');
  }

  /* GlassDialog motion (DialogMotion.Glass: dialogEnter 0.95/0.35, dialogExit 0.95/0.15) */
  const modalBg = document.getElementById('modalBg');
  const modalBox = modalBg ? modalBg.querySelector('.m-dialog') : null;
  let dlgAnimId = 0;

  function openDialog() {
    if (!modalBg || !modalBox) return;
    dlgAnimId++;
    const myId = dlgAnimId;
    modalBg.classList.add('open');
    applyGlassFilter(modalBox, 32);
    const wide = window.innerWidth >= 840 && window.innerHeight >= 480;
    if (reducedMotion()) {
      modalBg.style.opacity = '1';
      modalBox.style.transform = '';
      modalBox.style.opacity = '1';
      return;
    }
    const p = makeSpring(0, folme(0.95, 0.35), 0.002); p.t = 1;
    addJob(dt => {
      if (dlgAnimId !== myId) return false;
      const busy = stepSpring(p, dt);
      const t = clamp(p.v, 0, 1.05);
      modalBg.style.opacity = clamp(t * 1.3, 0, 1).toFixed(3);
      if (wide) {
        const s = lerp(0.8, 1.0, t);
        modalBox.style.transform = `scale(${s.toFixed(4)})`;
        modalBox.style.opacity = clamp(t * 1.4, 0, 1).toFixed(3);
      } else {
        modalBox.style.transform = `translateY(${((1 - p.v) * 105).toFixed(1)}%)`;
        modalBox.style.opacity = '1';
      }
      if (!busy) { modalBox.style.transform = ''; return false; }
      return true;
    });
  }

  function closeDialog() {
    if (!modalBg || !modalBox || !modalBg.classList.contains('open')) return;
    dlgAnimId++;
    const myId = dlgAnimId;
    const wide = window.innerWidth >= 840 && window.innerHeight >= 480;
    if (reducedMotion()) { modalBg.classList.remove('open'); return; }
    const p = makeSpring(1, folme(0.95, 0.15), 0.004); p.t = 0;
    addJob(dt => {
      if (dlgAnimId !== myId) return false;
      const busy = stepSpring(p, dt);
      const t = clamp(p.v, 0, 1);
      modalBg.style.opacity = t.toFixed(3);
      if (wide) {
        modalBox.style.transform = `scale(${lerp(0.8, 1.0, t).toFixed(4)})`;
        modalBox.style.opacity = t.toFixed(3);
      } else {
        modalBox.style.transform = `translateY(${((1 - t) * 105).toFixed(1)}%)`;
      }
      if (!busy || t <= 0.01) {
        modalBg.classList.remove('open');
        modalBox.style.transform = '';
        modalBox.style.opacity = '';
        return false;
      }
      return true;
    });
  }

  /* =========================================================================
     7. Vertical Overscroll Rubber-band + GlassTopAppBar Title Blur Collapse
     ========================================================================= */
  const pageWrap = document.getElementById('pageWrap');
  let overscrollY = 0, osRunning = false, osStartY = 0, osLastY = 0, osVel = 0, osTouch = false, osDir = 0;
  let osSpring = { v: 0, d: 0 };

  function updateTopBarVisuals() {
    const sy = Math.max(0, window.scrollY);
    const visualOffset = -sy + overscrollY; // negative as scrolled down or pulled up
    const collapse = clamp(sy / 42, 0, 1);
    const band = clamp((-visualOffset) / 48, 0, 1);
    root.style.setProperty('--tb-band', band.toFixed(3));
    root.style.setProperty('--tb-large-a', (1 - collapse).toFixed(3));
    root.style.setProperty('--tb-large-blur', (collapse * 8).toFixed(2) + 'px');
    root.style.setProperty('--tb-large-y', (-collapse * 8 + Math.max(0, overscrollY * 0.12)).toFixed(2) + 'px');
    root.style.setProperty('--tb-compact-a', collapse.toFixed(3));
    root.style.setProperty('--tb-compact-blur', ((1 - collapse) * 8).toFixed(2) + 'px');
    if (pageWrap) {
      pageWrap.style.transform = Math.abs(overscrollY) > 0.2 ? `translateY(${overscrollY.toFixed(2)}px)` : '';
    }
  }

  function dampDist(norm, range) {
    const x = clamp(norm, 0, 1);
    return (x - x * x + (x * x * x) / 3) * range;
  }

  function settleOverscroll() {
    if (osRunning) return;
    osRunning = true;
    const period = Math.abs(osVel) > 5000 ? 0.55 : 0.4;
    const spec = folme(1.0, period);
    osSpring = { v: overscrollY, t: 0, d: clamp(osVel, -1800, 1800), k: spec.k, z: spec.z, eps: 0.3 };
    addJob(dt => {
      if (osTouch) { osRunning = false; return false; }
      const busy = stepSpring(osSpring, dt);
      overscrollY = osSpring.v;
      updateTopBarVisuals();
      if (!busy) { overscrollY = 0; osRunning = false; updateTopBarVisuals(); return false; }
      return true;
    });
  }

  addEventListener('scroll', updateTopBarVisuals, { passive: true });
  addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || root.classList.contains('m-search-open') || document.querySelector('.m-subpage.open')) return;
    osTouch = true; osDir = 0;
    osStartY = osLastY = e.touches[0].clientY;
    osVel = 0;
  }, { passive: true });

  addEventListener('touchmove', e => {
    if (!osTouch || e.touches.length !== 1) return;
    const cy = e.touches[0].clientY;
    const dy = cy - osLastY;
    osLastY = cy;
    osVel = dy * 60;
    const atTop = window.scrollY <= 1;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const atBot = window.scrollY >= maxScroll - 1;
    if (osDir === 0) {
      if (atTop && dy > 2) osDir = 1;
      else if (atBot && dy < -2) osDir = -1;
      else return;
      osStartY = cy;
      haptics(5);
    }
    const delta = cy - osStartY;
    const H = Math.max(400, window.innerHeight);
    if (osDir === 1 && delta > 0) {
      overscrollY = dampDist(delta / H, H * 0.48);
      updateTopBarVisuals();
    } else if (osDir === -1 && delta < 0) {
      overscrollY = -dampDist(-delta / H, H * 0.48);
      updateTopBarVisuals();
    } else {
      overscrollY = 0; osDir = 0; updateTopBarVisuals();
    }
  }, { passive: true });

  const endTouchOS = () => {
    if (!osTouch) return;
    osTouch = false;
    if (Math.abs(overscrollY) > 0.5) settleOverscroll();
  };
  addEventListener('touchend', endTouchOS, { passive: true });
  addEventListener('touchcancel', endTouchOS, { passive: true });
  updateTopBarVisuals();

  window.MiuixMotion = {
    folme,
    makeSpring,
    stepSpring,
    addJob,
    haptics,
    setSegIndex,
    attachSwitch,
    syncSwitches,
    attachSlider,
    openTransformMenu: (anchorEl, html, onPick) => openMenuInternal(anchorEl, html, 'transform', onPick),
    openArcDropdown: (anchorEl, html, onPick) => openMenuInternal(anchorEl, html, 'arc', onPick),
    closePopup,
    openDialog,
    closeDialog,
    updateTopBarVisuals
  };
})();
