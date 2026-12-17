(function () {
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

  function polishCopy() {
    document.querySelectorAll('.events-registration-dialog time').forEach(function (el) {
      if (el.textContent && el.textContent.indexOf('Europe/Moscow') !== -1) {
        el.textContent = el.textContent.replace(/Europe\/Moscow/g, 'МСК');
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
    polishCopy();
    new MutationObserver(function () {
      syncNativeChrome();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
    if (document.body) {
      new MutationObserver(function () {
        polishCopy();
      }).observe(document.body, { childList: true, subtree: true });
    }
  });
})();
