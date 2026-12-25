/* Idle Charge WebUI application controller — 1:1 KernelSU Miuix UI */
(function () {
  const $ = s => document.querySelector(s);
  const $$ = s => document.querySelectorAll(s);
  const root = document.documentElement;
  const ico = (n, cls, attrs) => window.MiuixIcons.svg(n, cls, attrs);
  const M = window.MiuixMotion;
  const TE = window.ThemeEngine;

  const getModDir = () => {
    try {
      if (typeof ksu !== 'undefined' && typeof ksu.moduleInfo === 'function') {
        const d = JSON.parse(ksu.moduleInfo()).moduleDir;
        if (d) return d;
      }
    } catch (e) {}
    try {
      if (typeof mod !== 'undefined' && mod.path && mod.path.moduleDir) return mod.path.moduleDir;
    } catch (e) {}
    return '/data/adb/modules/idle_charge';
  };

  const MOD_DIR = getModDir();
  const BRIDGE = typeof ksu !== 'undefined' && typeof ksu.exec === 'function';
  const MOD_VER = (() => {
    try {
      if (typeof ksu !== 'undefined' && typeof ksu.moduleInfo === 'function') {
        return JSON.parse(ksu.moduleInfo()).version || 'v1.0.0';
      }
    } catch (e) {}
    return 'v1.0.0';
  })();

  let S = {}, P = window.__initPrefs || TE.loadPrefs();
  let n = 0, toastTimer = 0, pending = 0, seq = 0, chain = Promise.resolve();
  let apps = null, appFilter = 'all', appSort = 'name', appEnabledFirst = true;
  let curTab = 0, themeOpen = false, searchOpen = false;

  try { S = JSON.parse(localStorage.last || '{}'); } catch (e) {}

  /* Hydrate static Miuix Symbol icons */
  $$('.m-nav-item[data-ico]').forEach(b => {
    b.insertAdjacentHTML('afterbegin', ico(b.dataset.ico, 'm-ico mx'));
  });
  $('#searchPillIcon').innerHTML = ico('Search', 'm-ico mx');
  $('#clearSearchBtn').innerHTML = ico('SearchBoxClear', 'm-ico mx');
  $('#closeSearchBtn').innerHTML = ico('Close1', 'm-ico mx');
  $('#topbarBackBtn').innerHTML = ico('ChevronBackward', 'm-ico mx');
  $('#themeBackBtn').innerHTML = ico('ChevronBackward', 'm-ico mx');
  $('#logChev').innerHTML = ico('Next', 'm-chev mx');

  const opt = (a, f) => a.map(v => [v, f(v)]);
  const q = k => `<button type="button" class="q" data-help="${k}" aria-label="Info">?</button>`;
  const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  const text = (s, t) => { const e = $(s); if (e && e.textContent !== t) e.textContent = t; };
  const modeName = m => (m === 'cap' ? 'Cap' : m === 'normal' ? 'Normal' : 'Idle');

  const UI = {
    batt: [
      ['Cap mode', [['limit', 'Charge up to', opt([40, 50, 60, 70, 75, 80, 85, 90, 95], v => v + '%')]]]
    ],
    setc: [
      ['Appearance', [
        ['__theme__', 'Theme', null, 'Customize colors, blur, scale, and bottom bar']
      ]],
      ['Behavior', [
        ['debug', 'Debug logging', null, 'Log every sysfs node write, readback, and state change']
      ]]
    ]
  };

  const HELP = {
    mode: ['Charging mode', 'Idle pauses battery charging and runs the phone off USB power (force_charging_disable). Cap charges until your limit, then switches to Idle and holds. Normal charges with no module limit.'],
    apps: ['Per-app Idle', 'While a ticked app is in the foreground, the module forces Idle, overriding Home or Action button choices, then restores your mode when you leave. Checked about once a second.'],
    limit: ['Charge up to', 'Battery percentage where Cap mode switches to Idle. Used by both the WebUI and the Action button.'],
    debug: ['Debug logging', 'Enabled by default. Logs every sysfs node write (before, target, exit code, readback), wakelock transitions, per-app overrides, and WebUI actions to log.txt (auto-rotated at 512 KiB).']
  };

  const SPEC = {};

  for (const id in UI) {
    $('#' + id).innerHTML = UI[id].map(([h, rows]) =>
      `<div class="m-small-title"><span>${h}</span></div><section class="m-card">${rows.map(r => {
        const [k, t, o, sum] = r;
        SPEC[k] = r;
        const end = k === '__theme__'
          ? ico('Next', 'm-chev mx')
          : o
            ? `<em></em>${ico('Next', 'm-chev mx')}`
            : '<span class="m-switch"><span class="m-switch-thumb"></span></span>';
        return `<div class="m-row tap m-indication" role="button" tabindex="0" data-k="${k}">` +
          `<div class="m-row-main"><div class="m-row-title">${t}${HELP[k] ? q(k) : ''}</div>` +
          (sum ? `<div class="m-row-summary">${sum}</div>` : '') +
          `</div><div class="m-row-end">${end}</div></div>`;
      }).join('')}</section>`
    ).join('');
  }

  const getVal = k => (k in P ? P[k] : S[k]);

  // Bind Miuix Switch physics for setting switches
  $$('.m-row[data-k]').forEach(el => {
    const k = el.dataset.k;
    if (!SPEC[k][2] && k !== '__theme__') {
      M.attachSwitch(el, () => getVal(k) == 1, next => {
        if (getVal(k) !== undefined) set(k, next ? 1 : 0);
      });
    }
  });

  const sh = a => new Promise(done => {
    if (!BRIDGE) return done({ e: 1, o: '' });
    const f = '_cb' + n++;
    let settled = false;
    const fin = (e, o, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(to);
      try { delete window[f]; } catch (ex) { window[f] = undefined; }
      done({ e: e ? 1 : 0, o: o || (e ? err : '') || '' });
    };
    const to = setTimeout(() => fin(1, '', 'Command timed out'), 12000);
    window[f] = fin;
    const cmd = `sh "${MOD_DIR}/webui.sh" ${a}`;
    try { ksu.exec(cmd, '{}', f); }
    catch (ex) {
      try { ksu.exec(cmd, f); }
      catch (ex2) {
        try {
          const out = ksu.exec(cmd);
          fin(0, typeof out === 'string' ? out : '', '');
        } catch (ex3) {
          fin(1, '', (ex3 && ex3.message) || 'Exec failed');
        }
      }
    }
  });

  function toast(m) {
    try { if (typeof ksu !== 'undefined' && typeof ksu.toast === 'function') ksu.toast(m); } catch (e) {}
    const t = $('#toast');
    t.textContent = m;
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.style.display = 'none'; }, 2800);
  }

  /* =========================================================================
     App Navigation & History (Android Back + In-UI Back Button)
     ========================================================================= */
  let navDepth = 0;
  let useHistory = (() => {
    try { return typeof history !== 'undefined' && typeof history.pushState === 'function' && typeof history.replaceState === 'function'; }
    catch (e) { return false; }
  })();
  const memStack = [{ icNav: 1, tab: 0, sub: null, ov: null, depth: 0 }];

  try { if (useHistory && 'scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) {}

  const curSub = () => (themeOpen ? 'theme' : (searchOpen ? 'search' : null));

  function getNavState() {
    if (useHistory) {
      const s = history.state;
      if (s && s.icNav) return s;
    }
    return memStack[memStack.length - 1] || { icNav: 1, tab: 0, sub: null, ov: null, depth: 0 };
  }

  function writeNavState(st, replace) {
    if (replace) {
      st.depth = navDepth;
      memStack[Math.max(0, memStack.length - 1)] = st;
      if (useHistory) {
        try { history.replaceState(st, ''); } catch (e) { useHistory = false; }
      }
    } else {
      navDepth++;
      st.depth = navDepth;
      memStack.push(st);
      if (useHistory) {
        try { history.pushState(st, ''); } catch (e) { useHistory = false; }
      }
    }
  }

  function pushNav(next) {
    writeNavState({ icNav: 1, tab: next.tab, sub: next.sub || null, ov: next.ov || null, depth: 0 }, false);
  }

  function replaceNav(next) {
    writeNavState({ icNav: 1, tab: next.tab, sub: next.sub || null, ov: next.ov || null, depth: 0 }, true);
  }

  function goBack() {
    if (navDepth > 0) {
      if (useHistory) {
        try { history.back(); return; } catch (e) { useHistory = false; }
      }
      if (memStack.length > 1) memStack.pop();
      const prev = memStack[memStack.length - 1];
      navDepth = prev ? prev.depth : 0;
      applyNavState(prev);
      return;
    }
    if ($('#modalBg').classList.contains('open')) M.closeDialog();
    else if ($('#ddBg').classList.contains('open')) M.closePopup();
    else if (searchOpen) hideSearchUI();
    else if (themeOpen) hideThemeUI();
  }

  function popMenuEntry() {
    if (getNavState().ov === 'dd' && navDepth > 0) goBack();
  }

  function openMenuNav(kind, anchorEl, html, onPick) {
    const ovState = { tab: curTab, sub: curSub(), ov: 'dd' };
    if (getNavState().ov === 'dd') replaceNav(ovState);
    else pushNav(ovState);
    if (kind === 'arc') M.openArcDropdown(anchorEl, html, onPick);
    else M.openTransformMenu(anchorEl, html, onPick);
  }

  function openDialogNav() {
    const ovState = { tab: curTab, sub: curSub(), ov: 'dlg' };
    if (getNavState().ov === 'dlg') replaceNav(ovState);
    else pushNav(ovState);
    M.openDialog();
  }

  /* =========================================================================
     TopAppBar per-tab buttons & GlassTransformPopup Menus
     ========================================================================= */
  function renderTopbarActions() {
    const backBtn = $('#topbarBackBtn');
    if (backBtn) backBtn.style.display = curTab === 0 ? 'none' : 'inline-flex';
    const host = $('#topbarActions');
    if (curTab === 0) {
      host.innerHTML =
        `<button type="button" id="tbRefresh" class="m-icon-btn m-indication" aria-label="Refresh">${ico('Refresh', 'm-ico mx')}</button>` +
        `<button type="button" id="tbHomeMenu" class="m-icon-btn m-indication" aria-label="Menu">${ico('MoreCircle', 'm-ico mx')}</button>`;
      $('#tbRefresh').onclick = refreshAll;
      $('#tbHomeMenu').onclick = () => {
        M.haptics(6);
        const items = [
          ['mode:idle', 'Switch to Idle', S.mode === 'idle'],
          ['mode:cap', `Switch to Cap (${S.limit || 60}%)`, S.mode === 'cap'],
          ['mode:normal', 'Switch to Normal', S.mode === 'normal'],
          'div',
          ['nav:theme', 'Theme & Appearance', null],
          ['nav:log', 'Module log', null]
        ];
        openMenuNav('transform', $('#tbHomeMenu'), buildMenuHtml(items), v => {
          if (v.startsWith('mode:')) { popMenuEntry(); set('mode', v.slice(5)); }
          else if (v === 'nav:theme') openThemePage({ replace: true });
          else if (v === 'nav:log') { selectTab(3, { replace: true }); loadLog(); }
        });
      };
    } else if (curTab === 1) {
      host.innerHTML =
        `<button type="button" id="tbSearch" class="m-icon-btn m-indication" aria-label="Search apps">${ico('Search', 'm-ico mx')}</button>` +
        `<button type="button" id="tbSort" class="m-icon-btn m-indication" aria-label="Sort">${ico('Sort1', 'm-ico mx')}</button>` +
        `<button type="button" id="tbFilter" class="m-icon-btn m-indication" aria-label="Filter">${ico('MoreCircle', 'm-ico mx')}</button>`;
      $('#tbSearch').onclick = () => { M.haptics(6); openSearch(); };
      $('#tbSort').onclick = () => {
        M.haptics(6);
        const items = [
          ['sort:name', 'Sort by name', appSort === 'name'],
          ['sort:pkg', 'Sort by package name', appSort === 'pkg'],
          'div',
          ['enabledFirst', 'Enabled first', appEnabledFirst]
        ];
        openMenuNav('transform', $('#tbSort'), buildMenuHtml(items), v => {
          popMenuEntry();
          if (v === 'sort:name') appSort = 'name';
          else if (v === 'sort:pkg') appSort = 'pkg';
          else if (v === 'enabledFirst') appEnabledFirst = !appEnabledFirst;
          renderAppsList();
        });
      };
      $('#tbFilter').onclick = () => {
        M.haptics(6);
        const items = [
          ['filter:all', `All apps (${apps ? apps.length : 0})`, appFilter === 'all'],
          ['filter:on', `Enabled only (${enabledApps().length})`, appFilter === 'on']
        ];
        openMenuNav('transform', $('#tbFilter'), buildMenuHtml(items), v => {
          popMenuEntry();
          appFilter = v === 'filter:on' ? 'on' : 'all';
          renderAppsList();
        });
      };
    } else if (curTab === 2) {
      host.innerHTML = `<button type="button" id="tbRefresh" class="m-icon-btn m-indication" aria-label="Refresh">${ico('Refresh', 'm-ico mx')}</button>`;
      $('#tbRefresh').onclick = refreshAll;
    } else {
      host.innerHTML = '';
    }
  }

  function buildMenuHtml(items) {
    return items.map(it => {
      if (it === 'div') return '<div class="m-dd-div"></div>';
      const [val, label, sel] = it;
      const tick = sel === null ? '' : ico('Ok', 'm-tick');
      return `<div class="m-dd-item ${sel ? 'sel' : ''}" data-v="${esc(val)}"><span>${esc(label)}</span>${tick}</div>`;
    }).join('');
  }

  /* =========================================================================
     Home InfoCard & Paint
     ========================================================================= */
  function renderHomeInfoCard() {
    $('#homeInfoCard').innerHTML = [
      ['Tags', 'Module version', `${MOD_VER} (idle_charge)`],
      ['Processor', 'Target device', 'Motorola Moto G Stylus 5G 2023 (genevn)'],
      ['BatteryPowerSavingMode', 'Charging control', 'Writes only force_charging_disable'],
      ['Security2', 'After reboot', 'Starts in Idle']
    ].map(([ic, title, sub]) =>
      `<div class="m-info-item">${ico(ic, 'm-ico mx')}<div><div class="m-info-t">${esc(title)}</div><div class="m-info-s">${esc(sub)}</div></div></div>`
    ).join('');
  }

  const enabledApps = () => (S.apps || '').split(' ').filter(Boolean);

  function paint() {
    $$('.m-row[data-k]').forEach(el => {
      const k = el.dataset.k;
      if (k === '__theme__') return;
      const v = getVal(k), o = SPEC[k][2];
      el.classList.toggle('off', v === undefined);
      if (o) {
        el.querySelector('em').textContent = v === undefined ? 'Unavailable' : (o.find(x => x[0] == v) || [0, v])[1];
      } else {
        el.classList.toggle('on', v == 1);
      }
    });

    const enabled = enabledApps();
    $$('[data-app]').forEach(el => {
      const on = enabled.includes(el.dataset.app);
      el.classList.toggle('on', on);
      const tag = el.querySelector('.m-app-idle-tag');
      if (tag) tag.style.display = on ? 'inline-flex' : 'none';
    });
    text('#appcnt', enabled.length ? `· ${enabled.length} enabled` : '');

    const i = ['idle', 'cap', 'normal'].indexOf(S.mode);
    M.setSegIndex(i, false);
    $$('[data-mode]').forEach(e => e.classList.toggle('sel', e.dataset.mode === S.mode));
    text('#modesub', S.app
      ? `Forced idle for ${S.app} — returns to ${modeName(S.mode)} when you leave`
      : S.mode === 'cap'
        ? `Charges to ${S.limit || 60}%, then idles`
        : S.mode === 'idle'
          ? 'Runs off the charger, battery paused'
          : S.mode
            ? 'Charges with no module limit'
            : '');

    const hc = $('#heroCard'), wm = $('#heroWatermarkWrap'), hTag = $('#heroTag');
    hc.className = 'm-status-card';
    hTag.style.display = 'none';
    if (S.suspend == 1 && S.idle != 1) {
      hc.classList.add('warn');
      text('#heroTitle', 'Input Suspended');
      text('#heroModeLabel', 'SUSPEND');
      wm.innerHTML = window.MiuixIcons.watermark('ErrorOutline');
    } else if (S.idle == 1) {
      text('#heroTitle', S.app ? 'Per-App Idle Active' : 'Bypass / Idle Active');
      text('#heroModeLabel', 'IDLE');
      if (S.app) { hTag.className = 'm-tag ok'; hTag.textContent = 'PER-APP'; hTag.style.display = 'inline-flex'; }
      wm.innerHTML = window.MiuixIcons.watermark('CheckCircleOutline');
    } else if (S.mode === 'cap' || S.mode === 'normal') {
      hc.classList.add('run');
      text('#heroTitle', S.mode === 'cap' ? `Cap Mode (${S.limit}%)` : 'Normal Charging');
      text('#heroModeLabel', S.mode === 'cap' ? `CAP ${S.limit}%` : 'NORMAL');
      if (S.in_type && S.in_type !== 'Unknown') {
        hTag.className = 'm-tag root'; hTag.textContent = S.in_type; hTag.style.display = 'inline-flex';
      }
      wm.innerHTML = window.MiuixIcons.watermark('BoltRounded');
    } else {
      text('#heroTitle', 'Idle Charge');
      text('#heroModeLabel', '');
      wm.innerHTML = window.MiuixIcons.watermark('CheckCircleOutline');
    }

    renderHomeInfoCard();
    M.syncSwitches(false);

    if (S.capacity === undefined) return;
    const A = Math.abs(S.current_now || 0) / 1e6;
    const V = (S.voltage_now || 0) / 1e6;
    const plug = S.usb == 1;
    text('#pct', S.capacity + '%');
    text('#state', `${S.status || 'Unknown'}, ${plug ? 'charger connected' : 'on battery'}`);
    text('#cur', Math.round(A * 1000) + ' mA');
    text('#pow', (A * V).toFixed(1) + ' W');
    text('#tmp', ((S.temp || 0) / 10).toFixed(1) + ' °C');
    $('#io').classList.toggle('show', plug);
    if (plug) {
      const hasI = S.in_current !== undefined, hasV = S.in_voltage !== undefined;
      const IA = Math.abs(S.in_current || 0) / 1e6, IV = (S.in_voltage || 0) / 1e6;
      text('#icur', hasI ? Math.round(IA * 1000) + ' mA' : '–');
      text('#ivol', hasV ? IV.toFixed(2) + ' V' : '–');
      text('#ipow', hasI && hasV ? (IA * IV).toFixed(1) + ' W' : '–');
      text('#intype', 'Charger input' + (S.in_type && S.in_type !== 'Unknown' ? `, ${S.in_type}` : ''));
      text('#ilim', +S.in_limit ? `Negotiated limit ${Math.round(S.in_limit / 1000)} mA` : '');
    }
  }

  function take(o) {
    const t = {};
    o.trim().split('\n').forEach(l => {
      const i = l.indexOf('='), v = l.slice(i + 1).trim();
      if (i > 0 && v !== '') t[l.slice(0, i)] = v;
    });
    S = t;
    try { localStorage.last = JSON.stringify(S); } catch (e) {}
    paint();
  }

  async function load() {
    if (pending) return;
    const at = seq, r = await sh('status');
    if (at !== seq || pending) return;
    if (r.e) {
      text('#state', BRIDGE ? r.o || 'Could not read status' : 'Open this page from a root manager WebUI');
      return;
    }
    take(r.o);
  }

  function run(cmd) {
    seq++; pending++;
    document.body.classList.add('busy');
    paint();
    chain = chain.then(async () => {
      const r = await sh(cmd);
      pending--;
      if (!pending) document.body.classList.remove('busy');
      if (r.e) { toast(r.o.trim() || 'Write failed'); await load(); }
      else if (!pending) take(r.o);
    });
  }

  function set(k, v) {
    M.haptics(8);
    if (k === 'mode' && v === 'cap' && !S.app && S.capacity !== undefined && +S.capacity >= +S.limit) {
      toast(`Battery already at ${S.capacity}% (limit is ${S.limit}%)`);
      return;
    }
    if (k === 'mode') {
      S.mode = v;
      if (!S.app) S.idle = v === 'idle' ? 1 : 0;
    } else {
      S[k] = v;
    }
    run(`set ${k} ${v}`);
  }

  /* =========================================================================
     Dialogs (Help & 1:1 KernelSU ScaleDialog)
     ========================================================================= */
  function openHelp(k) {
    const [t, d] = HELP[k];
    $('#modalTitle').textContent = t;
    $('#modalSummary').textContent = '';
    $('#modalBody').textContent = d;
    $('#modalBody').style.display = '';
    $('#modalCustom').innerHTML = '';
    $('#modalActions').innerHTML = '<button type="button" class="m-btn" id="dlgOk">OK</button>';
    $('#dlgOk').onclick = () => { M.haptics(6); goBack(); };
    openDialogNav();
  }

  function openScaleDialog() {
    $('#modalTitle').textContent = 'Page scale';
    $('#modalSummary').textContent = '80% - 110%';
    $('#modalBody').textContent = '';
    $('#modalBody').style.display = 'none';
    const curPct = Math.round(P.scale * 100);
    $('#modalCustom').innerHTML = `<div class="m-field"><input id="scaleInp" type="number" inputmode="numeric" min="80" max="110" value="${curPct}" /><span>%</span></div>`;
    $('#modalActions').innerHTML =
      '<button type="button" class="m-btn tonal" id="dlgCancel">Cancel</button>' +
      '<button type="button" class="m-btn" id="dlgConfirm">OK</button>';
    const inp = $('#scaleInp');
    inp.oninput = () => { inp.value = inp.value.replace(/\D+/g, ''); };
    $('#dlgCancel').onclick = () => { M.haptics(6); goBack(); };
    $('#dlgConfirm').onclick = () => {
      M.haptics(8);
      const parsed = parseInt(inp.value, 10);
      const clamped = isNaN(parsed) ? curPct : Math.max(80, Math.min(110, parsed));
      P.scale = clamped / 100;
      TE.applyTheme(P);
      renderThemePage();
      goBack();
    };
    openDialogNav();
    setTimeout(() => { inp.focus(); inp.select(); }, 80);
  }

  $('#modalBg').onclick = e => { if (e.target === $('#modalBg')) goBack(); };
  $('#ddBg').onclick = e => { if (e.target === $('#ddBg')) goBack(); };

  /* =========================================================================
     Apps List & GlassScreenSearch (SuperUserMiuix 1:1)
     ========================================================================= */
  function appIconHtml(pkg, label) {
    const ch = esc(((label || pkg || '?').trim()[0] || '?').toUpperCase());
    return `<img loading="lazy" src="ksu://icon/${encodeURIComponent(pkg)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"><div class="m-app-fallback" style="display:none;background:var(--m-tertiary-container);">${ch}</div>`;
  }

  function buildAppCardHtml([pkg, label]) {
    const on = enabledApps().includes(pkg);
    return `<section class="m-card"><div class="m-row tap m-indication m-app-row ${on ? 'on' : ''}" role="button" tabindex="0" data-app="${esc(pkg)}">` +
      `<div class="m-app-icon-wrap">${appIconHtml(pkg, label)}</div>` +
      `<div class="m-row-main"><div class="m-row-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;">${esc(label)}</div>` +
      `<div class="m-pkg-ellipsis">${esc(pkg)}</div></div>` +
      `<span class="m-tag root m-app-idle-tag" style="display:${on ? 'inline-flex' : 'none'};margin-right:4px;">IDLE</span>` +
      `<span class="m-switch"><span class="m-switch-thumb"></span></span>` +
      `</div></section>`;
  }

  function bindAppSwitches(container) {
    container.querySelectorAll('.m-row[data-app]').forEach(el => {
      const pkg = el.dataset.app;
      M.attachSwitch(el, () => enabledApps().includes(pkg), next => toggleApp(pkg, next));
    });
  }

  function toggleApp(pkg, forceNext) {
    M.haptics(8);
    const list = enabledApps();
    const on = forceNext !== undefined ? forceNext : !list.includes(pkg);
    S.apps = (on ? [...new Set([...list, pkg])] : list.filter(x => x !== pkg)).join(' ');
    paint();
    if (searchOpen) renderSearchResults();
    run(`app ${pkg} ${on ? 1 : 0}`);
  }

  function sortedAppsList() {
    if (!apps) return [];
    const on = enabledApps();
    return [...apps].sort((a, b) => {
      if (appEnabledFirst) {
        const d = on.includes(b[0]) - on.includes(a[0]);
        if (d) return d;
      }
      return appSort === 'pkg' ? a[0].localeCompare(b[0]) : a[1].localeCompare(b[1]);
    });
  }

  function renderAppsList() {
    if (!apps) return;
    const on = enabledApps();
    const list = sortedAppsList().filter(([p]) => appFilter === 'all' || on.includes(p));
    $('#appList').innerHTML = list.map(buildAppCardHtml).join('') ||
      `<section class="m-card m-card-pad"><div class="m-row-summary">${apps.length ? 'No enabled apps' : 'No user apps found'}</div></section>`;
    bindAppSwitches($('#appList'));
  }

  async function loadApps(force = false) {
    if (apps && !force) return;
    apps = [];
    try {
      const pm = typeof ksu !== 'undefined' ? (typeof ksu.pm === 'function' ? ksu.pm() : ksu) : null;
      if (pm && typeof pm.listPackages === 'function' && typeof pm.getPackagesInfo === 'function') {
        const names = JSON.parse(pm.listPackages('user'));
        const info = Array.isArray(names) && names.length ? JSON.parse(pm.getPackagesInfo(JSON.stringify(names))) : [];
        const seen = new Map();
        for (const a of info) {
          if (a && a.packageName && !a.error && !seen.has(a.packageName)) {
            seen.set(a.packageName, [a.packageName, a.appLabel || a.packageName]);
          }
        }
        apps = [...seen.values()];
      }
    } catch (e) { apps = []; }
    if (!apps.length) {
      const r = await sh('apps');
      const pkgs = r.o.trim().split('\n').filter(Boolean);
      const labelMap = {};
      try {
        if (typeof ksu !== 'undefined' && typeof ksu.getPackagesInfo === 'function' && pkgs.length) {
          for (let i = 0; i < pkgs.length; i += 80) {
            const infoArr = JSON.parse(ksu.getPackagesInfo(JSON.stringify(pkgs.slice(i, i + 80))) || '[]');
            infoArr.forEach(item => { if (item && item.packageName && item.appLabel) labelMap[item.packageName] = item.appLabel; });
          }
        }
      } catch (e) {}
      apps = pkgs.map(p => [p, labelMap[p] || p]);
    }
    renderAppsList();
    paint();
  }

  /* GlassScreenSearch Overlay */
  const searchOverlay = $('#searchOverlay'), findEl = $('#find'), searchResults = $('#searchResults');

  function renderSearchResults() {
    const qStr = findEl.value.trim().toLowerCase();
    $('#clearSearchBtn').style.display = qStr ? 'inline-flex' : 'none';
    if (!apps) return;
    if (!qStr) {
      const onSet = new Set(enabledApps());
      const activeApps = apps.filter(([p]) => onSet.has(p));
      if (!activeApps.length) {
        searchResults.innerHTML = '';
        return;
      }
      searchResults.innerHTML =
        `<div class="m-small-title" style="padding:4px 8px 8px;"><span>Enabled for Idle</span></div>` +
        activeApps.map(buildAppCardHtml).join('');
      bindAppSwitches(searchResults);
      return;
    }
    const hits = sortedAppsList().filter(([p, l]) => l.toLowerCase().includes(qStr) || p.toLowerCase().includes(qStr));
    searchResults.innerHTML = hits.map(buildAppCardHtml).join('') ||
      '<section class="m-card m-card-pad"><div class="m-row-summary">No matching apps</div></section>';
    bindAppSwitches(searchResults);
  }

  function showSearchUI() {
    if (searchOpen) return;
    searchOpen = true;
    root.classList.add('m-search-open');
    searchOverlay.classList.add('open');
    searchOverlay.setAttribute('aria-hidden', 'false');
    renderSearchResults();
    searchOverlay.style.opacity = '0';
    const closeBtn = $('#closeSearchBtn');
    closeBtn.style.transform = 'scale(0)';
    requestAnimationFrame(() => {
      searchOverlay.style.transition = 'opacity 0.35s cubic-bezier(0.2, 0.8, 0.2, 1)';
      closeBtn.style.transition = 'transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1)';
      searchOverlay.style.opacity = '1';
      closeBtn.style.transform = 'scale(1)';
    });
    setTimeout(() => findEl.focus(), 60);
  }

  function hideSearchUI() {
    if (!searchOpen) return;
    searchOpen = false;
    findEl.blur();
    const closeBtn = $('#closeSearchBtn');
    searchOverlay.style.transition = 'opacity 0.24s cubic-bezier(0.2, 0.8, 0.2, 1)';
    closeBtn.style.transition = 'transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1)';
    searchOverlay.style.opacity = '0';
    closeBtn.style.transform = 'scale(0)';
    root.classList.remove('m-search-open');
    setTimeout(() => {
      if (!searchOpen) {
        searchOverlay.classList.remove('open');
        searchOverlay.setAttribute('aria-hidden', 'true');
        findEl.value = '';
        renderAppsList();
      }
    }, 250);
  }

  function openSearch() {
    if (searchOpen) return;
    pushNav({ tab: curTab, sub: 'search', ov: null });
    showSearchUI();
  }

  findEl.oninput = renderSearchResults;
  $('#clearSearchBtn').onclick = () => { findEl.value = ''; renderSearchResults(); findEl.focus(); };
  $('#closeSearchBtn').onclick = () => { M.haptics(6); goBack(); };
  searchResults.addEventListener('scroll', () => {
    root.style.setProperty('--sb-band', searchResults.scrollTop > 12 ? '1' : '0');
  }, { passive: true });

  /* =========================================================================
     ColorPaletteScreenMiuix Sub-Screen (Settings -> Theme)
     ========================================================================= */
  const themePage = $('#themePage'), themeScrim = $('#themeScrim');

  function renderThemePreviews() {
    const isDark = TE.isDarkActive(P);
    const card = (label, dark) => {
      const sel = (dark === isDark);
      const pal = TE.previewScheme(P, dark);
      const bg = pal ? pal.background : 'linear-gradient(180deg, #406EFF, #55B9FA)';
      const p1 = pal ? pal.secondaryContainerVariant : (dark ? 'rgba(0,0,0,0.20)' : 'rgba(255,255,255,0.20)');
      const c1 = pal ? pal.onSecondaryContainerVariant : (dark ? 'rgba(255,255,255,0.35)' : 'rgba(40,90,188,0.60)');
      const p2 = pal ? pal.surfaceContainer : (dark ? 'rgba(0,0,0,0.20)' : 'rgba(255,255,255,0.20)');
      const c2 = pal ? pal.onSurfaceContainer : (dark ? 'rgba(255,255,255,0.35)' : 'rgba(40,90,188,0.60)');
      return `<div class="m-theme-card ${sel ? 'sel' : ''}" data-theme-mode="${dark ? 'dark' : 'light'}">` +
        `<div class="m-theme-frame"><div class="m-theme-illu" style="background:${bg};">` +
        `<div class="m-theme-panel" style="background:${p1};"><div class="m-theme-line w1" style="background:${c1};"></div><div class="m-theme-line w2" style="background:${c1};"></div></div>` +
        `<div class="m-theme-panel" style="background:${p2};"><div class="m-theme-line w1" style="background:${c2};"></div><div class="m-theme-line w2" style="background:${c2};"></div></div>` +
        `</div></div><div class="m-theme-label">${label}</div></div>`;
    };
    $('#themePreviews').innerHTML = card('Light', false) + card('Dark', true);
    $$('.m-theme-card').forEach(el => {
      el.onclick = () => {
        M.haptics(8);
        P.theme = el.dataset.themeMode;
        TE.applyTheme(P);
        renderThemePage();
      };
    });
  }

  function renderThemePage() {
    renderThemePreviews();
    const keyEntry = TE.KEY_COLORS.find(k => k[0] === Number(P.keyColor)) || TE.KEY_COLORS[0];
    const barLabel = P.bar === 'ios' ? 'iOS' : 'Default';
    const scalePct = Math.round(P.scale * 100);

    $('#themeContent').innerHTML =
      `<section class="m-card">` +
        `<div class="m-row tap m-indication ${P.theme === 'system' ? 'on' : ''}" data-tp="sys"><div class="m-row-main"><div class="m-row-title">Follow system</div></div><div class="m-row-end"><span class="m-switch"><span class="m-switch-thumb"></span></span></div></div>` +
        `<div class="m-row tap m-indication ${P.monet ? 'on' : ''}" data-tp="monet"><div class="m-row-main"><div class="m-row-title">Monet colors</div></div><div class="m-row-end"><span class="m-switch"><span class="m-switch-thumb"></span></span></div></div>` +
        `<div class="m-monet-collapse ${P.monet ? 'show' : ''}"><div>` +
          `<div class="m-row tap m-indication" data-tp="keyColor"><div class="m-row-main"><div class="m-row-title">Key color</div></div><div class="m-row-end"><em>${esc(keyEntry[1])}</em>${ico('Next', 'm-chev mx')}</div></div>` +
          `<div class="m-row tap m-indication" data-tp="colorStyle"><div class="m-row-main"><div class="m-row-title">Color style</div></div><div class="m-row-end"><em>${esc(P.colorStyle)}</em>${ico('Next', 'm-chev mx')}</div></div>` +
          `<div class="m-row tap m-indication ${P.pureBlack ? 'on' : ''}" data-tp="pureBlack"><div class="m-row-main"><div class="m-row-title">Pure black</div><div class="m-row-summary">Use #000000 background in dark mode</div></div><div class="m-row-end"><span class="m-switch"><span class="m-switch-thumb"></span></span></div></div>` +
        `</div></div>` +
      `</section>` +
      `<div class="m-small-title"><span>Interface</span></div>` +
      `<section class="m-card">` +
        `<div class="m-row tap m-indication ${P.blur ? 'on' : ''}" data-tp="blur"><div class="m-row-main"><div class="m-row-title">Enable blur</div><div class="m-row-summary">Liquid Glass refraction & progressive header blur</div></div><div class="m-row-end"><span class="m-switch"><span class="m-switch-thumb"></span></span></div></div>` +
        `<div class="m-row-col tap m-indication" data-tp="scale">` +
          `<div class="m-row-col-top"><div class="m-row-main"><div class="m-row-title">Page scale</div><div class="m-row-summary">Adjust UI density (80% – 110%)</div></div><div class="m-row-end"><em id="scaleVal">${scalePct}%</em>${ico('Next', 'm-chev mx')}</div></div>` +
          `<div id="scaleSlider" class="m-slider-wrap"><div class="m-slider-fill"></div><div class="m-slider-dots">` +
            [0.8, 0.9, 1.0, 1.1].map(kp => `<i class="m-slider-dot" data-f="${((kp - 0.8) / 0.3).toFixed(4)}" style="left:${(14 + ((kp - 0.8) / 0.3) * 100 * 0.88).toFixed(1)}%"></i>`).join('') +
          `</div><div class="m-slider-thumb"></div></div>` +
        `</div>` +
      `</section>` +
      `<div class="m-small-title"><span>Navigation</span></div>` +
      `<section class="m-card">` +
        `<div class="m-row tap m-indication" data-tp="bar"><div class="m-row-main"><div class="m-row-title">Floating bottom bar</div></div><div class="m-row-end"><em>${barLabel}</em>${ico('Next', 'm-chev mx')}</div></div>` +
      `</section>`;

    // Position slider key-point dots precisely in px on resize
    const sliderWrap = $('#scaleSlider');
    const positionDots = () => {
      const w = sliderWrap.offsetWidth || 260;
      sliderWrap.querySelectorAll('.m-slider-dot').forEach(dot => {
        const f = Number(dot.dataset.f);
        dot.style.left = (14 + f * Math.max(0, w - 28)) + 'px';
      });
    };
    new ResizeObserver(positionDots).observe(sliderWrap);
    positionDots();

    M.attachSlider(sliderWrap, {
      min: 0.8,
      max: 1.1,
      keyPoints: [0.8, 0.9, 1.0, 1.1],
      magnet: 0.01,
      getValue: () => P.scale,
      onInput: val => { text('#scaleVal', Math.round(val * 100) + '%'); },
      onCommit: val => {
        P.scale = Math.round(val * 100) / 100;
        TE.applyTheme(P);
        text('#scaleVal', Math.round(P.scale * 100) + '%');
      }
    });

    const togglePref = (fn) => { M.haptics(8); fn(); TE.applyTheme(P); renderThemePage(); };
    const row = tp => $(`[data-tp="${tp}"]`);

    M.attachSwitch(row('sys'), () => P.theme === 'system', on => togglePref(() => {
      P.theme = on ? 'system' : (TE.isDarkActive(P) ? 'dark' : 'light');
    }));
    row('sys').onclick = () => togglePref(() => {
      P.theme = P.theme === 'system' ? (TE.isDarkActive(P) ? 'dark' : 'light') : 'system';
    });

    M.attachSwitch(row('monet'), () => !!P.monet, on => togglePref(() => { P.monet = on ? 1 : 0; }));
    row('monet').onclick = () => togglePref(() => { P.monet = P.monet ? 0 : 1; });

    M.attachSwitch(row('pureBlack'), () => !!P.pureBlack, on => togglePref(() => { P.pureBlack = on ? 1 : 0; }));
    row('pureBlack').onclick = () => togglePref(() => { P.pureBlack = P.pureBlack ? 0 : 1; });

    M.attachSwitch(row('blur'), () => !!P.blur, on => togglePref(() => { P.blur = on ? 1 : 0; }));
    row('blur').onclick = () => togglePref(() => { P.blur = P.blur ? 0 : 1; });

    row('keyColor').onclick = () => {
      M.haptics(6);
      const html = buildMenuHtml(TE.KEY_COLORS.map(([id, name]) => [String(id), name, Number(P.keyColor) === id]));
      openMenuNav('arc', row('keyColor'), html, v => {
        popMenuEntry();
        P.keyColor = Number(v);
        TE.applyTheme(P);
        renderThemePage();
      });
    };

    row('colorStyle').onclick = () => {
      M.haptics(6);
      const html = buildMenuHtml(TE.PALETTE_STYLES.map(s => [s, s, P.colorStyle === s]));
      openMenuNav('arc', row('colorStyle'), html, v => {
        popMenuEntry();
        P.colorStyle = v;
        TE.applyTheme(P);
        renderThemePage();
      });
    };

    row('bar').onclick = () => {
      M.haptics(6);
      const html = buildMenuHtml([['default', 'Default', P.bar === 'default'], ['ios', 'iOS', P.bar === 'ios']]);
      openMenuNav('arc', row('bar'), html, v => {
        popMenuEntry();
        P.bar = v === 'ios' ? 'ios' : 'default';
        TE.applyTheme(P);
        renderThemePage();
      });
    };

    row('scale').onclick = e => {
      if (e.target.closest('#scaleSlider')) return;
      M.haptics(6);
      openScaleDialog();
    };
  }

  function updateThemeTopbar() {
    const sy = themePage.scrollTop;
    const collapse = Math.min(1, Math.max(0, sy / 42));
    const tb = $('#themeTopbar');
    tb.style.setProperty('--tb-band', Math.min(1, sy / 48).toFixed(3));
    tb.style.setProperty('--tb-compact-a', collapse.toFixed(3));
    tb.style.setProperty('--tb-compact-blur', ((1 - collapse) * 8).toFixed(2) + 'px');
    const lh = themePage.querySelector('.m-large-header');
    if (lh) {
      lh.style.setProperty('--tb-large-a', (1 - collapse).toFixed(3));
      lh.style.setProperty('--tb-large-blur', (collapse * 8).toFixed(2) + 'px');
      lh.style.setProperty('--tb-large-y', (-collapse * 8).toFixed(2) + 'px');
    }
  }
  themePage.addEventListener('scroll', updateThemeTopbar, { passive: true });

  function showThemeUI() {
    if (themeOpen) return;
    themeOpen = true;
    renderThemePage();
    themePage.scrollTop = 0;
    updateThemeTopbar();
    themeScrim.classList.add('open');
    themePage.classList.add('open');
    themePage.setAttribute('aria-hidden', 'false');
    const W = window.innerWidth;
    const p = M.makeSpring(0, M.folme(0.95, 0.36), 0.002); p.t = 1;
    M.addJob(dt => {
      if (!themeOpen) return false;
      const busy = M.stepSpring(p, dt);
      const t = Math.max(0, p.v);
      themePage.style.transform = `translateX(${((1 - t) * W).toFixed(1)}px)`;
      themeScrim.style.opacity = (0.28 * Math.min(1, t)).toFixed(3);
      if (!busy) { themePage.style.transform = ''; return false; }
      return true;
    });
  }

  function hideThemeUI() {
    if (!themeOpen) return;
    themeOpen = false;
    const W = window.innerWidth;
    const p = M.makeSpring(1, M.folme(0.95, 0.28), 0.003); p.t = 0;
    M.addJob(dt => {
      if (themeOpen) return false;
      const busy = M.stepSpring(p, dt);
      const t = Math.max(0, p.v);
      themePage.style.transform = `translateX(${((1 - t) * W).toFixed(1)}px)`;
      themeScrim.style.opacity = (0.28 * Math.min(1, t)).toFixed(3);
      if (!busy || t <= 0.01) {
        themePage.classList.remove('open');
        themeScrim.classList.remove('open');
        themePage.style.transform = '';
        themePage.setAttribute('aria-hidden', 'true');
        return false;
      }
      return true;
    });
  }

  function openThemePage(opts) {
    if (themeOpen) return;
    if (opts && opts.replace) replaceNav({ tab: curTab, sub: 'theme', ov: null });
    else pushNav({ tab: curTab, sub: 'theme', ov: null });
    showThemeUI();
  }
  $('#themeBackBtn').onclick = () => { M.haptics(6); goBack(); };
  $('#topbarBackBtn').onclick = () => { M.haptics(6); goBack(); };

  // Left-edge swipe-to-dismiss on Theme sub-page (enableSwipeDismiss)
  let swStart = null, swDx = 0;
  themePage.addEventListener('touchstart', e => {
    if (!themeOpen || e.touches.length !== 1 || e.touches[0].clientX > 36) return;
    swStart = e.touches[0].clientX; swDx = 0;
  }, { passive: true });
  themePage.addEventListener('touchmove', e => {
    if (swStart === null) return;
    swDx = Math.max(0, e.touches[0].clientX - swStart);
    themePage.style.transform = `translateX(${swDx.toFixed(1)}px)`;
    themeScrim.style.opacity = (0.28 * (1 - Math.min(1, swDx / window.innerWidth))).toFixed(3);
  }, { passive: true });
  themePage.addEventListener('touchend', () => {
    if (swStart === null) return;
    swStart = null;
    if (swDx > window.innerWidth * 0.28) goBack();
    else {
      const p = M.makeSpring(swDx / window.innerWidth, M.folme(0.95, 0.25), 0.002); p.t = 0;
      M.addJob(dt => {
        const busy = M.stepSpring(p, dt);
        themePage.style.transform = p.v > 0.001 ? `translateX(${(p.v * window.innerWidth).toFixed(1)}px)` : '';
        themeScrim.style.opacity = (0.28 * (1 - p.v)).toFixed(3);
        return busy;
      });
    }
  }, { passive: true });

  /* =========================================================================
     Keyboard Dock Guard & Navigation
     ========================================================================= */
  (function setupKeyboardDockGuard() {
    let maxH = window.innerHeight;
    function updateKbdState() {
      const vvH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      if (vvH > maxH) maxH = vvH;
      const active = document.activeElement;
      const isInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
      const shrunk = (maxH - vvH) > 140;
      root.classList.toggle('m-kbd-open', Boolean(isInput && (shrunk || active === findEl)));
    }
    window.addEventListener('focusin', () => setTimeout(updateKbdState, 80));
    window.addEventListener('focusout', () => setTimeout(updateKbdState, 80));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', updateKbdState);
    else window.addEventListener('resize', updateKbdState);
  })();

  const TITLES = ['Idle Charge', 'Apps', 'Battery', 'Settings'];
  function applyTabUI(i) {
    const idx = i >= 0 && i < TITLES.length ? i : 0;
    curTab = idx;
    $$('.m-tab-pane').forEach((s, j) => s.classList.toggle('active', idx === j));
    $$('.lg-items .m-nav-item').forEach((b, j) => b.classList.toggle('active', idx === j));
    const t = TITLES[idx] || 'Idle Charge';
    $('#largeTitle').textContent = $('#topbarTitle').textContent = t;
    renderTopbarActions();
    window.scrollTo({ top: 0, behavior: 'auto' });
    M.updateTopBarVisuals();
    if (idx === 1) loadApps();
  }

  function applyNavState(st) {
    const s = st && st.icNav ? st : { icNav: 1, tab: 0, sub: null, ov: null, depth: 0 };
    if (s.ov !== 'dlg' && $('#modalBg').classList.contains('open')) M.closeDialog();
    if (s.ov !== 'dd' && $('#ddBg').classList.contains('open')) M.closePopup();
    if (s.sub === 'theme') showThemeUI();
    else if (themeOpen) hideThemeUI();
    if (s.sub === 'search') showSearchUI();
    else if (searchOpen) hideSearchUI();
    if (s.tab !== curTab) applyTabUI(s.tab);
  }

  function selectTab(i, opts) {
    const idx = i >= 0 && i < TITLES.length ? i : 0;
    const replace = Boolean(opts && opts.replace);
    if (idx === curTab && !replace && !themeOpen && !searchOpen) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (idx === 0 && !replace) {
      if (navDepth > 0) {
        if (useHistory) {
          try { history.go(-navDepth); return; } catch (e) { useHistory = false; }
        }
        memStack.length = 1;
        navDepth = 0;
        applyNavState(memStack[0]);
        return;
      }
      applyNavState({ icNav: 1, tab: 0, sub: null, ov: null, depth: 0 });
      return;
    }
    if (replace) replaceNav({ tab: idx, sub: null, ov: null });
    else pushNav({ tab: idx, sub: null, ov: null });
    applyNavState({ icNav: 1, tab: idx, sub: null, ov: null, depth: navDepth });
  }

  window.addEventListener('popstate', e => {
    const s = e.state && e.state.icNav ? e.state : { icNav: 1, tab: 0, sub: null, ov: null, depth: 0 };
    navDepth = typeof s.depth === 'number' ? Math.max(0, s.depth) : 0;
    applyNavState(s);
  });

  async function refreshAll() {
    M.haptics(8);
    await load();
    if (curTab === 1) await loadApps(true);
  }

  let logLines = 120;
  async function loadLog() {
    $('#logBar').classList.add('show');
    const r = await sh(`log ${logLines}`);
    $('#log').textContent = r.e ? (r.o || 'Failed to read log') : (r.o || 'Log is empty');
  }

  document.addEventListener('click', e => {
    const at = s => e.target.closest(s);
    let el;
    if ((el = at('[data-help]'))) {
      e.stopPropagation();
      M.haptics(6);
      openHelp(el.dataset.help);
    } else if ((el = at('.m-row[data-k]'))) {
      const k = el.dataset.k;
      if (k === '__theme__') { M.haptics(6); openThemePage(); return; }
      if (getVal(k) === undefined) return;
      const o = SPEC[k][2];
      if (o) {
        M.haptics(6);
        const html = buildMenuHtml(o.map(([v, t]) => [String(v), t, v == getVal(k)]));
        openMenuNav('arc', el, html, v => {
          popMenuEntry();
          set(k, isNaN(v) ? v : +v);
        });
      } else {
        set(k, getVal(k) == 1 ? 0 : 1);
      }
    } else if ((el = at('[data-app]'))) {
      toggleApp(el.dataset.app);
    } else if ((el = at('[data-mode]'))) {
      set('mode', el.dataset.mode);
    } else if ((el = at('.lg-items [data-tab]'))) {
      M.haptics(6);
      selectTab(+el.dataset.tab);
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if ($('#modalBg').classList.contains('open') || $('#ddBg').classList.contains('open') || searchOpen || themeOpen || curTab !== 0) {
        goBack();
      }
    }
  });

  $('#logb').onclick = () => { M.haptics(6); loadLog(); };
  $('#logRefresh').onclick = () => { M.haptics(6); loadLog(); };
  $('#logMore').onclick = () => {
    M.haptics(6);
    logLines = logLines === 120 ? 400 : 120;
    $('#logMore').textContent = logLines === 120 ? '400 lines' : '120 lines';
    loadLog();
  };
  $('#logCopy').onclick = async () => {
    M.haptics(6);
    const txt = $('#log').textContent || '';
    if (!txt) { toast('Log is empty'); return; }
    try {
      await navigator.clipboard.writeText(txt);
      toast('Log copied');
    } catch (ex) {
      toast('Copy failed');
    }
  };
  $('#logClear').onclick = async () => {
    M.haptics(8);
    const r = await sh('logclear');
    $('#log').textContent = r.o || 'Log cleared';
    toast(r.e ? 'Failed to clear log' : 'Log cleared');
  };

  TE.darkMQ.onchange = () => {
    if (P.theme === 'system') {
      TE.applyTheme(P);
      if (themeOpen) renderThemePage();
    }
  };

  replaceNav({ tab: 0, sub: null, ov: null });
  applyTabUI(0);
  paint();
  load();
  setInterval(() => {
    if (!document.hidden && !$('#ddBg').classList.contains('open') && !$('#modalBg').classList.contains('open')) {
      load();
    }
  }, 1500);
})();
