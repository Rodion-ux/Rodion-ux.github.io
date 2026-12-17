(function () {
  var EYE_SVG = '<svg data-v24-injected="1" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
  var BACK_SVG = '<svg data-v24-injected="1" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="m11 18-6-6 6-6"/></svg>';
  var CHECK_SVG = '<svg data-v24-injected="1" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M22 12c0 5.523-4.477 10-10 10S2 17.523 2 12 6.477 2 12 2s10 4.477 10 10Zm-5.97-3.03a.75.75 0 0 1 0 1.06l-5 5a.75.75 0 0 1-1.06 0l-2-2a.75.75 0 1 1 1.06-1.06l1.47 1.47 4.47-4.47a.75.75 0 0 1 1.06 0Z" clip-rule="evenodd"/></svg>';
  var FLAME_SRC = '/build/assets/clubhub-flame-C_XH4Ts1.svg';

  function expandHex(v) {
    return String(v || '').trim().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, '#$1$1$2$2$3$3');
  }
  function ruNoun(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    var word = (m10 === 1 && m100 !== 11) ? one : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? few : many;
    return n + ' ' + word;
  }

  /* ── 1. Hierarchy-Aware TMA BackButton Controller (Zero Ping-Pong Loops) ── */
  function cleanUrl(u) {
    return String(u || (location.pathname + location.search)).split('#')[0];
  }
  function parseRoute(u) {
    var raw = cleanUrl(u);
    var parts = raw.split('?');
    return { path: (parts[0] || '/').replace(/\/+$/, '') || '/', query: new URLSearchParams(parts[1] || '') };
  }
  function routeDepth(u) {
    var r = parseRoute(u);
    var p = r.path, q = r.query;
    if (p === '/admin' || p === '/platform' || p === '/platform/communities' || /^\/app(?:\/(?:chooser|communities))?$/.test(p) || p === '/login') return 0;
    if (/^\/participant\/entry\/[a-z0-9-]+$/.test(p)) return (q.has('step') || q.has('activation') || q.has('checkout') || q.has('payment_id')) ? 2 : 0;
    if (/^\/app\/(security|payments|switch-account|profile\/notifications|draft-merge\/[0-9a-f-]{36})$/.test(p)) return 10;
    if (/^\/admin\/communities\/[1-9]\d*$/.test(p) || /^\/app\/communities\/[1-9]\d*\/(dashboard|welcome)$/.test(p)) return 1;
    if (p === '/admin/finance') return /^[1-9]\d*$/.test(q.get('community_id') || '') ? 2 : 1;
    if (/^\/platform\/(users|legal-documents|finance|communities\/new)$/.test(p)) return 1;
    var am = p.match(/^\/admin\/communities\/[1-9]\d*\/(.+)$/);
    if (am) {
      var rest = am[1];
      if (rest === 'cohorts') return 3;
      if (rest === 'crm' && (/^[1-9]\d*$/.test(q.get('member') || '') || q.get('view') === 'applications')) return 3;
      if (rest.indexOf('/') === -1) return 2;
      if (/^offers\/[1-9]\d*\/leads\/[1-9]\d*$/.test(rest)) return 5;
      if (/^offers\/[1-9]\d*\/leads$/.test(rest)) return 4;
      return 3;
    }
    if (/^\/app\/communities\/[1-9]\d*\/feed/.test(p) && q.get('management') === 'author') return 3;
    var cm = p.match(/^\/app\/communities\/[1-9]\d*\/(.+)$/);
    if (cm) {
      var crest = cm[1];
      if (crest === 'author' || /^offers\/[1-9]\d*$/.test(crest)) return 3;
      if (crest.indexOf('/') === -1) return 2;
      var from = q.get('from') || '';
      if (/^\/app\/communities\/[1-9]\d*\/(feed|events|materials|networking)\/[1-9]\d*/.test(from)) return 4;
      return 3;
    }
    return 2;
  }

  function routeParent(u) {
    var r = parseRoute(u);
    var p = r.path, q = r.query;
    if (p === '/admin' || p === '/platform' || p === '/platform/communities' || /^\/app(?:\/(?:chooser|communities))?$/.test(p) || p === '/login') return null;
    if (/^\/participant\/entry\/([a-z0-9-]+)$/.test(p)) {
      return (q.has('step') || q.has('activation') || q.has('checkout') || q.has('payment_id')) ? p : null;
    }
    if (/^\/app\/(security|payments|switch-account|profile\/notifications|draft-merge\/[0-9a-f-]{36})$/.test(p)) return '/app/communities/1/dashboard';
    if (p === '/admin/finance') {
      var cid = q.get('community_id');
      return (cid && /^[1-9]\d*$/.test(cid)) ? ('/admin/communities/' + cid) : '/admin';
    }
    var af = p.match(/^\/app\/communities\/([1-9]\d*)\/feed/);
    if (af && q.get('management') === 'author') return '/admin/communities/' + af[1] + '/feed';
    var am = p.match(/^\/admin\/communities\/([1-9]\d*)(?:\/(.+))?$/);
    if (am) {
      var base = '/admin/communities/' + am[1];
      var sec = am[2];
      if (!sec) return '/admin';
      if (sec === 'cohorts') return base + '/crm';
      if (sec === 'crm' && (/^[1-9]\d*$/.test(q.get('member') || '') || q.get('view') === 'applications')) {
        var nq = new URLSearchParams(q);
        nq.delete('member');
        nq.delete('view');
        return base + '/crm' + (nq.toString() ? '?' + nq.toString() : '');
      }
      if (sec.indexOf('/') === -1) return base;
      if (/^events\//.test(sec)) return base + '/events';
      var lead = sec.match(/^offers\/([1-9]\d*)\/leads\/[1-9]\d*$/);
      if (lead) return base + '/offers/' + lead[1] + '/leads';
      var offLeads = sec.match(/^offers\/([1-9]\d*)\/leads$/);
      if (offLeads) return base + '/offers/' + offLeads[1];
      if (/^offers\//.test(sec)) return base + '/offers';
      return base;
    }
    var cm = p.match(/^\/app\/communities\/([1-9]\d*)\/(.+)$/);
    if (cm) {
      var cbase = '/app/communities/' + cm[1];
      var csec = cm[2];
      if (csec === 'dashboard' || csec === 'welcome') return null;
      if (csec === 'author') return cbase + '/offer';
      if (/^offers\/[1-9]\d*$/.test(csec)) return cbase + '/dashboard';
      if (csec === 'profile' && q.get('edit') === '1') {
        var rmode = q.get('return_mode');
        if (rmode === 'swipe' || rmode === 'ai' || rmode === 'catalog') return cbase + '/members?mode=' + rmode;
      }
      var det = csec.match(/^(events|members|feed|materials|networking)\/(.+)$/);
      if (det) {
        var fromParam = q.get('from');
        if (fromParam && fromParam.indexOf('/app/communities/') === 0) return fromParam;
        if (fromParam === 'matches') return cbase + '/networking';
        var dq = new URLSearchParams(q);
        dq.delete('comment_id'); dq.delete('compose'); dq.delete('management'); dq.delete('from');
        return cbase + '/' + det[1] + (dq.toString() ? '?' + dq.toString() : '');
      }
      return cbase + '/dashboard';
    }
    return null;
  }

  // Track monotonic history trail so we know whether the user came from /adminchooser or opened club directly
  var trail = [{ url: cleanUrl(), index: (history.state && typeof history.state.edplaceIndex === 'number') ? history.state.edplaceIndex : 0 }];
  var cameFromAdminChooser = parseRoute().path === '/admin';

  function recordRouteChange() {
    var cur = cleanUrl();
    var idx = (history.state && typeof history.state.edplaceIndex === 'number') ? history.state.edplaceIndex : trail.length;
    var p = parseRoute(cur).path;
    if (p === '/admin') cameFromAdminChooser = true;
    // Trim trail to current index
    while (trail.length > 0 && trail[trail.length - 1].index >= idx) trail.pop();
    trail.push({ url: cur, index: idx });
  }

  function getActiveOverlayCloser() {
    var menu = document.querySelector('dialog.cabinet-menu[open]');
    if (menu) {
      return function () {
        var btn = menu.querySelector('.cabinet-menu-close');
        if (btn instanceof HTMLElement) btn.click(); else menu.close();
      };
    }
    var dlg = document.querySelector('dialog.kit-overlay[open]');
    if (dlg) {
      return function () {
        var btn = dlg.querySelector('button[aria-label*="Закрыть"], .storefront-preview-controls button, .crm-filter-heading button, .networking-sheet-heading button');
        if (btn instanceof HTMLElement) btn.click();
        else {
          var ev = new Event('cancel', { cancelable: true });
          dlg.dispatchEvent(ev);
          if (!ev.defaultPrevented && dlg.open) dlg.close();
        }
      };
    }
    var preview = document.querySelector('.welcome-preview-shell');
    if (preview) {
      return function () {
        cleanupInjected(preview);
        var btn = preview.querySelector('#welcome-preview-close, .welcome-preview-return button, button[aria-label="Вернуться в кабинет автора"], button[aria-label="Закрыть предпросмотр"]');
        if (btn instanceof HTMLElement) btn.click();
      };
    }
    var inlineClose = document.querySelector(
      '.author-legal-editor button.author-legal-close, ' +
      '.feed-moderation-detail button.feed-moderation-close, ' +
      '.access-create:not([hidden]) button.access-return, ' +
      '.crm-introduction-detail .author-header-back, ' +
      '.crm-secondary-editor .crm-detail-actions button[type="button"], ' +
      '.crm-member-action .crm-detail-actions button[type="button"], ' +
      '.profile-editor .profiles-editor-header button, ' +
      '.meeting-proposal button[type="button"]:last-of-type'
    );
    if (inlineClose instanceof HTMLElement && inlineClose.offsetParent !== null) {
      return function () { inlineClose.click(); };
    }
    return null;
  }

  function shouldShowNativeBack() {
    if (getActiveOverlayCloser()) return true;
    var cur = cleanUrl();
    var r = parseRoute(cur);
    if (r.path === '/admin' || r.path === '/platform' || r.path === '/platform/communities' || /^\/app(?:\/(?:chooser|communities))?$/.test(r.path) || r.path === '/login') {
      return false;
    }
    if (/^\/app\/communities\/[1-9]\d*\/(dashboard|welcome)$/.test(r.path)) {
      return false;
    }
    if (/^\/admin\/communities\/[1-9]\d*$/.test(r.path)) {
      // Only show Back on AuthorHome if the user navigated here from /admin chooser in this session
      if (!cameFromAdminChooser) return false;
      for (var i = trail.length - 2; i >= 0; i--) {
        if (parseRoute(trail[i].url).path === '/admin') return true;
      }
      return false;
    }
    return routeParent(cur) !== null;
  }

  function spaReplaceNavigate(targetHref) {
    cleanupInjected(document);
    cameFromAdminChooser = parseRoute(targetHref).path === '/admin' ? true : cameFromAdminChooser;
    if (/^\/admin\/communities\/[1-9]\d*$/.test(parseRoute(targetHref).path)) {
      var hasAdminInTrail = trail.some(function (t) { return parseRoute(t.url).path === '/admin'; });
      if (!hasAdminInTrail) cameFromAdminChooser = false;
    }
    var nextState = { edplaceIndex: 0 };
    history.replaceState(nextState, '', targetHref);
    trail = [{ url: cleanUrl(targetHref), index: 0 }];
    window.dispatchEvent(new PopStateEvent('popstate', { state: nextState }));
    window.scrollTo({ top: 0 });
  }

  function performSmartBack() {
    if (!shouldShowNativeBack()) {
      syncBackVisibility();
      return;
    }
    var overlayCloser = getActiveOverlayCloser();
    if (overlayCloser) {
      overlayCloser();
      setTimeout(syncBackVisibility, 30);
      return;
    }
    var cur = cleanUrl();
    var curDepth = routeDepth(cur);
    var parent = routeParent(cur);
    if (!parent) {
      syncBackVisibility();
      return;
    }
    var curIdx = (history.state && typeof history.state.edplaceIndex === 'number') ? history.state.edplaceIndex : (trail.length - 1);
    var parentPath = parseRoute(parent).path;

    // Look for a genuinely shallower ancestor in the live history trail
    for (var i = trail.length - 2; i >= 0; i--) {
      var item = trail[i];
      var d = routeDepth(item.url);
      if (d < curDepth && (curDepth === 10 || parseRoute(item.url).path === parentPath)) {
        var delta = item.index - curIdx;
        if (delta < 0) {
          cleanupInjected(document);
          history.go(delta);
          return;
        }
      }
    }
    // No shallower entry in history (e.g. direct deep link): replace cleanly so zero ping-pong can occur!
    spaReplaceNavigate(parent);
  }

  var realBack = null;
  var wrappedApps = new WeakSet();

  function syncBackVisibility() {
    if (!realBack) return;
    try {
      if (shouldShowNativeBack()) realBack.show();
      else realBack.hide();
    } catch (_) {}
  }

  function installSmartBackButton(tg) {
    if (!tg || !tg.BackButton || wrappedApps.has(tg)) return;
    var bb = tg.BackButton;
    if (!bb.show || !bb.hide || !bb.onClick || !bb.offClick) return;
    wrappedApps.add(tg);

    var origShow = bb.show.bind(bb);
    var origHide = bb.hide.bind(bb);
    var origOnClick = bb.onClick.bind(bb);
    var origOffClick = bb.offClick.bind(bb);
    realBack = { show: origShow, hide: origHide };

    var appCallbacks = [];
    origOnClick(function () {
      performSmartBack();
    });

    bb.onClick = function (cb) {
      if (typeof cb === 'function' && appCallbacks.indexOf(cb) === -1) appCallbacks.push(cb);
      return bb;
    };
    bb.offClick = function (cb) {
      var idx = appCallbacks.indexOf(cb);
      if (idx !== -1) appCallbacks.splice(idx, 1);
      return bb;
    };
    bb.show = function () {
      syncBackVisibility();
      return bb;
    };
    bb.hide = function () {
      syncBackVisibility();
      return bb;
    };
    syncBackVisibility();
  }

  // Hook history mutations so trail & BackButton visibility stay 100% in sync
  var origPushState = history.pushState;
  var origReplaceState = history.replaceState;
  history.pushState = function () {
    var res = origPushState.apply(this, arguments);
    recordRouteChange();
    setTimeout(syncBackVisibility, 0);
    return res;
  };
  history.replaceState = function () {
    var res = origReplaceState.apply(this, arguments);
    recordRouteChange();
    setTimeout(syncBackVisibility, 0);
    return res;
  };
  window.addEventListener('popstate', function () {
    recordRouteChange();
    setTimeout(syncBackVisibility, 0);
  });

  if (window.Telegram && window.Telegram.WebApp) {
    installSmartBackButton(window.Telegram.WebApp);
  }
  var tgPoll = setInterval(function () {
    if (window.Telegram && window.Telegram.WebApp) {
      installSmartBackButton(window.Telegram.WebApp);
      syncNativeChrome();
      clearInterval(tgPoll);
    }
  }, 40);
  setTimeout(function () { clearInterval(tgPoll); }, 10000);

  /* ── 2. Native Telegram Chrome Theme Sync ── */
  function syncNativeChrome() {
    var tg = window.Telegram && window.Telegram.WebApp;
    if (!tg) return;
    installSmartBackButton(tg);
    try { if (!tg.isExpanded && tg.expand) tg.expand(); } catch (_) {}
    var root = document.documentElement;
    var pref = null;
    try { pref = localStorage.getItem('edplace-theme-preference'); } catch (_) {}
    if ((!pref || pref === 'system') && (tg.colorScheme === 'dark' || tg.colorScheme === 'light')) {
      if (root.dataset.theme !== tg.colorScheme) root.dataset.theme = tg.colorScheme;
    }
    var cs = getComputedStyle(root);
    var canvas = expandHex(cs.getPropertyValue('--kit-section-canvas') || cs.getPropertyValue('--kit-light'));
    if (!canvas) return;
    try { if (tg.setBackgroundColor) tg.setBackgroundColor(canvas); } catch (_) {}
    try { if (tg.setBottomBarColor) tg.setBottomBarColor(canvas); } catch (_) {}
    try { if (tg.setHeaderColor) tg.setHeaderColor(canvas); } catch (_) {}
  }

  function cleanupInjected(scope) {
    (scope || document).querySelectorAll('[data-v23-injected="1"], [data-v24-injected="1"]').forEach(function (el) {
      el.remove();
    });
    document.querySelectorAll('.author-home:not(.welcome-preview-shell)').forEach(function (el) {
      el.classList.remove('participant-shell', 'shell-cabinet', 'club-workspace-shell');
    });
  }

  /* ── 3. Non-Destructive DOM Enhancements for v23 + v24 UX/UI Features ── */
  function enhanceWelcomePreview() {
    var mgmt = document.querySelector('.management-shell');
    var previewShell = document.querySelector('.welcome-preview-shell');

    document.querySelectorAll('.author-home:not(.welcome-preview-shell)').forEach(function (el) {
      el.classList.remove('participant-shell', 'shell-cabinet', 'club-workspace-shell');
      el.querySelectorAll('[data-v24-injected="1"], [data-v23-injected="1"]').forEach(function (inj) {
        if (inj.classList.contains('welcome-preview-toolbar') || inj.classList.contains('welcome-preview-masthead')) inj.remove();
      });
    });

    if (mgmt) {
      if (previewShell) {
        if (!mgmt.classList.contains('welcome-fullscreen')) mgmt.classList.add('welcome-fullscreen');
      } else if (mgmt.classList.contains('welcome-fullscreen') && !location.pathname.endsWith('/welcome')) {
        mgmt.classList.remove('welcome-fullscreen');
      }
    }
    if (!previewShell) return;

    if (!previewShell.classList.contains('club-workspace-shell')) {
      previewShell.classList.add('participant-shell', 'shell-cabinet', 'club-workspace-shell');
    }

    var legacyReturn = previewShell.querySelector(':scope > .welcome-preview-return');
    if (legacyReturn && !previewShell.querySelector(':scope > .welcome-preview-toolbar')) {
      var origBtn = legacyReturn.querySelector('button');
      var toolbar = document.createElement('header');
      toolbar.className = 'welcome-preview-toolbar';
      toolbar.setAttribute('data-v24-injected', '1');
      toolbar.innerHTML =
        '<div class="welcome-preview-label">' +
          '<span class="welcome-preview-badge">' + EYE_SVG + 'Предпросмотр главной</span>' +
          '<span>Сохранённый черновик · глазами участника</span>' +
        '</div>' +
        '<div class="welcome-preview-actions">' +
          '<button type="button" class="kit-action kit-action--secondary" aria-label="Вернуться в кабинет автора">' + BACK_SVG + '<span>Назад</span></button>' +
        '</div>';
      var proxyBtn = toolbar.querySelector('button');
      if (proxyBtn && origBtn) {
        proxyBtn.addEventListener('click', function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          cleanupInjected(previewShell);
          origBtn.click();
        });
      }
      previewShell.insertBefore(toolbar, legacyReturn);
    }

    var existingToolbar = previewShell.querySelector(':scope > .welcome-preview-toolbar:not([data-v24-injected])');
    if (existingToolbar && !existingToolbar.dataset.v24Enhanced) {
      existingToolbar.dataset.v24Enhanced = '1';
      var labelStrong = existingToolbar.querySelector('.welcome-preview-label > strong');
      if (labelStrong) {
        labelStrong.classList.add('welcome-preview-badge');
        if (!labelStrong.querySelector('svg')) labelStrong.insertAdjacentHTML('afterbegin', EYE_SVG);
      }
      var closeBtn = existingToolbar.querySelector('#welcome-preview-close');
      if (closeBtn) {
        closeBtn.setAttribute('aria-label', 'Закрыть предпросмотр');
        if (!closeBtn.querySelector('svg')) closeBtn.insertAdjacentHTML('afterbegin', BACK_SVG);
      }
    }

    var dash = previewShell.querySelector(':scope > .participant-dashboard');
    if (dash && !previewShell.querySelector(':scope > .welcome-preview-masthead')) {
      var clubName = (document.querySelector('.management-heading strong') && document.querySelector('.management-heading strong').textContent) || 'Продуктовая стратегия';
      if (clubName === 'Ваши сообщества' || clubName === 'Финансы и документы') clubName = 'Продуктовая стратегия';
      var masthead = document.createElement('div');
      masthead.className = 'welcome-preview-masthead';
      masthead.setAttribute('data-v24-injected', '1');
      masthead.innerHTML =
        '<span class="welcome-preview-mark is-brand" aria-hidden="true">' +
          '<img class="participant-brand-flame" src="' + FLAME_SRC + '" alt="" width="36" height="36">' +
        '</span>' +
        '<div class="welcome-preview-identity">' +
          '<strong></strong>' +
          '<small>КлабХаб · сообщество</small>' +
        '</div>';
      masthead.querySelector('strong').textContent = clubName;
      previewShell.insertBefore(masthead, dash);
    }
  }

  function spaPushNavigate(href) {
    var cur = cleanUrl();
    if (href === cur) return;
    var idx = ((history.state && typeof history.state.edplaceIndex === 'number') ? history.state.edplaceIndex : 0) + 1;
    var st = Object.assign({}, history.state || {}, { edplaceIndex: idx });
    history.pushState(st, '', href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: st }));
    window.scrollTo({ top: 0 });
  }

  function enhanceV24Flows() {
    var r = parseRoute();

    // 1. Club context bottom navbar on /admin/finance?community_id=:id
    var mgmt = document.querySelector('.management-shell.management-author');
    if (mgmt) {
      var cid = r.path === '/admin/finance' ? r.query.get('community_id') : null;
      if (cid && /^[1-9]\d*$/.test(cid)) {
        mgmt.setAttribute('data-v24-club-finance', cid);
        var origBottom = mgmt.querySelector(':scope > .management-bottom:not([data-v24-injected])');
        if (origBottom && !mgmt.querySelector(':scope > .management-bottom[data-v24-injected="1"]')) {
          var home = '/admin/communities/' + cid;
          var nav = document.createElement('nav');
          nav.className = 'management-bottom v24-club-finance-bottom';
          nav.setAttribute('aria-label', 'Кабинет автора');
          nav.setAttribute('data-v24-injected', '1');
          nav.innerHTML =
            '<a href="' + home + '"><svg class="solar-icon" width="22" height="22" viewBox="0 0 24 24" fill="none"><g stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="M2 12.204c0-2.289 0-3.433.519-4.381.519-.949 1.468-1.537 3.365-2.715l2-1.241C9.889 2.622 10.892 2 12 2s2.111.622 4.116 1.867l2 1.241c1.897 1.178 2.846 1.766 3.365 2.715.519.948.519 2.092.519 4.38v1.522c0 3.9 0 5.851-1.172 7.063S17.771 22 14 22h-4c-3.771 0-5.657 0-6.828-1.212S2 17.626 2 13.725v-1.521Z"/><path d="M15 18H9"/></g></svg><span>Главная</span></a>' +
            '<a href="' + home + '/crm"><svg class="solar-icon" width="22" height="22" viewBox="0 0 24 24" fill="none"><g stroke="currentColor" stroke-linecap="round" stroke-width="1.5"><circle cx="9" cy="6" r="4"/><path d="M15 9a3 3 0 1 0 0-6"/><ellipse cx="9" cy="17" rx="7" ry="4"/><path d="M18 14c1.754.385 3 1.359 3 2.5 0 1.03-1.014 1.923-2.5 2.37"/></g></svg><span>Люди</span></a>' +
            '<a href="' + home + '/feed"><svg class="solar-icon" width="22" height="22" viewBox="0 0 24 24" fill="none"><g stroke="currentColor" stroke-linecap="round" stroke-width="1.5"><path d="M3 10c0-3.771 0-5.657 1.172-6.828S7.229 2 11 2h2c3.771 0 5.657 0 6.828 1.172S21 6.229 21 10v4c0 3.771 0 5.657-1.172 6.828S16.771 22 13 22h-2c-3.771 0-5.657 0-6.828-1.172S3 17.771 3 14v-4Z"/><path d="M8 10h8m-8 4h5"/></g></svg><span>Контент</span></a>' +
            '<a href="' + home + '/access"><svg class="solar-icon" width="22" height="22" viewBox="0 0 24 24" fill="none"><g stroke="currentColor" stroke-linecap="round" stroke-width="1.5"><circle cx="10" cy="6.5" r="3.5"/><path d="M3 19.5C3 16.462 6.134 14 10 14c2.2 0 4.16.8 5.44 2.05M18 11v6m-3-3h6"/></g></svg><span>Вход</span></a>' +
            '<button type="button" aria-current="page"><svg class="solar-icon" width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg><span>Ещё</span></button>';
          nav.querySelectorAll('a').forEach(function (a) {
            a.addEventListener('click', function (ev) {
              if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
              ev.preventDefault();
              spaPushNavigate(a.getAttribute('href'));
            });
          });
          var moreBtn = nav.querySelector('button');
          if (moreBtn) {
            moreBtn.addEventListener('click', function () {
              var origMore = origBottom.querySelector('button');
              if (origMore) origMore.click();
            });
          }
          mgmt.appendChild(nav);
        }
      } else {
        mgmt.removeAttribute('data-v24-club-finance');
        mgmt.querySelectorAll(':scope > .v24-club-finance-bottom[data-v24-injected="1"]').forEach(function (n) { n.remove(); });
      }
    }

    // 2. Smart compact «Подготовка и условия входа» badge when club is launched
    var prepCard = document.querySelector('.author-home-a02 .author-home-aside > .author-home-preparation:not(.author-home-pages):not(.author-home-pages-desktop)');
    if (prepCard) {
      var stText = (prepCard.querySelector('.author-home-preparation-status') && prepCard.querySelector('.author-home-preparation-status').textContent) || '';
      var isLaunched = stText.indexOf('опубликованы') !== -1;
      if (isLaunched) {
        prepCard.classList.add('v24-prep-launched');
        var h2 = prepCard.querySelector(':scope > h2');
        if (h2 && !prepCard.querySelector('.v24-launched-pill')) {
          var pill = document.createElement('span');
          pill.className = 'kit-status kit-status--success v24-launched-pill';
          pill.setAttribute('data-v24-injected', '1');
          pill.textContent = 'Клуб запущен';
          h2.insertAdjacentElement('afterend', pill);
        }
      }
    }

    // 3. Feed own-request -> «Вопрос решился в клубе? Результаты →»
    var feedMatch = r.path.match(/^\/app\/communities\/([1-9]\d*)\/feed/);
    if (feedMatch && r.query.get('management') !== 'author') {
      var clubId = feedMatch[1];
      document.querySelectorAll('.participant-feed-card.feed-post').forEach(function (card) {
        var isOwnReq = card.hasAttribute('data-own-request');
        if (!isOwnReq) {
          var authorEl = card.querySelector('.feed-post-header strong');
          var badgeEl = card.querySelector('.feed-type-badge, .feed-own-request-label');
          var authorName = (authorEl && authorEl.textContent || '').trim();
          var typeName = (badgeEl && badgeEl.textContent || '').trim();
          if ((authorName === 'Родион Проводин' || typeName === 'Ваш запрос') && (typeName === 'Запрос' || typeName === 'Ваш запрос')) {
            isOwnReq = true;
          }
        }
        var reactions = card.querySelector(':scope > .feed-reactions');
        if (isOwnReq && reactions && !card.querySelector(':scope > .feed-request-outcome-cta')) {
          var row = document.createElement('div');
          row.className = 'feed-request-outcome-cta';
          row.setAttribute('data-v24-injected', '1');
          row.innerHTML =
            '<span class="feed-request-outcome-copy">' + CHECK_SVG + 'Вопрос решился в клубе?</span>' +
            '<a class="feed-request-outcome-link" href="/app/communities/' + clubId + '/request-results">Результаты →</a>';
          var link = row.querySelector('a');
          if (link) {
            link.addEventListener('click', function (ev) {
              if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
              ev.preventDefault();
              ev.stopPropagation();
              spaPushNavigate('/app/communities/' + clubId + '/request-results');
            });
          }
          card.insertBefore(row, reactions);
        }
      });
    }

    // 4. MatchingEmpty -> return_mode link tagging & post-save redirect back to Люди
    if (/^\/app\/communities\/[1-9]\d*\/members$/.test(r.path)) {
      var curMode = r.query.get('mode') === 'ai' ? 'ai' : r.query.get('mode') === 'catalog' ? 'catalog' : 'swipe';
      document.querySelectorAll('.matching-start a[href*="/profile"], .networking-recommendations a[href*="/profile"], .member-directory a[href*="/profile"]').forEach(function (a) {
        var href = a.getAttribute('href') || '';
        if (href.indexOf('return_mode=') === -1) {
          a.dataset.v24ReturnMode = curMode;
        }
      });
    }

    // 5. Welcome.tsx & Storefront.tsx clear Published vs Draft status cards
    var welcomeIdentity = document.querySelector('.author-welcome-editor .welcome-identity');
    if (welcomeIdentity) {
      var badge = welcomeIdentity.querySelector('.welcome-badge');
      var badgeText = (badge && badge.textContent || '').trim();
      var isDirty = badgeText.indexOf('Не сохранено') !== -1 || badgeText.indexOf('не сохранено') !== -1;
      welcomeIdentity.setAttribute('data-v24-state', isDirty ? 'dirty' : 'published');
      var pubPill = welcomeIdentity.querySelector('.v24-welcome-pub-pill');
      if (!isDirty && !pubPill) {
        pubPill = document.createElement('span');
        pubPill.className = 'kit-status kit-status--success v24-welcome-pub-pill';
        pubPill.setAttribute('data-v24-injected', '1');
        pubPill.textContent = 'Главная опубликована';
        welcomeIdentity.insertBefore(pubPill, welcomeIdentity.firstChild);
      } else if (isDirty && pubPill) {
        pubPill.remove();
      }
      var copy = welcomeIdentity.querySelector('.v24-welcome-status-copy');
      if (!copy) {
        copy = document.createElement('p');
        copy.className = 'welcome-status-copy v24-welcome-status-copy';
        copy.setAttribute('data-v24-injected', '1');
        welcomeIdentity.appendChild(copy);
      }
      var nextCopy = isDirty
        ? 'Есть несохранённые изменения в составе блоков главной — сохраните черновик или опубликуйте.'
        : 'Участники видят актуальную опубликованную версию главной. Изменения вступят в силу после публикации.';
      if (copy.textContent !== nextCopy) copy.textContent = nextCopy;
    }

    var sfOverview = document.querySelector('.storefront-editor .storefront-editor-overview');
    if (sfOverview) {
      var noticeText = (sfOverview.querySelector('.kit-notice') && sfOverview.querySelector('.kit-notice').textContent || '').trim();
      var sfDirty = noticeText.indexOf('есть несохранённые') !== -1;
      var sfPub = noticeText.indexOf('опубликованная версия') !== -1;
      var sfPill = sfOverview.querySelector('.v24-sf-status-pill');
      if (!sfPill) {
        sfPill = document.createElement('span');
        sfPill.setAttribute('data-v24-injected', '1');
        sfOverview.insertBefore(sfPill, sfOverview.firstChild);
      }
      sfPill.className = 'kit-status ' + (sfDirty ? 'kit-status--warning' : sfPub ? 'kit-status--success' : 'kit-status--neutral') + ' v24-sf-status-pill';
      var sfLabel = sfDirty ? 'Есть несохранённые правки' : sfPub ? 'Витрина опубликована' : 'Черновик';
      if (sfPill.textContent !== sfLabel) sfPill.textContent = sfLabel;
    }

    // 6. Access.tsx: non-competing «Сохранить настройки» button when mode is unchanged
    var accessForm = document.querySelector('.author-access-details > form');
    if (accessForm) {
      var submitBtn = accessForm.querySelector('button[type="submit"]');
      var unsavedHint = accessForm.querySelector('.access-conditions-card p[role="status"]');
      if (submitBtn) {
        if (unsavedHint) submitBtn.removeAttribute('data-v24-clean-save');
        else submitBtn.setAttribute('data-v24-clean-save', '1');
      }
    }

    // 7. CRM Member Card: Avatar badge with member initials + green active status pill
    var crmStatus = document.querySelector('.crm-member-card > header > .crm-member-status.kit-status--neutral');
    if (crmStatus && /Активное участие/.test(crmStatus.textContent || '')) {
      crmStatus.classList.remove('kit-status--neutral');
      crmStatus.classList.add('kit-status--success');
    }
    var crmIdentity = document.querySelector('.crm-member-card > header > .crm-member-identity');
    if (crmIdentity && !crmIdentity.querySelector('.crm-member-avatar')) {
      var h1 = crmIdentity.querySelector('h1');
      var name = (h1 && h1.textContent || '').trim();
      if (name) {
        var initials = name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(function (w) { return Array.from(w)[0]; }).join('').toUpperCase() || 'У';
        var av = document.createElement('span');
        av.className = 'crm-member-avatar';
        av.setAttribute('aria-hidden', 'true');
        av.setAttribute('data-v24-injected', '1');
        av.textContent = initials;
        crmIdentity.classList.add('v24-crm-grid-identity');
        crmIdentity.insertBefore(av, crmIdentity.firstChild);
      }
    }

    // 8. PersonalHome (/app) & Account workspace: Flame brand mark in mobile masthead
    var personalIdentity = document.querySelector('.account-workspace-shell .shell-mobile-identity .shell-identity');
    if (personalIdentity && !personalIdentity.querySelector('.shell-identity-mark, .v24-personal-flame')) {
      var mark = document.createElement('span');
      mark.className = 'shell-identity-mark v24-personal-flame';
      mark.setAttribute('aria-hidden', 'true');
      mark.setAttribute('data-v24-injected', '1');
      mark.innerHTML = '<span class="participant-logo participant-logo-brand"><img class="participant-brand-flame" src="' + FLAME_SRC + '" alt="" width="36" height="36"></span>';
      personalIdentity.insertBefore(mark, personalIdentity.firstChild);
    }
  }

  function polishCopyAndDisclosures() {
    enhanceWelcomePreview();
    enhanceV24Flows();
    syncBackVisibility();

    document.querySelectorAll('.author-preparation-details.kit-disclosure:not(.kit-disclosure--sheet)').forEach(function (el) {
      el.classList.add('kit-disclosure--sheet');
    });
    document.querySelectorAll('.author-preparation-details > section > a:not(.kit-action)').forEach(function (el) {
      el.classList.add('kit-action', 'kit-action--secondary');
    });
    document.querySelectorAll('.author-offers details.offer-editor-card.kit-disclosure--inline').forEach(function (el) {
      el.classList.remove('kit-disclosure--inline');
      el.classList.add('kit-disclosure--sheet');
    });

    document.querySelectorAll('.events-registration-dialog time, .author-chooser-upcoming p').forEach(function (el) {
      if (el.textContent && el.textContent.indexOf('Europe/Moscow') !== -1) {
        el.innerHTML = el.innerHTML.replace(/Europe\/Moscow/g, 'МСК');
      }
    });
    document.querySelectorAll('.author-curriculum .curriculum-header .kit-field-hint').forEach(function (el) {
      var m = el.textContent && el.textContent.match(/^(\d+)\s+периодов\./);
      if (m) el.textContent = el.textContent.replace(/^(\d+)\s+периодов\./, ruNoun(Number(m[1]), 'период', 'периода', 'периодов') + '.');
    });
    document.querySelectorAll('.curriculum-period-card .kit-field-hint').forEach(function (el) {
      var m = el.textContent && el.textContent.match(/^(\d+)\s+материалов,\s*(\d+)\s+событий$/);
      if (m) el.textContent = ruNoun(Number(m[1]), 'материал', 'материала', 'материалов') + ' · ' + ruNoun(Number(m[2]), 'событие', 'события', 'событий');
    });
    document.querySelectorAll('.access-history .admission-list small').forEach(function (el) {
      if (el.textContent && /^Создано\d/.test(el.textContent)) {
        el.textContent = el.textContent.replace(/^Создано(\d)/, 'Создано: $1');
      }
    });
    document.querySelectorAll('.payment-history-facts dd').forEach(function (el) {
      if (el.textContent && /^\s*·\s*доступ/.test(el.textContent)) {
        el.textContent = el.textContent.replace(/^\s*·\s*д/, 'Д');
      }
    });
    document.querySelectorAll('.payment-subscription-context .payment-status:not(.kit-status)').forEach(function (el) {
      el.classList.add('kit-status', el.textContent.indexOf('включено') !== -1 ? 'kit-status--success' : 'kit-status--neutral');
    });
  }

  var pendingReturnMode = null;

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t instanceof Element) {
      var closePreviewBtn = t.closest('#welcome-preview-close');
      if (closePreviewBtn) {
        cleanupInjected(closePreviewBtn.closest('.welcome-preview-shell'));
      }
      var retLink = t.closest('a[data-v24-return-mode]');
      if (retLink instanceof HTMLElement) {
        pendingReturnMode = retLink.dataset.v24ReturnMode || null;
      }
    }
    if (t instanceof HTMLDialogElement && t.classList.contains('kit-overlay')) {
      var cancelBtn = t.querySelector('button[aria-label*="Закрыть"], .events-registration-actions button');
      if (cancelBtn instanceof HTMLElement) cancelBtn.click();
      else {
        var btns = t.querySelectorAll('button');
        var last = btns[btns.length - 1];
        if (last && /Назад|Закрыть|Отмен|Вернуться/.test(last.textContent || '')) last.click();
      }
      return;
    }
    if (!(t instanceof Element)) return;
    var tab = t.closest('.kit-section-nav button, .payment-tabs button, .kit-filter-chip, .participant-bottom-nav a, .management-bottom a');
    if (tab) {
      try {
        var hf = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.HapticFeedback;
        if (hf && hf.selectionChanged) hf.selectionChanged();
      } catch (_) {}
    }
    var link = t.closest('a[href]');
    if (link instanceof HTMLAnchorElement && window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData) {
      try {
        var u = new URL(link.href, location.origin);
        var host = u.hostname.replace(/^www\./i, '').toLowerCase();
        if ((host === 't.me' || host === 'telegram.me') && window.Telegram.WebApp.openTelegramLink) {
          e.preventDefault();
          window.Telegram.WebApp.openTelegramLink(u.href);
        }
      } catch (_) {}
    }
  }, true);

  window.addEventListener('DOMContentLoaded', function () {
    syncNativeChrome();
    polishCopyAndDisclosures();
    new MutationObserver(function () {
      syncNativeChrome();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
    if (document.body) {
      new MutationObserver(function () {
        polishCopyAndDisclosures();
        // Auto-return to Люди after saving profile when entered via MatchingEmpty
        if (pendingReturnMode) {
          var r = parseRoute();
          var m = r.path.match(/^\/app\/communities\/([1-9]\d*)\/profile$/);
          if (m && document.querySelector('.profiles-save-recommendations')) {
            var mode = pendingReturnMode;
            pendingReturnMode = null;
            spaReplaceNavigate('/app/communities/' + m[1] + '/members?mode=' + mode);
          } else if (!m) {
            pendingReturnMode = null;
          }
        }
      }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] });
    }
  });
})();
