/* Self-contained KernelSU ThemeController + Miuix Colors.kt & MonetMapping.kt (zero manager dependency) */
(function () {
  const root = document.documentElement;
  const darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : { matches: false };

  const KEY_COLORS = [
    [0, 'Default', '#3482FF'],
    [0xFFF44336 | 0, 'Red', '#F44336'],
    [0xFFE91E63 | 0, 'Pink', '#E91E63'],
    [0xFF9C27B0 | 0, 'Purple', '#9C27B0'],
    [0xFF673AB7 | 0, 'Deep Purple', '#673AB7'],
    [0xFF3F51B5 | 0, 'Indigo', '#3F51B5'],
    [0xFF2196F3 | 0, 'Blue', '#2196F3'],
    [0xFF00BCD4 | 0, 'Cyan', '#00BCD4'],
    [0xFF009688 | 0, 'Teal', '#009688'],
    [0xFF4FAF50 | 0, 'Green', '#4FAF50'],
    [0xFFFFEB3B | 0, 'Yellow', '#FFEB3B'],
    [0xFFFFC107 | 0, 'Amber', '#FFC107'],
    [0xFFFF9800 | 0, 'Orange', '#FF9800'],
    [0xFF795548 | 0, 'Brown', '#795548'],
    [0xFF607D8F | 0, 'Blue Grey', '#607D8F'],
    [0xFFFF9CA8 | 0, 'Sakura', '#FF9CA8']
  ];

  const PALETTE_STYLES = ['TonalSpot', 'Neutral', 'Vibrant', 'Expressive', 'Monochrome', 'Fidelity'];

  /* sRGB <-> OKLCH perceptual color utilities for tonal palette generation */
  const srgbToLin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const linToSrgb = c => {
    c = Math.max(0, Math.min(1, c));
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  };
  const hexToRgb = hex => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbToHex = (r, g, b) =>
    '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const hexAlpha = (hex, a) => {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  };

  function rgbToOklch(r, g, b) {
    const lr = srgbToLin(r / 255), lg = srgbToLin(g / 255), lb = srgbToLin(b / 255);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    const C = Math.hypot(A, B);
    const H = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
    return [L, C, H];
  }

  function oklchToLinRgb(L, C, H) {
    const hr = (H * Math.PI) / 180;
    const A = C * Math.cos(hr), B = C * Math.sin(hr);
    const l_ = L + 0.3963377774 * A + 0.2158037573 * B;
    const m_ = L - 0.1055613458 * A - 0.0638541728 * B;
    const s_ = L - 0.0894841775 * A - 1.2914855480 * B;
    const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    return [
      +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ];
  }

  function oklchToHex(L, C, H) {
    // Gamut-clamp chroma by binary search so every tone stays inside sRGB without hue drift
    let lo = 0, hi = Math.max(0, C);
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) * 0.5;
      const [r, g, b] = oklchToLinRgb(L, mid, H);
      if (r >= -0.001 && r <= 1.001 && g >= -0.001 && g <= 1.001 && b >= -0.001 && b <= 1.001) lo = mid;
      else hi = mid;
    }
    const [r, g, b] = oklchToLinRgb(L, lo, H);
    return rgbToHex(linToSrgb(r) * 255, linToSrgb(g) * 255, linToSrgb(b) * 255);
  }

  function toneHex(H, C, tone) {
    if (tone <= 0) return '#000000';
    if (tone >= 100) return '#FFFFFF';
    // Material HCT tone (0..100) maps closely to OKLCH L via Y^0.38 perceptual curve
    const y = tone <= 8 ? (tone / 903.3) : Math.pow((tone + 16) / 116, 3);
    const L = Math.cbrt(y);
    // Taper chroma at extreme light/dark tones just like HCT
    const chromaTap = Math.sin(Math.PI * Math.pow(tone / 100, 0.85));
    return oklchToHex(L, C * (0.35 + 0.65 * chromaTap), H);
  }

  function buildPalettes(seedHex, style) {
    const [r, g, b] = hexToRgb(seedHex);
    const [, seedC, H] = rgbToOklch(r, g, b);
    const baseC = Math.max(seedC, 0.08);
    let pH = H, pC = Math.min(0.18, baseC * 0.95);
    let sH = H, sC = Math.min(0.06, baseC * 0.35);
    let tH = (H + 60) % 360, tC = Math.min(0.10, baseC * 0.55);
    let nC = 0.012, nvC = 0.022;

    if (style === 'Neutral') {
      pC = Math.min(0.045, baseC * 0.3); sC = 0.02; tC = 0.035; nC = 0.008; nvC = 0.012;
    } else if (style === 'Vibrant') {
      pC = Math.min(0.24, baseC * 1.2); sH = (H + 18) % 360; sC = 0.08; tH = (H + 45) % 360; tC = 0.12; nC = 0.018; nvC = 0.03;
    } else if (style === 'Expressive') {
      pH = (H + 240) % 360; pC = 0.16; sH = (H + 45) % 360; sC = 0.08; tH = (H + 120) % 360; tC = 0.12; nC = 0.02; nvC = 0.032;
    } else if (style === 'Monochrome') {
      pC = 0; sC = 0; tC = 0; nC = 0; nvC = 0;
    } else if (style === 'Fidelity') {
      pC = Math.min(0.24, seedC); sC = Math.min(0.09, seedC * 0.45); tH = (H + 35) % 360; tC = Math.min(0.13, seedC * 0.65); nC = 0.014; nvC = 0.026;
    }

    const pick = (h, c) => (l, d, dark) => toneHex(h, c, dark ? d : l);
    return {
      p: pick(pH, pC),
      s: pick(sH, sC),
      t: pick(tH, tC),
      n: pick(H, nC),
      nv: pick(H, nvC),
      err: pick(28, 0.19)
    };
  }

  /* Exact Miuix MonetMapping.kt token mapping */
  function computeMonetScheme(seedHex, style, dark, pureBlack) {
    const pal = buildPalettes(seedHex, style);
    const onSurface = pal.n(10, 94, dark);
    const surface = dark && pureBlack ? '#000000' : pal.n(97, 7, dark);
    const background = dark && pureBlack ? '#000000' : pal.n(98, 6, dark);
    const primary = pal.p(42, 78, dark);
    const onPrimary = pal.p(100, 14, dark);
    const surfaceContainer = pal.n(94, 15, dark);
    const surfaceContainerHigh = pal.n(92, 17, dark);
    const surfaceContainerHighest = pal.n(87, 22, dark);
    const onSurfaceVariant = pal.nv(42, 77, dark);
    const disabledFg = pal.n(72, 43, dark);
    const disabledPrimary = pal.n(90, 24, dark);

    return {
      primary,
      onPrimary,
      primaryVariant: pal.p(36, 85, dark),
      onPrimaryVariant: onPrimary,
      error: pal.err(40, 80, dark),
      onError: pal.err(100, 20, dark),
      errorContainer: pal.err(92, 28, dark),
      onErrorContainer: pal.err(15, 94, dark),
      disabledPrimary,
      disabledOnPrimary: disabledFg,
      disabledPrimaryButton: disabledPrimary,
      disabledOnPrimaryButton: disabledFg,
      disabledPrimarySlider: pal.n(83, 32, dark),
      primaryContainer: pal.p(90, 32, dark),
      onPrimaryContainer: pal.p(15, 94, dark),
      secondary: pal.nv(88, 32, dark),
      onSecondary: pal.nv(47, 78, dark),
      secondaryVariant: surfaceContainerHigh,
      onSecondaryVariant: onSurface,
      disabledSecondary: pal.n(91, 21, dark),
      disabledOnSecondary: disabledFg,
      secondaryContainer: pal.n(90, 25, dark),
      onSecondaryContainer: pal.n(68, 50, dark),
      secondaryContainerVariant: pal.s(86, 35, dark),
      onSecondaryContainerVariant: pal.s(25, 90, dark),
      tertiaryContainer: pal.t(91, 29, dark),
      onTertiaryContainer: pal.t(22, 91, dark),
      tertiaryContainerVariant: pal.t(86, 35, dark),
      background,
      onBackground: onSurface,
      onBackgroundVariant: primary,
      surface,
      onSurface,
      surfaceVariant: pal.n(89, 9, dark),
      onSurfaceSecondary: hexAlpha(onSurface, 0.8),
      onSurfaceVariantSummary: hexAlpha(onSurface, 0.65),
      onSurfaceVariantActions: hexAlpha(onSurface, 0.45),
      disabledOnSurface: disabledFg,
      surfaceContainer,
      onSurfaceContainer: onSurface,
      onSurfaceContainerVariant: onSurfaceVariant,
      surfaceContainerHigh,
      onSurfaceContainerHigh: onSurfaceVariant,
      surfaceContainerHighest,
      onSurfaceContainerHighest: onSurface,
      outline: pal.nv(54, 57, dark),
      dividerLine: pal.n(83, 25, dark),
      sliderKeyPoint: hexAlpha(pal.nv(65, 55, dark), 0.3),
      sliderKeyPointForeground: pal.p(70, 62, dark),
      sliderBackground: hexAlpha(onSurface, dark ? 0.15 : 0.06)
    };
  }

  const MONET_VARS = [
    ['--m-primary', 'primary'],
    ['--m-on-primary', 'onPrimary'],
    ['--m-primary-variant', 'primaryVariant'],
    ['--m-on-primary-variant', 'onPrimaryVariant'],
    ['--m-err-fg', 'error'],
    ['--m-on-err', 'onError'],
    ['--m-err-bg', 'errorContainer'],
    ['--m-on-err-bg', 'onErrorContainer'],
    ['--m-dis-primary', 'disabledPrimary'],
    ['--m-dis-on-primary', 'disabledOnPrimary'],
    ['--m-dis-btn', 'disabledPrimaryButton'],
    ['--m-dis-on-btn', 'disabledOnPrimaryButton'],
    ['--m-dis-slider', 'disabledPrimarySlider'],
    ['--m-primary-container', 'primaryContainer'],
    ['--m-on-primary-container', 'onPrimaryContainer'],
    ['--m-secondary', 'secondary'],
    ['--m-on-secondary', 'onSecondary'],
    ['--m-sec-btn', 'secondaryVariant'],
    ['--m-on-sec-btn', 'onSecondaryVariant'],
    ['--m-dis-sec', 'disabledSecondary'],
    ['--m-dis-on-sec', 'disabledOnSecondary'],
    ['--m-secondary-container', 'secondaryContainer'],
    ['--m-on-secondary-container', 'onSecondaryContainer'],
    ['--m-secondary-container-variant', 'secondaryContainerVariant'],
    ['--m-on-secondary-container-variant', 'onSecondaryContainerVariant'],
    ['--m-tertiary-container', 'tertiaryContainer'],
    ['--m-on-tertiary-container', 'onTertiaryContainer'],
    ['--m-bg', 'background'],
    ['--m-on-bg', 'onBackground'],
    ['--m-small-title', 'onBackgroundVariant'],
    ['--m-surface', 'surface'],
    ['--m-on-surface', 'onSurface'],
    ['--m-surface-variant', 'surfaceVariant'],
    ['--m-on-surface-2', 'onSurfaceSecondary'],
    ['--m-summary', 'onSurfaceVariantSummary'],
    ['--m-actions', 'onSurfaceVariantActions'],
    ['--m-dis-on-surface', 'disabledOnSurface'],
    ['--m-card', 'surfaceContainer'],
    ['--m-on-card', 'onSurfaceContainer'],
    ['--m-on-card-variant', 'onSurfaceContainerVariant'],
    ['--m-card-high', 'surfaceContainerHigh'],
    ['--m-on-card-high', 'onSurfaceContainerHigh'],
    ['--m-card-highest', 'surfaceContainerHighest'],
    ['--m-on-card-highest', 'onSurfaceContainerHighest'],
    ['--m-outline', 'outline'],
    ['--m-divider', 'dividerLine'],
    ['--m-slider-kp', 'sliderKeyPoint'],
    ['--m-slider-kpf', 'sliderKeyPointForeground'],
    ['--m-slider-bg', 'sliderBackground']
  ];

  function loadPrefs() {
    const def = {
      theme: 'system',
      monet: 0,
      keyColor: 0,
      colorStyle: 'TonalSpot',
      pureBlack: 0,
      blur: 1,
      scale: 1.0,
      bar: 'default'
    };
    try {
      const saved = JSON.parse(localStorage.ui || '{}');
      Object.assign(def, saved);
      // Migrate legacy fields from earlier idle_charge versions
      if (saved.bar === 'miuix' || saved.glassStyle === 'miuix') def.bar = 'default';
      if (def.bar !== 'ios' && def.bar !== 'default') def.bar = 'default';
      if (saved.amoled !== undefined && saved.pureBlack === undefined) def.pureBlack = saved.amoled ? 1 : 0;
      delete def.amoled;
      delete def.glassStyle;
      delete def.glass;
      def.monet = def.monet ? 1 : 0;
      def.pureBlack = def.pureBlack ? 1 : 0;
      def.blur = def.blur === 0 ? 0 : 1;
      def.scale = Math.max(0.8, Math.min(1.1, Number(def.scale) || 1.0));
      if (!PALETTE_STYLES.includes(def.colorStyle)) def.colorStyle = 'TonalSpot';
    } catch (e) {}
    return def;
  }

  function savePrefs(p) {
    try { localStorage.ui = JSON.stringify(p); } catch (e) {}
  }

  function resolveSeedHex(keyColor) {
    const entry = KEY_COLORS.find(k => k[0] === Number(keyColor));
    return entry ? entry[2] : '#3482FF';
  }

  function isDarkActive(p) {
    return p.theme === 'dark' || (p.theme === 'system' && darkMQ.matches);
  }

  function applyTheme(p) {
    const dark = isDarkActive(p);
    root.classList.toggle('m-dark', dark);
    root.classList.toggle('m-monet', Boolean(p.monet));
    root.classList.toggle('m-pure-black', Boolean(p.pureBlack));
    root.classList.toggle('m-no-blur', !p.blur);
    root.dataset.bar = p.bar === 'ios' ? 'ios' : 'default';
    root.style.setProperty('--m-scale', String(p.scale));

    if (p.monet) {
      const scheme = computeMonetScheme(resolveSeedHex(p.keyColor), p.colorStyle, dark, Boolean(p.pureBlack));
      MONET_VARS.forEach(([cssVar, key]) => {
        root.style.setProperty(cssVar, scheme[key]);
      });
    } else {
      MONET_VARS.forEach(([cssVar]) => root.style.removeProperty(cssVar));
    }
    savePrefs(p);
  }

  function previewScheme(p, dark) {
    if (!p.monet) return null;
    return computeMonetScheme(resolveSeedHex(p.keyColor), p.colorStyle, dark, Boolean(p.pureBlack));
  }

  window.ThemeEngine = {
    KEY_COLORS,
    PALETTE_STYLES,
    loadPrefs,
    savePrefs,
    applyTheme,
    isDarkActive,
    previewScheme,
    darkMQ
  };
})();
