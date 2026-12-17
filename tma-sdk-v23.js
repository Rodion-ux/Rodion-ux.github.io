(function () {
  var EYE_SVG = '<svg data-v23-injected="1" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
  var BACK_SVG = '<svg data-v23-injected="1" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="m11 18-6-6 6-6"/></svg>';
  var FLAME_SRC = '/build/assets/clubhub-flame-C_XH4Ts1.svg';

  function expandHex(v) {
    return String(v || '').trim().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, '#$1$1$2$2$3$3');
  }
  function ruNoun(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    var word = (m10 === 1 && m100 !== 11) ? one : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? few : many;
    return n + ' ' + word;
  }
  function syncNativeChrome() {
    var tg = window.Telegram && window.Telegram.WebApp;
    if (!tg) return;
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

  function cleanupPreviewArtifacts(scope) {
    (scope || document).querySelectorAll('[data-v23-injected="1"]').forEach(function (el) {
      el.remove();
    });
    document.querySelectorAll('.author-home:not(.welcome-preview-shell)').forEach(function (el) {
      el.classList.remove('participant-shell', 'shell-cabinet', 'club-workspace-shell');
    });
  }

  function enhanceWelcomePreview() {
    var mgmt = document.querySelector('.management-shell');
    var previewShell = document.querySelector('.welcome-preview-shell');

    // Clean up if AuthorHome reconciled back to .author-home-a02 on the same root div
    document.querySelectorAll('.author-home:not(.welcome-preview-shell)').forEach(function (el) {
      el.classList.remove('participant-shell', 'shell-cabinet', 'club-workspace-shell');
      el.querySelectorAll('[data-v23-injected="1"]').forEach(function (inj) { inj.remove(); });
    });

    if (mgmt) {
      if (previewShell) {
        if (!mgmt.classList.contains('welcome-fullscreen')) mgmt.classList.add('welcome-fullscreen');
      } else if (mgmt.classList.contains('welcome-fullscreen') && !location.pathname.endsWith('/welcome')) {
        mgmt.classList.remove('welcome-fullscreen');
      }
    }
    if (!previewShell) return;

    // Add participant surface classes directly on previewShell (ZERO DOM reparenting!)
    if (!previewShell.classList.contains('club-workspace-shell')) {
      previewShell.classList.add('participant-shell', 'shell-cabinet', 'club-workspace-shell');
    }

    // 1. AuthorHome preview: inject non-interfering sticky toolbar before .welcome-preview-return
    var legacyReturn = previewShell.querySelector(':scope > .welcome-preview-return');
    if (legacyReturn && !previewShell.querySelector(':scope > .welcome-preview-toolbar')) {
      var origBtn = legacyReturn.querySelector('button');
      var toolbar = document.createElement('header');
      toolbar.className = 'welcome-preview-toolbar';
      toolbar.setAttribute('data-v23-injected', '1');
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
          cleanupPreviewArtifacts(previewShell);
          origBtn.click();
        });
      }
      previewShell.insertBefore(toolbar, legacyReturn);
    }

    // 2. Welcome.tsx preview: keep React's own nodes intact; only style/prepend [data-v23-injected="1"] icons
    var existingToolbar = previewShell.querySelector(':scope > .welcome-preview-toolbar:not([data-v23-injected])');
    if (existingToolbar && !existingToolbar.dataset.v23Enhanced) {
      existingToolbar.dataset.v23Enhanced = '1';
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

    // 3. Inject read-only participant club masthead as a sibling right before .participant-dashboard (never reparenting!)
    var dash = previewShell.querySelector(':scope > .participant-dashboard');
    if (dash && !previewShell.querySelector(':scope > .welcome-preview-masthead')) {
      var clubName = (document.querySelector('.management-heading strong') && document.querySelector('.management-heading strong').textContent) || 'Продуктовая стратегия';
      if (clubName === 'Ваши сообщества') clubName = 'Продуктовая стратегия';
      var masthead = document.createElement('div');
      masthead.className = 'welcome-preview-masthead';
      masthead.setAttribute('data-v23-injected', '1');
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

  function polishCopyAndDisclosures() {
    enhanceWelcomePreview();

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

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t instanceof Element) {
      var closePreviewBtn = t.closest('#welcome-preview-close');
      if (closePreviewBtn) {
        cleanupPreviewArtifacts(closePreviewBtn.closest('.welcome-preview-shell'));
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
    var tab = t.closest('.kit-section-nav button, .payment-tabs button, .kit-filter-chip, .participant-bottom-nav a, .management-bottom-nav a');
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
      }).observe(document.body, { childList: true, subtree: true });
    }
  });
})();
