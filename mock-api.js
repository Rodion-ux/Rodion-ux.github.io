/*
 * ClubHub / EdPlace — SYNTHETIC in-memory demo backend (loopback tests and static stage).
 * Assembled from tests/fixtures/tma-demo/mock/*.js by tests/fixtures/tma-demo/assemble.sh.
 * Every person, name, text, amount, link and image reference here is invented.
 * No network requests are made. Works in browsers and in node:vm (no DOM access on load).
 * Response shapes follow the Laravel controllers/resources of this repository; where the
 * real backend enforces a rule, the mock enforces the same rule (see per-module notes).
 */
(function () {
  'use strict';
  var G = typeof window !== 'undefined' ? window : globalThis;
  var STORE = typeof localStorage !== 'undefined' ? localStorage : null;
  var STATE_KEY = 'clubhub_tma_demo_state_v2';
  var FAULTS_KEY = 'clubhub_tma_demo_faults';
  var DAY = 86400000;
  var adminBase = '/admin/communities/1';
  var clubBase = '/app/communities/1';
  var MODULES = [];
  var HANDLERS = [];
  var MISSES = [];
  G.__clubhubMock = { misses: MISSES, requests: [], version: 'synthetic-1' };

  /* ---------- module registry & routing ---------- */
  function registerModule(name, defaults) { MODULES.push({ name: name, defaults: defaults }); }
  function on(method, pattern, fn) {
    var keys = [];
    var parts = pattern.split('/').map(function (seg) {
      if (seg.charAt(0) === ':') { keys.push(seg.slice(1)); return '([^/]+)'; }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    });
    HANDLERS.push({ method: method.toUpperCase(), re: new RegExp('^' + parts.join('/') + '$'), keys: keys, fn: fn, pattern: pattern });
  }

  /* ---------- time helpers (relative to now: no absolute-date time bombs) ---------- */
  function now() { return Date.now(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoAt(dayOffset, hh, mm) {
    var d = new Date(now() + dayOffset * DAY);
    d.setHours(hh || 0, mm || 0, 0, 0);
    return d.toISOString();
  }
  function dateAt(dayOffset) {
    var d = new Date(now() + dayOffset * DAY);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /* ---------- state ---------- */
  function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function numericKeyed(o) { var k = Object.keys(o); return k.length > 0 && k.every(function (x) { return /^\d+$/.test(x); }); }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function fill(state, defaults) {
    Object.keys(defaults).forEach(function (key) {
      var def = defaults[key];
      if (state[key] === undefined) { state[key] = clone(def); return; }
      // Per-community maps ({1: [...], 2: [...]}): tests may seed one community only.
      if (isPlainObject(state[key]) && isPlainObject(def) && numericKeyed(def)) {
        Object.keys(def).forEach(function (cid) { if (state[key][cid] === undefined) state[key][cid] = clone(def[cid]); });
      }
    });
    return state;
  }
  var cachedDefaults = null;
  function allDefaults() {
    if (!cachedDefaults) {
      cachedDefaults = {};
      MODULES.forEach(function (m) {
        var d = m.defaults ? m.defaults() : {};
        Object.keys(d).forEach(function (k) {
          if (cachedDefaults[k] !== undefined) throw new Error('mock: duplicate default key ' + k + ' in module ' + m.name);
          cachedDefaults[k] = d[k];
        });
      });
    }
    return cachedDefaults;
  }
  function loadState() {
    var raw = null;
    try { raw = STORE ? STORE.getItem(STATE_KEY) : null; } catch (e) { raw = null; }
    var state = {};
    try { state = raw ? JSON.parse(raw) || {} : {}; } catch (e) { state = {}; }
    return fill(state, allDefaults());
  }
  function saveState(state) { try { if (STORE) STORE.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) { /* quota */ } }
  function nextId(state, key) {
    state.__ids = state.__ids || {};
    var current = state.__ids[key] || 1000;
    state.__ids[key] = current + 1;
    return current + 1;
  }
  function communityMap(state, key, cid) {
    if (!isPlainObject(state[key])) state[key] = {};
    if (state[key][cid] === undefined) state[key][cid] = [];
    return state[key][cid];
  }

  /* ---------- responses ---------- */
  function respond(status, body, headers) {
    var h = { 'Content-Type': 'application/json' };
    if (headers) Object.keys(headers).forEach(function (k) { h[k] = headers[k]; });
    var payload = status === 204 || body === undefined ? null : JSON.stringify(body);
    return new Response(payload, { status: status, headers: h });
  }
  function ok(body, headers) { return respond(200, body, headers); }
  function created(body) { return respond(201, body); }
  function noContent() { return respond(204); }
  function fail(status, message, extra) {
    var body = { message: message };
    if (extra) Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });
    return respond(status, body);
  }
  function invalid(errors, message) {
    var first = null;
    Object.keys(errors).some(function (k) { first = errors[k][0]; return true; });
    return respond(422, { message: message || first || 'Проверьте поля формы.', errors: errors });
  }
  function notFound() { return fail(404, 'Не найдено.'); }
  function forbidden(message, code) { return fail(403, message || 'Действие недоступно.', code ? { code: code } : undefined); }
  function conflict(message, extra) { return fail(409, message || 'Данные изменились. Обновите страницу.', extra); }
  function paginate(list, query, perPage) {
    var size = Number(query.get('per_page')) || perPage || 20;
    var page = Math.max(1, Number(query.get('page')) || 1);
    var start = (page - 1) * size;
    var last = Math.max(1, Math.ceil(list.length / size));
    var data = list.slice(start, start + size);
    // Laravel LengthAwarePaginator shape (top level, lib/types.ts Paginated<T>) plus `meta` for resource-style readers.
    return { data: data, current_page: page, last_page: last, per_page: size, total: list.length, from: data.length ? start + 1 : null, to: data.length ? start + data.length : null, meta: { total: list.length, current_page: page, per_page: size, last_page: last } };
  }
  function blob(text, type, filename) {
    var h = { 'Content-Type': type || 'text/csv; charset=utf-8' };
    if (filename) h['Content-Disposition'] = 'attachment; filename="' + filename + '"';
    return new Response(typeof Blob !== 'undefined' ? new Blob([text], { type: h['Content-Type'] }) : text, { status: 200, headers: h });
  }

  /* ---------- request parsing ---------- */
  function parseBody(init) {
    var b = init && init.body;
    if (b === undefined || b === null) return {};
    if (typeof b === 'string') { try { return JSON.parse(b); } catch (e) { return {}; } }
    if (typeof FormData !== 'undefined' && b instanceof FormData) {
      var out = {};
      b.forEach(function (value, key) {
        var k = key.replace(/\[\]$/, '');
        if (key.slice(-2) === '[]') { (out[k] = out[k] || []).push(value); } else { out[k] = value; }
      });
      return out;
    }
    return {};
  }
  function methodOverride(method, body) {
    var m = body && typeof body._method === 'string' ? body._method.toUpperCase() : '';
    return method === 'POST' && (m === 'PUT' || m === 'PATCH' || m === 'DELETE') ? m : method;
  }
  function trimmed(v) { return typeof v === 'string' ? v.trim() : ''; }
  function required(errors, body, field, message) { if (!trimmed(body[field])) errors[field] = [message]; }

  /* ---------- fault injection for loading/error/stale tests ---------- */
  function faultFor(method, path) {
    var list = [];
    try { list = JSON.parse((STORE && STORE.getItem(FAULTS_KEY)) || '[]') || []; } catch (e) { list = []; }
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if ((f.method || 'ANY') !== 'ANY' && f.method !== method) continue;
      if (!new RegExp(f.path).test(path)) continue;
      if (typeof f.times === 'number') {
        if (f.times <= 0) continue;
        f.times -= 1;
        try { STORE.setItem(FAULTS_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ }
      }
      return f;
    }
    return null;
  }
  function globalDelay() {
    try { var v = new URL(G.location.href).searchParams.get('mockDelay'); return v ? Math.min(10000, Number(v) || 0) : 0; } catch (e) { return 0; }
  }
  function later(ms, value) { return ms > 0 ? new Promise(function (resolve) { setTimeout(function () { resolve(value); }, ms); }) : Promise.resolve(value); }

  /* =====================================================================
   * 05-data — shared synthetic people, communities, identity mode, guards.
   * All names are invented; e-mails use the reserved example.test domain;
   * no phone numbers, no external handles, no real links.
   * ===================================================================== */

  /* ---------- identity mode (memory only, re-derived on every page load) ----------
   * author   — user 12, author of communities 1 and 2 and participant of club 1 (default)
   * guest    — signed out (?to=start|return|login, or after POST /auth/logout)
   * verified — user 12 signed in but answered as a non-member on /participant/entry/* */
  var MODE = { identity: 'author', demoCase: null, loginMethod: null, loginEmail: null, route: null };
  G.__clubhubMock.mode = MODE;
  function isGuest() { return MODE.identity === 'guest'; }
  function isPaidCase() { return MODE.demoCase === 'paid'; }

  var CURRENT_USER_ID = 12;
  var CURRENT_EMAIL = 'alex@example.test';

  /* ---------- people ---------- */
  var FIRST = ['Олег', 'Ксения', 'Пётр', 'Вера', 'Глеб', 'Нина', 'Роман', 'Тамара', 'Семён', 'Лидия', 'Фёдор', 'Зоя', 'Борис', 'Алина', 'Марк', 'Юлия', 'Тимур', 'Полина', 'Артём', 'Софья', 'Денис', 'Ева', 'Кирилл', 'Ольга'];
  var LAST_M = ['Соколов', 'Лебедев', 'Козлов', 'Новиков', 'Морозов', 'Волков', 'Зайцев', 'Павлов', 'Семёнов', 'Голубев', 'Виноградов', 'Богданов'];
  var LAST_F = ['Соколова', 'Лебедева', 'Козлова', 'Новикова', 'Морозова', 'Волкова', 'Зайцева', 'Павлова', 'Семёнова', 'Голубева', 'Виноградова', 'Богданова'];
  var FEMALE = { 'Ксения': 1, 'Вера': 1, 'Нина': 1, 'Тамара': 1, 'Лидия': 1, 'Зоя': 1, 'Алина': 1, 'Юлия': 1, 'Полина': 1, 'Софья': 1, 'Ева': 1, 'Ольга': 1 };
  var CITIES = ['Москва', 'Санкт-Петербург', 'Казань', 'Екатеринбург', 'Новосибирск', 'Онлайн'];
  var ROLES = ['Продакт-менеджер', 'Основатель стартапа', 'Маркетолог', 'Дизайнер продукта', 'Аналитик', 'Руководитель направления'];
  var LONG_NAME = 'Александра-Виктория Константинопольская-Преображенская-Новосельцева (тестовое длинное имя)';
  var AVATAR = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="48" fill="#c7d2fe"/><circle cx="48" cy="38" r="16" fill="#6366f1"/><rect x="22" y="60" width="52" height="24" rx="12" fill="#6366f1"/></svg>');

  // Synthetic media used instead of real uploads/files (never /api/... URLs: tests forbid network /api calls).
  var DEMO_IMAGE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#e0e7ff"/><path d="M0 280 L180 150 L320 250 L450 170 L640 300 V360 H0Z" fill="#a5b4fc"/><circle cx="500" cy="90" r="40" fill="#fbbf24"/></svg>');
  var DEMO_PDF = 'data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9iagozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgMjAwIDEyMF0vQ29udGVudHMgNCAwIFIvUmVzb3VyY2VzPDwvRm9udDw8L0YxIDUgMCBSPj4+Pj4+ZW5kb2JqCjQgMCBvYmo8PC9MZW5ndGggNTI+PnN0cmVhbQpCVCAvRjEgMTIgVGYgMjAgNjAgVGQgKFN5bnRoZXRpYyBkZW1vIGRvY3VtZW50KSBUaiBFVAplbmRzdHJlYW0gZW5kb2JqCjUgMCBvYmo8PC9UeXBlL0ZvbnQvU3VidHlwZS9UeXBlMS9CYXNlRm9udC9IZWx2ZXRpY2E+PmVuZG9iagp0cmFpbGVyPDwvUm9vdCAxIDAgUj4+CiUlRU9GCg==';
  function person(id, name, extra) {
    var parts = name.split(' ');
    var p = {
      id: id, name: name, display_name: name, first_name: parts[0], last_name: parts.slice(1).join(' ') || null,
      email: id === CURRENT_USER_ID ? CURRENT_EMAIL : 'member' + id + '@example.test',
      city: CITIES[id % CITIES.length], headline: ROLES[id % ROLES.length],
      about: 'Синтетический профиль для демо-стенда. Интересы: продуктовые исследования, запуск, команда.',
      telegram_username: null, photo_url: null, avatar_url: null
    };
    if (extra) Object.keys(extra).forEach(function (k) { p[k] = extra[k]; });
    return p;
  }
  var USERS = {};
  [
    person(12, 'Алексей Демо', { city: 'Москва', headline: 'Автор клуба «Продуктовая стратегия»' }),
    person(2, 'Дарья Смирнова', { city: 'Москва', headline: 'Продакт-менеджер в B2B SaaS', photo_url: AVATAR, avatar_url: AVATAR }),
    person(3, 'Иван Петров', { city: 'Санкт-Петербург', headline: 'Основатель стартапа' }),
    person(10, 'Мария Кузнецова', { city: 'Казань' }),
    person(11, 'Анна Иванова', { city: 'Онлайн' })
  ].forEach(function (p) { USERS[p.id] = p; });
  // Fillers 4–9, 13–30 for club 1 and 31–38 for community 2 (tenant scoping: disjoint sets).
  var fillerIds = [4, 5, 6, 7, 8, 9].concat(range(13, 30));
  fillerIds.forEach(function (id, i) {
    var first = FIRST[i % FIRST.length];
    var last = (FEMALE[first] ? LAST_F : LAST_M)[i % LAST_M.length];
    USERS[id] = person(id, id === 17 ? LONG_NAME : first + ' ' + last);
  });
  // Community 2 (members 31–38) gets its own names so tenant scoping is visible in every list.
  var SECOND_NAMES = ['Игорь Орлов', 'Елена Крылова', 'Станислав Белов', 'Маргарита Фомина', 'Вадим Титов', 'Дарина Миронова', 'Леонид Гусев', 'Кира Абрамова'];
  range(31, 38).forEach(function (id, i) { USERS[id] = person(id, SECOND_NAMES[i]); });
  function range(a, b) { var out = []; for (var i = a; i <= b; i++) out.push(i); return out; }
  function userById(id) { return USERS[Number(id)] || null; }
  function userBrief(id) {
    var u = userById(id);
    return u ? { id: u.id, name: u.name, display_name: u.name, photo_url: u.photo_url, avatar_url: u.avatar_url } : null;
  }

  /* ---------- communities and membership ---------- */
  var COMMUNITIES = {
    1: { id: 1, name: 'Продуктовая стратегия', slug: 'product', accent_color: '#2563eb', accent_color_end: null, accent_gradient_angle: 135, custom_colors_enabled: false, custom_logo_enabled: true, positioning_complete: true, author_id: 12 },
    2: { id: 2, name: 'Второе сообщество с длинным названием', slug: 'second', accent_color: '#0f766e', accent_color_end: null, accent_gradient_angle: 135, custom_colors_enabled: false, custom_logo_enabled: true, positioning_complete: false, author_id: 12 }
  };
  // Active members per community (user 12 participates in club 1 only).
  var MEMBERS = {
    1: [12, 2, 3, 4, 5, 6, 7, 8, 9].concat(range(13, 30)),
    2: range(31, 38)
  };
  var APPLICANTS = { 1: [10, 11], 2: [] };
  function communityById(cid) { return COMMUNITIES[Number(cid)] || null; }
  function communityBySlug(slug) { var k = Object.keys(COMMUNITIES).filter(function (id) { return COMMUNITIES[id].slug === slug; })[0]; return k ? COMMUNITIES[k] : null; }
  function memberIds(cid) { return (MEMBERS[Number(cid)] || []).slice(); }
  function isMember(cid, uid) { return memberIds(cid).indexOf(Number(uid)) >= 0; }
  // IndependentAuth.php:93 — the DB columns of the community (name and colours change via PUT positioning/branding).
  function sessionCommunity(c, state) {
    var b = state ? brandingFor(state, c.id) : c;
    var s = state && typeof settingsFor === 'function' ? settingsFor(state, c.id) : null;
    return { id: c.id, name: (s && s.name) || c.name, slug: c.slug, accent_color: b.accent_color, accent_color_end: b.accent_color_end, accent_gradient_angle: b.accent_gradient_angle, custom_colors_enabled: b.custom_colors_enabled, custom_logo_enabled: b.custom_logo_enabled };
  }

  /* Branding for cabinet responses (dashboard, admission, settings, welcome, preview).
   * Tests seed state.communityLogos {cid: url} and state.customLogoEnabled {cid: bool}.
   * The guest invitation never reads these (see 10-auth: the invitation literal with an empty branding object). */
  function brandingFor(state, cid) {
    var c = communityById(cid) || COMMUNITIES[1];
    var logos = state.communityLogos || {};
    var enabled = state.customLogoEnabled || {};
    var s = (state.settings && state.settings[c.id]) || {};
    var b = s.branding || {};
    return {
      name: b.name || c.name,
      accent_color: b.accent_color || c.accent_color,
      accent_color_end: b.accent_color_end !== undefined ? b.accent_color_end : c.accent_color_end,
      accent_gradient_angle: b.accent_gradient_angle !== undefined && b.accent_gradient_angle !== null ? b.accent_gradient_angle : c.accent_gradient_angle,
      custom_colors_enabled: b.custom_colors_enabled !== undefined ? b.custom_colors_enabled : c.custom_colors_enabled,
      custom_logo_enabled: enabled[c.id] !== undefined ? Boolean(enabled[c.id]) : (b.custom_logo_enabled !== undefined ? b.custom_logo_enabled : c.custom_logo_enabled),
      welcome_text: b.welcome_text !== undefined ? b.welcome_text : 'Добро пожаловать в клуб. Здесь мы разбираем продукты участников и делимся опытом запусков.',
      logo_url: logos[c.id] !== undefined ? logos[c.id] : (b.logo_url || null)
    };
  }

  /* ---------- session payloads (lib/types.ts Session) ---------- */
  function sessionBody(state) {
    if (isGuest()) {
      return { user: null, csrf_token: 'demo-csrf', communities: [], participant_communities: [], preferredClub: null, destination: null, otp_transaction: null, drafts: [], merge_required: false };
    }
    var u = userById(CURRENT_USER_ID);
    var all = [COMMUNITIES[1], COMMUNITIES[2]].map(function (c) { return sessionCommunity(c, state); });
    return {
      // IndependentAuth.php:93 — the user carries only id/email/is_platform_admin/can_manage_finance (no name).
      // state.phoneOnly: test key, a phone sign-in without an email (users.email is nullable).
      user: { id: u.id, email: state && state.phoneOnly === true ? null : MODE.loginEmail || CURRENT_EMAIL, is_platform_admin: false, can_manage_finance: false },
      csrf_token: 'demo-csrf',
      communities: all,
      // ParticipantEntry::eligibleCommunities (ParticipantEntry.php:10-16): every non-blocked community the user
      // is not banned from — communities the user may enter or apply to, not only memberships.
      participant_communities: all.map(function (c) { return clone(c); }),
      // ParticipantEntry::preferredClub — first entitled membership (none in verified mode).
      preferredClub: MODE.identity === 'verified' ? null : { id: 1, slug: 'product' }, destination: null, otp_transaction: null, drafts: [], merge_required: false
    };
  }

  /* ---------- guards (mirror server rules; see report/maps/mock-contract.md §2, §3) ---------- */
  function needUser() { return isGuest() ? fail(401, 'Войдите, чтобы продолжить.', { code: 'authentication_required' }) : null; }
  // Author cabinet: the community must belong to the current author (tenant scoping).
  function needAuthor(cid) {
    var u = needUser(); if (u) return u;
    var c = communityById(cid);
    if (!c) return notFound();
    if (c.author_id !== CURRENT_USER_ID) return forbidden('Сообщество недоступно.');
    return null;
  }
  // Participant cabinet: user 12 is an active member of club 1 only (ParticipantEntry::authorize, ParticipantEntry.php:70-107).
  // A membership created later by the entry flow (15-participant: state.activation[cid].joined) is honoured:
  // an author's own row is always entitled (ParticipantMembership::authorEntitlement); other non-entitled rows get
  // a coded 403. A community the user has no membership in gets the opaque abort(403) — no code, empty message —
  // which CommunityConsentGate.tsx:121 relies on to look up the application status.
  function needParticipant(cid) {
    var u = needUser(); if (u) return u;
    var c = communityById(cid);
    if (!c) return notFound();
    if (MODE.identity === 'verified') {
      // verified + case=paid: membership 'approved' (15-participant) that is not paid yet → ParticipantEntry.php:90.
      if (c.id === 1 && isPaidCase()) return fail(403, 'Оплаченное участие сейчас не действует.', { code: 'payment_required', destination: '/participant/entry/' + c.slug });
      return fail(403, '');
    }
    if (isMember(c.id, CURRENT_USER_ID)) return null;
    var st = null;
    try { st = loadState(); } catch (e) { st = null; }
    var rec = st && isPlainObject(st.activation) && isPlainObject(st.activation[c.id]) ? st.activation[c.id] : null;
    if (rec && rec.joined) {
      if (c.author_id === CURRENT_USER_ID) return null;
      var mode = st && typeof accessFor === 'function' && accessFor(st, c.id) ? accessFor(st, c.id).mode : 'free';
      if (rec.joined === 'active' && mode !== 'paid') return null;
      if (rec.paid === true) return null;
      return fail(403, 'Ваш текущий статус участия не даёт доступа.', { code: mode === 'paid' ? 'payment_required' : 'participation_required', destination: '/participant/entry/' + c.slug });
    }
    return fail(403, '');
  }

  /* ---------- formatting ---------- */
  function rub(minor) { return Math.round(Number(minor || 0) / 100).toLocaleString('ru-RU').replace(/ |,/g, ' ') + ' ₽'; }

  /* =====================================================================
   * 10-auth — sign-in, sessions, security settings, guest onboarding and the
   * cross-cabinet reads (contract §2.1–§2.6, §3.1, §3.2, platform/dev part of §3.24).
   * Server sources (rules mirrored here, file:line in comments):
   *   app/Actions/IndependentAuth.php, app/Actions/EmailOtp.php, app/Actions/GuestOnboarding.php,
   *   app/Actions/AuthCredentials.php, app/Http/Controllers/{IndependentAuth,GuestOnboarding,
   *   AuthCredential,AuthEvent,ParticipantAdmission,ParticipantHome,PaymentAccessAlert}Controller.php,
   *   app/Http/Middleware/RevocableSession.php, bootstrap/app.php:23-52 (api/auth|guest error codes).
   * State keys owned: loginMethod, otp, guestDraft, authSessions, authCredentials.
   * Every e-mail resolves to the single demo account (user 12); the e-mail code is 123456.
   * Exported helpers: none.
   * ===================================================================== */

  // One page load = one browser session of the demo (identity is re-derived on every load, 99-boot).
  var authEpoch = 'p' + now().toString(36) + Math.random().toString(36).slice(2, 8);
  // Laravel session id stand-in: rotates on login and logout (IndependentAuth.php:68-71,125), which
  // unbinds e-mail OTP transactions started earlier (EmailOtp.php:24,36).
  var authSid = authEpoch + ':0';
  var authSidTurn = 0;
  var authEventLog = [];
  var authHour = 3600000;
  var authDayMs = 86400000;
  var authValidCode = '123456';
  var authUuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // config/authentication.php defaults used by EmailOtp.php:28,57,59,71 and IndependentAuth.php:74,110.
  var authLimits = { otpSeconds: 300, resendSeconds: 60, attempts: 5, emailHour: 5, guestHour: 5, ipHour: 30, recentSeconds: 300, idleDays: 180, absoluteDays: 360, guestDays: 30 };
  // lang/ru/auth_errors.php + server.independent_auth.invalid_code (IndependentAuth.php:14-21).
  var authMessages = {
    generic: 'Не удалось выполнить запрос на вход. Попробуйте ещё раз.',
    invalid_code: 'Неправильный код доступа',
    invalid_email: 'Введите корректный адрес электронной почты.',
    resend_cooldown: 'Код уже отправлен. Подождите немного перед повторной отправкой.',
    send_rate_limited: 'Слишком много запросов на отправку кода. Попробуйте позже.',
    rate_limited: 'Слишком много попыток. Подождите немного и попробуйте снова.',
    otp_attempts_exhausted: 'Попытки ввода исчерпаны. Запросите новый код.',
    authentication_unavailable: 'Вход временно недоступен. Попробуйте позже.',
    authentication_required: 'Войдите в аккаунт, чтобы продолжить.',
    reauthentication_required: 'Для безопасности подтвердите вход ещё раз по почте или с помощью ключа доступа.',
    invalid_credential: 'Не удалось подтвердить вход на устройстве. Повторите попытку или войдите по почте.',
    account_mismatch: 'Этот способ входа не подходит для выбранного аккаунта. Войдите по почте.',
    invalid_transaction: 'Запрос на вход недоступен. Запросите новый код.',
    invalid_authentication_method: 'Этот способ входа недоступен. Войдите по почте.',
    idempotency_key_required: 'Не удалось начать вход. Обновите страницу и попробуйте снова.',
    idempotency_conflict: 'Запрос на вход изменился. Повторите попытку.',
    access_denied: 'Недостаточно прав для выполнения этого действия.',
    not_found: 'Запрошенные данные не найдены.',
    state_conflict: 'Данные изменились. Обновите страницу и попробуйте снова.',
    session_expired: 'Сессия истекла. Обновите страницу и попробуйте снова.',
    validation_failed: 'Проверьте введённые данные и попробуйте снова.'
  };
  var authStatusCodes = { 401: 'authentication_required', 403: 'access_denied', 404: 'not_found', 409: 'state_conflict', 419: 'session_expired', 422: 'validation_failed', 429: 'rate_limited' };
  var authAccountChanged = 'Аккаунт изменился. Обновите страницу.';
  var authGuestFields = ['display_name', 'telegram_username', 'biography', 'city', 'niche', 'competencies', 'help', 'request', 'links', 'matching_visible']; // GuestOnboarding.php:14
  var authGoals = ['networking', 'help', 'experience', 'material', 'event', 'offer']; // ParticipantActivation.php:11
  var authPositioningKeys = ['transformation', 'common_ground', 'value', 'audience', 'activities', 'values']; // ClubStorefront.php:12
  var authReservedUsernames = ['addemoji', 'addlist', 'addstickers', 'addtheme', 'auth', 'boost', 'confirmphone', 'contact', 'giftcode', 'invoice', 'joinchat', 'login', 'mproxy', 'passport', 'proxy', 'resolve', 'setlanguage', 'share', 'socks', 'stars', 'telegram', 'tonsite'];
  // Browser identification strings of the synthetic devices (rendered by Security.tsx deviceName()).
  var authAgents = {
    phone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    tablet: 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
  };
  var authSeedIds = {
    sessions: ['3f6c2a9e-8b41-4d27-9c15-6e0a7b2d4f81', '9a1d5e7c-2f63-4b88-a0d4-1c7e9b3f5a26', 'c4e8b1f0-6d29-4a73-8e5b-7f2a0c9d1e34', '6d2f8a4c-0e57-4b19-93a6-5c1e7d9b2f08'],
    credentials: ['5b7e9c2d-1a34-4f86-b2c9-8d0e6f1a3b57', 'e2a4c6d8-3b5f-4e71-9a0c-2d4f6b8e0a13']
  };

  /* ---------- platform documents shown to guests (GuestOnboarding.php:68-97) ----------
   * Only the two platform documents: cabinet-entry-feed.mjs:101-102 expects exactly two links.
   * The server would append community rules (required) and community privacy/terms (optional)
   * when a community has them (GuestOnboarding.php:78-90) — see open issues of this module. */
  var authLongPolicyUrl = 'https://example.test/legal/personal-data/redakciya-dekabr/polnyj-tekst-soglasiya-na-obrabotku-dannyh-uchastnikov-klubov1'; // exactly 120 characters, one unbroken word
  var authPlatformDocuments = [
    { id: 1, kind: 'terms', version: 1, content: [
      'Пользовательское соглашение платформы КлабХаб для участников и авторов закрытых сообществ: доступ, оплата и модерация',
      '',
      '1. Общие положения',
      'Соглашение регулирует использование платформы участниками и авторами сообществ. Текст подготовлен для демонстрационного стенда и не является офертой.',
      '',
      '2. Доступ к сообществам',
      'Доступ открывает автор сообщества: свободно, по приглашению, по заявке или после оплаты тарифа. Автор может приостановить участие, если нарушены правила сообщества.',
      '',
      '3. Платежи и возвраты',
      'Оплата проходит через платёжного партнёра платформы. Возврат оформляется по запросу участника в разделе «Платежи» и рассматривается автором сообщества.',
      '',
      '4. Публикации участников',
      'Публикации, комментарии и материалы принадлежат их авторам. Платформа хранит их, пока действует аккаунт, и удаляет по запросу.',
      '',
      'Вопросы по соглашению: support@example.test'
    ].join('\n') },
    { id: 2, kind: 'personal_data', version: 1, content: [
      'Согласие на обработку персональных данных',
      '',
      'Я разрешаю обрабатывать моё имя, адрес электронной почты, сведения профиля и действия в сообществах, чтобы платформа могла выполнять вход, открывать доступ к сообществам, отправлять уведомления и подбирать знакомства.',
      '',
      'Согласие действует до отзыва. Отозвать его можно в настройках аккаунта или письмом на адрес privacy@example.test — ответ придёт в течение рабочего дня',
      '',
      'Полная редакция политики обработки данных:',
      authLongPolicyUrl
    ].join('\n') }
  ];

  /* ---------- fallbacks used only when 70-author / 50-materials are not assembled ---------- */
  var authFallbackPositioning = {
    1: {
      transformation: 'Помогаем основателям и продактам пройти путь от гипотезы до первых платящих клиентов без лишних месяцев разработки.',
      common_ground: 'Все участники запускают или развивают собственный цифровой продукт.',
      value: 'Еженедельные разборы, шаблоны исследований и честная обратная связь от практиков.',
      audience: 'Основатели стартапов, продакт-менеджеры и маркетологи продуктовых команд.',
      activities: 'Разборы продуктов, офлайн-встречи, библиотека материалов, знакомства по запросам.',
      values: 'Открытость, уважение ко времени друг друга, решения на основе данных.'
    },
    2: { transformation: 'Черновик: формулировка ещё в работе.' }
  };
  var authFallbackPublication = {
    1: {
      published: true, show_totals: true, name: 'Алексей Демо',
      biography: 'Продакт-менеджер и основатель двух B2B-сервисов. Помогаю командам находить первых клиентов и не тратить месяцы на лишнюю разработку.\n\nВ клубе веду разборы продуктов участников и собираю библиотеку шаблонов исследований.',
      facts: { countries: 4, project_reviews_per_year: 120 }
    },
    2: null
  };

  /* ---------- generic helpers ---------- */
  function authUuid() {
    var hex = '';
    for (var i = 0; i < 32; i++) hex += Math.floor(Math.random() * 16).toString(16);
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-' + (8 + Math.floor(Math.random() * 4)).toString(16) + hex.slice(17, 20) + '-' + hex.slice(20, 32);
  }
  function authIso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00'); }
  function authMs(value) { var t = typeof value === 'number' ? value : Date.parse(value); return isNaN(t) ? 0 : t; }
  function authIsBlob(v) { return typeof Blob !== 'undefined' && v instanceof Blob; }
  function authPlain(v) {
    if (v === null || typeof v !== 'object' || Array.isArray(v) || authIsBlob(v)) return false;
    var proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  }
  function authHas(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined; }
  // Laravel TrimStrings + ConvertEmptyStringsToNull (global middleware) on JSON and form input.
  function authNormalize(value) {
    if (typeof value === 'string') { var t = value.trim(); return t === '' ? null : t; }
    if (Array.isArray(value)) return value.map(authNormalize);
    if (authPlain(value)) { var out = {}; Object.keys(value).forEach(function (k) { out[k] = authNormalize(value[k]); }); return out; }
    return value;
  }
  function authQuery(ctx) { var out = {}; ctx.query.forEach(function (v, k) { out[k] = v; }); return authNormalize(out); }
  function authHeader(ctx, name) {
    var h = ctx.init && ctx.init.headers;
    var lower = name.toLowerCase();
    if (!h) return null;
    if (typeof h.get === 'function') return h.get(name);
    if (Array.isArray(h)) {
      for (var i = 0; i < h.length; i++) if (String(h[i][0]).toLowerCase() === lower) return String(h[i][1]);
      return null;
    }
    var keys = Object.keys(h);
    for (var j = 0; j < keys.length; j++) if (keys[j].toLowerCase() === lower) return String(h[keys[j]]);
    return null;
  }
  // Stable 64-hex digest (stand-in for Operation::digest / ProfileReuse::revision, ProfileReuse.php:36-41).
  function authDigest(text) {
    var out = '';
    for (var round = 0; round < 8; round++) {
      var h = 0x811c9dc5 ^ (round * 0x9e3779b1);
      for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
      out += ('0000000' + (h >>> 0).toString(16)).slice(-8);
    }
    return out;
  }
  function authAgent() { return typeof navigator !== 'undefined' && navigator.userAgent ? String(navigator.userAgent).slice(0, 512) : authAgents.phone; }
  function authRotateSid() { authSidTurn += 1; authSid = authEpoch + ':' + authSidTurn; }

  /* ---------- error bodies ---------- */
  // Business errors of IndependentAuth::error (IndependentAuth.php:23-27): {message, code, retry_after?}.
  function authError(code, status, retry) {
    var body = { message: authMessages[code] || authMessages.generic, code: code };
    if (retry !== undefined && retry !== null) body.retry_after = retry;
    return respond(status || 422, body);
  }
  // abort()/framework errors on api/auth/* and api/guest/* get a code and a Russian message (bootstrap/app.php:24-46).
  function authAbort(status, message) {
    var code = authStatusCodes[status] || 'authentication_unavailable';
    var text = typeof message === 'string' && /[А-Яа-яЁё]/.test(message) && code !== 'validation_failed' ? message : (authMessages[code] || authMessages.generic);
    return respond(status, { message: text, code: code });
  }
  function authInvalid(errors) {
    var first = null;
    Object.keys(errors).some(function (k) { first = errors[k][0]; return true; });
    return respond(422, { message: first || authMessages.validation_failed, errors: errors, code: 'validation_failed' });
  }
  function authOnAuthPath(ctx) { return /^\/(auth|guest)\//.test(ctx.path); }
  // RevocableSession.php:24-29: any GET /api/* carrying X-Expected-User-Id needs that very user.
  function authExpected(ctx) {
    var expected = authHeader(ctx, 'X-Expected-User-Id');
    if (expected === null) return null;
    if (isGuest()) return authOnAuthPath(ctx) ? authAbort(401) : needUser();
    if (expected !== String(CURRENT_USER_ID)) return authOnAuthPath(ctx) ? authAbort(409) : fail(409, authAccountChanged);
    return null;
  }
  // `auth` route middleware on api/auth/* (bootstrap/app.php:28-35 turns it into authentication_required).
  function authUser() { return isGuest() ? authAbort(401) : null; }

  /* ---------- minimal Laravel validator (lang/ru/validation.php wording) ---------- */
  var authRuleText = {
    required: 'Поле :attribute обязательно.',
    present: 'Значение поля :attribute должно быть.',
    string: 'Значение поля :attribute должно быть строкой.',
    email: 'Значение поля :attribute должно быть действительным электронным адресом.',
    uuid: 'Значение поля :attribute должно быть корректным UUID.',
    integer: 'Значение поля :attribute должно быть целым числом.',
    boolean: 'Значение поля :attribute должно быть логического типа.',
    array: 'Значение поля :attribute должно быть массивом.',
    list: 'Значение поля :attribute должно быть списком.',
    file: 'В поле :attribute должен быть указан файл.',
    in: 'Значение поля :attribute отсутствует в списке разрешённых.',
    regex: 'Значение поля :attribute имеет некорректный формат.',
    url: 'Значение поля :attribute не является ссылкой или имеет некорректный формат.',
    distinct: 'Элементы в значении поля :attribute не должны повторяться.',
    max: { array: 'Количество элементов в поле :attribute не может превышать :max.', file: 'Размер файла в поле :attribute не может быть больше :max Кб.', numeric: 'Значение поля :attribute не может быть больше :max.', string: 'Количество символов в значении поля :attribute не может превышать :max.' },
    min: { array: 'Количество элементов в поле :attribute должно быть не меньше :min.', file: 'Размер файла, указанный в поле :attribute, должен быть не меньше :min Кб.', numeric: 'Значение поля :attribute должно быть не меньше :min.', string: 'Количество символов в поле :attribute должно быть не меньше :min.' },
    size: { array: 'Количество элементов в поле :attribute должно быть равным :size.', file: 'Размер файла, указанный в поле :attribute, должен быть равен :size Кб.', numeric: 'Значение поля :attribute должно быть равным :size.', string: 'Количество символов в поле :attribute должно быть равным :size.' },
    between: { array: 'Количество элементов в поле :attribute должно быть от :min до :max.', file: 'Размер файла в поле :attribute должен быть от :min до :max Кб.', numeric: 'Значение поля :attribute должно быть от :min до :max.', string: 'Количество символов в поле :attribute должно быть от :min до :max.' }
  };
  function authAttribute(field) { return field === 'email' ? '«Электронная почта»' : field.replace(/_/g, ' '); }
  function authRuleName(rule) { return typeof rule === 'string' ? rule : (typeof rule === 'function' ? 'custom' : rule[0]); }
  function authIsInt(v) { return (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^[+-]?\d+$/.test(v)); }
  function authKind(value, names) {
    if (authIsBlob(value)) return 'file';
    if (Array.isArray(value) || authPlain(value)) return 'array';
    return names.indexOf('integer') >= 0 ? 'numeric' : 'string';
  }
  function authMeasure(value, kind) {
    if (kind === 'file') return value.size / 1024;
    if (kind === 'array') return Array.isArray(value) ? value.length : Object.keys(value).length;
    if (kind === 'numeric') return Number(value);
    return Array.from(String(value)).length;
  }
  function authText(rule, field, kind, params, custom) {
    var name = authRuleName(rule);
    var template = (custom && custom[field + '.' + name]) || authRuleText[name];
    if (template && typeof template === 'object') template = template[kind] || template.string;
    var out = String(template || authRuleText.regex).replace(':attribute', authAttribute(field));
    Object.keys(params || {}).forEach(function (k) { out = out.replace(':' + k, params[k]); });
    return out;
  }
  function authCheck(value, present, rules, field, custom) {
    var names = rules.map(authRuleName);
    if (!present) {
      if (names.indexOf('required') >= 0) return authText('required', field, 'string', null, custom);
      if (names.indexOf('present') >= 0) return authText('present', field, 'string', null, custom);
      return null;
    }
    var empty = value === null || (Array.isArray(value) && value.length === 0);
    if (names.indexOf('required') >= 0 && empty) return authText('required', field, 'string', null, custom);
    if (value === null && names.indexOf('nullable') >= 0) return null;
    var kind = authKind(value, names);
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i], name = authRuleName(rule), arg = typeof rule === 'object' && !Array.isArray(rule) ? null : rule[1];
      var bad = false, params = null;
      if (name === 'string') bad = typeof value !== 'string';
      else if (name === 'email') bad = typeof value !== 'string' || !/^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/.test(value);
      else if (name === 'uuid') bad = typeof value !== 'string' || !authUuidRe.test(value);
      else if (name === 'integer') bad = !authIsInt(value);
      else if (name === 'boolean') bad = [true, false, 0, 1, '0', '1'].indexOf(value) < 0;
      else if (name === 'array') bad = !(Array.isArray(value) || authPlain(value)) || (Array.isArray(arg) && authPlain(value) && Object.keys(value).some(function (k) { return arg.indexOf(k) < 0; })) || (Array.isArray(arg) && Array.isArray(value) && value.length > 0);
      else if (name === 'list') bad = !Array.isArray(value);
      else if (name === 'file') bad = !authIsBlob(value);
      else if (name === 'in') bad = arg.map(String).indexOf(String(value)) < 0 || typeof value === 'object';
      else if (name === 'regex') bad = (typeof value !== 'string' && typeof value !== 'number') || !arg.test(String(value));
      else if (name === 'max') { params = { max: arg }; bad = authMeasure(value, kind) > arg; }
      else if (name === 'min') { params = { min: arg }; bad = authMeasure(value, kind) < arg; }
      else if (name === 'size') { params = { size: arg }; bad = authMeasure(value, kind) !== arg; }
      else if (name === 'between') { params = { min: arg[0], max: arg[1] }; bad = authMeasure(value, kind) < arg[0] || authMeasure(value, kind) > arg[1]; }
      else if (name === 'custom') { var message = rule(value); if (message) return message; }
      if (bad) return authText(rule, field, kind, params, custom);
    }
    return null;
  }
  function authValidate(input, rules, custom) {
    var errors = {}, any = false;
    Object.keys(rules).forEach(function (field) {
      var list = rules[field];
      var present = authHas(input, field);
      if (!present && list.indexOf('sometimes') >= 0) return;
      var message = authCheck(present ? input[field] : undefined, present, list, field, custom);
      if (message) { errors[field] = [message]; any = true; }
    });
    return any ? errors : null;
  }
  function authMerge(target, more) { if (more) Object.keys(more).forEach(function (k) { if (!target[k]) target[k] = more[k]; }); return target; }

  /* ---------- state: sessions & credentials ---------- */
  function authRecord(id, method, credentialType, credentialId, authenticatedAt, lastSeenAt, agent, generation) {
    var absolute = authenticatedAt + authLimits.absoluteDays * authDayMs;
    return {
      id: id, method: method, credential_type: credentialType, credential_id: credentialId,
      authenticated_at: authIso(authenticatedAt), last_seen_at: authIso(lastSeenAt),
      expires_at: authIso(Math.min(lastSeenAt + authLimits.idleDays * authDayMs, absolute)), absolute_expires_at: authIso(absolute),
      user_agent: agent, generation: generation, revoked_at: null
    };
  }
  function authDefaultSessions() {
    var t = now(), ids = authSeedIds.sessions;
    return {
      generation: 0, current: ids[0], destination: null,
      list: [
        // This device: signed in by e-mail three days ago (not "recent" for IndependentAuth.php:110).
        authRecord(ids[0], 'email_otp', null, null, t - 3 * authDayMs - 2 * authHour, t - 20 * 60000, authAgents.phone, 0),
        authRecord(ids[1], 'passkey', 'passkey', authSeedIds.credentials[0], t - 9 * authDayMs, t - authDayMs - 3 * authHour, authAgents.desktop, 0),
        authRecord(ids[2], 'email_otp', null, null, t - 41 * authDayMs, t - 17 * authDayMs, authAgents.tablet, 0),
        // A client that sent no User-Agent header: the server stores '' (IndependentAuth.php:74).
        authRecord(ids[3], 'email_otp', null, null, t - 64 * authDayMs, t - 52 * authDayMs, '', 0)
      ]
    };
  }
  function authDefaultCredentials() {
    var t = now();
    // Both labels come from the client's fixed label (Security.tsx:138, QuickLoginSetup) — duplicates are real data.
    return [
      { id: authSeedIds.credentials[0], type: 'passkey', label: 'Ключ доступа', created_at: authIso(t - 75 * authDayMs), last_used_at: authIso(t - 9 * authDayMs), revoked_at: null },
      { id: authSeedIds.credentials[1], type: 'passkey', label: 'Ключ доступа', created_at: authIso(t - 23 * authDayMs), last_used_at: null, revoked_at: null }
    ];
  }
  registerModule('auth', function () {
    return {
      loginMethod: null,
      otp: { transactions: [], current: null, sends: [], identities: [] },
      guestDraft: null,
      authSessions: authDefaultSessions(),
      authCredentials: authDefaultCredentials()
    };
  });
  function authSessionsState(state) {
    var s = state.authSessions;
    if (!authPlain(s) || !Array.isArray(s.list)) { s = authDefaultSessions(); state.authSessions = s; }
    if (typeof s.generation !== 'number') s.generation = 0;
    return s;
  }
  function authLive(s, row) { var t = now(); return row && !row.revoked_at && row.generation === s.generation && authMs(row.expires_at) > t && authMs(row.absolute_expires_at) > t; }
  function authRevoke(s, id) { s.list.forEach(function (row) { if (row.id === id && !row.revoked_at) row.revoked_at = authIso(now()); }); }
  function authTrimSessions(s) { if (s.list.length > 24) s.list = s.list.filter(function (row) { return !row.revoked_at || row.id === s.current; }).slice(-24); }
  // IndependentAuth::active (IndependentAuth.php:96-105). A signed-in demo page whose record was
  // revoked earlier (logout, then reload) gets a restored record: 99-boot signs user 12 in on load.
  function authActive(ctx) {
    if (isGuest()) return null;
    var s = authSessionsState(ctx.state);
    var row = s.list.filter(function (r) { return r.id === s.current; })[0];
    if (authLive(s, row)) return row;
    var t = now();
    row = authRecord(authUuid(), 'email_otp', null, null, t - 2 * authDayMs, t, authAgent(), s.generation);
    s.list.push(row); s.current = row.id; authTrimSessions(s);
    ctx.save();
    return row;
  }
  // IndependentAuth::requireRecent (IndependentAuth.php:107-112): e-mail or passkey within 5 minutes.
  function authRequireRecent(ctx) {
    var row = authActive(ctx);
    if (!row || ['email_otp', 'passkey'].indexOf(row.method) < 0 || authMs(row.authenticated_at) < now() - authLimits.recentSeconds * 1000) return authError('reauthentication_required', 403);
    return null;
  }
  function authCredentialsState(state) { if (!Array.isArray(state.authCredentials)) state.authCredentials = authDefaultCredentials(); return state.authCredentials; }
  function authLogout(state) {
    var s = authSessionsState(state);
    if (s.current) authRevoke(s, s.current);       // IndependentAuth.php:118
    s.current = null; s.destination = null;
    state.guestDraft = null;                       // :119-123 guest session revoked, cookie cleared
    authOtp(state).current = null;
    authRotateSid();                               // :125 session invalidated
    MODE.identity = 'guest'; MODE.loginEmail = null; MODE.loginMethod = null;
  }

  /* ---------- state: e-mail OTP (EmailOtp.php) ---------- */
  function authOtp(state) {
    var o = state.otp;
    if (!authPlain(o)) { o = { transactions: [], current: null, sends: [], identities: [] }; state.otp = o; }
    ['transactions', 'sends', 'identities'].forEach(function (k) { if (!Array.isArray(o[k])) o[k] = []; });
    if (o.current === undefined) o.current = null;
    return o;
  }
  // DeliverAuthenticationCode marks the row 'sent' once the mail transport accepts it (Jobs/DeliverAuthenticationCode.php:68).
  function authDeliver(row) { if (row.status === 'pending_v2' && now() - row.created_at >= 1000) row.status = 'sent'; }
  function authOtpPayload(row) { // EmailOtp.php:25-33
    var t = now();
    var status = row.expires_at <= t && ['consumed', 'superseded'].indexOf(row.status) < 0 ? 'expired' : row.status;
    if (['pending', 'pending_v2', 'sent', 'uncertain'].indexOf(status) >= 0 && row.attempts >= authLimits.attempts) status = 'exhausted';
    if (status === 'pending_v2') status = 'pending'; else if (status === 'pending') status = 'uncertain';
    var at = row.email.indexOf('@');
    return { transaction_id: row.id, masked_email: Array.from(row.email.slice(0, at))[0] + '***@' + row.email.slice(at + 1), status: status, expires_at: authIso(row.expires_at), resend_after: authIso(row.resend_after) };
  }
  function authOtpCurrent(state) { // IndependentAuth.php:88-91
    var o = authOtp(state);
    var row = o.transactions.filter(function (r) { return r.id === o.current && r.binding === authSid; })[0];
    if (!row) return null;
    authDeliver(row);
    return authOtpPayload(row);
  }
  function authOwnsEmail(state, email) { return email === CURRENT_EMAIL || email === MODE.loginEmail || authOtp(state).identities.indexOf(email) >= 0; }

  /* ---------- state: guest session and drafts (GuestOnboarding.php) ---------- */
  function authGuest(state) {
    var g = state.guestDraft;
    return authPlain(g) && !g.revoked_at && authMs(g.expires_at) > now() && Array.isArray(g.drafts) ? g : null;
  }
  function authGuestEnsure(state) { // GuestOnboarding.php:45-56
    var g = authGuest(state);
    if (g) return g;
    var t = now();
    g = { id: authUuid(), epoch: authEpoch, created_at: authIso(t), expires_at: authIso(t + authLimits.guestDays * authDayMs), consents: {}, drafts: [] };
    state.guestDraft = g;
    return g;
  }
  function authLiveDrafts(g) { var t = now(); return g.drafts.filter(function (d) { return authMs(d.expires_at) > t; }); }
  // orderByDesc('updated_at')->first() (GuestOnboarding.php:62); equal seconds resolve to the later-written draft.
  function authNewestDraft(g) {
    var list = authLiveDrafts(g);
    return list.map(function (d, i) { return { d: d, i: i }; }).sort(function (a, b) { return authMs(b.d.updated_at) - authMs(a.d.updated_at) || b.i - a.i; }).map(function (x) { return x.d; })[0];
  }
  // GuestOnboarding::draft (GuestOnboarding.php:58-66): {draft, guest} or {error}.
  function authGuestDraft(state, id) {
    var g = authGuest(state);
    if (!g) return { error: authAbort(401) };
    var list = authLiveDrafts(g);
    var d = id ? list.filter(function (x) { return x.id === id; })[0] : authNewestDraft(g);
    if (!d) return { error: authAbort(404) };
    if (d.claimed_user_id !== null && d.claimed_user_id !== (isGuest() ? null : CURRENT_USER_ID)) return { error: authAbort(403) };
    return { draft: d, guest: g };
  }
  function authActivePhoto(d) {
    var t = now();
    var p = (d.photos || []).filter(function (x) { return !x.deleted_at && !x.transferred_at && authMs(x.expires_at) > t; })[0];
    return p ? { id: p.id, mime: p.mime, width: p.width, height: p.height } : null;
  }
  function authBlank(v) { return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0); }
  function authTransferable(d) { // GuestOnboarding.php:185-196
    if (!d.community_slug) return false;
    if (d.merged_revision !== null && d.merged_revision !== undefined && d.merged_revision === d.revision) return false;
    var payload = d.payload || {};
    return authGuestFields.some(function (f) { return !authBlank(payload[f]); }) || authActivePhoto(d) !== null;
  }
  function authPending(state) { // GuestOnboarding.php:198-209
    var g = authGuest(state);
    if (!g || isGuest()) return [];
    return authLiveDrafts(g).filter(function (d) { return d.claimed_user_id === CURRENT_USER_ID && communityBySlug(d.community_slug) && authTransferable(d); })
      .sort(function (a, b) { return a.id < b.id ? -1 : 1; })
      .map(function (d) { return { id: d.id, community_slug: d.community_slug, revision: d.revision, merge_required: true }; });
  }
  // GuestOnboarding::claim (GuestOnboarding.php:211-240) for the only demo account.
  function authClaim(state) {
    var g = authGuest(state);
    if (!g) return { drafts: [], merge_required: false, slug: null };
    var t = authIso(now());
    var out = authLiveDrafts(g).sort(function (a, b) { return a.id < b.id ? -1 : 1; }).map(function (d) {
      if (d.claimed_user_id === null) { d.claimed_user_id = CURRENT_USER_ID; d.claimed_at = t; (d.photos || []).forEach(function (p) { p.claimed_user_id = CURRENT_USER_ID; }); }
      var slug = d.community_slug && communityBySlug(d.community_slug) ? d.community_slug : null;
      return { id: d.id, community_slug: slug, revision: d.revision, merge_required: slug !== null && authTransferable(d) };
    });
    g.consents_imported_at = t; // PlatformConsentReceipts::importSession (:234) — guest consents become account consents
    var first = out.filter(function (d) { return d.community_slug !== null; })[0];
    return { drafts: out, merge_required: out.some(function (d) { return d.merge_required; }), slug: first ? first.community_slug : null };
  }
  function authGuestDocuments(g) { // GuestOnboarding.php:68-97 (platform documents only, see note above)
    var consents = (g && g.consents) || {};
    return authPlatformDocuments.map(function (d) {
      var key = 'platform:' + d.id;
      var accepted = consents[key] === d.version ? d.version : null;
      return { key: key, kind: d.kind, version: d.version, content: d.content, required: true, format: 'text', accepted: accepted !== null, accepted_version: accepted };
    });
  }
  function authProcessingAllowed(documents) { return documents.some(function (d) { return d.kind === 'personal_data' && d.accepted; }); }

  /* ---------- guest storefront projection ---------- */
  // Public invitation card of the guest storefront (contract §2.5). Tests rewrite the literal on the
  // next-but-one line to inject a logo: keep it exactly once, on its own line. The guest branding is
  // {...community branding defaults, ...invitation.branding}; cabinet logo storage is never read here.
  function authGuestInvitation(community) {
    return {
      community_slug: community.slug,
      branding: {},
      telegram_entry_url: null
    };
  }
  function authGuestBranding(state, cid) {
    var c = communityById(cid);
    var full = brandingFor(state, cid); // colours/name/welcome text; its logo_url (communityLogos) is dropped below
    var saved = (state.settings && state.settings[c.id] && state.settings[c.id].branding) || {};
    var uploaded = typeof saved.logo_url === 'string' && !/^\/api\//.test(saved.logo_url) ? saved.logo_url : null;
    return { name: full.name, custom_colors_enabled: full.custom_colors_enabled, custom_logo_enabled: full.custom_logo_enabled, accent_color: full.accent_color, accent_color_end: full.accent_color_end, accent_gradient_angle: full.accent_gradient_angle, welcome_text: full.welcome_text, logo_url: uploaded };
  }
  function authSettings(state, cid) { return typeof settingsFor === 'function' ? settingsFor(state, cid) : null; }
  function authAccessMode(state, cid) {
    if (typeof accessFor === 'function') { var a = accessFor(state, cid); if (a && typeof a.mode === 'string') return a.mode; }
    return Number(cid) === 1 ? (typeof state.accessMode === 'string' ? state.accessMode : (isPaidCase() ? 'paid' : 'free')) : 'manual';
  }
  function authRawPositioning(settings, cid) {
    if (settings && authPlain(settings.positioning)) return settings.positioning;
    return authFallbackPositioning[cid] || {};
  }
  function authGuestPositioning(settings, cid, storefront) { // GuestOnboarding.php:114-121, ClubStorefront.php:186-192
    var raw = authRawPositioning(settings, cid), out = {};
    authPositioningKeys.forEach(function (k) { if (typeof raw[k] === 'string') out[k] = raw[k]; });
    if (storefront) {
      var v = storefront.visibility || {};
      ['common_ground', 'value', 'audience', 'values'].forEach(function (k) { if (v.about === false || v[k] === false) delete out[k]; });
    }
    return out;
  }
  function authMaterialCount(state, cid) {
    if (typeof materialsFor !== 'function') return 0;
    return (materialsFor(state, cid) || []).filter(function (m) { return m && m.status === 'published' && (!m.access || m.access === 'community') && !m.deleted_at; }).length;
  }
  function authPublicStorefront(state, cid, settings) { // Community.php:62-91
    var pub = settings && settings.storefront_publication !== undefined ? settings.storefront_publication : authFallbackPublication[cid];
    if (!pub || !pub.published) return null;
    var metrics = {}, facts = {};
    if (pub.show_totals) { metrics.participants = memberIds(cid).length; metrics.materials = authMaterialCount(state, cid); }
    ['countries', 'project_reviews_per_year', 'matches_per_day'].forEach(function (k) {
      var v = pub.facts && pub.facts[k];
      if (Number.isInteger(v) && v >= 0 && v <= 999999999) facts[k] = v;
    });
    var out = { name: String(pub.name || ''), biography: String(pub.biography || ''), metrics: metrics, facts: facts };
    // The server links a guest portrait route (/api/guest/storefront/…); the demo only passes data: images.
    if (typeof pub.portrait === 'string' && pub.portrait.indexOf('data:') === 0) out.portrait_url = pub.portrait;
    return out;
  }
  function authEntryTariffs(state, cid) { // ParticipantAdmission.php:200 subscriptionReadiness()['tariffs'] → PublicTariff (AuthEntry.tsx:35)
    var access = typeof accessFor === 'function' ? accessFor(state, cid) : null;
    var list = access && access.payment_readiness && Array.isArray(access.payment_readiness.tariffs) ? access.payment_readiness.tariffs
      : (typeof entryTariffsFor === 'function' ? entryTariffsFor(state, cid) || [] : []);
    return list.map(function (t) { return { id: t.id, title: t.title, amount_minor: t.amount_minor, period_months: t.period_months === undefined ? null : t.period_months, one_time: Boolean(t.one_time) }; });
  }
  function authGuestCommunity(state, c) { // GuestOnboarding.php:128
    var cid = c.id;
    var invitation = authGuestInvitation(c);
    var settings = authSettings(state, cid);
    var storefront = typeof publishedStorefront === 'function' ? publishedStorefront(state, cid) || null : null;
    var mode = authAccessMode(state, cid);
    var offer = typeof offerFor === 'function' ? offerFor(state, cid) : null;
    if (offer && offer.status !== undefined && offer.status !== 'published') offer = null; // ParticipantAdmission.php:199 published only
    return {
      slug: c.slug, name: (settings && settings.name) || c.name, telegram_entry_url: invitation.telegram_entry_url,
      branding: Object.assign(authGuestBranding(state, cid), invitation.branding),
      positioning: authGuestPositioning(settings, cid, storefront),
      access_mode: mode,
      storefront: storefront,
      public_storefront: storefront ? null : authPublicStorefront(state, cid, settings),
      offer: offer ? { title: String(offer.title || ''), description: String(offer.description || ''), terms: String(offer.terms || '') } : null,
      tariffs: mode === 'paid' ? authEntryTariffs(state, cid) : []
    };
  }
  // Invitations belong to the author's access screen (70-author keeps {cid: [{token_digest, …}]}); no shared
  // helper exists, so the token is matched by its digest when 70-author is assembled (ParticipantAdmission.php:108-125).
  function authTokenMatches(inv, token) {
    if (inv.token === token) return true;
    return typeof admHash === 'function' && typeof inv.token_digest === 'string' && inv.token_digest === admHash(token, 64);
  }
  function authInvitationState(state, cid, token) {
    var source = state.invitations, list = [];
    if (Array.isArray(source)) list = source.filter(function (i) { return i && Number(i.community_id || cid) === Number(cid); });
    else if (authPlain(source) && Array.isArray(source[cid])) list = source[cid];
    var inv = list.filter(function (i) { return i && authTokenMatches(i, token); })[0];
    if (!inv) return 'invitation_invalid';
    if (inv.revoked_at) return 'invitation_revoked';
    if (inv.expires_at && authMs(inv.expires_at) <= now()) return 'invitation_expired';
    if (inv.use_limit !== null && inv.use_limit !== undefined && (inv.use_count || 0) >= inv.use_limit) return 'invitation_exhausted';
    return 'ready';
  }
  var authInvitationMessages = { // ParticipantAdmission.php:132-141
    invitation_expired: 'Срок действия ссылки истёк. Попросите автора прислать новую ссылку приглашения.',
    invitation_revoked: 'Автор отозвал приглашение. Попросите автора прислать новую ссылку приглашения.',
    invitation_exhausted: 'Лимит использований приглашения исчерпан. Попросите автора прислать новую ссылку приглашения.',
    invitation_invalid: 'Ссылка приглашения недействительна. Попросите автора прислать новую ссылку приглашения.'
  };
  function authEnvelope(state, g, d) { // GuestOnboarding.php:105-131
    var community = d.community_slug ? communityBySlug(d.community_slug) : null;
    var payload = d.payload || {}, fields = {};
    authGuestFields.forEach(function (k) { if (authHas(payload, k)) fields[k] = payload[k]; });
    var documents = authGuestDocuments(g);
    var cg = community ? authGuestCommunity(state, community) : null;
    var token = d.context && d.context.invitation_token;
    return {
      draft: { id: d.id, revision: d.revision, fields: fields, step: payload.step === undefined || payload.step === null ? 0 : payload.step, email: payload.email === undefined || payload.email === null ? '' : payload.email, goal: payload.goal === undefined ? null : payload.goal, photo: authActivePhoto(d), claimed: d.claimed_user_id !== null },
      community: cg,
      invitation_validated: Boolean(cg && cg.access_mode === 'invite' && token && authInvitationState(state, community.id, token) === 'ready'),
      documents: documents,
      processing_allowed: authProcessingAllowed(documents)
    };
  }

  /* ---------- guest field validation: GuestOnboarding::validated (GuestOnboarding.php:133-168) ---------- */
  function authPlainText(field) {
    var controls = ['biography', 'help', 'request'].indexOf(field) >= 0 ? /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/ : /[\x00-\x1F\x7F]/;
    return function (value) { return typeof value === 'string' && (/<[A-Za-z!\/?]/.test(value) || controls.test(value)) ? 'Используйте обычный текст.' : null; };
  }
  function authTelegramUsername(value) { // OfferTelegramContact::normalizeCatalog + TelegramUsername::validate
    if (typeof value !== 'string' || value.indexOf('/') >= 0) return null;
    var name = value.trim().replace(/^@/, '');
    if (!/^[a-z][a-z0-9_]{4,31}$/i.test(name) || authReservedUsernames.indexOf(name.toLowerCase()) >= 0 || /bot$/i.test(name)) return null;
    return name;
  }
  function authLinkCheck(value) {
    var message = 'Укажите веб-адрес без логина и пароля, например example.com/contact.';
    if (typeof value !== 'string' || /[\s<>\x00-\x1F\x7F]/.test(value)) return message;
    var m = /^https?:\/\/(?:([^@\/?#]*)@)?([^\/?#:]+)(?::\d+)?(?:[\/?#].*)?$/i.exec(value);
    return !m || m[1] !== undefined || !m[2] ? message : null;
  }
  function authGuestValidated(input, questionnairePrefix) {
    var allowed = authGuestFields.concat(['step', 'email', 'goal']);
    if (Object.keys(input).some(function (k) { return allowed.indexOf(k) < 0; })) return { error: authAbort(422) }; // :140
    var data = {};
    Object.keys(input).forEach(function (k) { data[k] = input[k]; });
    if (Array.isArray(data.links)) data.links = data.links.map(function (v) { // UserEnteredUrl::normalize
      return typeof v === 'string' && /^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+(?::[0-9]+)?(?:[\/?#]|$)/u.test(v) ? 'https://' + v : v;
    });
    var rules = {};
    [['display_name', 120], ['biography', 2000], ['city', 100], ['niche', 100], ['help', 200], ['request', 200]].forEach(function (pair) {
      rules[pair[0]] = ['sometimes', 'nullable', 'string', ['max', pair[1]], authPlainText(pair[0])];
    });
    rules.telegram_username = ['sometimes', 'nullable'];
    rules.competencies = ['sometimes', 'array', 'list', ['max', 20]];
    rules.links = ['sometimes', 'array', 'list', ['max', 5]];
    rules.matching_visible = ['sometimes', function (v) { return typeof v === 'boolean' ? null : 'Выберите настройку рекомендаций.'; }];
    rules.step = ['sometimes', 'integer', ['between', [0, 5]]];
    rules.email = ['sometimes', 'nullable', 'string', ['max', 254], authPlainText('email')];
    rules.goal = ['sometimes', 'nullable', ['in', authGoals]];
    var errors = authValidate(data, rules) || {};
    if (Array.isArray(data.competencies)) data.competencies.forEach(function (tag, i) {
      var m = authCheck(tag, true, ['required', 'string', ['max', 60], authPlainText('competencies')], 'competencies.' + i);
      if (m && !errors['competencies.' + i]) errors['competencies.' + i] = [m];
    });
    if (Array.isArray(data.links)) data.links.forEach(function (link, i) {
      var m = authCheck(link, true, ['required', 'string', ['max', 500], authLinkCheck], 'links.' + i);
      if (m && !errors['links.' + i]) errors['links.' + i] = [m];
    });
    if (Object.keys(errors).length) return { error: authInvalid(errors) };
    if (Array.isArray(data.competencies)) { // case-insensitive de-duplication (:155)
      var seen = {};
      data.competencies = data.competencies.filter(function (tag) { var k = tag.toLowerCase(); if (seen[k]) return false; seen[k] = true; return true; });
    }
    if (questionnairePrefix !== null && authBlank(data.display_name)) return { error: authInvalid(authMerge({}, (function () { var e = {}; e[questionnairePrefix + 'display_name'] = ['Введите имя или псевдоним.']; return e; })())) };
    var telegram = data.telegram_username;
    if (questionnairePrefix !== null || (telegram !== null && telegram !== undefined && telegram !== '')) {
      var username = authTelegramUsername(telegram);
      if (username === null) { var e2 = {}; e2[(questionnairePrefix || '') + 'telegram_username'] = ['Укажите никнейм личного профиля Telegram: @username.']; return { error: authInvalid(e2) }; }
      data.telegram_username = username;
    }
    return { fields: data };
  }

  /* ---------- session payloads ---------- */
  // IndependentAuth::session (IndependentAuth.php:83-94) on top of the shared 05-data payload.
  function authSessionBody(state) {
    var body = sessionBody(state);
    if (!isGuest()) {
      var pending = authPending(state);
      body.drafts = pending;
      body.merge_required = pending.length > 0;
      body.destination = authSessionsState(state).destination || '/admin'; // user 12 has accessible communities (:93)
    }
    body.otp_transaction = authOtpCurrent(state);
    return body;
  }
  // IndependentAuth::complete (IndependentAuth.php:48-81). Every identity resolves to user 12, so the
  // account never switches: the previous record of this browser session is revoked and replaced.
  function authComplete(ctx, method, email, loginMethod) {
    var state = ctx.state, t = now();
    var s = authSessionsState(state);
    // :66-67 revokes the previous record of this browser. In guest mode a stored `current` is the record the
    // signed-out browser had; logout would have revoked it (:118), so it is closed here as well.
    if (s.current) authRevoke(s, s.current);
    var claim = authClaim(state);                                         // :63-65
    var row = authRecord(authUuid(), method, null, null, t, t, authAgent(), s.generation);
    s.list.push(row); s.current = row.id; authTrimSessions(s);            // :73-75
    s.destination = claim.slug ? '/participant/entry/' + encodeURIComponent(claim.slug) : '/admin'; // :77-78
    authRotateSid();                                                      // :70-71
    var otp = authOtp(state);
    otp.current = null;
    if (email && otp.identities.indexOf(email) < 0) { otp.identities.push(email); otp.identities = otp.identities.slice(-10); }
    MODE.identity = 'author'; MODE.loginEmail = email || null; MODE.loginMethod = loginMethod;
    state.loginMethod = loginMethod;
    ctx.save();
    return authSessionBody(state);
  }

  /* ======================= /auth/* ======================= */
  on('GET', '/auth/session', function (ctx) {
    var expected = authExpected(ctx); if (expected) return expected;
    if (!isGuest()) {
      var row = authActive(ctx);
      if (authMs(row.last_seen_at) <= now() - 5 * 60000) { // RevocableSession.php:20-21
        var t = now();
        row.last_seen_at = authIso(t);
        row.expires_at = authIso(Math.min(t + authLimits.idleDays * authDayMs, authMs(row.absolute_expires_at)));
        ctx.save();
      }
    }
    var body = authSessionBody(ctx.state);
    ctx.save();
    return ok(body, { 'X-Account-Guard': '1', 'Cache-Control': 'no-store' }); // RevocableSession.php:30-33
  });
  on('GET', '/auth/identity', function (ctx) { // IndependentAuthController.php:15
    var expected = authExpected(ctx); if (expected) return expected;
    if (!isGuest()) authActive(ctx);
    return ok({ user: isGuest() ? null : { id: CURRENT_USER_ID }, csrf_token: 'demo-csrf' });
  });
  on('GET', '/auth/capabilities', function () {
    // AuthCredentialController.php:11-16: passkeys and Telegram biometrics are switched off in the demo,
    // so rp_id is null. telegram_phone_enabled is not sent by the server at all; the client reads it
    // (lib/auth.ts:6, AuthEntry.tsx:167) and the demo enables the phone button (contract §2.5).
    return ok({ telegram_biometric_enabled: false, passkey_enabled: false, rp_id: null, telegram_phone_enabled: true }, { 'Cache-Control': 'no-store' });
  });

  on('POST', '/auth/email/start', function (ctx) { // EmailOtp::start (EmailOtp.php:40-81)
    var body = authNormalize(ctx.body), state = ctx.state;
    var errors = authValidate(body, { email: ['required', 'string', 'email', ['max', 254]], purpose: ['required', ['in', ['login', 'reauthenticate']]] });
    if (errors) return authInvalid(errors);
    var email = body.email.toLowerCase(), purpose = body.purpose, t = now();
    var key = authHeader(ctx, 'Idempotency-Key');
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) return authError('idempotency_key_required'); // :44-45
    if (purpose === 'reauthenticate' && isGuest()) return authError('authentication_required', 401);       // :47
    var otp = authOtp(state);
    var receipt = otp.transactions.filter(function (r) { return r.binding === authSid && r.key === key; })[0];
    if (receipt) {                                                                                       // :51-55
      if (receipt.email !== email || receipt.purpose !== purpose) return authError('idempotency_conflict', 409);
      authDeliver(receipt); ctx.save();
      return ok(authOtpPayload(receipt));
    }
    var same = otp.transactions.filter(function (r) { return r.binding === authSid && r.email === email && r.purpose === purpose; });
    var previous = same.slice().sort(function (a, b) { return b.created_at - a.created_at; })[0];
    if (previous && previous.resend_after > t) return authError('resend_cooldown', 429, Math.max(1, Math.floor((previous.resend_after - t) / 1000))); // :56-57
    var guest = authGuest(state), scope = guest ? 'guest:' + guest.id : 'session:' + authSid;
    var recent = otp.sends.filter(function (x) { return x.at > t - authHour; });
    var limits = [
      recent.filter(function (x) { return x.email === email; }), authLimits.emailHour,
      recent.filter(function (x) { return x.scope === scope; }), authLimits.guestHour,
      recent, authLimits.ipHour
    ];
    for (var i = 0; i < limits.length; i += 2) {                                                         // :59-69
      if (limits[i].length >= limits[i + 1]) return authError('send_rate_limited', 429, Math.max(1, Math.floor((limits[i][0].at + authHour - t) / 1000)));
    }
    same.forEach(function (r) { if (['pending', 'sent', 'failed', 'uncertain', 'pending_v2', 'exhausted'].indexOf(r.status) >= 0) r.status = 'superseded'; }); // :70
    var row = { id: authUuid(), binding: authSid, key: key, email: email, purpose: purpose, status: 'pending_v2', attempts: 0, created_at: t, expires_at: t + authLimits.otpSeconds * 1000, resend_after: t + authLimits.resendSeconds * 1000, user_id: null };
    otp.transactions.push(row);
    otp.transactions = otp.transactions.slice(-30);
    otp.sends = recent.concat([{ email: email, scope: scope, at: t }]);
    otp.current = row.id;                                                                                // :78
    ctx.save();
    return ok(authOtpPayload(row));
  });
  on('GET', '/auth/email/:tx', function (ctx) { // EmailOtp::status (EmailOtp.php:34-39); route is whereUuid
    if (!authUuidRe.test(ctx.params.tx)) return authAbort(404);
    var expected = authExpected(ctx); if (expected) return expected;
    var row = authOtp(ctx.state).transactions.filter(function (r) { return r.id === ctx.params.tx && r.binding === authSid; })[0];
    if (!row) return authError('invalid_transaction', 404);
    authDeliver(row); ctx.save();
    return ok(authOtpPayload(row));
  });
  on('POST', '/auth/email/verify', function (ctx) { // EmailOtp::verify (EmailOtp.php:82-110)
    var body = authNormalize(ctx.body), state = ctx.state, t = now();
    var errors = authValidate(body, { transaction_id: ['required', 'uuid'], code: ['required', 'string', ['regex', /^[0-9]{6}$/]] });
    if (errors) return authInvalid(errors);
    var row = authOtp(state).transactions.filter(function (r) { return r.id === body.transaction_id; })[0];
    if (!row || row.binding !== authSid) return authError('invalid_code');                               // :87
    authDeliver(row);
    if (['pending', 'pending_v2', 'sent', 'uncertain', 'exhausted'].indexOf(row.status) < 0 || row.expires_at <= t) { ctx.save(); return authError('invalid_code'); } // :88-91
    if (row.status === 'exhausted' || row.attempts >= authLimits.attempts) { ctx.save(); return authError('otp_attempts_exhausted'); } // :92
    if (body.code !== authValidCode) {                                                                   // :93-98
      row.attempts += 1;
      var exhausted = row.attempts >= authLimits.attempts;
      if (exhausted) row.status = 'exhausted';
      ctx.save();
      return authError(exhausted ? 'otp_attempts_exhausted' : 'invalid_code');
    }
    if (row.purpose === 'reauthenticate' && (isGuest() || !authOwnsEmail(state, row.email) || !authActive(ctx))) return authError('reauthentication_required'); // :100-103 (422)
    row.status = 'consumed'; row.user_id = CURRENT_USER_ID; row.consumed_at = t;                         // :105
    return ok(authComplete(ctx, 'email_otp', row.email, 'email'));
  });
  // The frontend calls this route (lib/auth.ts:233-258) but routes/web.php has none (contract §7.3).
  // Demo behaviour: signs user 12 in like IndependentAuth::complete; payload shape checks only.
  on('POST', '/auth/telegram-phone/login', function (ctx) {
    var body = authNormalize(ctx.body), state = ctx.state;
    var errors = authValidate(body, {
      init_data: ['present', 'nullable', 'string', ['max', 16384]], contact_response: ['sometimes', 'nullable', 'string', ['max', 16384]],
      phone: ['sometimes', 'nullable', 'string', ['max', 32]], draft_id: ['sometimes', 'nullable', 'uuid']
    });
    if (errors) return authInvalid(errors);
    if (body.draft_id) { var found = authGuestDraft(state, body.draft_id); if (found.error) return found.error; }
    return ok(authComplete(ctx, 'telegram_phone', null, 'telegram_phone'));
  });
  on('POST', '/auth/logout', function (ctx) { // IndependentAuthController.php:19-23
    var u = authUser(); if (u) return u;
    authLogout(ctx.state); ctx.save();
    return noContent();
  });
  on('POST', '/auth/logout-all', function (ctx) { // IndependentAuthController.php:24-36
    var u = authUser(); if (u) return u;
    if (!authActive(ctx)) return authError('authentication_required', 401);
    var s = authSessionsState(ctx.state);
    s.generation += 1;
    s.list.forEach(function (row) { if (!row.revoked_at) row.revoked_at = authIso(now()); });
    authLogout(ctx.state); ctx.save();
    return noContent();
  });
  on('POST', '/auth/logout-others', function (ctx) { // IndependentAuthController.php:37-47
    var u = authUser(); if (u) return u;
    var recent = authRequireRecent(ctx); if (recent) return recent;
    var body = ctx.body || {};
    if (authHas(body, 'expected_user_id') && (typeof body.expected_user_id !== 'number' || body.expected_user_id !== CURRENT_USER_ID)) return authError('authentication_required', 401);
    var s = authSessionsState(ctx.state);
    s.list.forEach(function (row) { if (row.id !== s.current && !row.revoked_at) row.revoked_at = authIso(now()); });
    ctx.save();
    return respond(204, undefined, { 'Cache-Control': 'no-store' });
  });
  on('GET', '/auth/sessions', function (ctx) { // IndependentAuthController.php:48-52
    var u = authUser() || authExpected(ctx); if (u) return u;
    authActive(ctx);
    var s = authSessionsState(ctx.state);
    var rows = s.list.filter(function (row) { return authLive(s, row); }).sort(function (a, b) { return authMs(b.last_seen_at) - authMs(a.last_seen_at); });
    return ok({ sessions: rows.map(function (row) {
      return { id: row.id, method: row.method, credential_type: row.credential_type, authenticated_at: row.authenticated_at, last_seen_at: row.last_seen_at, expires_at: row.expires_at, absolute_expires_at: row.absolute_expires_at, user_agent: row.user_agent, current: row.id === s.current };
    }) });
  });
  on('DELETE', '/auth/sessions/:handle', function (ctx) { // IndependentAuthController.php:53-64 (204 even for unknown handles)
    if (!authUuidRe.test(ctx.params.handle)) return authAbort(404);
    var u = authUser(); if (u) return u;
    if (!authActive(ctx)) return authError('authentication_required', 401);
    var s = authSessionsState(ctx.state);
    authRevoke(s, ctx.params.handle);
    if (ctx.params.handle === s.current) authLogout(ctx.state);
    ctx.save();
    return noContent();
  });
  on('GET', '/auth/credentials', function (ctx) { // AuthCredentials::listing (AuthCredentials.php:128-138)
    var u = authUser() || authExpected(ctx); if (u) return u;
    if (!authActive(ctx)) return authError('authentication_required', 401);
    var list = authCredentialsState(ctx.state).filter(function (c) { return !c.revoked_at; });
    return ok({ credentials: list.map(function (c) { return { id: c.id, type: c.type, label: c.label, created_at: c.created_at, last_used_at: c.last_used_at }; }) }, { 'Cache-Control': 'no-store' });
  });
  function authRevokeCredentials(ctx, type, id) { // AuthCredentials::revoke (AuthCredentials.php:140-161)
    var state = ctx.state, s = authSessionsState(state), t = authIso(now());
    var rows = authCredentialsState(state).filter(function (c) { return (type === null || c.type === type) && (id === null || c.id === id); });
    if (id !== null && !rows.length) return authError('invalid_credential');
    rows.forEach(function (c) {
      c.revoked_at = t;
      s.list.forEach(function (row) { if (row.credential_type === c.type && row.credential_id === c.id && !row.revoked_at) row.revoked_at = t; });
    });
    var current = s.list.filter(function (row) { return row.id === s.current; })[0];
    if (current && current.revoked_at) authLogout(state);
    ctx.save();
    return respond(204, undefined, { 'Cache-Control': 'no-store' });
  }
  on('DELETE', '/auth/credentials/:type/:id', function (ctx) { // route: whereUuid('id')
    if (!authUuidRe.test(ctx.params.id)) return authAbort(404);
    var u = authUser(); if (u) return u;
    var recent = authRequireRecent(ctx); if (recent) return recent;
    if (['telegram_biometric', 'passkey'].indexOf(ctx.params.type) < 0) return authError('invalid_credential');
    return authRevokeCredentials(ctx, ctx.params.type, ctx.params.id);
  });
  on('POST', '/auth/credentials/revoke-all', function (ctx) { // AuthCredentialController.php:32
    var u = authUser(); if (u) return u;
    var type = ctx.body ? ctx.body.type : undefined;
    if (type !== undefined && type !== null && typeof type !== 'string') return authError('invalid_credential');
    var recent = authRequireRecent(ctx); if (recent) return recent;
    if (type !== undefined && type !== null && ['telegram_biometric', 'passkey'].indexOf(type) < 0) return authError('invalid_credential');
    return authRevokeCredentials(ctx, type === undefined ? null : type, null);
  });
  // Passkeys: WebAuthnCredentials::policy() fails without a configured RP (WebAuthnCredentials.php:31-52);
  // Telegram biometrics: AuthCredentialController::native() (:17-20). Both answer invalid_credential.
  ['/auth/passkey/login/options', '/auth/passkey/login/verify', '/auth/telegram-biometric/login'].forEach(function (path) {
    on('POST', path, function () { return authError('invalid_credential'); });
  });
  ['/auth/passkey/register/options', '/auth/passkey/register/verify', '/auth/telegram-biometric/register', '/auth/telegram-biometric/confirm', '/auth/telegram-biometric/rotation', '/auth/telegram-biometric/rotation/confirm'].forEach(function (path) {
    on('POST', path, function () { return authUser() || authError('invalid_credential'); });
  });
  on('POST', '/auth/events', function (ctx) { // AuthEventController.php:12-34
    var state = ctx.state, t = now();
    if (isGuest() && !authGuest(state)) return authAbort(401);
    var body = authNormalize(ctx.body);
    var errors = authValidate(body, {
      event: ['required', ['in', ['welcome_viewed', 'step_viewed', 'email_started', 'otp_viewed', 'otp_submitted', 'quick_login_offered', 'quick_login_cancelled', 'fallback_email', 'capabilities']]],
      metadata: ['sometimes', ['array', ['step', 'method', 'container', 'passkey', 'biometric', 'duration_ms']]]
    });
    errors = errors || {};
    var meta = authPlain(body.metadata) ? body.metadata : {};
    var metaErrors = authValidate(meta, {
      step: ['sometimes', 'integer', ['between', [0, 5]]], method: ['sometimes', ['in', ['email', 'passkey', 'telegram_biometric']]],
      container: ['sometimes', ['in', ['browser', 'telegram', 'max', 'unknown']]], passkey: ['sometimes', 'boolean'], biometric: ['sometimes', 'boolean'],
      duration_ms: ['sometimes', 'integer', ['between', [0, 3600000]]]
    }) || {};
    Object.keys(metaErrors).forEach(function (k) { errors['metadata.' + k] = [metaErrors[k][0].replace(authAttribute(k), 'metadata.' + k)]; });
    if (Object.keys(errors).length) return authInvalid(errors);
    authEventLog = authEventLog.filter(function (at) { return at > t - 60000; });
    if (authEventLog.length >= 60) return authAbort(429);                                               // RateLimiter 60/min per session
    authEventLog.push(t);
    return respond(202);
  });

  /* ---------- draft merge after sign-in (GuestOnboardingController.php:162-215) ---------- */
  function authProfileFields(profile) { // ParticipantProfile::entryData (ParticipantProfile.php:78-83), text part
    if (!profile) return null;
    var out = {};
    ['display_name', 'biography', 'city', 'niche', 'profession', 'competencies', 'help', 'request', 'links', 'matching_visible', 'matching_hidden', 'photo_url', 'user_id', 'community_id'].forEach(function (k) { if (profile[k] !== undefined) out[k] = profile[k]; });
    var contact = profile.telegram_contact;
    out.telegram_username = profile.telegram_username !== undefined ? profile.telegram_username : (typeof contact === 'string' && contact.indexOf('/') >= 0 ? contact.slice(contact.lastIndexOf('/') + 1) : null);
    return out;
  }
  function authMergeProfile(state, cid) {
    if (Number(cid) !== 1 || typeof ownProfileFor !== 'function') return null; // user 12 has a profile in club 1 only
    return authProfileFields(ownProfileFor(state));
  }
  function authMergeTarget(state, id) { // draft + GuestOnboarding::authorizeMerge (:242-250)
    var r = authGuestDraft(state, id);
    if (r.error) return r;
    var d = r.draft, c = d.community_slug ? communityBySlug(d.community_slug) : null;
    if (isGuest() || d.claimed_user_id !== CURRENT_USER_ID || !c) return { error: authAbort(403) };
    var denied = needParticipant(c.id);
    if (denied) return { error: denied };
    r.community = c;
    return r;
  }
  on('GET', '/auth/draft-merge', function (ctx) {
    var u = authUser() || authExpected(ctx); if (u) return u;
    var input = authQuery(ctx);
    var errors = authValidate(input, { draft_id: ['required', 'uuid'] });
    if (errors) return authInvalid(errors);
    var r = authMergeTarget(ctx.state, input.draft_id); if (r.error) return r.error;
    var profile = authMergeProfile(ctx.state, r.community.id);
    return ok({ draft: authEnvelope(ctx.state, r.guest, r.draft).draft, profile: profile, profile_revision: profile ? authDigest(JSON.stringify(profile)) : null });
  });
  on('POST', '/auth/draft-merge', function (ctx) {
    var u = authUser(); if (u) return u;
    var body = authNormalize(ctx.body), state = ctx.state;
    var errors = authValidate(body, {
      draft_id: ['required', 'uuid'], revision: ['required', 'integer', ['min', 0]], profile_revision: ['present', 'nullable', 'string', ['size', 64]],
      fields: ['present', 'array', 'list', ['max', authGuestFields.length]], photo_id: ['sometimes', 'uuid']
    }) || {};
    if (Array.isArray(body.fields)) body.fields.forEach(function (f, i) {
      var m = authCheck(f, true, ['required', ['in', authGuestFields]], 'fields.' + i);
      if (!m && body.fields.indexOf(f) !== i) m = authText('distinct', 'fields.' + i, 'string');
      if (m) errors['fields.' + i] = [m];
    });
    if (Object.keys(errors).length) return authInvalid(errors);
    var r = authMergeTarget(state, body.draft_id); if (r.error) return r.error;
    var d = r.draft;
    if (d.revision !== Number(body.revision)) return authAbort(409);                                     // :184
    var profile = authMergeProfile(state, r.community.id);
    var revision = profile ? authDigest(JSON.stringify(profile)) : null;
    if (revision !== body.profile_revision) return authAbort(409);                                        // :186
    var payload = d.payload || {}, changes = {};
    body.fields.forEach(function (f) { if (!authBlank(payload[f])) changes[f] = payload[f]; });
    var checked = authGuestValidated(changes, null); if (checked.error) return checked.error;            // :189
    if (!profile && authBlank(checked.fields.display_name)) return authAbort(422);                        // :191
    if (body.photo_id) {                                                                                  // :197-204
      var photo = (d.photos || []).filter(function (p) { return p.id === body.photo_id && p.claimed_user_id === CURRENT_USER_ID && !p.deleted_at && !p.transferred_at && authMs(p.expires_at) > now(); })[0];
      if (!photo) return authAbort(404);
      photo.transferred_at = authIso(now());
      checked.fields.photo_url = DEMO_IMAGE;
    }
    // Persist through the participant profile key (contract §5.2: null | ProfileInput, owned by 30-people).
    // ProfileInput has no photo_url / telegram contact (lib/types.ts:34): those two only appear in this response.
    var inputKeys = ['display_name', 'biography', 'city', 'niche', 'profession', 'competencies', 'help', 'request', 'links', 'matching_visible', 'matching_hidden'];
    var base = authPlain(state.profile) ? state.profile : (profile || {});
    var next = {};
    inputKeys.forEach(function (k) {
      if (authHas(checked.fields, k)) next[k] = clone(checked.fields[k]);
      else if (base[k] !== undefined) next[k] = clone(base[k]);
    });
    state.profile = next;
    d.revision += 1; d.merged_revision = d.revision; d.updated_at = authIso(now());                       // :207-208
    ctx.save();
    var saved = authMergeProfile(state, r.community.id) || authProfileFields(next);
    var revisionAfter = authDigest(JSON.stringify(saved));
    var shown = clone(saved);
    if (checked.fields.photo_url) shown.photo_url = checked.fields.photo_url;
    if (authHas(checked.fields, 'telegram_username')) shown.telegram_username = checked.fields.telegram_username;
    return ok({ profile: shown, revision: d.revision, profile_revision: revisionAfter });
  });
  on('GET', '/auth/profile-sources', function (ctx) { // ProfileReuse::sources (ProfileReuse.php:43-57)
    var u = authUser() || authExpected(ctx); if (u) return u;
    var input = authQuery(ctx);
    var errors = authValidate(input, { community_id: ['sometimes', 'integer', ['min', 1]], source_community_id: ['sometimes', 'integer', ['min', 1]] });
    if (errors) return authInvalid(errors);
    var sources = [];
    authMemberCommunities().forEach(function (cid) {
      if (cid === Number(input.community_id || 0) || (input.source_community_id && cid !== Number(input.source_community_id))) return;
      var p = authMergeProfile(ctx.state, cid);
      if (!p) return;
      var text = {};
      ['display_name', 'biography', 'city', 'niche', 'competencies', 'help', 'request', 'links'].forEach(function (k) { text[k] = p[k] === undefined ? null : p[k]; });
      sources.push({ community_id: cid, community_name: brandingFor(ctx.state, cid).name, source_revision: authDigest(JSON.stringify(p)), profile: text, photo_url: typeof p.photo_url === 'string' && p.photo_url.indexOf('data:') === 0 ? p.photo_url : null, video: null });
    });
    if (input.source_community_id && !sources.length) return authAbort(404);
    return ok({ sources: sources });
  });

  /* ======================= /guest/* ======================= */
  on('POST', '/guest/session', function (ctx) { // GuestOnboardingController.php:15-51
    var body = authNormalize(ctx.body), state = ctx.state;
    var safe = function (value) { return value !== null && (typeof value !== 'string' || !/^[\p{L}\p{N} _.,:-]{1,100}$/u.test(value) || /[a-f0-9]{64}/i.test(value)) ? 'Используйте короткую метку источника без ссылок и секретов.' : null; };
    var errors = authValidate(body, {
      community_slug: ['sometimes', 'nullable', 'string', ['max', 160]],
      invitation_token: ['sometimes', 'nullable', ['regex', /^[a-f0-9]{64}$/]],
      referral: ['sometimes', 'nullable', ['array', ['source', 'referral', 'utm_source', 'utm_medium', 'utm_campaign']]]
    }) || {};
    if (authPlain(body.referral)) Object.keys(body.referral).forEach(function (k) {
      var m = authCheck(body.referral[k], true, ['nullable', 'string', ['max', 100], safe], 'referral.' + k);
      if (m) errors['referral.' + k] = [m];
    });
    if (Object.keys(errors).length) return authInvalid(errors);
    var community = body.community_slug ? communityBySlug(body.community_slug) : null;
    if (body.community_slug && !community) return authAbort(404);                                          // :21 firstOrFail
    var g = authGuest(state);
    // Demo guest mode means "signed out": the server revoked the guest session at logout
    // (IndependentAuth.php:119-123), and ?to=start stands for a new visitor (contract §2.1 p.4).
    if (g && isGuest() && (g.drafts.some(function (d) { return d.claimed_user_id !== null; }) || (MODE.route === 'start' && g.epoch !== authEpoch))) { state.guestDraft = null; g = null; }
    g = authGuestEnsure(state);
    var list = authLiveDrafts(g), d;
    if (community) d = list.filter(function (x) { return x.community_slug === community.slug; })[0];
    else d = authNewestDraft(g);
    if (d && d.claimed_user_id !== null && d.claimed_user_id !== (isGuest() ? null : CURRENT_USER_ID)) return authAbort(403); // :29 draft()
    var context = d ? clone(d.context || {}) : {};
    if (authHas(body, 'referral')) context.referral = body.referral;
    var contextCommunity = community || (d && d.community_slug ? communityBySlug(d.community_slug) : null);
    if (contextCommunity && body.invitation_token) {                                                        // :33-37
      var reason = authInvitationState(state, contextCommunity.id, body.invitation_token);
      if (reason !== 'ready') return respond(422, { message: authInvitationMessages[reason], code: reason });
      context.invitation_token = body.invitation_token;
    }
    var t = authIso(now());
    if (d) { d.context = context; d.updated_at = t; }
    else {
      d = { id: authUuid(), community_slug: community ? community.slug : null, revision: 0, payload: {}, context: context, photos: [], claimed_user_id: null, claimed_at: null, merged_revision: null, expires_at: g.expires_at, created_at: t, updated_at: t };
      g.drafts.push(d);
    }
    ctx.save();
    return ok(authEnvelope(state, g, d));
  });
  on('GET', '/guest/draft', function (ctx) { // GuestOnboardingController.php:53-57
    var expected = authExpected(ctx); if (expected) return expected;
    var input = authQuery(ctx);
    var errors = authValidate(input, { draft_id: ['sometimes', 'uuid'] });
    if (errors) return authInvalid(errors);
    var r = authGuestDraft(ctx.state, input.draft_id || null); if (r.error) return r.error;
    return ok(authEnvelope(ctx.state, r.guest, r.draft));
  });
  on('PUT', '/guest/draft', function (ctx) { // GuestOnboardingController.php:69-82
    var body = authNormalize(ctx.body), state = ctx.state;
    var errors = authValidate(body, { draft_id: ['required', 'uuid'], revision: ['required', 'integer', ['min', 0]], questionnaire_complete: ['sometimes', 'boolean'] });
    if (errors) return authInvalid(errors);
    var input = {};
    Object.keys(body).forEach(function (k) { if (['draft_id', 'revision', 'questionnaire_complete'].indexOf(k) < 0 && body[k] !== undefined) input[k] = body[k]; });
    var questionnaire = body.questionnaire_complete === true || body.questionnaire_complete === 1 || body.questionnaire_complete === '1';
    var checked = authGuestValidated(input, questionnaire ? '' : null); if (checked.error) return checked.error;
    var r = authGuestDraft(state, body.draft_id); if (r.error) return r.error;
    var d = r.draft;
    if (!authProcessingAllowed(authGuestDocuments(r.guest))) return authAbort(409, 'Подтвердите актуальное согласие на обработку данных.'); // GuestOnboarding.php:99-103
    if (authHas(checked.fields, 'goal') && !d.community_slug) return authAbort(422);                     // :76
    if (d.revision !== Number(body.revision)) return authAbort(409, 'Черновик изменился.');               // :77
    d.payload = Object.assign({}, d.payload || {}, checked.fields);
    d.revision += 1; d.updated_at = authIso(now());
    ctx.save();
    return ok(authEnvelope(state, r.guest, d));
  });
  on('POST', '/guest/consents', function (ctx) { // GuestOnboardingController.php:84-96
    var body = authNormalize(ctx.body), state = ctx.state;
    var errors = authValidate(body, { draft_id: ['required', 'uuid'], documents: ['required', 'array', 'list', ['min', 1], ['max', 3]] }) || {};
    if (Array.isArray(body.documents)) body.documents.forEach(function (doc, i) {
      var e = authValidate(authPlain(doc) ? doc : {}, { key: ['required', 'string', ['max', 100]], version: ['required', 'integer', ['min', 1]] });
      if (e) Object.keys(e).forEach(function (k) { errors['documents.' + i + '.' + k] = [e[k][0].replace(authAttribute(k), 'documents.' + i + '.' + k)]; });
    });
    if (Object.keys(errors).length) return authInvalid(errors);
    var r = authGuestDraft(state, body.draft_id); if (r.error) return r.error;
    var documents = authGuestDocuments(r.guest);
    var mismatch = body.documents.some(function (receipt) {
      return !documents.some(function (doc) { return doc.required && doc.key === receipt.key && Number(doc.version) === Number(receipt.version); });
    });
    if (mismatch) return authAbort(409, 'Документы изменились.');                                       // :91 (whole transaction rolls back)
    body.documents.forEach(function (receipt) { if (r.guest.consents[receipt.key] === undefined) r.guest.consents[receipt.key] = Number(receipt.version); });
    ctx.save();
    return ok(authEnvelope(state, r.guest, r.draft));
  });
  on('POST', '/guest/channel-reference', function (ctx) { // GuestOnboardingController.php:98-107
    var body = authNormalize(ctx.body);
    var errors = authValidate(body, { provider: ['required', ['in', ['telegram']]], init_data: ['required', 'string', ['max', 16384]] });
    if (errors) return authInvalid(errors);
    if (!authGuest(ctx.state)) return authAbort(401);
    return authAbort(503); // authentication.channel_correlation_enabled is off on the demo stand (:102)
  });
  on('POST', '/guest/photo', function (ctx) { // GuestOnboardingController.php:109-135; the file is never read
    var body = authNormalize(ctx.body), state = ctx.state;
    var errors = authValidate(body, { draft_id: ['required', 'uuid'], revision: ['required', 'integer', ['min', 0]] });
    if (errors) return authInvalid(errors);
    var r = authGuestDraft(state, body.draft_id); if (r.error) return r.error;
    if (!authProcessingAllowed(authGuestDocuments(r.guest))) return authAbort(409, 'Подтвердите актуальное согласие на обработку данных.');
    var photoErrors = authValidate(body, { photo: ['required', 'file', ['max', 15360]] }, { 'photo.max': 'Фото должно быть не больше 15 МБ.' }); // ProfilePhotos.php:15
    if (photoErrors) return authInvalid(photoErrors);
    if (['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'].indexOf(String(body.photo.type || '').toLowerCase()) < 0) {
      return authInvalid({ photo: ['Выберите JPEG, PNG, WebP, HEIC или HEIF до 15 МБ. Не удалось обработать фото: попробуйте другое изображение.'] }); // :14-20
    }
    var d = r.draft;
    if (d.revision !== Number(body.revision)) return authAbort(409);                                     // :124
    var t = authIso(now());
    (d.photos || []).forEach(function (p) { if (!p.deleted_at) p.deleted_at = t; });                    // :127
    var photo = { id: authUuid(), mime: 'image/jpeg', width: 1080, height: 1350, claimed_user_id: d.claimed_user_id, deleted_at: null, transferred_at: null, expires_at: d.expires_at, created_at: t };
    d.photos = (d.photos || []).concat([photo]).slice(-5);
    d.revision += 1; d.updated_at = t;
    ctx.save();
    return ok({ photo: { id: photo.id, mime: photo.mime, width: photo.width, height: photo.height }, revision: d.revision });
  });
  function authOwnedPhoto(state, id) { // GuestOnboardingController.php:137-141
    var g = authGuest(state);
    if (!g) return { error: authAbort(401) };
    var t = now(), hit = null;
    authLiveDrafts(g).forEach(function (d) { (d.photos || []).forEach(function (p) { if (p.id === id && !p.deleted_at && !p.transferred_at && authMs(p.expires_at) > t) hit = { photo: p, draft: d }; }); });
    if (!hit) return { error: authAbort(404) };
    var r = authGuestDraft(state, hit.draft.id); if (r.error) return r;
    return hit;
  }
  on('GET', '/guest/photo/:photo', function (ctx) {
    if (!authUuidRe.test(ctx.params.photo)) return authAbort(404);
    var expected = authExpected(ctx); if (expected) return expected;
    var hit = authOwnedPhoto(ctx.state, ctx.params.photo); if (hit.error) return hit.error;
    // Synthetic picture instead of the stored upload (uploads are never read by the demo).
    var r = blob(decodeURIComponent(DEMO_IMAGE.slice(DEMO_IMAGE.indexOf(',') + 1)), 'image/svg+xml');
    r.headers.set('Cache-Control', 'private, no-store');
    return r;
  });
  on('DELETE', '/guest/photo/:photo', function (ctx) { // GuestOnboardingController.php:149-160
    if (!authUuidRe.test(ctx.params.photo)) return authAbort(404);
    var body = authNormalize(ctx.body), state = ctx.state;
    var errors = authValidate(body, { draft_id: ['required', 'uuid'], revision: ['required', 'integer', ['min', 0]] });
    if (errors) return authInvalid(errors);
    var r = authGuestDraft(state, body.draft_id); if (r.error) return r.error;
    var d = r.draft;
    if (d.revision !== Number(body.revision)) return authAbort(409);
    var p = (d.photos || []).filter(function (x) { return x.id === ctx.params.photo && !x.transferred_at; })[0];
    if (!p) return authAbort(404);
    if (!p.deleted_at) { p.deleted_at = authIso(now()); d.revision += 1; d.updated_at = p.deleted_at; }
    ctx.save();
    return ok({ deleted: true });
  });
  // Public storefront images: the demo never links them (data: images only, contract §3.2) — nothing stored.
  ['/guest/storefront/:community/portrait/:portrait', '/guest/storefront/:community/image/:kind/:asset', '/guest/storefront/:community/card-image/:kind/:asset'].forEach(function (path) {
    on('GET', path, function () { return authAbort(404); });
  });

  /* ======================= cross-cabinet reads (contract §3.2) ======================= */
  // ParticipantEntry::communities (ParticipantEntry.php:18-24): entitled memberships only.
  function authMemberCommunities() {
    if (isGuest() || MODE.identity === 'verified') return [];
    return Object.keys({ 1: 1, 2: 1 }).map(Number).filter(function (cid) { return communityById(cid) && isMember(cid, CURRENT_USER_ID); });
  }
  function authCommunityRow(state, cid) {
    var c = communityById(cid), b = brandingFor(state, cid);
    return { id: c.id, name: b.name, slug: c.slug, accent_color: b.accent_color, accent_color_end: b.accent_color_end, accent_gradient_angle: b.accent_gradient_angle, custom_colors_enabled: b.custom_colors_enabled, custom_logo_enabled: b.custom_logo_enabled };
  }
  // Community::participantLogoUrl (Community.php:162-167): no logo while the custom logo is switched off.
  function authParticipantLogo(state, cid) { var b = brandingFor(state, cid); return b.custom_logo_enabled === false ? null : b.logo_url; }
  on('GET', '/participant/communities', function (ctx) { // ParticipantEventController.php:19-23
    var guard = needUser() || authExpected(ctx); if (guard) return guard;
    var ids = authMemberCommunities();
    if (!ids.length) return forbidden(); // ParticipantEntry.php:106 — opaque abort(403) without code
    return ok({ data: ids.map(function (cid) { return authCommunityRow(ctx.state, cid); }) });
  });
  on('GET', '/participant/home', function (ctx) { // ParticipantHomeController.php:16-78
    var guard = needUser() || authExpected(ctx); if (guard) return guard;
    var state = ctx.state, ids = authMemberCommunities(), t = now();
    var communities = ids.map(function (cid) {
      var c = communityById(cid), b = brandingFor(state, cid), raw = authRawPositioning(authSettings(state, cid), cid), positioning = {};
      authPositioningKeys.forEach(function (k) { if (raw[k] !== undefined) positioning[k] = raw[k]; });
      return { id: c.id, name: b.name, slug: c.slug, welcome_text: b.welcome_text, logo_url: authParticipantLogo(state, cid), custom_colors_enabled: b.custom_colors_enabled, custom_logo_enabled: b.custom_logo_enabled, accent_color: b.accent_color, accent_color_end: b.accent_color_end, accent_gradient_angle: b.accent_gradient_angle, positioning: positioning };
    });
    var events = [];
    ids.forEach(function (cid) {
      var list = typeof upcomingEventsFor === 'function' ? upcomingEventsFor(state, cid) : (typeof eventsFor === 'function' ? eventsFor(state, cid) : []);
      (list || []).forEach(function (e) { if (e && authMs(e.starts_at) > t) events.push(e); });
    });
    events.sort(function (a, b) { return authMs(a.starts_at) - authMs(b.starts_at) || a.id - b.id; });
    var u = userById(CURRENT_USER_ID);
    return ok({
      user: { id: u.id, name: u.name, email: MODE.loginEmail || CURRENT_EMAIL },
      communities: communities,
      // The synthetic account has no ended, revoked or pending memberships (see core requests).
      unavailable_memberships: [],
      events: events.slice(0, 6).map(function (e) {
        // RSVP of the current user: only the test-written key for the main event is known here (contract §5.2 `status`).
        var status = e.id === 101 && typeof state.status === 'string' ? state.status : null;
        return { id: e.id, community_id: e.community_id || 1, title: e.title, tz: e.tz, format: e.format, starts_at: e.starts_at, status: status };
      }),
      matches: [] // contract §5.3: no matches by default
    });
  });
  on('GET', '/participant/billing-communities', function (ctx) { // BillingTariffController.php:11-20
    var guard = needUser() || authExpected(ctx); if (guard) return guard;
    var state = ctx.state, ids = {};
    authMemberCommunities().forEach(function (cid) { ids[cid] = true; });
    var payments = typeof paymentsFor === 'function' ? paymentsFor(state) || [] : [];
    payments.forEach(function (p) { if (p && communityById(p.community_id)) ids[p.community_id] = true; });
    var sub = typeof subscriptionFor === 'function' ? subscriptionFor(state) : null;
    if (sub && communityById(sub.community_id)) ids[sub.community_id] = true;
    var rows = Object.keys(ids).map(function (cid) { return { id: Number(cid), name: brandingFor(state, cid).name }; });
    rows.sort(function (a, b) { return a.name.localeCompare(b.name, 'ru') || a.id - b.id; });
    return ok({ communities: rows });
  });
  on('GET', '/finance/access-alerts', function (ctx) { // PaymentAccessAlertController.php:10-14, PaymentAccessAlerts.php:45-66
    var guard = needUser() || authExpected(ctx); if (guard) return guard;
    var errors = authValidate(authQuery(ctx), { payment_id: ['sometimes', 'required', 'integer', ['min', 1]] });
    if (errors) return invalid(errors);
    // No paid order with incomplete access fulfilment exists in the synthetic set.
    return ok({ user_id: CURRENT_USER_ID, total: 0, alerts: [] }, { 'Cache-Control': 'private, no-store' });
  });
  on('POST', '/communities/:slug/visit', function (ctx) { // ParticipantAdmissionController.php:262-272
    var u = needUser(); if (u) return u;
    var c = communityBySlug(ctx.params.slug);
    if (!c) return notFound();
    if (authHeader(ctx, 'X-Expected-User-Id') !== null && authHeader(ctx, 'X-Expected-User-Id') !== String(CURRENT_USER_ID)) return fail(409, authAccountChanged);
    var denied = needParticipant(c.id); if (denied) return denied;
    return noContent();
  });
  on('POST', '/participant/notifications/telegram/context', function (ctx) { // EventNotificationController.php:25-31
    var body = authNormalize(ctx.body);
    if (!authPlain(body) || Object.keys(body).join(',') !== 'init_data' || typeof body.init_data !== 'string') return fail(422, 'Некорректные данные запуска Telegram.');
    return ok({ recorded: true });
  });
  on('GET', '/participant/communities/:cid/admission', function (ctx) { // ParticipantAdmissionController.php:233-238
    if (!/^\d+$/.test(ctx.params.cid)) return notFound();
    var u = needUser(); if (u) return u;
    var c = communityById(ctx.params.cid);
    if (!c) return notFound();
    var expected = authExpected(ctx); if (expected) return expected;
    var denied = needParticipant(c.id); if (denied) return denied;
    return ok({ allowed: true, community: { id: c.id, slug: c.slug }, branding: { logo_url: authParticipantLogo(ctx.state, c.id) } });
  });

  /* ======================= platform & dev (contract §3.24) ======================= */
  // LegalDocumentFileController::showPlatform serves PDFs only; the demo documents are text (format 'text').
  on('GET', '/platform/legal-documents/:version/pdf', function () { return notFound(); });
  // User 12 is not a platform administrator: every platform route is refused (app.tsx:696 shows the notice).
  ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].forEach(function (method) {
    var pattern = '/platform';
    on(method, pattern, function () { return needUser() || forbidden('Раздел для команды платформы.'); });
    for (var depth = 1; depth <= 8; depth++) {
      pattern += '/:p' + depth;
      on(method, pattern, function () { return needUser() || forbidden('Раздел для команды платформы.'); });
    }
  });
  // DevPaymentReviewController.php:12-15: only for the configured reviewer on the dev host → 404 here.
  on('GET', '/dev/payment-review', function () { return needUser() || notFound(); });
  /* =====================================================================
   * 15-participant — participant side of club admission and home (mock-contract §3.3, §3.10, §3.11):
   *   GET/POST /participant/entry/:slug, PUT /participant/entry/:slug/activation (goal + questionnaire),
   *   paid entry checkout (POST /communities/:cid/payments with entry_checkout, reconcile, show),
   *   GET /participant/communities/:cid/{admission,dashboard,welcome,rituals,request-results},
   *   POST …/request-results/:id/confirm, participant notifications (status, telegram, preference, category).
   * Server sources mirrored: app/Http/Controllers/ParticipantAdmissionController.php (PAC),
   *   app/Actions/ParticipantAdmission.php (PA), ParticipantActivation.php, GuestOnboarding.php,
   *   ActivationRecommendation.php, ParticipantHomeActivity.php, EventNotifications.php (EN),
   *   EventNotificationController.php, RequestResults.php, PaymentController.php, PaymentCheckout.php.
   * State keys owned here: verified, goal, profile_state (club 1, written by tests), activation {cid},
   *   participantNotifications, requestResults {cid}, entryPayments.
   * Identity: MODE.identity 'verified' answers entry endpoints as a signed-in NON-member, NON-author of
   *   club 1 (mock fiction; see 05-data). Everything is synthetic; no uploads are read.
   * Exported helper: dashboardFor(state, cid, overrides) → full participant dashboard
   *   (DashboardData & GoalDashboardData & {access_mode}, including `today`), see below.
   * ===================================================================== */

  var PART_GOALS = ['networking', 'help', 'experience', 'material', 'event', 'offer'];
  var PART_INTENTS = ['save', 'defer', 'skip', 'apply'];
  var PART_MODES = ['free', 'invite', 'manual', 'paid'];
  var PART_PROFILE_STATES = ['unstarted', 'saved', 'skipped', 'deferred', 'application'];
  // PAC.php:139 — profile keys accepted by PUT …/activation (apply has no niche/profession).
  var PART_PROFILE_KEYS_APPLY = ['request', 'help', 'display_name', 'telegram_username', 'city', 'competencies'];
  var PART_PROFILE_KEYS = ['request', 'help', 'display_name', 'telegram_username', 'city', 'niche', 'profession', 'competencies'];
  // GuestOnboarding.php:144-145 — text limits; profession only outside applications.
  var PART_TEXT_LIMITS = { display_name: 120, biography: 2000, city: 100, niche: 100, help: 200, request: 200 };
  // app/Support/TelegramUsername.php:9-15
  var PART_TG_RESERVED = ['addemoji', 'addlist', 'addstickers', 'addtheme', 'auth', 'boost', 'confirmphone', 'contact', 'giftcode', 'invoice', 'joinchat', 'login', 'mproxy', 'passport', 'proxy', 'resolve', 'setlanguage', 'share', 'socks', 'stars', 'telegram', 'tonsite'];
  // PA.php:14-22 + lang/ru/server.php:436-439
  var PART_CATALOGUE = [
    { key: 'profile', label: 'Заполнить профиль', available: true, path: '/profile' },
    { key: 'introduction', label: 'Представиться в сообществе', available: true, path: '/feed?compose=introduction' },
    { key: 'networking', label: 'Найти полезное знакомство', available: true, path: '/members?mode=swipe' },
    { key: 'event_rsvp', label: 'Записаться на событие', available: true, path: '/events' }
  ];
  var PART_HOME_BLOCKS = { events: true, discussions: true, offer: true };
  var PART_TRAFFIC_KEYS = ['source', 'referral', 'utm_source', 'utm_medium', 'utm_campaign'];
  var PART_CATEGORY_KEYS = ['events', 'mentions', 'networking', 'billing', 'club_news'];
  var PART_LONG_WORD = 'Продуктоваястратегия'.repeat(6); // one unbroken 120-character word (layout coverage)
  var PART_PAYMENT_ID_OFFSET = 6000; // entry payment ids start at 7001 (nextId starts at 1001)
  // Used only when 60-commerce does not export entryTariffsFor (test: last option 11 900 ₽, demo-journeys.ts:199-201).
  var PART_FALLBACK_TARIFFS = {
    1: [
      { id: 21, title: 'Месяц', amount_minor: 490000, period_months: 1, one_time: false },
      { id: 22, title: 'Полгода', amount_minor: 2490000, period_months: 6, one_time: false },
      { id: 23, title: 'Год', amount_minor: 1190000, period_months: 12, one_time: false }
    ],
    2: [{ id: 24, title: 'Сезон', amount_minor: 390000, period_months: 3, one_time: false }]
  };
  var PART_PLATFORM_DOCS = [
    { id: 1, kind: 'terms', version: 3, content: 'Пользовательское соглашение демо-платформы (синтетический текст).\n\n1. Платформа помогает авторам вести сообщества, а участникам — находить знакомства, встречи и материалы.\n2. Участник отвечает за достоверность сведений в своём профиле.\n3. Вопросы о работе сервиса принимаются по адресу support@example.test — ответ в течение рабочего дня.' },
    { id: 2, kind: 'personal_data', version: 2, content: 'Согласие на обработку персональных данных (синтетический текст).\n\nЯ соглашаюсь, что платформа хранит имя, адрес электронной почты и ответы анкеты, чтобы показывать профиль участникам сообщества и подбирать полезные знакомства. Согласие можно отозвать в разделе «Безопасность».' }
  ];
  // Used only when 70-author does not export legalDocumentsFor. Community 2 deliberately differs (rules only).
  var PART_COMMUNITY_DOCS = {
    1: [
      { id: 11, kind: 'rules', version: 2, days: -40, content: 'Правила клуба «Продуктовая стратегия»\n\n— Делимся опытом, а не рекламой.\n— Вопрос в ленте публикуем с контекстом и целью.\n— Обратная связь — по делу и без оценок личности.\n— Материалы клуба не выносим за его пределы.' },
      { id: 12, kind: 'privacy', version: 1, days: -60, content: 'Политика конфиденциальности клуба: автор видит профиль участника, отметки о встречах и ответы анкеты. Данные используются только для работы клуба и не передаются третьим лицам.' },
      { id: 13, kind: 'terms', version: 1, days: -60, content: 'Оферта автора клуба: участие предоставляется на условиях выбранного тарифа. Записи встреч и библиотека доступны весь оплаченный период.' }
    ],
    2: [
      { id: 21, kind: 'rules', version: 1, days: -12, content: 'Правила второго сообщества: обсуждаем только рабочие кейсы участников и не публикуем персональные данные клиентов. Новичков приветствуем в ветке знакомств.' }
    ]
  };
  var PART_POSITIONING = {
    1: { transformation: 'Помогаем продактам превращать гипотезы в продукты, за которые платят.', common_ground: 'Мы все запускаем продукты и учимся на собственных экспериментах.', value: 'Разборы продуктов участников, честная обратная связь и регулярные встречи.', jobs: ['Проверить гипотезу', 'Найти первых клиентов'], audience: 'Продакт-менеджерам, основателям и дизайнерам продукта.', activities: 'Еженедельные разборы, обсуждения в ленте и библиотека материалов.', values: 'Открытость, уважение ко времени, конкретика.', rules: 'Делимся опытом, а не рекламой.', rules_document: null, business_model: '', product_context: '' },
    2: { transformation: '', common_ground: 'Маркетологи, которые проверяют каналы роста на небольших бюджетах.', value: '', jobs: [], audience: '', activities: '', values: '', rules: '', rules_document: null, business_model: '', product_context: '' }
  };
  // Fallback own profile of user 12 in club 1 when 30-people does not export ownProfileFor
  // (contract §5.2: `profile: null` means the default, complete profile).
  var PART_DEFAULT_PROFILE = { display_name: 'Алексей Демо', biography: 'Автор клуба. Помогаю продактам проверять гипотезы и запускать продукты.', city: 'Москва', niche: 'B2B SaaS', profession: 'Автор клуба', competencies: ['Запуск', 'Исследования'], help: 'Разбор продуктовой стратегии и метрик', request: 'Ищу участников для пилотного интенсива', links: [], matching_visible: true };

  registerModule('part', function () {
    return {
      // Test-written keys (mock-contract §5.2): semantics are fixed.
      verified: false,             // true + direct /participant/entry/* load → answer as a non-member (99-boot, lifecycle.mjs:122)
      goal: null,                  // club 1 activation goal (check-ds-invariants.mjs:27)
      profile_state: 'unstarted',  // club 1 activation state; 'unstarted' sends entry to ?activation=goal (cabinet-entry-feed.mjs:124)
      // Per-community admission/activation record of user 12 (goal/profile_state for cid ≠ 1 live here).
      activation: {
        1: { accepted: [], decision: null, application: null, profile: null, joined: null, paid: false },
        2: { accepted: [], decision: null, application: null, profile: null, joined: null, paid: false, goal: null, profile_state: 'unstarted' }
      },
      // telegram_connections + notification_preferences + community_notification_preferences of user 12.
      participantNotifications: { connected: true, chat_id: '900001', delivery_status: 'ready', linked_at: isoAt(-21, 10, 15), preference: 'enabled', categories: {} },
      // community_request_results. Club 1 rows do not involve user 12: the participant list of user 12 stays
      // empty by default (cabinet-composition.ts:106, cabinet-headings.mjs:19).
      requestResults: {
        1: [
          { id: 1, user_id: 2, helper_id: 3, outcome: 'thanks', reason: 'Дарья искала, как провести первые интервью с клиентами.\nИван поделился сценарием CustDev и разобрал с ней три первых звонка.\nПосле этого появились два пилотных клиента.', revision: 2, owner_confirmed_revision: 2, helper_confirmed_revision: null, recorded_by: 12, created_at: isoAt(-9, 12, 30) },
          { id: 2, user_id: 5, helper_id: null, outcome: 'outside', reason: 'Запрос на подрядчика для лендинга закрыт: участник нашёл дизайнера через знакомых вне сообщества, помощь клуба не понадобилась.', revision: 1, owner_confirmed_revision: null, helper_confirmed_revision: null, recorded_by: 12, created_at: isoAt(-4, 18, 5) }
        ],
        2: [
          { id: 3, user_id: 31, helper_id: 32, outcome: 'thanks', reason: 'Разобрали воронку регистрации и убрали лишний шаг подтверждения.', revision: 1, owner_confirmed_revision: 1, helper_confirmed_revision: 1, recorded_by: 12, created_at: isoAt(-15, 10, 0) },
          { id: 4, user_id: 33, helper_id: null, outcome: 'irrelevant', reason: 'Запрос потерял актуальность: ' + PART_LONG_WORD, revision: 1, owner_confirmed_revision: null, helper_confirmed_revision: null, recorded_by: 12, created_at: isoAt(-7, 9, 40) },
          { id: 5, user_id: 35, helper_id: 36, outcome: 'outside', reason: 'Участница настроила сквозную аналитику сама.\nСообщество помогло только советом.', revision: 3, owner_confirmed_revision: null, helper_confirmed_revision: null, recorded_by: 12, created_at: isoAt(-2, 16, 20) }
        ]
      },
      // Entry subscription payments created by the paid entry checkout (ids ≥ 7001).
      entryPayments: []
    };
  });

  /* ---------- small utilities ---------- */
  function partAssign(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (src) Object.keys(src).forEach(function (k) { target[k] = src[k]; });
    }
    return target;
  }
  function partList(v) { return Array.isArray(v) ? v : (isPlainObject(v) && Array.isArray(v.data) ? v.data : []); }
  function partCid(raw) { return /^\d+$/.test(String(raw)) && Number(raw) > 0 ? Number(raw) : null; }
  function partTime(v) { var t = Date.parse(v); return isNaN(t) ? 0 : t; }
  function partVerified() { return MODE.identity === 'verified'; }
  function partBool(query, key) { return ['1', 'true', 'on', 'yes'].indexOf(String(query.get(key) || '').toLowerCase()) >= 0; }
  function partInt(v) { return (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^-?\d+$/.test(v.trim())); }
  function partBoolish(v) { return v === true || v === false || v === 0 || v === 1 || v === '0' || v === '1'; }
  function partHeader(ctx, name) {
    var h = ctx.init && ctx.init.headers;
    if (!h) return null;
    if (typeof h.get === 'function') return h.get(name);
    var hit = Object.keys(h).filter(function (k) { return k.toLowerCase() === name.toLowerCase(); })[0];
    return hit ? String(h[hit]) : null;
  }
  // lang/ru/validation.php — Laravel attribute = field name with "_" → " ".
  function partMsg(rule, field, extra) {
    var t = {
      required: 'Поле :attribute обязательно.', present: 'Значение поля :attribute должно быть.',
      array: 'Значение поля :attribute должно быть массивом.', list: 'Значение поля :attribute должно быть списком.',
      string: 'Значение поля :attribute должно быть строкой.', integer: 'Значение поля :attribute должно быть целым числом.',
      boolean: 'Значение поля :attribute должно быть логического типа.', 'in': 'Значение поля :attribute отсутствует в списке разрешённых.',
      distinct: 'Элементы в значении поля :attribute не должны повторяться.', regex: 'Значение поля :attribute имеет некорректный формат.',
      missing: 'Значение поля :attribute должно отсутствовать.',
      max_string: 'Количество символов в значении поля :attribute не может превышать :max.',
      max_array: 'Количество элементов в поле :attribute не может превышать :max.',
      max_numeric: 'Значение поля :attribute не может быть больше :max.', min_numeric: 'Значение поля :attribute должно быть не меньше :min.',
      size_string: 'Количество символов в поле :attribute должно быть равным :size.',
      prohibited_unless: 'Значение поля :attribute запрещено, если :other не состоит в :values.'
    }[rule];
    var out = t.replace(':attribute', String(field).replace(/_/g, ' '));
    Object.keys(extra || {}).forEach(function (k) { out = out.replace(':' + k, extra[k]); });
    return out;
  }
  function partLater(ctx, self) {
    var seen = false;
    return HANDLERS.some(function (h) {
      if (h.fn === self) { seen = true; return false; }
      return seen && h.method === ctx.method && h.re.test(ctx.path);
    });
  }
  function partDelegate(ctx, self) {
    // Core has no fall-through (99-boot dispatch: first match wins). Hand requests that are not ours to the
    // next registered handler for the same route, as if this module had not matched (see core_requests).
    var seen = false;
    for (var i = 0; i < HANDLERS.length; i++) {
      var h = HANDLERS[i];
      if (h.fn === self) { seen = true; continue; }
      if (!seen || h.method !== ctx.method) continue;
      var m = h.re.exec(ctx.path);
      if (!m) continue;
      var params = {};
      h.keys.forEach(function (k, idx) { params[k] = decodeURIComponent(m[idx + 1]); });
      return h.fn(partAssign({}, ctx, { params: params }));
    }
    MISSES.push(ctx.method + ' ' + ctx.path);
    return fail(404, 'Синтетический стенд: этот запрос не реализован.', { code: 'mock_not_implemented' });
  }

  /* ---------- guarded cross-module reads (every helper is optional) ---------- */
  function partEvents(state, cid) {
    var list = typeof eventsFor === 'function' ? partList(eventsFor(state, cid)) : [];
    return list.filter(function (e) { return e && (e.community_id === undefined || Number(e.community_id) === Number(cid)) && !e.deleted_at; });
  }
  function partUpcoming(state, cid) {
    var list = typeof upcomingEventsFor === 'function' ? partList(upcomingEventsFor(state, cid)) : partEvents(state, cid);
    var t = now();
    return list.filter(function (e) { return e && partTime(e.starts_at) > t && (e.community_id === undefined || Number(e.community_id) === Number(cid)); })
      .slice().sort(function (a, b) { return partTime(a.starts_at) - partTime(b.starts_at) || a.id - b.id; });
  }
  function partPosts(state, cid) { return typeof feedPostsFor === 'function' ? partList(feedPostsFor(state, cid)) : []; }
  function partTaxonomy(state, cid) {
    var t = typeof feedTaxonomyFor === 'function' ? feedTaxonomyFor(state, cid, true) : null; // participant view: active taxa
    return { types: isPlainObject(t) ? partList(t.types) : [], tags: isPlainObject(t) ? partList(t.tags) : [] };
  }
  function partMaterials(state, cid) { return typeof participantMaterialsFor === 'function' ? partList(participantMaterialsFor(state, cid)) : []; }
  function partOffer(state, cid) {
    var o = typeof offerFor === 'function' ? offerFor(state, cid) : null;
    if (Array.isArray(o)) o = o.filter(function (x) { return x && (!x.status || x.status === 'published'); })[0] || null;
    return isPlainObject(o) ? o : null;
  }
  function partPayments(state, cid) { return typeof paymentsFor === 'function' ? partList(paymentsFor(state, cid)) : []; }
  function partAccessSettings(state, cid) { var a = typeof accessFor === 'function' ? accessFor(state, cid) : null; return isPlainObject(a) ? a : null; }
  function partSettings(state, cid) { var s = typeof settingsFor === 'function' ? settingsFor(state, cid) : null; return isPlainObject(s) ? s : null; }
  function partCards(state, cid) { return typeof memberCardsFor === 'function' ? partList(memberCardsFor(state, cid)) : []; }
  // ownProfileFor(state) describes user 12 in club 1 only (30-people).
  function partOwnProfile(state, cid) { var p = Number(cid) === 1 && typeof ownProfileFor === 'function' ? ownProfileFor(state) : null; return isPlainObject(p) ? p : null; }
  function partPublishedStorefront(state, cid) { var s = typeof publishedStorefront === 'function' ? publishedStorefront(state, cid) : null; return isPlainObject(s) ? s : null; }
  function partPublishedWelcome(state, cid) {
    // ParticipantAdmission.php:351-359 — published snapshot: its welcome screen body is the greeting ('' without one);
    // nothing published: community welcome_text (the caller's fallback).
    if (typeof admPublishedWelcome === 'function') {
      var snap = admPublishedWelcome(state, cid);
      if (isPlainObject(snap)) {
        var first = partList(snap.screens).filter(function (s) { return s && s.type === 'welcome'; })[0];
        return { blocks: isPlainObject(snap.home_blocks) ? snap.home_blocks : null, greeting: first ? String(first.body || '') : '' };
      }
      if (snap === null && typeof publishedWelcomeBlocks === 'function') return { blocks: publishedWelcomeBlocks(state, cid), greeting: null };
    }
    // publishedWelcomeBlocks may return the published home_blocks or a published snapshot {home_blocks, screens}.
    var p = typeof publishedWelcomeBlocks === 'function' ? publishedWelcomeBlocks(state, cid) : null;
    if (!isPlainObject(p)) return { blocks: null, greeting: null };
    if (isPlainObject(p.home_blocks) || Array.isArray(p.screens)) {
      var screen = partList(p.screens).filter(function (s) { return s && s.type === 'welcome'; })[0];
      return { blocks: isPlainObject(p.home_blocks) ? p.home_blocks : null, greeting: screen ? String(screen.body || '') : null };
    }
    return { blocks: p, greeting: null };
  }
  function partEntryOptions(state, cid) {
    var list = typeof entryTariffsFor === 'function' ? partList(entryTariffsFor(state, cid)) : clone(PART_FALLBACK_TARIFFS[cid] || []);
    // PAC.php:115-118 — provider_disclosure_id is null while provider optional enrollment is unavailable.
    return list.filter(function (t) { return t && (!t.kind || t.kind === 'subscription') && t.active !== false; }).map(function (t) {
      return { id: Number(t.id), title: String(t.title || ''), amount_minor: Number(t.amount_minor), period_months: Number(t.period_months), one_time: Boolean(t.one_time), provider_disclosure_id: null };
    });
  }
  function partHasPurchase(state, cid, kind, subjectId) {
    return partPayments(state, cid).some(function (p) {
      return p && (p.community_id === undefined || Number(p.community_id) === Number(cid)) && p.kind === kind && Number(p.subject_id) === Number(subjectId) && p.status === 'succeeded' && (!p.fulfillment_status || p.fulfillment_status === 'completed') && !p.access_revoked && !p.access_revoked_at;
    });
  }

  /* ---------- activation record, membership and documents ---------- */
  function partRecord(state, cid) {
    if (!isPlainObject(state.activation)) state.activation = {};
    if (!isPlainObject(state.activation[cid])) state.activation[cid] = { accepted: [], decision: null, application: null, profile: null, joined: null, paid: false };
    var r = state.activation[cid];
    if (!Array.isArray(r.accepted)) r.accepted = [];
    return r;
  }
  function partGoalState(state, cid) {
    // Club 1 uses the test-written top-level keys; other communities keep theirs in activation[cid].
    var src = Number(cid) === 1 ? state : partRecord(state, cid);
    var goal = PART_GOALS.indexOf(src.goal) >= 0 ? src.goal : null;
    var ps = PART_PROFILE_STATES.indexOf(src.profile_state) >= 0 ? src.profile_state : 'unstarted';
    return { goal: goal, profile_state: ps };
  }
  function partSetGoalState(state, cid, goal, ps) {
    var dst = Number(cid) === 1 ? state : partRecord(state, cid);
    dst.goal = goal; dst.profile_state = ps;
  }
  function partIsAuthor(cid) { var c = communityById(cid); return !partVerified() && Boolean(c) && c.author_id === CURRENT_USER_ID; }
  function partMembership(state, cid) {
    // verified + case=paid: the non-member already joined (membership 'approved', PA.php:278) and has not paid yet.
    if (partVerified()) return Number(cid) === 1 && isPaidCase() ? { status: 'approved' } : null;
    if (isMember(cid, CURRENT_USER_ID)) return { status: 'active' };
    var joined = partRecord(state, cid).joined;
    return joined ? { status: joined } : null;
  }
  function partMode(state, cid) {
    if (Number(cid) === 1 && isPaidCase()) return 'paid';
    var a = partAccessSettings(state, cid);
    if (a && PART_MODES.indexOf(a.mode) >= 0) return a.mode;
    if (Number(cid) === 1 && PART_MODES.indexOf(state.accessMode) >= 0) return state.accessMode;
    return 'free';
  }
  function partEntitled(state, cid, mode, membership, author) {
    // ParticipantMembership::administrativeEntitlement (app/Models/ParticipantMembership.php:29-36).
    if (!membership) return false;
    if (author) return true;
    if (membership.status === 'active' && mode !== 'paid') return true;
    return mode === 'paid' && partCovered(state, cid);
  }
  function partCovered(state, cid) {
    // PaymentAccess::has(subscription): a fulfilled, unexpired subscription payment of this community.
    if (partRecord(state, cid).paid === true) return true;
    return partPayments(state, cid).some(function (p) {
      return p && Number(p.community_id) === Number(cid) && p.kind === 'subscription' && Number(p.subject_id) === Number(cid) && p.status === 'succeeded'
        && p.fulfillment_status === 'completed' && !p.access_revoked_at && (!p.period_end || partTime(p.period_end) > now());
    });
  }
  function partCommunityDocs(state, cid) {
    if (typeof legalDocumentsFor === 'function') {
      // 70-author owns the documents: current rules = positioning.rules_document, terms/privacy = latest version.
      var pick = {};
      partList(legalDocumentsFor(state, cid)).forEach(function (d) {
        if (!d || !(Number(d.id) > 0) || ['privacy', 'terms'].indexOf(d.kind) < 0) return;
        if (!pick[d.kind] || Number(d.version) > Number(pick[d.kind].version)) pick[d.kind] = d;
      });
      var s = partSettings(state, cid);
      var rules = s && isPlainObject(s.positioning) && isPlainObject(s.positioning.rules_document) && Number(s.positioning.rules_document.id) > 0 ? s.positioning.rules_document : null;
      // PA.php:62-74 — current rules first, then the latest privacy policy and offer.
      return (rules ? [rules] : []).concat(['privacy', 'terms'].filter(function (k) { return pick[k]; }).map(function (k) { return pick[k]; }));
    }
    return (PART_COMMUNITY_DOCS[cid] || []).map(function (d) {
      return { id: d.id, community_id: Number(cid), kind: d.kind, version: d.version, content: d.content, format: 'text', created_at: isoAt(d.days, 12, 0) };
    });
  }
  function partDocuments(state, cid) {
    var rec = partRecord(state, cid);
    // Seeded club 1 member: current versions accepted. verified + case=paid: accepted when joining (before paying).
    var baseline = (!partVerified() && isMember(cid, CURRENT_USER_ID)) || (partVerified() && Number(cid) === 1 && isPaidCase());
    var platform = PART_PLATFORM_DOCS.map(function (d) {
      // Platform documents are accepted at sign-up by every signed-in account (10-auth flow).
      return { key: 'platform:' + d.id, kind: d.kind, version: d.version, content: d.content, required: true, accepted: true, accepted_version: d.version, format: 'text' };
    });
    var community = partCommunityDocs(state, cid).map(function (d) {
      var key = 'community:' + d.id;
      var accepted = baseline || rec.accepted.indexOf(key) >= 0;
      return partAssign({}, d, { format: d.format || 'text', key: key, required: true, accepted: accepted, accepted_version: accepted ? d.version : null });
    });
    return platform.concat(community);
  }
  function partConsent(documents) {
    // PA.php:81-86 — exactly two platform documents and every required document accepted.
    var required = documents.filter(function (d) { return d.required; });
    return required.filter(function (d) { return d.key.indexOf('platform:') === 0; }).length === 2 && required.every(function (d) { return d.accepted; });
  }
  function partAccessState(state, cid, mode, author, entitled) {
    // PA.php:150-181 (invitation tokens are not modelled: invite → invitation_required).
    if (author || entitled) return 'ready';
    if (mode === 'manual') {
      var d = partRecord(state, cid).decision;
      if (d === 'pending' || d === 'rejected') return 'application_' + d;
      if (!d) return 'application_required';
    }
    if (mode === 'free') return 'ready';
    if (mode === 'invite') return 'invitation_required';
    if (mode === 'paid') return partEntryOptions(state, cid).length ? 'payment_required' : 'payment_not_configured';
    return 'manual_required';
  }
  function partFacts(state, cid) {
    var mode = partMode(state, cid);
    var author = partIsAuthor(cid);
    var membership = partMembership(state, cid);
    var existing = partEntitled(state, cid, mode, membership, author);
    var documents = partDocuments(state, cid);
    return { mode: mode, author: author, membership: membership, existing: existing, access: partAccessState(state, cid, mode, author, existing), documents: documents, consent: partConsent(documents), rec: partRecord(state, cid) };
  }
  function partActivationHref(c) { return '/participant/entry/' + c.slug + '?activation=goal'; }
  function partStatusHref(c) { return '/participant/entry/' + c.slug + '?activation=status'; }
  function partHome(cid) { return '/app/communities/' + cid + '/dashboard'; }
  function partDestination(state, c) {
    // PA.php:183-194 — unstarted activation goes to the goal step, otherwise to the club home.
    return partGoalState(state, c.id).profile_state === 'unstarted' ? partActivationHref(c) : partHome(c.id);
  }
  function partPositioning(state, cid) {
    var s = partSettings(state, cid);
    return partAssign({}, PART_POSITIONING[cid] || PART_POSITIONING[2], s && isPlainObject(s.positioning) ? s.positioning : null);
  }
  function partPositioningComplete(state, cid) {
    var s = partSettings(state, cid);
    if (s && typeof s.positioning_complete === 'boolean') return s.positioning_complete;
    var c = communityById(cid);
    return Boolean(c && c.positioning_complete);
  }
  function partProfileOut(cid, p) {
    // ParticipantProfile::entryData (app/Models/ParticipantProfile.php:39-83) without the photo route.
    if (!isPlainObject(p)) return null;
    return {
      user_id: CURRENT_USER_ID, community_id: Number(cid), display_name: p.display_name || '', biography: p.biography || '', city: p.city || '',
      niche: p.niche || '', profession: p.profession || '', competencies: Array.isArray(p.competencies) ? p.competencies.slice() : [],
      help: p.help || '', request: p.request || '', links: [], matching_visible: true, photo_url: p.photo_url || null, telegram_username: p.telegram_username || null
    };
  }
  function partProfileData(state, cid) {
    // Latest activation questionnaire wins; then the 30-people profile; then the seeded default for club 1.
    var saved = partRecord(state, cid).profile;
    var own = partOwnProfile(state, cid);
    if (isPlainObject(saved)) return partAssign({}, own, saved);
    if (own) return own;
    return !partVerified() && isMember(cid, CURRENT_USER_ID) ? clone(PART_DEFAULT_PROFILE) : null;
  }
  function partProfileComplete(p) {
    // ParticipantProgress::profileComplete (app/Actions/ParticipantProgress.php:13-22).
    if (!p) return false;
    var filled = ['display_name', 'city', 'niche', 'help', 'request'].every(function (k) { return String(p[k] || '').trim() !== ''; });
    return filled && Array.isArray(p.competencies) && p.competencies.length > 0;
  }

  /* ---------- notification preferences ---------- */
  function partNotif(state) {
    if (!isPlainObject(state.participantNotifications)) state.participantNotifications = {};
    var n = state.participantNotifications;
    if (!isPlainObject(n.categories)) n.categories = {};
    return n;
  }
  function partCategoryEnabled(state, cid, key) {
    var o = partNotif(state).categories[cid + ':' + key];
    if (typeof o === 'boolean') return o;
    if (key === 'events') {
      // cabinet-entry-feed.mjs:138 — reminders preselected only after a Telegram phone sign-in.
      var method = state.loginMethod || MODE.loginMethod;
      return method ? method === 'telegram_phone' : true;
    }
    // cabinet-entry-feed.mjs:139 — club news always preselected (server default is off: EN.php:104).
    return true;
  }
  function partParticipantCids() {
    // ParticipantEntry::communities — club memberships with entitlement (verified answers as a non-member).
    return partVerified() ? [] : [1, 2].filter(function (cid) { return isMember(cid, CURRENT_USER_ID); });
  }
  function partCategories(state) {
    // EN.php:107-129 — participant categories, payment_access for author communities.
    var participant = partParticipantCids();
    var out = [];
    [1, 2].forEach(function (cid) {
      var c = communityById(cid);
      var keys = participant.indexOf(cid) >= 0 ? PART_CATEGORY_KEYS.slice() : [];
      if (c.author_id === CURRENT_USER_ID) keys.push('payment_access');
      if (!keys.length) return;
      out.push({ id: cid, name: c.name, categories: keys.map(function (k) { return { key: k, enabled: partCategoryEnabled(state, cid, k) }; }) });
    });
    return out;
  }

  /* ---------- events, RSVP and reminders (read-only views over 40-events) ---------- */
  function partMainEventId(state) { var e = partUpcoming(state, 1)[0]; return e ? e.id : null; }
  function partOwnRsvp(state, cid, eventId) {
    if (typeof evSummaryFor === 'function') { var s = evSummaryFor(state, cid, eventId); if (isPlainObject(s)) return s.status || null; }
    var map = state.rsvpByEvent;
    var v = isPlainObject(map) ? map[eventId] : undefined;
    // 40-events stores RSVP rows per event ({eventId: [{user_id, status}]}).
    if (Array.isArray(v)) v = (v.filter(function (r) { return r && Number(r.user_id) === CURRENT_USER_ID; })[0] || {}).status;
    if (isPlainObject(v)) v = v.status;
    if (['going', 'maybe', 'no'].indexOf(v) >= 0) return v;
    // mock-contract §5.2: `status` is the user's RSVP of the main (first upcoming) club 1 event.
    if (Number(cid) === 1 && ['going', 'maybe', 'no'].indexOf(state.status) >= 0 && eventId === partMainEventId(state)) return state.status;
    return null;
  }
  function partReminderAttention(state, cid, status) {
    // ParticipantHomeActivity.php:72-73 + EN.php:92-104
    if (status !== 'going' && status !== 'maybe') return null;
    var n = partNotif(state);
    if (!n.connected || n.delivery_status !== 'ready') return 'telegram_disconnected';
    if (n.preference !== 'enabled') return 'telegram_disabled';
    return partCategoryEnabled(state, cid, 'events') ? null : 'community_disabled';
  }
  function partRsvpSummary(state, cid, ev) {
    var s = typeof evSummaryFor === 'function' ? evSummaryFor(state, cid, ev.id) : null;
    if (isPlainObject(s)) {
      // 40-events leaves reminder_attention to the notifications owner (this module).
      s = partAssign({}, s);
      if (!s.reminder_attention && s.rsvp_available) s.reminder_attention = partReminderAttention(state, cid, s.status);
      return s;
    }
    var status = partOwnRsvp(state, cid, ev.id);
    // Synthetic attendance when 40-events gives no counts: stable per event id, plus the user's own answer.
    var going = (typeof ev.going_count === 'number' ? ev.going_count : 3 + (ev.id % 5)) + (status === 'going' ? 1 : 0);
    var maybe = (typeof ev.maybe_count === 'number' ? ev.maybe_count : ev.id % 3) + (status === 'maybe' ? 1 : 0);
    var capacity = typeof ev.capacity === 'number' ? ev.capacity : null;
    var available = !(Number(ev.price_minor) > 0) || partHasPurchase(state, cid, 'event', ev.id);
    return {
      event_id: ev.id, status: status, going_count: going, maybe_count: maybe, capacity: capacity,
      remaining: capacity === null ? null : Math.max(0, capacity - going), full: capacity !== null && going >= capacity,
      rsvp_available: available, reminder_attention: available ? partReminderAttention(state, cid, status) : null
    };
  }
  function partReminderItems(state) {
    // EN.php:32-78 — reminder schedules of RSVPs in visible communities: past first (newest), then future; ≤ 20.
    // Only live schedules of current answers are listed: the default history must stay empty
    // (cabinet-composition.ts:94-96), so 40-events' stored eventReminders history is not merged here.
    var n = partNotif(state);
    var t = now();
    var items = [];
    var cids = partParticipantCids();
    var gate = function (item) {
      var allowed = n.connected && n.delivery_status === 'ready' && n.preference === 'enabled' && partCategoryEnabled(state, item.community_id, 'events');
      if (allowed || item.state !== 'scheduled') return item;
      return partAssign({}, item, { status: 'canceled', state: 'canceled', reason: 'ineligible' });
    };
    if (typeof evRemindersFor === 'function') {
      items = partList(evRemindersFor(partAssign({}, state, { eventReminders: [] })))
        .filter(function (x) { return x && cids.indexOf(Number(x.community_id)) >= 0; }).map(gate);
      return items.slice(0, 20);
    }
    cids.forEach(function (cid) {
      var allowed = n.connected && n.delivery_status === 'ready' && n.preference === 'enabled' && partCategoryEnabled(state, cid, 'events');
      partEvents(state, cid).forEach(function (ev) {
        var status = partOwnRsvp(state, cid, ev.id);
        var kinds = status === 'going' ? [['day', ev.going_day_reminder, 86400000], ['hour', ev.going_hour_reminder, 3600000]] : status === 'maybe' ? [['maybe_day', ev.maybe_day_reminder, 86400000]] : [];
        kinds.forEach(function (k, i) {
          if (k[1] === false) return;
          var due = partTime(ev.starts_at) - k[2];
          var past = due <= t;
          var st = allowed ? (past ? 'finished' : 'scheduled') : 'canceled';
          var outcome = st === 'finished' ? 'sent' : null;
          items.push({ id: 'schedule:' + (ev.id * 10 + i + 1), event_id: ev.id, community_id: cid, title: ev.title, due_at: new Date(due).toISOString(), kind: k[0],
            status: st === 'finished' ? outcome : st, state: st, outcome: outcome, reason: st === 'canceled' ? 'ineligible' : (outcome ? 'sent' : null), url: '/app/communities/' + cid + '/events/' + ev.id });
        });
      });
    });
    items.sort(function (a, b) {
      var at = partTime(a.due_at), bt = partTime(b.due_at), ap = at <= t, bp = bt <= t;
      if (ap !== bp) return ap ? -1 : 1;
      return (ap ? bt - at : at - bt) || (a.id < b.id ? 1 : -1);
    });
    return items.slice(0, 20);
  }
  function partNotificationsBody(state) {
    var n = partNotif(state);
    var communities = partCategories(state);
    var ready = n.connected && n.delivery_status === 'ready';
    var preference = ['enabled', 'disabled'].indexOf(n.preference) >= 0 ? n.preference : 'unset';
    return {
      notifications: { enabled: true, connected: Boolean(n.connected), delivery_status: n.connected ? (n.delivery_status || 'ready') : 'not_connected', linked_at: n.connected ? (n.linked_at || null) : null, preference: preference, onboarding_complete: preference !== 'unset' },
      // EN.php:76 — the server links to the bot launch; the synthetic stage uses a reserved host.
      telegram_launch_url: !ready && communities.length ? 'https://example.test/telegram/notifications' : null,
      communities: communities,
      items: partReminderItems(state)
    };
  }

  /* ---------- participant home (dashboard) ---------- */
  function partPersonProfile(state, cid, uid) {
    var card = partCards(state, cid).filter(function (p) { return p && Number(p.user_id) === Number(uid); })[0];
    if (card) return card;
    var u = userById(uid);
    if (!u) return null;
    return { user_id: u.id, community_id: Number(cid), display_name: u.name, biography: u.about, city: u.city, niche: '', profession: u.headline, competencies: [], help: '', request: '', links: [], matching_visible: true, matching_hidden: false, photo_url: u.photo_url };
  }
  function partMatches(state, cid) {
    // Mutual matches derive from the test-written `responses` map of club 1 (feed-matches.mjs:48-51).
    if (Number(cid) !== 1 || partVerified()) return { total: 0, data: [] };
    var responses = isPlainObject(state.responses) ? state.responses : {};
    var data = Object.keys(responses).filter(function (k) { return responses[k] === 'accept'; }).map(function (k) {
      var profile = partPersonProfile(state, cid, k);
      return profile ? { id: Number(k), profile: profile } : null;
    }).filter(Boolean);
    return { total: data.length, data: data.slice(0, 2) };
  }
  function partHomeEvent(state, cid, ev, rsvp) {
    // ParticipantHomeActivity.php:16-33 — preview only: no stream link; location only when joinable.
    var out = partAssign({}, ev);
    delete out.stream_url;
    delete out.local_starts_at;
    if (!rsvp.rsvp_available) out.location = null;
    out.purchase_available = Number(ev.price_minor) > 0 && !rsvp.rsvp_available && !rsvp.full && (ev.currency || 'RUB') === 'RUB';
    return out;
  }
  function partHomeActivity(state, cid, withPhotos) {
    var upcoming = partUpcoming(state, cid);
    var ev = upcoming[0] || null;
    var rsvp = ev ? partRsvpSummary(state, cid, ev) : null;
    var eventData = ev ? partHomeEvent(state, cid, ev, rsvp) : null;
    if (eventData && withPhotos) eventData.attendee_photo_urls = [];
    var cards = partCards(state, cid).filter(function (p) { return p && !p.matching_hidden; });
    var others = memberIds(cid).filter(function (id) { return id !== CURRENT_USER_ID; });
    var person = cards.filter(function (p) { return Number(p.user_id) !== CURRENT_USER_ID; })[0] || (others.length ? partPersonProfile(state, cid, others[0]) : null);
    var post = partPosts(state, cid).filter(function (p) { return p && !p.hidden && !p.hidden_at; }).sort(function (a, b) { return b.id - a.id; })[0] || null;
    return {
      today: { event: eventData, person: person, post: post },
      // memberCardsFor excludes user 12; the server counts every visible profile (ParticipantHomeActivity.php:37).
      member_total: cards.length ? cards.length + (!partVerified() && isMember(cid, CURRENT_USER_ID) ? 1 : 0) : memberIds(cid).length, event_total: upcoming.length, event_rsvp: rsvp, matches: partMatches(state, cid)
    };
  }
  function partOpenOffer(state, cid) {
    var o = partOffer(state, cid);
    if (!o || (o.status && o.status !== 'published') || !(Number(o.id) > 0) || partHasPurchase(state, cid, 'offer', o.id)) return null;
    return o;
  }
  function partOfferPrice(state, cid, o) {
    if (typeof o.price_minor === 'number') return o.price_minor;
    var t = isPlainObject(state.offerTariffs) ? state.offerTariffs[cid] : null;
    return isPlainObject(t) && t.active !== false && Number(t.subject_id) === Number(o.id) ? Number(t.amount_minor) : null;
  }
  function partEventDetail(ev) {
    try {
      var g = {};
      new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: ev.tz || 'UTC' })
        .formatToParts(new Date(ev.starts_at)).forEach(function (p) { g[p.type] = p.value; });
      return g.day + '.' + g.month + ' · ' + g.hour + ':' + g.minute + ' · ' + (ev.tz || 'UTC');
    } catch (e) { return null; }
  }
  function partNextMaterial(state, cid, competencies) {
    // KnowledgeBase::nextMaterial (app/Actions/KnowledgeBase.php:85-104): newest visible material sharing a tag.
    var wanted = (competencies || []).map(function (t) { return String(t).trim().toLowerCase(); }).filter(Boolean);
    if (!wanted.length) return null;
    var list = partMaterials(state, cid).filter(function (m) { return m && (!m.status || m.status === 'published'); }).sort(function (a, b) { return b.id - a.id; });
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var tags = (m.competency_tags || m.tags || []).map(function (t) { return String(isPlainObject(t) ? t.name : t).trim().toLowerCase(); });
      if (!tags.some(function (t) { return wanted.indexOf(t) >= 0; })) continue;
      if (m.locked === true || m.purchase_required === true || (isPlainObject(m.pricing) && m.pricing.paid && !m.purchased && !partHasPurchase(state, cid, 'material', m.id))) continue;
      var ahead = list.filter(function (x) { return x.id > m.id; }).length;
      return {
        label: m.title, href: '/app/communities/' + cid + '/materials/' + m.id, description: m.description || null,
        library_path: '/materials?view=library&page=' + (Math.floor(ahead / 20) + 1) + '&card=' + m.id,
        subject: { id: m.id, title: m.title, description: m.description || null, category: m.category || null, type: m.type || null, format: m.format || null, video_ready: typeof m.video_ready === 'boolean' ? m.video_ready : m.format === 'video' && Boolean(m.url || m.video_url || m.file_name) }
      };
    }
    return null;
  }
  function partRecommendation(state, cid, goal) {
    // ActivationRecommendation::select (app/Actions/ActivationRecommendation.php:10-125).
    var base = '/app/communities/' + cid;
    var action = function (label, path) { return { label: label, href: base + path }; };
    var profile = goal === 'offer' || goal === 'event' ? null : partProfileData(state, cid);
    var next = null, st = 'ready', alternatives = [], description = null, detail = null, subject = null;
    var taxonomy = goal === 'help' || goal === 'experience' ? partTaxonomy(state, cid) : null;
    var requestTypes = taxonomy ? taxonomy.types.filter(function (t) { return t && t.is_request && t.active !== false; }) : [];
    if (goal === 'networking') {
      if (!profile || (String(profile.request || '').trim() === '' && String(profile.help || '').trim() === '')) {
        st = 'profile_required'; next = action('Дополнить профиль', '/profile');
      } else {
        var person = partCards(state, cid).filter(function (p) { return p && Number(p.user_id) !== CURRENT_USER_ID && !p.matching_hidden; })[0]
          || partPersonProfile(state, cid, memberIds(cid).filter(function (id) { return id !== CURRENT_USER_ID; })[0]);
        if (person) {
          next = action(person.display_name, '/members/' + person.user_id + '?mode=ai');
          subject = { user_id: person.user_id, display_name: person.display_name, photo_url: person.photo_url || null, niche: person.niche || '', profession: person.profession || '', city: person.city || '', help: person.help || '', relevance_label: 'high', viewed: false };
          description = String(person.help || '').trim() !== '' ? person.help : (person.request || null);
        } else alternatives.push(action('Посмотреть участников', '/members?mode=swipe'));
      }
    } else if (goal === 'help') {
      var type = requestTypes[0];
      if (!type) { description = 'Автор сообщества ещё не настроил активный тип для запросов.'; alternatives.push(action('Открыть ленту', '/feed')); }
      else if (!taxonomy.tags.some(function (t) { return t && t.active !== false; })) { description = 'Нет активных тем для публикации запроса.'; alternatives.push(action('Открыть ленту', '/feed')); }
      else {
        next = action('Подготовить запрос', '/feed?compose=request');
        description = String((profile && profile.request) || '').trim() || null;
        subject = { type_id: type.id, type_name: type.name, body: description };
      }
    } else if (goal === 'experience') {
      var wanted = ((profile && profile.competencies) || []).map(function (t) { return String(t).trim().toLowerCase(); });
      var typeIds = requestTypes.map(function (t) { return t.id; });
      var matches = partPosts(state, cid).filter(function (p) {
        var typeId = isPlainObject(p.type) ? p.type.id : p.type_id;
        var tags = (p.tags || []).map(function (t) { return String(isPlainObject(t) ? t.name : t).trim().toLowerCase(); });
        return p && !p.hidden && typeIds.indexOf(typeId) >= 0 && !(p.author && Number(p.author.id) === CURRENT_USER_ID) && tags.some(function (t) { return wanted.indexOf(t) >= 0; });
      }).sort(function (a, b) { return b.id - a.id; });
      if (requestTypes.length && matches.length) {
        var post = matches[0];
        var postType = isPlainObject(post.type) ? post.type.id : post.type_id;
        var authors = {};
        matches.forEach(function (p) { if (p.author) authors[p.author.id] = true; });
        next = action('Посмотреть запрос', '/feed?type_id=' + postType);
        description = post.body;
        subject = { id: post.id, type_id: postType, type_name: (requestTypes.filter(function (t) { return t.id === postType; })[0] || {}).name || '', body: post.body, participant_count: Object.keys(authors).length };
      } else {
        var caseType = taxonomy.types.filter(function (t) { return t && !t.is_request && t.active !== false && String(t.name || '').trim().toLowerCase() === 'кейс'; })[0];
        if (caseType) alternatives.push(action('Посмотреть кейсы', '/feed?type_id=' + caseType.id));
        if (requestTypes[0]) alternatives.push(action('Посмотреть запросы', '/feed?type_id=' + requestTypes[0].id));
        if (!alternatives.length) alternatives.push(action('Открыть ленту', '/feed'));
      }
    } else if (goal === 'material') {
      var material = partNextMaterial(state, cid, profile && profile.competencies);
      if (material) {
        next = { label: material.label, href: material.href };
        description = material.description; subject = material.subject; detail = material.subject.category;
        alternatives.push(action('К библиотеке', material.library_path));
      } else alternatives.push(action('Открыть библиотеку', '/materials?view=library'));
    } else if (goal === 'event') {
      var upcoming = partUpcoming(state, cid);
      for (var i = 0; i < upcoming.length; i++) {
        var ev = upcoming[i];
        var summary = partRsvpSummary(state, cid, ev);
        if (summary.status === 'going' || summary.full) continue;
        if (Number(ev.price_minor) > 0 && !summary.rsvp_available && (ev.currency || 'RUB') !== 'RUB') continue;
        next = action(ev.title, '/events/' + ev.id + '?activation=1');
        alternatives.push(action('К календарю встреч', '/events?upcoming=1&page=' + (Math.floor(i / 20) + 1) + '&card=' + ev.id));
        description = ev.agenda || ev.audience || null;
        detail = partEventDetail(ev);
        subject = { id: ev.id, title: ev.title, tz: ev.tz, format: ev.format, price_minor: Number(ev.price_minor) || 0, currency: ev.currency || 'RUB', starts_at: new Date(partTime(ev.starts_at)).toISOString(), status: summary.status };
        break;
      }
      if (!next) alternatives.push(action('Открыть календарь', '/events'));
    } else if (goal === 'offer') {
      var offer = partOpenOffer(state, cid);
      if (offer) {
        var price = partOfferPrice(state, cid, offer);
        next = action(offer.title, '/offers/' + offer.id);
        description = offer.description || null;
        subject = { id: offer.id, title: offer.title, description: offer.description || null, terms: offer.terms || null, price_minor: price, currency: price === null ? null : 'RUB', applied: Boolean(offer.applied) };
      }
    }
    return {
      next_action: next ? { label: next.label, href: next.href } : null,
      recommendation_state: !next && st === 'ready' ? 'empty' : st,
      recommendation_alternatives: alternatives, recommendation_description: description, recommendation_detail: detail,
      recommendation_subject: subject === null ? null : partAssign({ kind: goal }, subject)
    };
  }
  function partChecklist(state, cid) {
    var a = partAccessSettings(state, cid);
    var keys = a && Array.isArray(a.checklist) ? a.checklist : PART_CATALOGUE.map(function (s) { return s.key; });
    var posts = partPosts(state, cid);
    var done = {
      profile: partProfileComplete(partProfileData(state, cid)),
      introduction: posts.some(function (p) { return p && p.is_introduction && p.author && Number(p.author.id) === CURRENT_USER_ID; }),
      networking: Number(cid) === 1 && isPlainObject(state.responses) && Object.keys(state.responses).length > 0,
      event_rsvp: partEvents(state, cid).some(function (e) { var s = partOwnRsvp(state, cid, e.id); return s === 'going' || s === 'maybe'; })
    };
    // PA.php:304-316
    return keys.map(function (key) { return PART_CATALOGUE.filter(function (s) { return s.key === key; })[0]; }).filter(Boolean).map(function (s) {
      return { key: s.key, label: s.label, available: s.available, completed: Boolean(done[s.key]), href: '/app/communities/' + cid + s.path };
    });
  }

  /* dashboardFor(state, cid, overrides) — PA.php:318-370 (ParticipantAdmission::dashboard).
   * Returns the participant home of user 12: {community, access_mode, branding (participant: logo_url null when
   * custom_logo_enabled is false), offer_navigation, home_blocks, welcome_greeting, checklist, next_action,
   * welcome_completed, goal, profile_state, application_decision, recommendation_* (when a goal is set),
   * today {event, person, post}, member_total, event_total, event_rsvp, matches}.
   * home_blocks come from the PUBLISHED welcome (publishedWelcomeBlocks), never from the draft.
   * overrides.home_blocks replaces them (author preview of a draft); any other override key replaces the
   * computed value as is. Returns null for an unknown community. Does not check access (callers do). */
  function dashboardFor(state, cid, overrides) {
    cid = Number(cid);
    var c = communityById(cid);
    if (!c) return null;
    overrides = overrides || {};
    var steps = partChecklist(state, cid);
    var gs = partGoalState(state, cid);
    var active = gs.profile_state !== 'unstarted'; // PA.php:322 — an unstarted activation counts as none
    var goal = active ? gs.goal : null;
    var offer = goal === 'offer' ? null : partOpenOffer(state, cid);
    var next = steps.filter(function (s) { return s.available && !s.completed; })[0] || null;
    var upcoming = partUpcoming(state, cid);
    if (!goal && !next) {
      for (var i = 0; i < upcoming.length; i++) {
        var summary = partRsvpSummary(state, cid, upcoming[i]);
        if (summary.status === 'going' || summary.status === 'maybe' || !summary.rsvp_available || summary.full) continue;
        next = { label: upcoming[i].title, href: '/app/communities/' + cid + '/events/' + upcoming[i].id };
        break;
      }
    }
    if (!goal && !next) {
      var match = partMatches(state, cid).data[0];
      if (match) next = { label: 'Познакомиться: ' + match.profile.display_name, href: '/app/communities/' + cid + '/networking/' + match.id };
    }
    if (!goal && !next) {
      var profile = partProfileData(state, cid);
      next = partNextMaterial(state, cid, profile && profile.competencies);
    }
    var welcome = partPublishedWelcome(state, cid);
    var branding = brandingFor(state, cid);
    if (branding.custom_logo_enabled === false) branding.logo_url = null; // Community::brandingData(participant: true)
    var out = {
      community: { id: cid, name: c.name, slug: c.slug }, access_mode: partMode(state, cid), branding: branding,
      offer_navigation: offer ? { title: offer.title, href: '/app/communities/' + cid + '/offers/' + offer.id } : null,
      home_blocks: partAssign({}, PART_HOME_BLOCKS, isPlainObject(overrides.home_blocks) ? overrides.home_blocks : welcome.blocks),
      welcome_greeting: welcome.greeting !== null ? welcome.greeting : (brandingFor(state, cid).welcome_text || ''),
      checklist: steps, next_action: next ? { label: next.label, href: next.href } : null,
      welcome_completed: !partVerified() && isMember(cid, CURRENT_USER_ID),
      goal: goal, profile_state: active ? gs.profile_state : null, application_decision: active ? (partRecord(state, cid).decision || null) : null
    };
    if (goal) partAssign(out, partRecommendation(state, cid, goal));
    partAssign(out, partHomeActivity(state, cid, goal === 'help'));
    Object.keys(overrides).forEach(function (k) { if (k !== 'home_blocks') out[k] = overrides[k]; });
    return out;
  }

  /* ---------- rituals (participant list; authored rituals belong to 40-events) ---------- */
  function partDefaultRituals(state, cid) {
    var first = partUpcoming(state, cid)[0];
    if (Number(cid) === 1) {
      return [{ id: 1, community_id: 1, name: 'Еженедельный разбор', schedule_description: 'Каждую среду в 19:00 по Москве, 60 минут.\nОдин участник показывает продукт, остальные задают вопросы.', host: 'Алексей Демо', template: '1. Контекст продукта — 5 минут.\n2. Вопросы участников — 30 минут.\n3. Гипотезы и следующий шаг — 15 минут.', artifact: 'Список гипотез и договорённость о следующем шаге для автора продукта.', schedule: null, event_ids: first ? [first.id] : [], created_at: isoAt(-30, 9, 0), updated_at: isoAt(-3, 9, 0) }];
    }
    return [{ id: 2, community_id: Number(cid), name: 'Ежемесячная сессия взаимных разборов маркетинговых гипотез для участников второго сообщества с длинным названием', schedule_description: 'Первый вторник месяца, 90 минут онлайн.', host: 'Ведущие по очереди', template: 'Гипотеза, метрика, результат эксперимента, вывод.', artifact: 'Таблица экспериментов с выводами.', schedule: null, event_ids: first ? [first.id] : [], created_at: isoAt(-20, 9, 0), updated_at: isoAt(-20, 9, 0) }];
  }
  function partRituals(state, cid) {
    if (typeof ritualsFor === 'function') { var own = ritualsFor(state, cid); if (Array.isArray(own)) return own; }
    var src = state.rituals;
    var list = isPlainObject(src) && Array.isArray(src[cid]) ? src[cid]
      : Array.isArray(src) ? src.filter(function (r) { return r && Number(r.community_id) === Number(cid); }) : partDefaultRituals(state, cid);
    var events = partEvents(state, cid);
    // EventWorkflowController.php:32-44 — ritual row without created_by, linked events ordered by start.
    return list.filter(Boolean).map(function (r) {
      var ids = Array.isArray(r.event_ids) ? r.event_ids.map(Number) : partList(r.events).map(function (e) { return Number(e.id); });
      var linked = events.filter(function (e) { return ids.indexOf(Number(e.id)) >= 0; }).sort(function (a, b) { return partTime(a.starts_at) - partTime(b.starts_at); });
      if (!linked.length && Array.isArray(r.events)) linked = r.events;
      var out = partAssign({}, r, { community_id: Number(cid), schedule: r.schedule === undefined ? null : r.schedule });
      delete out.created_by;
      out.events = linked.map(function (e) { var copy = partAssign({}, e); delete copy.local_starts_at; return copy; });
      out.event_ids = out.events.map(function (e) { return e.id; });
      return out;
    });
  }

  /* ---------- request results ---------- */
  function partResultView(row) {
    // RequestResults::data (app/Actions/RequestResults.php:67-81), participant variant (no names).
    var required = row.outcome === 'thanks' && row.user_id !== null && row.helper_id !== null;
    var owner = required && row.owner_confirmed_revision === row.revision;
    var helper = required && row.helper_confirmed_revision === row.revision;
    return { id: row.id, user_id: row.user_id, helper_id: row.helper_id, outcome: row.outcome, reason: row.reason, revision: row.revision, confirmation_required: required, owner_confirmed: owner, helper_confirmed: helper, confirmed: owner && helper, created_at: row.created_at };
  }

  /* ---------- entry payments ---------- */
  function partEntryPayments(state) { if (!Array.isArray(state.entryPayments)) state.entryPayments = []; return state.entryPayments; }
  function partFindEntryPayment(state, cid, id) {
    return partEntryPayments(state).filter(function (p) { return p && Number(p.id) === Number(id) && Number(p.community_id) === Number(cid); })[0] || null;
  }
  function partPendingEntryPayment(state, cid) {
    // PaymentAccess::pendingSubscription — an unresolved subscription charge in this community.
    return partEntryPayments(state).filter(function (p) { return p && Number(p.community_id) === Number(cid) && ['created', 'pending', 'waiting_for_capture'].indexOf(p.status) >= 0; })[0] || null;
  }
  function partEnrollmentTerms() {
    // CommunitySubscriptions::optionalEnrollment (app/Actions/CommunitySubscriptions.php:30-39): disabled on the stage.
    return { available: false, terms_version: null, terms_content: null, evidence_source: 'provider_conditional', unavailable_reason: 'approved_recurring_terms_and_provider_enablement_required' };
  }
  function partOnward(state, c) {
    // PaymentAccess::onwardDestination (app/Actions/PaymentAccess.php:20-28) for a covered subscription.
    var f = partFacts(state, c.id);
    if (!f.existing) return null;
    if (f.access === 'ready' && f.consent) return { href: partDestination(state, c), label: 'Продолжить в сообществе' };
    return f.access === 'ready' ? { href: '/participant/entry/' + c.slug, label: 'Продолжить вход в сообщество' } : null;
  }
  function partPaymentView(state, c, p) {
    // PaymentController::show (app/Http/Controllers/PaymentController.php:70-88).
    var done = p.status === 'succeeded' && p.fulfillment_status === 'completed';
    return {
      id: p.id, kind: 'subscription', subject_id: p.subject_id, status: p.status, fulfillment_status: p.fulfillment_status, fulfillment_error: null,
      amount_minor: p.amount_minor, period_months: p.period_months, currency: 'RUB', confirmation_url: null, expires_at: null,
      onward: done ? partOnward(state, c) : null, entry_return: '/participant/entry/' + c.slug + '?payment_id=' + p.id, access_revoked: false
    };
  }
  function partPaymentErrors(b) {
    // PaymentController.php:16-28 — three validate() calls, the first failing one answers.
    var e = {};
    if (['subscription', 'event', 'material', 'offer'].indexOf(b.kind) < 0) e.kind = [b.kind === undefined || b.kind === null || b.kind === '' ? partMsg('required', 'kind') : partMsg('in', 'kind')];
    if (b.subject_id === undefined || b.subject_id === null || b.subject_id === '') e.subject_id = [partMsg('required', 'subject_id')];
    else if (!partInt(b.subject_id)) e.subject_id = [partMsg('integer', 'subject_id')];
    else if (Number(b.subject_id) < 1) e.subject_id = [partMsg('min_numeric', 'subject_id', { min: 1 })];
    if (b.retry_payment_id !== undefined && (!partInt(b.retry_payment_id) || Number(b.retry_payment_id) < 1)) e.retry_payment_id = [partInt(b.retry_payment_id) ? partMsg('min_numeric', 'retry_payment_id', { min: 1 }) : partMsg('integer', 'retry_payment_id')];
    ['amount_minor', 'seller_user_id', 'commission_bps', 'status'].forEach(function (k) { if (b[k] !== undefined) e[k] = [partMsg('missing', k)]; });
    if (Object.keys(e).length) return e;
    var d = b.provider_disclosure_id;
    if (d !== undefined && d !== null) {
      if (typeof d !== 'string') return { provider_disclosure_id: [partMsg('string', 'provider_disclosure_id')] };
      if (d.length !== 64) return { provider_disclosure_id: [partMsg('size_string', 'provider_disclosure_id', { size: 64 })] };
    }
    var p = {};
    var other = function (k, values) { p[k] = [partMsg('prohibited_unless', k, { other: 'kind', values: values })]; };
    if (b.accepted_purchase_offer !== undefined) other('accepted_purchase_offer', 'material, offer');
    [['accepted_tariff_id', 1, null], ['accepted_amount_minor', 1, 999999999], ['accepted_period_months', 1, 12]].forEach(function (r) {
      var v = b[r[0]];
      if (v === undefined) return;
      if (!partInt(v)) p[r[0]] = [partMsg('integer', r[0])];
      else if (Number(v) < r[1]) p[r[0]] = [partMsg('min_numeric', r[0], { min: r[1] })];
      else if (r[2] !== null && Number(v) > r[2]) p[r[0]] = [partMsg('max_numeric', r[0], { max: r[2] })];
    });
    if (b.accepted_one_time !== undefined && !partBoolish(b.accepted_one_time)) p.accepted_one_time = [partMsg('boolean', 'accepted_one_time')];
    if (b.entry_checkout !== undefined && !partBoolish(b.entry_checkout)) p.entry_checkout = [partMsg('boolean', 'entry_checkout')];
    if (b.return_search !== undefined) other('return_search', 'event, material');
    if (b.accepted_offer_version !== undefined) other('accepted_offer_version', 'offer');
    return Object.keys(p).length ? p : null;
  }
  function partPaymentStore(ctx) {
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    // 60-commerce owns payments (history, refunds, coverage) and implements the same entry checkout rules:
    // when it is assembled every request goes there; this module only serves the paid entry on its own.
    if (partLater(ctx, partPaymentStore) || !(b.kind === 'subscription' && b.entry_checkout !== undefined)) return partDelegate(ctx, partPaymentStore);
    var u = needUser(); if (u) return u;
    var cid = partCid(ctx.params.cid);
    var c = cid && communityById(cid);
    if (!c) return notFound();
    var errors = partPaymentErrors(b);
    if (errors) return invalid(errors);
    var expected = partHeader(ctx, 'X-Expected-User-Id');
    if (expected !== null && expected !== String(CURRENT_USER_ID)) return conflict(); // PaymentController.php:17
    var state = ctx.state;
    if (b.retry_payment_id !== undefined) {
      // PaymentCheckout.php:59-65
      var source = partFindEntryPayment(state, cid, b.retry_payment_id);
      if (!source) return notFound();
      if (source.status !== 'canceled' || partEntryPayments(state).some(function (p) { return p.retry_payment_id === source.id; })) return conflict();
    }
    var f = partFacts(state, cid);
    if (!f.membership) return notFound(); // PaymentCheckout.php:73-74
    if (Number(b.subject_id) !== cid || f.mode !== 'paid') return notFound(); // PaymentCheckout.php:105
    if (partPendingEntryPayment(state, cid)) return conflict('У вас уже есть платёж. Обновите страницу, чтобы проверить его статус.'); // :107
    if ((b.entry_checkout === true || b.entry_checkout === 1 || b.entry_checkout === '1') && f.access !== 'payment_required') return conflict('Проверьте актуальный доступ к сообществу.'); // :109
    var tariff = partEntryOptions(state, cid).filter(function (t) { return t.id === Number(b.accepted_tariff_id); })[0];
    // PaymentCheckout.php:125-129 — the accepted terms must match the current tariff exactly.
    if (!tariff || b.accepted_amount_minor === undefined || tariff.amount_minor !== Number(b.accepted_amount_minor) || b.accepted_period_months === undefined || tariff.period_months !== Number(b.accepted_period_months)
      || b.accepted_one_time === undefined || tariff.one_time !== (b.accepted_one_time === true || b.accepted_one_time === 1 || b.accepted_one_time === '1')) {
      return conflict('Тариф изменился. Обновите страницу и подтвердите актуальные условия.');
    }
    // PaymentCheckout.php:133-134 — optional enrollment is unavailable, so the disclosure must be absent.
    if ((b.provider_disclosure_id === undefined ? null : b.provider_disclosure_id) !== tariff.provider_disclosure_id) return conflict('Условия автопродления изменились. Обновите предложение.');
    var id = PART_PAYMENT_ID_OFFSET + nextId(state, 'entryPayment');
    var payment = { id: id, community_id: cid, kind: 'subscription', subject_id: cid, tariff_id: tariff.id, amount_minor: tariff.amount_minor, period_months: tariff.period_months, status: 'pending', fulfillment_status: 'pending', checks: 0, retry_payment_id: b.retry_payment_id === undefined ? null : Number(b.retry_payment_id), created_at: new Date(now()).toISOString() };
    partEntryPayments(state).push(payment);
    ctx.save();
    // No provider page on the synthetic stage: confirmation_url stays null, the client opens ?payment_id=… itself.
    return respond(202, { id: id, status: 'pending', fulfillment_status: 'pending', fulfillment_error: null, expires_at: null, confirmation_url: null });
  }
  function partPaymentShow(ctx) {
    var cid = partCid(ctx.params.cid);
    var p = cid && partFindEntryPayment(ctx.state, cid, ctx.params.id);
    if (!p) return partDelegate(ctx, partPaymentShow);
    var u = needUser(); if (u) return u;
    var expected = partHeader(ctx, 'X-Expected-User-Id');
    if (expected !== null && expected !== String(CURRENT_USER_ID)) return conflict(); // PaymentController.php:72
    return ok({ payment: partPaymentView(ctx.state, communityById(cid), p) });
  }
  function partPaymentReconcile(ctx) {
    var cid = partCid(ctx.params.cid);
    var p = cid && partFindEntryPayment(ctx.state, cid, ctx.params.id);
    if (!p) return partDelegate(ctx, partPaymentReconcile);
    var u = needUser(); if (u) return u;
    var expected = partHeader(ctx, 'X-Expected-User-Id');
    if (expected !== null && expected !== String(CURRENT_USER_ID)) return conflict(); // PaymentController.php:43
    var state = ctx.state;
    // Synthetic provider: the first check reports a pending charge, the next one captures it.
    p.checks = (p.checks || 0) + 1;
    if (p.status === 'pending' && p.checks >= 2) {
      p.status = 'succeeded';
      p.fulfillment_status = 'completed';
      partRecord(state, cid).paid = true;
      if (partVerified()) { state.verified = false; MODE.identity = 'author'; } // the non-member is now a member
    }
    ctx.save();
    var c = communityById(cid);
    var view = partPaymentView(state, c, p);
    // PaymentController.php:56-65
    var recovery = p.status === 'succeeded' ? 'succeeded' : p.status === 'canceled' ? 'canceled' : 'active';
    return ok({ payment: view, recovery: recovery });
  }

  /* ---------- entry (GET) ---------- */
  function partEntryBody(state, c, query) {
    var cid = c.id;
    var f = partFacts(state, cid);
    var gs = partGoalState(state, cid);
    var offer = partOffer(state, cid); // PA.php:196-201 — the published offer, purchased or not
    if (offer && offer.status && offer.status !== 'published') offer = null;
    var options = f.access === 'payment_required' && f.mode === 'paid' ? partEntryOptions(state, cid) : [];
    // PA.php:204-226 (entry) + PAC.php:44-134 (show).
    var body = {
      community: { id: cid, name: c.name, slug: c.slug }, branding: brandingFor(state, cid), positioning: partPositioning(state, cid),
      mode: f.mode, access: f.access, documents: f.documents, telegram_entry_url: null, existing_participant: f.existing,
      invitation_message: null, denial: null, rejoining: false,
      offer: offer ? { title: offer.title || '', description: offer.description || '', terms: offer.terms || '' } : null,
      tariffs: options.map(function (t) { return { id: t.id, title: t.title, amount_minor: t.amount_minor, period_months: t.period_months, one_time: t.one_time }; }),
      destination: f.access === 'ready' && f.consent && f.existing ? partDestination(state, c) : null
    };
    body.profile_revision = null;
    // The questionnaire starts empty until it is saved, so the Telegram prefill wins (cabinet-entry-feed.mjs:131-132).
    body.profile = partProfileOut(cid, f.rec.profile);
    body.goal = gs.goal;
    body.activation_allowed = f.consent && (f.existing || /^application_/.test(f.access)); // PAC.php:50
    if (body.activation_allowed) {
      body.profile_state = gs.profile_state;
      body.notification_preferences = { events: partCategoryEnabled(state, cid, 'events'), club_news: partCategoryEnabled(state, cid, 'club_news') };
    }
    body.application_decision = f.rec.decision || null;
    // The key is present only while a storefront is published (demo-contract.mjs:53-55); hidden while a paid
    // membership waits for payment (PAC.php:68-70).
    var storefront = partPublishedStorefront(state, cid);
    if (storefront && !(f.membership && !f.existing)) {
      var b = brandingFor(state, cid);
      body.storefront = partAssign({ accent_color: b.accent_color, accent_color_end: b.accent_color_end, accent_gradient_angle: b.accent_gradient_angle, custom_colors_enabled: b.custom_colors_enabled, telegram_entry_url: null, access_mode: f.mode, name: b.name, welcome_text: b.welcome_text, positioning: {}, logo_url: b.custom_logo_enabled !== false ? b.logo_url : null, hero_slides: [], public_storefront: { name: '', biography: '', metrics: {} } }, storefront);
    }
    if ((f.mode === 'free' && f.access === 'ready' && !f.existing) || ['application_required', 'manual_required', 'payment_required'].indexOf(f.access) >= 0) body.verified_email = MODE.loginEmail || CURRENT_EMAIL;
    if (partBool(query, 'show_activation') && body.activation_allowed && !(partBool(query, 'application_status') && f.access === 'ready')) body.destination = null;
    if (partBool(query, 'show_deferred_profile') && body.activation_allowed && f.access === 'ready' && gs.profile_state === 'deferred' && gs.goal !== null) body.destination = null;
    if (body.activation_allowed && (f.access === 'application_pending' || f.access === 'application_rejected')) {
      if (isPlainObject(f.rec.application)) body.profile = partProfileOut(cid, f.rec.application);
      body.destination = partStatusHref(c);
    }
    if ((f.access === 'payment_required' || f.access === 'payment_not_configured') && f.consent && f.membership) {
      // PAC.php:98-128 — checkout context once a membership row exists. 60-commerce, when assembled, owns the
      // payments: its comEntryCheckoutFor gives options, pending payment and auto-renewal of the agreement.
      var ext = typeof comEntryCheckoutFor === 'function' ? comEntryCheckoutFor(state, cid) : undefined;
      var mine = partPendingEntryPayment(state, cid);
      var pendingId = ext !== undefined ? (ext && ext.pending_payment_id) || null : (mine ? mine.id : null);
      if (f.access === 'payment_not_configured' && !pendingId) { body.checkout = null; return body; }
      if (f.access === 'payment_not_configured') { body.access = 'payment_required'; body.verified_email = MODE.loginEmail || CURRENT_EMAIL; }
      if (ext !== undefined) {
        body.checkout = isPlainObject(ext) ? partAssign({}, ext, { terms: partAssign(partEnrollmentTerms(), ext.terms) }) : null;
      } else {
        var opts = partEntryOptions(state, cid);
        body.checkout = opts.length || mine ? { options: opts, terms: partEnrollmentTerms(), auto_renew: false, pending_payment_id: pendingId } : null;
        if (body.checkout && opts.length === 1) { body.checkout.tariff = opts[0]; body.checkout.provider_disclosure_id = opts[0].provider_disclosure_id; }
      }
    }
    return body;
  }

  /* ---------- join (POST) ---------- */
  function partJoinErrors(b) {
    // PAC.php:180 — accepted_documents present|array|max:5 with distinct "platform:N"/"community:N" keys; traffic labels.
    var e = {};
    if (!Object.prototype.hasOwnProperty.call(b, 'accepted_documents')) e.accepted_documents = [partMsg('present', 'accepted_documents')];
    else if (!Array.isArray(b.accepted_documents)) e.accepted_documents = [partMsg('array', 'accepted_documents')];
    else if (b.accepted_documents.length > 5) e.accepted_documents = [partMsg('max_array', 'accepted_documents', { max: 5 })];
    else {
      b.accepted_documents.forEach(function (v, i) {
        var k = 'accepted_documents.' + i;
        if (v === null || v === undefined || v === '') e[k] = [partMsg('required', k)];
        else if (typeof v !== 'string') e[k] = [partMsg('string', k)];
        else if (b.accepted_documents.indexOf(v) !== i || b.accepted_documents.lastIndexOf(v) !== i) e[k] = [partMsg('distinct', k)];
        else if (!/^(platform|community):[1-9][0-9]*$/.test(v)) e[k] = [partMsg('regex', k)];
      });
    }
    if (b.traffic !== undefined) {
      var t = b.traffic;
      var keys = isPlainObject(t) ? Object.keys(t) : Array.isArray(t) && t.length === 0 ? [] : null;
      if (keys === null || keys.some(function (k) { return PART_TRAFFIC_KEYS.indexOf(k) < 0; })) e.traffic = [partMsg('array', 'traffic')];
      else keys.forEach(function (k) {
        var v = t[k];
        var key = 'traffic.' + k;
        if (v === null) return;
        if (typeof v !== 'string') e[key] = [partMsg('string', key)];
        else if (v.length > 100) e[key] = [partMsg('max_string', key, { max: 100 })];
        else if (!/^[\p{L}\p{N} _.,:-]{1,100}$/u.test(v) || /[a-f0-9]{64}/i.test(v)) e[key] = ['Используйте короткую метку источника без ссылок и секретов.'];
      });
    }
    return Object.keys(e).length ? e : null;
  }

  /* ---------- activation (PUT) ---------- */
  function partPlainText(field, v) {
    // GuestOnboarding.php:135-138 — no HTML tags; control characters only as line breaks in long texts.
    var controls = ['biography', 'help', 'request'].indexOf(field) >= 0 ? /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/ : /[\x00-\x1F\x7F]/;
    return !(/<\/?[a-zA-Z!][^>]*>/.test(v) || controls.test(v));
  }
  function partProfileValidated(input, allowProfession) {
    // GuestOnboarding::validated (app/Actions/GuestOnboarding.php:133-168), questionnairePrefix 'profile.'.
    var data = {};
    Object.keys(input).forEach(function (k) { data[k] = typeof input[k] === 'string' ? input[k].trim() : input[k]; });
    var e = {};
    var limits = partAssign({}, PART_TEXT_LIMITS, allowProfession ? { profession: 100 } : null);
    Object.keys(limits).forEach(function (f) {
      if (!Object.prototype.hasOwnProperty.call(data, f) || data[f] === null) return;
      if (typeof data[f] !== 'string') e[f] = [partMsg('string', f)];
      else if (data[f].length > limits[f]) e[f] = [partMsg('max_string', f, { max: limits[f] })];
      else if (!partPlainText(f, data[f])) e[f] = ['Используйте обычный текст.'];
    });
    if (Object.prototype.hasOwnProperty.call(data, 'competencies')) {
      var list = data.competencies;
      if (!Array.isArray(list)) e.competencies = [partMsg('array', 'competencies')];
      else if (list.length > 20) e.competencies = [partMsg('max_array', 'competencies', { max: 20 })];
      else list.forEach(function (v, i) {
        var k = 'competencies.' + i;
        if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) e[k] = [partMsg('required', k)];
        else if (typeof v !== 'string') e[k] = [partMsg('string', k)];
        else if (v.length > 60) e[k] = [partMsg('max_string', k, { max: 60 })];
        else if (!partPlainText('competencies', v)) e[k] = ['Используйте обычный текст.'];
      });
    }
    if (Object.keys(e).length) return { errors: e };
    if (Array.isArray(data.competencies)) {
      var seen = {};
      data.competencies = data.competencies.map(function (t) { return t.trim(); }).filter(function (t) { var k = t.toLowerCase(); if (seen[k]) return false; seen[k] = true; return true; });
    }
    if (String(data.display_name || '').trim() === '') return { errors: { 'profile.display_name': ['Введите имя или псевдоним.'] } };
    // OfferTelegramContact::normalizeCatalog + TelegramUsername::validate: a personal @username, not a bot.
    var tg = data.telegram_username;
    var name = typeof tg === 'string' && tg.indexOf('/') < 0 ? tg.trim().replace(/^@/, '') : null;
    if (!name || !/^[a-z][a-z0-9_]{4,31}$/i.test(name) || PART_TG_RESERVED.indexOf(name.toLowerCase()) >= 0 || /bot$/i.test(name)) {
      return { errors: { 'profile.telegram_username': ['Укажите никнейм личного профиля Telegram: @username.'] } };
    }
    data.telegram_username = name;
    return { data: data };
  }

  /* ---------- handlers ---------- */
  on('GET', '/participant/entry/:slug', function (ctx) {
    var u = needUser(); if (u) return u; // PAC.php:34 identity()
    var c = communityBySlug(ctx.params.slug);
    if (!c) return notFound();
    return ok(partEntryBody(ctx.state, c, ctx.query));
  });

  on('POST', '/participant/entry/:slug', function (ctx) {
    var u = needUser(); if (u) return u;
    var c = communityBySlug(ctx.params.slug);
    if (!c) return notFound(); // PAC.php:177 — slug lookup precedes validation
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    var errors = partJoinErrors(b);
    if (errors) return invalid(errors);
    var state = ctx.state;
    var cid = c.id;
    var f = partFacts(state, cid);
    var application = /^application_/.test(f.access);
    // PA.php:260 — only application, ready and payment_required states can join.
    if (!application && f.access !== 'ready' && f.access !== 'payment_required') return conflict('Доступ недоступен. Проверьте приглашение или обратитесь к автору.');
    // PA.php:230-236 — accepted keys must be current documents and cover every missing required one.
    var keys = f.documents.map(function (d) { return d.key; });
    var missing = f.documents.filter(function (d) { return d.required && !d.accepted; }).map(function (d) { return d.key; });
    var accepted = b.accepted_documents;
    if (accepted.some(function (k) { return keys.indexOf(k) < 0; }) || missing.some(function (k) { return accepted.indexOf(k) < 0; })) {
      return invalid({ accepted_documents: ['Подтвердите актуальные версии обязательных документов.'] });
    }
    var rec = partRecord(state, cid);
    missing.forEach(function (k) { if (k.indexOf('community:') === 0 && rec.accepted.indexOf(k) < 0) rec.accepted.push(k); });
    if (f.author && !f.membership) rec.joined = 'applied'; // PA.php:263-266 — author joins with an 'applied' row
    if (!f.existing && !f.author && !application) {
      // PA.php:267-281 — a non-member becomes a member ('approved' until a paid entry is paid).
      if (partVerified() && f.access === 'ready') { state.verified = false; MODE.identity = 'author'; }
      else if (!partVerified()) rec.joined = f.access === 'payment_required' ? 'approved' : 'active';
    }
    ctx.save();
    var destination;
    if (f.access === 'payment_required') destination = '/participant/entry/' + c.slug + '?checkout=1';
    else if (f.access === 'application_pending' || f.access === 'application_rejected') destination = partStatusHref(c);
    else if (application) destination = partActivationHref(c);
    else destination = partDestination(state, c);
    return ok({ destination: destination, community_id: cid });
  });

  on('PUT', '/participant/entry/:slug/activation', function (ctx) {
    var u = needUser(); if (u) return u;
    var c = communityBySlug(ctx.params.slug);
    if (!c) return notFound();
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    // PAC.php:139-147
    var e = {};
    if (b.goal === '') b.goal = null; // ConvertEmptyStringsToNull
    if (b.goal !== undefined && b.goal !== null && PART_GOALS.indexOf(b.goal) < 0) e.goal = [partMsg('in', 'goal')];
    if (b.intent === undefined || b.intent === null || b.intent === '') e.intent = [partMsg('required', 'intent')];
    else if (PART_INTENTS.indexOf(b.intent) < 0) e.intent = [partMsg('in', 'intent')];
    var allowed = b.intent === 'apply' ? PART_PROFILE_KEYS_APPLY : PART_PROFILE_KEYS;
    if (b.profile !== undefined && (!isPlainObject(b.profile) || Object.keys(b.profile).some(function (k) { return allowed.indexOf(k) < 0; }))) e.profile = [partMsg('array', 'profile')];
    var prefs = b.notification_preferences;
    if (prefs !== undefined) {
      if (!isPlainObject(prefs) || Object.keys(prefs).some(function (k) { return k !== 'events' && k !== 'club_news'; })) e.notification_preferences = [partMsg('array', 'notification_preferences')];
      else ['events', 'club_news'].forEach(function (k) { if (prefs[k] !== undefined && !partBoolish(prefs[k])) e['notification_preferences.' + k] = [partMsg('boolean', 'notification_preferences.' + k)]; });
    }
    if (Object.keys(e).length) return invalid(e);
    var state = ctx.state;
    var cid = c.id;
    var f = partFacts(state, cid);
    // ParticipantActivation::save (app/Actions/ParticipantActivation.php:28-94)
    if (!f.consent) return forbidden();
    var rec = f.rec;
    var intent = b.intent;
    var goal = b.goal === undefined ? null : b.goal;
    var apply = intent === 'apply';
    if (apply && rec.decision) return ok({ destination: rec.decision === 'approved' && f.access === 'ready' ? partHome(cid) : partStatusHref(c) });
    if ((intent !== 'skip' && goal === null) || (apply !== (f.access === 'application_required'))) return invalid({ intent: ['Выберите цель и завершите нужный шаг вступления.'] });
    if (!apply) { var guard = needParticipant(cid); if (guard) return guard; } // ParticipantEntry::authorize
    var fields = null;
    if (apply || intent === 'save') {
      var checked = partProfileValidated(isPlainObject(b.profile) ? b.profile : {}, !apply);
      if (checked.errors) return invalid(checked.errors);
      fields = checked.data;
    }
    var nextState = { save: 'saved', skip: 'skipped', apply: 'application', defer: 'deferred' }[intent];
    partSetGoalState(state, cid, intent === 'skip' ? null : goal, nextState);
    if (apply) { rec.decision = 'pending'; rec.application = fields; }
    if (intent === 'save') rec.profile = partAssign({}, rec.profile, fields);
    // ParticipantActivation.php:75-79 — the questionnaire is written into the participant profile (30-people owns club 1's).
    if (intent === 'save' && cid === 1 && typeof pplApplyActivationProfile === 'function') pplApplyActivationProfile(state, fields);
    if (apply && prefs) {
      // EventNotifications::saveApplicationPreferences (EN.php:144-151)
      var n = partNotif(state);
      ['events', 'club_news'].forEach(function (k) { if (prefs[k] !== undefined) n.categories[cid + ':' + k] = prefs[k] === true || prefs[k] === 1 || prefs[k] === '1'; });
    }
    ctx.save();
    var destination = apply ? partStatusHref(c) : intent === 'save' && goal === 'networking' ? '/app/communities/' + cid + '/members?mode=ai' : partHome(cid);
    return ok({ destination: destination });
  });

  on('GET', '/participant/communities/:cid/admission', function (ctx) {
    var cid = partCid(ctx.params.cid);
    if (!cid) return notFound(); // routes/web.php whereNumber('community')
    var g = needParticipant(cid); if (g) return g;
    // PAC.php:232-237
    var b = brandingFor(ctx.state, cid);
    return ok({ allowed: true, community: { id: cid, slug: communityById(cid).slug }, branding: { logo_url: b.custom_logo_enabled === false ? null : b.logo_url } });
  });

  on('GET', '/participant/communities/:cid/dashboard', function (ctx) {
    var cid = partCid(ctx.params.cid);
    if (!cid) return notFound(); // routes/web.php whereNumber('community')
    var g = needParticipant(cid); if (g) return g;
    return ok(dashboardFor(ctx.state, cid));
  });

  on('GET', '/participant/communities/:cid/welcome', function (ctx) {
    // PAC.php:272-291 — legacy read-only welcome for cached bundles (app.tsx rewrites /welcome to /dashboard).
    var cid = partCid(ctx.params.cid);
    if (!cid) return notFound(); // routes/web.php whereNumber('community')
    var g = needParticipant(cid); if (g) return g;
    var c = communityById(cid);
    var d = dashboardFor(ctx.state, cid);
    return ok({
      community: { id: cid, name: c.name, slug: c.slug }, branding: brandingFor(ctx.state, cid),
      positioning: partAssign({ values: '' }, partPositioning(ctx.state, cid)), version_id: null, screens: null, video: null,
      checklist: d.checklist, access_mode: d.access_mode, progress: { step: 0, completed: true }, destination: partHome(cid), offer_navigation: d.offer_navigation
    });
  });

  on('GET', '/participant/communities/:cid/rituals', function partRitualsRoute(ctx) {
    // 40-events owns rituals (state.rituals, author editing): defer to its handler when it is assembled.
    if (partLater(ctx, partRitualsRoute)) return partDelegate(ctx, partRitualsRoute);
    var cid = partCid(ctx.params.cid);
    if (!cid) return notFound(); // routes/web.php whereNumber('community')
    var g = needParticipant(cid); if (g) return g;
    // EventWorkflowController.php:47-54 — authors moderate; proposals need complete positioning.
    return ok({ can_propose: partPositioningComplete(ctx.state, cid), can_moderate: communityById(cid).author_id === CURRENT_USER_ID, rituals: partRituals(ctx.state, cid) });
  });

  on('GET', '/participant/communities/:cid/request-results', function (ctx) {
    var cid = partCid(ctx.params.cid);
    if (!cid) return notFound(); // routes/web.php whereNumber('community')
    var g = needParticipant(cid); if (g) return g;
    // RequestResults::listing (app/Actions/RequestResults.php:95-121)
    var page = ctx.query.get('page');
    if (page !== null && (!partInt(page) || Number(page) < 1 || Number(page) > 2147483647)) {
      return invalid({ page: [!partInt(page) ? partMsg('integer', 'page') : Number(page) < 1 ? partMsg('min_numeric', 'page', { min: 1 }) : partMsg('max_numeric', 'page', { max: 2147483647 })] });
    }
    var rows = (isPlainObject(ctx.state.requestResults) && Array.isArray(ctx.state.requestResults[cid]) ? ctx.state.requestResults[cid] : [])
      .filter(function (r) { return r && r.user_id !== null && (r.user_id === CURRENT_USER_ID || r.helper_id === CURRENT_USER_ID); })
      .sort(function (a, b) { return b.id - a.id; });
    var current = page === null ? 1 : Number(page);
    var last = Math.max(1, Math.ceil(rows.length / 20));
    return ok({ data: rows.slice((current - 1) * 20, current * 20).map(partResultView), current_page: current, last_page: last, total: rows.length });
  });

  on('POST', '/participant/communities/:cid/request-results/:id/confirm', function (ctx) {
    var cid = partCid(ctx.params.cid);
    var rid = partCid(ctx.params.id);
    if (!cid || !rid) return notFound(); // routes/web.php:178 whereNumber
    var u = needUser(); if (u) return u;
    // ParticipantRequestResultController.php:23 — validation precedes authorization.
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    var rev = b.revision;
    if (rev === undefined || rev === null || rev === '') return invalid({ revision: [partMsg('required', 'revision')] });
    if (!partInt(rev)) return invalid({ revision: [partMsg('integer', 'revision')] });
    if (Number(rev) < 1) return invalid({ revision: [partMsg('min_numeric', 'revision', { min: 1 })] });
    if (Number(rev) > 2147483647) return invalid({ revision: [partMsg('max_numeric', 'revision', { max: 2147483647 })] });
    var g = needParticipant(cid); if (g) return g;
    var rows = isPlainObject(ctx.state.requestResults) && Array.isArray(ctx.state.requestResults[cid]) ? ctx.state.requestResults[cid] : [];
    var row = rows.filter(function (r) { return r && r.id === rid; })[0];
    if (!row) return notFound(); // RequestResults::row firstOrFail
    // RequestResults::confirmable (RequestResults.php:148-156): a party of a 'thanks' result, not its recorder,
    // not a community author (user 12 authors club 1, so it never confirms there).
    var actor = CURRENT_USER_ID;
    var isAuthor = communityById(cid).author_id === actor;
    if ([row.user_id, row.helper_id].indexOf(actor) < 0 || row.user_id === null || row.helper_id === null || row.recorded_by === actor || isAuthor || row.outcome !== 'thanks') return forbidden();
    if (row.revision !== Number(rev)) return conflict('Результат изменился. Подтвердите актуальную версию.');
    if (!isMember(cid, row.user_id) || !isMember(cid, row.helper_id)) return invalid({ user_id: ['Выберите действующих участников с актуальными согласиями.'] });
    var role = actor === row.user_id ? 'owner' : 'helper';
    if (row[role + '_confirmed_revision'] !== row.revision) { row[role + '_confirmed_revision'] = row.revision; ctx.save(); }
    return ok({ result: partResultView(row) });
  });

  on('GET', '/participant/notifications', function (ctx) {
    var u = needUser(); if (u) return u;
    return ok(partNotificationsBody(ctx.state)); // EN.php:32-78
  });

  on('POST', '/participant/notifications/telegram', function (ctx) {
    var u = needUser(); if (u) return u;
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    // EventNotificationController.php:34-35 — the body is exactly {init_data: string}.
    if (Object.keys(b).join(',') !== 'init_data' || typeof b.init_data !== 'string') return fail(422, 'Некорректные данные Telegram.');
    // TelegramInitData::verify (app/Actions/TelegramInitData.php:9-38): structure only — the synthetic stage
    // has no bot token, so the HMAC signature and the auth_date freshness are not checked (open issue).
    var raw = b.init_data;
    if (raw === '' || raw.length > 16384) return fail(422, 'Некорректные данные Telegram.');
    var fields = {};
    var broken = raw.split('&').some(function (pair) {
      var at = pair.indexOf('=');
      if (at < 0 || /%(?![0-9a-fA-F]{2})/.test(pair)) return true;
      var key;
      try { key = decodeURIComponent(pair.slice(0, at)); fields[key] = fields[key] === undefined ? decodeURIComponent(pair.slice(at + 1).replace(/\+/g, ' ')) : null; } catch (err) { return true; }
      return !/^[a-z_]+$/.test(key) || fields[key] === null;
    });
    if (broken || !/^[a-f0-9]{64}$/.test(fields.hash || '') || !/^[0-9]{1,12}$/.test(fields.auth_date || '')) return fail(422, 'Подпись Telegram недействительна.');
    var tgUser = null;
    try { tgUser = JSON.parse(fields.user || ''); } catch (err) { tgUser = null; }
    if (!isPlainObject(tgUser) || !Number.isInteger(tgUser.id) || tgUser.id <= 0 || tgUser.is_bot === true) return fail(422, 'Некорректные данные Telegram.');
    var n = partNotif(ctx.state);
    var chat = String(tgUser.id);
    // EventNotifications::connect (EN.php:175-199)
    if (n.connected && n.chat_id && n.chat_id !== chat) return conflict('Для аккаунта уже подтверждён другой Telegram.');
    var permission = tgUser.allows_write_to_pm === true;
    if (permission && (!n.connected || n.delivery_status === 'ready')) {
      n.connected = true; n.chat_id = chat; n.delivery_status = 'ready'; n.linked_at = new Date(now()).toISOString(); n.pending = null;
      if (['enabled', 'disabled'].indexOf(n.preference) < 0) n.preference = 'enabled'; // insertOrIgnore (EN.php:246)
    } else if (!n.connected || n.delivery_status !== 'ready') {
      n.pending = { chat_id: chat, expires_at: new Date(now() + 300000).toISOString() };
    }
    ctx.save();
    return ok(partNotificationsBody(ctx.state));
  });

  on('PUT', '/participant/notifications/preference', function (ctx) {
    var u = needUser(); if (u) return u;
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    if (Object.keys(b).join(',') !== 'enabled' || typeof b.enabled !== 'boolean') return fail(422, 'Проверьте данные запроса.'); // controller :46
    var n = partNotif(ctx.state);
    // EventNotifications::preference (EN.php:201-216)
    if (b.enabled && !(n.connected && n.delivery_status === 'ready')) return conflict('Сначала разрешите сообщения в Telegram.');
    n.preference = b.enabled ? 'enabled' : 'disabled';
    n.pending = null;
    ctx.save();
    return ok(partNotificationsBody(ctx.state));
  });

  on('PUT', '/participant/notifications/communities/:cid/categories/:key', function (ctx) {
    var cid = partCid(ctx.params.cid);
    if (!cid) return notFound(); // routes/web.php:267 whereNumber('community')
    var u = needUser(); if (u) return u;
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    if (Object.keys(b).join(',') !== 'enabled' || typeof b.enabled !== 'boolean') return fail(422, 'Проверьте данные запроса.'); // controller :55
    // EventNotifications::category (EN.php:131-142) — only categories listed for this community.
    var community = partCategories(ctx.state).filter(function (c) { return c.id === cid; })[0];
    var key = ctx.params.key;
    if (!community || !community.categories.some(function (c) { return c.key === key; })) return forbidden();
    partNotif(ctx.state).categories[cid + ':' + key] = b.enabled;
    ctx.save();
    return ok(partNotificationsBody(ctx.state));
  });

  on('POST', '/communities/:cid/payments', partPaymentStore);
  on('GET', '/communities/:cid/payments/:id', partPaymentShow);
  on('POST', '/communities/:cid/payments/:id/reconcile', partPaymentReconcile);

  /* =====================================================================
   * 20-feed — participant feed (contract §3.4), author moderation, feed settings,
   * member access and the «Жалобы» tab (§3.18, §3.24), plus the participant's
   * recent comments (P/profile/comments is served by the feed controller on the
   * server and reads commentsByPost, which this module owns).
   * Server ground truth (paths under app/):
   *   Actions/CommunityFeed.php, FeedAttachments.php, FeedBodyMarks.php, FeedMentions.php,
   *   Http/Controllers/ParticipantFeedController.php, CommunityFeedController.php,
   *   FeedAttachmentController.php, ProfileReportController.php; routes/web.php:159-235,278,285-288.
   * Frontend shapes: lib/feed-types.ts, pages/participant/{Feed,FeedPostCard,FeedReactions}.tsx,
   *   pages/admin/{Feed,FeedMemberAccess,FeedMemberPages,ProfileReports}.tsx.
   * State keys: posts {cid:[PostRecord]}, commentsByPost {postId:[{id, body, created_at, body_marks?}]}
   *   (current user's comments, test-written), commentEdits {commentId:{body, body_marks, updated_at}},
   *   reactions {postId:{emoji:true}} (current user's reactions), feedTaxonomy {cid:{types, tags?}}
   *   (test-written; missing types/tags fall back to defaults), feedSettings {cid:{moderators:[uid]}},
   *   feedModeration {cid:{hiddenPosts, hiddenComments, reports}}, feedUploads {uuid:StagedUpload},
   *   feedMemberAccess {cid:{restrictions:{uid:{reason, created_at}}, blocks:{uid:{…}}}}.
   * PostRecord: {id, community_id, user_id, type_id, tag_ids, body, body_marks, is_introduction,
   *   created_at, updated_at, attachments:[FeedAttachment], reaction_counts:{emoji:n} (other people),
   *   comments:[{id, user_id, body, body_marks, created_at}] (comments by other people / seed data)}.
   * ===================================================================== */

  var feedReactionSet = ['👍', '❤️', '🎉', '💡', '🙌']; // CommunityFeed.php:13
  var feedPerPage = 20; // CommunityFeed.php:217,237
  var feedMsgUnknownFields = 'Переданы неизвестные поля.';
  var feedMsgBadMarks = 'Недопустимое форматирование текста.';
  var feedMsgBadUrl = 'Укажите веб-адрес без логина и пароля, например example.com/guide.';
  var feedMsgBadAttachments = 'Выберите до четырёх доступных вложений или укажите веб-адрес без логина и пароля, например example.com/guide.';
  var feedMsgBadMembers = 'Выберите действующих участников сообщества.';
  var feedMsgBadType = 'Выберите активный тип публикации этого сообщества.';
  var feedMsgBadActiveTags = 'Выберите активные теги этого сообщества.';
  var feedMsgBadTags = 'Выберите темы этого сообщества.';
  var feedMsgNoTopics = 'В сообществе нет активных тем. Добавьте или включите тему в настройках ленты («Типы и темы»).';
  var feedMsgForeignTaxon = 'Значение не принадлежит сообществу.';
  var feedMsgOneRequest = 'Выберите один активный тип для запросов.';
  var feedMsgAccountChanged = 'Аккаунт изменился. Обновите страницу.';
  var feedMsgRestricted = 'Доступ к ленте ограничен.';
  var feedMsgNoNewMention = 'Нельзя добавить упоминание при редактировании публикации.';
  var feedImageMimes = ['image/jpeg', 'image/png', 'image/webp'];
  var feedVideoMimes = ['video/mp4', 'video/webm', 'video/quicktime']; // OwnedVideoInspector.php:12
  var feedDocExtensions = { 'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };
  // No synthetic video exists in 05-data: staged videos get an empty data: URI (will not play).
  var feedDemoVideo = 'data:video/mp4;base64,';
  // One unbroken 120-character word (overflow check in comments).
  var feedLongWord = 'ПротоколИнтервьюСКлиентамиСегментаМалогоБизнесаПоПроверкеГотовностиПлатитьЗаПодпискуНаСервисУчётаСкладскихОстатковВерсия';
  var feedP1Title = 'Как мы сократили онбординг новых клиентов с трёх недель до пяти дней';
  // ~120-character first line: excerpts cut the first line at 120 (PublishedFeedText.tsx).
  var feedP7Title = 'Подскажите подход к регулярным опросам клиентов после покупки, чтобы ответы сразу попадали в общую таблицу всей команды';

  /* ---------- default data ---------- */
  function feedMinutesAgo(minutes) { return new Date(now() - minutes * 60000).toISOString(); }
  function feedDefaultTaxonomy() {
    return {
      1: {
        types: [
          { id: 1, name: 'Запрос', active: true, position: 1, is_request: true },
          { id: 2, name: 'Кейсы', active: true, position: 2, is_request: false },
          { id: 3, name: 'Анонсы', active: true, position: 3, is_request: false }
        ],
        tags: [
          { id: 1, name: 'Запуск', active: true, position: 1 },
          { id: 2, name: 'Продажи', active: true, position: 2 },
          { id: 3, name: 'Команда', active: true, position: 3 },
          { id: 4, name: 'Исследования', active: true, position: 4 },
          // Inactive topic still shown on an old post («Неактивные … остаются в старых публикациях»).
          { id: 5, name: 'Мероприятия', active: false, position: 5 }
        ]
      },
      2: {
        types: [
          { id: 11, name: 'Вопрос', active: true, position: 1, is_request: true },
          { id: 12, name: 'Обсуждение', active: true, position: 2, is_request: false }
        ],
        tags: [
          { id: 21, name: 'Вводная неделя', active: true, position: 1 },
          { id: 22, name: 'Домашние задания', active: true, position: 2 }
        ]
      }
    };
  }
  function feedDefaultPosts() {
    var p1 = [
      feedP1Title,
      '',
      'Контекст: B2B-сервис для складского учёта, команда из шести человек, клиенты — средний бизнес. Раньше онбординг вёл один менеджер вручную, и каждый новый клиент ждал настройки по три недели.',
      '',
      'Что сделали:',
      '1. Разбили настройку на четыре шага и показали прогресс прямо в продукте.',
      '2. Убрали два созвона: вместо них — короткие видео по 2–3 минуты.',
      '3. Договорились с продажами, что они передают во внедрение не «контакт», а заполненную анкету.',
      '',
      'Результат за квартал: время до первой ценности — 5 дней вместо 21, отток в первый месяц снизился почти вдвое. Главный вывод — узким местом была не техника, а передача клиента между отделами.',
      '',
      'Если интересно, поделюсь шаблоном анкеты и сценариями видео.'
    ].join('\n');
    var c503 = '@Иван Петров, ты же делал похожие интервью весной — подключайся!\nАлексей, я готова: у нас три крупных клиента тянут роадмап в разные стороны. Удобно в четверг после 16:00.';
    return {
      1: [
        {
          id: 1, community_id: 1, user_id: 2, type_id: 2, tag_ids: [3, 1], body: p1,
          body_marks: [{ kind: 'bold', start: 0, end: feedP1Title.length }],
          is_introduction: false, created_at: isoAt(-6, 10, 15), updated_at: isoAt(-6, 10, 15), attachments: [],
          reaction_counts: { '👍': 3, '💡': 1 },
          comments: [
            { id: 501, user_id: 3, body: 'Очень знакомо: у нас тоже всё упиралось в передачу клиента от продаж. Анкету заполняли сами продажи или клиент?', body_marks: [], created_at: isoAt(-5, 9, 40) },
            { id: 502, user_id: 13, body: 'Спасибо за разбор!\nА как измеряли «время до первой ценности»? По первому действию в продукте или по оплате?', body_marks: [], created_at: isoAt(-5, 18, 5) }
          ]
        },
        {
          id: 2, community_id: 1, user_id: 12, type_id: 1, tag_ids: [4],
          body: 'Ищу 3–4 продакт-менеджеров из B2B для коротких интервью (30 минут) о том, как вы приоритизируете запросы от крупных клиентов.\nВзамен поделюсь итоговым отчётом и шаблоном матрицы приоритетов.',
          body_marks: [], is_introduction: false, created_at: isoAt(-4, 12, 30), updated_at: isoAt(-4, 12, 30), attachments: [],
          reaction_counts: { '🙌': 1 },
          comments: [
            { id: 503, user_id: 2, body: c503, body_marks: [{ kind: 'mention', start: 0, end: 12, user_id: 3 }], created_at: isoAt(-4, 14, 10) },
            { id: 504, user_id: 18, body: 'Могу заранее прислать наш внутренний документ, чтобы было от чего оттолкнуться. Файл называется ' + feedLongWord + ' — не пугайтесь названия.', body_marks: [], created_at: isoAt(-3, 11, 25) }
          ]
        },
        {
          id: 3, community_id: 1, user_id: 3, type_id: 2, tag_ids: [2],
          body: 'Разбор воронки продаж за ноябрь: где теряли лидов и что поменяли.\nСамая большая просадка была между демо и пилотом: 60% клиентов уходили «подумать». Добавили короткий пилот на две недели с заранее согласованными критериями успеха — конверсия в оплату выросла с 18% до 27%.\nСхема воронки на картинке, подробности — по ссылке.',
          body_marks: [], is_introduction: false, created_at: isoAt(-3, 16, 45), updated_at: isoAt(-3, 16, 45),
          // Participants may attach images, videos and links only (FeedAttachments.php:14): no pdf here.
          attachments: [
            { id: 701, kind: 'image', mime: 'image/jpeg', size: 184320, width: 640, height: 360, url: DEMO_IMAGE },
            { id: 702, kind: 'link', url: 'https://example.test/sales-funnel-review', title: 'Конспект разбора воронки' }
          ],
          reaction_counts: { '🎉': 2, '👍': 1 },
          comments: [
            { id: 505, user_id: 2, body: 'Критерии успеха пилота согласовываете письменно? У нас без этого пилоты растягивались на месяцы.', body_marks: [], created_at: isoAt(-3, 18, 0) },
            { id: 506, user_id: 12, body: 'Иван, спасибо! Добавлю этот кейс в материалы к следующей встрече клуба.', body_marks: [], created_at: isoAt(-2, 9, 10) }
          ]
        },
        {
          // Introductions take the first active type when no «Пост» type exists (Feed.tsx:69) — here «Запрос».
          id: 4, community_id: 1, user_id: 17, type_id: 1, tag_ids: [],
          body: 'Всем привет! Меня зовут Александра, руковожу продуктом в небольшой команде онлайн-образования.\nСейчас запускаем курс для начинающих аналитиков и ищу тех, кто прошёл путь от идеи до первых продаж.\nМогу помочь с исследованиями и интервью, охотно делюсь шаблонами.',
          body_marks: [], is_introduction: true, created_at: isoAt(-3, 19, 0), updated_at: isoAt(-3, 19, 0), attachments: [],
          reaction_counts: { '❤️': 4, '🙌': 2 },
          comments: [
            { id: 507, user_id: 14, body: 'Добро пожаловать! Приходите на ближайший разбор — там как раз будет тема про первые продажи.', body_marks: [], created_at: isoAt(-3, 21, 20) }
          ]
        },
        {
          id: 5, community_id: 1, user_id: 14, type_id: 2, tag_ids: [5],
          body: 'Записали итоги прошлой офлайн-встречи: три главных вывода про ценообразование подписки. Конспект — по ссылке.',
          body_marks: [], is_introduction: false, created_at: isoAt(-2, 9, 30), updated_at: isoAt(-2, 9, 30),
          attachments: [{ id: 703, kind: 'link', url: 'https://example.test/notes/pricing-meetup', title: null }],
          reaction_counts: { '👍': 1 }, comments: []
        },
        {
          // Author publication with a document: only the author may attach files (FeedAttachmentController.php:29).
          id: 6, community_id: 1, user_id: 12, type_id: 2, tag_ids: [1],
          body: 'Выложил шаблон интервью для проверки спроса перед запуском. Берите за основу и адаптируйте под свой продукт: в конце есть блок вопросов про текущие альтернативы и готовность платить.',
          body_marks: [], is_introduction: false, created_at: isoAt(-2, 14, 0), updated_at: isoAt(-2, 14, 0),
          attachments: [{ id: 704, kind: 'file', mime: 'application/octet-stream', size: 248576, filename: 'Шаблон интервью перед запуском.pdf', url: DEMO_PDF }],
          reaction_counts: { '👍': 2, '💡': 3 }, comments: []
        },
        {
          id: 7, community_id: 1, user_id: 15, type_id: 1, tag_ids: [1, 2],
          body: feedP7Title + '\nСейчас собираем обратную связь вручную после каждого созвона, и половина ответов теряется. Бюджет небольшой, в команде три человека.',
          body_marks: [], is_introduction: false, created_at: isoAt(-1, 10, 5), updated_at: isoAt(-1, 10, 5), attachments: [],
          reaction_counts: {},
          comments: [
            { id: 508, user_id: 3, body: 'Мы начинали с простой формы и автоматической выгрузки раз в неделю — первые полгода этого хватало. Главное — не больше трёх вопросов.', body_marks: [], created_at: isoAt(-1, 12, 30) }
          ]
        },
        {
          id: 8, community_id: 1, user_id: 16, type_id: 2, tag_ids: [],
          body: 'Спасибо всем за вчерашний разбор! Переписали оффер на лендинге по вашим комментариям — через неделю покажу первые цифры.',
          body_marks: [], is_introduction: false, created_at: feedMinutesAgo(130), updated_at: feedMinutesAgo(130), attachments: [],
          reaction_counts: {},
          // One reply on the newest post: the author moderation journey hides/shows it (demo-journeys.ts:48-64).
          comments: [
            { id: 509, user_id: 2, body: 'Ждём цифры! Особенно интересно, как изменится конверсия из визита в заявку.', body_marks: [], created_at: feedMinutesAgo(95) }
          ]
        }
      ],
      2: [
        {
          id: 201, community_id: 2, user_id: 31, type_id: 12, tag_ids: [21],
          body: 'Первая неделя курса позади. Делюсь заметками о том, что далось сложнее всего: формулировка гипотез и выбор одной метрики. Кто как справился с домашним заданием?',
          body_marks: [], is_introduction: false, created_at: isoAt(-3, 20, 10), updated_at: isoAt(-3, 20, 10), attachments: [],
          reaction_counts: { '👍': 2 }, comments: []
        },
        {
          id: 202, community_id: 2, user_id: 34, type_id: 11, tag_ids: [22],
          body: 'Не понимаю, как в задании про сегментацию считать размер рынка снизу вверх. Можно пример на любом знакомом продукте?',
          body_marks: [], is_introduction: false, created_at: isoAt(-1, 8, 45), updated_at: isoAt(-1, 8, 45), attachments: [],
          reaction_counts: {},
          comments: [
            { id: 601, user_id: 33, body: 'Начни с количества компаний одного типа в одном городе и среднего чека, потом масштабируй на страну.', body_marks: [], created_at: isoAt(-1, 11, 0) }
          ]
        }
      ]
    };
  }
  registerModule('feed', function () {
    return {
      posts: feedDefaultPosts(),
      commentsByPost: {},
      commentEdits: {},
      reactions: { 3: { '👍': true } },
      feedTaxonomy: feedDefaultTaxonomy(),
      feedSettings: { 1: { moderators: [3] }, 2: { moderators: [] } },
      feedModeration: {
        1: {
          hiddenPosts: {}, hiddenComments: {},
          reports: [{ id: 1, community_id: 1, reporter_id: 3, target_user_id: 24, text: 'В профиле указан чужой кейс: описание проекта по складскому учёту почти дословно повторяет публикацию Дарьи.\nПрошу проверить и попросить участника обновить профиль.', created_at: isoAt(-2, 15, 20), updated_at: isoAt(-2, 15, 20), processed_at: null, processed_by: null }]
        },
        2: { hiddenPosts: {}, hiddenComments: {}, reports: [] }
      },
      feedUploads: {},
      feedMemberAccess: {
        1: { restrictions: { 23: { reason: 'Повторно публикует рекламу своих курсов в комментариях после предупреждения.\nСнять ограничение после разговора с участником.', created_at: isoAt(-7, 12, 0) } }, blocks: {} },
        2: { restrictions: {}, blocks: {} }
      }
    };
  });

  /* ---------- validation helpers (Laravel rules, lang/ru/validation.php) ---------- */
  var feedRuleMessages = {
    required: 'Поле :a обязательно.',
    string: 'Значение поля :a должно быть строкой.',
    integer: 'Значение поля :a должно быть целым числом.',
    boolean: 'Значение поля :a должно быть логического типа.',
    array: 'Значение поля :a должно быть массивом.',
    list: 'Значение поля :a должно быть списком.',
    distinct: 'Элементы в значении поля :a не должны повторяться.',
    regex: 'Значение поля :a имеет некорректный формат.',
    present: 'Значение поля :a должно быть.',
    missing: 'Значение поля :a должно отсутствовать.',
    'in': 'Значение поля :a отсутствует в списке разрешённых.',
    file: 'В поле :a должен быть указан файл.',
    minNumeric: 'Значение поля :a должно быть не меньше :n.',
    maxNumeric: 'Значение поля :a не может быть больше :n.',
    minArray: 'Количество элементов в поле :a должно быть не меньше :n.',
    maxString: 'Количество символов в значении поля :a не может превышать :n.',
    maxArray: 'Количество элементов в поле :a не может превышать :n.',
    maxFile: 'Размер файла в поле :a не может быть больше :n Кб.',
    requiredIf: 'Поле :a обязательно для заполнения, когда :o содержит :v.'
  };
  // Untranslated attributes are shown as Laravel prints them (snake_case → spaces), e.g. «Поле body обязательно.».
  function feedAttr(field) { return { reason: '«Причина»', name: '«Название»', file: '«Файл»' }[field] || field.replace(/_/g, ' '); }
  function feedMsg(rule, field, n, o, v) { return feedRuleMessages[rule].replace(':a', feedAttr(field)).replace(':n', n).replace(':o', o).replace(':v', v); }
  function feedErr(errors, field, rule, n, o, v) { if (!errors[field]) errors[field] = [feedMsg(rule, field, n, o, v)]; }
  function feedHasErrors(errors) { return Object.keys(errors).length > 0; }
  // TrimStrings + ConvertEmptyStringsToNull (bootstrap/app.php:16-17).
  function feedInput(v) {
    if (typeof v !== 'string') return v;
    var t = v.replace(/^[\s﻿​‎]+|[\s﻿​‎]+$/g, '');
    return t === '' ? null : t;
  }
  function feedBlank(v) { return v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0); }
  function feedIsInt(v) { return (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)); }
  function feedIsBool(v) { return v === true || v === false || v === 0 || v === 1 || v === '0' || v === '1'; }
  function feedBool(v) { return v === true || v === 1 || v === '1'; }
  function feedLen(s) { return Array.from(String(s)).length; } // mb_strlen counts code points
  function feedIsUuid(v) { return typeof v === 'string' && /^[\da-fA-F]{8}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{4}-[\da-fA-F]{12}$/.test(v); }
  function feedIsNum(v) { return /^\d+$/.test(String(v)); } // ->whereNumber() route constraints
  function feedNowIso() { return new Date(now()).toISOString(); }
  // required|boolean on body[field]; errors keyed by `key` (nested rules use e.g. 'types.0.active').
  function feedRequiredBool(errors, body, field, key) {
    var v = body[field];
    key = key || field;
    if (v === undefined || v === null || v === '') feedErr(errors, key, 'required');
    else if (!feedIsBool(v)) feedErr(errors, key, 'boolean');
  }
  // reason: nullable | required_if:<flag>,true | string | max:2000 | regex:/\S/u (CommunityFeedController.php:104,147,159)
  function feedCheckReason(errors, body, flag) {
    var reason = feedInput(body.reason);
    if (reason === null || reason === undefined) {
      if (feedBool(body[flag]) || body[flag] === 'true') feedErr(errors, 'reason', 'requiredIf', null, flag, 'true');
      return null;
    }
    if (typeof reason !== 'string') feedErr(errors, 'reason', 'string');
    else if (feedLen(reason) > 2000) feedErr(errors, 'reason', 'maxString', 2000);
    else if (!/\S/u.test(reason)) feedErr(errors, 'reason', 'regex');
    return reason;
  }
  function feedCheckBody(errors, value) {
    if (feedBlank(value)) return feedErr(errors, 'body', 'required');
    if (typeof value !== 'string') return feedErr(errors, 'body', 'string');
    if (feedLen(value) > 10000) return feedErr(errors, 'body', 'maxString', 10000);
    if (!/\S/u.test(value)) feedErr(errors, 'body', 'regex');
  }
  function feedCheckInt(errors, field, value, min) {
    if (feedBlank(value)) feedErr(errors, field, 'required');
    else if (!feedIsInt(value)) feedErr(errors, field, 'integer');
    else if (Number(value) < min) feedErr(errors, field, 'minNumeric', min);
  }
  // <field>: sometimes|present + array|max:<max>; <field>.*: required|integer|min:1|distinct
  function feedCheckIdList(errors, field, value, max, mustBePresent) {
    if (value === undefined) { if (mustBePresent) feedErr(errors, field, 'present'); return; }
    if (!Array.isArray(value)) { feedErr(errors, field, 'array'); return; }
    if (value.length > max) feedErr(errors, field, 'maxArray', max);
    var seen = {};
    value.forEach(function (v, i) {
      var f = field + '.' + i;
      if (feedBlank(v)) feedErr(errors, f, 'required');
      else if (!feedIsInt(v)) feedErr(errors, f, 'integer');
      else if (Number(v) < 1) feedErr(errors, f, 'minNumeric', 1);
      else if (seen[Number(v)] !== undefined) { feedErr(errors, f, 'distinct'); feedErr(errors, field + '.' + seen[Number(v)], 'distinct'); }
      else seen[Number(v)] = i;
    });
  }
  function feedQueryInt(errors, query, key, max) {
    if (!query.has(key)) return null;
    var raw = feedInput(query.get(key));
    if (raw === null || !feedIsInt(raw)) { feedErr(errors, key, 'integer'); return null; }
    var n = Number(raw);
    if (n < 1) { feedErr(errors, key, 'minNumeric', 1); return null; }
    if (max && n > max) { feedErr(errors, key, 'maxNumeric', max); return null; }
    return n;
  }
  function feedUnknownKeys(body, allowed) { return Object.keys(body || {}).some(function (k) { return allowed.indexOf(k) < 0; }); }
  function feedPage(list, page, size) {
    size = size || feedPerPage;
    var last = Math.max(1, Math.ceil(list.length / size));
    var start = (page - 1) * size;
    return { data: list.slice(start, start + size), current_page: page, last_page: last, total: list.length };
  }
  // Guarded call into another module's helper: never let a sibling's failure break the feed.
  function feedCall(fn, args, fallback) {
    if (typeof fn !== 'function') return fallback;
    try { var r = fn.apply(null, args); return r === undefined || r === null ? fallback : r; } catch (e) { return fallback; }
  }

  /* ---------- guards ---------- */
  function feedHeader(ctx, name) {
    var h = ctx.init && ctx.init.headers;
    if (!h) return null;
    if (typeof h.get === 'function') return h.get(name);
    var lower = name.toLowerCase(), hit = null;
    if (Array.isArray(h)) { h.forEach(function (pair) { if (pair && String(pair[0]).toLowerCase() === lower) hit = pair[1]; }); return hit; }
    Object.keys(h).forEach(function (k) { if (k.toLowerCase() === lower) hit = h[k]; });
    return hit;
  }
  function feedGuard(ctx, cid, role) {
    var denied = needUser();
    if (denied) return denied;
    var expected = feedHeader(ctx, 'X-Expected-User-Id');
    if (expected !== null && expected !== undefined && String(expected) !== String(CURRENT_USER_ID)) return conflict(feedMsgAccountChanged); // CommunityFeed.php:47
    denied = role === 'author' ? needAuthor(cid) : needParticipant(cid);
    if (denied) return denied;
    // A feed restriction blocks only the participant feed (CommunityFeed.php:28-35).
    if (role === 'participant' && feedAccess(ctx.state, cid).restrictions[CURRENT_USER_ID]) return forbidden(feedMsgRestricted);
    return null;
  }
  function feedIsCommunityAuthor(cid, uid) { var c = communityById(cid); return Boolean(c && c.author_id === Number(uid)); }

  /* ---------- state accessors ---------- */
  function feedBucket(state, key, cid, make) {
    if (!isPlainObject(state[key])) state[key] = {};
    if (!isPlainObject(state[key][cid])) state[key][cid] = make();
    return state[key][cid];
  }
  function feedMod(state, cid) {
    var m = feedBucket(state, 'feedModeration', cid, function () { return {}; });
    if (!isPlainObject(m.hiddenPosts)) m.hiddenPosts = {};
    if (!isPlainObject(m.hiddenComments)) m.hiddenComments = {};
    if (!Array.isArray(m.reports)) m.reports = [];
    return m;
  }
  function feedAccess(state, cid) {
    var a = feedBucket(state, 'feedMemberAccess', cid, function () { return {}; });
    if (!isPlainObject(a.restrictions)) a.restrictions = {};
    if (!isPlainObject(a.blocks)) a.blocks = {};
    return a;
  }
  function feedModerators(state, cid) {
    var s = feedBucket(state, 'feedSettings', cid, function () { return {}; });
    if (!Array.isArray(s.moderators)) s.moderators = [];
    return s.moderators;
  }
  function feedUploadsMap(state) { if (!isPlainObject(state.feedUploads)) state.feedUploads = {}; return state.feedUploads; }
  function feedPostList(state, cid) { var list = communityMap(state, 'posts', Number(cid)); return Array.isArray(list) ? list : []; }

  /* ---------- taxonomy (state.feedTaxonomy[cid] = {types, tags?}; missing keys → defaults) ---------- */
  function feedTaxaRaw(state, cid, key) {
    var t = isPlainObject(state.feedTaxonomy) ? state.feedTaxonomy[cid] : null;
    if (isPlainObject(t) && Array.isArray(t[key])) return t[key];
    var d = feedDefaultTaxonomy()[cid];
    return d ? d[key] : [];
  }
  function feedTaxon(row, key) {
    var t = { id: Number(row.id), name: String(row.name === undefined || row.name === null ? '' : row.name), active: row.active !== false, position: Number(row.position) || 0 };
    if (key === 'types') t.is_request = Boolean(row.is_request);
    return t;
  }
  function feedSortTaxa(a, b) { return a.position - b.position || a.id - b.id; }
  /* Exported: feedTaxonomyFor(state, cid[, activeOnly]) → {types: FeedTaxon[], tags: FeedTaxon[]}
   * Non-deleted taxa of the community ordered by position, id (CommunityFeed.php:85-97). FeedTaxon =
   * {id, name, active, position, is_request (types only)}. activeOnly=true gives what participants see. */
  function feedTaxonomyFor(state, cid, activeOnly) {
    var out = {};
    ['types', 'tags'].forEach(function (key) {
      out[key] = feedTaxaRaw(state, cid, key).filter(function (r) { return isPlainObject(r) && !r.deleted_at && (!activeOnly || r.active !== false); })
        .map(function (r) { return feedTaxon(r, key); }).sort(feedSortTaxa);
    });
    return out;
  }
  // Row as stored for this community (deleted rows included: the server never filters them on lookup).
  function feedTaxonRow(state, cid, key, id) {
    return feedTaxaRaw(state, cid, key).filter(function (r) { return isPlainObject(r) && Number(r.id) === Number(id); })[0] || null;
  }
  // Display lookup: when a test replaces the taxonomy, old posts keep their former type (DB rows survive).
  function feedTaxonShown(state, cid, key, id) {
    var row = feedTaxonRow(state, cid, key, id);
    if (!row) { var d = feedDefaultTaxonomy()[cid]; row = d ? d[key].filter(function (r) { return r.id === Number(id); })[0] : null; }
    return row ? feedTaxon(row, key) : null;
  }

  /* ---------- people, comments, reactions, post projection ---------- */
  function feedIsEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s); }
  // CommunityFeed.php:76-83 (+ profession/photo for cards, :142-155). Name: published storefront name for the
  // author, else the participant profile display name, else «Участник» (no profile in that community).
  function feedPerson(state, cid, uid, card) {
    var u = userById(uid);
    if (!u) return null;
    var c = communityById(cid);
    var name = null;
    if (c && c.author_id === u.id) {
      // Community::savedAuthorName (Models/Community.php:109-114) reads the published author card name; the
      // closest projection field is public_storefront.name (store.name is the community name).
      var store = feedCall(typeof publishedStorefront === 'function' ? publishedStorefront : null, [state, c.id], null);
      var published = store && isPlainObject(store.public_storefront) && typeof store.public_storefront.name === 'string' ? store.public_storefront.name.trim() : '';
      if (published && !feedIsEmail(published)) name = published;
    }
    var member = Boolean(c) && isMember(c.id, u.id);
    var own = member && u.id === CURRENT_USER_ID ? feedCall(typeof ownProfileFor === 'function' ? ownProfileFor : null, [state], null) : null;
    if (!name && member) name = (own && typeof own.display_name === 'string' && own.display_name.trim()) || u.name;
    var person = { id: u.id, name: name && !feedIsEmail(name) ? name : 'Участник' };
    if (card) {
      var profession = member ? (own && typeof own.profession === 'string' ? own.profession : u.headline) : null;
      person.profession = profession ? profession : null;
      // Photos only for viewers who are participants of that community (CommunityFeed.php:129-140).
      if (member && isMember(c.id, CURRENT_USER_ID) && u.photo_url) person.photo_url = u.photo_url;
    }
    return person;
  }
  function feedOwnComments(state, postId) {
    var map = isPlainObject(state.commentsByPost) ? state.commentsByPost : null;
    return map && Array.isArray(map[postId]) ? map[postId] : null;
  }
  // All comments of a post (seed comments + the current user's commentsByPost), edits and moderation applied, id order.
  function feedCommentsOf(state, cid, post) {
    var list = [];
    (post.comments || []).forEach(function (c) {
      if (c && c.id !== undefined) list.push({ id: Number(c.id), post_id: post.id, user_id: Number(c.user_id), body: String(c.body || ''), body_marks: c.body_marks || [], created_at: c.created_at, store: 'post' });
    });
    (feedOwnComments(state, post.id) || []).forEach(function (c) {
      if (c && c.id !== undefined) list.push({ id: Number(c.id), post_id: post.id, user_id: Number(c.author_id || c.user_id || CURRENT_USER_ID), body: String(c.body || ''), body_marks: c.body_marks || [], created_at: c.created_at || post.created_at, store: 'own' });
    });
    var edits = isPlainObject(state.commentEdits) ? state.commentEdits : {};
    var hidden = feedMod(state, cid).hiddenComments;
    list.forEach(function (c) {
      var e = edits[c.id];
      if (isPlainObject(e) && typeof e.body === 'string') { c.body = e.body; c.body_marks = e.body_marks || []; }
      c.hidden = Boolean(hidden[c.id]);
    });
    return list.sort(function (a, b) { return a.id - b.id; });
  }
  // FeedComment without can_* flags (CommunityFeed.php:169-172).
  function feedCommentData(state, cid, c) {
    return { id: c.id, post_id: c.post_id, author: feedPerson(state, cid, c.user_id, false), body: c.body, body_marks: clone(c.body_marks || []), hidden: Boolean(c.hidden), created_at: c.created_at };
  }
  // Participant view adds can_delete (own or community author, CommunityFeed.php:241-242,308-311). can_edit is
  // MOCK-ONLY: the server never sends it and has no PUT …/comments/{id} route (web.php:221-223), but
  // FeedPostCard.tsx:227,307 and cabinet-entry-feed.mjs:58 expect editing of one's own comments.
  function feedParticipantComment(state, cid, c) {
    var d = feedCommentData(state, cid, c);
    d.can_delete = c.user_id === CURRENT_USER_ID || feedIsCommunityAuthor(cid, CURRENT_USER_ID);
    if (c.user_id === CURRENT_USER_ID) d.can_edit = true;
    return d;
  }
  function feedReactionList(state, post) {
    var base = isPlainObject(post.reaction_counts) ? post.reaction_counts : {};
    var mine = isPlainObject(state.reactions) && isPlainObject(state.reactions[post.id]) ? state.reactions[post.id] : {};
    var emojis = [];
    Object.keys(base).concat(Object.keys(mine)).forEach(function (e) { if (emojis.indexOf(e) < 0) emojis.push(e); });
    var out = [];
    emojis.forEach(function (e) {
      var m = Boolean(mine[e]);
      var count = (Number(base[e]) || 0) + (m ? 1 : 0);
      if (count > 0) out.push({ emoji: e, count: count, mine: m });
    });
    return out.sort(function (a, b) { return a.emoji < b.emoji ? -1 : a.emoji > b.emoji ? 1 : 0; }); // orderBy('emoji')
  }
  // FeedPost (CommunityFeed.php:142-167). mode.moderation: hidden comments counted; mode.authorCard: views_count:null.
  function feedPostData(state, cid, post, mode) {
    mode = mode || {};
    var moderation = Boolean(mode.moderation);
    var card = !moderation || Boolean(mode.authorCard);
    var comments = feedCommentsOf(state, cid, post).filter(function (c) { return moderation || !c.hidden; });
    var data = { id: post.id, community_id: Number(cid), author: feedPerson(state, cid, post.user_id, card) };
    if (mode.authorCard) data.views_count = null; // No post view metric is collected.
    data.is_author_publication = feedIsCommunityAuthor(cid, post.user_id);
    data.type = feedTaxonShown(state, cid, 'types', post.type_id) || { id: Number(post.type_id), name: 'Без типа', active: false, position: 0, is_request: false };
    data.tags = (post.tag_ids || []).map(function (id) { return feedTaxonShown(state, cid, 'tags', id); }).filter(Boolean).sort(feedSortTaxa);
    data.body = post.body;
    data.body_marks = clone(post.body_marks || []);
    data.is_introduction = Boolean(post.is_introduction);
    data.hidden = Boolean(feedMod(state, cid).hiddenPosts[post.id]);
    data.created_at = post.created_at;
    data.attachments = clone(post.attachments || []);
    data.comment_count = comments.length;
    data.reactions = feedReactionList(state, post);
    return data;
  }
  /* Exported: feedPostsFor(state, cid) → FeedPost[] (lib/feed-types.ts) visible to participants of the
   * community, newest first, participant projection for user 12 (author {id, name, profession, photo_url?},
   * type, tags, body, attachments, comment_count, reactions [{emoji, count, mine}]); no can_delete/edit_taxonomy. */
  function feedPostsFor(state, cid) {
    var hidden = feedMod(state, cid).hiddenPosts;
    return feedPostList(state, cid).filter(function (p) { return p && !hidden[p.id]; })
      .slice().sort(function (a, b) { return b.id - a.id; })
      .map(function (p) { return feedPostData(state, cid, p, {}); });
  }
  function feedFindPost(state, cid, rawId, moderation) {
    if (!feedIsNum(rawId)) return null;
    var id = Number(rawId);
    var post = feedPostList(state, cid).filter(function (p) { return p && p.id === id; })[0] || null;
    if (post && !moderation && feedMod(state, cid).hiddenPosts[post.id]) return null;
    return post;
  }
  // CommunityFeed.php:111-118: the comment and its post must be visible unless moderating.
  function feedFindComment(state, cid, rawId, moderation) {
    if (!feedIsNum(rawId)) return null;
    var id = Number(rawId), hit = null;
    feedPostList(state, cid).some(function (post) {
      var c = feedCommentsOf(state, cid, post).filter(function (x) { return x.id === id; })[0];
      if (c) hit = { post: post, comment: c };
      return Boolean(c);
    });
    if (!hit) return null;
    if (!moderation && (hit.comment.hidden || feedMod(state, cid).hiddenPosts[hit.post.id])) return null;
    return hit;
  }
  function feedRemoveComment(state, cid, found) {
    var id = found.comment.id;
    if (found.comment.store === 'own') {
      var own = feedOwnComments(state, found.post.id);
      if (own) state.commentsByPost[found.post.id] = own.filter(function (c) { return !c || Number(c.id) !== id; });
    } else {
      found.post.comments = (found.post.comments || []).filter(function (c) { return Number(c.id) !== id; });
    }
    if (isPlainObject(state.commentEdits)) delete state.commentEdits[id];
    delete feedMod(state, cid).hiddenComments[id];
  }

  /* ---------- body marks, mentions, attachments (FeedBodyMarks.php, FeedMentions.php, FeedAttachments.php) ---------- */
  // UserEnteredUrl::normalize — a bare domain gets the https scheme.
  function feedNormalizeUrl(v) {
    if (typeof v !== 'string') return v;
    var t = v.trim();
    return /^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+(?::[0-9]+)?(?:[/?#]|$)/u.test(t) ? 'https://' + t : t;
  }
  function feedUtf8Length(s) { return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length; }
  function feedParseUrl(v) { try { return new URL(v); } catch (e) { return null; } }
  function feedValidMarkUrl(v) { // FeedBodyMarks.php:167-172
    if (typeof v !== 'string' || feedUtf8Length(v) > 2048 || !/^https?:\/\//i.test(v) || /[\s\x00-\x1f\x7f<>\\]/u.test(v)) return false;
    var u = feedParseUrl(v);
    return Boolean(u && u.hostname && !u.username && !u.password);
  }
  function feedValidLinkUrl(v) { // FeedAttachments.php:24-26
    if (typeof v !== 'string' || feedUtf8Length(v) > 2048 || /[\x00-\x20\x7f]/.test(v)) return false;
    var u = feedParseUrl(v);
    return Boolean(u && (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname && !u.username && !u.password);
  }
  function feedWellFormed(s) { return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s); }
  // Returns {marks: null} when body_marks is absent, {marks: [...]}, or {error: {field: [msg]}}.
  function feedCheckMarks(text, raw, recipients, editing) {
    if (raw === undefined) return { marks: null };
    if (!Array.isArray(raw)) return { error: { body_marks: [feedMsg('array', 'body_marks')] } };
    if (raw.length > 200) return { error: { body_marks: [feedMsg('maxArray', 'body_marks', 200)] } };
    var units = text.length; // offsets are UTF-16 code units (FeedBodyMarks.php:132,146)
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var m = raw[i];
      if (!isPlainObject(m)) return { error: { body: [feedMsgBadMarks] } };
      var mark = clone(m);
      if (m.kind === 'link') {
        var url = feedNormalizeUrl(m.url);
        if (!feedValidMarkUrl(url)) return { error: { body: [feedMsgBadUrl] } };
        mark.url = url;
      }
      var s = m.start, e = m.end;
      var valid = Number.isInteger(s) && Number.isInteger(e) && s >= 0 && e > s && e <= units && feedWellFormed(text.slice(s, e));
      var allowed = ['kind', 'start', 'end'].concat(m.kind === 'link' ? ['url'] : m.kind === 'mention' ? ['user_id'] : []);
      valid = valid && !feedUnknownKeys(m, allowed);
      if (valid) {
        if (['bold', 'italic', 'quote', 'link'].indexOf(m.kind) >= 0) valid = true;
        else if (m.kind === 'mention') valid = text.charAt(s) === '@' && ((editing && !Object.prototype.hasOwnProperty.call(m, 'user_id')) || (Number.isInteger(m.user_id) && m.user_id > 0 && (editing || recipients.indexOf(m.user_id) >= 0)));
        else valid = false;
      }
      if (!valid) return { error: { body: [feedMsgBadMarks] } };
      out.push(mark);
    }
    if (!editing) {
      var marked = out.filter(function (m) { return m.kind === 'mention'; }).map(function (m) { return m.user_id; });
      if (recipients.some(function (r) { return marked.indexOf(r) < 0; })) return { error: { mention_user_ids: [feedMsgBadMembers] } };
    }
    return { marks: out };
  }
  function feedMentionLabels(text, marks) {
    var counts = {};
    (marks || []).forEach(function (m) {
      if (m && m.kind === 'mention') { var k = (m.user_id !== undefined && m.user_id !== null ? m.user_id : '') + ':' + String(text).slice(m.start, m.end); counts[k] = (counts[k] || 0) + 1; }
    });
    return counts;
  }
  // Editing may keep existing mentions but never add one (CommunityFeed.php:341-359).
  function feedAddsMention(oldText, oldMarks, newText, newMarks) {
    var previous = feedMentionLabels(oldText, oldMarks);
    return (newMarks || []).some(function (m) {
      if (!m || m.kind !== 'mention') return false;
      var k = (m.user_id !== undefined && m.user_id !== null ? m.user_id : '') + ':' + newText.slice(m.start, m.end);
      if (!previous[k]) return true;
      previous[k] -= 1;
      return false;
    });
  }
  // CommunityFeed.php:50-56: referenced users must exist (participant: 422, author routes: 404).
  function feedMentionUsers(ids, author) {
    var missing = ids.some(function (id) { return !userById(id); });
    if (!missing) return null;
    return author ? notFound() : invalid({ mention_user_ids: [feedMsgBadMembers] });
  }
  // FeedMentions.php:208-230: recipients other than the actor must be participants of the community.
  function feedMentionEligible(cid, ids) {
    return ids.some(function (id) { return id !== CURRENT_USER_ID && !isMember(cid, id); }) ? invalid({ mention_user_ids: [feedMsgBadMembers] }) : null;
  }
  // FeedAttachments.php:12-37 → {items} or {error}.
  function feedAttachmentsInput(raw, author) {
    if (raw === undefined) return { items: [] };
    var errors = {};
    var kinds = author ? ['image', 'video', 'link', 'file'] : ['image', 'video', 'link'];
    if (isPlainObject(raw)) return { error: { attachments: [feedMsgBadAttachments] } };
    if (!Array.isArray(raw)) { feedErr(errors, 'attachments', 'array'); return { error: errors }; }
    if (raw.length > 4) feedErr(errors, 'attachments', 'maxArray', 4);
    raw.forEach(function (item, i) {
      var f = 'attachments.' + i;
      if (feedBlank(item)) feedErr(errors, f, 'required');
      else if (!isPlainObject(item)) feedErr(errors, f, 'array');
      else if (feedBlank(item.kind)) feedErr(errors, f + '.kind', 'required');
      else if (kinds.indexOf(item.kind) < 0) feedErr(errors, f + '.kind', 'in');
    });
    if (feedHasErrors(errors)) return { error: errors };
    var ids = [], items = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      var link = item.kind === 'link';
      if (feedUnknownKeys(item, link ? ['kind', 'url', 'title'] : ['kind', 'upload_id'])) return { error: { attachments: [feedMsgBadAttachments] } };
      if (link) {
        var url = feedNormalizeUrl(item.url);
        if (!feedValidLinkUrl(url)) return { error: { attachments: [feedMsgBadAttachments] } };
        var title = item.title;
        if (title !== undefined && title !== null && (typeof title !== 'string' || feedLen(title) > 200)) return { error: { attachments: [feedMsgBadAttachments] } };
        items.push({ kind: 'link', url: url, title: typeof title === 'string' ? title.trim() : null });
      } else {
        if (!feedIsUuid(item.upload_id) || ids.indexOf(item.upload_id) >= 0) return { error: { attachments: [feedMsgBadAttachments] } };
        ids.push(item.upload_id);
        items.push({ kind: item.kind, upload_id: item.upload_id });
      }
    }
    return { items: items };
  }
  // FeedAttachments.php:44-57: a staged upload must be ours, in this community, of that kind, ready and not expired.
  function feedClaim(state, cid, postId, items) {
    var uploads = feedUploadsMap(state);
    var records = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.kind === 'link') { records.push({ id: nextId(state, 'feedAttachment'), kind: 'link', url: item.url, title: item.title }); continue; }
      var u = uploads[item.upload_id];
      if (!isPlainObject(u) || Number(u.community_id) !== Number(cid) || Number(u.user_id) !== CURRENT_USER_ID || u.kind !== item.kind || u.state !== 'ready' || !(Date.parse(u.expires_at) > now())) return null;
      u.state = 'attached';
      u.post_id = postId;
      var rec = { id: nextId(state, 'feedAttachment'), kind: u.kind, mime: u.mime, size: u.size };
      if (u.filename) rec.filename = u.filename;
      if (u.width) { rec.width = u.width; rec.height = u.height; }
      if (u.duration) rec.duration = u.duration;
      rec.url = u.url;
      records.push(rec);
    }
    return records;
  }

  /* ---------- post create / update ---------- */
  function feedTrimmedBody(body) {
    // TrimStrings is skipped when body_marks is non-empty on feed write routes (bootstrap/app.php:17).
    var keepRaw = Array.isArray(body.body_marks) ? body.body_marks.length > 0 : Boolean(body.body_marks);
    if (!keepRaw) return feedInput(body.body);
    return body.body === '' ? null : body.body;
  }
  function feedCreatePost(ctx, cid, author) {
    var state = ctx.state, body = ctx.body || {};
    // Participant input whitelist (ParticipantFeedController.php:52-58); author route has no whitelist.
    if (!author && feedUnknownKeys(body, ['type_id', 'tag_ids', 'body', 'body_marks', 'is_introduction', 'mention_user_ids', 'attachments'])) return invalid({ body: [feedMsgUnknownFields] });
    var text = feedTrimmedBody(body);
    var errors = {};
    feedCheckBody(errors, text);
    feedCheckIdList(errors, 'mention_user_ids', body.mention_user_ids, 50, false);
    feedCheckInt(errors, 'type_id', body.type_id, 1);
    feedCheckIdList(errors, 'tag_ids', body.tag_ids, 20, false);
    if (!author && body.is_introduction !== undefined && !feedIsBool(body.is_introduction)) feedErr(errors, 'is_introduction', 'boolean');
    if (feedHasErrors(errors)) return invalid(errors);
    var attachments = feedAttachmentsInput(body.attachments, author);
    if (attachments.error) return invalid(attachments.error);
    var recipients = (body.mention_user_ids || []).map(Number);
    var marks = feedCheckMarks(text, body.body_marks, recipients, false);
    if (marks.error) return invalid(marks.error);
    var missing = feedMentionUsers(recipients, author);
    if (missing) return missing;
    // CommunityFeed.php:263-274
    var tax = feedTaxonomyFor(state, cid, true);
    if (!tax.tags.length) return invalid({ tag_ids: [feedMsgNoTopics] });
    var typeId = Number(body.type_id);
    if (!tax.types.some(function (t) { return t.id === typeId; })) return invalid({ type_id: [feedMsgBadType] });
    var tags = (body.tag_ids || []).map(Number);
    if (tags.some(function (id) { return !tax.tags.some(function (t) { return t.id === id; }); })) return invalid({ tag_ids: [feedMsgBadActiveTags] });
    var id = nextId(state, 'feedPost');
    var records = feedClaim(state, cid, id, attachments.items);
    if (!records) return invalid({ attachments: [feedMsgBadAttachments] });
    var eligible = feedMentionEligible(cid, recipients);
    if (eligible) return eligible;
    var stamp = feedNowIso();
    var post = { id: id, community_id: cid, user_id: CURRENT_USER_ID, type_id: typeId, tag_ids: tags, body: text, body_marks: marks.marks || [], is_introduction: !author && feedBool(body.is_introduction), created_at: stamp, updated_at: stamp, attachments: records, reaction_counts: {}, comments: [] };
    feedPostList(state, cid).push(post);
    // Mention outcomes belong to the recipients; the current user's own mentions list stays empty.
    ctx.save();
    return created({ post: feedPostData(state, cid, post, author ? { moderation: true, authorCard: true } : {}) });
  }
  // CommunityFeed.php:329-365 → error Response or null (post mutated).
  function feedSaveContent(state, cid, post, text, typeId, tags, marks) {
    var type = feedTaxonRow(state, cid, 'types', typeId);
    if (!type || (type.active === false && Number(post.type_id) !== Number(type.id))) return invalid({ type_id: [feedMsgBadType] });
    var existing = (post.tag_ids || []).map(Number);
    var tagsOk = tags.every(function (id) { var r = feedTaxonRow(state, cid, 'tags', id); return r && (r.active !== false || existing.indexOf(id) >= 0); });
    if (!tagsOk) return invalid({ tag_ids: [feedMsgBadTags] });
    var nextMarks = marks !== null ? marks : (text === post.body ? (post.body_marks || []) : []);
    if (feedAddsMention(post.body, post.body_marks, text, nextMarks)) return invalid({ body: [feedMsgNoNewMention] });
    post.body = text;
    post.body_marks = nextMarks;
    post.type_id = Number(typeId);
    post.tag_ids = tags;
    post.updated_at = feedNowIso();
    return null;
  }
  function feedUpdateInput(body, tagsPresent) {
    var text = feedTrimmedBody(body);
    var errors = {};
    feedCheckBody(errors, text);
    feedCheckInt(errors, 'type_id', body.type_id, 1);
    feedCheckIdList(errors, 'tag_ids', body.tag_ids, 20, tagsPresent);
    return { text: text, errors: errors };
  }

  /* ---------- listings ---------- */
  function feedListing(ctx, cid, moderation) {
    var state = ctx.state, q = ctx.query, errors = {};
    // CommunityFeed.php:180-223
    var page = feedQueryInt(errors, q, 'page', 2147483647);
    var typeId = feedQueryInt(errors, q, 'type_id');
    var tagId = feedQueryInt(errors, q, 'tag_id');
    var needle = null, visibility = null, postId = null;
    if (moderation) {
      if (q.has('q')) { var s = feedInput(q.get('q')); if (s !== null && feedLen(s) > 200) feedErr(errors, 'q', 'maxString', 200); else needle = s; }
      if (q.has('visibility')) { var v = feedInput(q.get('visibility')); if (v !== null && v !== 'visible' && v !== 'hidden') feedErr(errors, 'visibility', 'in'); else visibility = v; }
      postId = feedQueryInt(errors, q, 'post_id');
    }
    if (feedHasErrors(errors)) return invalid(errors);
    var mod = feedMod(state, cid);
    var rows = feedPostList(state, cid).filter(Boolean);
    if (typeId !== null) rows = rows.filter(function (p) { return Number(p.type_id) === typeId; });
    if (tagId !== null) rows = rows.filter(function (p) { return (p.tag_ids || []).map(Number).indexOf(tagId) >= 0; });
    // Queue totals ignore search/visibility (CommunityFeed.php:189-193).
    var counts = {
      hidden_posts: rows.filter(function (p) { return mod.hiddenPosts[p.id]; }).length,
      hidden_comments: rows.reduce(function (n, p) { return n + feedCommentsOf(state, cid, p).filter(function (c) { return c.hidden; }).length; }, 0)
    };
    if (!moderation) rows = rows.filter(function (p) { return !mod.hiddenPosts[p.id]; });
    if (moderation) {
      if (postId !== null) rows = rows.filter(function (p) { return p.id === postId; });
      if (visibility === 'hidden') rows = rows.filter(function (p) { return mod.hiddenPosts[p.id]; });
      if (visibility === 'visible') rows = rows.filter(function (p) { return !mod.hiddenPosts[p.id]; });
      if (needle) {
        var n = needle.toLocaleLowerCase('ru');
        rows = rows.filter(function (p) {
          var person = feedPerson(state, cid, p.user_id, false);
          var type = feedTaxonShown(state, cid, 'types', p.type_id);
          var hay = [p.body, person ? person.name : 'Участник', type ? type.name : ''].concat((p.tag_ids || []).map(function (id) { var t = feedTaxonShown(state, cid, 'tags', id); return t ? t.name : ''; }));
          return hay.some(function (h) { return String(h).toLocaleLowerCase('ru').indexOf(n) >= 0; });
        });
      }
    }
    rows = rows.slice().sort(function (a, b) { return b.id - a.id; });
    var p = feedPage(rows, page || 1);
    var tax = feedTaxonomyFor(state, cid, !moderation);
    var out = {
      data: p.data.map(function (post) { return feedPostData(state, cid, post, moderation ? { moderation: true, authorCard: true } : {}); }),
      current_page: p.current_page, last_page: p.last_page, total: p.total,
      types: tax.types, tags: tax.tags,
      can_moderate: feedIsCommunityAuthor(cid, CURRENT_USER_ID) || feedModerators(state, cid).indexOf(CURRENT_USER_ID) >= 0
    };
    if (moderation) out.can_configure = true; // the guard only lets the community author through
    // Participant feed: moderation_counts is MOCK-ONLY (server: moderation only); ux-checks.mjs:9-12 writes into it for any …/feed.
    out.moderation_counts = counts;
    return ok(out);
  }
  function feedRecentComments(state, cid, page) {
    var hidden = feedMod(state, cid).hiddenPosts;
    var list = [];
    feedPostList(state, cid).forEach(function (post) {
      if (!post || hidden[post.id]) return;
      feedCommentsOf(state, cid, post).forEach(function (c) {
        if (c.user_id !== CURRENT_USER_ID || c.hidden) return;
        list.push({ id: c.id, post_id: post.id, body: c.body, body_marks: clone(c.body_marks || []), created_at: c.created_at, post: { id: post.id, body: post.body, body_marks: clone(post.body_marks || []), created_at: post.created_at } });
      });
    });
    list.sort(function (a, b) { return b.id - a.id; });
    return feedPage(list, page || 1);
  }
  /* Exported (prefixed, optional for 30-people): feedRecentCommentsFor(state, cid) → RecentComment[]
   * (ProfileRecentComments.tsx:10) of user 12 in the community, newest first. */
  function feedRecentCommentsFor(state, cid) { return feedRecentComments(state, cid, 1).data; }

  /* ---------- settings (CommunityFeedController.php:33-54, CommunityFeed.php:389-427) ---------- */
  function feedSettingsData(state, cid) {
    var tax = feedTaxonomyFor(state, cid, false);
    var moderators = feedModerators(state, cid).map(Number).filter(function (id) { return userById(id); }).sort(function (a, b) { return a - b; })
      .map(function (id) { return { id: id, name: userById(id).name }; }); // users.name, ordered by users.id
    return { types: tax.types, tags: tax.tags, moderators: moderators };
  }
  function feedValidateTaxa(body) {
    var errors = {};
    ['types', 'tags'].forEach(function (key) {
      var list = body[key];
      if (list === undefined) { feedErr(errors, key, 'present'); return; }
      if (!Array.isArray(list)) { feedErr(errors, key, 'array'); return; }
      if (list.length > 100) feedErr(errors, key, 'maxArray', 100);
      var allowed = ['id', 'name', 'active', 'position', 'delete'].concat(key === 'types' ? ['is_request'] : []);
      var seen = {};
      list.forEach(function (item, i) {
        var p = key + '.' + i;
        if (!isPlainObject(item) || feedUnknownKeys(item, allowed)) { feedErr(errors, p, 'array'); return; }
        if (item.id !== undefined) {
          if (!feedIsInt(item.id)) feedErr(errors, p + '.id', 'integer');
          else if (Number(item.id) < 1) feedErr(errors, p + '.id', 'minNumeric', 1);
          else if (seen[Number(item.id)] !== undefined) { feedErr(errors, p + '.id', 'distinct'); feedErr(errors, key + '.' + seen[Number(item.id)] + '.id', 'distinct'); }
          else seen[Number(item.id)] = i;
        }
        var name = feedInput(item.name);
        if (feedBlank(name)) feedErr(errors, p + '.name', 'required');
        else if (typeof name !== 'string') feedErr(errors, p + '.name', 'string');
        else if (feedLen(name) > 80) feedErr(errors, p + '.name', 'maxString', 80);
        else if (!/\S/u.test(name)) feedErr(errors, p + '.name', 'regex');
        feedRequiredBool(errors, item, 'active', p + '.active');
        if (item.position === undefined || item.position === null || item.position === '') feedErr(errors, p + '.position', 'required');
        else if (!feedIsInt(item.position)) feedErr(errors, p + '.position', 'integer');
        else if (Number(item.position) < 0) feedErr(errors, p + '.position', 'minNumeric', 0);
        else if (Number(item.position) > 10000) feedErr(errors, p + '.position', 'maxNumeric', 10000);
        if (item.delete !== undefined && !feedIsBool(item.delete)) feedErr(errors, p + '.delete', 'boolean');
        if (key === 'types' && item.is_request !== undefined && !feedIsBool(item.is_request)) feedErr(errors, p + '.is_request', 'boolean');
      });
    });
    return errors;
  }
  // Mirrors configure(): array order sets positions, delete soft-deletes, omitted rows are deactivated.
  function feedConfigure(state, cid, body) {
    var next = {};
    var keys = ['types', 'tags'];
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      var rows = clone(feedTaxaRaw(state, cid, key)).filter(isPlainObject);
      var keep = [], position = 0;
      for (var i = 0; i < body[key].length; i++) {
        var taxon = body[key][i];
        var del = feedBool(taxon.delete);
        if (del && taxon.id === undefined) return { error: invalid(feedObj(key, feedMsgForeignTaxon)) };
        var values = { name: String(feedInput(taxon.name)), active: feedBool(taxon.active), position: del ? position : ++position };
        if (key === 'types' && Object.prototype.hasOwnProperty.call(taxon, 'is_request')) values.is_request = feedBool(taxon.is_request);
        if (taxon.id !== undefined) {
          var row = rows.filter(function (r) { return Number(r.id) === Number(taxon.id) && !r.deleted_at; })[0];
          if (!row) return { error: invalid(feedObj(key, feedMsgForeignTaxon)) };
          if (del) { row.deleted_at = feedNowIso(); row.active = false; continue; }
          Object.keys(values).forEach(function (f) { row[f] = values[f]; });
          keep.push(Number(row.id));
        } else {
          var added = { id: nextId(state, 'feedTaxon'), name: values.name, active: values.active, position: values.position };
          if (key === 'types') added.is_request = Boolean(values.is_request);
          rows.push(added);
          keep.push(added.id);
        }
      }
      rows.forEach(function (r) { if (keep.indexOf(Number(r.id)) < 0 && r.active !== false) r.active = false; });
      next[key] = rows;
    }
    var activeRequests = next.types.filter(function (t) { return !t.deleted_at && t.active !== false && t.is_request; }).length;
    if (activeRequests > 1) return { error: invalid({ types: [feedMsgOneRequest] }) };
    if (!isPlainObject(state.feedTaxonomy)) state.feedTaxonomy = {};
    state.feedTaxonomy[cid] = next;
    return { ok: true };
  }
  function feedObj(key, value) { var o = {}; o[key] = [value]; return o; }

  /* ---------- uploads (FeedAttachmentController.php:24-122) ---------- */
  function feedUuid(state) {
    var n = nextId(state, 'feedUpload').toString(16);
    while (n.length < 12) n = '0' + n;
    return '5e1f0000-0000-4000-8000-' + n;
  }
  function feedIsFile(v) { return Boolean(v) && typeof v === 'object' && typeof v.size === 'number' && typeof v.type === 'string'; }
  function feedUpload(ctx, author) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, author ? 'author' : 'participant');
    if (denied) return denied;
    var body = ctx.body || {};
    if (feedUnknownKeys(body, ['file'])) return fail(422, ''); // abort_if(array_diff(keys, ['file']), 422)
    var file = body.file;
    if (feedBlank(file)) return invalid({ file: [feedMsg('required', 'file')] });
    if (!feedIsFile(file)) return invalid({ file: [feedMsg('file', 'file')] });
    if (file.size > 51200 * 1024) return invalid({ file: [feedMsg('maxFile', 'file', 51200)] });
    // The server sniffs content; the mock trusts the declared type and the extension (files are never read).
    var type = String(file.type || '').toLowerCase();
    var name = typeof file.name === 'string' ? file.name : '';
    var extByName = (name.match(/\.(pdf|docx?)$/i) || [])[1];
    var docExt = feedDocExtensions[type] || ((!type || type === 'application/octet-stream') && extByName ? extByName.toLowerCase() : null);
    var video = feedVideoMimes.indexOf(type) >= 0 || ((!type || type === 'application/octet-stream') && /\.mov$/i.test(name));
    var media;
    if (docExt && author) {
      if (file.size > 20480 * 1024) return invalid({ file: [feedMsg('maxFile', 'file', 20480)] });
      var base = name.replace(/\\/g, '/').split('/').pop().replace(/\.[^.]*$/, '');
      base = Array.from(base).slice(0, 180).join('').replace(/[\p{C}/\\%]+/gu, '_').trim();
      media = { kind: 'file', mime: 'application/octet-stream', filename: (base || 'document') + '.' + docExt, size: file.size, url: DEMO_PDF };
    } else if (video) {
      // ffprobe duration/codec checks (OwnedVideoInspector.php) cannot run here: accepted as is.
      media = { kind: 'video', mime: type === 'video/webm' ? 'video/webm' : 'video/mp4', size: file.size, url: feedDemoVideo };
    } else {
      if (file.size > 5120 * 1024) return invalid({ file: [feedMsg('maxFile', 'file', 5120)] });
      if (feedImageMimes.indexOf(type) < 0) return fail(422, ''); // abort_unless(image jpeg/png/webp, 422) — no message
      // Re-encoded to JPEG on the server; dimensions are those of the synthetic DEMO_IMAGE.
      media = { kind: 'image', mime: 'image/jpeg', width: 640, height: 360, size: file.size, url: DEMO_IMAGE };
    }
    var state = ctx.state;
    var id = feedUuid(state);
    var expires = new Date(now() + DAY).toISOString(); // expires_at = now()->addDay()
    feedUploadsMap(state)[id] = { id: id, community_id: cid, user_id: CURRENT_USER_ID, kind: media.kind, mime: media.mime, size: media.size, filename: media.filename || null, width: media.width || null, height: media.height || null, url: media.url, state: 'ready', expires_at: expires, created_at: feedNowIso() };
    ctx.save();
    var att = { id: id, kind: media.kind, mime: media.mime, size: media.size };
    if (media.filename) att.filename = media.filename;
    if (media.width) { att.width = media.width; att.height = media.height; }
    att.url = media.url;
    att.expires_at = expires;
    return created({ attachment: att });
  }
  function feedDiscardUpload(ctx, author) {
    var cid = Number(ctx.params.cid);
    if (!feedIsUuid(ctx.params.attachment)) return notFound(); // ->whereUuid('attachment')
    var denied = feedGuard(ctx, cid, author ? 'author' : 'participant');
    if (denied) return denied;
    if (Object.keys(ctx.body || {}).length) return fail(422, '');
    var uploads = feedUploadsMap(ctx.state);
    var u = uploads[ctx.params.attachment];
    if (!isPlainObject(u) || Number(u.community_id) !== cid || Number(u.user_id) !== CURRENT_USER_ID) return notFound();
    if (u.state === 'attached') return conflict();
    delete uploads[ctx.params.attachment];
    ctx.save();
    return ok({ deleted: true });
  }

  /* ---------- member access (CommunityFeed.php:452-502) ---------- */
  function feedRestrictionData(state, cid, uid) {
    var r = feedAccess(state, cid).restrictions[uid];
    var reason = isPlainObject(r) ? (r.reason === undefined ? null : r.reason) : null;
    var blocked = isPlainObject(r);
    return { member: { id: uid, blocked: blocked, reason: blocked ? reason : null, can_change: uid !== CURRENT_USER_ID && !feedIsCommunityAuthor(cid, uid) } };
  }
  function feedMemberTarget(ctx, cid) {
    if (!feedIsNum(ctx.params.user)) return { error: notFound() };
    var uid = Number(ctx.params.user);
    if (!userById(uid)) return { error: notFound() }; // authorize(..., [$user]) → 404
    if (!isMember(cid, uid)) return { error: notFound() }; // ParticipantMembership firstOrFail
    return { uid: uid };
  }

  /* ---------- profile complaints (ProfileReportController.php) ---------- */
  function feedReportPerson(uid) { var u = userById(uid); return u ? { id: u.id, name: u.name, email: u.email } : null; }
  function feedReportRow(r) {
    return { id: r.id, community_id: r.community_id, reporter_id: r.reporter_id, target_user_id: r.target_user_id, text: r.text, processed_at: r.processed_at || null, processed_by: r.processed_by || null, created_at: r.created_at, updated_at: r.updated_at || r.created_at, reporter: feedReportPerson(r.reporter_id) };
  }
  /* Exported (prefixed, optional for 30-people POST P/members/{id}/reports): feedAddProfileReport(state, cid,
   * reporterId, targetId, text) → {id, status:'submitted'}; caller saves state. */
  function feedAddProfileReport(state, cid, reporterId, targetId, text) {
    var stamp = feedNowIso();
    var report = { id: nextId(state, 'feedReport'), community_id: Number(cid), reporter_id: Number(reporterId), target_user_id: Number(targetId), text: String(text), created_at: stamp, updated_at: stamp, processed_at: null, processed_by: null };
    feedMod(state, cid).reports.push(report);
    return { id: report.id, status: 'submitted' };
  }

  /* =====================================================================
   * Participant routes (specific patterns before :post).
   * ===================================================================== */
  on('GET', '/participant/communities/:cid/feed', function (ctx) {
    var cid = Number(ctx.params.cid);
    return feedGuard(ctx, cid, 'participant') || feedListing(ctx, cid, false);
  });
  on('POST', '/participant/communities/:cid/feed', function (ctx) {
    var cid = Number(ctx.params.cid);
    return feedGuard(ctx, cid, 'participant') || feedCreatePost(ctx, cid, false);
  });
  // FeedMentions::outcomes — mentions of user 12; nobody else writes in the demo, so the list is empty.
  on('GET', '/participant/communities/:cid/feed/mentions', function (ctx) {
    var cid = Number(ctx.params.cid);
    return feedGuard(ctx, cid, 'participant') || ok({ items: [] });
  });
  on('POST', '/participant/communities/:cid/feed/attachments', function (ctx) { return feedUpload(ctx, false); });
  on('DELETE', '/participant/communities/:cid/feed/attachments/:attachment', function (ctx) { return feedDiscardUpload(ctx, false); });
  on('GET', '/participant/communities/:cid/feed/:post', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    var post = feedFindPost(ctx.state, cid, ctx.params.post, false);
    if (!post) return notFound();
    var data = feedPostData(ctx.state, cid, post, {});
    data.can_delete = post.user_id === CURRENT_USER_ID || feedIsCommunityAuthor(cid, CURRENT_USER_ID); // ParticipantFeedController.php:29
    if (post.user_id === CURRENT_USER_ID) data.edit_taxonomy = feedTaxonomyFor(ctx.state, cid, true); // :30-32
    return ok({ post: data });
  });
  on('PUT', '/participant/communities/:cid/feed/:post', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.post)) return notFound();
    var body = ctx.body || {};
    if (feedUnknownKeys(body, ['body', 'body_marks', 'type_id', 'tag_ids'])) return invalid({ body: [feedMsgUnknownFields] }); // ParticipantFeedController.php:83-85
    var input = feedUpdateInput(body, true); // tag_ids: present|array (:86)
    if (feedHasErrors(input.errors)) return invalid(input.errors);
    var marks = feedCheckMarks(input.text, body.body_marks, [], true);
    if (marks.error) return invalid(marks.error);
    var post = feedFindPost(ctx.state, cid, ctx.params.post, false);
    if (!post) return notFound();
    if (post.user_id !== CURRENT_USER_ID) return forbidden(); // ownedPost (CommunityFeed.php:291-296)
    var error = feedSaveContent(ctx.state, cid, post, input.text, body.type_id, (body.tag_ids || []).map(Number), marks.marks);
    if (error) return error;
    ctx.save();
    return ok({ post: feedPostData(ctx.state, cid, post, {}) });
  });
  on('DELETE', '/participant/communities/:cid/feed/:post', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    if (Object.keys(ctx.body || {}).length) return fail(422, ''); // ParticipantFeedController.php:110
    var state = ctx.state;
    var post = feedFindPost(state, cid, ctx.params.post, false);
    if (!post) return notFound();
    if (!(post.user_id === CURRENT_USER_ID || feedIsCommunityAuthor(cid, CURRENT_USER_ID))) return forbidden();
    // FK cascade: comments, reactions, attachments go with the post (CommunityFeed.php:319-321).
    feedCommentsOf(state, cid, post).forEach(function (c) { if (isPlainObject(state.commentEdits)) delete state.commentEdits[c.id]; delete feedMod(state, cid).hiddenComments[c.id]; });
    state.posts[cid] = feedPostList(state, cid).filter(function (p) { return p !== post; });
    if (isPlainObject(state.commentsByPost)) delete state.commentsByPost[post.id];
    if (isPlainObject(state.reactions)) delete state.reactions[post.id];
    var uploads = feedUploadsMap(state);
    Object.keys(uploads).forEach(function (k) { if (uploads[k] && uploads[k].post_id === post.id) delete uploads[k]; });
    ctx.save();
    return noContent();
  });
  on('GET', '/participant/communities/:cid/feed/:post/comments', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    return feedCommentPage(ctx, cid, false);
  });
  on('POST', '/participant/communities/:cid/feed/:post/comments', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.post)) return notFound();
    var state = ctx.state, body = ctx.body || {};
    if (feedUnknownKeys(body, ['body', 'body_marks', 'mention_user_ids'])) return invalid({ body: [feedMsgUnknownFields] }); // :54-55
    var text = feedTrimmedBody(body);
    var errors = {};
    feedCheckBody(errors, text);
    feedCheckIdList(errors, 'mention_user_ids', body.mention_user_ids, 50, false);
    if (feedHasErrors(errors)) return invalid(errors);
    var recipients = (body.mention_user_ids || []).map(Number);
    var marks = feedCheckMarks(text, body.body_marks, recipients, false);
    if (marks.error) return invalid(marks.error);
    var missing = feedMentionUsers(recipients, false);
    if (missing) return missing;
    var post = feedFindPost(state, cid, ctx.params.post, false);
    if (!post) return notFound();
    var eligible = feedMentionEligible(cid, recipients);
    if (eligible) return eligible;
    if (!isPlainObject(state.commentsByPost)) state.commentsByPost = {};
    if (!Array.isArray(state.commentsByPost[post.id])) state.commentsByPost[post.id] = [];
    var entry = { id: nextId(state, 'feedComment'), body: text, body_marks: marks.marks || [], created_at: feedNowIso() };
    state.commentsByPost[post.id].push(entry);
    ctx.save();
    var c = feedCommentsOf(state, cid, post).filter(function (x) { return x.id === entry.id; })[0];
    return created({ comment: feedParticipantComment(state, cid, c) }); // + can_delete:true (:137)
  });
  // MOCK-ONLY route: the frontend calls it (FeedPostCard.tsx:227), routes/web.php:221-223 has no PUT.
  // Conservative rules: own visible comment only, same input whitelist as creation, no new mentions.
  on('PUT', '/participant/communities/:cid/feed/:post/comments/:comment', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.post) || !feedIsNum(ctx.params.comment)) return notFound();
    var state = ctx.state, body = ctx.body || {};
    if (feedUnknownKeys(body, ['body', 'body_marks', 'mention_user_ids'])) return invalid({ body: [feedMsgUnknownFields] });
    var text = feedTrimmedBody(body);
    var errors = {};
    feedCheckBody(errors, text);
    feedCheckIdList(errors, 'mention_user_ids', body.mention_user_ids, 50, false);
    if (feedHasErrors(errors)) return invalid(errors);
    if ((body.mention_user_ids || []).length) return invalid({ body: [feedMsgNoNewMention] });
    var marks = feedCheckMarks(text, body.body_marks, [], true);
    if (marks.error) return invalid(marks.error);
    var found = feedFindComment(state, cid, ctx.params.comment, false);
    if (!found || found.post.id !== Number(ctx.params.post)) return notFound();
    if (found.comment.user_id !== CURRENT_USER_ID) return forbidden();
    var nextMarks = marks.marks !== null ? marks.marks : (text === found.comment.body ? found.comment.body_marks : []);
    if (feedAddsMention(found.comment.body, found.comment.body_marks, text, nextMarks)) return invalid({ body: [feedMsgNoNewMention] });
    if (!isPlainObject(state.commentEdits)) state.commentEdits = {};
    state.commentEdits[found.comment.id] = { body: text, body_marks: nextMarks, updated_at: feedNowIso() };
    ctx.save();
    var c = feedCommentsOf(state, cid, found.post).filter(function (x) { return x.id === found.comment.id; })[0];
    return ok({ comment: feedParticipantComment(state, cid, c) });
  });
  on('DELETE', '/participant/communities/:cid/feed/:post/comments/:comment', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.post) || !feedIsNum(ctx.params.comment)) return notFound();
    if (Object.keys(ctx.body || {}).length) return fail(422, '');
    var found = feedFindComment(ctx.state, cid, ctx.params.comment, false);
    if (!found || found.post.id !== Number(ctx.params.post)) return notFound(); // CommunityFeed.php:315-316
    if (!(found.comment.user_id === CURRENT_USER_ID || feedIsCommunityAuthor(cid, CURRENT_USER_ID))) return forbidden();
    feedRemoveComment(ctx.state, cid, found);
    ctx.save();
    return noContent();
  });
  on('PUT', '/participant/communities/:cid/feed/:post/reactions', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.post)) return notFound();
    var state = ctx.state, body = ctx.body || {}, errors = {};
    // ParticipantFeedController.php:151 — emoji: required|in:REACTIONS, active: required|boolean
    if (feedBlank(body.emoji)) feedErr(errors, 'emoji', 'required');
    else if (feedReactionSet.indexOf(body.emoji) < 0) feedErr(errors, 'emoji', 'in');
    feedRequiredBool(errors, body, 'active');
    if (feedHasErrors(errors)) return invalid(errors);
    var post = feedFindPost(state, cid, ctx.params.post, false);
    if (!post) return notFound();
    if (!isPlainObject(state.reactions)) state.reactions = {};
    var mine = isPlainObject(state.reactions[post.id]) ? state.reactions[post.id] : {};
    if (feedBool(body.active)) mine[body.emoji] = true; else delete mine[body.emoji];
    if (Object.keys(mine).length) state.reactions[post.id] = mine; else delete state.reactions[post.id];
    ctx.save();
    return ok({ post: feedPostData(state, cid, post, {}) });
  });
  // Served by ParticipantFeedController::recentComments (web.php:278), reads commentsByPost (lifecycle.mjs:26).
  on('GET', '/participant/communities/:cid/profile/comments', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'participant');
    if (denied) return denied;
    var errors = {};
    var page = feedQueryInt(errors, ctx.query, 'page', 2147483647);
    if (feedHasErrors(errors)) return invalid(errors);
    return ok(feedRecentComments(ctx.state, cid, page));
  });
  // CommunityFeed.php:225-243 (participant: visible only + can_delete; moderation: all, no flags).
  function feedCommentPage(ctx, cid, moderation) {
    var state = ctx.state, errors = {};
    var page = feedQueryInt(errors, ctx.query, 'page', 2147483647);
    var commentId = feedQueryInt(errors, ctx.query, 'comment_id', 2147483647);
    if (feedHasErrors(errors)) return invalid(errors);
    var post = feedFindPost(state, cid, ctx.params.post, moderation);
    if (!post) return notFound();
    var list = feedCommentsOf(state, cid, post).filter(function (c) { return moderation || !c.hidden; });
    var target = null, found = false;
    if (commentId !== null) {
      found = list.some(function (c) { return c.id === commentId && !c.hidden; });
      if (found) target = Math.floor(list.filter(function (c) { return c.id < commentId; }).length / feedPerPage) + 1;
    }
    var p = feedPage(list, target || page || 1);
    var out = {
      data: p.data.map(function (c) { return moderation ? feedCommentData(state, cid, c) : feedParticipantComment(state, cid, c); }),
      current_page: p.current_page, last_page: p.last_page, total: p.total
    };
    if (commentId !== null) out.target_found = found;
    return ok(out);
  }

  /* =====================================================================
   * Author routes (needAuthor scopes every request by :cid).
   * ===================================================================== */
  on('GET', '/admin/communities/:cid/feed/settings', function (ctx) {
    var cid = Number(ctx.params.cid);
    return feedGuard(ctx, cid, 'author') || ok(feedSettingsData(ctx.state, cid));
  });
  on('PUT', '/admin/communities/:cid/feed/settings', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var body = ctx.body || {};
    var errors = feedValidateTaxa(body);
    if (feedHasErrors(errors)) return invalid(errors);
    var result = feedConfigure(ctx.state, cid, body);
    if (result.error) return result.error;
    ctx.save();
    return ok(feedSettingsData(ctx.state, cid));
  });
  // FeedMentions::recipients (CommunityFeedController.php:27-31): q required (an empty «@» search is a 422).
  on('GET', '/admin/communities/:cid/feed/mention-recipients', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var errors = {};
    var term = ctx.query.has('q') ? feedInput(ctx.query.get('q')) : null;
    if (term === null || term === undefined) feedErr(errors, 'q', 'required');
    else if (feedLen(term) > 100) feedErr(errors, 'q', 'maxString', 100);
    var page = feedQueryInt(errors, ctx.query, 'page', 10000);
    if (feedHasErrors(errors)) return invalid(errors);
    var needle = term.toLowerCase();
    var rows = memberIds(cid).filter(function (id) { return id !== CURRENT_USER_ID && userById(id) && userById(id).name.toLowerCase().indexOf(needle) >= 0; })
      .map(function (id) { return { user_id: id, display_name: userById(id).name }; })
      .sort(function (a, b) { return a.display_name.localeCompare(b.display_name, 'ru') || a.user_id - b.user_id; });
    var p = feedPage(rows, page || 1);
    return ok({ data: p.data, current_page: p.current_page, last_page: p.last_page });
  });
  on('GET', '/admin/communities/:cid/feed/moderation', function (ctx) {
    var cid = Number(ctx.params.cid);
    return feedGuard(ctx, cid, 'author') || feedListing(ctx, cid, true);
  });
  on('POST', '/admin/communities/:cid/feed/posts', function (ctx) {
    var cid = Number(ctx.params.cid);
    return feedGuard(ctx, cid, 'author') || feedCreatePost(ctx, cid, true);
  });
  on('GET', '/admin/communities/:cid/feed/posts/:post', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var post = feedFindPost(ctx.state, cid, ctx.params.post, true);
    return post ? ok({ post: feedPostData(ctx.state, cid, post, { moderation: true, authorCard: true }) }) : notFound();
  });
  on('PUT', '/admin/communities/:cid/feed/posts/:post', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.post)) return notFound();
    var body = ctx.body || {};
    var input = feedUpdateInput(body, false); // tag_ids: sometimes|array (CommunityFeedController.php:68)
    if (feedHasErrors(input.errors)) return invalid(input.errors);
    if (body.mention_user_ids !== undefined) return invalid({ mention_user_ids: [feedMsg('missing', 'mention_user_ids')] }); // :73
    var marks = feedCheckMarks(input.text, body.body_marks, [], true);
    if (marks.error) return invalid(marks.error);
    var post = feedFindPost(ctx.state, cid, ctx.params.post, true);
    if (!post) return notFound();
    if (post.user_id !== CURRENT_USER_ID) return forbidden();
    var error = feedSaveContent(ctx.state, cid, post, input.text, body.type_id, (body.tag_ids || []).map(Number), marks.marks);
    if (error) return error;
    ctx.save();
    return ok({ post: feedPostData(ctx.state, cid, post, { moderation: true, authorCard: true }) });
  });
  on('PUT', '/admin/communities/:cid/feed/posts/:post/visibility', function (ctx) { return feedVisibility(ctx, false); });
  on('PUT', '/admin/communities/:cid/feed/comments/:comment/visibility', function (ctx) { return feedVisibility(ctx, true); });
  // CommunityFeedController.php:102-116, CommunityFeed.php:429-437
  function feedVisibility(ctx, comment) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var state = ctx.state, body = ctx.body || {}, errors = {};
    feedRequiredBool(errors, body, 'hidden');
    var reason = feedCheckReason(errors, body, 'hidden');
    if (feedHasErrors(errors)) return invalid(errors);
    var found = comment ? feedFindComment(state, cid, ctx.params.comment, true) : null;
    var post = comment ? (found && found.post) : feedFindPost(state, cid, ctx.params.post, true);
    if (!post || (comment && !found)) return notFound();
    var map = comment ? feedMod(state, cid).hiddenComments : feedMod(state, cid).hiddenPosts;
    var id = comment ? found.comment.id : post.id;
    var hide = feedBool(body.hidden);
    if (Boolean(map[id]) !== hide) {
      if (hide) map[id] = { hidden_at: feedNowIso(), hidden_by: CURRENT_USER_ID, reason: reason }; else delete map[id];
      ctx.save();
    }
    if (comment) {
      var c = feedCommentsOf(state, cid, post).filter(function (x) { return x.id === id; })[0];
      return ok({ comment: feedCommentData(state, cid, c) });
    }
    return ok({ post: feedPostData(state, cid, post, { moderation: true, authorCard: true }) });
  }
  on('PUT', '/admin/communities/:cid/feed/moderators/:user', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var errors = {};
    feedRequiredBool(errors, ctx.body || {}, 'enabled');
    if (feedHasErrors(errors)) return invalid(errors);
    var target = feedMemberTarget(ctx, cid); // CommunityFeed.php:442 — participant membership required
    if (target.error) return target.error;
    var list = feedModerators(ctx.state, cid);
    var has = list.map(Number).indexOf(target.uid) >= 0;
    var enable = feedBool(ctx.body.enabled);
    if (has !== enable) {
      feedBucket(ctx.state, 'feedSettings', cid, function () { return {}; }).moderators = enable ? list.concat([target.uid]) : list.filter(function (id) { return Number(id) !== target.uid; });
      ctx.save();
    }
    return ok(feedSettingsData(ctx.state, cid));
  });
  on('GET', '/admin/communities/:cid/feed/members/:user/restriction', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var target = feedMemberTarget(ctx, cid);
    return target.error || ok(feedRestrictionData(ctx.state, cid, target.uid));
  });
  on('PUT', '/admin/communities/:cid/feed/members/:user/restriction', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var body = ctx.body || {}, errors = {};
    feedRequiredBool(errors, body, 'blocked');
    var reason = feedCheckReason(errors, body, 'blocked');
    if (feedHasErrors(errors)) return invalid(errors);
    var target = feedMemberTarget(ctx, cid);
    if (target.error) return target.error;
    var current = feedRestrictionData(ctx.state, cid, target.uid).member;
    if (!current.can_change) return forbidden(); // the author's own access cannot change
    var block = feedBool(body.blocked);
    var restrictions = feedAccess(ctx.state, cid).restrictions;
    if (block !== current.blocked) {
      if (block) restrictions[target.uid] = { reason: reason, created_at: feedNowIso() }; else delete restrictions[target.uid];
      ctx.save();
    }
    return ok(feedRestrictionData(ctx.state, cid, target.uid));
  });
  // Not called by the frontend. Participation status lives in the CRM module: only the feed block record is kept here.
  on('PUT', '/admin/communities/:cid/feed/members/:user/block', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var body = ctx.body || {}, errors = {};
    feedRequiredBool(errors, body, 'blocked');
    var reason = feedCheckReason(errors, body, 'blocked');
    if (feedHasErrors(errors)) return invalid(errors);
    if (!feedIsNum(ctx.params.user) || !userById(ctx.params.user)) return notFound();
    var uid = Number(ctx.params.user);
    if (uid === CURRENT_USER_ID || feedIsCommunityAuthor(cid, uid)) return forbidden(); // CommunityFeed.php:485
    if (!isMember(cid, uid)) return notFound();
    var blocks = feedAccess(ctx.state, cid).blocks;
    var block = feedBool(body.blocked);
    // CommunityFeed.php:488-499: repeating the current state is a no-op 200. The 409 for a member banned outside
    // the feed (:491,:497) needs the CRM status, which this module does not own: never raised here.
    if (block && !blocks[uid]) {
      blocks[uid] = { previous_status: 'active', reason: reason, created_at: feedNowIso() };
      ctx.save();
    } else if (!block && blocks[uid]) {
      delete blocks[uid];
      ctx.save();
    }
    return ok({ member: { id: uid, blocked: Boolean(blocks[uid]) } });
  });
  on('POST', '/admin/communities/:cid/feed/attachments', function (ctx) { return feedUpload(ctx, true); });
  on('DELETE', '/admin/communities/:cid/feed/attachments/:attachment', function (ctx) { return feedDiscardUpload(ctx, true); });
  on('GET', '/admin/communities/:cid/feed/:post/comments', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    return feedCommentPage(ctx, cid, true);
  });

  /* ---------- «Жалобы» tab: profile complaints ---------- */
  on('GET', '/admin/communities/:cid/profile-reports', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    var errors = {}, q = ctx.query;
    var needle = q.has('q') ? feedInput(q.get('q')) : null;
    if (needle !== null && needle !== undefined && feedLen(needle) > 200) feedErr(errors, 'q', 'maxString', 200);
    var status = q.has('status') ? feedInput(q.get('status')) : null;
    if (status !== null && ['all', 'pending', 'processed'].indexOf(status) < 0) feedErr(errors, 'status', 'in');
    var page = feedQueryInt(errors, q, 'page');
    if (feedHasErrors(errors)) return invalid(errors);
    var all = feedMod(ctx.state, cid).reports.filter(isPlainObject);
    // A pending target occupies one slot; processed complaints keep individual history (ProfileReportController.php:58-60).
    var groups = [], pendingByTarget = {};
    all.forEach(function (r) {
      if (r.processed_at) { groups.push({ id: r.id, items: [r] }); return; }
      var g = pendingByTarget[r.target_user_id];
      if (!g) { g = pendingByTarget[r.target_user_id] = { id: r.id, items: [], pending: true }; groups.push(g); }
      g.items.push(r);
      if (r.id > g.id) g.id = r.id;
    });
    if (status === 'pending') groups = groups.filter(function (g) { return g.pending; });
    if (status === 'processed') groups = groups.filter(function (g) { return !g.pending; });
    if (needle) {
      var n = needle.toLocaleLowerCase('ru');
      groups = groups.filter(function (g) {
        return g.items.some(function (r) {
          var a = feedReportPerson(r.reporter_id) || {}, b = feedReportPerson(r.target_user_id) || {};
          return [r.text, a.name, b.name, a.email, b.email].filter(Boolean).join(' ').toLocaleLowerCase('ru').indexOf(n) >= 0;
        });
      });
    }
    groups.sort(function (a, b) { return b.id - a.id; });
    var p = feedPage(groups, page || 1);
    var data = p.data.map(function (g) {
      var r = g.items.filter(function (x) { return x.id === g.id; })[0];
      var row = feedReportRow(r);
      row.target = feedReportPerson(r.target_user_id);
      row.group_count = g.items.length;
      return row;
    });
    var start = (p.current_page - 1) * feedPerPage;
    // Laravel paginator toArray() minus the *_url/links fields (they would carry /api/ URLs).
    return ok({ current_page: p.current_page, data: data, from: data.length ? start + 1 : null, last_page: p.last_page, per_page: feedPerPage, to: data.length ? start + data.length : null, total: p.total, report_count: all.length, pending_count: all.filter(function (r) { return !r.processed_at; }).length });
  });
  on('GET', '/admin/communities/:cid/profile-reports/targets/:user', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.user)) return notFound();
    var uid = Number(ctx.params.user);
    var reports = feedMod(ctx.state, cid).reports.filter(function (r) { return isPlainObject(r) && Number(r.target_user_id) === uid; }).sort(function (a, b) { return b.id - a.id; });
    if (!reports.length) return notFound();
    return ok({ target: feedReportPerson(uid), reports: reports.map(feedReportRow), can_moderate_target: isMember(cid, uid) });
  });
  on('POST', '/admin/communities/:cid/profile-reports/targets/:user/review', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.user)) return notFound();
    var ids = (ctx.body || {}).report_ids, errors = {};
    // report_ids: required|array|list|min:1; report_ids.*: required|integer|distinct|min:1
    if (feedBlank(ids)) feedErr(errors, 'report_ids', 'required');
    else if (!Array.isArray(ids)) feedErr(errors, 'report_ids', 'array');
    else feedCheckIdList(errors, 'report_ids', ids, Infinity, true);
    if (feedHasErrors(errors)) return invalid(errors);
    var uid = Number(ctx.params.user);
    var wanted = ids.map(Number);
    var reports = feedMod(ctx.state, cid).reports.filter(function (r) { return isPlainObject(r) && Number(r.target_user_id) === uid && wanted.indexOf(Number(r.id)) >= 0; });
    if (reports.length !== wanted.length) return notFound();
    var processed = 0, stamp = feedNowIso();
    reports.forEach(function (r) { if (r.processed_at) return; r.processed_at = stamp; r.processed_by = CURRENT_USER_ID; r.updated_at = stamp; processed += 1; });
    ctx.save();
    return ok({ processed_count: processed });
  });
  on('POST', '/admin/communities/:cid/profile-reports/:report/process', function (ctx) {
    var cid = Number(ctx.params.cid);
    var denied = feedGuard(ctx, cid, 'author');
    if (denied) return denied;
    if (!feedIsNum(ctx.params.report)) return notFound();
    if (Object.keys(ctx.body || {}).length) return fail(422, ''); // abort_if($request->all(), 422)
    var report = feedMod(ctx.state, cid).reports.filter(function (r) { return isPlainObject(r) && Number(r.id) === Number(ctx.params.report); })[0];
    if (!report) return notFound();
    if (!report.processed_at) { var stamp = feedNowIso(); report.processed_at = stamp; report.processed_by = CURRENT_USER_ID; report.updated_at = stamp; ctx.save(); }
    return ok({ id: report.id, status: 'processed' });
  });

  /* =====================================================================
   * 30-people — participant people (catalog, member page, own profile,
   * networking, direct requests, introductions, recommendations, photo, video,
   * complaints) and author people tools (CRM roster, member card, candidates,
   * introductions, request results, value question, cohorts, profile reports).
   * Mirrors app/Http/Controllers/{ParticipantProfile,ParticipantNetworking,
   * ParticipantRecommendation,ParticipantPhoto,ProfileVideo,ProfileReport,CommunityCrm,
   * CommunityIntroduction,CommunityRequestResult,CommunityValueAggregate,CommunityCohort}
   * and app/Actions/{PrivateNetworking,SemanticMatching,CommunityCrm,CommunityIntroductions,
   * RequestResults,KnowledgeBase}. All people come from USERS (05-data); all texts are invented.
   *
   * Two populations (deliberate, see module report):
   *  - participant population: memberIds(cid) from 05-data minus CRM removals/blocks
   *    (directory, matches, introductions, cohorts, request-result eligibility);
   *  - CRM roster (author member list, export, member card, candidate pickers): pplRosterSeed.
   *    Club 1 lists Дарья and Иван (+1 removed member) because tests/browser/ux-checks.mjs:102-120
   *    expects the «Все» counter to be 2 without fixtures, while the catalog needs >3 cities.
   * ===================================================================== */

  /* ---------- small utilities ---------- */
  var pplCollator = typeof Intl !== 'undefined' && Intl.Collator ? new Intl.Collator('ru') : null;
  function pplCompare(a, b) {
    a = a === null || a === undefined ? '' : String(a);
    b = b === null || b === undefined ? '' : String(b);
    return pplCollator ? pplCollator.compare(a, b) : (a < b ? -1 : a > b ? 1 : 0);
  }
  function pplAgo(days) { return new Date(now() - days * DAY).toISOString(); }
  function pplHas(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  // Route parameters use ->whereNumber(): anything else is a route miss (404).
  function pplId(v) { return /^\d+$/.test(String(v)) ? Number(v) : null; }
  function pplLower(s) { return String(s === null || s === undefined ? '' : s).toLowerCase(); }
  function pplContains(hay, needle) { return pplLower(hay).indexOf(pplLower(needle)) >= 0; }
  function pplLen(s) { return Array.from(String(s)).length; }
  function pplIsFile(v) { return typeof Blob !== 'undefined' && v instanceof Blob; }
  function pplHash(text) {
    var out = '';
    for (var round = 0; round < 8; round++) {
      var h = 0x811c9dc5 ^ (round * 0x9e3779b1);
      for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
      out += ('0000000' + (h >>> 0).toString(16)).slice(-8);
    }
    return out;
  }
  // LengthAwarePaginator shape without honouring ?per_page (server pages are fixed at 20).
  function pplPage(list, page, size) {
    size = size || 20;
    var last = Math.max(1, Math.ceil(list.length / size));
    var start = (page - 1) * size;
    var data = list.slice(start, start + size);
    return { data: data, current_page: page, last_page: last, per_page: size, total: list.length, from: data.length ? start + 1 : null, to: data.length ? start + data.length : null };
  }
  function pplCalculatedAt() { var hour = 3600000; return new Date(Math.floor((now() - 3 * hour) / hour) * hour).toISOString(); }

  /* ---------- Laravel-style validation (lang/ru/validation.php; TrimStrings + ConvertEmptyStringsToNull) ---------- */
  var pplAttrNames = { name: '«Название»', title: '«Название»', description: '«Описание»', reason: '«Причина»', file: '«Файл»', category: '«Категория»' };
  var pplRuleText = {
    required: 'Поле :a обязательно.', string: 'Значение поля :a должно быть строкой.', integer: 'Значение поля :a должно быть целым числом.',
    boolean: 'Значение поля :a должно быть логического типа.', array: 'Значение поля :a должно быть массивом.', list: 'Значение поля :a должно быть списком.',
    present: 'Значение поля :a должно быть.', 'in': 'Значение поля :a отсутствует в списке разрешённых.', regex: 'Значение поля :a имеет некорректный формат.',
    missing: 'Значение поля :a должно отсутствовать.', prohibited: 'Значение поля :a запрещено.', distinct: 'Элементы в значении поля :a не должны повторяться.',
    file: 'В поле :a должен быть указан файл.', maxString: 'Количество символов в значении поля :a не может превышать :n.',
    maxArray: 'Количество элементов в поле :a не может превышать :n.', maxNumeric: 'Значение поля :a не может быть больше :n.',
    maxFile: 'Размер файла в поле :a не может быть больше :n Кб.', minNumeric: 'Значение поля :a должно быть не меньше :n.',
    minArray: 'Количество элементов в поле :a должно быть не меньше :n.', different: 'Значения полей :a и :o должны различаться.',
    requiredIf: 'Поле :a обязательно для заполнения, когда :o содержит :n.'
  };
  function pplAttr(field) { return pplAttrNames[field] || String(field).replace(/_/g, ' '); }
  function pplMsg(rule, field, n, other) {
    return pplRuleText[rule].replace(':a', pplAttr(field)).replace(':n', n === undefined ? '' : String(n)).replace(':o', other ? pplAttr(other) : '');
  }
  function pplClean(value) {
    if (pplIsFile(value)) return value;
    if (typeof value === 'string') { var t = value.replace(/^[\s﻿​‎]+|[\s﻿​‎]+$/g, ''); return t === '' ? null : t; }
    if (Array.isArray(value)) return value.map(pplClean);
    if (isPlainObject(value)) { var out = {}; Object.keys(value).forEach(function (k) { out[k] = pplClean(value[k]); }); return out; }
    return value;
  }
  function pplBody(ctx) { return pplClean(isPlainObject(ctx.body) ? ctx.body : {}); }
  function pplQ(ctx, key) { var v = ctx.query.get(key); return v === null ? undefined : pplClean(v); }
  function pplIsInt(v) { return (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^[+-]?\d+$/.test(v)); }
  function pplIsBool(v) { return v === true || v === false || v === 0 || v === 1 || v === '0' || v === '1'; }
  function pplTrue(v) { return v === true || v === 1 || v === '1'; }
  function pplFail(errors) { return Object.keys(errors).length ? invalid(errors) : null; }
  // string rule chain: required|present|sometimes, nullable, string, max:N, regex:/\S/u, plain-text closure.
  function pplText(errors, body, field, opt) {
    var has = pplHas(body, field);
    var v = body[field];
    if (opt.required && (v === null || v === undefined)) { errors[field] = [pplMsg('required', field)]; return null; }
    if (opt.present && !has) { errors[field] = [pplMsg('present', field)]; return null; }
    if (!has) return undefined;
    if (v === null) { if (!opt.nullable) errors[field] = [pplMsg('string', field)]; return null; }
    if (typeof v !== 'string') { errors[field] = [pplMsg('string', field)]; return null; }
    if (opt.max && pplLen(v) > opt.max) { errors[field] = [pplMsg('maxString', field, opt.max)]; return null; }
    if (opt.nonBlank && !/\S/.test(v)) { errors[field] = [pplMsg('regex', field)]; return null; }
    if (opt.plain && pplNotPlain(v, opt.multiline)) { errors[field] = [opt.plain]; return null; }
    return v;
  }
  function pplInt(errors, body, field, opt) {
    var v = body[field];
    if (v === undefined || v === null) { if (opt.required) errors[field] = [pplMsg('required', field)]; return null; }
    if (!pplIsInt(v)) { errors[field] = [pplMsg('integer', field)]; return null; }
    var n = Number(v);
    if (opt.min !== undefined && n < opt.min) { errors[field] = [pplMsg('minNumeric', field, opt.min)]; return null; }
    if (opt.max !== undefined && n > opt.max) { errors[field] = [pplMsg('maxNumeric', field, opt.max)]; return null; }
    return n;
  }
  function pplBool(errors, body, field) {
    var v = body[field];
    if (v === undefined || v === null) { errors[field] = [pplMsg('required', field)]; return null; }
    if (!pplIsBool(v)) { errors[field] = [pplMsg('boolean', field)]; return null; }
    return pplTrue(v);
  }
  // strip_tags($v) !== $v or control characters (ParticipantProfileController.php:89-94, ProfileReportController.php:35).
  function pplNotPlain(v, multiline) {
    if (/<[a-zA-Z!\/?]/.test(v)) return true;
    return multiline ? /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/.test(v) : /[\x00-\x1F\x7F]/.test(v);
  }
  function pplQueryText(ctx, errors, field, max) {
    var v = pplQ(ctx, field);
    if (v === undefined || v === null) return v;
    if (pplLen(v) > max) { errors[field] = [pplMsg('maxString', field, max)]; return null; }
    return v;
  }
  function pplQueryPage(ctx, errors, max) {
    var v = pplQ(ctx, 'page');
    if (v === undefined) return 1;
    if (v === null || !pplIsInt(v)) { errors.page = [pplMsg('integer', 'page')]; return 1; }
    if (Number(v) < 1) { errors.page = [pplMsg('minNumeric', 'page', 1)]; return 1; }
    if (Number(v) > (max || 2147483647)) { errors.page = [pplMsg('maxNumeric', 'page', max || 2147483647)]; return 1; }
    return Number(v);
  }
  function pplQueryIn(ctx, errors, field, allowed, nullable) {
    var v = pplQ(ctx, field);
    if (v === undefined || (v === null && nullable)) return null;
    if (allowed.indexOf(v) < 0) { errors[field] = [pplMsg('in', field)]; return null; }
    return v;
  }

  /* ---------- Telegram contact (Support/OfferTelegramContact.php:16-35; stored as @username, see report) ---------- */
  function pplTelegramUser(contact) {
    if (typeof contact !== 'string') return null;
    var m = /^(?:(?:https?:\/\/)?(?:t|telegram)\.me\/([^/]+)\/?|@?([^/]+))$/i.exec(contact.trim());
    var name = m ? (m[1] || m[2]) : null;
    if (!name || !/^[a-z][a-z0-9_]{4,31}$/i.test(name) || /bot$/i.test(name)) return null;
    return name;
  }
  function pplTelegramHost(link) {
    var m = /^([a-z][a-z0-9+.-]*):\/\/([^\/?#:]+)/i.exec(String(link));
    if (/^tg:/i.test(String(link))) return true;
    return Boolean(m && /(?:^|\.)(?:t\.me|telegram\.me|telegram\.dog|telegram\.org)$/i.test(m[2].replace(/\.$/, '')));
  }

  /* ---------- synthetic people data ---------- */
  var pplLongWord = (function () { var s = ''; while (s.length < 120) s += 'Сверхдлиннаяпродуктоваягипотеза'; return s.slice(0, 120); })();
  function pplSeed(u, city, niche, profession, competencies, help, request, created, activity, score, extra) {
    var s = { u: u, city: city, niche: niche, profession: profession, competencies: competencies, help: help, request: request, created: created, activity: activity, score: score };
    if (extra) Object.keys(extra).forEach(function (k) { s[k] = extra[k]; });
    return s;
  }
  // Profiles per community (participant population). Users without a seed have no profile.
  var pplSeeds = {
    1: [
      pplSeed(2, 'Москва', 'B2B SaaS', 'Продакт-менеджер', ['CustDev', 'Онбординг', 'Аналитика'], 'Помогу спланировать интервью с клиентами и разобрать их результаты', 'Ищу основателя, который готов обсудить ценообразование подписки', 0.1, 0.2, 0.91,
        { photo: AVATAR, links: ['https://example.test/darya'], bio: 'Шесть лет делаю продукты для бизнеса.\nСейчас отвечаю за онбординг и исследования в команде из двенадцати человек.' }),
      pplSeed(3, 'Санкт-Петербург', 'EdTech', 'Основатель стартапа', ['Продажи', 'Фандрайзинг', 'Команда'], 'Расскажу, как мы нашли первых платящих клиентов без рекламного бюджета', 'Нужен совет по найму первого продакт-менеджера в команду', 2, 0.5, 0.84,
        { links: ['https://example.test/ivan-petrov', 'https://example.test/ivan-petrov/cases'] }),
      pplSeed(4, 'Казань', 'Маркетплейсы', 'Маркетолог', ['Перформанс-маркетинг', 'Юнит-экономика', 'Аналитика'], 'Помогу посчитать юнит-экономику рекламного канала', 'Ищу партнёра для совместного вебинара о запуске на маркетплейсах', 3, 1, 0.62),
      pplSeed(5, 'Екатеринбург', 'HR-tech', 'Дизайнер продукта', ['UX-исследования', 'Прототипирование', 'Онбординг'], 'Проведу экспресс-аудит интерфейса и подскажу, где теряются пользователи', 'Хочу найти команду, которой нужен дизайнер на исследовательский проект', 4, 1.5, 0.77),
      pplSeed(6, 'Новосибирск', 'Финтех', 'Аналитик', ['SQL', 'A/B-тесты', 'Аналитика'], 'Настрою продуктовые метрики и помогу спланировать эксперимент', 'Ищу продакта, с которым можно разобрать результаты A/B-теста', 5, 2, 0.55),
      pplSeed(7, 'Онлайн', 'Медиа', 'Руководитель направления', ['Контент-стратегия', 'Команда', 'Найм'], 'Поделюсь опытом построения редакции с нуля', 'Ищу людей, которые запускали платную рассылку', 6, 2.5, 0.5, { hidden: true }),
      pplSeed(8, 'Москва', 'Ритейл', 'Продакт-менеджер', ['Ценообразование', 'Аналитика', 'Переговоры'], 'Помогу подготовиться к переговорам с крупным клиентом', 'Хочу обсудить переход из офлайн-ритейла в цифровые продукты', 7, 3, 0.45, { invisible: true }),
      pplSeed(9, 'Санкт-Петербург', 'EdTech', 'Методолог онлайн-курсов', ['Методология', 'Онбординг', 'Контент-стратегия'], 'Помогу собрать программу курса и проверить её на первых студентах', 'Ищу эксперта по продажам образовательных продуктов компаниям', 8, 4, 0.71),
      pplSeed(13, 'Казань', 'B2B SaaS', 'Технический директор', ['Архитектура', 'Найм', 'Команда'], 'Разберу техническую часть MVP и помогу оценить сроки', 'Ищу продакта для совместного пет-проекта', 9, null, 0.48),
      pplSeed(14, 'Москва', 'Здоровье', 'Основатель стартапа', ['Фандрайзинг', 'Партнёрства', 'Продажи'], 'Расскажу, как готовить презентацию для первых инвесторов', 'Ищу специалиста по исследованию пользователей в медицине', 10, 5, 0.66),
      pplSeed(15, 'Екатеринбург', 'Логистика', 'Руководитель направления', ['Операционные процессы', 'Команда', 'Аналитика'], 'Помогу описать процессы и убрать лишние согласования', 'Хочу найти наставника по управлению продуктовым портфелем', 11, 6, 0.4),
      pplSeed(16, 'Онлайн', 'Креативные индустрии', 'Копирайтер', ['Тексты', 'Контент-стратегия', 'Позиционирование'], 'Перепишу текст лендинга так, чтобы ценность была понятна с первого экрана', 'Ищу продукт, которому нужен голос бренда', 12, 7, 0.58,
        { bio: 'Пишу для продуктовых команд восемь лет.\n\nЛюблю короткие тексты, которые объясняют сложное простыми словами.\nВ клубе помогаю с лендингами, письмами и описаниями тарифов.' }),
      pplSeed(17, 'Москва', 'Наука', 'Исследователь', ['Исследования', 'Аналитика', 'Статистика'], 'Помогу спланировать количественное исследование и посчитать выборку', pplLongWord, 13, 8, 0.35),
      pplSeed(18, 'Новосибирск', 'Агротех', 'Аналитик данных', ['Python', 'Аналитика', 'Визуализация'], 'Соберу дашборд по ключевым метрикам продукта', 'Ищу отраслевых экспертов для интервью о фермерских хозяйствах', 14, 9, 0.44),
      pplSeed(19, 'Казань', 'Финтех', 'Продакт-менеджер', ['Комплаенс', 'Аналитика', 'Онбординг'], 'Подскажу, как пройти требования регулятора без потери скорости', 'Ищу дизайнера для редизайна мобильного банка', 15, 10, 0.52),
      pplSeed(20, 'Санкт-Петербург', 'HR-tech', 'Рекрутер', ['Найм', 'Интервью', 'Команда'], 'Помогу составить профиль кандидата и воронку найма', 'Ищу стартапы, которым нужен первый сотрудник по персоналу', 16, 11, 0.6),
      pplSeed(21, 'Москва', 'Маркетплейсы', 'Основатель стартапа', ['Продажи', 'Партнёрства', 'Ценообразование'], 'Поделюсь шаблоном договора с поставщиком', 'Ищу маркетолога для запуска нового бренда', 17, 12, 0.73),
      pplSeed(22, 'Онлайн', 'Медиа', 'Продюсер', ['Видео', 'Контент-стратегия', 'Сообщества'], 'Помогу придумать формат видеоподкаста для продукта', 'Хочу собрать гостей для серии интервью о запусках', 18, 13, 0.38),
      pplSeed(23, 'Екатеринбург', 'Промышленность', 'Инженер', ['Автоматизация', 'Внедрение', 'Переговоры'], 'Расскажу, как продавать цифровые решения заводам', 'Ищу партнёра со знанием B2B-продаж', 19, 14, 0.3),
      pplSeed(24, 'Москва', 'Ритейл', 'Маркетолог', ['CRM-маркетинг', 'Удержание', 'Аналитика'], 'Настрою цепочку писем для возврата клиентов', 'Ищу коллег, которые запускали программу лояльности', 20, 15, 0.57),
      pplSeed(25, 'Санкт-Петербург', 'Игры', 'Геймдизайнер', ['Геймификация', 'Прототипирование', 'UX-исследования'], 'Добавлю игровые механики в онбординг вашего продукта', 'Ищу команду, которой интересна геймификация обучения', 21, null, 0.42),
      pplSeed(26, 'Казань', '', 'Преподаватель', [], 'Помогу подготовить выступление на конференции', '', 22, 16, 0.2),
      pplSeed(27, 'Новосибирск', 'Инструменты разработчиков', 'Разработчик', ['API', 'Документация', 'Сообщества'], 'Расскажу, как строить сообщество вокруг открытого проекта', 'Ищу продакта для инструмента командной разработки', 23, 17, 0.47)
    ],
    2: [
      pplSeed(31, 'Онлайн', 'Наставничество', 'Карьерный консультант', ['Карьера', 'Наставничество', 'Резюме'], 'Помогу подготовиться к собеседованию на позицию руководителя', 'Ищу наставников для программы стажировок', 1, 0.5, 0.8),
      pplSeed(32, 'Москва', 'Наставничество', 'HR-бизнес-партнёр', ['Оценка', 'Обратная связь', 'Команда'], 'Разберу систему оценки сотрудников и подскажу, что упростить', 'Ищу участников для пилота программы развития', 2, 1, 0.7),
      pplSeed(33, 'Казань', 'Карьера', 'Коуч', ['Коучинг', 'Цели', 'Наставничество'], 'Проведу пробную сессию по постановке целей', 'Хочу обменяться практиками с другими коучами', 3, 2, 0.65),
      pplSeed(34, 'Санкт-Петербург', 'Обучение', 'Методист', ['Программы обучения', 'Методология'], 'Помогу превратить личный опыт в учебную программу', 'Ищу экспертов для курса о наставничестве', 4, 3, 0.6),
      pplSeed(35, 'Екатеринбург', 'Карьера', 'Руководитель отдела', ['Управление', 'Делегирование'], 'Поделюсь опытом перехода из специалиста в руководители', 'Ищу собеседника для разговора о выгорании команды', 5, null, 0.55),
      pplSeed(37, 'Новосибирск', 'Наставничество', 'Предприниматель', ['Продажи'], 'Расскажу о первых продажах без команды', 'Ищу партнёра для совместных встреч', 7, 4, 0.4)
    ]
  };
  // Own club-1 profile when state.profile === null (default 100% profile, lifecycle.mjs:35-47).
  var pplOwnDefault = {
    display_name: 'Алексей Демо',
    biography: 'Автор клуба «Продуктовая стратегия». Десять лет запускаю продукты для бизнеса.\nВ клубе веду разборы и помогаю участникам находить первых клиентов.',
    city: 'Москва', niche: 'B2B SaaS', profession: 'Продуктовый стратег',
    competencies: ['Продуктовая стратегия', 'CustDev', 'Юнит-экономика'],
    help: 'Помогу разложить гипотезы роста и найти узкое место в воронке',
    request: 'Ищу дизайнера, чтобы вместе разобрать онбординг нового продукта',
    links: ['https://example.test/alexey-demo'], matching_visible: true, matching_hidden: false
  };
  /* CRM roster (author list). a7/a30 = actions in 7/30 days, last = event key (Crm.tsx eventNames),
   * steps = completed checklist keys (ParticipantAdmission::catalogue). */
  var pplRosterSeed = {
    1: {
      2: { status: 'active', granted: false, sub: 'active', a7: 5, a30: 18, last: 'feed_comment_created', lastDays: 0.2, welcome: true, steps: ['profile', 'introduction', 'networking'] },
      3: { status: 'active', granted: true, sub: null, a7: 1, a30: 6, last: 'event_rsvp_changed', lastDays: 2, welcome: true, steps: ['profile'] },
      29: { status: 'expired', granted: false, sub: 'expired', removedDays: 10, a7: 0, a30: 2, last: 'kb_opened', lastDays: 12, welcome: false, steps: [] }
    },
    2: {
      31: { status: 'active', sub: 'active', a7: 7, a30: 21, last: 'feed_post_created', lastDays: 0.3, welcome: true, steps: ['profile', 'introduction', 'networking', 'event_rsvp'] },
      32: { status: 'active', sub: 'active', a7: 3, a30: 9, last: 'kb_opened', lastDays: 1, welcome: true, steps: ['profile', 'introduction'] },
      33: { status: 'past_due', sub: 'past_due', a7: 2, a30: 5, last: 'event_rsvp_changed', lastDays: 3, welcome: true, steps: ['profile'] },
      34: { status: 'active', sub: 'canceled_paid_through', a7: 0, a30: 4, last: 'offer_viewed', lastDays: 9, welcome: true, steps: ['profile'] },
      35: { status: 'active', granted: true, sub: null, a7: 1, a30: 3, last: 'profile_saved', lastDays: 5, welcome: false, steps: [] },
      36: { status: 'expired', sub: 'expired', a7: 0, a30: 0, last: null, lastDays: null, welcome: false, steps: [] },
      37: { status: 'banned', sub: 'canceled', block: { reason: 'Повторяющиеся рекламные сообщения в ленте', previous_status: 'active' }, a7: 0, a30: 1, last: 'feed_comment_created', lastDays: 20, welcome: true, steps: ['profile'] },
      38: { status: 'expired', sub: null, removedDays: 30, a7: 0, a30: 0, last: null, lastDays: null, welcome: false, steps: [] }
    }
  };
  var pplStatuses = ['applied', 'interview', 'approved', 'invited', 'active', 'past_due', 'expired', 'banned']; // ParticipantMembership.php:9
  var pplActions = ['grant', 'revoke', 'restore', 'block', 'unblock', 'remove']; // CommunityCrm.php:15
  var pplChecklist = [
    { key: 'profile', label: 'Заполнить профиль', available: true },
    { key: 'introduction', label: 'Представиться в сообществе', available: true },
    { key: 'networking', label: 'Найти полезное знакомство', available: true },
    { key: 'event_rsvp', label: 'Записаться на событие', available: true }
  ];
  // Members who already liked user 12 in the swipe deck (a like back creates a mutual match).
  var pplLikesMe = { 1: [6, 21], 2: [] };
  // Incoming direct requests to user 12 (ids 10/11: feed-matches.mjs:49-51 writes state.responses by these ids).
  var pplIncomingSeed = { 1: [{ id: 10, sender: 5, days: 2 }, { id: 11, sender: 14, days: 1 }], 2: [] };
  var pplStarter = 'Здравствуйте! Рады знакомству в нашем сообществе. Предлагаю обсудить, чем мы можем быть полезны друг другу.';
  var pplValueOptions = [['materials', 'Материалы'], ['people-and-networking', 'Люди и нетворкинг'], ['access-to-author', 'Доступ к автору'], ['events', 'События']];
  var pplValueSeed = { 1: { paid: 6, counts: { materials: 1, 'people-and-networking': 2, 'access-to-author': 1 } }, 2: { paid: 0, counts: {} } };
  var pplCohortSeed = {
    1: {
      1: { name: 'Поток Запуск 2026', description: 'Участники весеннего запуска: разборы гипотез и еженедельные созвоны.' },
      2: { name: 'Группа для участников, которые проходят программу «От идеи до первых платящих клиентов» в своём темпе', description: 'Пока без участников.\nДобавьте тех, кто готов пройти программу самостоятельно.\nДоступ к материалам откроется после добавления.' },
      3: { name: 'Мастермайнд основателей', description: 'Небольшая группа для разборов стратегии раз в две недели.' }
    },
    2: {
      4: { name: 'Клуб наставников', description: 'Наставники программы стажировок.' },
      5: { name: 'Новички весны', description: '' }
    }
  };
  var pplVideoMemory = {}; // uploaded profile videos (blob: URLs die on reload, so never persisted)

  /* ---------- state defaults (keys owned by this module) ---------- */
  registerModule('ppl', function () {
    return {
      groups: {
        1: [
          { id: 1, community_id: 1, name: pplCohortSeed[1][1].name, description: pplCohortSeed[1][1].description, members: [2, 3, 12] },
          { id: 2, community_id: 1, name: pplCohortSeed[1][2].name, description: pplCohortSeed[1][2].description, members: [] },
          { id: 3, community_id: 1, name: pplCohortSeed[1][3].name, description: pplCohortSeed[1][3].description, members: [2, 6, 15] }
        ],
        2: [
          { id: 4, community_id: 2, name: pplCohortSeed[2][4].name, description: pplCohortSeed[2][4].description, members: [31, 33, 35] },
          { id: 5, community_id: 2, name: pplCohortSeed[2][5].name, description: pplCohortSeed[2][5].description, members: [] }
        ]
      },
      profile: null,
      responses: {},
      profileOverrides: { photo_url: null, telegram_contact: null, telegram_resolved: false },
      matches: { 1: { decisions: {}, list: [], viewed: [] }, 2: { decisions: {}, list: [], viewed: [] } },
      directRequests: { 1: [], 2: [] },
      introductions: {
        1: [
          { id: 1, source: 'author', recipient_id: 12, target_id: 9, status: 'pending', created_at: pplAgo(1),
            title: 'Нина поможет собрать программу для нового курса', reason: 'Вы ищете дизайнера для онбординга, а Нина три года собирает обучающие программы и проверяет их на первых студентах.', starter: 'Нина, здравствуйте! Хочу показать вам онбординг нового продукта и услышать взгляд методолога.' },
          { id: 2, source: 'automatic', recipient_id: 12, target_id: 13, status: 'pending', created_at: pplAgo(0.5),
            title: 'Общий интерес: B2B SaaS', reason: 'У вас похожая ниша и пересекаются запросы.\nРоман ищет продакта для пет-проекта, а вы помогаете с гипотезами роста.', starter: pplStarter },
          { id: 3, source: 'author', recipient_id: 2, target_id: 3, status: 'like', created_at: pplAgo(6),
            title: 'Дарья и Иван: интервью с клиентами для образовательного стартапа, первые платящие компании и найм продакт-менеджера', reason: 'Иван ищет первого продакт-менеджера.\nДарья проводит интервью с клиентами каждую неделю и может подсказать, на что смотреть при найме.', starter: 'Иван, привет! Дарья готова рассказать, как она выстраивает интервью с клиентами.' }
        ],
        2: [
          { id: 4, source: 'author', recipient_id: 31, target_id: 33, status: 'pending', created_at: pplAgo(2),
            title: 'Обмен практиками наставничества', reason: 'Оба ведёте стажёров и ищете новые форматы встреч.', starter: 'Здравствуйте! Давайте сравним, как вы проводите первые встречи со стажёрами.' }
        ]
      },
      profileReports: {
        1: [{ id: 1, community_id: 1, reporter_id: 4, target_user_id: 8, text: 'В профиле указана ссылка на сторонний платный курс вместо рассказа о работе участника.', processed_at: null, processed_by: null, created_at: pplAgo(1), updated_at: pplAgo(1) }],
        2: []
      },
      crmNotes: {
        1: {
          members: {},
          results: [
            { id: 2, user_id: 2, helper_id: null, outcome: 'outside', reason: 'Запрос решился через коллег вне клуба.', revision: 2, owner_confirmed_revision: null, helper_confirmed_revision: null, created_at: pplAgo(3) },
            { id: 1, user_id: 3, helper_id: 2, outcome: 'thanks', reason: 'Дарья помогла подготовить сценарий интервью, и Иван провёл пять встреч с клиентами.', revision: 1, owner_confirmed_revision: 1, helper_confirmed_revision: null, created_at: pplAgo(6) }
          ]
        },
        2: { members: {}, results: [] }
      },
      memberMaterialAccess: { 1: { 3: [9] }, 2: {} }
    };
  });

  /* ---------- profiles ---------- */
  function pplOverrides(state) { return isPlainObject(state.profileOverrides) ? state.profileOverrides : {}; }
  function pplOwnRecord(state) {
    var p = state.profile;
    if (p === false) return null; // documented extension: no own profile («missing» states)
    if (!isPlainObject(p)) return clone(pplOwnDefault);
    var str = function (v) { return typeof v === 'string' ? v : ''; };
    var arr = function (v) { return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string'; }) : []; };
    return { display_name: str(p.display_name), biography: str(p.biography), city: str(p.city), niche: str(p.niche), profession: str(p.profession), competencies: arr(p.competencies), help: str(p.help), request: str(p.request), links: arr(p.links), matching_visible: p.matching_visible !== false, matching_hidden: p.matching_hidden === true };
  }
  function pplOwnProfile(state) {
    var r = pplOwnRecord(state);
    if (!r) return null;
    var o = pplOverrides(state);
    r.user_id = CURRENT_USER_ID; r.community_id = 1;
    r.photo_url = typeof o.photo_url === 'string' ? o.photo_url : null;
    r.created_at = pplAgo(30); r.activity = 0; r.score = null;
    r.telegram = typeof o.telegram_contact === 'string' ? o.telegram_contact : null;
    r.telegram_resolved = o.telegram_resolved === true;
    return r;
  }
  function pplFromSeed(cid, s) {
    var u = userById(s.u);
    return {
      user_id: s.u, community_id: Number(cid), display_name: u.name, biography: s.bio || '', city: s.city, niche: s.niche, profession: s.profession,
      competencies: s.competencies.slice(), help: s.help, request: s.request, links: (s.links || []).slice(),
      matching_visible: !s.invisible, matching_hidden: Boolean(s.hidden), photo_url: s.photo || null,
      created_at: pplAgo(s.created), activity: s.activity, score: s.score, telegram: null, telegram_resolved: false
    };
  }
  // Every stored profile of the community (visible or not), keyed by user id.
  function pplProfileMap(state, cid) {
    cid = Number(cid);
    var map = {};
    (pplSeeds[cid] || []).forEach(function (s) { if (isMember(cid, s.u)) map[s.u] = pplFromSeed(cid, s); });
    if (cid === 1 && isMember(1, CURRENT_USER_ID)) { var own = pplOwnProfile(state); if (own) map[CURRENT_USER_ID] = own; }
    return map;
  }
  function pplProfile(state, cid, uid) { return pplProfileMap(state, cid)[Number(uid)] || null; }
  // ParticipantProfile::scopeVisibleInCommunity (ParticipantProfile.php:28-37): profile + entitled membership.
  function pplVisibleList(state, cid) {
    var map = pplProfileMap(state, cid);
    return Object.keys(map).map(Number).sort(function (a, b) { return a - b; })
      .filter(function (uid) { return pplEntitled(state, cid, uid); }).map(function (uid) { return map[uid]; });
  }
  function pplVisible(state, cid, uid) {
    var p = pplProfile(state, cid, uid);
    return p && pplEntitled(state, cid, uid) ? p : null;
  }
  function pplMatchingOn(p) { return Boolean(p && p.matching_visible && !p.matching_hidden); } // ParticipantProfile.php:23-26
  function pplLinks(p) { return p.telegram_resolved ? p.links.filter(function (l) { return pplTelegramUser(l) === null; }) : p.links.slice(); } // matchLinks()
  // ParticipantProfile::publicData (ParticipantProfile.php:39-51); photo_url is a data: URI, never an /api URL.
  function pplPublic(p, includeTelegram) {
    return {
      user_id: p.user_id, community_id: p.community_id, display_name: p.display_name, biography: p.biography, city: p.city, niche: p.niche,
      profession: p.profession, competencies: p.competencies.slice(), help: p.help, request: p.request,
      links: includeTelegram ? p.links.slice() : p.links.filter(function (l) { return !pplTelegramHost(l); }),
      matching_visible: p.matching_visible, matching_hidden: p.matching_hidden, photo_url: p.photo_url
    };
  }
  // ParticipantProfile::ownerData (ParticipantProfile.php:100-118).
  function pplOwner(p) {
    var links = pplLinks(p);
    var indices = [];
    links.forEach(function (l, i) { if (pplTelegramUser(l) !== null) indices.push(i); });
    var review = !p.telegram_resolved && indices.length > 0;
    var out = pplPublic(p, true);
    out.links = links;
    out.offer_telegram_contact = null;
    out.catalog_telegram_link_index = indices.length ? indices[0] : null;
    out.legacy_telegram_link_indices = indices;
    out.telegram_contact = review ? null : pplMatchingTelegram(p);
    out.telegram_legacy_review = review;
    return out;
  }
  function pplMatchingTelegram(p) {
    if (p.telegram_resolved) return p.telegram ? '@' + p.telegram : null;
    for (var i = 0; i < p.links.length; i++) { var name = pplTelegramUser(p.links[i]); if (name) return '@' + name; }
    return null;
  }
  function pplRevision(p) { return p ? pplHash(JSON.stringify([p.display_name, p.biography, p.city, p.niche, p.profession, p.competencies, p.help, p.request, p.links, p.matching_visible, p.matching_hidden, p.photo_url, p.telegram])) : null; }
  function pplSuggestions(state, cid) {
    var s = (typeof settingsFor === 'function' ? settingsFor(state, cid) : null);
    var list = s && Array.isArray(s.competency_suggestions) ? s.competency_suggestions : [];
    return list.map(function (t) { return typeof t === 'string' ? t : (t && typeof t.name === 'string' ? t.name : ''); }).filter(Boolean);
  }

  /* ---------- memberships and entitlement ---------- */
  function pplNotes(state, cid) {
    if (!isPlainObject(state.crmNotes)) state.crmNotes = {};
    var n = state.crmNotes[cid];
    if (!isPlainObject(n)) n = state.crmNotes[cid] = {};
    if (!isPlainObject(n.members)) n.members = {};
    if (!Array.isArray(n.results)) n.results = [];
    return n;
  }
  // Membership row of the participant population (05-data memberIds) with CRM overrides from crmNotes.
  function pplMember(state, cid, uid) {
    cid = Number(cid); uid = Number(uid);
    if (!isMember(cid, uid)) return null;
    var seed = (pplRosterSeed[cid] || {})[uid];
    var m = seed ? clone(seed) : { status: 'active', granted: false, sub: uid === CURRENT_USER_ID ? null : 'active', a7: 0, a30: 0, last: null, lastDays: null, welcome: true, steps: [] };
    var o = pplNotes(state, cid).members[uid] || {};
    return {
      user_id: uid,
      status: pplHas(o, 'status') ? o.status : m.status,
      manual_granted: pplHas(o, 'manual_granted') ? Boolean(o.manual_granted) : Boolean(m.granted),
      manual_revoked: pplHas(o, 'manual_revoked') ? Boolean(o.manual_revoked) : Boolean(m.revoked),
      removed_at: pplHas(o, 'removed_at') ? o.removed_at : (m.removedDays !== undefined ? pplAgo(m.removedDays) : null),
      block: pplHas(o, 'block') ? o.block : (m.block || null),
      sub: m.sub || null, a7: m.a7 || 0, a30: m.a30 || 0, last: m.last || null,
      last_at: m.lastDays === null || m.lastDays === undefined ? null : pplAgo(m.lastDays),
      welcome: Boolean(m.welcome), steps: m.steps || []
    };
  }
  function pplIsAuthor(cid, uid) { var c = communityById(cid); return Boolean(c && c.author_id === Number(uid)); }
  function pplAccessMode(state, cid) {
    var a = (typeof accessFor === 'function' ? accessFor(state, cid) : null);
    var mode = a && typeof a.mode === 'string' ? a.mode : (Number(cid) === 1 ? state.accessMode : null);
    return mode === 'paid' ? 'paid' : 'free';
  }
  // ParticipantMembership::entitlementQuery (ParticipantMembership.php:39-55).
  function pplEntitledMember(state, cid, m) {
    if (!m || m.removed_at || m.manual_revoked || m.status === 'banned') return false;
    if (m.manual_granted || pplIsAuthor(cid, m.user_id)) return true;
    if (m.status === 'active' && pplAccessMode(state, cid) !== 'paid') return true;
    return m.sub === 'active' || m.sub === 'canceled_paid_through' || m.sub === 'past_due';
  }
  function pplEntitled(state, cid, uid) { return pplEntitledMember(state, cid, pplMember(state, cid, uid)); }
  // CommunityCrm::query (CommunityCrm.php:38-46): every participant membership of the community (the author's own
  // row included); seeded rows above only add statuses/activity. Removed rows are filtered by the callers.
  function pplRosterIds(cid) { return memberIds(cid); }
  function pplInRoster(cid, uid) { return pplRosterIds(cid).indexOf(Number(uid)) >= 0; }

  /* ---------- networking (Actions/PrivateNetworking.php) ---------- */
  function pplNet(state, cid) {
    if (!isPlainObject(state.matches)) state.matches = {};
    var n = state.matches[cid];
    if (!isPlainObject(n)) n = state.matches[cid] = {};
    if (!isPlainObject(n.decisions)) n.decisions = {};
    if (!Array.isArray(n.list)) n.list = [];
    if (!Array.isArray(n.viewed)) n.viewed = [];
    return n;
  }
  function pplEligible(state, cid, uid) { return pplMatchingOn(pplVisible(state, cid, uid)); } // :14-18
  function pplDirectEligible(state, cid, uid) { return Boolean(pplVisible(state, cid, uid)); } // :40-45
  function pplRequests(state, cid) {
    var responses = isPlainObject(state.responses) ? state.responses : {};
    var list = (pplIncomingSeed[Number(cid)] || []).map(function (r) {
      var answer = responses[r.id];
      return { id: r.id, sender_id: r.sender, recipient_id: CURRENT_USER_ID, status: answer === 'accept' ? 'accepted' : answer === 'decline' ? 'declined' : 'pending', created_at: pplAgo(r.days), seeded: true };
    });
    var own = isPlainObject(state.directRequests) && Array.isArray(state.directRequests[cid]) ? state.directRequests[cid] : [];
    own.forEach(function (r) { if (isPlainObject(r)) list.push({ id: Number(r.id), sender_id: CURRENT_USER_ID, recipient_id: Number(r.recipient_id), status: r.status || 'pending', created_at: r.created_at || null }); });
    return list;
  }
  function pplRequestWith(state, cid, uid) {
    return pplRequests(state, cid).filter(function (r) { return (r.sender_id === uid && r.recipient_id === CURRENT_USER_ID) || (r.sender_id === CURRENT_USER_ID && r.recipient_id === uid); })[0] || null;
  }
  // Stored swipe matches plus direct matches created by accepting a seeded request (respondDirect :113-145).
  function pplMatchList(state, cid) {
    var list = pplNet(state, cid).list.filter(isPlainObject).map(function (m) { return { id: Number(m.id), user_id: Number(m.user_id), direct_approved: Boolean(m.direct_approved), created_at: m.created_at || null }; });
    pplRequests(state, cid).forEach(function (r) {
      if (!r.seeded || r.status !== 'accepted') return;
      var existing = list.filter(function (m) { return m.user_id === r.sender_id; })[0];
      if (existing) existing.direct_approved = true;
      else list.push({ id: 9000 + r.id, user_id: r.sender_id, direct_approved: true, created_at: new Date(Date.parse(r.created_at) + 3600000).toISOString() });
    });
    return list;
  }
  function pplMatchWith(state, cid, uid) { return pplMatchList(state, cid).filter(function (m) { return m.user_id === Number(uid); })[0] || null; }
  // visibleMatchesQuery :270-293 / visibleMatch :245-258.
  function pplMatchVisible(state, cid, m) {
    var p = pplVisible(state, cid, m.user_id);
    if (!p) return false;
    if (m.direct_approved) return pplDirectEligible(state, cid, CURRENT_USER_ID);
    return pplEligible(state, cid, CURRENT_USER_ID) && pplMatchingOn(p);
  }
  function pplVisibleMatches(state, cid) {
    return pplMatchList(state, cid).filter(function (m) { return pplMatchVisible(state, cid, m); })
      .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id; });
  }
  function pplNetState(state, cid, uid) { // state() :176-185
    var eligible = uid !== CURRENT_USER_ID && pplEligible(state, cid, CURRENT_USER_ID) && pplEligible(state, cid, uid);
    var m = eligible ? pplMatchWith(state, cid, uid) : null;
    return { decision: eligible ? (pplNet(state, cid).decisions[uid] || null) : null, match_id: m ? m.id : null, eligible: eligible };
  }
  function pplDirectData(eligible, request, matchId) { // directData :68-87
    var out = { directRequestStatus: null, directRequestId: null, directMatchId: null };
    if (!eligible) return out;
    if (request && request.status === 'pending') {
      var outgoing = request.sender_id === CURRENT_USER_ID;
      out.directRequestStatus = outgoing ? 'outgoing_pending' : 'incoming_pending';
      out.directRequestId = outgoing ? null : request.id;
    } else if (matchId !== null && matchId !== undefined) {
      out.directRequestStatus = 'matched'; out.directMatchId = matchId;
    } else if (!request || request.status === 'declined') {
      out.directRequestStatus = request ? 'declined' : 'available';
    }
    return out;
  }
  function pplDirectState(state, cid, uid) { // directState :53-66
    if (uid === CURRENT_USER_ID || !pplDirectEligible(state, cid, CURRENT_USER_ID) || !pplDirectEligible(state, cid, uid)) return pplDirectData(false);
    var r = pplRequestWith(state, cid, uid);
    var m = r && r.status === 'pending' ? null : pplMatchWith(state, cid, uid);
    var matchId = m && (m.direct_approved || (pplEligible(state, cid, CURRENT_USER_ID) && pplEligible(state, cid, uid))) ? m.id : null;
    return pplDirectData(true, r, matchId);
  }
  function pplMemberState(state, cid, p) { // memberState :187-196 (synthetic profiles publish no Telegram)
    var s = pplNetState(state, cid, p.user_id);
    var d = pplDirectState(state, cid, p.user_id);
    if (s.match_id !== null || d.directMatchId !== null) s.telegram_url = null;
    return { networking: s, directRequestStatus: d.directRequestStatus, directRequestId: d.directRequestId, directMatchId: d.directMatchId };
  }
  function pplDecide(state, cid, target, decision) { // decide :201-237
    var net = pplNet(state, cid);
    net.decisions[target] = decision;
    var match = pplMatchWith(state, cid, target);
    if (!match && decision === 'like' && (pplLikesMe[Number(cid)] || []).indexOf(target) >= 0) {
      match = { id: nextId(state, 'networkingMatch'), user_id: target, direct_approved: false, created_at: new Date(now()).toISOString() };
      net.list.push(match);
    }
    return { decision: decision, match_id: match ? match.id : null };
  }

  /* ---------- exported helpers ---------- */
  /** cohortsFor(state, cid) -> [{id, community_id, name, description, members:number[], member_count}]
   *  Normalised state.groups[cid] (missing fields filled from defaults), server order: id DESC. */
  function cohortsFor(state, cid) {
    cid = Number(cid);
    var list = isPlainObject(state.groups) && Array.isArray(state.groups[cid]) ? state.groups[cid] : [];
    return list.filter(function (g) { return isPlainObject(g) && pplId(g.id) !== null; }).map(function (g) {
      var seed = (pplCohortSeed[cid] || {})[Number(g.id)] || {};
      var members = Array.isArray(g.members) ? g.members.map(Number).filter(function (u, i, a) { return u > 0 && a.indexOf(u) === i; }) : [];
      return { id: Number(g.id), community_id: cid, name: typeof g.name === 'string' && g.name ? g.name : (seed.name || 'Группа №' + g.id), description: typeof g.description === 'string' ? g.description : (seed.description || ''), members: members, member_count: members.length };
    }).sort(function (a, b) { return b.id - a.id; });
  }
  /** isInCohort(state, cid, cohortId, uid) -> boolean: uid is listed in group cohortId of community cid. */
  function isInCohort(state, cid, cohortId, uid) {
    var g = cohortsFor(state, cid).filter(function (x) { return x.id === Number(cohortId); })[0];
    return Boolean(g && g.members.indexOf(Number(uid)) >= 0);
  }
  /** ownProfileFor(state[, cid]) -> ParticipantProfile owner view of user 12 in club 1 (ownerData: public fields + links,
   *  telegram_contact, catalog_telegram_link_index, legacy_telegram_link_indices, telegram_legacy_review) or null.
   *  With a cid other than 1 it returns null (user 12 has no profile in community 2). */
  function ownProfileFor(state, cid) {
    if (cid !== undefined && cid !== null && Number(cid) !== 1) return null;
    var p = pplOwnProfile(state); return p ? pplOwner(p) : null;
  }
  /** memberCardsFor(state, cid) -> ParticipantProfile[] (publicData) of visible members except user 12, ordered by user_id. */
  function memberCardsFor(state, cid) {
    return pplVisibleList(state, cid).filter(function (p) { return p.user_id !== CURRENT_USER_ID; }).map(function (p) { return pplPublic(p); });
  }
  /** pplApplyActivationProfile(state, fields) -> void. ParticipantActivation::save fills the club-1 profile from the
   *  validated activation questionnaire (ParticipantActivation.php:75-79, GuestOnboarding::fillProfile): display_name, city,
   *  niche, profession, competencies, help, request; telegram_username becomes the Telegram contact. The caller saves state. */
  function pplApplyActivationProfile(state, fields) {
    if (!isPlainObject(fields)) return;
    var next = pplOwnRecord(state) || { display_name: '', biography: '', city: '', niche: '', profession: '', competencies: [], help: '', request: '', links: [], matching_visible: true, matching_hidden: false };
    ['display_name', 'city', 'niche', 'profession', 'help', 'request'].forEach(function (k) { if (typeof fields[k] === 'string') next[k] = fields[k]; });
    if (Array.isArray(fields.competencies)) next.competencies = fields.competencies.filter(function (t) { return typeof t === 'string'; });
    if (typeof fields.telegram_username === 'string' && fields.telegram_username) {
      var o = isPlainObject(state.profileOverrides) ? state.profileOverrides : (state.profileOverrides = {});
      o.telegram_contact = pplTelegramUser(fields.telegram_username) || fields.telegram_username.replace(/^@/, ''); o.telegram_resolved = true;
    }
    state.profile = next;
  }
  /** pplRosterTotal(state, cid) -> number: CRM «Все» total (non-removed roster rows) for A/analytics members.total. */
  function pplRosterTotal(state, cid) { return pplRosterIds(cid).filter(function (uid) { return !pplMember(state, cid, uid).removed_at; }).length; }
  // CommunityAnalyticsController members.active — the CRM «Активные» filter (status = active, not removed).
  function pplActiveTotal(state, cid) { return pplRosterIds(cid).filter(function (uid) { var r = pplCrmRow(state, cid, uid); return !r.removed && r.status === 'active'; }).length; }

  /* ---------- participant: catalog and member page (ParticipantProfileController.php:252-373) ---------- */
  on('GET', '/participant/communities/:cid/members', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var errors = {};
    var q = pplQueryText(ctx, errors, 'q', 100), city = pplQueryText(ctx, errors, 'city', 100), niche = pplQueryText(ctx, errors, 'niche', 100), competency = pplQueryText(ctx, errors, 'competency', 60);
    var page = pplQueryPage(ctx, errors);
    var mode = pplQueryIn(ctx, errors, 'mode', ['catalog', 'swipe', 'ai'], false);
    var bad = pplFail(errors); if (bad) return bad;
    var state = ctx.state;
    var visible = pplVisibleList(state, cid);
    var options = { city: {}, niche: {}, competency: {} };
    pplSuggestions(state, cid).forEach(function (t) { var k = pplLower(t); if (!pplHas(options.competency, k)) options.competency[k] = t; });
    visible.forEach(function (p) {
      ['city', 'niche'].forEach(function (f) { var v = String(p[f] || ''); if (v.trim() !== '' && !pplHas(options[f], pplLower(v))) options[f][pplLower(v)] = v; });
      p.competencies.forEach(function (t) { var k = pplLower(t); if (!pplHas(options.competency, k)) options.competency[k] = t; });
    });
    Object.keys(options).forEach(function (f) { var o = options[f]; options[f] = Object.keys(o).sort().map(function (k) { return o[k]; }); });
    var decisions = pplNet(state, cid).decisions;
    var rows = visible.filter(function (p) { return p.user_id !== CURRENT_USER_ID; });
    if (mode === 'swipe') rows = rows.filter(function (p) { return pplMatchingOn(p) && !decisions[p.user_id]; });
    if (city) rows = rows.filter(function (p) { return pplLower(p.city) === pplLower(city); });
    if (niche) rows = rows.filter(function (p) { return pplLower(p.niche) === pplLower(niche); });
    if (competency) rows = rows.filter(function (p) { return p.competencies.some(function (t) { return pplLower(t) === pplLower(competency); }); });
    if (q) rows = rows.filter(function (p) { return pplContains(p.display_name, q) || pplContains(p.help, q) || pplContains(p.request, q); });
    var catalogLike = mode === null || mode === 'catalog';
    var directoryMatch = {};
    if (catalogLike) pplVisibleMatches(state, cid).forEach(function (m) { if (!pplHas(directoryMatch, m.user_id)) directoryMatch[m.user_id] = m.id; });
    var activity = function (p) { return p.activity === null || p.activity === undefined ? null : now() - p.activity * DAY; };
    rows.sort(function (a, b) {
      if (catalogLike) { var ma = pplHas(directoryMatch, a.user_id) ? 1 : 0, mb = pplHas(directoryMatch, b.user_id) ? 1 : 0; if (ma !== mb) return ma - mb; }
      if (mode === 'swipe' && a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
      var x = activity(a), y = activity(b);
      if (x !== y) { if (x === null) return 1; if (y === null) return -1; return y - x; }
      return a.user_id - b.user_id;
    });
    var result = pplPage(rows, page, 20);
    var canChoose = mode === 'catalog' && pplEligible(state, cid, CURRENT_USER_ID);
    var actorDirect = pplDirectEligible(state, cid, CURRENT_USER_ID);
    result.data = result.data.map(function (p) {
      var row = pplPublic(p);
      var st = null;
      if (canChoose && pplMatchingOn(p)) st = { decision: decisions[p.user_id] || null, match_id: null, eligible: true };
      if (mode === 'catalog' && pplHas(directoryMatch, p.user_id)) {
        st = st || { decision: null, eligible: false };
        st.match_id = directoryMatch[p.user_id]; st.telegram_url = null;
      }
      if (st) row.networking = st;
      if (mode === 'catalog') {
        var d = actorDirect ? pplDirectData(true, pplRequestWith(state, cid, p.user_id), pplHas(directoryMatch, p.user_id) ? directoryMatch[p.user_id] : null) : pplDirectData(false);
        row.directRequestStatus = d.directRequestStatus; row.directRequestId = d.directRequestId; row.directMatchId = d.directMatchId;
      }
      return row;
    });
    result.filter_options = options;
    return ok(result);
  });
  on('GET', '/participant/communities/:cid/members/:uid', function (ctx) {
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var p = pplVisible(ctx.state, cid, uid); if (!p) return notFound(); // :366 firstOrFail
    return ok(Object.assign({ profile: pplPublic(p) }, pplMemberState(ctx.state, cid, p)));
  });
  // ProfileReportController.php:30-48 — 201 {id, status:'submitted'}.
  on('POST', '/participant/communities/:cid/members/:uid/reports', function (ctx) {
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (Object.keys(ctx.body || {}).some(function (k) { return k !== 'text'; })) return fail(422, 'Передайте только текст жалобы.');
    var body = pplBody(ctx), errors = {};
    var text = pplText(errors, body, 'text', { required: true, max: 2000, plain: 'Используйте обычный текст.', multiline: true });
    var bad = pplFail(errors); if (bad) return bad;
    if (!userById(uid) || !pplVisible(ctx.state, cid, uid)) return notFound();
    // 20-feed owns the author moderation queue (§3.24 routes registered there win); write into it when present.
    if (typeof feedAddProfileReport === 'function') {
      var res = feedAddProfileReport(ctx.state, cid, CURRENT_USER_ID, uid, text);
      ctx.save();
      return created({ id: res.id, status: 'submitted' });
    }
    var list = communityMap(ctx.state, 'profileReports', cid);
    var id = nextId(ctx.state, 'profileReport');
    var at = new Date(now()).toISOString();
    list.push({ id: id, community_id: cid, reporter_id: CURRENT_USER_ID, target_user_id: uid, text: text, processed_at: null, processed_by: null, created_at: at, updated_at: at });
    ctx.save();
    return created({ id: id, status: 'submitted' });
  });
  // ProfileVideoController.php:12-17 / ProfileVideos.php:22-27 (url is a blob:/data: reference, never /api).
  on('GET', '/participant/communities/:cid/members/:uid/video', function (ctx) {
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (uid !== CURRENT_USER_ID && !pplVisible(ctx.state, cid, uid)) return notFound();
    return ok({ video: pplVideoMemory[cid + ':' + uid] || null });
  });

  /* ---------- participant: own profile (ParticipantProfileController.php:43-245) ---------- */
  on('GET', '/participant/communities/:cid/profile', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var tags = {};
    pplSuggestions(ctx.state, cid).forEach(function (t) { if (!pplHas(tags, pplLower(t))) tags[pplLower(t)] = t; });
    pplVisibleList(ctx.state, cid).forEach(function (p) { p.competencies.forEach(function (t) { if (!pplHas(tags, pplLower(t))) tags[pplLower(t)] = t; }); });
    var own = pplProfile(ctx.state, cid, CURRENT_USER_ID);
    return ok({ profile: own ? pplOwner(own) : null, profile_revision: pplRevision(own), competencies: Object.keys(tags).sort().map(function (k) { return tags[k]; }) });
  });
  // validated() :77-161 + update() :163-226.
  on('PUT', '/participant/communities/:cid/profile', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var raw = isPlainObject(ctx.body) ? ctx.body : {};
    var allowed = ['display_name', 'biography', 'city', 'niche', 'profession', 'competencies', 'help', 'request', 'links', 'matching_visible', 'matching_hidden', 'offer_telegram_contact', 'catalog_telegram', 'telegram_contact', 'profile_import', 'profile_revision'];
    var body = pplBody(ctx), errors = {};
    if (pplHas(body, 'profile_import') && !isPlainObject(body.profile_import)) return invalid({ profile_import: [pplMsg(body.profile_import === null ? 'required' : 'array', 'profile_import')] }); // ProfileReuse.php:16-20
    if (Object.keys(raw).some(function (k) { return allowed.indexOf(k) < 0; })) return invalid({ profile: ['Передайте только поля профиля.'] });
    var plain = 'Используйте обычный текст без HTML и управляющих символов.';
    var linkMessage = 'Укажите веб-адрес без логина и пароля, например example.com/contact.';
    if (Array.isArray(body.links)) body.links = body.links.map(function (v) { return typeof v === 'string' && /^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+(?::[0-9]+)?(?:[/?#]|$)/u.test(v) ? 'https://' + v : v; }); // UserEnteredUrl
    if (pplHas(body, 'catalog_telegram')) {
      var catalog = pplText(errors, body, 'catalog_telegram', { nullable: true, max: 100 });
      if (pplFail(errors)) return invalid(errors);
      if (catalog) {
        var cname = pplTelegramUser(catalog);
        if (!cname) return invalid({ catalog_telegram: ['Укажите имя пользователя Telegram или ссылку на его профиль: @username или t' + '.me/username.'] });
        if (Array.isArray(body.links)) body.links.unshift('https://' + 't' + '.me/' + cname);
      }
    }
    var data = {};
    data.display_name = pplText(errors, body, 'display_name', { required: true, max: 120, plain: plain });
    ['biography'].forEach(function (f) { var v = pplText(errors, body, f, { nullable: true, max: 2000, plain: plain, multiline: true }); if (v !== undefined) data[f] = v; });
    data.city = pplText(errors, body, 'city', { present: true, nullable: true, max: 100, plain: plain });
    data.niche = pplText(errors, body, 'niche', { present: true, nullable: true, max: 100, plain: plain });
    var profession = pplText(errors, body, 'profession', { nullable: true, max: 100, plain: plain });
    if (profession !== undefined) data.profession = profession;
    data.help = pplText(errors, body, 'help', { present: true, nullable: true, max: 200, plain: plain, multiline: true });
    data.request = pplText(errors, body, 'request', { present: true, nullable: true, max: 200, plain: plain, multiline: true });
    ['competencies', 'links'].forEach(function (f) {
      var max = f === 'competencies' ? 20 : 5;
      if (!pplHas(body, f)) { errors[f] = [pplMsg('present', f)]; return; }
      var v = body[f];
      if (!Array.isArray(v)) { errors[f] = [pplMsg(isPlainObject(v) ? 'list' : 'array', f)]; return; }
      if (v.length > max) { errors[f] = [pplMsg('maxArray', f, max)]; return; }
      v.forEach(function (item, i) {
        var key = f + '.' + i;
        if (item === null || item === undefined) { errors[key] = [pplMsg('required', key)]; return; }
        if (typeof item !== 'string') { errors[key] = [pplMsg('string', key)]; return; }
        if (pplLen(item) > (f === 'competencies' ? 60 : 500)) { errors[key] = [pplMsg('maxString', key, f === 'competencies' ? 60 : 500)]; return; }
        if (f === 'competencies' && pplNotPlain(item)) { errors[key] = [plain]; return; }
        if (f === 'links') {
          var parsed = null;
          try { parsed = new URL(item); } catch (e) { parsed = null; }
          if (!parsed || !/^https?:$/.test(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || item.indexOf('\\') >= 0 || /[\s<>\x00-\x1F\x7F]/.test(item) || !/^https?:\/\/[^\/?#]/i.test(item)) errors[key] = [linkMessage];
        }
      });
      data[f] = v.slice();
    });
    ['matching_visible', 'matching_hidden'].forEach(function (f) {
      if (!pplHas(body, f)) return;
      if (f === 'matching_visible' && body[f] === null) { errors[f] = [pplMsg('required', f)]; return; }
      if (typeof body[f] !== 'boolean') { errors[f] = [f === 'matching_visible' ? 'Выберите настройку участия в рекомендациях.' : 'Выберите настройку скрытия из подбора.']; return; }
      data[f] = body[f];
    });
    var bad = pplFail(errors); if (bad) return bad;
    var contactSet = false, contact = null;
    if (pplHas(body, 'offer_telegram_contact')) {
      var offer = pplText(errors, body, 'offer_telegram_contact', { nullable: true, max: 100 });
      if (pplFail(errors)) return invalid(errors);
      if (offer !== null && !pplTelegramUser(offer)) return invalid({ offer_telegram_contact: ['Укажите личный профиль Telegram: @username или t' + '.me/username.'] });
    }
    if (pplHas(body, 'telegram_contact')) {
      var tg = pplText(errors, body, 'telegram_contact', { nullable: true, max: 100 });
      if (pplFail(errors)) return invalid(errors);
      contact = tg === null ? null : pplTelegramUser(tg);
      if (tg !== null && contact === null) return invalid({ telegram_contact: ['Укажите личный профиль Telegram: @username или t' + '.me/username.'] });
      contactSet = true;
    }
    ['biography', 'city', 'niche', 'help', 'request'].forEach(function (f) { if (data[f] === null || data[f] === undefined) data[f] = ''; }); // `$data[$field] ??= ''` (:146-148)
    if (pplHas(data, 'profession') && data.profession === null) data.profession = '';
    var seen = {};
    data.competencies = data.competencies.filter(function (t) { var k = pplLower(t); if (seen[k]) return false; seen[k] = true; return true; });
    var current = pplOwnRecord(ctx.state);
    if (pplHas(body, 'profile_import')) {
      var revision = pplRevision(pplProfile(ctx.state, cid, CURRENT_USER_ID));
      if (!pplHas(body, 'profile_revision') || body.profile_revision !== revision) return conflict();
      return notFound(); // ProfileReuse::source — user 12 has no other community profile to import
    }
    var next = current || { display_name: '', biography: '', city: '', niche: '', profession: '', competencies: [], help: '', request: '', links: [], matching_visible: true, matching_hidden: false };
    Object.keys(data).forEach(function (k) { next[k] = data[k]; });
    var o = isPlainObject(ctx.state.profileOverrides) ? ctx.state.profileOverrides : (ctx.state.profileOverrides = {});
    if (contactSet) { o.telegram_contact = contact; o.telegram_resolved = true; }
    if (contactSet || o.telegram_resolved === true) next.links = next.links.filter(function (l) { return pplTelegramUser(l) === null; });
    ctx.state.profile = next;
    ctx.save();
    var own = pplProfile(ctx.state, cid, CURRENT_USER_ID);
    return ok({ profile: pplOwner(own), profile_revision: pplRevision(own) });
  });
  // CommunityFeed::recentComments (CommunityFeed.php:245-261) over state.commentsByPost (owned by 20-feed).
  on('GET', '/participant/communities/:cid/profile/comments', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var errors = {}; var page = pplQueryPage(ctx, errors); var bad = pplFail(errors); if (bad) return bad;
    var posts = (typeof feedPostsFor === 'function' ? feedPostsFor(ctx.state, cid) : null);
    var byId = {};
    if (Array.isArray(posts)) posts.forEach(function (p) { if (isPlainObject(p)) byId[p.id] = p; });
    var all = isPlainObject(ctx.state.commentsByPost) ? ctx.state.commentsByPost : {};
    var rows = [];
    Object.keys(all).forEach(function (postId) {
      var post = byId[postId] || null;
      if (Array.isArray(posts) && !post) return;
      if (post && (post.hidden_at || post.hidden === true)) return;
      (Array.isArray(all[postId]) ? all[postId] : []).forEach(function (c) {
        if (!isPlainObject(c) || c.hidden_at || c.hidden === true || c.deleted_at) return;
        var owner = c.user_id !== undefined && c.user_id !== null ? c.user_id : c.author_id !== undefined && c.author_id !== null ? c.author_id : isPlainObject(c.author) && c.author.id ? c.author.id : isPlainObject(c.user) && c.user.id ? c.user.id : CURRENT_USER_ID;
        if (Number(owner) !== CURRENT_USER_ID) return;
        rows.push({ id: Number(c.id), post_id: Number(postId), body: String(c.body || ''), body_marks: Array.isArray(c.body_marks) ? c.body_marks : [], created_at: c.created_at || null,
          post: { id: Number(postId), body: post ? String(post.body || '') : '', body_marks: post && Array.isArray(post.body_marks) ? post.body_marks : [], created_at: post ? post.created_at || null : null } });
      });
    });
    rows.sort(function (a, b) { return b.id - a.id; });
    var p = pplPage(rows, page, 20);
    return ok({ data: p.data, current_page: p.current_page, last_page: p.last_page, total: p.total });
  });
  on('GET', '/participant/communities/:cid/profile/matching', function (ctx) { // :66-75
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var own = pplProfile(ctx.state, cid, CURRENT_USER_ID);
    return ok({ profile: own ? { matching_visible: own.matching_visible, matching_hidden: own.matching_hidden } : null });
  });
  on('PUT', '/participant/communities/:cid/profile/matching', function (ctx) { // :228-245 — body must be empty
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (Object.keys(ctx.body || {}).length) return fail(422, 'Передайте пустой запрос.');
    var current = pplOwnRecord(ctx.state); if (!current) return notFound();
    current.matching_visible = true; current.matching_hidden = false;
    ctx.state.profile = current;
    ctx.save();
    return ok([]);
  });
  // ParticipantPhotoController.php:17-54 + ProfilePhotos.php:12-20 (only file metadata is checked; content is never read).
  on('POST', '/participant/communities/:cid/profile/photo', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var file = ctx.body ? ctx.body.photo : undefined;
    if (file === undefined || file === null || file === '') return invalid({ photo: [pplMsg('required', 'photo')] });
    if (!pplIsFile(file)) return invalid({ photo: [pplMsg('file', 'photo')] });
    if (file.size > 15360 * 1024) return invalid({ photo: ['Фото должно быть не больше 15 МБ.'] });
    var type = String(file.type || '').toLowerCase(), name = String(file.name || '').toLowerCase();
    var image = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'].indexOf(type) >= 0 || (!type && /\.(jpe?g|png|webp|heic|heif)$/.test(name));
    if (!image) return invalid({ photo: ['Выберите JPEG, PNG, WebP, HEIC или HEIF до 15 МБ. Не удалось обработать фото: попробуйте другое изображение.'] });
    if (!pplOwnRecord(ctx.state)) ctx.state.profile = { display_name: userById(CURRENT_USER_ID).name, biography: '', city: '', niche: '', profession: '', competencies: [], help: '', request: '', links: [], matching_visible: true, matching_hidden: false };
    var o = isPlainObject(ctx.state.profileOverrides) ? ctx.state.profileOverrides : (ctx.state.profileOverrides = {});
    o.photo_url = DEMO_IMAGE;
    ctx.save();
    return ok({ profile: pplOwner(pplProfile(ctx.state, cid, CURRENT_USER_ID)) });
  });
  on('DELETE', '/participant/communities/:cid/profile/photo', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (!pplOwnRecord(ctx.state)) return ok({ profile: null });
    var o = isPlainObject(ctx.state.profileOverrides) ? ctx.state.profileOverrides : (ctx.state.profileOverrides = {});
    o.photo_url = null;
    ctx.save();
    return ok({ profile: pplOwner(pplProfile(ctx.state, cid, CURRENT_USER_ID)) });
  });
  // ProfileVideoController.php:19-61 + OwnedVideoInspector.php:13-20 (mime/size from metadata; duration is synthetic).
  on('POST', '/participant/communities/:cid/profile/video', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var file = ctx.body ? ctx.body.file : undefined;
    if (file === undefined || file === null || file === '') return invalid({ file: [pplMsg('required', 'file')] });
    if (!pplIsFile(file)) return invalid({ file: [pplMsg('file', 'file')] });
    if (file.size > 51200 * 1024) return invalid({ file: [pplMsg('maxFile', 'file', 51200)] });
    if (['video/mp4', 'video/webm', 'video/quicktime'].indexOf(String(file.type || '').toLowerCase()) < 0) return invalid({ file: ['Выберите MP4, MOV или WebM до 50 МиБ и 120 секунд.'] });
    var url = null;
    try { url = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null; } catch (e) { url = null; }
    var key = cid + ':' + CURRENT_USER_ID;
    var previous = pplVideoMemory[key];
    pplVideoMemory[key] = { id: previous ? previous.id + 1 : 1, size: file.size, duration: 42, updated_at: new Date(now()).toISOString(), url: url || DEMO_IMAGE };
    return ok({ video: pplVideoMemory[key] });
  });
  on('DELETE', '/participant/communities/:cid/profile/video', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    delete pplVideoMemory[cid + ':' + CURRENT_USER_ID];
    return ok({ video: null });
  });

  /* ---------- participant: recommendations (SemanticMatching.php:292-355, ParticipantRecommendationController.php) ---------- */
  on('GET', '/participant/communities/:cid/recommendations', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var state = ctx.state;
    var own = pplProfile(state, cid, CURRENT_USER_ID);
    if (!own || (!own.help.trim() && !own.request.trim())) return ok({ status: 'ready', data: [] });
    if (!pplEligible(state, cid, CURRENT_USER_ID)) return ok({ status: 'unavailable', data: [] });
    var viewed = pplNet(state, cid).viewed.map(Number);
    var data = pplVisibleList(state, cid).filter(function (p) {
      return p.user_id !== CURRENT_USER_ID && pplMatchingOn(p) && typeof p.score === 'number' && (p.help.trim() || p.request.trim());
    }).map(function (p) {
      var row = pplPublic(p);
      row.viewed = viewed.indexOf(p.user_id) >= 0;
      row.relevance_label = p.score >= 0.7 ? 'high' : 'possible';
      return { score: p.score, profile: row };
    }).sort(function (a, b) {
      return (a.profile.viewed === b.profile.viewed ? 0 : a.profile.viewed ? 1 : -1) || (b.score - a.score) || (a.profile.user_id - b.profile.user_id);
    }).slice(0, 20).map(function (x) { return x.profile; });
    return ok({ status: 'ready', data: data });
  });
  on('POST', '/participant/communities/:cid/recommendations/:uid/open', function (ctx) {
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (uid === CURRENT_USER_ID || !userById(uid)) return notFound();
    var p = pplVisible(ctx.state, cid, uid); if (!p) return notFound();
    var st = pplMemberState(ctx.state, cid, p);
    if (!st.networking.eligible) return notFound();
    var net = pplNet(ctx.state, cid);
    if (net.viewed.map(Number).indexOf(uid) < 0) net.viewed.push(uid);
    ctx.save();
    return ok(Object.assign({ profile: pplPublic(p) }, st));
  });

  /* ---------- participant: networking (ParticipantNetworkingController.php) ---------- */
  on('GET', '/participant/communities/:cid/networking/matches', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var errors = {}; var page = pplQueryPage(ctx, errors); var bad = pplFail(errors); if (bad) return bad;
    var state = ctx.state;
    var result = pplPage(pplVisibleMatches(state, cid).map(function (m) {
      return { id: m.id, profile: pplPublic(pplVisible(state, cid, m.user_id)), created_at: m.created_at, telegram: null };
    }), page, 20);
    var incoming = [];
    if (pplDirectEligible(state, cid, CURRENT_USER_ID)) { // incomingRequests :155-176
      incoming = pplRequests(state, cid).filter(function (r) { return r.recipient_id === CURRENT_USER_ID && r.status === 'pending' && pplVisible(state, cid, r.sender_id); })
        .sort(function (a, b) { return b.id - a.id; })
        .map(function (r) { var participant = pplPublic(pplVisible(state, cid, r.sender_id)); delete participant.links; return { id: r.id, participant: participant }; });
    }
    result.incomingRequests = incoming;
    result.incomingRequestCount = incoming.length;
    return ok(result);
  });
  on('GET', '/participant/communities/:cid/networking/matches/:id', function (ctx) { // detail :395-405
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var m = pplMatchList(ctx.state, cid).filter(function (x) { return x.id === id; })[0];
    if (!m || !pplMatchVisible(ctx.state, cid, m)) return notFound();
    var p = pplVisible(ctx.state, cid, m.user_id);
    var profile = pplPublic(p, true); profile.links = pplLinks(p);
    return ok({ match: { id: m.id, profile: profile, created_at: m.created_at }, telegram_url: null, starter: pplStarter, notification: null });
  });
  on('POST', '/participant/communities/:cid/networking/matches/:id/contact', function (ctx) { // :78-99, contact() :407-421
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (Object.keys(ctx.body || {}).some(function (k) { return k !== 'link_index'; })) return invalid({ link_index: ['Передайте только номер опубликованной ссылки.'] });
    var index = ctx.body ? ctx.body.link_index : undefined;
    if (index === undefined || index === null || index === '') return invalid({ link_index: [pplMsg('required', 'link_index')] });
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= 5) return invalid({ link_index: ['Выберите опубликованную ссылку.'] });
    var m = pplMatchList(ctx.state, cid).filter(function (x) { return x.id === id; })[0];
    if (!m || !pplMatchVisible(ctx.state, cid, m)) return notFound();
    var url = pplLinks(pplVisible(ctx.state, cid, m.user_id))[index];
    var parsed = null;
    try { parsed = typeof url === 'string' ? new URL(url) : null; } catch (e) { parsed = null; }
    if (!parsed || !/^https?:$/.test(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || /[\s<>\x00-\x1F\x7F]/.test(url)) return notFound();
    return ok({ url: url });
  });
  on('POST', '/participant/communities/:cid/networking/requests', function (ctx) { // sendRequest :34-41, sendDirect :89-104
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var body = pplBody(ctx), errors = {};
    var target = pplInt(errors, body, 'participant_id', { required: true, min: 1 });
    var bad = pplFail(errors); if (bad) return bad;
    if (target === CURRENT_USER_ID || !userById(target)) return notFound();
    var status = pplDirectState(ctx.state, cid, target).directRequestStatus;
    if (status === null) return notFound();
    if (status === 'available') {
      communityMap(ctx.state, 'directRequests', cid).push({ id: nextId(ctx.state, 'directRequest'), recipient_id: target, status: 'pending', created_at: new Date(now()).toISOString() });
      ctx.save();
    }
    return noContent();
  });
  on('POST', '/participant/communities/:cid/networking/requests/:id/respond', function (ctx) { // respond :43-50, respondDirect :113-147
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var body = pplBody(ctx), errors = {};
    if (body.decision === undefined || body.decision === null) errors.decision = [pplMsg('required', 'decision')];
    else if (typeof body.decision !== 'string') errors.decision = [pplMsg('string', 'decision')];
    else if (['accept', 'decline'].indexOf(body.decision) < 0) errors.decision = [pplMsg('in', 'decision')];
    var bad = pplFail(errors); if (bad) return bad;
    var r = pplRequests(ctx.state, cid).filter(function (x) { return x.id === id && x.recipient_id === CURRENT_USER_ID; })[0];
    if (!r) return notFound();
    if (!pplDirectEligible(ctx.state, cid, CURRENT_USER_ID) || !pplDirectEligible(ctx.state, cid, r.sender_id)) return notFound();
    if (r.status !== 'pending') return noContent(); // the first terminal response wins
    if (!isPlainObject(ctx.state.responses)) ctx.state.responses = {};
    ctx.state.responses[id] = body.decision;
    ctx.save();
    return noContent();
  });
  on('PUT', '/participant/communities/:cid/networking/decisions/:uid', function (ctx) { // decision :59-76
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (Object.keys(ctx.body || {}).some(function (k) { return k !== 'decision'; })) return invalid({ decision: ['Передайте только решение.'] });
    var body = pplBody(ctx), errors = {};
    if (body.decision === undefined || body.decision === null) errors.decision = [pplMsg('required', 'decision')];
    else if (typeof body.decision !== 'string') errors.decision = [pplMsg('string', 'decision')];
    else if (['like', 'skip'].indexOf(body.decision) < 0) errors.decision = [pplMsg('in', 'decision')];
    var bad = pplFail(errors); if (bad) return bad;
    if (uid === CURRENT_USER_ID) return invalid({ decision: ['Выберите другого участника и допустимое решение.'] });
    if (!pplEligible(ctx.state, cid, CURRENT_USER_ID) || !userById(uid) || !pplEligible(ctx.state, cid, uid)) return notFound();
    var result = pplDecide(ctx.state, cid, uid, body.decision);
    ctx.save();
    return ok(result);
  });

  /* ---------- participant: club introductions (CommunityIntroductions.php:76-125) ---------- */
  function pplIntroList(state, cid) { return isPlainObject(state.introductions) && Array.isArray(state.introductions[cid]) ? state.introductions[cid].filter(isPlainObject) : []; }
  function pplIntroData(state, cid, row, author) {
    var target = pplProfile(state, cid, row.target_id), recipient = pplProfile(state, cid, row.recipient_id);
    var out = { id: Number(row.id), source: row.source || 'author', title: row.title, reason: row.reason, starter: row.starter, profile: pplPublic(target) };
    if (author) {
      var ru = userById(row.recipient_id), tu = userById(row.target_id);
      out.recipient_id = Number(row.recipient_id); out.target_id = Number(row.target_id);
      out.recipient_name = (recipient.display_name || '').trim() || ru.name; out.recipient_email = ru.email;
      out.target_name = (target.display_name || '').trim() || tu.name; out.target_email = tu.email;
      out.answered = row.status !== 'pending';
    }
    return out;
  }
  on('GET', '/participant/communities/:cid/introductions', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    var state = ctx.state;
    if (!pplEligible(state, cid, CURRENT_USER_ID)) return ok({ data: [] });
    var rows = pplIntroList(state, cid).filter(function (r) { return Number(r.recipient_id) === CURRENT_USER_ID && r.status === 'pending' && pplEligible(state, cid, Number(r.target_id)); })
      .sort(function (a, b) { return b.id - a.id; }).slice(0, 100);
    return ok({ data: rows.map(function (r) { return pplIntroData(state, cid, r, false); }) });
  });
  on('POST', '/participant/communities/:cid/introductions/:id/respond', function (ctx) { // CommunityIntroductionController.php:37-51
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var denied = needParticipant(cid); if (denied) return denied;
    if (Object.keys(ctx.body || {}).some(function (k) { return k !== 'decision'; })) return invalid({ decision: ['Передайте только решение.'] });
    var body = pplBody(ctx), errors = {};
    if (body.decision === undefined || body.decision === null) errors.decision = [pplMsg('required', 'decision')];
    else if (typeof body.decision !== 'string') errors.decision = [pplMsg('string', 'decision')];
    else if (['like', 'skip'].indexOf(body.decision) < 0) errors.decision = [pplMsg('in', 'decision')];
    var bad = pplFail(errors); if (bad) return bad;
    var row = pplIntroList(ctx.state, cid).filter(function (r) { return Number(r.id) === id; })[0];
    if (!row || Number(row.recipient_id) !== CURRENT_USER_ID) return notFound();
    var target = Number(row.target_id);
    if (target === CURRENT_USER_ID) return invalid({ decision: ['Выберите другого участника и допустимое решение.'] });
    if (!pplEligible(ctx.state, cid, CURRENT_USER_ID) || !pplEligible(ctx.state, cid, target)) return notFound();
    var result = pplDecide(ctx.state, cid, target, body.decision);
    row.status = body.decision;
    ctx.save();
    return ok(result);
  });

  /* ---------- author: CRM (CommunityCrmController.php, Actions/CommunityCrm.php) ---------- */
  function pplCrmRow(state, cid, uid) { // row() :82-93 + rows() :95-118
    var m = pplMember(state, cid, uid), u = userById(uid);
    var removed = Boolean(m.removed_at);
    var eligible = !removed && !m.manual_revoked && m.status !== 'banned';
    var authorParticipation = eligible && pplIsAuthor(cid, uid);
    return {
      user_id: uid, name: u.name, email: u.email, status: removed ? 'removed' : authorParticipation ? 'active' : m.status,
      author_participation: authorParticipation, membership_status: m.status, removed: removed, removed_at: m.removed_at,
      manual_granted: m.manual_granted, manual_revoked: m.manual_revoked, access: pplEntitledMember(state, cid, m),
      activity7: removed ? null : m.a7, activity30: removed ? null : m.a30, last_action: removed ? null : m.last, last_action_at: removed ? null : m.last_at,
      subscription_status: m.sub, welcome_completed: m.welcome,
      checklist: pplChecklist.map(function (c) { return { key: c.key, label: c.label, available: c.available, completed: m.steps.indexOf(c.key) >= 0 }; })
    };
  }
  function pplCrmFilters(ctx, errors) { // filters() :22-32
    return {
      q: pplQueryText(ctx, errors, 'q', 200),
      status: pplQueryIn(ctx, errors, 'status', pplStatuses.concat(['removed']), true),
      access: pplQueryIn(ctx, errors, 'access', ['granted', 'denied'], true),
      sort: pplQueryIn(ctx, errors, 'sort', ['name', 'activity7', 'activity30', 'last_action'], false) || 'name',
      direction: pplQueryIn(ctx, errors, 'direction', ['asc', 'desc'], false) || 'asc',
      page: pplQueryPage(ctx, errors, 1000000)
    };
  }
  function pplCrmRows(state, cid, f) { // query() :39-80
    var rows = pplRosterIds(cid).map(function (uid) { return pplCrmRow(state, cid, uid); });
    if (f.status !== 'removed' && f.status !== 'banned') rows = rows.filter(function (r) { return !r.removed; });
    if (f.q) rows = rows.filter(function (r) { return pplContains(r.name, f.q) || pplContains(r.email, f.q); });
    if (f.status) rows = rows.filter(function (r) { return (f.status === 'banned' ? r.membership_status : r.status) === f.status; });
    if (f.access) rows = rows.filter(function (r) { return r.access === (f.access === 'granted'); });
    var key = { name: 'name', activity7: 'activity7', activity30: 'activity30', last_action: 'last_action_at' }[f.sort];
    var dir = f.direction === 'desc' ? -1 : 1;
    rows.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (x !== y) {
        if (x === null || x === undefined) return 1; // NULLS LAST in both directions
        if (y === null || y === undefined) return -1;
        var c = typeof x === 'number' ? x - y : key === 'name' ? pplCompare(x, y) : (x < y ? -1 : x > y ? 1 : 0);
        if (c) return c * dir;
      }
      return a.user_id - b.user_id;
    });
    return rows;
  }
  function pplMaterials(state, cid) {
    var list = (typeof materialsFor === 'function' ? materialsFor(state, cid) : null);
    if (!Array.isArray(list)) list = Number(cid) === 1 ? [{ id: 1, title: 'CustDev: как задавать вопросы', status: 'published', paid: false }, { id: 9, title: 'Чек-лист запуска', status: 'published', paid: true }] : [];
    return list.filter(function (m) { return isPlainObject(m) && !m.deleted_at && m.deleted !== true; });
  }
  function pplMaterialPaid(m) {
    if (isPlainObject(m.pricing) && typeof m.pricing.paid === 'boolean') return m.pricing.paid; // 50-materials materialsFor().pricing
    if (typeof m.paid === 'boolean') return m.paid;
    var price = m.price_minor || m.amount_minor || (isPlainObject(m.price) ? m.price.amount_minor : 0) || (isPlainObject(m.tariff) ? m.tariff.amount_minor : 0);
    return Number(price) > 0;
  }
  // CommunityCrm::member purchased — a live material purchase by THIS member in this community
  // (PaymentAccess::fulfilledPurchases: succeeded, fulfilled, not revoked).
  function pplMaterialPurchased(state, cid, uid, id) {
    var list = typeof paymentsFor === 'function' ? paymentsFor(state) : (Array.isArray(state.extraPayments) ? state.extraPayments : []);
    return (Array.isArray(list) ? list : []).some(function (p) {
      return isPlainObject(p) && p.kind === 'material' && Number(p.subject_id) === id && Number(p.community_id || 1) === Number(cid)
        && Number(p.buyer_user_id) === Number(uid) && p.status === 'succeeded' && (p.fulfillment_status || 'completed') === 'completed' && !p.access_revoked_at;
    });
  }
  function pplCrmMember(state, cid, uid) { // member() :120-137
    var row = pplCrmRow(state, cid, uid);
    var profile = {};
    var p = pplProfile(state, cid, uid);
    if (p) ['display_name', 'biography', 'city', 'niche', 'competencies', 'help', 'request'].forEach(function (f) {
      var v = p[f];
      if (Array.isArray(v) ? v.length : (typeof v === 'string' && v.trim() !== '')) profile[f] = Array.isArray(v) ? v.slice() : v;
    });
    var access = isPlainObject(state.memberMaterialAccess) && isPlainObject(state.memberMaterialAccess[cid]) ? state.memberMaterialAccess[cid] : {};
    var granted = Array.isArray(access[uid]) ? access[uid].map(Number) : [];
    // 50-materials owns the grant PUT (state.materialGrants); prefer its view when that module is present.
    var external = (typeof matMemberMaterials === 'function' ? matMemberMaterials(state, cid, uid) : null);
    var externalGrant = {};
    if (Array.isArray(external)) external.forEach(function (x) { if (isPlainObject(x)) externalGrant[Number(x.id)] = Boolean(x.manual_granted); });
    row.profile = profile;
    row.materials = pplMaterials(state, cid).map(function (m) {
      var id = Number(m.id);
      var manual = Array.isArray(external) ? Boolean(externalGrant[id]) : granted.indexOf(id) >= 0;
      return { id: id, title: String(m.title || ''), status: m.status || 'published', manual_granted: manual, paid: pplMaterialPaid(m), purchased: pplMaterialPurchased(state, cid, uid, id) };
    }).sort(function (a, b) { return pplCompare(a.title, b.title) || a.id - b.id; });
    return { member: row, calculated_at: pplCalculatedAt() };
  }
  on('GET', '/admin/communities/:cid/members', function (ctx) { // index :15-29
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var errors = {};
    var f = pplCrmFilters(ctx, errors);
    var perPage = pplQ(ctx, 'per_page'), size = 20;
    if (perPage !== undefined) {
      if (perPage === null || !pplIsInt(perPage)) errors.per_page = [pplMsg('integer', 'per_page')];
      else if ([5, 10, 20].indexOf(Number(perPage)) < 0) errors.per_page = [pplMsg('in', 'per_page')];
      else size = Number(perPage);
    }
    var bad = pplFail(errors); if (bad) return bad;
    var p = pplPage(pplCrmRows(ctx.state, cid, f), f.page, size);
    return ok({ data: p.data, meta: { current_page: p.current_page, last_page: p.last_page, total: p.total }, calculated_at: pplCalculatedAt() });
  });
  on('GET', '/admin/communities/:cid/members/export', function (ctx) { // export :70-98, BoundedCsv.php (fputcsv, CRLF)
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var errors = {}; var f = pplCrmFilters(ctx, errors); var bad = pplFail(errors); if (bad) return bad;
    var calculated = pplCalculatedAt();
    var columns = ['user_id', 'name', 'email', 'status', 'membership_status', 'removed', 'removed_at', 'manual_granted', 'manual_revoked', 'access', 'activity7', 'activity30', 'last_action', 'last_action_at', 'subscription_status'];
    var cell = function (v) {
      if (v === null || v === undefined) return '';
      var s = typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
      if (typeof v === 'string' && /^[\s\p{Z}\p{C}]*[=+@-]/u.test(v)) s = "'" + s;
      return /[",\n\r\t ]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    var lines = [columns.concat(['calculated_at']).map(cell).join(',')];
    pplCrmRows(ctx.state, cid, f).forEach(function (r) { lines.push(columns.map(function (c) { return cell(r[c]); }).concat([cell(calculated)]).join(',')); });
    return blob(lines.join('\r\n') + '\r\n', 'text/csv; charset=UTF-8', 'community-' + cid + '-members.csv');
  });
  on('GET', '/admin/communities/:cid/members/candidates/:purpose', function (ctx) { // candidates :31-68
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var purpose = ctx.params.purpose;
    if (purpose !== 'introductions' && purpose !== 'request-results') return notFound(); // ->whereIn('purpose', …)
    var denied = needAuthor(cid); if (denied) return denied;
    var errors = {};
    var q = pplQueryText(ctx, errors, 'q', 200);
    var page = pplQueryPage(ctx, errors, 1000000);
    var exclude = null, ex = pplQ(ctx, 'exclude');
    if (ex !== undefined) {
      if (ex === null || !pplIsInt(ex)) errors.exclude = [pplMsg('integer', 'exclude')];
      else if (Number(ex) < 1) errors.exclude = [pplMsg('minNumeric', 'exclude', 1)];
      else exclude = Number(ex);
    }
    var bad = pplFail(errors); if (bad) return bad;
    var state = ctx.state;
    var rows = pplRosterIds(cid).filter(function (uid) { return pplEntitled(state, cid, uid); }).map(function (uid) {
      var u = userById(uid), p = pplProfile(state, cid, uid);
      return { user_id: uid, email: u.email, name: p && p.display_name.trim() ? p.display_name.trim() : u.name, _profile: p, _user: u };
    });
    if (purpose === 'introductions') rows = rows.filter(function (r) { return pplMatchingOn(r._profile); });
    if (exclude !== null) rows = rows.filter(function (r) { return r.user_id !== exclude; });
    if (q) rows = rows.filter(function (r) { return pplContains(r.name, q) || pplContains(r._user.name, q) || pplContains(r.email, q); });
    rows.sort(function (a, b) { return pplCompare(a.name, b.name) || a.user_id - b.user_id; });
    var p = pplPage(rows.map(function (r) { return { user_id: r.user_id, email: r.email, name: r.name }; }), page, 20);
    return ok({ data: p.data, meta: { current_page: p.current_page, last_page: p.last_page, total: p.total } });
  });
  on('GET', '/admin/communities/:cid/members/:uid', function (ctx) { // show :100-103
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    if (!userById(uid) || !pplInRoster(cid, uid)) return notFound();
    return ok(pplCrmMember(ctx.state, cid, uid));
  });
  // Registered before 50-materials, so this handler is reached first. It applies the server order
  // (validate, then authorize, membership firstOrFail, material 404, 409 on a removed member) and then hands
  // the write to the 50-materials handler (owner of state.materialGrants) when that module is loaded.
  on('PUT', '/admin/communities/:cid/members/:uid/materials/:mid', function (ctx) { // materialGrant :108-113, setMaterialGrant :139-152
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid), mid = pplId(ctx.params.mid); if (cid === null || uid === null || mid === null) return notFound();
    var u = needUser(); if (u) return u;
    var body = pplBody(ctx), errors = {};
    var granted = pplBool(errors, body, 'granted'); // $request->validate() runs before $crm->authorize()
    var bad = pplFail(errors); if (bad) return bad;
    var denied = needAuthor(cid); if (denied) return denied;
    if (!userById(uid) || !pplInRoster(cid, uid)) return notFound();
    if (!pplMaterials(ctx.state, cid).some(function (m) { return Number(m.id) === mid; })) return notFound();
    var m = pplMember(ctx.state, cid, uid);
    if (granted && m.removed_at) return conflict();
    if (typeof matMemberMaterials === 'function') {
      var self = ctx.path, mine = false;
      for (var i = 0; i < HANDLERS.length; i++) {
        var h = HANDLERS[i];
        if (h.method !== 'PUT' || !h.re.test(self)) continue;
        if (!mine) { mine = true; continue; } // skip this handler, delegate to the next registered one
        return h.fn(ctx);
      }
    }
    if (!isPlainObject(ctx.state.memberMaterialAccess)) ctx.state.memberMaterialAccess = {};
    if (!isPlainObject(ctx.state.memberMaterialAccess[cid])) ctx.state.memberMaterialAccess[cid] = {};
    var access = ctx.state.memberMaterialAccess[cid];
    var list = Array.isArray(access[uid]) ? access[uid].map(Number) : [];
    if (granted && list.indexOf(mid) < 0) list.push(mid);
    if (!granted) list = list.filter(function (x) { return x !== mid; });
    access[uid] = list;
    ctx.save();
    return ok(pplCrmMember(ctx.state, cid, uid));
  });
  on('POST', '/admin/communities/:cid/members/:uid/:action', function (ctx) { // change :112-134, CommunityCrm::change :160-216
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var action = ctx.params.action;
    if (pplActions.indexOf(action) < 0) return notFound();
    var u = needUser(); if (u) return u;
    var body = pplBody(ctx), errors = {};
    // 'block' => [remove ? 'sometimes' : 'prohibited', 'boolean'] — null/'' is present, so 'boolean' still fails.
    if (body.block !== undefined) {
      var blockEmpty = body.block === null || (Array.isArray(body.block) && !body.block.length);
      var blockErrors = [];
      if (action !== 'remove' && !blockEmpty) blockErrors.push(pplMsg('prohibited', 'block'));
      if (!pplIsBool(body.block)) blockErrors.push(pplMsg('boolean', 'block'));
      if (blockErrors.length) errors.block = blockErrors;
    }
    var blockOnRemoval = action === 'remove' && (body.block === true || body.block === 1 || body.block === '1' || body.block === 'true' || body.block === 'on' || body.block === 'yes');
    var reason = pplText(errors, body, 'reason', { required: action === 'block' || blockOnRemoval, nullable: true, max: 2000 });
    if (reason && !/[^\p{Z}\p{C}\s]/u.test(reason)) errors.reason = [pplMsg('regex', 'reason')];
    var bad = pplFail(errors); if (bad) return bad;
    var denied = needAuthor(cid); if (denied) return denied; // $crm->authorize() runs after validation (:118-124)
    if (!userById(uid) || !pplInRoster(cid, uid)) return notFound();
    if (['revoke', 'block', 'remove'].indexOf(action) >= 0 && (uid === CURRENT_USER_ID || pplIsAuthor(cid, uid))) return forbidden();
    var m = pplMember(ctx.state, cid, uid);
    var next = { status: m.status, manual_granted: m.manual_granted, manual_revoked: m.manual_revoked, removed_at: m.removed_at, block: m.block ? clone(m.block) : null };
    if (action === 'grant') {
      if (m.manual_revoked || m.status === 'banned' || m.removed_at) return conflict('Сначала явно снимите ограничение участия.');
      next.manual_granted = true;
    } else if (action === 'revoke') {
      next.manual_granted = false;
    } else if (action === 'restore') {
      if (!m.removed_at) next.manual_revoked = false;
      next.removed_at = null;
    } else if (action === 'remove' && !m.removed_at) {
      next.removed_at = new Date(now()).toISOString();
      next.manual_granted = false;
      if (next.status !== 'banned') next.status = 'expired';
      if (next.block) next.block.previous_status = 'expired';
    }
    if (action === 'block' || blockOnRemoval || action === 'unblock') {
      if ((action === 'block' || blockOnRemoval) && !next.block) {
        if (next.status === 'banned') return conflict('Участник заблокирован вне модерации ленты.');
        next.block = { previous_status: next.status, reason: reason || '' };
        next.status = 'banned';
      } else if (action === 'unblock' && next.block) {
        if (next.status === 'banned') next.status = next.removed_at ? 'expired' : next.block.previous_status;
        next.block = null;
      } else if (action === 'unblock' && next.status === 'banned') {
        return conflict('Ограничение установлено вне модерации ленты.');
      }
    }
    pplNotes(ctx.state, cid).members[uid] = next;
    ctx.save();
    return ok(pplCrmMember(ctx.state, cid, uid));
  });

  /* ---------- author: introductions (CommunityIntroductionController.php, CommunityIntroductions.php) ---------- */
  on('GET', '/admin/communities/:cid/introductions', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var state = ctx.state;
    var rows = pplIntroList(state, cid).slice().sort(function (a, b) { return b.id - a.id; }).slice(0, 100)
      .filter(function (r) { return pplEligible(state, cid, Number(r.recipient_id)) && pplEligible(state, cid, Number(r.target_id)); });
    return ok({ data: rows.map(function (r) { return pplIntroData(state, cid, r, true); }) });
  });
  on('POST', '/admin/communities/:cid/introductions', function (ctx) { // input :12-21, create :105-112
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var u = needUser(); if (u) return u; // CommunityIntroductionController.php:22-26 — input() precedes authorize()
    var allowed = ['recipient_id', 'target_id', 'title', 'reason', 'starter'];
    if (Object.keys(ctx.body || {}).some(function (k) { return allowed.indexOf(k) < 0; })) return invalid({ introduction: ['Переданы неизвестные поля.'] });
    var body = pplBody(ctx), errors = {};
    var recipient = pplInt(errors, body, 'recipient_id', { required: true, min: 1 });
    var target = pplInt(errors, body, 'target_id', { required: true, min: 1 });
    if (!errors.target_id && target !== null && body.target_id === body.recipient_id) errors.target_id = [pplMsg('different', 'target_id', undefined, 'recipient_id')];
    var title = pplText(errors, body, 'title', { required: true, max: 200, nonBlank: true });
    var reason = pplText(errors, body, 'reason', { required: true, max: 2000, nonBlank: true });
    var starter = pplText(errors, body, 'starter', { required: true, max: 2000, nonBlank: true });
    var bad = pplFail(errors); if (bad) return bad;
    var denied = needAuthor(cid); if (denied) return denied;
    if (!userById(recipient) || !userById(target)) return notFound();
    if (!pplEligible(ctx.state, cid, recipient) || !pplEligible(ctx.state, cid, target)) return notFound();
    var row = { id: nextId(ctx.state, 'introduction'), source: 'author', recipient_id: recipient, target_id: target, status: 'pending', created_at: new Date(now()).toISOString(), title: title, reason: reason, starter: starter };
    communityMap(ctx.state, 'introductions', cid).push(row);
    ctx.save();
    return created({ introduction: pplIntroData(ctx.state, cid, row, true) });
  });

  /* ---------- author: request results (CommunityRequestResultController.php, RequestResults.php) ---------- */
  function pplResultData(row) { // data() :67-81 (author view with identities)
    var u = row.user_id ? userById(row.user_id) : null, h = row.helper_id ? userById(row.helper_id) : null;
    var required = row.outcome === 'thanks' && row.user_id !== null && row.helper_id !== null;
    var owner = required && row.owner_confirmed_revision === row.revision;
    var helper = required && row.helper_confirmed_revision === row.revision;
    return { user_name: u ? u.name : null, user_email: u ? u.email : null, helper_name: h ? h.name : null, helper_email: h ? h.email : null,
      id: row.id, user_id: row.user_id, helper_id: row.helper_id, outcome: row.outcome, reason: row.reason, revision: row.revision,
      confirmation_required: required, owner_confirmed: owner, helper_confirmed: helper, confirmed: owner && helper, created_at: row.created_at };
  }
  function pplResultInput(ctx, update) { // input() :16-27
    var body = pplBody(ctx), errors = {};
    var data = {};
    data.user_id = pplInt(errors, body, 'user_id', { required: true, min: 1 });
    if (['thanks', 'outside', 'irrelevant'].indexOf(body.outcome) < 0) errors.outcome = [pplMsg(body.outcome === undefined || body.outcome === null ? 'required' : 'in', 'outcome')];
    data.outcome = body.outcome;
    if (body.helper_id === undefined || body.helper_id === null) {
      if (body.outcome === 'thanks') errors.helper_id = [pplMsg('requiredIf', 'helper_id', 'thanks', 'outcome')];
      data.helper_id = null;
    } else {
      data.helper_id = pplInt(errors, body, 'helper_id', { min: 1 });
      if (!errors.helper_id && body.helper_id === body.user_id) errors.helper_id = [pplMsg('different', 'helper_id', undefined, 'user_id')];
    }
    data.reason = pplText(errors, body, 'reason', { required: true, max: 2000 });
    if (update) data.revision = pplInt(errors, body, 'revision', { required: true, min: 1, max: 2147483646 });
    if (!errors.reason && data.reason !== null && data.reason.trim() === '') errors.reason = ['Укажите причину.'];
    return { data: data, errors: errors };
  }
  function pplResultMembers(state, cid, data) { // members() :55-65
    var bad = [data.user_id, data.helper_id].filter(function (id) { return id !== null && !(userById(id) && pplEntitled(state, cid, id)); });
    return bad.length ? invalid({ user_id: ['Выберите действующих участников с актуальными согласиями.'] }) : null;
  }
  on('GET', '/admin/communities/:cid/request-results', function (ctx) { // listing :95-118
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var errors = {};
    var page = pplQueryPage(ctx, errors);
    var q = pplQueryText(ctx, errors, 'q', 200);
    var status = pplQueryIn(ctx, errors, 'status', ['all', 'pending', 'confirmed'], true);
    var bad = pplFail(errors); if (bad) return bad;
    var rows = pplNotes(ctx.state, cid).results.filter(isPlainObject).map(pplResultData);
    if (status === 'pending') rows = rows.filter(function (r) { return r.outcome === 'thanks' && !r.confirmed; });
    if (status === 'confirmed') rows = rows.filter(function (r) { return r.confirmed; });
    if (q) rows = rows.filter(function (r) { return pplContains([r.user_name, r.user_email, r.helper_name, r.helper_email, r.reason].filter(Boolean).join(' '), q); });
    rows.sort(function (a, b) { return b.id - a.id; });
    var p = pplPage(rows, page, 20);
    return ok({ data: p.data, current_page: p.current_page, last_page: p.last_page, total: p.total });
  });
  on('POST', '/admin/communities/:cid/request-results', function (ctx) { // store -> save() :120-146, 201
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var u = needUser(); if (u) return u; // CommunityRequestResultController.php:31-37 — input() precedes authorize()
    var input = pplResultInput(ctx, false);
    var bad = pplFail(input.errors); if (bad) return bad;
    var denied = needAuthor(cid); if (denied) return denied;
    var d = input.data;
    if (!userById(d.user_id) || (d.helper_id !== null && !userById(d.helper_id))) return notFound();
    bad = pplResultMembers(ctx.state, cid, d); if (bad) return bad;
    var row = { id: nextId(ctx.state, 'requestResult'), user_id: d.user_id, helper_id: d.helper_id, outcome: d.outcome, reason: d.reason, revision: 1, owner_confirmed_revision: null, helper_confirmed_revision: null, created_at: new Date(now()).toISOString() };
    pplNotes(ctx.state, cid).results.push(row);
    ctx.save();
    return created({ result: pplResultData(row) });
  });
  on('PUT', '/admin/communities/:cid/request-results/:id', function (ctx) { // update -> save() :127-141
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var u = needUser(); if (u) return u;
    var input = pplResultInput(ctx, true);
    var bad = pplFail(input.errors); if (bad) return bad;
    var denied = needAuthor(cid); if (denied) return denied;
    var d = input.data;
    var row = pplNotes(ctx.state, cid).results.filter(function (r) { return isPlainObject(r) && Number(r.id) === id; })[0];
    if (!row) return notFound();
    if (!userById(d.user_id) || (d.helper_id !== null && !userById(d.helper_id))) return notFound();
    bad = pplResultMembers(ctx.state, cid, d); if (bad) return bad;
    if (row.revision !== d.revision) return conflict('Результат изменился. Обновите страницу.');
    var changed = ['user_id', 'helper_id', 'outcome', 'reason'].some(function (k) { return row[k] !== d[k]; });
    if (changed) {
      ['user_id', 'helper_id', 'outcome', 'reason'].forEach(function (k) { row[k] = d[k]; });
      row.revision += 1; row.owner_confirmed_revision = null; row.helper_confirmed_revision = null;
      ctx.save();
    }
    return ok({ result: pplResultData(row) });
  });

  /* ---------- author: value question aggregate (CommunityValueAggregateController.php:12-24) ---------- */
  on('GET', '/admin/communities/:cid/value-question', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var seed = pplValueSeed[cid] || { paid: 0, counts: {} };
    var answered = Object.keys(seed.counts).reduce(function (sum, k) { return sum + seed.counts[k]; }, 0);
    return ok({ question: 'Что для вас главная ценность клуба?', population: 'historically_paid_subscription_users', paid_users: seed.paid, answered_users: answered, unanswered_users: seed.paid - answered,
      distribution: pplValueOptions.map(function (o) { return { choice: o[0], label: o[1], count: seed.counts[o[0]] || 0 }; }) });
  });

  /* ---------- author: cohorts (CommunityCohortController.php, KnowledgeBase.php:430-520) ---------- */
  function pplGroups(state, cid) {
    if (!isPlainObject(state.groups)) state.groups = {};
    if (!Array.isArray(state.groups[cid])) state.groups[cid] = [];
    return state.groups[cid];
  }
  function pplCohortData(g) { return { id: g.id, name: g.name, description: g.description, member_count: g.member_count }; }
  function pplCohortInput(ctx) { // saveCohort :458-472
    var body = pplBody(ctx), errors = {};
    var name = pplText(errors, body, 'name', { required: true, max: 120, nonBlank: true });
    var description = pplText(errors, body, 'description', { present: true, nullable: true, max: 2000 });
    ['id', 'community_id', 'member_count'].forEach(function (f) { if (pplHas(ctx.body || {}, f)) errors[f] = [pplMsg('missing', f)]; });
    return { errors: errors, name: name, description: description || '' };
  }
  on('GET', '/admin/communities/:cid/cohorts', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var errors = {};
    var page = pplQueryPage(ctx, errors);
    var q = pplQueryText(ctx, errors, 'q', 200);
    var category = pplQueryIn(ctx, errors, 'category', ['all', 'populated', 'empty'], false) || 'all';
    var bad = pplFail(errors); if (bad) return bad;
    var list = cohortsFor(ctx.state, cid);
    if (category !== 'all') list = list.filter(function (g) { return category === 'empty' ? g.member_count === 0 : g.member_count > 0; });
    if (q) list = list.filter(function (g) { return pplContains(g.name + ' ' + g.description, q); });
    var p = pplPage(list.map(pplCohortData), page, 20);
    return ok({ data: p.data, current_page: p.current_page, last_page: p.last_page, total: p.total });
  });
  on('POST', '/admin/communities/:cid/cohorts', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var input = pplCohortInput(ctx);
    var bad = pplFail(input.errors); if (bad) return bad;
    var row = { id: nextId(ctx.state, 'cohort'), community_id: cid, name: input.name, description: input.description, members: [] };
    pplGroups(ctx.state, cid).push(row);
    ctx.save();
    return created({ cohort: pplCohortData(cohortsFor(ctx.state, cid).filter(function (g) { return g.id === row.id; })[0]) });
  });
  on('PUT', '/admin/communities/:cid/cohorts/:id', function (ctx) {
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var current = cohortsFor(ctx.state, cid).filter(function (g) { return g.id === id; })[0];
    if (!current) return notFound();
    var input = pplCohortInput(ctx);
    var bad = pplFail(input.errors); if (bad) return bad;
    var stored = pplGroups(ctx.state, cid).filter(function (g) { return isPlainObject(g) && Number(g.id) === id; })[0];
    stored.name = input.name; stored.description = input.description;
    if (!Array.isArray(stored.members)) stored.members = current.members.slice();
    ctx.save();
    return ok({ cohort: pplCohortData(cohortsFor(ctx.state, cid).filter(function (g) { return g.id === id; })[0]) });
  });
  on('DELETE', '/admin/communities/:cid/cohorts/:id', function (ctx) { // deleteCohort :474-483
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    if (!cohortsFor(ctx.state, cid).some(function (g) { return g.id === id; })) return notFound();
    var materials = (typeof materialsFor === 'function' ? materialsFor(ctx.state, cid) : []);
    if (Array.isArray(materials) && materials.some(function (m) { return isPlainObject(m) && Number(m.cohort_id) === id && !m.deleted_at && m.deleted !== true; })) {
      return invalid({ cohort: ['Сначала переназначьте материалы этой когорты, включая черновики.'] });
    }
    ctx.state.groups[cid] = pplGroups(ctx.state, cid).filter(function (g) { return !(isPlainObject(g) && Number(g.id) === id); });
    ctx.save();
    return noContent();
  });
  on('GET', '/admin/communities/:cid/cohorts/:id/members', function (ctx) { // members :485-500
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id); if (cid === null || id === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var cohort = cohortsFor(ctx.state, cid).filter(function (g) { return g.id === id; })[0];
    if (!cohort) return notFound();
    var errors = {};
    var page = pplQueryPage(ctx, errors);
    var available = pplQueryIn(ctx, errors, 'available', ['0', '1'], false);
    var q = pplQueryText(ctx, errors, 'q', 120);
    var bad = pplFail(errors); if (bad) return bad;
    var state = ctx.state;
    // KnowledgeBase.php:495-498 — candidates (available=1) are unassigned members with a current entitlement
    // (ParticipantMembership::entitlementQuery: not removed, banned or revoked, free-active / granted / author /
    // paid coverage); the group roster (available=0) still lists every assigned user so they can be removed.
    var rows = memberIds(cid).sort(function (a, b) { return a - b; }).filter(function (uid) {
      var assigned = cohort.members.indexOf(uid) >= 0;
      return available === '1' ? !assigned && pplEntitled(state, cid, uid) : assigned;
    }).map(function (uid) {
      var u = userById(uid), p = pplProfile(state, cid, uid);
      return { id: uid, email: u.email, name: p && p.display_name.trim() ? p.display_name.trim() : u.name, _user: u.name };
    });
    if (q) rows = rows.filter(function (r) { return pplContains(r.name, q) || pplContains(r._user, q) || pplContains(r.email, q); });
    var p = pplPage(rows.map(function (r) { return { id: r.id, email: r.email, name: r.name }; }), page, 20);
    return ok({ data: p.data, current_page: p.current_page, last_page: p.last_page, total: p.total });
  });
  on('PUT', '/admin/communities/:cid/cohorts/:id/members/:uid', function (ctx) { // member :513-527, memberState :506-511
    var cid = pplId(ctx.params.cid), id = pplId(ctx.params.id), uid = pplId(ctx.params.uid); if (cid === null || id === null || uid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var body = pplBody(ctx), errors = {};
    var enabled = pplBool(errors, body, 'enabled');
    var bad = pplFail(errors); if (bad) return bad;
    if (!userById(uid)) return notFound();
    var cohort = cohortsFor(ctx.state, cid).filter(function (g) { return g.id === id; })[0];
    if (!cohort || !isMember(cid, uid)) return notFound();
    var stored = pplGroups(ctx.state, cid).filter(function (g) { return isPlainObject(g) && Number(g.id) === id; })[0];
    var members = cohort.members.slice();
    var current = members.indexOf(uid) >= 0;
    // KnowledgeBase.php:516-519 — adding follows the candidate rule (409, lang/ru/server.php knowledge_base.text_7db72a9b1f4b);
    // removing stays possible for any assigned user. Seeded non-entitled rows: club 1 user 29 (removed), club 2 users
    // 36 (expired, no coverage), 37 (banned), 38 (removed).
    if (enabled && !current && !pplEntitled(ctx.state, cid, uid)) return conflict('У участника нет действующего доступа к сообществу, его нельзя добавить в группу.');
    if (enabled !== current) {
      members = enabled ? members.concat([uid]) : members.filter(function (x) { return x !== uid; });
      stored.members = members;
      ctx.save();
    }
    return ok({ member: { id: uid, enabled: enabled } });
  });

  /* ---------- author: profile complaints (ProfileReportController.php:49-160) ---------- */
  function pplReports(state, cid) { return isPlainObject(state.profileReports) && Array.isArray(state.profileReports[cid]) ? state.profileReports[cid].filter(isPlainObject) : []; }
  function pplPerson(uid) { var u = userById(uid); return u ? { id: u.id, name: u.name, email: u.email } : null; }
  function pplEvidence(r) {
    return { id: r.id, community_id: r.community_id, reporter_id: r.reporter_id, target_user_id: r.target_user_id, text: r.text, processed_at: r.processed_at || null, processed_by: r.processed_by || null, created_at: r.created_at, updated_at: r.updated_at || r.created_at, reporter: pplPerson(r.reporter_id) };
  }
  on('GET', '/admin/communities/:cid/profile-reports', function (ctx) {
    var cid = pplId(ctx.params.cid); if (cid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var errors = {};
    var q = pplQueryText(ctx, errors, 'q', 200);
    var status = pplQueryIn(ctx, errors, 'status', ['all', 'pending', 'processed'], true);
    var page = pplQueryPage(ctx, errors);
    var bad = pplFail(errors); if (bad) return bad;
    var all = pplReports(ctx.state, cid);
    var groups = {};
    all.forEach(function (r) { // a pending target occupies one slot; processed complaints stay individual
      var key = r.processed_at ? 'p' + r.id : 't' + r.target_user_id;
      (groups[key] = groups[key] || []).push(r);
    });
    var rows = Object.keys(groups).map(function (k) { return groups[k]; }).filter(function (g) {
      if (status === 'pending' && g[0].processed_at) return false;
      if (status === 'processed' && !g[0].processed_at) return false;
      if (q && !g.some(function (r) { var a = pplPerson(r.reporter_id) || {}, t = pplPerson(r.target_user_id) || {}; return pplContains([r.text, a.name, t.name, a.email, t.email].join(' '), q); })) return false;
      return true;
    }).map(function (g) {
      var top = g.reduce(function (a, b) { return Number(b.id) > Number(a.id) ? b : a; });
      var row = pplEvidence(top); row.target = pplPerson(top.target_user_id); row.group_count = g.length;
      return row;
    }).sort(function (a, b) { return b.id - a.id; });
    var p = pplPage(rows, page, 20);
    p.report_count = all.length;
    p.pending_count = all.filter(function (r) { return !r.processed_at; }).length;
    return ok(p);
  });
  on('GET', '/admin/communities/:cid/profile-reports/targets/:uid', function (ctx) {
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var reports = pplReports(ctx.state, cid).filter(function (r) { return Number(r.target_user_id) === uid; }).sort(function (a, b) { return b.id - a.id; });
    if (!reports.length) return notFound();
    return ok({ target: pplPerson(uid), reports: reports.map(pplEvidence), can_moderate_target: isMember(cid, uid) });
  });
  on('POST', '/admin/communities/:cid/profile-reports/targets/:uid/review', function (ctx) {
    var cid = pplId(ctx.params.cid), uid = pplId(ctx.params.uid); if (cid === null || uid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    var body = pplBody(ctx), errors = {};
    var ids = body.report_ids;
    if (ids === undefined || ids === null || (Array.isArray(ids) && !ids.length)) errors.report_ids = [pplMsg('required', 'report_ids')];
    else if (!Array.isArray(ids)) errors.report_ids = [pplMsg(isPlainObject(ids) ? 'list' : 'array', 'report_ids')];
    else ids.forEach(function (v, i) {
      var key = 'report_ids.' + i;
      if (v === null || v === undefined) errors[key] = [pplMsg('required', key)];
      else if (!pplIsInt(v)) errors[key] = [pplMsg('integer', key)];
      else if (ids.filter(function (x) { return String(x) === String(v); }).length > 1) errors[key] = [pplMsg('distinct', key)];
      else if (Number(v) < 1) errors[key] = [pplMsg('minNumeric', key, 1)];
    });
    var bad = pplFail(errors); if (bad) return bad;
    var wanted = ids.map(Number);
    var reports = pplReports(ctx.state, cid).filter(function (r) { return Number(r.target_user_id) === uid && wanted.indexOf(Number(r.id)) >= 0; });
    if (reports.length !== wanted.length) return notFound();
    var processed = 0, at = new Date(now()).toISOString();
    reports.forEach(function (r) { if (!r.processed_at) { r.processed_at = at; r.processed_by = CURRENT_USER_ID; r.updated_at = at; processed++; } });
    ctx.save();
    return ok({ processed_count: processed });
  });
  on('POST', '/admin/communities/:cid/profile-reports/:rid/process', function (ctx) {
    var cid = pplId(ctx.params.cid), rid = pplId(ctx.params.rid); if (cid === null || rid === null) return notFound();
    var denied = needAuthor(cid); if (denied) return denied;
    if (Object.keys(ctx.body || {}).length) return fail(422, 'Передайте пустой запрос.');
    var r = pplReports(ctx.state, cid).filter(function (x) { return Number(x.id) === rid; })[0];
    if (!r) return notFound();
    if (!r.processed_at) { var at = new Date(now()).toISOString(); r.processed_at = at; r.processed_by = CURRENT_USER_ID; r.updated_at = at; ctx.save(); }
    return ok({ id: r.id, status: 'processed' });
  });

  /* =====================================================================
   * 40-events — events, RSVP, attendance, series (rituals) and meeting proposals.
   * Participant: report/maps/mock-contract.md §3.6; author: §3.19.
   * Server ground truth (paths under app/):
   *   Http/Controllers/ParticipantEventController.php   participant list/detail/RSVP/participants
   *   Http/Controllers/CommunityEventController.php     author list/calendar/create/edit/delete
   *   Http/Controllers/CommunityEventRsvpController.php roster, attendance, CSV
   *   Http/Controllers/EventWorkflowController.php      rituals (series) and proposals
   *   Actions/Recurrence.php                            recurrence rules (weekly/daily/monthly)
   *   Models/CommunityEvent.php eventData()/participantData(); Models/EventRsvp.php authorData()
   *   Actions/ParticipantHomeActivity.php:59-79         RSVP summary
   * Built-in events are generated relative to Date.now() on every request (next calendar month:
   * clubhub-boundaries.mjs:131-148 needs an empty current month and events next month). Author
   * edits/deletes of built-in events live in state.eventEdits; author-created events in
   * state.customEvents (flat array, read back by clubhub-scenarios.mjs:212).
   * Exactly ONE upcoming event is visible to the participant of club 1 by default: demo-journeys.ts
   * :19-25 uses strict Playwright locators (getByRole('button',{name:'Иду'}).click()) and expects the
   * «Офлайн» filter to be empty. Offline (102), hybrid (103), long-title (104) and deleted (105)
   * events are therefore in the past; they are visible to the author and by direct link.
   * State keys owned here:
   *   status         RSVP of user 12 for the main event 101 (test key, clubhub-boundaries.mjs:109)
   *   customEvents   [CommunityEvent + {deleted_at, created_by, created_at}] author-created events
   *   rsvpByEvent    {eventId: [{id, user_id, status, created_at, updated_at, attended_at,
   *                   attendance_marked_at, attendance_marked_by}]} (user 12 on 101 → `status`)
   *   attendance     {rsvpId: {attended_at, attendance_marked_at, attendance_marked_by}} author marks
   *   rituals        {cid: [ritual rows]}      proposals {cid: [proposal rows]}
   *   eventReminders [{id, event_id, kind, state, outcome, reason}] reminder history of user 12
   *   eventEdits     {eventId: {...validated fields, starts_at, deleted_at}} for built-in events
   * Helpers for other modules (call guarded with typeof):
   *   eventsFor(state, cid)          → CommunityEvent[] (eventData shape, with local_starts_at),
   *                                    built-in + customEvents, no soft-deleted, by starts_at, id
   *   upcomingEventsFor(state, cid)  → same shape, starts_at > now (participant "upcoming")
   *   evParticipantEvent(state, cid, id) → ParticipantEvent + {from_participant, purchase_available} | null
   *   evSummaryFor(state, cid, id)   → EventRsvpSummary of user 12 | null (dashboard event_rsvp)
   *   evRemindersFor(state)          → EventReminder[] (lib/types.ts) for /participant/notifications items
   *   evEventOffersFor(state, cid, ids?) → event purchase offers (PaymentAccess.php:110-120 shape)
   *   evApplyEventPurchase(state, id) → RSVP going after a fulfilled event payment (PaymentAccess.php:242)
   *   evRitualsFor(state, cid)       → Ritual[] as GET …/rituals returns them (participantData events)
   * ===================================================================== */

  var evMainEventId = 101;
  var evSelfMainRowId = 5099;
  var evMinuteMs = 60000;
  var evHourMs = 3600000;
  var evFormats = ['online', 'offline', 'hybrid'];
  var evStatuses = ['going', 'maybe', 'no'];
  // EventReminderSchedule.php:36-40 — kind => [RSVP status, event flag, minutes before start]
  var evReminderKinds = { day: ['going', 'going_day_reminder', 1440], hour: ['going', 'going_hour_reminder', 60], maybe_day: ['maybe', 'maybe_day_reminder', 1440] };
  // Awkward data for the audit: a 120-character title and a single unbroken 120-character word.
  var evLongTitle = 'Практикум по исследованиям: как провести двадцать интервью с пользователями за две недели и не утонуть в их расшифровках';
  var evUnbrokenWord = 'ПереговорнаяКомнатаНаЧетвёртомЭтажеБизнесЦентраРядомСКофейнейВходСоСтороныДвораКодДомофонаПришлёмВОбщемЧатеЗаЧасДоСтарта';
  // Members who signed up through Telegram only: no e-mail identity (roster shows no e-mail).
  var evNoEmailUsers = { 19: true, 27: true };

  // lang/ru/server.php: community_event_controller, participant_event_controller, community_event_rsvp_controller,
  // event_workflow_controller, community_setup; plus literal texts in Actions/Recurrence.php and EventWorkflowController.php.
  var evText = {
    pageInt: 'Номер страницы должен быть целым числом.',
    pageMin: 'Номер страницы должен быть не меньше 1.',
    pageMax: 'Номер страницы не должен превышать 2147483647.',
    intOnly: 'Укажите целое число.',
    cover: 'Выберите один эмодзи для обложки.',
    coverMax: 'Обложка не должна превышать 32 символа.',
    titleRequired: 'Укажите название события.',
    titleString: 'Название события должно быть текстом.',
    titleMax: 'Название события не должно превышать 160 символов.',
    startRequired: 'Укажите дату и время события.',
    startFormat: 'Укажите корректные дату и время в формате ГГГГ-ММ-ДДTЧЧ:ММ.',
    tzRequired: 'Выберите часовой пояс.',
    tzInvalid: 'Выберите корректный часовой пояс.',
    formatRequired: 'Выберите формат события.',
    formatIn: 'Выберите онлайн, офлайн или гибридный формат.',
    locationString: 'Место проведения должно быть текстом.',
    locationMax: 'Место проведения не должно превышать 500 символов.',
    stream: 'Укажите ссылку на встречу: например, meet.google.com/abc-defg-hij. Допустимы HTTP и HTTPS, без логина и пароля.',
    streamMax: 'Ссылка не должна превышать 2048 символов.',
    capInt: 'Количество мест должно быть целым числом.',
    capMin: 'Количество мест должно быть не меньше 1.',
    capMax: 'Количество мест не должно превышать 2147483647.',
    priceRequired: 'Укажите стоимость события; для бесплатного события укажите 0.',
    priceInt: 'Стоимость в копейках должна быть целым числом.',
    priceMin: 'Стоимость не может быть отрицательной.',
    priceMax: 'Стоимость не должна превышать 9 999 999,99 ₽.',
    currencyRequired: 'Укажите валюту RUB.',
    currencyIn: 'Доступна только валюта RUB.',
    communityMissing: 'Сообщество определяется адресом запроса и не должно передаваться в данных.',
    creatorMissing: 'Автор события определяется сервером и не должен передаваться в данных.',
    startsMissing: 'Передайте местное время и часовой пояс, а не серверное время события.',
    ambiguous: 'Это местное время не существует или неоднозначно из-за перевода часов. Выберите другое время.',
    capacityBelow: 'Вместимость не может быть меньше числа записавшихся и действующих бронирований.',
    paidWithRsvps: 'Нельзя сделать событие платным, пока сохранены ответы участников.',
    gate: 'Сначала завершите позиционирование.',
    rsvpOnly: 'Передайте только выбранный ответ.',
    payFirst: 'Сначала оплатите участие.',
    started: 'Событие уже началось. Можно только отменить ранее сохранённый ответ.',
    full: 'Свободных мест нет.',
    attendedOnly: 'Передайте только логическое значение посещения.',
    fill: 'Заполните поле.',
    eventIds: 'Выберите действующие мероприятия этого сообщества.',
    proposalFree: 'Предложения участников бесплатны.',
    returnReason: 'Укажите причину возврата.',
    sameDay: 'Окончание должно быть позже начала, в тот же местный день.',
    untilRange: 'Дата окончания повторов должна быть в пределах 366 дней от начала.',
    weekdaysOnly: 'Дни недели доступны только для еженедельного повтора.',
    noDates: 'В выбранном периоде нет подходящих дат.'
  };
  // lang/ru/validation.php (Laravel defaults used where the controller gives no custom message).
  var evRuleText = {
    required: 'Поле :attribute обязательно.',
    required_with: 'Поле :attribute обязательно для заполнения, когда :values указано.',
    string: 'Значение поля :attribute должно быть строкой.',
    max_string: 'Количество символов в значении поля :attribute не может превышать :max.',
    max_numeric: 'Значение поля :attribute не может быть больше :max.',
    max_array: 'Количество элементов в поле :attribute не может превышать :max.',
    min_numeric: 'Значение поля :attribute должно быть не меньше :min.',
    between_numeric: 'Значение поля :attribute должно быть от :min до :max.',
    integer: 'Значение поля :attribute должно быть целым числом.',
    in: 'Значение поля :attribute отсутствует в списке разрешённых.',
    date_format: 'Значение поля :attribute должно соответствовать формату даты: :format.',
    timezone: 'Значение поля :attribute должно быть действительным часовым поясом.',
    array: 'Значение поля :attribute должно быть массивом.',
    list: 'Значение поля :attribute должно быть списком.',
    distinct: 'Элементы в значении поля :attribute не должны повторяться.',
    boolean: 'Значение поля :attribute должно быть логического типа.',
    missing: 'Значение поля :attribute должно отсутствовать.',
    not_regex: 'Значение поля :attribute имеет некорректный формат.',
    regex: 'Значение поля :attribute имеет некорректный формат.',
    present: 'Значение поля :attribute должно быть.'
  };
  var evAttrNames = { name: '«Название»', title: '«Название»' };
  // CommunityEventController.php:161-175 — fields the client must not send.
  var evMissingKeys = ['community_id', 'created_by', 'starts_at', 'id', 'event_id', 'user_id', 'deleted_at', 'created_at', 'updated_at', 'going_count', 'maybe_count', 'remaining', 'attended_at', 'attendance_marked_at', 'attendance_marked_by'];

  /* ---------- time (relative to now; UTC month arithmetic) ---------- */
  function evIso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00'); }
  function evMonthMs(delta, day, hh, mm) {
    var d = new Date(now());
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + delta, day, hh || 0, mm || 0);
  }
  var evTzCache = {};
  function evLocalParts(ms, tz) {
    var f = evTzCache[tz];
    if (!f) f = evTzCache[tz] = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    var out = {};
    f.formatToParts(new Date(ms)).forEach(function (p) { out[p.type] = p.value; });
    if (out.hour === '24') out.hour = '00';
    return out;
  }
  function evLocal(ms, tz) {
    try {
      var p = evLocalParts(ms, tz);
      return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute;
    } catch (e) {
      return new Date(ms + 3 * evHourMs).toISOString().slice(0, 16); // no Intl: Moscow offset
    }
  }
  function evWallMs(local) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN;
  }
  function evOffsetAt(ms, tz) {
    var minute = Math.floor(ms / evMinuteMs) * evMinuteMs;
    return evWallMs(evLocal(minute, tz)) - minute;
  }
  // Recurrence.php:23-41 — exactly one UTC instant must render as this local wall time, otherwise
  // the time does not exist or is ambiguous (DST). Offsets are collected around the wall time.
  function evInstant(local, tz) {
    var wall = evWallMs(local);
    if (isNaN(wall)) return null;
    var offsets = [];
    for (var t = wall - 48 * evHourMs; t <= wall + 48 * evHourMs; t += evHourMs) {
      var o = evOffsetAt(t, tz);
      if (offsets.indexOf(o) < 0) offsets.push(o);
    }
    var found = [];
    offsets.forEach(function (o) {
      var c = wall - o;
      if (evLocal(c, tz) === local && found.indexOf(c) < 0) found.push(c);
    });
    return found.length === 1 ? found[0] : null;
  }
  // Laravel `timezone:all` is an exact, case-sensitive match against PHP's identifier list.
  function evTzOk(tz) {
    if (typeof tz !== 'string') return false;
    if (tz === 'UTC') return true;
    try {
      var f = new Intl.DateTimeFormat('en-US', { timeZone: tz });
      if (typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('timeZone').indexOf(tz) >= 0) return true;
      return f.resolvedOptions().timeZone === tz;
    } catch (e) { return false; }
  }
  function evDateTimeOk(v) {
    if (typeof v !== 'string') return false;
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] && d.getUTCHours() === +m[4] && d.getUTCMinutes() === +m[5];
  }
  function evDateOk(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && evDateTimeOk(v + 'T00:00'); }
  function evDayMs(date) { return Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)); }
  function evDayStr(ms) { return new Date(ms).toISOString().slice(0, 10); }

  /* ---------- request cleaning and validation helpers ---------- */
  function evHas(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  // Laravel `required`: null, empty/whitespace string and empty arrays fail; 0 and false pass.
  function evFilled(v) {
    if (v === undefined || v === null) return false;
    if (typeof v === 'string') return v.trim() !== '';
    if (Array.isArray(v)) return v.length > 0;
    if (isPlainObject(v)) return Object.keys(v).length > 0;
    return true;
  }
  function evLen(s) { return Array.from(s).length; }
  // Middleware TrimStrings + ConvertEmptyStringsToNull (default Laravel stack, bootstrap/app.php:15-17).
  var evTrimRe = /^[\t\n\v\f\r ﻿​‎]+|[\t\n\v\f\r ﻿​‎]+$/g;
  function evClean(v) {
    if (typeof v === 'string') { var t = v.replace(evTrimRe, ''); return t === '' ? null : t; }
    if (Array.isArray(v)) return v.map(evClean);
    if (isPlainObject(v)) { var o = {}; Object.keys(v).forEach(function (k) { o[k] = evClean(v[k]); }); return o; }
    return v;
  }
  function evMsg(rule, field, params) {
    var text = evRuleText[rule] || rule;
    text = text.replace(':attribute', evAttrNames[field] || field.replace(/_/g, ' '));
    if (params) Object.keys(params).forEach(function (k) { text = text.replace(':' + k, params[k]); });
    return text;
  }
  // Laravel ValidationException::summarize: first message + untranslated "(and N more errors)" (no ru.json).
  function evInvalid(errors) {
    var keys = Object.keys(errors);
    var count = -1;
    keys.forEach(function (k) { count += errors[k].length; });
    var message = errors[keys[0]][0] + (count > 0 ? ' (and ' + count + ' more ' + (count === 1 ? 'error' : 'errors') + ')' : '');
    return invalid(errors, message);
  }
  function evCollector() {
    var errors = {};
    return { errors: errors, add: function (k, m) { if (!errors[k]) errors[k] = [m]; }, any: function () { return Object.keys(errors).length > 0; } };
  }
  // Laravel `integer` (FILTER_VALIDATE_INT) — JSON integers, integer strings, true.
  function evIntOk(v) {
    if (typeof v === 'number') return Number.isInteger(v);
    if (typeof v === 'string') return /^[+-]?(0|[1-9]\d*)$/.test(v);
    return v === true;
  }
  function evBoolOk(v) { return [true, false, 0, 1, '0', '1'].indexOf(v) >= 0; }
  function evBool(v) { return v === true || v === 1 || v === '1'; }
  function evNullableString(b, key, max, add, stringMsg, maxMsg) {
    if (b[key] === undefined || b[key] === null) return;
    if (typeof b[key] !== 'string') add(key, stringMsg || evMsg('string', key));
    else if (evLen(b[key]) > max) add(key, maxMsg || evMsg('max_string', key, { max: max }));
  }
  function evRequiredString(b, key, max, add) {
    if (!evFilled(b[key])) add(key, evMsg('required', key));
    else if (typeof b[key] !== 'string') add(key, evMsg('string', key));
    else if (evLen(b[key]) > max) add(key, evMsg('max_string', key, { max: max }));
  }
  // CommunityEventController.php:137-143 — one grapheme that is a single emoji (incl. ZWJ, flags, keycaps).
  var evEmojiRe = (function () {
    try {
      var part = '\\p{Extended_Pictographic}\\uFE0F?[\\u{1F3FB}-\\u{1F3FF}]?';
      return new RegExp('^(?:' + part + '(?:\\u200D' + part + ')*|[\\u{1F1E6}-\\u{1F1FF}]{2}|[0-9#*]\\uFE0F?\\u20E3|\\u{1F3F4}[\\u{E0061}-\\u{E007A}]+\\u{E007F})$', 'u');
    } catch (e) { return null; }
  })();
  function evEmojiOk(v) {
    if (evEmojiRe && !evEmojiRe.test(v)) return false;
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function' && Array.from(new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(v)).length !== 1) return false;
    } catch (e) { /* no segmenter: pattern only */ }
    return evEmojiRe ? true : !/[\w\s]/.test(v);
  }
  // app/Support/UserEnteredUrl.php — bare domains get https://
  var evBareDomain = (function () {
    try { return new RegExp('^(?:[\\p{L}\\p{N}-]+\\.)+[\\p{L}\\p{N}-]+(?::[0-9]+)?(?:[/?#]|$)', 'u'); } catch (e) { return /^(?:[A-Za-z0-9Ѐ-ӿ-]+\.)+[A-Za-z0-9Ѐ-ӿ-]+(?::[0-9]+)?(?:[\/?#]|$)/; }
  })();
  function evNormalizeUrl(v) { if (typeof v !== 'string') return v; var t = v.trim(); return evBareDomain.test(t) ? 'https://' + t : t; }
  // url:http,https + not_regex /[\x00-\x20\x7f\\]/ + no user/password (CommunityEventController.php:154-157).
  function evUrlOk(v) {
    if (/[\x00-\x20\x7f\\]/.test(v)) return false;
    if (!/^https?:\/\/[^\/?#@:]/i.test(v)) return false;
    var u;
    try { u = new URL(v); } catch (e) { return false; }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return false;
    return !(u.username || u.password);
  }
  function evQ(query, key) {
    if (!query.has(key)) return undefined;
    var v = String(query.get(key)).replace(evTrimRe, '');
    return v === '' ? null : v;
  }
  function evQueryInt(query, key, add, custom) {
    var v = evQ(query, key);
    if (v === undefined) return 1;
    if (v === null || !evIntOk(v)) { add(key, custom ? evText.pageInt : evMsg('integer', key)); return 1; }
    var n = Number(v);
    if (n < 1) add(key, custom ? evText.pageMin : evMsg('min_numeric', key, { min: 1 }));
    else if (n > 2147483647) add(key, custom ? evText.pageMax : evMsg('max_numeric', key, { max: 2147483647 }));
    return n;
  }
  function evQueryIn(query, key, allowed, add, nullable) {
    var v = evQ(query, key);
    if (v === undefined || (nullable && v === null)) return v === undefined ? undefined : null;
    if (v === null || allowed.indexOf(v) < 0) add(key, evMsg('in', key));
    return v;
  }
  function evQueryBool(query, key, add) {
    var v = evQ(query, key);
    if (v === undefined) return false;
    if (!evBoolOk(v)) { add(key, evMsg('boolean', key)); return false; }
    return v === '1';
  }
  // Laravel LengthAwarePaginator fields the controllers return (no per_page): {data, current_page, last_page, total}.
  function evPaged(list, page, size) {
    var p = Math.max(1, Number(page) || 1);
    return { data: list.slice((p - 1) * size, p * size), current_page: p, last_page: Math.max(1, Math.ceil(list.length / size)), total: list.length };
  }
  function evId(param) { return /^\d+$/.test(String(param)) ? Number(param) : null; }
  function evGone() { return fail(410, ''); }

  // A rule chain without `bail` (integer|min|max|is_int closure): Laravel reports every failing rule,
  // deduplicated; min/max compare numbers for numeric input and string length / element count otherwise.
  function evIntChain(v, min, max, msgs) {
    var out = [];
    function push(m) { if (out.indexOf(m) < 0) out.push(m); }
    if (!evIntOk(v)) push(msgs.int);
    var size = typeof v === 'number' ? v
      : typeof v === 'string' && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v) ? Number(v)
      : Array.isArray(v) ? v.length : isPlainObject(v) ? Object.keys(v).length
      : typeof v === 'boolean' ? (v ? 1 : 0) : evLen(String(v));
    if (size < min) push(msgs.min);
    if (size > max) push(msgs.max);
    if (typeof v !== 'number' || !Number.isInteger(v)) push(evText.intOnly);
    return out;
  }

  /* ---------- event payload validation (CommunityEventController::validateData, :127-219) ---------- */
  function evValidateEvent(raw, extra) {
    var b = evClean(isPlainObject(raw) ? raw : {});
    if (extra) Object.keys(extra).forEach(function (k) { if (!evHas(b, k)) b[k] = extra[k]; });
    b.stream_url = evNormalizeUrl(evHas(b, 'stream_url') ? b.stream_url : null); // $r->merge(): key always present
    var c = evCollector();
    var add = c.add;
    if (!evFilled(b.title)) add('title', evText.titleRequired);
    else if (typeof b.title !== 'string') add('title', evText.titleString);
    else if (evLen(b.title) > 160) add('title', evText.titleMax);
    if (b.cover !== undefined && b.cover !== null) { // bail|nullable|string|max:32|emoji
      if (typeof b.cover !== 'string') add('cover', evText.cover);
      else if (evLen(b.cover) > 32) add('cover', evText.coverMax);
      else if (!evEmojiOk(b.cover)) add('cover', evText.cover);
    }
    if (!evFilled(b.local_starts_at)) add('local_starts_at', evText.startRequired);
    else if (!evDateTimeOk(b.local_starts_at)) add('local_starts_at', evText.startFormat);
    if (!evFilled(b.tz)) add('tz', evText.tzRequired);
    else if (!evTzOk(b.tz)) add('tz', evText.tzInvalid);
    if (!evFilled(b.format)) add('format', evText.formatRequired);
    else if (typeof b.format === 'object' || evFormats.indexOf(String(b.format)) < 0) add('format', evText.formatIn);
    evNullableString(b, 'location', 500, add, evText.locationString, evText.locationMax);
    evNullableString(b, 'audience', 5000, add);
    evNullableString(b, 'preparation', 5000, add);
    evNullableString(b, 'agenda', 10000, add);
    ['going_day_reminder', 'going_hour_reminder', 'maybe_day_reminder'].forEach(function (k) { if (evHas(b, k) && !evBoolOk(b[k])) add(k, evMsg('boolean', k)); });
    if (b.stream_url !== undefined && b.stream_url !== null) { // bail|nullable|string|max:2048|url|not_regex|no credentials
      if (typeof b.stream_url !== 'string') add('stream_url', evMsg('string', 'stream_url'));
      else if (evLen(b.stream_url) > 2048) add('stream_url', evText.streamMax);
      else if (!evUrlOk(b.stream_url)) add('stream_url', evText.stream);
    }
    var chain;
    if (b.capacity !== undefined && b.capacity !== null) { // nullable|integer|min:1|max|is_int (no bail)
      chain = evIntChain(b.capacity, 1, 2147483647, { int: evText.capInt, min: evText.capMin, max: evText.capMax });
      if (chain.length) c.errors.capacity = chain;
    }
    if (!evFilled(b.price_minor)) add('price_minor', evText.priceRequired); // required|integer|min:0|max|is_int (no bail)
    else {
      chain = evIntChain(b.price_minor, 0, 999999999, { int: evText.priceInt, min: evText.priceMin, max: evText.priceMax });
      if (chain.length) c.errors.price_minor = chain;
    }
    if (!evFilled(b.currency)) add('currency', evText.currencyRequired);
    else if (b.currency !== 'RUB') add('currency', evText.currencyIn);
    evMissingKeys.forEach(function (k) {
      if (!evHas(b, k)) return;
      add(k, k === 'community_id' ? evText.communityMissing : k === 'created_by' ? evText.creatorMissing : k === 'starts_at' ? evText.startsMissing : evMsg('missing', k));
    });
    if (c.any()) return { errors: c.errors, body: b };
    b.title = b.title.replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, ''); // :208-211 PHP trim()
    if (b.title === '') return { errors: { title: [evText.titleRequired] }, body: b };
    var startMs = evInstant(b.local_starts_at, b.tz);
    if (startMs === null) return { errors: { local_starts_at: [evText.ambiguous] }, body: b };
    var data = { title: b.title, starts_at: evIso(startMs), tz: b.tz, format: b.format, location: b.location == null ? null : b.location, stream_url: b.stream_url == null ? null : b.stream_url, capacity: b.capacity == null ? null : Number(b.capacity), price_minor: Number(b.price_minor), currency: 'RUB', audience: b.audience == null ? null : b.audience, preparation: b.preparation == null ? null : b.preparation, agenda: b.agenda == null ? null : b.agenda };
    if (evHas(b, 'cover')) data.cover = b.cover == null ? null : b.cover; // absent on update: unchanged
    ['going_day_reminder', 'going_hour_reminder', 'maybe_day_reminder'].forEach(function (k) { if (evHas(b, k)) data[k] = evBool(b[k]); });
    return { data: data, body: b, startMs: startMs };
  }

  /* ---------- recurrence (Actions/Recurrence.php — mirrored rule by rule) ---------- */
  function evRecurrenceErrors(b, add) {
    if (!evHas(b, 'recurrence') || b.recurrence === null) return; // nullable
    var r = b.recurrence;
    if (!Array.isArray(r) && !isPlainObject(r)) { add('recurrence', evMsg('array', 'recurrence')); return; }
    if (Array.isArray(r) ? r.length > 0 : Object.keys(r).some(function (k) { return ['frequency', 'interval', 'weekdays', 'until'].indexOf(k) < 0; })) add('recurrence', evMsg('array', 'recurrence')); // array:frequency,interval,weekdays,until
    if (Array.isArray(r)) return;
    var filled = evFilled(r);
    if (filled && !evFilled(r.frequency)) add('recurrence.frequency', evMsg('required_with', 'recurrence.frequency', { values: 'recurrence' }));
    else if (evHas(r, 'frequency') && (typeof r.frequency === 'object' || ['daily', 'weekly', 'monthly'].indexOf(String(r.frequency)) < 0)) add('recurrence.frequency', evMsg('in', 'recurrence.frequency'));
    if (evHas(r, 'interval')) { // sometimes|integer|min:1|max:52
      if (!evIntOk(r.interval)) add('recurrence.interval', evMsg('integer', 'recurrence.interval'));
      else if (Number(r.interval) < 1) add('recurrence.interval', evMsg('min_numeric', 'recurrence.interval', { min: 1 }));
      else if (Number(r.interval) > 52) add('recurrence.interval', evMsg('max_numeric', 'recurrence.interval', { max: 52 }));
    }
    if (evHas(r, 'weekdays')) { // sometimes|array|list|max:7; *: integer|between:1,7|distinct
      if (!Array.isArray(r.weekdays) && !isPlainObject(r.weekdays)) add('recurrence.weekdays', evMsg('array', 'recurrence.weekdays'));
      else if (!Array.isArray(r.weekdays)) add('recurrence.weekdays', evMsg('list', 'recurrence.weekdays'));
      else if (r.weekdays.length > 7) add('recurrence.weekdays', evMsg('max_array', 'recurrence.weekdays', { max: 7 }));
      if (Array.isArray(r.weekdays)) r.weekdays.forEach(function (d, i) {
        var key = 'recurrence.weekdays.' + i;
        if (!evIntOk(d)) add(key, evMsg('integer', key));
        else if (Number(d) < 1 || Number(d) > 7) add(key, evMsg('between_numeric', key, { min: 1, max: 7 }));
        else if (r.weekdays.filter(function (x) { return Number(x) === Number(d); }).length > 1) add(key, evMsg('distinct', key));
      });
    }
    if (filled && !evFilled(r.until)) add('recurrence.until', evMsg('required_with', 'recurrence.until', { values: 'recurrence' }));
    else if (evHas(r, 'until') && !evDateOk(r.until)) add('recurrence.until', evMsg('date_format', 'recurrence.until', { format: 'Y-m-d' }));
  }
  // Recurrence::starts — returns {list: [utc ms]} | {errors} | {crash} (an empty rule array reaches
  // `$rule['until']` on the server and fails with an undefined-key error → 500).
  function evStarts(local, tz, rule) {
    if (rule === null || rule === undefined) {
      var one = evInstant(local, tz);
      return one === null ? { errors: { local_starts_at: [evText.ambiguous] } } : { list: [one] };
    }
    if (!evFilled(rule)) return { crash: true };
    var day = evDayMs(local.slice(0, 10));
    var until = evDayMs(rule.until);
    if (until < day || until > day + 366 * DAY) return { errors: { 'recurrence.until': [evText.untilRange] } };
    var interval = parseInt(rule.interval === undefined || rule.interval === null ? 1 : rule.interval, 10) || 1;
    var weekday = ((new Date(day).getUTCDay() + 6) % 7) + 1; // ISO-8601 N
    var weekdays = (Array.isArray(rule.weekdays) ? rule.weekdays : []).map(function (x) { return parseInt(x, 10); });
    if (weekdays.length && rule.frequency !== 'weekly') return { errors: { 'recurrence.weekdays': [evText.weekdaysOnly] } };
    if (!weekdays.length) weekdays = [weekday]; // weekly without days → the start's weekday
    var start = new Date(day);
    var results = [];
    for (var date = day, offset = 0; date <= until; date += DAY, offset++) {
      var d = new Date(date);
      var months = (d.getUTCFullYear() - start.getUTCFullYear()) * 12 + d.getUTCMonth() - start.getUTCMonth();
      var iso = ((d.getUTCDay() + 6) % 7) + 1;
      var matches = rule.frequency === 'daily' ? offset % interval === 0
        : rule.frequency === 'weekly' ? Math.floor((offset + weekday - 1) / 7) % interval === 0 && weekdays.indexOf(iso) >= 0
        : months % interval === 0 && d.getUTCDate() === start.getUTCDate(); // monthly: day 29–31 skips shorter months
      if (!matches) continue;
      var at = evInstant(evDayStr(date) + local.slice(10), tz);
      if (at === null) { var e = {}; e[offset ? 'recurrence' : 'local_starts_at'] = [evText.ambiguous]; return { errors: e }; }
      results.push(at);
    }
    if (!results.length) return { errors: { 'recurrence.until': [evText.noDates] } };
    return { list: results };
  }

  /* ---------- ritual payload (EventWorkflowController::ritualInput, :56-86) ---------- */
  function evRitualInput(raw) {
    var b = evClean(isPlainObject(raw) ? raw : {});
    var c = evCollector();
    var add = c.add;
    evRequiredString(b, 'name', 160, add);
    evRequiredString(b, 'schedule_description', 4000, add);
    evRequiredString(b, 'host', 500, add);
    evRequiredString(b, 'template', 10000, add);
    evRequiredString(b, 'artifact', 4000, add);
    if (evHas(b, 'event_ids')) {
      if (!Array.isArray(b.event_ids) && !isPlainObject(b.event_ids)) add('event_ids', evMsg('array', 'event_ids'));
      else {
        var ids = Array.isArray(b.event_ids) ? b.event_ids : Object.keys(b.event_ids).map(function (k) { return b.event_ids[k]; });
        if (ids.length > 200) add('event_ids', evMsg('max_array', 'event_ids', { max: 200 }));
        ids.forEach(function (v, i) {
          var key = 'event_ids.' + i;
          if (!evIntOk(v)) add(key, evMsg('integer', key));
          else if (Number(v) < 1) add(key, evMsg('min_numeric', key, { min: 1 }));
          else if (ids.filter(function (x) { return Number(x) === Number(v); }).length > 1) add(key, evMsg('distinct', key));
        });
      }
    }
    ['community_id', 'created_by', 'id'].forEach(function (k) { if (evHas(b, k)) add(k, evMsg('missing', k)); });
    var fmt = { format: 'Y-m-d\\TH:i' };
    var startFilled = evFilled(b.local_starts_at);
    if (!startFilled && (evFilled(b.local_ends_at) || evFilled(b.recurrence))) add('local_starts_at', evMsg('required_with', 'local_starts_at', { values: 'local ends at / recurrence' }));
    else if (evHas(b, 'local_starts_at') && !evDateTimeOk(b.local_starts_at)) add('local_starts_at', evMsg('date_format', 'local_starts_at', fmt));
    if (!evFilled(b.local_ends_at) && startFilled) add('local_ends_at', evMsg('required_with', 'local_ends_at', { values: 'local starts at' }));
    else if (evHas(b, 'local_ends_at') && !evDateTimeOk(b.local_ends_at)) add('local_ends_at', evMsg('date_format', 'local_ends_at', fmt));
    if (!evFilled(b.tz) && startFilled) add('tz', evMsg('required_with', 'tz', { values: 'local starts at' }));
    else if (evHas(b, 'tz') && !evTzOk(b.tz)) add('tz', evMsg('timezone', 'tz'));
    if (!evFilled(b.format) && startFilled) add('format', evMsg('required_with', 'format', { values: 'local starts at' }));
    else if (evHas(b, 'format') && (typeof b.format === 'object' || evFormats.indexOf(String(b.format)) < 0)) add('format', evMsg('in', 'format'));
    evNullableString(b, 'location', 500, add);
    evRecurrenceErrors(b, add);
    if (c.any()) return { errors: c.errors };
    var data = {};
    var texts = ['name', 'schedule_description', 'host', 'template', 'artifact'];
    for (var t = 0; t < texts.length; t++) { // :65-68 — PHP trim() after validation, empty → «Заполните поле.»
      data[texts[t]] = b[texts[t]].replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');
      if (data[texts[t]] === '') { var empty = {}; empty[texts[t]] = [evText.fill]; return { errors: empty }; }
    }
    if (evHas(b, 'event_ids')) data.event_ids = (Array.isArray(b.event_ids) ? b.event_ids : Object.keys(b.event_ids).map(function (k) { return b.event_ids[k]; })).map(Number);
    if (b.local_starts_at !== undefined && b.local_starts_at !== null) { // isset($data['local_starts_at'])
      var start = evInstant(b.local_starts_at, b.tz);
      if (start === null) return { errors: { local_starts_at: [evText.ambiguous] } };
      var end = evInstant(b.local_ends_at, b.tz);
      if (end === null) return { errors: { local_ends_at: [evText.ambiguous] } };
      if (end <= start || b.local_starts_at.slice(0, 10) !== b.local_ends_at.slice(0, 10)) return { errors: { local_ends_at: [evText.sameDay] } };
      var starts = evStarts(b.local_starts_at, b.tz, evHas(b, 'recurrence') ? b.recurrence : null);
      if (starts.crash || starts.errors) return starts;
      var occurrences = [];
      for (var i = 0; i < starts.list.length; i++) {
        var localDate = evLocal(starts.list[i], b.tz).slice(0, 10);
        var ends = evInstant(localDate + b.local_ends_at.slice(10), b.tz);
        if (ends === null) return { errors: { local_ends_at: [evText.ambiguous] } };
        occurrences.push({ date: localDate, starts_at: evIso(starts.list[i]), ends_at: evIso(ends) });
      }
      var schedule = {};
      ['local_starts_at', 'local_ends_at', 'tz', 'format', 'location', 'recurrence'].forEach(function (k) { if (evHas(b, k)) schedule[k] = b[k]; });
      schedule.occurrences = occurrences;
      data.schedule = schedule;
    }
    return { data: data };
  }

  /* ---------- built-in synthetic data (relative to now) ---------- */
  function evBaseEvents() {
    var paid = isPaidCase();
    var s102 = evMonthMs(-1, 12, 16, 0);
    function ev(fields) {
      var base = { cover: null, location: null, stream_url: null, capacity: null, price_minor: 0, currency: 'RUB', audience: null, preparation: null, agenda: null, going_day_reminder: true, going_hour_reminder: true, maybe_day_reminder: false, created_by: CURRENT_USER_ID, deleted_at: null };
      Object.keys(fields).forEach(function (k) { base[k] = fields[k]; });
      return base;
    }
    return [
      ev({ id: 101, community_id: 1, title: 'Разбор вашего продукта', cover: '🚀', starts_at: evIso(evMonthMs(1, 8, 16, 0)), tz: 'Europe/Moscow', format: 'online', stream_url: 'https://example.test/stream', capacity: 30, price_minor: paid ? 150000 : 0,
        audience: 'Основатели и продакт-менеджеры, у которых уже есть прототип, лендинг или первые пользователи.',
        preparation: 'Подготовьте ссылку на продукт и одну метрику, которая беспокоит вас сильнее всего.\nЕсли продукта ещё нет, принесите описание проблемы и то, как вы её проверяли.',
        agenda: '19:00 — знакомство и правила разбора\n19:10 — два продукта участников, по 25 минут на каждый\n20:00 — общие выводы и вопросы ведущему\n20:20 — свободное общение',
        created_at: evIso(evMonthMs(-1, 25, 9, 0)) }),
      ev({ id: 102, community_id: 1, title: 'Офлайн-встреча клуба', cover: '☕', starts_at: evIso(s102), tz: 'Europe/Moscow', format: 'offline', location: 'Москва, адрес площадки пришлём записавшимся за день до встречи', capacity: 20,
        audience: 'Все участники клуба, особенно те, кто присоединился в последние два месяца.',
        agenda: 'Короткие истории участников о запусках, нетворкинг и общий ужин.', created_at: evIso(s102 - 28 * DAY) }),
      ev({ id: 103, community_id: 1, title: 'Гибридный разбор: питч за пять минут', cover: '🎤', starts_at: evIso(evMonthMs(-1, 20, 15, 0)), tz: 'Europe/Moscow', format: 'hybrid', location: 'Санкт-Петербург, малый зал на 12 мест', stream_url: 'https://example.test/hybrid-room', capacity: 3,
        audience: 'Тем, кто готовится к питчу перед инвесторами или партнёрами.', preparation: 'Презентация до семи слайдов.',
        agenda: 'Каждый участник питчит пять минут.\nЗатем десять минут вопросов из зала и из чата трансляции.', going_hour_reminder: false, maybe_day_reminder: true, created_at: evIso(evMonthMs(-2, 28, 12, 0)) }),
      ev({ id: 104, community_id: 1, title: evLongTitle, starts_at: evIso(evMonthMs(-2, 15, 7, 0)), tz: 'Asia/Yekaterinburg', format: 'online', stream_url: 'https://example.test/workshop', price_minor: 290050,
        going_day_reminder: false, going_hour_reminder: false, created_at: evIso(evMonthMs(-3, 20, 8, 0)) }),
      ev({ id: 105, community_id: 1, title: 'Разбор лендингов участников', cover: '🧩', starts_at: evIso(evMonthMs(-1, 5, 16, 0)), tz: 'Europe/Moscow', format: 'online', stream_url: 'https://example.test/landing-review', capacity: 25,
        audience: 'Участники, которые запускают лендинг в ближайший месяц.', created_at: evIso(evMonthMs(-2, 22, 10, 0)), deleted_at: evIso(evMonthMs(-1, 3, 9, 30)) }),
      ev({ id: 106, community_id: 1, title: 'Мастер-класс: первые продажи', cover: '💬', starts_at: evIso(evMonthMs(1, 22, 16, 0)), tz: 'Europe/Moscow', format: 'online', stream_url: 'https://example.test/masterclass', capacity: 20, price_minor: 150000,
        audience: 'Те, у кого есть продукт и ещё нет стабильных продаж.', preparation: 'Опишите своего клиента и последний разговор с ним.',
        agenda: 'Разбор переговоров, практика в парах и ответы на вопросы.', created_at: evIso(evMonthMs(-1, 24, 9, 0)) }),
      ev({ id: 201, community_id: 2, title: 'Знакомство участников: кто мы и что строим', cover: '🤝', starts_at: evIso(evMonthMs(1, 15, 15, 0)), tz: 'Europe/Moscow', format: 'offline', location: 'Санкт-Петербург, место уточняется', capacity: 12,
        audience: 'Новые участники второго сообщества.', agenda: 'Каждый рассказывает о себе за две минуты, затем свободное общение.', created_at: evIso(evMonthMs(0, 1, 9, 0)) }),
      ev({ id: 202, community_id: 2, title: 'Онлайн-созвон по запуску второго потока', starts_at: evIso(evMonthMs(1, 22, 17, 0)), tz: 'Asia/Novosibirsk', format: 'online', stream_url: 'https://example.test/second-call',
        going_hour_reminder: false, created_at: evIso(evMonthMs(0, 1, 9, 30)) })
    ];
  }
  function evDefaultRsvps() {
    var t = now();
    var s102 = evMonthMs(-1, 12, 16, 0), s103 = evMonthMs(-1, 20, 15, 0), s105 = evMonthMs(-1, 5, 16, 0), s201 = evMonthMs(1, 15, 15, 0);
    function row(id, uid, status, createdMs, updatedMs, attendedMs, markedMs) {
      return { id: id, user_id: uid, status: status, created_at: evIso(createdMs), updated_at: evIso(updatedMs || createdMs), attended_at: attendedMs ? evIso(attendedMs) : null, attendance_marked_at: markedMs || attendedMs ? evIso(markedMs || attendedMs) : null, attendance_marked_by: markedMs || attendedMs ? CURRENT_USER_ID : null };
    }
    var after102 = s102 + 3 * evHourMs, after103 = s103 + 2 * evHourMs;
    var s201Ago = Math.min(t, s201) - 4 * DAY;
    return {
      101: [row(5001, 2, 'going', t - 9 * DAY), row(5002, 3, 'maybe', t - 9 * DAY + 2 * evHourMs), row(5003, 4, 'going', t - 8 * DAY), row(5004, 5, 'no', t - 8 * DAY, t - 2 * DAY),
        row(5005, 6, 'going', t - 7 * DAY), row(5006, 13, 'going', t - 6 * DAY), row(5007, 17, 'going', t - 5 * DAY), row(5008, 18, 'maybe', t - 4 * DAY),
        row(5009, 19, 'no', t - 3 * DAY), row(5010, 20, 'going', t - 2 * DAY), row(5011, 21, 'going', t - DAY)],
      102: [row(5021, 2, 'going', s102 - 20 * DAY, null, after102), row(5022, 3, 'going', s102 - 18 * DAY, null, after102 + evMinuteMs), row(5023, 7, 'going', s102 - 15 * DAY, null, null, after102 + 2 * evMinuteMs),
        row(5024, 8, 'maybe', s102 - 10 * DAY, null, after102 + 3 * evMinuteMs), row(5025, 9, 'no', s102 - 9 * DAY, s102 - 2 * DAY), row(5026, 12, 'going', s102 - 7 * DAY, null, after102 + 4 * evMinuteMs), row(5027, 14, 'going', s102 - 3 * DAY)],
      103: [row(5031, 2, 'going', s103 - 12 * DAY, null, after103), row(5032, 12, 'going', s103 - 11 * DAY, null, after103 + evMinuteMs), row(5033, 15, 'going', s103 - 6 * DAY),
        row(5034, 22, 'maybe', s103 - 5 * DAY), row(5035, 23, 'no', s103 - 4 * DAY)],
      104: [],
      105: [row(5041, 4, 'going', s105 - 10 * DAY), row(5042, 24, 'maybe', s105 - 9 * DAY)],
      106: [row(5061, 3, 'going', t - 5 * DAY), row(5062, 5, 'going', t - 4 * DAY)],
      201: [row(5051, 31, 'going', s201Ago - 3 * DAY), row(5052, 32, 'going', s201Ago - 2 * DAY), row(5053, 33, 'going', s201Ago - DAY), row(5054, 34, 'maybe', s201Ago), row(5055, 35, 'no', s201Ago + evHourMs)],
      202: []
    };
  }
  function evDefaultRituals() {
    var t = now();
    var host = (userById(17) || { name: 'Ведущий клуба' }).name;
    return {
      1: [
        { id: 401, community_id: 1, name: 'Еженедельный разбор', schedule_description: 'Каждую неделю в 19:00 по Москве, полтора часа', host: userById(CURRENT_USER_ID).name,
          template: 'Два продукта участников за встречу: десять минут на рассказ, двадцать пять минут на вопросы и разбор, десять минут на выводы.',
          artifact: 'Короткая заметка с решениями и следующими шагами для каждого разобранного продукта.', event_ids: [103, 101], schedule: evAutoSchedule(),
          created_at: evIso(evMonthMs(-1, 25, 9, 5)), updated_at: evIso(evMonthMs(-1, 25, 9, 5)) },
        { id: 402, community_id: 1, name: 'Кофе с основателями', schedule_description: 'Раз в месяц, дату согласуем в чате клуба', host: host,
          template: 'Неформальная встреча на час.\nКаждый приходит с одним вопросом, который не решается в одиночку.\nВедущий следит за временем и собирает договорённости.',
          artifact: 'Список договорённостей и знакомств, которые участники продолжат после встречи.', event_ids: [], schedule: null,
          created_at: evIso(t - 40 * DAY), updated_at: evIso(t - 12 * DAY) }
      ],
      2: []
    };
  }
  function evDefaultProposals() {
    var t = now();
    var s102 = evMonthMs(-1, 12, 16, 0);
    function p(fields) {
      var base = { community_id: 1, cover: null, location: null, stream_url: null, capacity: null, status: 'draft', return_comment: null, reviewed_by: null, submitted_at: null, reviewed_at: null, event_id: null };
      Object.keys(fields).forEach(function (k) { base[k] = fields[k]; });
      return base;
    }
    return {
      1: [
        p({ id: 301, user_id: 2, title: 'Разбор кейсов: как мы считали юнит-экономику подписки', cover: '📊', starts_at: evIso(evMonthMs(1, 18, 15, 30)), tz: 'Europe/Moscow', format: 'offline', location: evUnbrokenWord, capacity: 15,
          status: 'submitted', submitted_at: evIso(t - 2 * DAY), created_at: evIso(t - 3 * DAY), updated_at: evIso(t - 2 * DAY) }),
        p({ id: 302, user_id: 3, title: 'Офлайн-встреча клуба', cover: '☕', starts_at: evIso(s102), tz: 'Europe/Moscow', format: 'offline', location: 'Москва, адрес площадки пришлём записавшимся за день до встречи', capacity: 20,
          status: 'published', reviewed_by: CURRENT_USER_ID, submitted_at: evIso(s102 - 30 * DAY), reviewed_at: evIso(s102 - 28 * DAY), event_id: 102, created_at: evIso(s102 - 31 * DAY), updated_at: evIso(s102 - 28 * DAY) }),
        p({ id: 303, user_id: CURRENT_USER_ID, title: 'Ночной хакатон по прототипам', cover: '🌙', starts_at: evIso(evMonthMs(1, 25, 18, 0)), tz: 'Europe/Moscow', format: 'hybrid', location: 'Москва, площадку подберём вместе с клубом', stream_url: 'https://example.test/hackathon', capacity: 40,
          status: 'returned', return_comment: 'Идея отличная! Перед публикацией уточните, пожалуйста:\n— сколько длится хакатон и когда перерывы;\n— нужна ли площадка с ночным доступом;\n— кто из участников готов быть ментором.',
          reviewed_by: CURRENT_USER_ID, submitted_at: evIso(t - 6 * DAY), reviewed_at: evIso(t - 5 * DAY), created_at: evIso(t - 7 * DAY), updated_at: evIso(t - 5 * DAY) }),
        p({ id: 304, user_id: 4, title: 'Утренний разбор вакансий для продактов', cover: '☀️', starts_at: evIso(evMonthMs(1, 12, 6, 0)), tz: 'Europe/Moscow', format: 'online', stream_url: 'https://example.test/morning',
          created_at: evIso(t - DAY), updated_at: evIso(t - DAY) })
      ],
      2: []
    };
  }
  registerModule('ev', function () {
    return {
      status: null,
      customEvents: [],
      rsvpByEvent: evDefaultRsvps(),
      attendance: {},
      rituals: evDefaultRituals(),
      proposals: evDefaultProposals(),
      eventReminders: [
        { id: 'schedule:7001', event_id: 102, kind: 'day', state: 'finished', outcome: 'sent', reason: 'sent' },
        { id: 'schedule:7002', event_id: 102, kind: 'hour', state: 'missed', outcome: null, reason: 'deadline_elapsed' },
        { id: 'schedule:7003', event_id: 103, kind: 'day', state: 'finished', outcome: 'failed', reason: 'unknown' }
      ],
      eventEdits: {}
    };
  });

  /* ---------- event records ---------- */
  function evNormalizeEvent(rec, custom) {
    var ev = {
      id: Number(rec.id), community_id: Number(rec.community_id || 1), title: String(rec.title || ''), cover: rec.cover || null,
      starts_at: rec.starts_at, tz: rec.tz || 'Europe/Moscow', format: evFormats.indexOf(rec.format) >= 0 ? rec.format : 'online',
      location: rec.location == null ? null : rec.location, stream_url: rec.stream_url == null ? null : rec.stream_url,
      capacity: rec.capacity == null ? null : Number(rec.capacity), price_minor: Number(rec.price_minor || 0), currency: 'RUB',
      audience: rec.audience == null ? null : rec.audience, preparation: rec.preparation == null ? null : rec.preparation, agenda: rec.agenda == null ? null : rec.agenda,
      going_day_reminder: rec.going_day_reminder !== false, going_hour_reminder: rec.going_hour_reminder !== false, maybe_day_reminder: rec.maybe_day_reminder === true,
      created_by: rec.created_by === undefined ? CURRENT_USER_ID : rec.created_by, created_at: rec.created_at || null, deleted_at: rec.deleted_at || null, __custom: Boolean(custom)
    };
    var ms = Date.parse(ev.starts_at);
    if (isNaN(ms) && rec.local_starts_at) ms = evInstant(rec.local_starts_at, ev.tz);
    if (ms === null || isNaN(ms)) ms = now();
    ev.starts_ms = ms;
    ev.starts_at = evIso(ms);
    ev.local_starts_at = evLocal(ms, ev.tz);
    return ev;
  }
  function evAllEvents(state) {
    var edits = isPlainObject(state.eventEdits) ? state.eventEdits : {};
    var out = evBaseEvents().map(function (base) {
      var e = edits[base.id];
      if (isPlainObject(e)) Object.keys(e).forEach(function (k) { base[k] = e[k]; });
      return evNormalizeEvent(base, false);
    });
    var seen = {};
    out.forEach(function (ev) { seen[ev.id] = true; });
    (Array.isArray(state.customEvents) ? state.customEvents : []).forEach(function (rec) {
      if (!rec || typeof rec !== 'object' || rec.id === undefined || seen[Number(rec.id)]) return;
      seen[Number(rec.id)] = true;
      out.push(evNormalizeEvent(rec, true));
    });
    return out.sort(function (a, b) { return a.starts_ms - b.starts_ms || a.id - b.id; });
  }
  function evList(state, cid, withDeleted) {
    return evAllEvents(state).filter(function (ev) { return ev.community_id === Number(cid) && (withDeleted || !ev.deleted_at); });
  }
  function evFindEvent(state, cid, id, withDeleted) {
    return evList(state, cid, withDeleted).filter(function (ev) { return ev.id === Number(id); })[0] || null;
  }
  // Models/CommunityEvent.php:21-27
  function evEventData(ev) {
    return { id: ev.id, community_id: ev.community_id, title: ev.title, cover: ev.cover, tz: ev.tz, format: ev.format, location: ev.location, stream_url: ev.stream_url, capacity: ev.capacity, price_minor: ev.price_minor, currency: ev.currency, audience: ev.audience, preparation: ev.preparation, agenda: ev.agenda, going_day_reminder: ev.going_day_reminder, going_hour_reminder: ev.going_hour_reminder, maybe_day_reminder: ev.maybe_day_reminder, starts_at: ev.starts_at, local_starts_at: ev.local_starts_at };
  }
  // PaymentAccess::has/purchases (:164-170, :122-130): succeeded + fulfilled + not revoked event payment.
  function evHasPurchase(state, cid, eventId) {
    var list = [];
    try { list = typeof paymentsFor === 'function' ? (paymentsFor(state) || []) : []; } catch (e) { list = []; }
    return list.some(function (p) {
      return p && p.kind === 'event' && Number(p.subject_id) === Number(eventId) && p.status === 'succeeded'
        && (p.fulfillment_status === undefined || p.fulfillment_status === 'completed') && !p.access_revoked && !p.access_revoked_at
        && (p.community_id === undefined || p.community_id === null || Number(p.community_id) === Number(cid));
    });
  }
  // Models/CommunityEvent.php:29-37 — location and stream link only for free or purchased events.
  function evParticipantData(state, ev) {
    var canJoin = ev.price_minor === 0 || evHasPurchase(state, ev.community_id, ev.id);
    return { id: ev.id, community_id: ev.community_id, title: ev.title, cover: ev.cover, tz: ev.tz, format: ev.format, capacity: ev.capacity, price_minor: ev.price_minor, currency: ev.currency, audience: ev.audience, preparation: ev.preparation, agenda: ev.agenda, going_day_reminder: ev.going_day_reminder, going_hour_reminder: ev.going_hour_reminder, maybe_day_reminder: ev.maybe_day_reminder, starts_at: ev.starts_at, location: canJoin ? ev.location : null, stream_url: canJoin ? ev.stream_url : null };
  }
  function evApplyEdit(state, ev, fields) {
    if (ev.__custom) {
      var rec = (state.customEvents || []).filter(function (r) { return r && Number(r.id) === ev.id; })[0];
      if (rec) {
        Object.keys(fields).forEach(function (k) { rec[k] = fields[k]; });
        if (fields.starts_at) rec.local_starts_at = evLocal(Date.parse(rec.starts_at), rec.tz || ev.tz);
      }
      return;
    }
    // Built-in events: keep only the differences from the generated record, so an unchanged price still
    // follows ?case=paid and unchanged dates still follow the clock.
    if (!isPlainObject(state.eventEdits)) state.eventEdits = {};
    var base = evBaseEvents().filter(function (b) { return b.id === ev.id; })[0] || {};
    var edit = isPlainObject(state.eventEdits[ev.id]) ? state.eventEdits[ev.id] : {};
    Object.keys(fields).forEach(function (k) {
      var was = base[k] === undefined ? null : base[k];
      if (was === fields[k]) delete edit[k]; else edit[k] = fields[k];
    });
    state.eventEdits[ev.id] = edit;
  }
  function evCreateEvent(state, cid, data, startMs) {
    var rec = { id: nextId(state, 'event'), community_id: Number(cid), title: data.title, cover: data.cover === undefined ? null : data.cover, starts_at: evIso(startMs), local_starts_at: evLocal(startMs, data.tz), tz: data.tz, format: data.format, location: data.location, stream_url: data.stream_url, capacity: data.capacity, price_minor: data.price_minor, currency: 'RUB', audience: data.audience, preparation: data.preparation, agenda: data.agenda,
      going_day_reminder: data.going_day_reminder === undefined ? true : data.going_day_reminder, going_hour_reminder: data.going_hour_reminder === undefined ? true : data.going_hour_reminder, maybe_day_reminder: data.maybe_day_reminder === undefined ? false : data.maybe_day_reminder,
      created_by: CURRENT_USER_ID, created_at: evIso(now()), deleted_at: null };
    if (!Array.isArray(state.customEvents)) state.customEvents = [];
    state.customEvents.push(rec);
    return evNormalizeEvent(rec, true);
  }

  /* ---------- RSVP rows ---------- */
  function evRowView(r, eventId, att) {
    var row = { id: Number(r.id), event_id: eventId, user_id: Number(r.user_id), status: r.status, created_at: r.created_at || evIso(now()), updated_at: r.updated_at || r.created_at || evIso(now()), attended_at: r.attended_at || null, attendance_marked_at: r.attendance_marked_at || null, attendance_marked_by: r.attendance_marked_by === undefined ? null : r.attendance_marked_by };
    var mark = att[row.id];
    if (isPlainObject(mark)) { row.attended_at = mark.attended_at || null; row.attendance_marked_at = mark.attendance_marked_at || null; row.attendance_marked_by = mark.attendance_marked_by === undefined ? null : mark.attendance_marked_by; }
    return row;
  }
  function evRows(state, eventId) {
    var id = Number(eventId);
    var map = isPlainObject(state.rsvpByEvent) ? state.rsvpByEvent : {};
    var stored = Array.isArray(map[id]) ? map[id] : [];
    var att = isPlainObject(state.attendance) ? state.attendance : {};
    var rows = [];
    var own = null;
    stored.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      if (Number(r.user_id) === CURRENT_USER_ID) { own = r; return; }
      if (evStatuses.indexOf(r.status) >= 0) rows.push(evRowView(r, id, att));
    });
    var ownStatus = own && evStatuses.indexOf(own.status) >= 0 ? own.status : null;
    if (id === evMainEventId) ownStatus = evStatuses.indexOf(state.status) >= 0 ? state.status : null; // test key `status`
    if (ownStatus) {
      var base = own || { id: evSelfMainRowId, created_at: evIso(now()), updated_at: evIso(now()) };
      var view = {};
      Object.keys(base).forEach(function (k) { view[k] = base[k]; });
      view.user_id = CURRENT_USER_ID;
      view.status = ownStatus;
      rows.push(evRowView(view, id, att));
    } else if (!own && evPaidEventPurchased(state, id)) {
      // A fulfilled event payment creates the going RSVP (PaymentAccess.php:242); keep it until the user answers.
      rows.push(evRowView({ id: 900000 + id, user_id: CURRENT_USER_ID, status: 'going' }, id, att));
    }
    return rows.sort(function (a, b) { return a.id - b.id; });
  }
  function evPaidEventPurchased(state, id) {
    var ev = evAllEvents(state).filter(function (e) { return e.id === id; })[0];
    return Boolean(ev && ev.price_minor > 0 && evHasPurchase(state, ev.community_id, id));
  }
  function evOwnStatus(state, eventId, rows) {
    var own = (rows || evRows(state, eventId)).filter(function (r) { return r.user_id === CURRENT_USER_ID; })[0];
    return own ? own.status : null;
  }
  function evNewRsvpId(state) { return 5100 + nextId(state, 'event_rsvp'); }
  function evSetOwn(state, eventId, status) {
    var key = String(eventId);
    if (!isPlainObject(state.rsvpByEvent)) state.rsvpByEvent = {};
    if (!Array.isArray(state.rsvpByEvent[key])) state.rsvpByEvent[key] = [];
    var rows = state.rsvpByEvent[key];
    var row = rows.filter(function (r) { return r && Number(r.user_id) === CURRENT_USER_ID; })[0];
    var ts = evIso(now());
    if (!row) { row = { id: Number(eventId) === evMainEventId && evStatuses.indexOf(state.status) >= 0 ? evSelfMainRowId : evNewRsvpId(state), user_id: CURRENT_USER_ID, status: status, created_at: ts, updated_at: ts, attended_at: null, attendance_marked_at: null, attendance_marked_by: null }; rows.push(row); }
    else { row.status = status; row.updated_at = ts; }
    if (Number(eventId) === evMainEventId) state.status = status;
  }
  // Actions/ParticipantHomeActivity.php:59-79 (reservations are not modelled: 0).
  function evSummary(state, ev) {
    var rows = evRows(state, ev.id);
    var going = rows.filter(function (r) { return r.status === 'going'; }).length;
    var maybe = rows.filter(function (r) { return r.status === 'maybe'; }).length;
    var occupied = going;
    var status = evOwnStatus(state, ev.id, rows);
    var available = ev.price_minor === 0 || evHasPurchase(state, ev.community_id, ev.id);
    return { event_id: ev.id, status: status, going_count: going, maybe_count: maybe, capacity: ev.capacity,
      remaining: ev.capacity === null ? null : Math.max(0, ev.capacity - occupied), full: ev.capacity !== null && occupied >= ev.capacity,
      rsvp_available: available, reminder_attention: available && evHasAvailableReminder(ev, status) ? evReminderAttention(state, ev.community_id, status) : null };
  }
  // EventReminderSchedule::hasAvailableReminder — a reminder kind matches the answer, is enabled on the event
  // and its send time (start − minutes, with 5 minutes of slack) is still ahead.
  function evHasAvailableReminder(ev, status) {
    var t = now();
    return Object.keys(evReminderKinds).some(function (kind) {
      var k = evReminderKinds[kind];
      return status === k[0] && ev[k[1]] && t < ev.starts_ms - (k[2] - 5) * evMinuteMs;
    });
  }
  // EventNotifications::eventReminderAttention (:95-105) depends on the Telegram delivery settings owned by
  // 15-participant (state.participantNotifications): its partReminderAttention(state, cid, status), else null.
  function evReminderAttention(state, cid, status) {
    if (typeof partReminderAttention !== 'function') return null;
    try { var v = partReminderAttention(state, cid, status); return ['telegram_disconnected', 'telegram_disabled', 'community_disabled'].indexOf(v) >= 0 ? v : null; } catch (e) { return null; }
  }
  // PaymentAccess::appendEventOffers (:110-120): paid, RUB, upcoming, seats left, not yet purchased.
  function evEventOffersFor(state, cid, ids) {
    var t = now();
    var wanted = Array.isArray(ids) ? ids.map(Number) : null;
    var out = [];
    evList(state, cid, false).forEach(function (ev) {
      if (ev.price_minor <= 0 || ev.starts_ms <= t || (wanted && wanted.indexOf(ev.id) < 0)) return;
      var going = evRows(state, ev.id).filter(function (r) { return r.status === 'going'; }).length;
      var remaining = ev.capacity === null ? null : Math.max(0, ev.capacity - going);
      if (remaining === 0 || evHasPurchase(state, cid, ev.id)) return;
      out.push({ id: 'event:' + ev.id, kind: 'event', subject_id: ev.id, title: ev.title, subject_title: ev.title, amount_minor: ev.price_minor, period_months: null, starts_at: ev.starts_at, remaining: remaining });
    });
    return out;
  }
  function evPublishedEventIds(state, cid) {
    return evProposalRows(state, cid).filter(function (p) { return p.status === 'published' && p.event_id; }).map(function (p) { return Number(p.event_id); });
  }
  function evPositioningComplete(state, cid) {
    if (typeof settingsFor === 'function') {
      try { var s = settingsFor(state, Number(cid)); if (s && typeof s.positioning_complete === 'boolean') return s.positioning_complete; } catch (e) { /* fall back */ }
    }
    var c = communityById(cid);
    return Boolean(c && c.positioning_complete);
  }
  // Roster name: COALESCE(profile.display_name, users.name) (CommunityEventRsvpController.php:31).
  function evDisplayName(state, uid) {
    if (Number(uid) === CURRENT_USER_ID && typeof ownProfileFor === 'function') {
      try { var p = ownProfileFor(state); if (p && typeof p.display_name === 'string' && p.display_name.trim()) return p.display_name.trim(); } catch (e) { /* fall back */ }
    }
    var u = userById(uid);
    return u ? u.name : 'Участник №' + uid;
  }
  function evEmail(uid) {
    if (evNoEmailUsers[Number(uid)]) return null;
    var u = userById(uid);
    return u ? u.email : null;
  }

  /* ---------- rituals and proposals ---------- */
  function evRitualRows(state, cid) {
    var map = isPlainObject(state.rituals) ? state.rituals : {};
    return (Array.isArray(map[cid]) ? map[cid] : []).filter(function (r) { return r && typeof r === 'object'; }).slice().sort(function (a, b) { return a.id - b.id; });
  }
  function evProposalRows(state, cid) {
    var map = isPlainObject(state.proposals) ? state.proposals : {};
    return (Array.isArray(map[cid]) ? map[cid] : []).filter(function (r) { return r && typeof r === 'object'; });
  }
  // Default schedule of the built-in series, stored in state at first load (other modules read state.rituals
  // directly): weekly 19:00–20:30 MSK for four weeks starting with the built-in event 101.
  function evAutoSchedule() {
    var startMs = evMonthMs(1, 8, 16, 0);
    var local = evLocal(startMs, 'Europe/Moscow');
    var rule = { frequency: 'weekly', interval: 1, weekdays: [], until: evDayStr(evDayMs(local.slice(0, 10)) + 21 * DAY) };
    var starts = evStarts(local, 'Europe/Moscow', rule);
    var occurrences = (starts.list || []).map(function (ms) {
      var date = evLocal(ms, 'Europe/Moscow').slice(0, 10);
      return { date: date, starts_at: evIso(ms), ends_at: evIso(evInstant(date + 'T20:30', 'Europe/Moscow')) };
    });
    return { local_starts_at: local, local_ends_at: local.slice(0, 10) + 'T20:30', tz: 'Europe/Moscow', format: 'online', location: 'https://example.test/stream', recurrence: rule, occurrences: occurrences };
  }
  function evRitualSchedule(row) { return isPlainObject(row.schedule) ? row.schedule : null; }
  // EventWorkflowController::data('ritual') (:33-45): row without created_by + linked live events + schedule.
  function evRitualData(state, cid, row) {
    var ids = (Array.isArray(row.event_ids) ? row.event_ids : []).map(Number);
    var events = evList(state, cid, false).filter(function (ev) { return ids.indexOf(ev.id) >= 0; }).map(function (ev) { return evParticipantData(state, ev); });
    return { id: row.id, community_id: Number(cid), name: row.name, schedule_description: row.schedule_description, host: row.host, template: row.template, artifact: row.artifact,
      created_at: row.created_at || null, updated_at: row.updated_at || null, schedule: evRitualSchedule(row), events: events, event_ids: events.map(function (ev) { return ev.id; }) };
  }
  // EventWorkflowController::data('proposal') (:41-43) + submitter for moderators (:116-130).
  function evProposalData(state, cid, row, manage) {
    var ms = Date.parse(row.starts_at);
    var data = { id: row.id, community_id: Number(cid), user_id: row.user_id, title: row.title, cover: row.cover || null, starts_at: row.starts_at, tz: row.tz, format: row.format, location: row.location == null ? null : row.location, stream_url: row.stream_url == null ? null : row.stream_url, capacity: row.capacity == null ? null : Number(row.capacity), status: row.status, return_comment: row.return_comment || null, reviewed_by: row.reviewed_by == null ? null : row.reviewed_by, submitted_at: row.submitted_at || null, reviewed_at: row.reviewed_at || null, event_id: row.event_id == null ? null : Number(row.event_id), created_at: row.created_at || null, updated_at: row.updated_at || null,
      local_starts_at: isNaN(ms) ? null : evLocal(ms, row.tz || 'Europe/Moscow') };
    if (manage) data.submitter = row.status === 'draft' || !isMember(cid, row.user_id) ? null : { id: Number(row.user_id), name: evDisplayName(state, row.user_id) };
    return data;
  }
  // CommunityEventRsvpController.php:42-52 (audit A13): the next live meeting of a series THIS event belongs to,
  // other than this event, starting after max(this start, now); order starts_at, event id, series id.
  function evNextRitual(state, cid, current) {
    var after = Math.max(current.starts_ms, now());
    var best = null;
    evRitualRows(state, cid).forEach(function (r) {
      var ids = (Array.isArray(r.event_ids) ? r.event_ids : []).map(Number);
      if (ids.indexOf(current.id) < 0) return;
      evList(state, cid, false).forEach(function (ev) {
        if (ids.indexOf(ev.id) < 0 || ev.id === current.id || ev.starts_ms <= after) return;
        if (!best || ev.starts_ms < best.ev.starts_ms || (ev.starts_ms === best.ev.starts_ms && (ev.id < best.ev.id || (ev.id === best.ev.id && r.id < best.r.id)))) best = { ev: ev, r: r };
      });
    });
    return best ? { name: best.r.name, event_id: best.ev.id, starts_at: best.ev.starts_at, tz: best.ev.tz } : null;
  }

  /* ---------- exported helpers ---------- */
  function eventsFor(state, cid) { return evList(state, cid, false).map(evEventData); }
  function upcomingEventsFor(state, cid) { var t = now(); return evList(state, cid, false).filter(function (ev) { return ev.starts_ms > t; }).map(evEventData); }
  function evParticipantEvent(state, cid, id) {
    var ev = evFindEvent(state, cid, id, false);
    if (!ev) return null;
    var data = evParticipantData(state, ev);
    data.from_participant = evPublishedEventIds(state, cid).indexOf(ev.id) >= 0;
    data.purchase_available = evEventOffersFor(state, cid, [ev.id]).length > 0;
    return data;
  }
  function evRitualsFor(state, cid) { return evRitualRows(state, cid).map(function (r) { return evRitualData(state, cid, r); }); }
  function evSummaryFor(state, cid, id) { var ev = evFindEvent(state, cid, id, false); return ev ? evSummary(state, ev) : null; }
  function evApplyEventPurchase(state, id) { if (evOwnStatus(state, id) !== 'going') evSetOwn(state, id, 'going'); }
  // EventNotifications::status items (:38-70): stored history + live schedules for current going/maybe answers.
  function evRemindersFor(state) {
    var t = now();
    var events = {};
    evAllEvents(state).forEach(function (ev) { events[ev.id] = ev; });
    var items = [];
    var taken = {};
    function item(id, ev, kind, st, outcome, reason) {
      var due = ev.starts_ms - evReminderKinds[kind][2] * evMinuteMs;
      return { id: id, event_id: ev.id, community_id: ev.community_id, title: ev.title, due_at: evIso(due), kind: kind, status: st === 'finished' ? (outcome || 'uncertain') : st, state: st, outcome: outcome || null, reason: reason || null, url: '/app/communities/' + ev.community_id + '/events/' + ev.id, due_ms: due };
    }
    (Array.isArray(state.eventReminders) ? state.eventReminders : []).forEach(function (h) {
      var ev = h && events[Number(h.event_id)];
      if (!ev || ev.deleted_at || !evReminderKinds[h.kind] || !isMember(ev.community_id, CURRENT_USER_ID)) return;
      taken[ev.id + ':' + h.kind] = true;
      items.push(item(String(h.id), ev, h.kind, h.state || 'finished', h.outcome, h.reason));
    });
    Object.keys(events).forEach(function (key) {
      var ev = events[key];
      if (ev.deleted_at || !isMember(ev.community_id, CURRENT_USER_ID)) return;
      var st = evOwnStatus(state, ev.id);
      Object.keys(evReminderKinds).forEach(function (kind, index) {
        var k = evReminderKinds[kind];
        if (taken[ev.id + ':' + kind] || st !== k[0] || !ev[k[1]] || !(t < ev.starts_ms - (k[2] - 5) * evMinuteMs)) return; // per-kind hasAvailableReminder
        items.push(item('schedule:' + (800000 + ev.id * 10 + index), ev, kind, 'scheduled', null, null));
      });
    });
    items.sort(function (a, b) {
      var ap = a.due_ms <= t, bp = b.due_ms <= t;
      if (ap !== bp) return ap ? -1 : 1;
      return (ap ? b.due_ms - a.due_ms : a.due_ms - b.due_ms) || (b.id > a.id ? 1 : b.id < a.id ? -1 : 0);
    });
    return items.slice(0, 20).map(function (x) { delete x.due_ms; return x; });
  }

  /* ---------- participant: events (ParticipantEventController) ---------- */
  function evParticipantList(ctx, cid) {
    var c = evCollector();
    var q = ctx.query;
    var page = evQueryInt(q, 'page', c.add, false);
    var format = evQueryIn(q, 'format', evFormats, c.add, false);
    var free = evQueryBool(q, 'free', c.add);
    var participants = evQueryBool(q, 'participants', c.add);
    var mine = evQueryBool(q, 'mine', c.add);
    var upcoming = evQueryBool(q, 'upcoming', c.add);
    if (c.any()) return { errors: c.errors };
    var t = now();
    var published = evPublishedEventIds(ctx.state, cid);
    var list = evList(ctx.state, cid, false).filter(function (ev) {
      if (format && ev.format !== format) return false;
      if (free && ev.price_minor !== 0) return false;
      if (participants && published.indexOf(ev.id) < 0) return false;
      if (mine) { var st = evOwnStatus(ctx.state, ev.id); if (st !== 'going' && st !== 'maybe') return false; }
      if (upcoming && ev.starts_ms <= t) return false; // starts_at > now() (:56)
      return true;
    });
    return { list: list, page: page, published: published, filtered: format !== undefined || q.has('free') || q.has('participants') || q.has('mine'), upcoming: upcoming };
  }
  on('GET', '/participant/communities/:cid/events/rsvps', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var r = evParticipantList(ctx, cid);
    if (r.errors) return evInvalid(r.errors);
    var paged = evPaged(r.list, r.page, 20);
    paged.data = paged.data.map(function (ev) { return evSummary(ctx.state, ev); });
    return ok(paged);
  });
  on('GET', '/participant/communities/:cid/events', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var r = evParticipantList(ctx, cid);
    if (r.errors) return evInvalid(r.errors);
    var paged = evPaged(r.list, r.page, 20);
    var offers = evEventOffersFor(ctx.state, cid, paged.data.map(function (ev) { return ev.id; })).map(function (o) { return o.subject_id; });
    paged.data = paged.data.map(function (ev) {
      var d = evParticipantData(ctx.state, ev);
      d.from_participant = r.published.indexOf(ev.id) >= 0;
      d.purchase_available = offers.indexOf(ev.id) >= 0;
      return d;
    });
    // ParticipantEventController.php:33-39 — format counts when page 1 of an unfiltered multi-page upcoming list.
    if (paged.current_page === 1 && paged.last_page > 1 && r.upcoming && !r.filtered) {
      paged.filter_counts = { online: 0, offline: 0, hybrid: 0, free: 0, participants: 0 };
      r.list.forEach(function (ev) {
        paged.filter_counts[ev.format] += 1;
        if (ev.price_minor === 0) paged.filter_counts.free += 1;
        if (r.published.indexOf(ev.id) >= 0) paged.filter_counts.participants += 1;
      });
    }
    return ok(paged);
  });
  on('GET', '/participant/communities/:cid/events/:eid/rsvp', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    if (ev.deleted_at) return evGone();
    return ok({ rsvp: evSummary(ctx.state, ev) });
  });
  on('PUT', '/participant/communities/:cid/events/:eid/rsvp', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var b = evClean(isPlainObject(ctx.body) ? ctx.body : {});
    if (Object.keys(b).some(function (k) { return k !== 'status'; })) return evInvalid({ status: [evText.rsvpOnly] }); // :132-134
    if (!evFilled(b.status)) return evInvalid({ status: [evMsg('required', 'status')] });
    if (evStatuses.indexOf(b.status) < 0) return evInvalid({ status: [evMsg('in', 'status')] });
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    if (ev.deleted_at) return evGone();
    var status = b.status;
    if (ev.price_minor !== 0 && status === 'going' && !evHasPurchase(ctx.state, ev.community_id, ev.id)) return fail(409, evText.payFirst); // :139
    var rows = evRows(ctx.state, ev.id);
    var own = rows.filter(function (r) { return r.user_id === CURRENT_USER_ID; })[0] || null;
    var before = own ? own.status : null;
    if (ev.starts_ms <= now() && ((status !== 'no' && before !== status) || (status === 'no' && !own))) return fail(409, evText.started); // :142
    if (before !== status) {
      if (status === 'going' && ev.capacity !== null && rows.filter(function (r) { return r.status === 'going'; }).length >= ev.capacity) return fail(409, evText.full); // :144
      evSetOwn(ctx.state, ev.id, status);
      ctx.save();
    }
    return ok({ rsvp: evSummary(ctx.state, ev) });
  });
  on('GET', '/participant/communities/:cid/events/:eid/participants', function (ctx) {
    var g0 = needUser(); if (g0) return g0;
    var c = evCollector();
    var page = evQueryInt(ctx.query, 'page', c.add, false); // validated before authorization (:160)
    if (c.any()) return evInvalid(c.errors);
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    if (ev.deleted_at) return evGone();
    var paged = evPaged(evRows(ctx.state, ev.id).filter(function (r) { return r.status === 'going'; }), page, 20);
    paged.data = paged.data.map(function (r) { var u = userById(r.user_id); return { id: r.id, user_id: r.user_id, name: u ? u.name : 'Участник №' + r.user_id }; });
    return ok(paged);
  });
  on('POST', '/participant/communities/:cid/events/:eid/consent', function (ctx) {
    // ParticipantAdmissionController::eventConsent (:155-172): Community route binding (404) → validation →
    // live event of this community (404) → a fulfilled purchase of this event (403).
    var g = needUser(); if (g) return g;
    var cid = Number(ctx.params.cid);
    if (!communityById(cid)) return notFound();
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var b = evClean(isPlainObject(ctx.body) ? ctx.body : {});
    var errors = {};
    function push(k, m) { if (!errors[k]) errors[k] = []; if (errors[k].indexOf(m) < 0) errors[k].push(m); }
    var docs = b.accepted_documents;
    if (!evHas(b, 'accepted_documents')) push('accepted_documents', evMsg('present', 'accepted_documents')); // present|array|max:5
    else if (!Array.isArray(docs) && !isPlainObject(docs)) {
      push('accepted_documents', evMsg('array', 'accepted_documents'));
      if (typeof docs === 'string' && evLen(docs) > 5) push('accepted_documents', evMsg('max_string', 'accepted_documents', { max: 5 }));
    } else {
      var keysList = Object.keys(docs);
      if (keysList.length > 5) push('accepted_documents', evMsg('max_array', 'accepted_documents', { max: 5 }));
      var values = keysList.map(function (k) { return docs[k]; });
      keysList.forEach(function (k, i) { // *: required|string|distinct|regex (no bail)
        var key = 'accepted_documents.' + k, v = values[i];
        if (!evFilled(v)) { push(key, evMsg('required', key)); return; }
        if (typeof v !== 'string') push(key, evMsg('string', key));
        if (values.filter(function (x) { return x === v; }).length > 1) push(key, evMsg('distinct', key));
        if (!((typeof v === 'string' || typeof v === 'number') && /^(platform|community):[1-9][0-9]*$/.test(String(v)))) push(key, evMsg('regex', key));
      });
    }
    if (Object.keys(errors).length) return evInvalid(errors);
    if (!evFindEvent(ctx.state, cid, id, false)) return notFound();
    if (!evHasPurchase(ctx.state, cid, id)) return fail(403, ''); // abort_unless(..., 403): empty message
    return ok({ community_id: cid, destination: '/app/communities/' + cid + '/events/' + id });
  });
  on('GET', '/participant/communities/:cid/events/:eid', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var data = evParticipantEvent(ctx.state, cid, id); // findOrFail without trashed → 404 (:63)
    if (!data) return notFound();
    delete data.from_participant;
    return ok({ event: data, branding: { logo_url: isMember(cid, CURRENT_USER_ID) ? brandingFor(ctx.state, cid).logo_url : null } });
  });

  /* ---------- participant: series and proposals (EventWorkflowController) ---------- */
  on('GET', '/participant/communities/:cid/rituals', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    // :51-52 — can_propose follows positioning; the author of the club can always moderate (CommunityFeed::canModerate).
    return ok({ can_propose: evPositioningComplete(ctx.state, cid), can_moderate: communityById(cid).author_id === CURRENT_USER_ID, rituals: evRitualRows(ctx.state, cid).map(function (r) { return evRitualData(ctx.state, cid, r); }) });
  });
  on('GET', '/participant/communities/:cid/event-proposals', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var own = evProposalRows(ctx.state, cid).filter(function (p) { return Number(p.user_id) === CURRENT_USER_ID; }).sort(function (a, b) { return b.id - a.id; });
    return ok({ can_moderate: communityById(cid).author_id === CURRENT_USER_ID, proposals: own.map(function (p) { return evProposalData(ctx.state, cid, p, false); }) });
  });
  // EventWorkflowController::saveProposal (:146-163): payload validated before authorization.
  function evSaveProposal(ctx, proposalId) {
    var g0 = needUser(); if (g0) return g0;
    var cid = Number(ctx.params.cid); // int route parameter: no model binding, so validation runs before the 404/403
    var raw = evClean(isPlainObject(ctx.body) ? ctx.body : {});
    var c = evCollector();
    ['status', 'return_comment', 'reviewed_by', 'submitted_at', 'reviewed_at', 'price_minor', 'currency'].forEach(function (k) { if (evHas(raw, k)) c.add(k, evMsg('missing', k)); });
    if (c.any()) return evInvalid(c.errors);
    var v = evValidateEvent(ctx.body, { price_minor: 0, currency: 'RUB' });
    if (v.errors) return evInvalid(v.errors);
    var g = needParticipant(cid); if (g) return g;
    if (!evPositioningComplete(ctx.state, cid)) return evInvalid({ positioning: [evText.gate] });
    var d = v.data;
    var values = { title: d.title, cover: d.cover === undefined ? null : d.cover, starts_at: d.starts_at, tz: d.tz, format: d.format, location: d.location, stream_url: d.stream_url, capacity: d.capacity };
    var ts = evIso(now());
    var row;
    if (proposalId !== null) {
      row = evProposalRows(ctx.state, cid).filter(function (p) { return Number(p.id) === proposalId; })[0];
      if (!row || Number(row.user_id) !== CURRENT_USER_ID) return notFound(); // :155-156
      if (row.status !== 'draft' && row.status !== 'returned') return fail(409, ''); // :157
      if (!evHas(v.body, 'cover')) delete values.cover;
      Object.keys(values).forEach(function (k) { row[k] = values[k]; });
      row.updated_at = ts;
    } else {
      row = { id: nextId(ctx.state, 'event_proposal'), community_id: cid, user_id: CURRENT_USER_ID, status: 'draft', return_comment: null, reviewed_by: null, submitted_at: null, reviewed_at: null, event_id: null, created_at: ts, updated_at: ts };
      Object.keys(values).forEach(function (k) { row[k] = values[k]; });
      communityMap(ctx.state, 'proposals', cid).push(row);
    }
    ctx.save();
    var body = { proposal: evProposalData(ctx.state, cid, row, false) };
    return proposalId === null ? created(body) : ok(body);
  }
  on('POST', '/participant/communities/:cid/event-proposals', function (ctx) { return evSaveProposal(ctx, null); });
  on('PUT', '/participant/communities/:cid/event-proposals/:pid', function (ctx) {
    var id = evId(ctx.params.pid); if (id === null) return notFound();
    return evSaveProposal(ctx, id);
  });
  on('POST', '/participant/communities/:cid/event-proposals/:pid/submit', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var id = evId(ctx.params.pid); if (id === null) return notFound();
    if (!evPositioningComplete(ctx.state, cid)) return evInvalid({ positioning: [evText.gate] });
    var row = evProposalRows(ctx.state, cid).filter(function (p) { return Number(p.id) === id; })[0];
    if (!row || Number(row.user_id) !== CURRENT_USER_ID) return notFound(); // :174-176
    if (row.status !== 'draft' && row.status !== 'returned') return fail(409, ''); // :177
    var ts = evIso(now());
    row.status = 'submitted'; row.submitted_at = ts; row.return_comment = null; row.reviewed_by = null; row.reviewed_at = null; row.updated_at = ts;
    ctx.save();
    return ok({ proposal: evProposalData(ctx.state, cid, row, false) });
  });

  /* ---------- author: events (CommunityEventController) ---------- */
  on('GET', '/admin/communities/:cid/events/calendar', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var q = ctx.query;
    var c = evCollector();
    var month = evQ(q, 'month');
    if (!evFilled(month)) c.add('month', evMsg('required', 'month'));
    else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) c.add('month', evMsg('date_format', 'month', { format: 'Y-m' }));
    else if (/^0000-/.test(month)) c.add('month', evMsg('not_regex', 'month'));
    var day = evQ(q, 'day');
    if (day !== undefined && !evDateOk(day)) c.add('day', evMsg('date_format', 'day', { format: 'Y-m-d' }));
    var includeDeleted = evQueryIn(q, 'include_deleted', ['0', '1'], c.add, false) === '1';
    var page = evQueryInt(q, 'page', c.add, false);
    var ritualPage = evQueryInt(q, 'ritual_page', c.add, false);
    if (c.any()) return evInvalid(c.errors);
    if (day && day.indexOf(month + '-') !== 0) return fail(422, ''); // :82 abort_if(..., 422)
    var from = month + '-01';
    var nextMonth = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 1));
    var until = evDayStr(nextMonth.getTime());
    var events = evList(ctx.state, cid, includeDeleted).filter(function (ev) { var d = ev.local_starts_at.slice(0, 10); return d >= from && d < until; });
    var totals = {};
    events.forEach(function (ev) { var d = ev.local_starts_at.slice(0, 10); totals[d] = (totals[d] || 0) + 1; });
    var rituals = [];
    var ritualLast = 1;
    if (!includeDeleted) { // :101-115 — series occurrences only without deleted history
      var occ = [];
      evRitualRows(ctx.state, cid).forEach(function (r) {
        var s = evRitualSchedule(r);
        if (!s || !Array.isArray(s.occurrences)) return;
        s.occurrences.forEach(function (o, pos) {
          if (!o || o.date < from || o.date >= until) return;
          totals[o.date] = (totals[o.date] || 0) + 1;
          occ.push({ id: r.id, name: r.name, date: o.date, starts_at: o.starts_at, ends_at: o.ends_at, tz: s.tz === undefined ? null : s.tz, format: s.format === undefined ? null : s.format, location: s.location === undefined ? null : s.location, pos: pos });
        });
      });
      occ = occ.filter(function (o) { return !day || o.date === day; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id || a.pos - b.pos; });
      var rp = evPaged(occ, ritualPage, 50);
      rituals = rp.data.map(function (o) { return { id: o.id, name: o.name, date: o.date, starts_at: o.starts_at, ends_at: o.ends_at, tz: o.tz, format: o.format, location: o.location }; });
      ritualLast = rp.last_page;
    }
    var dayEvents = events.filter(function (ev) { return !day || ev.local_starts_at.slice(0, 10) === day; })
      .sort(function (a, b) { return a.local_starts_at < b.local_starts_at ? -1 : a.local_starts_at > b.local_starts_at ? 1 : a.id - b.id; });
    var paged = evPaged(dayEvents, page, 50);
    // PHP encodes an empty day_totals array as [] (the client accepts any object).
    return ok({ data: paged.data.map(evEventData), rituals: rituals, day_totals: Object.keys(totals).length ? totals : [], current_page: paged.current_page, last_page: paged.last_page, ritual_page: ritualPage, ritual_last_page: ritualLast });
  });
  on('GET', '/admin/communities/:cid/events', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var q = ctx.query;
    var c = evCollector();
    var page = evQueryInt(q, 'page', c.add, true); // :46-50 (separate validate call with custom messages)
    if (c.any()) return evInvalid(c.errors);
    var includeDeleted = evQueryIn(q, 'include_deleted', ['0', '1'], c.add, false) === '1';
    var upcoming = evQueryIn(q, 'upcoming', ['0', '1'], c.add, false) === '1';
    var search = evQ(q, 'q');
    if (typeof search === 'string' && evLen(search) > 500) c.add('q', evMsg('max_string', 'q', { max: 500 }));
    var format = evQueryIn(q, 'format', evFormats, c.add, true);
    if (c.any()) return evInvalid(c.errors);
    var t = now();
    var list = evList(ctx.state, cid, includeDeleted).filter(function (ev) {
      if (upcoming && ev.starts_ms < t) return false; // starts_at >= now() (:60)
      if (format && ev.format !== format) return false;
      if (search && (ev.title + ' ' + (ev.location || '')).toLowerCase().indexOf(search.toLowerCase()) < 0) return false;
      return true;
    });
    var paged = evPaged(list, page, 20);
    paged.data = paged.data.map(evEventData);
    return ok(paged);
  });
  on('POST', '/admin/communities/:cid/events', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var v = evValidateEvent(ctx.body);
    if (v.errors) return evInvalid(v.errors);
    var c = evCollector();
    evRecurrenceErrors(v.body, c.add); // :225 Recurrence::rules() validated after the event fields
    if (c.any()) return evInvalid(c.errors);
    var starts = evStarts(v.body.local_starts_at, v.data.tz, evHas(v.body, 'recurrence') ? v.body.recurrence : null);
    if (starts.crash) return fail(500, 'Server Error');
    if (starts.errors) return evInvalid(starts.errors);
    if (!evPositioningComplete(ctx.state, cid)) return evInvalid({ positioning: [evText.gate] }); // CommunitySetup::gate
    var first = null;
    starts.list.forEach(function (ms) { var ev = evCreateEvent(ctx.state, cid, v.data, ms); if (!first) first = ev; });
    ctx.save();
    return created({ event: evEventData(first) });
  });
  on('GET', '/admin/communities/:cid/events/:eid/rsvps/export', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    // CommunityEventRsvpController::export (:80-97) + BoundedCsv (comma, quotes when needed, CRLF, no BOM).
    function csvText(s) { return /^[\s\p{Z}\p{C}]*[=+@-]/u.test(s) ? "'" + s : s; }
    function field(v) { if (v === null || v === undefined) return ''; var s = String(v); return /[,"\r\n\t ]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
    var lines = [['event_id', 'event_title', 'starts_at', 'tz', 'event_deleted_at', 'rsvp_id', 'participant_id', 'participant_name', 'rsvp_status', 'attended_at', 'attendance_marked_at', 'rsvp_created_at', 'rsvp_updated_at']];
    evRows(ctx.state, ev.id).forEach(function (r) {
      var u = userById(r.user_id);
      lines.push([ev.id, csvText(ev.title), ev.starts_at, ev.tz, ev.deleted_at, r.id, r.user_id, csvText(u ? u.name : 'Участник №' + r.user_id), r.status, r.attended_at, r.attendance_marked_at, r.created_at, r.updated_at]);
    });
    return blob(lines.map(function (l) { return l.map(field).join(','); }).join('\r\n') + '\r\n', 'text/csv; charset=UTF-8', 'event-' + ev.id + '-rsvps.csv');
  });
  on('PUT', '/admin/communities/:cid/events/:eid/rsvps/:rid/attendance', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid), rid = evId(ctx.params.rid);
    if (id === null || rid === null) return notFound();
    var b = isPlainObject(ctx.body) ? ctx.body : {};
    if (Object.keys(b).some(function (k) { return k !== 'attended'; }) || typeof b.attended !== 'boolean') return evInvalid({ attended: [evText.attendedOnly] }); // :60-62
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    if (ev.deleted_at) return evGone(); // history is read-only (:22)
    var row = evRows(ctx.state, ev.id).filter(function (r) { return r.id === rid; })[0];
    if (!row) return notFound();
    var before = row.attended_at !== null;
    if (before !== b.attended) {
      var ts = evIso(now());
      if (!isPlainObject(ctx.state.attendance)) ctx.state.attendance = {};
      ctx.state.attendance[rid] = { attended_at: b.attended ? ts : null, attendance_marked_at: ts, attendance_marked_by: CURRENT_USER_ID };
      ctx.save();
      row = evRows(ctx.state, ev.id).filter(function (r) { return r.id === rid; })[0];
    }
    var u = userById(row.user_id);
    return ok({ attendance: { id: row.id, user_id: row.user_id, status: row.status, attendance_marked_by: row.attendance_marked_by, name: u ? u.name : 'Участник №' + row.user_id, attended_at: row.attended_at, attendance_marked_at: row.attendance_marked_at, created_at: row.created_at, updated_at: row.updated_at }, event_id: ev.id });
  });
  on('GET', '/admin/communities/:cid/events/:eid/rsvps', function (ctx) {
    var g0 = needUser(); if (g0) return g0;
    if (!communityById(ctx.params.cid)) return notFound();
    var q = ctx.query;
    var c = evCollector(); // :28 — filters are validated before the tenant check
    var page = evQueryInt(q, 'page', c.add, false);
    var search = evQ(q, 'q');
    if (typeof search === 'string' && evLen(search) > 200) c.add('q', evMsg('max_string', 'q', { max: 200 }));
    var status = evQueryIn(q, 'status', evStatuses, c.add, true);
    if (c.any()) return evInvalid(c.errors);
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    var all = evRows(ctx.state, ev.id).map(function (r) {
      var u = userById(r.user_id);
      return { id: r.id, user_id: r.user_id, status: r.status, attendance_marked_by: r.attendance_marked_by, name: evDisplayName(ctx.state, r.user_id), attended_at: r.attended_at, attendance_marked_at: r.attendance_marked_at, created_at: r.created_at, updated_at: r.updated_at, email: evEmail(r.user_id), user_name: u ? u.name : '' };
    });
    var needle = search ? search.toLowerCase() : '';
    var filtered = all.filter(function (r) {
      if (status && r.status !== status) return false;
      return !needle || r.name.toLowerCase().indexOf(needle) >= 0 || r.user_name.toLowerCase().indexOf(needle) >= 0 || (r.email || '').toLowerCase().indexOf(needle) >= 0;
    });
    var paged = evPaged(filtered, page, 10);
    paged.data = paged.data.map(function (r) { var o = {}; Object.keys(r).forEach(function (k) { if (k !== 'user_name') o[k] = r[k]; }); return o; });
    paged.event_total = all.length;
    paged.event = evEventData(ev);
    paged.deleted_at = ev.deleted_at;
    paged.going_count = all.filter(function (r) { return r.status === 'going'; }).length;
    paged.maybe_count = all.filter(function (r) { return r.status === 'maybe'; }).length;
    paged.attended_count = all.filter(function (r) { return r.attended_at !== null; }).length;
    paged.next_ritual = evNextRitual(ctx.state, Number(ctx.params.cid), ev);
    return ok(paged);
  });
  on('GET', '/admin/communities/:cid/events/:eid', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    if (ev.deleted_at) return evGone(); // :38
    return ok({ event: evEventData(ev) });
  });
  on('PUT', '/admin/communities/:cid/events/:eid', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var ev = evFindEvent(ctx.state, cid, id, true); // :246 findOrFail withTrashed before validation
    if (!ev) return notFound();
    var v = evValidateEvent(ctx.body);
    if (v.errors) return evInvalid(v.errors);
    if (ev.deleted_at) return evGone();
    if (!evPositioningComplete(ctx.state, cid)) return evInvalid({ positioning: [evText.gate] });
    var rows = evRows(ctx.state, ev.id);
    var occupied = rows.filter(function (r) { return r.status === 'going'; }).length;
    if (v.data.capacity !== null && v.data.capacity < occupied) return fail(409, evText.capacityBelow); // :254
    if (ev.price_minor === 0 && v.data.price_minor > 0 && rows.length) return fail(409, evText.paidWithRsvps); // :255 (any answer, "no" included)
    evApplyEdit(ctx.state, ev, v.data);
    ctx.save();
    return ok({ event: evEventData(evFindEvent(ctx.state, cid, id, true)) });
  });
  on('DELETE', '/admin/communities/:cid/events/:eid', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var id = evId(ctx.params.eid); if (id === null) return notFound();
    var ev = evFindEvent(ctx.state, ctx.params.cid, id, true);
    if (!ev) return notFound();
    if (ev.deleted_at) return evGone();
    evApplyEdit(ctx.state, ev, { deleted_at: evIso(now()) }); // soft delete; RSVPs stay for the roster history
    ctx.save();
    return ok({ deleted_event_id: id });
  });

  /* ---------- author: series (rituals) and proposal review (EventWorkflowController) ---------- */
  on('GET', '/admin/communities/:cid/rituals', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    return ok({ can_propose: false, can_moderate: true, rituals: evRitualRows(ctx.state, cid).map(function (r) { return evRitualData(ctx.state, cid, r); }) });
  });
  function evSaveRitual(ctx, ritualId) {
    var g0 = needUser(); if (g0) return g0;
    var cid = Number(ctx.params.cid);
    var input = evRitualInput(ctx.body); // :90 validated before authorization (int route parameter, no binding)
    if (input.crash) return fail(500, 'Server Error');
    if (input.errors) return evInvalid(input.errors);
    var g = needAuthor(cid); if (g) return g;
    if (!evPositioningComplete(ctx.state, cid)) return evInvalid({ positioning: [evText.gate] });
    var d = input.data;
    if (d.event_ids) {
      var live = evList(ctx.state, cid, false).map(function (ev) { return ev.id; });
      if (d.event_ids.filter(function (x) { return live.indexOf(x) >= 0; }).length !== d.event_ids.length) return evInvalid({ event_ids: [evText.eventIds] }); // :93
    }
    var ts = evIso(now());
    var row;
    if (ritualId !== null) {
      row = evRitualRows(ctx.state, cid).filter(function (r) { return Number(r.id) === ritualId; })[0];
      if (!row) return notFound();
      row = (ctx.state.rituals[cid] || []).filter(function (r) { return r && Number(r.id) === ritualId; })[0];
    } else {
      row = { id: nextId(ctx.state, 'ritual'), community_id: cid, event_ids: [], schedule: null, created_at: ts };
      communityMap(ctx.state, 'rituals', cid).push(row);
    }
    ['name', 'schedule_description', 'host', 'template', 'artifact'].forEach(function (k) { row[k] = d[k]; });
    if (d.schedule) row.schedule = d.schedule; // schedule kept when no dates are sent (:69, :84)
    if (d.event_ids) row.event_ids = d.event_ids;
    row.updated_at = ts;
    ctx.save();
    var body = { ritual: evRitualData(ctx.state, cid, row) };
    return ritualId === null ? created(body) : ok(body);
  }
  on('POST', '/admin/communities/:cid/rituals', function (ctx) { return evSaveRitual(ctx, null); });
  on('PUT', '/admin/communities/:cid/rituals/:rid', function (ctx) {
    var id = evId(ctx.params.rid); if (id === null) return notFound();
    return evSaveRitual(ctx, id);
  });
  on('GET', '/admin/communities/:cid/event-proposals', function (ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    // :111-113 — moderators see every proposal of the club, drafts included (submitter hidden for drafts).
    var rows = evProposalRows(ctx.state, cid).slice().sort(function (a, b) { return b.id - a.id; });
    return ok({ can_moderate: true, proposals: rows.map(function (p) { return evProposalData(ctx.state, cid, p, true); }) });
  });
  function evReview(ctx, transition) {
    var g0 = needUser(); if (g0) return g0;
    var cid = Number(ctx.params.cid);
    var id = evId(ctx.params.pid); if (id === null) return notFound();
    var comment = null;
    if (transition === 'return') { // :169-172 — validated before authorization
      var b = evClean(isPlainObject(ctx.body) ? ctx.body : {});
      if (!evFilled(b.comment)) return evInvalid({ comment: [evMsg('required', 'comment')] });
      if (typeof b.comment !== 'string') return evInvalid({ comment: [evMsg('string', 'comment')] });
      if (evLen(b.comment) > 4000) return evInvalid({ comment: [evMsg('max_string', 'comment', { max: 4000 })] });
      comment = b.comment.replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, ''); // :170 PHP trim()
      if (comment === '') return evInvalid({ comment: [evText.returnReason] });
    }
    var g = needAuthor(cid); if (g) return g;
    if (!evPositioningComplete(ctx.state, cid)) return evInvalid({ positioning: [evText.gate] });
    var row = evProposalRows(ctx.state, cid).filter(function (p) { return Number(p.id) === id; })[0];
    if (!row) return notFound();
    if (transition === 'publish' && row.status === 'published') { // :180 — idempotent while the event lives
      if (!row.event_id || !evFindEvent(ctx.state, cid, row.event_id, false)) return evGone();
      return ok({ proposal: evProposalData(ctx.state, cid, row, false) });
    }
    if (row.status !== 'submitted') return fail(409, ''); // :181
    var ts = evIso(now());
    if (transition === 'publish') { // :183-188 — free event created from the proposal
      var startMs = Date.parse(row.starts_at);
      var ev = evCreateEvent(ctx.state, cid, { title: row.title, cover: row.cover || null, tz: row.tz, format: row.format, location: row.location == null ? null : row.location, stream_url: row.stream_url == null ? null : row.stream_url, capacity: row.capacity == null ? null : Number(row.capacity), price_minor: 0, audience: null, preparation: null, agenda: null }, isNaN(startMs) ? now() : startMs);
      row.event_id = ev.id;
    }
    row.status = transition === 'publish' ? 'published' : 'returned';
    row.return_comment = comment;
    row.reviewed_by = CURRENT_USER_ID;
    row.reviewed_at = ts;
    row.updated_at = ts;
    ctx.save();
    return ok({ proposal: evProposalData(ctx.state, cid, row, false) });
  }
  on('POST', '/admin/communities/:cid/event-proposals/:pid/return', function (ctx) { return evReview(ctx, 'return'); });
  on('POST', '/admin/communities/:cid/event-proposals/:pid/publish', function (ctx) { return evReview(ctx, 'publish'); });

  /* =====================================================================
   * 50-materials — knowledge base and club curriculum.
   * Participant: library (start/library/search/categories), reader (show/open/position/save),
   *   attachments (view/file/follow/native-download), resume, curriculum with task completion.
   * Author: materials CRUD with pricing (material tariffs), cohort access, file/video upload,
   *   inline article media, categories, curriculum editor; manual material grants (CRM).
   * Server sources (work tree): app/Actions/KnowledgeBase.php (KB), MaterialTariff.php (MT),
   *   MaterialResume.php (MR), ClubCurriculum.php (CC), KnowledgeVideos.php (KV),
   *   KnowledgeInlineMedia.php (KIM), CommunityCrm.php (CRM); controllers
   *   Http/Controllers/CommunityKnowledgeController.php (CKC), ParticipantKnowledgeController.php (PKC),
   *   ClubCurriculumController.php (CCC), CommunityCrmController.php (CCRM),
   *   NativeMaterialDownloadController.php (NMD). Messages: lang/ru/server.php, lang/ru/validation.php.
   * State (owned): materials {cid: [row]}, curriculum {cid: [period]}, curriculumDone {cid: [periodId]},
   *   materialGrants {cid: [{user_id, material_id, created_at}]}. The material tariff, the reading
   *   position and the bookmark of a material live inside its row (the only viewer is user 12).
   * Exported helpers: materialsFor(state, cid), participantMaterialsFor(state, cid); prefixed extra:
   *   matMemberMaterials(state, cid, uid) for the CRM member card.
   * ===================================================================== */
  var MAT_TYPES = ['recording', 'guide', 'template', 'article', 'start_here'];
  var MAT_FORMATS = ['article', 'link', 'file', 'video'];
  // KB.php:46,321-324 (extension → stored MIME; the server sniffs content, the mock trusts the extension).
  var MAT_FILE_TYPES = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip'
  };
  var MAT_VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', '3gp']; // KV.php:39
  var MAT_ATTRS = { title: '«Название»', description: '«Описание»', category: '«Категория получателя»', file: '«Файл»' }; // lang/ru/validation.php attributes
  var MAT_URL_MESSAGE = 'Укажите HTTPS-ссылку без логина и пароля, например example.com/guide. Протокол HTTPS можно опустить.';
  var MAT_FORBIDDEN = ['id', 'community_id', 'created_by', 'file_path', 'file_name', 'file_size', 'file_mime', 'video_generation', 'video_status', 'video_error', 'video_pending_name', 'video_ready', 'created_at', 'updated_at', 'deleted_at']; // KB.php:212
  // Fallback competency dictionary when 70-author does not provide Settings.competency_suggestions.
  var MAT_SUGGESTIONS = {
    1: ['Интервью', 'Исследования', 'Гипотезы', 'Продажи', 'Метрики', 'Онбординг', 'Ценообразование', 'Чек-листы', 'Найм'],
    2: ['Портфолио', 'Собеседования', 'Презентация кейса', 'Тестовые задания']
  };
  var matIssuedMedia = {}; // inline media ids issued in this page session (bytes are never stored)
  var matMediaSeq = 0;

  /* ---------- small utilities ---------- */
  function matHas(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function matIsObject(v) { return Object.prototype.toString.call(v) === '[object Object]'; }
  function matNowIso() { return new Date(now()).toISOString(); }
  function matMonth() { return dateAt(0).slice(0, 7); }
  function matHash(text) {
    // Deterministic 64-hex digest standing in for sha256 (content_version, tariff version).
    var out = '';
    for (var round = 0; round < 8; round++) {
      var h = (0x811c9dc5 ^ Math.imul(round + 1, 0x9e3779b1)) >>> 0;
      for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
      h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
      out += ('0000000' + (h >>> 0).toString(16)).slice(-8);
    }
    return out;
  }
  function matUuid() {
    var h = matHash('inline-media:' + now() + ':' + (++matMediaSeq));
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-8' + h.slice(17, 20) + '-' + h.slice(20, 32);
  }
  function matBase64(b64) {
    var map = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var s = b64.replace(/[^A-Za-z0-9+/]/g, '');
    var bytes = [];
    for (var i = 0; i < s.length; i += 4) {
      var a = map.indexOf(s.charAt(i)), b = map.indexOf(s.charAt(i + 1));
      var c = i + 2 < s.length ? map.indexOf(s.charAt(i + 2)) : -1, d = i + 3 < s.length ? map.indexOf(s.charAt(i + 3)) : -1;
      var n = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
      bytes.push((n >> 16) & 255);
      if (c >= 0) bytes.push((n >> 8) & 255);
      if (d >= 0) bytes.push(n & 255);
    }
    return new Uint8Array(bytes);
  }
  function matBytes(uri) {
    var comma = uri.indexOf(',');
    var meta = uri.slice(5, comma), payload = uri.slice(comma + 1);
    if (/;base64$/.test(meta)) return matBase64(payload);
    var text = decodeURIComponent(payload);
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text) : text;
  }
  function matFileResponse(bytes, type, name, inline) {
    var headers = { 'Content-Type': type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    var ascii = String(name || 'material').replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_');
    headers['Content-Disposition'] = inline ? 'inline' : 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + encodeURIComponent(name || 'material');
    return new Response(typeof Blob !== 'undefined' ? new Blob([bytes], { type: type }) : bytes, { status: 200, headers: headers });
  }
  // Laravel TrimStrings + ConvertEmptyStringsToNull (bootstrap/app.php:16-17 keep both for materials).
  function matNorm(v) {
    if (typeof v === 'string') { var t = v.replace(/^[\s﻿​‎]+|[\s﻿​‎]+$/g, ''); return t === '' ? null : t; }
    if (Array.isArray(v)) return v.map(matNorm);
    if (matIsObject(v)) { var o = {}; Object.keys(v).forEach(function (k) { o[k] = matNorm(v[k]); }); return o; }
    return v;
  }
  function matQuery(ctx) { var o = {}; ctx.query.forEach(function (value, key) { o[key] = value; }); return matNorm(o); }
  function matIsFile(v) { return v !== null && typeof v === 'object' && typeof v.size === 'number' && typeof v.name === 'string'; }
  function matExt(name) { var m = /\.([^.]+)$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
  function matSafeName(name, limit, fallback) {
    // KB.php:327-329, KV.php:44
    var clean = String(name || '').replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/^[. ]+|[. ]+$/g, '');
    clean = Array.from(clean).slice(0, limit).join('');
    return clean || fallback;
  }

  /* ---------- Laravel-style validation (first failing rule per attribute) ---------- */
  function matAttr(field) { return MAT_ATTRS[field] || String(field).replace(/_/g, ' '); }
  function matLen(s) { return Array.from(s).length; }
  function matIsInt(v) { return (typeof v === 'number' && isFinite(v) && Math.floor(v) === v) || (typeof v === 'string' && /^[+-]?\d+$/.test(v)); }
  function matIsNum(v) { return (typeof v === 'number' && isFinite(v)) || (typeof v === 'string' && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v)); }
  function matIsBool(v) { return [true, false, 0, 1, '0', '1'].indexOf(v) >= 0; }
  function matBool(v) { return v === true || v === 1 || v === '1'; }
  function matBlank(v) { return v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0) || (matIsObject(v) && Object.keys(v).length === 0); }
  function matValidDate(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return false;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }
  function matRule(errors, data, field, rules, label) {
    var present = matHas(data, field);
    var v = present ? data[field] : undefined;
    var name = label === undefined ? String(field) : label;
    var attr = matAttr(name);
    var kind = rules.indexOf('integer') >= 0 || rules.indexOf('numeric') >= 0 ? 'numeric' : rules.indexOf('array') >= 0 ? 'array' : 'string';
    if (rules.indexOf('sometimes') >= 0 && !present) return true;
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i], arg = null, colon = rule.indexOf(':');
      if (colon > 0) { arg = rule.slice(colon + 1); rule = rule.slice(0, colon); }
      var msg = null;
      if (rule === 'sometimes') continue;
      if (rule === 'missing') { if (present) msg = 'Значение поля ' + attr + ' должно отсутствовать.'; }
      else if (rule === 'required') { if (matBlank(v)) msg = 'Поле ' + attr + ' обязательно.'; }
      else if (rule === 'required_with') { if (matBlank(v)) msg = 'Поле ' + attr + ' обязательно для заполнения, когда ' + arg + ' указано.'; }
      else if (rule === 'present') { if (!present) msg = 'Значение поля ' + attr + ' должно быть.'; }
      else if (rule === 'nullable') { if (v === null) return true; }
      else if (!present) { continue; }
      else if (rule === 'string') { if (typeof v !== 'string') msg = 'Значение поля ' + attr + ' должно быть строкой.'; }
      else if (rule === 'integer') { if (!matIsInt(v)) msg = 'Значение поля ' + attr + ' должно быть целым числом.'; }
      else if (rule === 'numeric') { if (!matIsNum(v)) msg = 'Значение поля ' + attr + ' должно быть числом.'; }
      else if (rule === 'boolean') { if (!matIsBool(v)) msg = 'Значение поля ' + attr + ' должно быть логического типа.'; }
      else if (rule === 'array') { if (!Array.isArray(v)) msg = 'Значение поля ' + attr + ' должно быть массивом.'; }
      else if (rule === 'object') { if (!matIsObject(v)) msg = 'Значение поля ' + attr + ' должно быть массивом.'; }
      else if (rule === 'in') { if (arg.split(',').indexOf(String(v)) < 0) msg = 'Значение поля ' + attr + ' отсутствует в списке разрешённых.'; }
      else if (rule === 'nonblank') { if (typeof v !== 'string' || !/\S/u.test(v)) msg = 'Значение поля ' + attr + ' имеет некорректный формат.'; }
      else if (rule === 'month') { if (typeof v !== 'string' || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(v)) msg = 'Значение поля ' + attr + ' имеет некорректный формат.'; }
      else if (rule === 'hex') { if (typeof v !== 'string' || !/^[a-f0-9]+$/.test(v)) msg = 'Значение поля ' + attr + ' имеет некорректный формат.'; }
      else if (rule === 'date') { if (typeof v !== 'string' || !matValidDate(v)) msg = 'Значение поля ' + attr + ' должно соответствовать формату даты: Y-m-d.'; }
      else if (rule === 'size') { if (typeof v !== 'string' || matLen(v) !== Number(arg)) msg = 'Количество символов в поле ' + attr + ' должно быть равным ' + arg + '.'; }
      else if (rule === 'max' || rule === 'min') {
        var size = kind === 'numeric' ? Number(v) : kind === 'array' ? (Array.isArray(v) ? v.length : 0) : (typeof v === 'string' ? matLen(v) : 0);
        var limit = Number(arg);
        if (rule === 'max' && size > limit) msg = kind === 'numeric' ? 'Значение поля ' + attr + ' не может быть больше ' + arg + '.' : kind === 'array' ? 'Количество элементов в поле ' + attr + ' не может превышать ' + arg + '.' : 'Количество символов в значении поля ' + attr + ' не может превышать ' + arg + '.';
        if (rule === 'min' && size < limit) msg = kind === 'numeric' ? 'Значение поля ' + attr + ' должно быть не меньше ' + arg + '.' : kind === 'array' ? 'Количество элементов в поле ' + attr + ' должно быть не меньше ' + arg + '.' : 'Количество символов в поле ' + attr + ' должно быть не меньше ' + arg + '.';
      }
      if (msg) { errors[name] = [msg]; return false; }
    }
    return true;
  }
  function matFailed(errors) { return Object.keys(errors).length > 0; }
  function matNormalizeUrl(value) {
    // app/Support/UserEnteredUrl.php: a bare domain gets https://
    return /^(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]+(?::[0-9]+)?(?:[/?#]|$)/u.test(value) ? 'https://' + value : value;
  }
  function matHttpsUrl(value) {
    // KB.php:197-199: url:https, no credentials, no control characters or backslashes.
    if (!/^https:\/\//i.test(value) || /[\x00-\x20\x7f\\]/.test(value)) return false;
    try { var u = new URL(value); return u.protocol === 'https:' && Boolean(u.hostname) && !u.username && !u.password; } catch (e) { return false; }
  }

  /* ---------- cross-module lookups (guarded) ---------- */
  function matCohorts(state, cid) {
    if (typeof cohortsFor === 'function') { var list = cohortsFor(state, cid); if (Array.isArray(list)) return list; }
    var raw = state.groups && state.groups[cid];
    return Array.isArray(raw) ? raw : [];
  }
  function matInCohort(state, cid, cohortId, uid) {
    if (cohortId === null || cohortId === undefined) return false;
    if (typeof isInCohort === 'function') return Boolean(isInCohort(state, cid, Number(cohortId), uid));
    var group = matCohorts(state, cid).filter(function (g) { return Number(g.id) === Number(cohortId); })[0];
    return Boolean(group && Array.isArray(group.members) && group.members.map(Number).indexOf(Number(uid)) >= 0);
  }
  function matPayments(state) {
    if (typeof paymentsFor === 'function') { var list = paymentsFor(state); if (Array.isArray(list)) return list; }
    return Array.isArray(state.extraPayments) ? state.extraPayments : [];
  }
  function matEvents(state, cid) {
    var list = typeof eventsFor === 'function' ? eventsFor(state, cid) : [];
    return (Array.isArray(list) ? list : []).filter(function (e) { return e && !e.deleted_at; })
      .map(function (e) { return { id: Number(e.id), title: e.title, starts_at: e.starts_at || null }; });
  }
  function matSettings(state, cid) { return typeof settingsFor === 'function' ? settingsFor(state, cid) : null; }
  function matSuggestions(state, cid) {
    var s = matSettings(state, cid);
    if (s && Array.isArray(s.competency_suggestions) && s.competency_suggestions.length) return s.competency_suggestions.slice();
    return (MAT_SUGGESTIONS[cid] || []).slice();
  }
  function matIsAuthor(cid) { var c = communityById(cid); return Boolean(c && c.author_id === CURRENT_USER_ID); }
  // Author mutations require completed positioning: KB.php:19 → CommunitySetup.php:84-88.
  function matGate(state, cid) {
    var s = matSettings(state, cid);
    var complete = s && typeof s.positioning_complete === 'boolean' ? s.positioning_complete : Boolean((communityById(cid) || {}).positioning_complete);
    return complete ? null : invalid({ positioning: ['Сначала завершите позиционирование.'] });
  }
  // CommunityFeed.php:47: X-Expected-User-Id must match the session user (409).
  function matExpected(ctx) {
    var h = ctx.init && ctx.init.headers, v = null;
    if (h && typeof h.get === 'function') v = h.get('X-Expected-User-Id'); else if (h) v = h['X-Expected-User-Id'];
    return v !== null && v !== undefined && String(v) !== String(CURRENT_USER_ID) ? conflict('Аккаунт изменился. Обновите страницу.') : null;
  }
  function matAuthorGuard(ctx) { return needAuthor(ctx.params.cid) || matExpected(ctx); }
  function matMemberGuard(ctx) { return needParticipant(ctx.params.cid) || matExpected(ctx); }
  // expected_user_id query on attachment URLs: KB.php:360, PKC.php:180 (401 on mismatch).
  function matExpectedQuery(ctx) {
    var v = ctx.query.get('expected_user_id');
    return v !== null && v !== String(CURRENT_USER_ID) ? fail(401, '') : null;
  }

  /* ---------- rows, visibility, purchase ---------- */
  function matRecs(state, cid) { return communityMap(state, 'materials', cid); }
  function matFind(state, cid, id) {
    if (!/^\d+$/.test(String(id))) return null;
    var n = Number(id);
    return matRecs(state, cid).filter(function (r) { return r.id === n && !r.deleted_at; })[0] || null;
  }
  function matByIdDesc(a, b) { return b.id - a.id; }
  function matPaidTariff(rec) { return rec.tariff && !rec.tariff.released_at ? rec.tariff : null; }
  // KB.php:28-35 — published, not deleted, community access or the viewer is in the cohort.
  function matVisible(state, cid, rec, uid) {
    return !rec.deleted_at && rec.status === 'published' && (rec.access === 'community' || (rec.access === 'cohort' && matInCohort(state, cid, rec.cohort_id, uid)));
  }
  function matGranted(state, cid, rec, uid) {
    var grants = (state.materialGrants && state.materialGrants[cid]) || [];
    return grants.some(function (g) { return Number(g.material_id) === rec.id && Number(g.user_id) === Number(uid); });
  }
  // PaymentAccess.php:122-130 — succeeded + fulfilled + not revoked purchase of this material.
  function matPurchased(state, cid, rec, uid) {
    return matPayments(state).some(function (p) {
      return p && p.kind === 'material' && Number(p.subject_id) === rec.id && p.status === 'succeeded' && p.fulfillment_status === 'completed' && !p.access_revoked_at
        && (p.community_id === undefined || p.community_id === null || Number(p.community_id) === Number(cid))
        && (p.buyer_user_id === undefined || p.buyer_user_id === null || Number(p.buyer_user_id) === Number(uid));
    });
  }
  // KB.php:73-83 — a paid material needs a manual material grant or a purchase (membership never suffices).
  function matAccessible(state, cid, rec, uid) { return !matPaidTariff(rec) || matGranted(state, cid, rec, uid) || matPurchased(state, cid, rec, uid); }
  function matPreviewKind(rec) {
    // KB.php:48-54
    if (rec.format === 'video') return 'video';
    if (rec.format !== 'file') return null;
    if (rec.file_mime === 'application/pdf') return 'pdf';
    return ['image/jpeg', 'image/png', 'image/webp'].indexOf(rec.file_mime) >= 0 ? 'image' : null;
  }
  // KB.php:56-71 materialData (author shape, also the participant "opened" shape).
  function matData(rec) {
    var kind = matPreviewKind(rec);
    return {
      id: rec.id, community_id: rec.community_id, title: rec.title, description: rec.description, category: rec.category, type: rec.type, format: rec.format,
      body: rec.body, url: rec.url, file_name: rec.file_name, file_size: rec.file_size, access: rec.access, cohort_id: rec.cohort_id, status: rec.status,
      created_at: rec.created_at, updated_at: rec.updated_at, competency_tags: (rec.competency_tags || []).slice(), download_allowed: Boolean(rec.download_allowed),
      preview_kind: kind, inline_viewable: kind !== null, featured_month: rec.featured_month || null,
      video_status: rec.video_status || null, video_error: rec.video_error || null, video_pending_name: rec.video_pending_name || null,
      video_ready: rec.format === 'video' && Boolean(rec.file_path)
    };
  }
  // MR.php:96-106 — content_version and the saved reading position (articles only).
  function matVersion(rec) { return matHash(JSON.stringify([rec.format, rec.body, rec.url, rec.file_path || null])); }
  function matPosition(rec) {
    var version = matVersion(rec);
    var saved = rec.reading;
    return { content_version: version, reading_position: rec.format === 'article' && saved && saved.content_version === version ? Number(saved.position) : 0 };
  }
  // KB.php:117-130 participantData.
  function matParticipantData(state, cid, rec, uid) {
    var tariff = matPaidTariff(rec);
    if (!matAccessible(state, cid, rec, uid)) {
      // An offer exists only for an active tariff and an eligible member (PaymentAccess.php:66-92).
      var offer = Boolean(tariff && tariff.active && isMember(cid, uid) && matVisible(state, cid, rec, uid));
      return {
        id: rec.id, community_id: rec.community_id, title: rec.title, description: rec.description, category: rec.category,
        competency_tags: (rec.competency_tags || []).slice(), type: rec.type, format: rec.format, access: rec.access, created_at: rec.created_at,
        purchase_required: true, purchase_available: offer, purchase_paused: !offer && Boolean(tariff && !tariff.active), is_paid: true,
        // Server: price_minor only with a sellable offer (null while paused) and no `body` key at all (KB.php:126);
        // tests/browser/demo-contract.mjs:78-81 asserts price_minor for a paused sale and body === null.
        price_minor: tariff ? tariff.amount_minor : null, currency: 'RUB', body: null
      };
    }
    var data = matData(rec);
    data.saved = Boolean(rec.saved);
    data.purchase_required = false;
    data.purchase_available = false;
    data.is_paid = Boolean(tariff);
    data.price_minor = tariff ? tariff.amount_minor : null;
    data.currency = 'RUB';
    return data;
  }
  // KB.php:132-139 — featured this month, visible, without purchase gate; ordered by id.
  function matFeatured(state, cid) {
    var month = matMonth();
    return matRecs(state, cid).filter(function (r) { return matVisible(state, cid, r, CURRENT_USER_ID) && r.featured_month === month; })
      .sort(function (a, b) { return a.id - b.id; })
      .map(function (r) { return matParticipantData(state, cid, r, CURRENT_USER_ID); })
      .filter(function (m) { return !m.purchase_required; });
  }

  /* ---------- material tariffs (MT.php) ---------- */
  function matTariffVersion(t) { return matHash(JSON.stringify([t.id, t.title, t.amount_minor, Boolean(t.active), t.updated_at, t.rev || 0])); }
  function matTariffRow(cid, rec, t) {
    return { id: t.id, community_id: cid, seller_user_id: CURRENT_USER_ID, kind: 'material', subject_id: rec.id, title: t.title, amount_minor: t.amount_minor, active: Boolean(t.active), archived_at: null, material_released_at: null, created_at: t.created_at, updated_at: t.updated_at };
  }
  // MT.php:15-36 — the single community author is the seller (PaymentAccess.php:41-45), so editable is true.
  function matPricing(cid, rec) {
    var t = matPaidTariff(rec);
    return { paid: Boolean(t), editable: true, tariff: t ? matTariffRow(cid, rec, t) : null, version: t ? matTariffVersion(t) : null };
  }
  function matListPricing(rec) {
    var t = matPaidTariff(rec);
    return { paid: Boolean(t), tariff: t ? { amount_minor: t.amount_minor, active: Boolean(t.active) } : null }; // KB.php:162-166
  }

  /* ---------- listings ---------- */
  function matPage(list, page) {
    var size = 20;
    var last = Math.max(1, Math.ceil(list.length / size));
    return { data: list.slice((page - 1) * size, page * size), current_page: page, last_page: last, total: list.length }; // KB.php:187-190
  }
  function matListFilters(input, search) {
    var e = {};
    if (search) {
      // PKC.php:109
      matRule(e, input, 'q', ['required', 'string', 'max:200', 'nonblank']);
      matRule(e, input, 'page', ['sometimes', 'integer', 'in:1']);
    }
    // KB.php:143
    matRule(e, input, 'page', ['sometimes', 'integer', 'min:1', 'max:2147483647']);
    matRule(e, input, 'category', ['sometimes', 'string', 'max:80']);
    matRule(e, input, 'q', ['sometimes', 'nullable', 'string', 'max:200']);
    matRule(e, input, 'type', ['sometimes', 'in:' + MAT_TYPES.join(',')]);
    return e;
  }
  function matListing(state, cid, input, manage) {
    var list = matRecs(state, cid).filter(function (r) { return manage ? !r.deleted_at : matVisible(state, cid, r, CURRENT_USER_ID); });
    if (input.category !== undefined && input.category !== null) list = list.filter(function (r) { return r.category === input.category; });
    if (input.type !== undefined && input.type !== null) list = list.filter(function (r) { return r.type === input.type; });
    var q = String(input.q || '').trim().toLowerCase();
    if (q) {
      list = list.filter(function (r) {
        // KB.php:150-154 — the author searches title+description+category, the participant title or description.
        if (manage) return (r.title + ' ' + (r.description || '') + ' ' + r.category).toLowerCase().indexOf(q) >= 0;
        return r.title.toLowerCase().indexOf(q) >= 0 || (r.description !== null && r.description !== undefined && r.description.toLowerCase().indexOf(q) >= 0);
      });
    }
    list.sort(matByIdDesc);
    var result = matPage(list, Number(input.page || 1));
    result.data = result.data.map(function (r) {
      if (!manage) return matParticipantData(state, cid, r, CURRENT_USER_ID);
      var item = matData(r);
      item.pricing = matListPricing(r);
      return item;
    });
    // KB.php:169-172 — flags follow authorship, also on the participant endpoint (user 12 authors club 1).
    result.can_manage = matIsAuthor(cid);
    result.can_configure = matIsAuthor(cid);
    if (manage) result.competency_suggestions = matSuggestions(state, cid);
    else result.featured_materials = matFeatured(state, cid);
    return result;
  }
  function matCategories(state, cid, input, manage) {
    var q = String(input.q || '').trim().toLowerCase();
    var seen = {};
    matRecs(state, cid).forEach(function (r) {
      if (manage ? r.deleted_at : !matVisible(state, cid, r, CURRENT_USER_ID)) return;
      if (q && r.category.toLowerCase().indexOf(q) < 0) return;
      seen[r.category] = true;
    });
    var list = Object.keys(seen).sort(function (a, b) { return a.localeCompare(b, 'ru'); });
    return matPage(list, Number(input.page || 1)); // KB.php:175-185
  }
  function matCategoryInput(ctx) {
    var input = matQuery(ctx), e = {};
    matRule(e, input, 'q', ['nullable', 'string', 'max:80']);
    matRule(e, input, 'page', ['sometimes', 'integer', 'min:1', 'max:2147483647']);
    return { input: input, errors: e };
  }

  /* ---------- material input (KB.php:192-226) ---------- */
  function matMaterialInput(raw) {
    var b = matNorm(matIsObject(raw) ? raw : {});
    if (typeof b.url === 'string') b.url = matNormalizeUrl(b.url);
    var e = {};
    matRule(e, b, 'title', ['required', 'string', 'max:160', 'nonblank']);
    // Server rule is 'present|nullable' (KB.php:195); demo-contract.mjs:61 omits description, so absence is accepted as ''.
    matRule(e, b, 'description', ['nullable', 'string', 'max:2000']);
    matRule(e, b, 'category', ['required', 'string', 'max:80', 'nonblank']);
    matRule(e, b, 'type', ['required', 'in:' + MAT_TYPES.join(',')]);
    matRule(e, b, 'format', ['required', 'in:' + MAT_FORMATS.join(',')]);
    matRule(e, b, 'body', ['nullable', 'string', 'max:100000']);
    if (matRule(e, b, 'url', ['nullable', 'string', 'max:2048']) && typeof b.url === 'string' && !matHttpsUrl(b.url)) e.url = [MAT_URL_MESSAGE];
    matRule(e, b, 'access', ['required', 'in:community,cohort']);
    matRule(e, b, 'cohort_id', ['nullable', 'integer', 'min:1']);
    matRule(e, b, 'status', ['required', 'in:draft,published']);
    if (matRule(e, b, 'competency_tags', ['sometimes', 'array', 'max:20']) && Array.isArray(b.competency_tags)) {
      b.competency_tags.forEach(function (tag, i) { matRule(e, b.competency_tags, i, ['required', 'string', 'max:80', 'nonblank'], 'competency_tags.' + i); });
    }
    matRule(e, b, 'download_allowed', ['sometimes', 'boolean']);
    var pricing = null;
    if (matRule(e, b, 'pricing', ['sometimes', 'required', 'object']) && matHas(b, 'pricing')) {
      var p = b.pricing;
      var extra = Object.keys(p).filter(function (k) { return ['id', 'version', 'amount_minor', 'active', 'free'].indexOf(k) < 0; });
      if (extra.length) e.pricing = ['Значение поля pricing должно быть массивом.'];
      else {
        var release = p.free === true;
        if (matHas(p, 'free')) {
          if (matBlank(p.free)) e['pricing.free'] = ['Поле pricing.free обязательно.'];
          else if (p.free !== true) e['pricing.free'] = ['Для бесплатного доступа явно выберите снятие цены.'];
        }
        matRule(e, p, 'id', ['nullable', 'integer', 'min:1'], 'pricing.id');
        if (!matBlank(p.id)) matRule(e, p, 'version', ['required_with:pricing.id', 'nullable', 'string', 'size:64'], 'pricing.version');
        else matRule(e, p, 'version', ['nullable', 'string', 'size:64'], 'pricing.version');
        if (release) {
          matRule(e, p, 'amount_minor', ['missing'], 'pricing.amount_minor');
          matRule(e, p, 'active', ['missing'], 'pricing.active');
        } else {
          matRule(e, p, 'amount_minor', ['required_with:pricing', 'integer', 'min:1', 'max:999999999'], 'pricing.amount_minor');
          matRule(e, p, 'active', ['required_with:pricing', 'boolean'], 'pricing.active');
        }
        pricing = release ? { id: p.id === null || p.id === undefined ? null : Number(p.id), version: p.version === undefined ? null : p.version, free: true }
          : { id: p.id === null || p.id === undefined ? null : Number(p.id), version: p.version === undefined ? null : p.version, amount_minor: Number(p.amount_minor), active: matBool(p.active) };
      }
    }
    matRule(e, b, 'featured_month', ['sometimes', 'nullable', 'string', 'month']);
    MAT_FORBIDDEN.forEach(function (f) { matRule(e, b, f, ['missing']); });
    if (matFailed(e)) return { errors: e };
    var data = {
      title: b.title, description: b.description === undefined || b.description === null ? '' : b.description, category: b.category, type: b.type, format: b.format,
      body: b.format === 'article' ? (b.body === undefined ? null : b.body) : null,
      url: b.format === 'link' ? (b.url === undefined ? null : b.url) : null,
      access: b.access, cohort_id: b.access === 'cohort' && b.cohort_id !== undefined && b.cohort_id !== null ? Number(b.cohort_id) : null, status: b.status
    };
    if (matHas(b, 'competency_tags')) {
      var seen = {};
      data.competency_tags = [];
      b.competency_tags.forEach(function (tag) { var k = tag.toLowerCase(); if (!seen[k]) { seen[k] = true; data.competency_tags.push(tag); } });
    }
    if (matHas(b, 'download_allowed')) data.download_allowed = matBool(b.download_allowed);
    if (matHas(b, 'featured_month')) data.featured_month = b.featured_month;
    if (pricing) data.pricing = pricing;
    return { data: data };
  }

  // KB.php:228-300 saveMaterial (+ MT.php:48-85). All checks run before any write (the server rolls back).
  function matSave(ctx, id) {
    var cid = Number(ctx.params.cid), state = ctx.state;
    var parsed = matMaterialInput(ctx.body);
    if (parsed.errors) return invalid(parsed.errors);
    var gate = matGate(state, cid); if (gate) return gate;
    var d = parsed.data;
    var old = null;
    if (id !== null) { old = matFind(state, cid, id); if (!old) return notFound(); }
    if (d.pricing && d.pricing.free && !old) return invalid({ 'pricing.free': ['Снять цену можно только у существующего материала.'] }); // KB.php:236-238
    if (d.competency_tags) {
      // KB.php:254-257 — only the community dictionary or the tags already on the material.
      var dict = {};
      matSuggestions(state, cid).concat(old ? old.competency_tags || [] : []).forEach(function (t) { dict[String(t).trim().toLowerCase()] = true; });
      if (d.competency_tags.some(function (t) { return !dict[t.toLowerCase()]; })) return invalid({ competency_tags: ['Выберите компетенции из справочника сообщества.'] });
    }
    if (d.access === 'cohort' && (!d.cohort_id || !matCohorts(state, cid).some(function (g) { return Number(g.id) === d.cohort_id; }))) {
      return invalid({ cohort_id: ['Выберите когорту этого сообщества.'] }); // KB.php:264-266
    }
    if (d.status === 'published') {
      // KB.php:267-271 — content must exist; a file/video must already be uploaded in the same format.
      var field = d.format === 'article' ? 'body' : d.format === 'link' ? 'url' : 'file';
      var present = field === 'file' ? Boolean(old && old.format === d.format && old.file_path) : String(d[field] || '').trim() !== '';
      if (!present) { var err = {}; err[field] = ['Добавьте содержимое перед публикацией.']; return invalid(err); }
    }
    if (d.pricing) {
      // MT.php:61-67 — stale tariff id/version → 409; release of a free material → 409.
      var current = old ? matPaidTariff(old) : null;
      if ((current ? current.id : null) !== d.pricing.id || (current ? matTariffVersion(current) : null) !== d.pricing.version) {
        return conflict('Тариф изменился. Обновите его данные перед сохранением.');
      }
      if (d.pricing.free && !current) return conflict('Материал уже доступен без отдельной оплаты.');
    }
    var stamp = matNowIso();
    var rec = old;
    if (!rec) {
      rec = {
        id: nextId(state, 'materials'), community_id: cid, title: '', description: '', category: '', type: 'article', format: 'article', body: null, url: null,
        file_name: null, file_size: null, file_mime: null, file_path: null, access: 'community', cohort_id: null, status: 'draft', competency_tags: [],
        download_allowed: false, featured_month: null, video_status: null, video_error: null, video_pending_name: null,
        created_by: CURRENT_USER_ID, created_at: stamp, updated_at: stamp, deleted_at: null, tariff: null, reading: null, saved: false
      };
      matRecs(state, cid).push(rec);
    } else if (old.format !== d.format) {
      ['file_name', 'file_size', 'file_mime', 'file_path', 'video_status', 'video_error', 'video_pending_name'].forEach(function (k) { rec[k] = null; }); // KB.php:272-274
      rec.video_started_at = null;
    }
    ['title', 'description', 'category', 'type', 'format', 'body', 'url', 'access', 'cohort_id', 'status'].forEach(function (k) { rec[k] = d[k]; });
    if (d.competency_tags) rec.competency_tags = d.competency_tags;
    if (d.download_allowed !== undefined) rec.download_allowed = d.download_allowed;
    if (d.featured_month !== undefined) rec.featured_month = d.featured_month;
    rec.updated_at = stamp;
    if (d.pricing) {
      var tariff = matPaidTariff(rec);
      if (d.pricing.free) {
        // MT.php:48-59 — the tariff stays for purchase history but no longer gates access.
        tariff.active = false; tariff.released_at = stamp; tariff.updated_at = stamp; tariff.rev = (tariff.rev || 0) + 1;
      } else if (tariff) {
        tariff.amount_minor = d.pricing.amount_minor; tariff.active = d.pricing.active; tariff.updated_at = stamp; tariff.rev = (tariff.rev || 0) + 1;
      } else {
        rec.tariff = { id: nextId(state, 'materialTariffs'), title: rec.title, amount_minor: d.pricing.amount_minor, active: d.pricing.active, created_at: stamp, updated_at: stamp, released_at: null, rev: 1 };
      }
    }
    ctx.save();
    var body = { material: matData(rec), pricing: matPricing(cid, rec) };
    return id === null ? created(body) : ok(body); // CKC.php:41
  }

  /* ---------- video processing simulation (KV.php:36-57, 221: pending → processing → ready) ---------- */
  function matAdvanceVideo(rec) {
    if (rec.format !== 'video' || !rec.video_started_at || (rec.video_status !== 'pending' && rec.video_status !== 'processing')) return false;
    var age = now() - rec.video_started_at;
    var next = age < 4000 ? 'pending' : age < 9000 ? 'processing' : 'ready';
    if (next === rec.video_status) return false;
    rec.video_status = next;
    if (next === 'ready') {
      rec.file_path = 'demo/' + rec.community_id + '/' + rec.id + '/video.mp4';
      rec.file_name = String(rec.video_pending_name || 'video').replace(/\.[^.]*$/, '') + '.mp4';
      rec.file_size = rec.video_pending_size || 0;
      rec.file_mime = 'video/mp4';
      rec.video_error = null;
      rec.video_pending_name = null;
      rec.video_started_at = null;
      rec.updated_at = matNowIso();
    }
    return true;
  }

  /* ---------- attachments ---------- */
  // A synthetic document of several pages, so that paging can be tried on the stage.
  function matPdf(count) {
    var kids = [], objects = ['', ''], pdf = '%PDF-1.4\n', offsets = [];
    for (var i = 0; i < count; i++) {
      var text = 'BT /F1 26 Tf 48 520 Td (Synthetic demo document) Tj /F1 16 Tf 0 -36 Td (Page ' + (i + 1) + ' of ' + count + ') Tj ET', n = 4 + i * 2;
      for (var line = 0; line < 9; line++) text += ' 0.88 g 48 ' + (430 - line * 40) + ' ' + (line % 3 === 2 ? 210 : 324) + ' 12 re f';
      kids.push(n + ' 0 R');
      objects[n - 1] = '<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 595]/Contents ' + (n + 1) + ' 0 R/Resources<</Font<</F1 3 0 R>>>>>>';
      objects[n] = '<</Length ' + text.length + '>>stream\n' + text + '\nendstream';
    }
    objects[0] = '<</Type/Catalog/Pages 2 0 R>>';
    objects[1] = '<</Type/Pages/Kids[' + kids.join(' ') + ']/Count ' + count + '>>';
    objects[2] = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>';
    objects.forEach(function (body, index) { offsets.push(pdf.length); pdf += (index + 1) + ' 0 obj' + body + 'endobj\n'; });
    var xref = pdf.length;
    pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.map(function (o) { return ('0000000000' + o).slice(-10) + ' 00000 n \n'; }).join('') + 'trailer<</Size ' + (objects.length + 1) + '/Root 1 0 R>>\nstartxref\n' + xref + '\n%%EOF';
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(pdf) : pdf;
  }
  function matAttachment(rec) {
    if (rec.file_mime === 'application/pdf') return { bytes: matPdf(4), type: 'application/pdf' };
    if (matPreviewKind(rec) === 'image') return { bytes: matBytes(DEMO_IMAGE), type: 'image/svg+xml' };
    var text = 'Синтетический файл демо-стенда: ' + (rec.file_name || 'материал') + '\n';
    return { bytes: typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text) : text, type: rec.format === 'video' ? 'video/mp4' : 'application/octet-stream' };
  }
  // KB.php:356-428 download(): inline needs a previewable file; download needs the author or download_allowed.
  function matDownload(ctx, manage, inline) {
    var cid = Number(ctx.params.cid), state = ctx.state;
    var bad = matExpectedQuery(ctx); if (bad) return bad;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec || (!manage && !matVisible(state, cid, rec, CURRENT_USER_ID))) return notFound();
    if (!manage && !matAccessible(state, cid, rec, CURRENT_USER_ID)) return forbidden('Требуется покупка материала.');
    if ((rec.format !== 'file' && rec.format !== 'video') || !rec.file_path) return notFound();
    if (inline && matPreviewKind(rec) === null) return notFound();
    if (!inline && !matIsAuthor(cid) && !rec.download_allowed) return forbidden('Автор не разрешил скачивание этого материала.');
    var file = matAttachment(rec);
    return matFileResponse(file.bytes, file.type, rec.file_name, inline);
  }

  /* ---------- curriculum (CC.php) ---------- */
  function matPeriods(state, cid) { return communityMap(state, 'curriculum', cid); }
  function matPeriodFind(state, cid, id, manage) {
    if (!/^\d+$/.test(String(id))) return null;
    var n = Number(id);
    return matPeriods(state, cid).filter(function (p) { return p.id === n && !p.deleted_at && (manage || p.status === 'published'); })[0] || null; // CC.php:17-23
  }
  function matDone(state, cid) { return communityMap(state, 'curriculumDone', cid); }
  function matByStart(a, b) { return String(a.starts_at || '') < String(b.starts_at || '') ? -1 : String(a.starts_at || '') > String(b.starts_at || '') ? 1 : 0; }
  // CC.php:37-45 — period row without created_by/deleted_at, linked materials (visible ones for participants), events, completion.
  function matPeriodData(state, cid, row, manage) {
    var ids = (row.material_ids || []).map(Number);
    var eventIds = (row.event_ids || []).map(Number);
    var materials = matRecs(state, cid).filter(function (r) { return !r.deleted_at && ids.indexOf(r.id) >= 0 && (manage || matVisible(state, cid, r, CURRENT_USER_ID)); })
      .sort(function (a, b) { return a.id - b.id; }).map(function (r) { return { id: r.id, title: r.title }; });
    var events = matEvents(state, cid).filter(function (e) { return eventIds.indexOf(e.id) >= 0; }).sort(matByStart);
    return {
      id: row.id, community_id: row.community_id, title: row.title, theme: row.theme, starts_on: row.starts_on, ends_on: row.ends_on, position: row.position,
      task: row.task, status: row.status, created_at: row.created_at, updated_at: row.updated_at,
      materials: materials, events: events, completed: matDone(state, cid).map(Number).indexOf(row.id) >= 0
    };
  }
  // CC.php:47-61
  function matProgram(state, cid, manage) {
    var rows = matPeriods(state, cid).filter(function (p) { return !p.deleted_at && (manage || p.status === 'published'); }).sort(function (a, b) {
      return a.position - b.position || (a.starts_on < b.starts_on ? -1 : a.starts_on > b.starts_on ? 1 : 0) || a.id - b.id;
    });
    var data = rows.map(function (p) { return matPeriodData(state, cid, p, manage); });
    var tasks = data.filter(function (p) { return String(p.task || '').trim() !== ''; });
    var out = { data: data, progress: { total: tasks.length, completed: tasks.filter(function (p) { return p.completed; }).length }, can_configure: matIsAuthor(cid) };
    if (manage) {
      out.materials = matRecs(state, cid).filter(function (r) { return !r.deleted_at; })
        .sort(function (a, b) { return a.title.localeCompare(b.title, 'ru') || a.id - b.id; })
        .map(function (r) { return { id: r.id, title: r.title, status: r.status, access: r.access }; });
      out.events = matEvents(state, cid).sort(matByStart);
    } else {
      out.featured_materials = matFeatured(state, cid).map(function (m) { return { id: m.id, title: m.title }; });
    }
    return out;
  }
  // CC.php:63-67
  function matPeriodInput(raw) {
    var b = matNorm(matIsObject(raw) ? raw : {}), e = {};
    matRule(e, b, 'title', ['required', 'string', 'max:160', 'nonblank']);
    matRule(e, b, 'theme', ['present', 'nullable', 'string', 'max:4000']);
    var startOk = matRule(e, b, 'starts_on', ['required', 'date']);
    if (matRule(e, b, 'ends_on', ['required', 'date']) && startOk && b.ends_on < b.starts_on) e.ends_on = ['Значение поля ends on должно быть датой после или равной starts on.'];
    matRule(e, b, 'position', ['required', 'integer', 'min:0', 'max:100000']);
    matRule(e, b, 'task', ['present', 'nullable', 'string', 'max:4000']);
    matRule(e, b, 'status', ['required', 'in:draft,published']);
    ['material_ids', 'event_ids'].forEach(function (field) {
      if (!matRule(e, b, field, ['present', 'array', 'max:100'])) return;
      var seen = {};
      b[field].forEach(function (v, i) {
        var key = field + '.' + i;
        if (!matIsInt(v)) e[key] = ['Значение поля ' + matAttr(key) + ' должно быть целым числом.'];
        else if (Number(v) < 1) e[key] = ['Значение поля ' + matAttr(key) + ' должно быть не меньше 1.'];
        else if (seen[Number(v)]) e[key] = ['Элементы в значении поля ' + matAttr(key) + ' не должны повторяться.'];
        seen[Number(v)] = true;
      });
    });
    ['community_id', 'created_by', 'user_id', 'id'].forEach(function (f) { matRule(e, b, f, ['missing']); });
    if (matFailed(e)) return { errors: e };
    return { data: {
      title: b.title, theme: b.theme === null ? '' : b.theme, starts_on: b.starts_on, ends_on: b.ends_on, position: Number(b.position),
      task: b.task === null ? '' : b.task, status: b.status, material_ids: b.material_ids.map(Number), event_ids: b.event_ids.map(Number)
    } };
  }
  // CC.php:69-87 save
  function matPeriodSave(ctx, id) {
    var cid = Number(ctx.params.cid), state = ctx.state;
    var parsed = matPeriodInput(ctx.body);
    if (parsed.errors) return invalid(parsed.errors);
    var gate = matGate(state, cid); if (gate) return gate;
    var row = null;
    if (id !== null) { row = matPeriodFind(state, cid, id, true); if (!row) return notFound(); }
    var d = parsed.data;
    var materialIds = matRecs(state, cid).filter(function (r) { return !r.deleted_at; }).map(function (r) { return r.id; });
    if (d.material_ids.some(function (m) { return materialIds.indexOf(m) < 0; })) return invalid({ material_ids: ['Выберите доступные записи этого сообщества.'] }); // CC.php:72-74
    var eventIds = matEvents(state, cid).map(function (e) { return e.id; });
    if (d.event_ids.some(function (m) { return eventIds.indexOf(m) < 0; })) return invalid({ event_ids: ['Выберите доступные записи этого сообщества.'] });
    var stamp = matNowIso();
    if (!row) {
      row = { id: nextId(state, 'curriculum'), community_id: cid, created_by: CURRENT_USER_ID, created_at: stamp, deleted_at: null };
      matPeriods(state, cid).push(row);
    }
    ['title', 'theme', 'starts_on', 'ends_on', 'position', 'task', 'status', 'material_ids', 'event_ids'].forEach(function (k) { row[k] = d[k]; });
    row.updated_at = stamp;
    ctx.save();
    var body = { period: matPeriodData(state, cid, row, true) };
    return id === null ? created(body) : ok(body); // CCC.php:234
  }

  /* ---------- exported helpers ---------- */
  // materialsFor(state, cid) → every non-deleted material of the community incl. drafts, newest first, in the
  // author shape (KB.php materialData: id, community_id, title, description, category, type, format, body, url,
  // file_name, file_size, access, cohort_id, status, created_at, updated_at, competency_tags, download_allowed,
  // preview_kind, inline_viewable, featured_month, video_*) plus `pricing` = MaterialTariff state
  // {paid, editable, tariff: {id, community_id, seller_user_id, kind:'material', subject_id, title, amount_minor,
  // active, archived_at, material_released_at, created_at, updated_at} | null, version: 64-hex | null}.
  function materialsFor(state, cid) {
    return matRecs(state, cid).filter(function (r) { return !r.deleted_at; }).sort(matByIdDesc).map(function (r) {
      var item = matData(r);
      item.pricing = matPricing(Number(cid), r);
      return item;
    });
  }
  // participantMaterialsFor(state, cid) → what user 12 may see in the library (KB.php visible(): published,
  // community access or cohort membership), newest first, in the participant shape (KB.php participantData):
  // accessible ones = materialData + saved, purchase_required:false, purchase_available:false, is_paid,
  // price_minor, currency; locked paid ones = {id, community_id, title, description, category, competency_tags,
  // type, format, access, created_at, purchase_required:true, purchase_available, purchase_paused, is_paid:true,
  // price_minor, currency:'RUB', body:null}.
  function participantMaterialsFor(state, cid) {
    var n = Number(cid);
    return matRecs(state, n).filter(function (r) { return matVisible(state, n, r, CURRENT_USER_ID); }).sort(matByIdDesc)
      .map(function (r) { return matParticipantData(state, n, r, CURRENT_USER_ID); });
  }
  // matMemberMaterials(state, cid, uid) → CRM member card list (CRM.php:127-129): every non-deleted material
  // ordered by title then id, as {id, title, manual_granted}.
  function matMemberMaterials(state, cid, uid) {
    var n = Number(cid);
    return matRecs(state, n).filter(function (r) { return !r.deleted_at; })
      .sort(function (a, b) { return a.title.localeCompare(b.title, 'ru') || a.id - b.id; })
      .map(function (r) { return { id: r.id, title: r.title, manual_granted: matGranted(state, n, r, uid) }; });
  }

  /* ---------- synthetic data ---------- */
  function matRow(cid, id, fields) {
    var row = {
      id: id, community_id: cid, title: '', description: '', category: '', type: 'guide', format: 'article', body: null, url: null,
      file_name: null, file_size: null, file_mime: null, file_path: null, access: 'community', cohort_id: null, status: 'published',
      competency_tags: [], download_allowed: false, featured_month: null, video_status: null, video_error: null, video_pending_name: null,
      created_by: CURRENT_USER_ID, created_at: isoAt(-30, 10, 0), updated_at: isoAt(-30, 10, 0), deleted_at: null, tariff: null, reading: null, saved: false
    };
    Object.keys(fields).forEach(function (k) { row[k] = fields[k]; });
    return row;
  }
  function matDefaults() {
    var month = matMonth();
    var custdev = matRow(1, 1, {
      title: 'CustDev: как задавать вопросы', type: 'guide', format: 'article', category: 'Запуск', featured_month: month,
      competency_tags: ['Интервью', 'Исследования', 'Гипотезы'],
      description: 'Техника проблемного интервью: какие вопросы помогают узнать реальный опыт клиента, а какие подсказывают ответ. #Интервью #CustDev',
      body: [
        '## Зачем говорить с клиентами до запуска',
        '',
        'Проблемное интервью помогает понять, как человек решает задачу **сейчас** — до того, как вы покажете ему свой продукт. Наша цель — факты о прошлом опыте, а не мнения о будущем.',
        '',
        'Хорошее интервью длится 30–40 минут. Говорит в основном собеседник: если вы говорите больше трети времени, вы скорее продаёте, чем исследуете.',
        '',
        '## Три правила хорошего вопроса',
        '',
        '1. Спрашивайте о прошлом, а не о будущем: «Когда вы последний раз…» вместо «Стали бы вы…».',
        '2. Не называйте своё решение, пока не поняли проблему.',
        '3. Уточняйте цифры: сколько времени, денег и людей уходит на задачу.',
        '',
        '## Вопросы, которые работают',
        '',
        '- Расскажите, как это было в последний раз.',
        '- Что в этом процессе было самым неудобным?',
        '- Что вы уже пробовали, чтобы это исправить? Почему перестали?',
        '- Сколько это стоило вашей команде в прошлом месяце?',
        '- Кто ещё участвует в решении и кто платит?',
        '',
        '## Вопросы, которых лучше избегать',
        '',
        '> «Вам бы понравилось, если бы…» — собеседник почти всегда ответит «да», и это ничего не значит.',
        '',
        '- Наводящие вопросы с готовым ответом внутри.',
        '- Вопросы о цене продукта, которого ещё нет.',
        '- Несколько вопросов в одной фразе: человек ответит только на последний.',
        '',
        '## Как записывать ответы',
        '',
        'Записывайте дословные цитаты и отмечайте, где человек говорил о фактах, а где фантазировал. После каждого интервью потратьте *десять минут* на конспект: проблема, контекст, текущее решение, сигналы готовности платить.',
        '',
        'Не доверяйте памяти: через два дня интервью сливаются в одно, и вы начнёте слышать то, что хотели услышать.',
        '',
        '## Что делать после пяти интервью',
        '',
        'Сложите конспекты в одну таблицу и посмотрите, какие проблемы повторяются. Если одна и та же боль встречается хотя бы у трёх человек из пяти — это повод копать глубже.',
        '',
        'Если повторов нет, меняйте сегмент или формулировку проблемы, а не продолжайте интервью по инерции. Пять интервью без выводов — это сигнал остановиться и пересобрать гипотезу.',
        '',
        '## Домашнее задание',
        '',
        '1. Составьте список из десяти человек, у которых, по-вашему, есть проблема.',
        '2. Напишите каждому короткое приглашение без описания продукта.',
        '3. Проведите три интервью до следующей встречи клуба и принесите конспекты на разбор.'
      ].join('\n'),
      created_at: isoAt(-40, 10, 0), updated_at: isoAt(-3, 18, 20), download_allowed: false
    });
    custdev.reading = { position: 0.35, content_version: matVersion(custdev), observed_at: now() - 86400000, opened_at: isoAt(-1, 21, 10) };
    var stream = matRow(1, 2, {
      title: 'Запись эфира: как мы нашли первых 100 клиентов', type: 'recording', format: 'link', url: 'https://example.test/video/pervye-100-klientov',
      category: 'Продажи', competency_tags: ['Продажи', 'Интервью'], description: 'Запись открытого эфира клуба, 58 минут. Тайм-коды — в описании ролика.',
      created_at: isoAt(-25, 19, 0), updated_at: isoAt(-25, 21, 5)
    });
    stream.reading = { position: 0, content_version: matVersion(stream), observed_at: 0, opened_at: isoAt(-4, 19, 30) };
    var club = [
      custdev,
      stream,
      matRow(1, 3, {
        title: 'Шаблон отчёта по интервью', type: 'template', format: 'file', category: 'Исследования', featured_month: month,
        competency_tags: ['Исследования'], file_name: 'shablon-otcheta-po-intervyu.pdf', file_size: 284512, file_mime: 'application/pdf',
        file_path: 'demo/1/3/shablon-otcheta.pdf', download_allowed: true, saved: true,
        description: 'PDF на четыре страницы.\nЦели интервью, портрет респондента, ключевые цитаты и выводы.\nЗаполняйте сразу после разговора, пока детали свежие.',
        created_at: isoAt(-22, 12, 0), updated_at: isoAt(-22, 12, 0)
      }),
      matRow(1, 4, {
        title: 'Как мы за шесть недель перестроили онбординг B2B-сервиса и вдвое сократили отток новых клиентов: подробный разбор с цифрами',
        type: 'article', format: 'article', category: 'Метрики', competency_tags: ['Метрики', 'Онбординг'],
        description: 'Кейс участницы клуба: что меняли в первых трёх днях клиента и как считали эффект.',
        body: '## Исходная точка\n\nПосле пробного периода оставались 38 % компаний. Больше половины уходили, так и не пригласив коллег.\n\n## Что поменяли\n\n- Убрали шаг с настройкой интеграций из первого дня.\n- Добавили письмо от менеджера на второй день.\n- Перенесли приглашение коллег в момент первого результата.\n\n## Результат\n\nЧерез шесть недель удержание после пробного периода выросло до 61 %. Считали по когортам, без учёта клиентов из партнёрской программы.',
        created_at: isoAt(-18, 9, 30), updated_at: isoAt(-17, 14, 0)
      }),
      matRow(1, 5, {
        title: 'Разбор для потока: юнит-экономика подписки', type: 'guide', format: 'article', category: 'Метрики', access: 'cohort', cohort_id: 1,
        competency_tags: ['Метрики', 'Ценообразование'], description: 'Только для участников потока. Считаем LTV, CAC и срок окупаемости на цифрах из ваших проектов.',
        body: '## Формулы\n\n- LTV = средний чек × маржинальность × срок жизни клиента.\n- CAC = расходы на привлечение ÷ число новых клиентов.\n\n## Домашнее задание\n\nПосчитайте LTV/CAC для своего продукта и принесите расчёт на встречу потока.',
        created_at: isoAt(-15, 11, 0), updated_at: isoAt(-15, 11, 0)
      }),
      matRow(1, 6, {
        title: 'Начните отсюда: как устроен клуб', type: 'start_here', format: 'article', category: 'О клубе',
        description: 'Пять минут чтения: разделы клуба, ритм встреч и как получить разбор своего продукта.',
        body: '## Добро пожаловать\n\nВ клубе три главных раздела: лента, встречи и база знаний.\n\n1. Представьтесь в ленте и расскажите о своём продукте.\n2. Запишитесь на ближайший разбор.\n3. Пройдите первый этап программы.\n\nЕсли что-то непонятно, задайте вопрос в ленте с типом «Запрос».',
        created_at: isoAt(-60, 9, 0), updated_at: isoAt(-10, 9, 0)
      }),
      matRow(1, 7, {
        title: 'Таблица гипотез для первого эксперимента', type: 'template', format: 'file', category: 'Исследования', competency_tags: ['Гипотезы'],
        file_name: 'Tablica_gipotez_dlya_pervogo_eksperimenta_s_metrikami_aktivacii_uderzhaniya_i_konversii_v_oplatu_dlya_kluba_final_v7.xlsx',
        file_size: 48213, file_mime: MAT_FILE_TYPES.xlsx, file_path: 'demo/1/7/tablica-gipotez.xlsx', download_allowed: false,
        description: 'Шаблон таблицы: гипотеза, метрика, порог успеха и решение по итогам эксперимента.',
        created_at: isoAt(-12, 16, 40), updated_at: isoAt(-12, 16, 40)
      }),
      matRow(1, 8, {
        title: 'Правила клуба и этикет обсуждений', type: 'start_here', format: 'link', url: 'https://example.test/club/pravila', category: 'О клубе',
        description: 'Коротко о том, как мы общаемся в ленте и на встречах.', created_at: isoAt(-58, 9, 30), updated_at: isoAt(-58, 9, 30)
      }),
      matRow(1, 9, {
        title: 'Чек-лист запуска', type: 'template', format: 'article', category: 'Запуск', featured_month: month, competency_tags: ['Чек-листы', 'Гипотезы'],
        description: 'Сорок пунктов, которые стоит проверить перед публичным запуском: от лендинга до первых писем клиентам.',
        body: '## Продукт\n\n- Ключевой сценарий проходит без ошибок на телефоне.\n- Есть понятная страница с ценами.\n\n## Коммуникации\n\n- Подготовлены три письма для первых клиентов.\n- Назначен человек, который отвечает на вопросы в первый день.\n\n## Метрики\n\n- Настроен учёт регистраций и оплат.\n- Определён порог, после которого запуск считается успешным.',
        created_at: isoAt(-8, 10, 15), updated_at: isoAt(-8, 10, 15),
        tariff: { id: 41, title: 'Чек-лист запуска', amount_minor: 290000, active: true, created_at: isoAt(-8, 10, 20), updated_at: isoAt(-8, 10, 20), released_at: null, rev: 1 }
      }),
      matRow(1, 10, {
        title: 'Черновик программы', type: 'guide', format: 'article', category: 'Запуск', status: 'draft', description: '',
        body: 'Наброски к третьему этапу: масштабирование, найм первых сотрудников, повторные продажи.\nДобавить примеры участников.',
        created_at: isoAt(-2, 22, 10), updated_at: isoAt(-1, 8, 45)
      }),
      matRow(1, 11, {
        title: 'Эфир с основателем: найм первой команды', type: 'recording', format: 'video', category: 'Команда', status: 'draft', competency_tags: ['Найм'],
        description: 'Как найти первых сотрудников, когда бюджета на рынок ещё нет.', video_status: 'failed', video_error: 'resource_limit',
        created_at: isoAt(-5, 20, 0), updated_at: isoAt(-5, 20, 30)
      })
    ];
    var second = [
      matRow(2, 21, {
        title: 'Портфолио продакт-менеджера: что смотрит нанимающий менеджер', type: 'guide', format: 'article', category: 'Портфолио', competency_tags: ['Портфолио'],
        description: 'Структура портфолио из трёх кейсов и типичные ошибки в описании результатов.',
        body: '## Три кейса вместо десяти\n\nНанимающий менеджер тратит на портфолио несколько минут. Покажите три кейса, где видно ваше решение и измеримый результат.\n\n## Частые ошибки\n\n- Описание задач без результата.\n- Чужие цифры без пояснения вашей роли.',
        created_at: isoAt(-9, 12, 0), updated_at: isoAt(-9, 12, 0)
      }),
      matRow(2, 22, {
        title: 'Шаблон описания кейса', type: 'template', format: 'file', category: 'Портфолио', competency_tags: ['Презентация кейса'],
        file_name: 'shablon-opisaniya-keysa.pdf', file_size: 120344, file_mime: 'application/pdf', file_path: 'demo/2/22/shablon-keysa.pdf', download_allowed: true,
        description: 'Контекст, задача, ваше решение, результат и чему научились.', created_at: isoAt(-7, 15, 0), updated_at: isoAt(-7, 15, 0)
      }),
      matRow(2, 23, {
        title: 'Черновик: разбор тестового задания', type: 'guide', format: 'article', category: 'Собеседования', status: 'draft', competency_tags: ['Тестовые задания'],
        description: '', body: 'Собрать три примера тестовых заданий и критерии оценки.', created_at: isoAt(-1, 10, 0), updated_at: isoAt(-1, 10, 0)
      }),
      matRow(2, 24, {
        title: 'Мастер-класс: как рассказывать о кейсе на собеседовании', type: 'recording', format: 'link', url: 'https://example.test/video/master-klass-keys',
        category: 'Собеседования', competency_tags: ['Собеседования', 'Презентация кейса'], description: 'Запись мастер-класса, 45 минут.',
        created_at: isoAt(-20, 18, 0), updated_at: isoAt(-6, 9, 0),
        tariff: { id: 42, title: 'Мастер-класс: как рассказывать о кейсе', amount_minor: 150000, active: false, created_at: isoAt(-20, 18, 5), updated_at: isoAt(-6, 9, 0), released_at: null, rev: 2 }
      })
    ];
    function period(cid, id, fields) {
      var row = { id: id, community_id: cid, title: '', theme: '', starts_on: dateAt(0), ends_on: dateAt(7), position: 1, task: '', status: 'published',
        material_ids: [], event_ids: [], created_by: CURRENT_USER_ID, created_at: isoAt(-30, 12, 0), updated_at: isoAt(-30, 12, 0), deleted_at: null };
      Object.keys(fields).forEach(function (k) { row[k] = fields[k]; });
      return row;
    }
    return {
      materials: { 1: club, 2: second },
      curriculum: {
        1: [
          period(1, 1, {
            title: 'Этап 1. Исследование: говорим с клиентами', position: 1, starts_on: dateAt(-12), ends_on: dateAt(16),
            theme: 'Разбираемся, кто наш клиент и какую задачу он решает.\nКаждую неделю — одно интервью и короткий разбор на встрече клуба.',
            task: 'Проведите три проблемных интервью и опубликуйте выводы в ленте клуба с тегом «Исследования».',
            material_ids: [1, 3, 7], event_ids: [101], created_at: isoAt(-35, 12, 0), updated_at: isoAt(-13, 9, 0)
          }),
          period(1, 2, {
            title: 'Этап 2. Запуск: первые платящие клиенты', position: 2, starts_on: dateAt(17), ends_on: dateAt(45),
            theme: 'Собираем предложение и проверяем, готовы ли клиенты платить.',
            task: 'Соберите лендинг, запустите предзаказ и получите первые пять заявок.',
            material_ids: [2, 4, 9], event_ids: [102, 103], created_at: isoAt(-35, 12, 10), updated_at: isoAt(-13, 9, 5)
          }),
          period(1, 3, {
            title: 'Этап 3. Масштабирование', position: 3, starts_on: dateAt(46), ends_on: dateAt(75), status: 'draft',
            material_ids: [10], created_at: isoAt(-2, 22, 0), updated_at: isoAt(-2, 22, 0)
          })
        ],
        2: [
          period(2, 21, {
            title: 'Неделя 1: аудит портфолио', position: 1, starts_on: dateAt(3), ends_on: dateAt(9), status: 'draft',
            theme: 'Смотрим на портфолио глазами нанимающего менеджера.',
            task: 'Пришлите ссылку на портфолио и отметьте три кейса, которые хотите разобрать.',
            material_ids: [21, 22], created_at: isoAt(-3, 11, 0), updated_at: isoAt(-3, 11, 0)
          })
        ]
      },
      curriculumDone: { 1: [], 2: [] },
      materialGrants: { 1: [{ user_id: 2, material_id: 9, created_at: isoAt(-6, 12, 0) }], 2: [] }
    };
  }
  registerModule('mat', matDefaults);

  /* ---------- participant: library ---------- */
  on('GET', '/participant/communities/:cid/materials/categories', function (ctx) {
    var g = matMemberGuard(ctx); if (g) return g;
    var parsed = matCategoryInput(ctx);
    if (matFailed(parsed.errors)) return invalid(parsed.errors);
    return ok(matCategories(ctx.state, Number(ctx.params.cid), parsed.input, false));
  });
  on('GET', '/participant/communities/:cid/materials/resume', function (ctx) {
    // MR.php:124-135 — latest opened material that is still visible and accessible.
    var g = matMemberGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var opened = matRecs(state, cid).filter(function (r) { return r.reading && r.reading.opened_at; })
      .sort(function (a, b) { return a.reading.opened_at < b.reading.opened_at ? 1 : a.reading.opened_at > b.reading.opened_at ? -1 : b.id - a.id; })[0];
    if (!opened || opened.deleted_at || !matVisible(state, cid, opened, CURRENT_USER_ID) || !matAccessible(state, cid, opened, CURRENT_USER_ID)) return ok({ resume: null });
    var pos = matPosition(opened);
    return ok({ resume: { id: opened.id, title: opened.title, format: opened.format, content_version: pos.content_version, reading_position: pos.reading_position } });
  });
  on('POST', '/participant/communities/:cid/materials/search', function (ctx) {
    var u = needUser(); if (u) return u;
    var input = matNorm(Object.assign(matQuery(ctx), matIsObject(ctx.body) ? ctx.body : {}));
    var e = matListFilters(input, true);
    if (matFailed(e)) return invalid(e); // PKC.php:109 validates before authorization
    var g = matMemberGuard(ctx); if (g) return g;
    return ok(matListing(ctx.state, Number(ctx.params.cid), input, false));
  });
  on('GET', '/participant/communities/:cid/materials/media/:media', function (ctx) {
    var g = matMemberGuard(ctx); if (g) return g;
    // KIM.php:59-80 — only media attached to a visible article; the mock never stores bytes.
    return matIssuedMedia[ctx.params.media] === Number(ctx.params.cid) ? matFileResponse(matBytes(DEMO_IMAGE), 'image/svg+xml', 'media.svg', true) : notFound();
  });
  on('GET', '/participant/communities/:cid/materials', function (ctx) {
    var g = matMemberGuard(ctx); if (g) return g;
    var input = matQuery(ctx);
    var e = matListFilters(input, false);
    if (matFailed(e)) return invalid(e);
    return ok(matListing(ctx.state, Number(ctx.params.cid), input, false));
  });

  /* ---------- participant: reader ---------- */
  on('GET', '/participant/communities/:cid/materials/:id', function (ctx) {
    // PKC.php:118-126 — preview mode: no purchase gate, locked shape when payment is required.
    var g = matMemberGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec || !matVisible(state, cid, rec, CURRENT_USER_ID)) return notFound();
    var data = matParticipantData(state, cid, rec, CURRENT_USER_ID);
    if (!data.purchase_required) Object.assign(data, matPosition(rec));
    return ok({ material: data });
  });
  on('POST', '/participant/communities/:cid/materials/:id/open', function (ctx) {
    // PKC.php:138-150 — purchase gate (403), resume bookkeeping, materialData + position.
    var g = matMemberGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec || !matVisible(state, cid, rec, CURRENT_USER_ID)) return notFound();
    if (!matAccessible(state, cid, rec, CURRENT_USER_ID)) return forbidden('Требуется покупка материала.');
    var pos = matPosition(rec);
    rec.reading = { position: pos.reading_position, content_version: pos.content_version, observed_at: rec.reading ? rec.reading.observed_at || 0 : 0, opened_at: matNowIso() };
    ctx.save();
    return ok({ material: Object.assign(matData(rec), pos) });
  });
  on('PUT', '/participant/communities/:cid/materials/:id/position', function (ctx) {
    // PKC.php:163-176
    var u = needUser(); if (u) return u;
    var b = matNorm(matIsObject(ctx.body) ? ctx.body : {}), e = {};
    matRule(e, b, 'position', ['required', 'numeric', 'min:0', 'max:1']);
    matRule(e, b, 'content_version', ['required', 'string', 'size:64', 'hex']);
    matRule(e, b, 'observed_at', ['sometimes', 'integer', 'min:0', 'max:9007199254740991']);
    if (matFailed(e)) return invalid(e);
    var g = matMemberGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec || !matVisible(state, cid, rec, CURRENT_USER_ID)) return notFound();
    if (!matAccessible(state, cid, rec, CURRENT_USER_ID)) return forbidden('Требуется покупка материала.');
    var version = matVersion(rec);
    if (rec.format !== 'article' || b.content_version !== version) return fail(409, '');
    var observed = matHas(b, 'observed_at') ? Number(b.observed_at) : now();
    // MR.php:107-118 — an older observation never overwrites a newer one for the same content.
    if (!(rec.reading && rec.reading.content_version === version && rec.reading.observed_at > observed)) {
      rec.reading = { position: Number(b.position), content_version: version, observed_at: observed, opened_at: rec.reading ? rec.reading.opened_at : null };
      ctx.save();
    }
    return ok([]);
  });
  on('POST', '/participant/communities/:cid/materials/:id/save', function (ctx) {
    // PKC.php:128-136 — empty body only; KB.php:111-115 bookmark.
    var u = needUser(); if (u) return u;
    if (matIsObject(ctx.body) && Object.keys(ctx.body).length) return fail(422, '');
    var g = matMemberGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec || !matVisible(state, cid, rec, CURRENT_USER_ID)) return notFound();
    if (!matAccessible(state, cid, rec, CURRENT_USER_ID)) return forbidden('Требуется покупка материала.');
    rec.saved = true;
    ctx.save();
    return ok({ saved: true });
  });
  on('GET', '/participant/communities/:cid/materials/:id/follow', function (ctx) {
    // PKC.php:178-193 — expected_user_id is mandatory here; https link → 302.
    var g = matMemberGuard(ctx); if (g) return g;
    if (ctx.query.get('expected_user_id') !== String(CURRENT_USER_ID)) return fail(401, '');
    var cid = Number(ctx.params.cid), state = ctx.state;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec || !matVisible(state, cid, rec, CURRENT_USER_ID)) return notFound();
    if (!matAccessible(state, cid, rec, CURRENT_USER_ID)) return forbidden('Требуется покупка материала.');
    if (rec.format !== 'link' || !rec.url || !matHttpsUrl(rec.url)) return notFound();
    return new Response(null, { status: 302, headers: { Location: rec.url, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } });
  });
  on('GET', '/participant/communities/:cid/materials/:id/file', function (ctx) {
    var g = matMemberGuard(ctx); if (g) return g;
    return matDownload(ctx, false, false);
  });
  on('GET', '/participant/communities/:cid/materials/:id/view', function (ctx) {
    var g = matMemberGuard(ctx); if (g) return g;
    return matDownload(ctx, false, true);
  });
  on('POST', '/participant/communities/:cid/materials/:id/native-download', function (ctx) {
    // NMD.php:15-34 + KB.php:346-354 — a one-time grant for Telegram downloadFile.
    var g = matMemberGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec || !matVisible(state, cid, rec, CURRENT_USER_ID)) return notFound();
    if (!matAccessible(state, cid, rec, CURRENT_USER_ID)) return forbidden('Требуется покупка материала.');
    if ((rec.format !== 'file' && rec.format !== 'video') || !rec.file_path || !rec.file_name) return notFound();
    if (!rec.download_allowed) return forbidden('Автор отключил скачивание этого материала.');
    // A static demo has no server to hand a file to Telegram: say so instead of a grant that can only fail.
    return fail(409, 'На тестовом стенде файлы не скачиваются. Документ можно прочитать здесь.', { code: 'download_unavailable' });
  });

  /* ---------- participant: curriculum ---------- */
  on('GET', '/participant/communities/:cid/curriculum', function (ctx) {
    // CCC.php:215-222 — an author of the community passes as 'author' even without membership.
    var g = needParticipant(ctx.params.cid);
    if (g && needAuthor(ctx.params.cid)) return g;
    var x = matExpected(ctx); if (x) return x;
    return ok(matProgram(ctx.state, Number(ctx.params.cid), false));
  });
  on('PUT', '/participant/communities/:cid/curriculum/:period/completion', function (ctx) {
    // CCC.php:264-268, CC.php:97-106
    var u = needUser(); if (u) return u;
    var b = matNorm(matIsObject(ctx.body) ? ctx.body : {}), e = {};
    matRule(e, b, 'completed', ['required', 'boolean']);
    matRule(e, b, 'user_id', ['missing']);
    matRule(e, b, 'community_id', ['missing']);
    if (matFailed(e)) return invalid(e);
    var g = matMemberGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    if (matIsAuthor(cid)) { var gate = matGate(state, cid); if (gate) return gate; } // KB.php:19 gates author mutations
    var row = matPeriodFind(state, cid, ctx.params.period, false);
    if (!row) return notFound();
    if (String(row.task || '').trim() === '') return fail(422, 'В этом периоде нет задания.');
    var done = matDone(state, cid);
    var idx = done.map(Number).indexOf(row.id);
    if (matBool(b.completed) && idx < 0) done.push(row.id);
    if (!matBool(b.completed) && idx >= 0) done.splice(idx, 1);
    ctx.save();
    return ok({ period: matPeriodData(state, cid, row, false) });
  });

  /* ---------- author: materials ---------- */
  on('GET', '/admin/communities/:cid/materials/categories', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    var parsed = matCategoryInput(ctx);
    if (matFailed(parsed.errors)) return invalid(parsed.errors);
    return ok(matCategories(ctx.state, Number(ctx.params.cid), parsed.input, true));
  });
  on('POST', '/admin/communities/:cid/materials/media', function (ctx) {
    // KIM.php:14-47 + OfferMedia.php:12-36 — inline article image/video; answers 201 {id}.
    var g = matAuthorGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid);
    var gate = matGate(ctx.state, cid); if (gate) return gate;
    var file = ctx.body && ctx.body.file;
    if (!matIsFile(file)) return invalid({ file: [file === undefined || file === null || file === '' ? 'Поле «Файл» обязательно.' : 'В поле «Файл» должен быть указан файл.'] });
    if (file.size > 51200 * 1024) return invalid({ file: ['Размер файла в поле «Файл» не может быть больше 51200 Кб.'] });
    var video = ['video/mp4', 'video/webm', 'video/quicktime'].indexOf(file.type) >= 0;
    if (!video && (file.size > 5120 * 1024 || ['image/jpeg', 'image/png', 'image/webp'].indexOf(file.type) < 0)) {
      return invalid({ file: ['Выберите изображение JPEG, PNG или WebP до 5 МБ и 4096 × 4096 пикселей.'] });
    }
    var id = matUuid();
    matIssuedMedia[id] = cid;
    return created({ id: id });
  });
  on('GET', '/admin/communities/:cid/materials/media/:media', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    return matIssuedMedia[ctx.params.media] === Number(ctx.params.cid) ? matFileResponse(matBytes(DEMO_IMAGE), 'image/svg+xml', 'media.svg', true) : notFound();
  });
  on('GET', '/admin/communities/:cid/materials', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    var input = matQuery(ctx);
    var e = matListFilters(input, false);
    if (matFailed(e)) return invalid(e);
    var cid = Number(ctx.params.cid);
    if (matRecs(ctx.state, cid).map(matAdvanceVideo).some(Boolean)) ctx.save();
    return ok(matListing(ctx.state, cid, input, true));
  });
  on('POST', '/admin/communities/:cid/materials', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    return matSave(ctx, null);
  });
  on('GET', '/admin/communities/:cid/materials/:id', function (ctx) {
    // CKC.php:29-35 — any status, {material, pricing}.
    var g = matAuthorGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid);
    var rec = matFind(ctx.state, cid, ctx.params.id);
    if (!rec) return notFound();
    if (matAdvanceVideo(rec)) ctx.save();
    return ok({ material: matData(rec), pricing: matPricing(cid, rec) });
  });
  on('PUT', '/admin/communities/:cid/materials/:id', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    if (!/^\d+$/.test(ctx.params.id)) return notFound();
    return matSave(ctx, Number(ctx.params.id));
  });
  on('DELETE', '/admin/communities/:cid/materials/:id', function (ctx) {
    // CKC.php:66-69, KB.php:302-311 — soft delete, featured flag cleared, 204.
    var g = matAuthorGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid);
    var gate = matGate(ctx.state, cid); if (gate) return gate;
    var rec = matFind(ctx.state, cid, ctx.params.id);
    if (!rec) return notFound();
    var stamp = matNowIso();
    rec.deleted_at = stamp; rec.featured_month = null; rec.updated_at = stamp;
    ctx.save();
    return noContent();
  });
  on('POST', '/admin/communities/:cid/materials/:id/file', function (ctx) {
    // CKC.php:71-75, KB.php:313-344 (file), KV.php:36-57 (video). The uploaded bytes are never read.
    var g = matAuthorGuard(ctx); if (g) return g;
    var file = ctx.body && ctx.body.file;
    if (!matIsFile(file)) return invalid({ file: [file === undefined || file === null || file === '' ? 'Поле «Файл» обязательно.' : 'В поле «Файл» должен быть указан файл.'] });
    var cid = Number(ctx.params.cid), state = ctx.state;
    var gate = matGate(state, cid); if (gate) return gate;
    var rec = matFind(state, cid, ctx.params.id);
    if (!rec) return notFound();
    var ext = matExt(file.name), stamp = matNowIso();
    if (rec.format === 'video') {
      if (!(file.size > 0 && file.size <= 100000000) || MAT_VIDEO_EXT.indexOf(ext) < 0) {
        return invalid({ file: ['Выберите видео MP4/M4V, MOV, WebM, MKV, AVI или 3GP размером не более 100 МБ.'] });
      }
      rec.video_status = 'pending'; rec.video_error = null; rec.video_pending_name = matSafeName(file.name, 150, 'video');
      rec.video_pending_size = file.size; rec.video_started_at = now(); rec.updated_at = stamp;
    } else if (rec.format !== 'file') {
      return fail(422, 'Выберите файловый формат материала.');
    } else {
      if (file.size > 20480 * 1024) return invalid({ file: ['Размер файла в поле «Файл» не может быть больше 20480 Кб.'] });
      if (!MAT_FILE_TYPES[ext]) return invalid({ file: ['Допустимы PDF, JPG, PNG, WebP, TXT, CSV, DOCX, XLSX, PPTX и ZIP до 20 МиБ.'] });
      rec.file_name = matSafeName(file.name, 160, 'material.' + ext);
      rec.file_size = file.size; rec.file_mime = MAT_FILE_TYPES[ext];
      rec.file_path = 'demo/' + cid + '/' + rec.id + '/' + matHash(stamp).slice(0, 12) + '.' + ext;
      rec.updated_at = stamp;
    }
    ctx.save();
    return ok({ material: matData(rec), pricing: matPricing(cid, rec) });
  });
  on('GET', '/admin/communities/:cid/materials/:id/file', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    return matDownload(ctx, true, false);
  });
  on('GET', '/admin/communities/:cid/materials/:id/view', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    return matDownload(ctx, true, true);
  });

  /* ---------- author: curriculum ---------- */
  on('GET', '/admin/communities/:cid/curriculum', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    return ok(matProgram(ctx.state, Number(ctx.params.cid), true));
  });
  on('POST', '/admin/communities/:cid/curriculum', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    return matPeriodSave(ctx, null);
  });
  on('PUT', '/admin/communities/:cid/curriculum/:period', function (ctx) {
    var g = matAuthorGuard(ctx); if (g) return g;
    if (!/^\d+$/.test(ctx.params.period)) return notFound();
    return matPeriodSave(ctx, Number(ctx.params.period));
  });
  on('DELETE', '/admin/communities/:cid/curriculum/:period', function (ctx) {
    // CC.php:89-95 — soft delete, 204.
    var g = matAuthorGuard(ctx); if (g) return g;
    var cid = Number(ctx.params.cid);
    var gate = matGate(ctx.state, cid); if (gate) return gate;
    var row = matPeriodFind(ctx.state, cid, ctx.params.period, true);
    if (!row) return notFound();
    row.deleted_at = matNowIso(); row.updated_at = row.deleted_at;
    ctx.save();
    return noContent();
  });

  /* ---------- author: manual material grant (CRM card) ---------- */
  on('PUT', '/admin/communities/:cid/members/:uid/materials/:mid', function (ctx) {
    // CCRM.php:108-113, CRM.php:136-149 — membership and material must exist (404); answers the member card.
    var u = needUser(); if (u) return u;
    var b = matNorm(matIsObject(ctx.body) ? ctx.body : {}), e = {};
    matRule(e, b, 'granted', ['required', 'boolean']);
    if (matFailed(e)) return invalid(e);
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state, uid = Number(ctx.params.uid);
    if (!/^\d+$/.test(ctx.params.uid) || !isMember(cid, uid)) return notFound();
    var rec = matFind(state, cid, ctx.params.mid);
    if (!rec) return notFound();
    var grants = communityMap(state, 'materialGrants', cid);
    var idx = -1;
    grants.forEach(function (x, i) { if (Number(x.user_id) === uid && Number(x.material_id) === rec.id) idx = i; });
    if (matBool(b.granted) && idx < 0) grants.push({ user_id: uid, material_id: rec.id, created_at: matNowIso() });
    if (!matBool(b.granted) && idx >= 0) grants.splice(idx, 1);
    ctx.save();
    // Answer with the CRM member card when the people module serves it, else a minimal card.
    var path = '/admin/communities/' + cid + '/members/' + uid;
    for (var i = 0; i < HANDLERS.length; i++) {
      var h = HANDLERS[i], m = h.method === 'GET' ? h.re.exec(path) : null;
      if (!m) continue;
      var params = {};
      h.keys.forEach(function (k, n) { params[k] = decodeURIComponent(m[n + 1]); });
      return h.fn({ method: 'GET', path: path, url: ctx.url, query: new URLSearchParams(), params: params, body: {}, init: {}, state: state, save: ctx.save });
    }
    return ok({ member: { user_id: uid, materials: matMemberMaterials(state, cid, uid) }, calculated_at: null });
  });

  /* =====================================================================
   * 60-commerce — participant offer and author page, payments, subscription,
   * refunds, value question, billing tariffs, author offers and leads, author
   * finance, payouts, payment profile, tax documents and payout receipts.
   * Mirrors ParticipantOfferController, CommunityOfferController, OfferMediaController,
   * BillingTariffController, PaymentController + PaymentCheckout, PaymentRefundController
   * + PaymentRefunds, CommunitySubscriptions, CommunityValueQuestion, FinanceController
   * + AuthorFinance, AuthorPayouts, AuthorPaymentProfile, AuthorPaymentDocuments and
   * PayoutReceipts (app/Http/Controllers, app/Actions).
   * Synthetic provider: POST answers confirmation_url null (no redirect); show/reconcile of a pending
   * payment give a resume link on https://checkout.example.test; the second reconcile succeeds.
   * Material tariffs are read from 50-materials (pricing.tariff); billing-tariffs edits of them
   * are kept here as overlay rows. Profiles of lead authors come from 30-people when present.
   * Owned state keys: offers, leads, payments, tariffs, payouts, paymentProfile, ledger,
   * offerResponses, extraPayments, refunds, offerTariffs, subCanceled.
   * ===================================================================== */

  var COM_SELLER = 12; // sole author of clubs 1 and 2 = PaymentAccess::seller (PaymentAccess.php:41-45)
  var COM_BPS = 1000; // config/billing.php:14 commission_bps
  var COM_CHECKOUT = 'https://checkout.example.test/p/'; // synthetic provider page: following the link pays and returns to the app (comFollowCheckout)
  var COM_TARIFF_ID_OFFSET = 5000; // tariffs created here: 5001+ (50-materials numbers its material tariffs from 1001)
  var COM_LONG_WORD = new Array(8).join('Продуктоваягипотеза').slice(0, 120); // one unbroken 120-character word
  var COM_SEED_INN = '771234567890'; // synthetic: fails the INN checksum on purpose
  var COM_SEED_BIC = '049999123'; // synthetic BIC; accounts below are generated to pass the server checksum
  var COM_VALUE_OPTIONS = { 'materials': 'Материалы', 'people-and-networking': 'Люди и нетворкинг', 'access-to-author': 'Доступ к автору', 'events': 'События' }; // CommunityValueQuestion.php:12, lang/ru/server.php:367-373
  var COM_ATTR = {
    title: '«Название»', description: '«Описание»', reason: '«Причина»', file: '«Файл»', category: '«Категория получателя»',
    inn: '«ИНН»', bic: '«БИК»', bank_account: '«Расчётный счёт»', cores_account: '«Корреспондентский счёт»', bank_name: '«Банк»',
    organization_reg_date: '«Дата регистрации»', organization_name: '«Название организации»', kpp: '«КПП»', ogrn: '«ОГРН»',
    ogrnip: '«ОГРНИП»', is_owner: '«Я руководитель организации»', authority_document: '«Документ о полномочиях»',
    payout_last_name: '«Фамилия»', payout_first_name: '«Имя»', payout_patronymic: '«Отчество»',
    payout_has_no_patronymic: '«Нет отчества»', citizenship: '«Гражданство»'
  }; // lang/ru/validation.php:173-205 (category: AuthorPaymentProfile.php:67 custom attribute)
  var COM_CUSTOM = {
    'organization_reg_date.today_or_past': 'Дата регистрации не может быть позже сегодняшнего дня.', // custom.organization_reg_date.before_or_equal
    'is_owner.accepted': 'Подтвердите, что вы руководитель организации, или приложите документ о полномочиях.'
  }; // lang/ru/validation.php:166-171
  var COM_MIME_EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/zip': 'zip', 'application/x-zip-compressed': 'zip', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };

  /* ---------- small utilities ---------- */
  function comHas(obj, key) { return obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key); }
  function comNowIso() { return new Date(now()).toISOString(); }
  function comAddDays(iso, days) { return new Date(Date.parse(iso) + days * DAY).toISOString(); }
  function comAddMonths(iso, months) {
    var d = new Date(iso), day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + Number(months || 0));
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
    return d.toISOString();
  }
  function comMskToday(offsetDays) { return new Date(now() + 3 * 3600000 + (offsetDays || 0) * DAY).toISOString().slice(0, 10); }
  function comAddWorkingDays(ymd, n) {
    var d = new Date(ymd + 'T00:00:00Z');
    while (n > 0) { d = new Date(d.getTime() + DAY); if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) n--; }
    return d.toISOString().slice(0, 10);
  }
  // AuthorPayouts.php:57-59: estimated date = today when Thursday, otherwise next Thursday (Moscow).
  function comNextThursday() {
    var msk = new Date(now() + 3 * 3600000);
    var add = (4 - msk.getUTCDay() + 7) % 7;
    return new Date(Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate() + add)).toISOString().slice(0, 10);
  }
  // Deterministic 64-hex digest standing in for sha256 (versions are opaque tokens to the client).
  function comHash(text) {
    var s = String(text), out = '';
    for (var round = 0; round < 8; round++) {
      var h = (0x811c9dc5 ^ Math.imul(round + 1, 0x9e3779b1)) >>> 0;
      for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
      h = (h ^ (h >>> 13)) >>> 0;
      out += ('00000000' + h.toString(16)).slice(-8);
    }
    return out;
  }
  function comTry(fn, fallback) { try { var v = fn(); return v === undefined || v === null ? fallback : v; } catch (e) { return fallback; } }
  function comList(v) { return Array.isArray(v) ? v : (v && Array.isArray(v.data) ? v.data : (v && Array.isArray(v.documents) ? v.documents : null)); }
  function comIsFile(v) { return typeof Blob !== 'undefined' && v instanceof Blob; }
  function comFileExt(file) {
    var ext = COM_MIME_EXT[file.type] || '';
    if (!ext && typeof file.name === 'string' && file.name.indexOf('.') > 0) ext = file.name.split('.').pop().toLowerCase();
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  function comIsInt(v, strict) {
    if (typeof v === 'number') return Number.isInteger(v);
    if (strict) return false;
    return typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v);
  }
  function comInt(v) { return v === undefined || v === null || v === '' || !comIsInt(v, false) ? null : Number(v); }
  function comBoolOrNull(v) { return v === undefined || v === null || v === '' ? null : (v === true || v === 1 || v === '1' || v === 'true'); }
  function comLen(s) { return Array.from(String(s)).length; }
  function comInputKeys(ctx) {
    var keys = Object.keys(ctx.body || {}).filter(function (k) { return k !== '_method'; });
    ctx.query.forEach(function (_v, k) { if (keys.indexOf(k) < 0) keys.push(k); });
    return keys;
  }
  function comQueryObject(query) { var o = {}; query.forEach(function (v, k) { o[k] = v; }); return o; }
  function comAttr(field) { return COM_ATTR[field] || String(field).replace(/_/g, ' '); }
  function comHasErrors(errors) { return Object.keys(errors).length > 0; }
  function comIsDate(v) { return typeof v === 'string' && !isNaN(Date.parse(v)); }
  function comIsYmd(v) {
    var m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }

  /* ---------- Laravel rule runner (wording: lang/ru/validation.php) ----------
   * TrimStrings + ConvertEmptyStringsToNull apply unless opts.trim === false (bootstrap/app.php:16
   * excludes POST/PUT /admin/communities/{id}/offers[/{id}] from trimming). */
  function comValidate(input, spec, opts) {
    var errors = {};
    var trim = !(opts && opts.trim === false);
    Object.keys(spec).forEach(function (field) {
      var rules = spec[field];
      var has = comHas(input, field);
      var v = has ? input[field] : undefined;
      if (typeof v === 'string') { if (trim) v = v.trim(); if (v === '') v = null; }
      var empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
      var numeric = rules.indexOf('integer') >= 0 || rules.indexOf('integer_strict') >= 0;
      var nullable = rules.indexOf('nullable') >= 0;
      if (rules.indexOf('sometimes') >= 0 && !has) return;
      var a = comAttr(field), msg = null;
      for (var i = 0; i < rules.length && msg === null; i++) {
        var rule = rules[i];
        if (typeof rule === 'function') { if (!empty) msg = rule(v, input); continue; }
        if (rule && rule.re) { if (!empty && !(typeof v === 'string' && rule.re.test(v))) msg = 'Значение поля ' + a + ' имеет некорректный формат.'; continue; }
        var name = rule.split(':')[0], arg = rule.slice(name.length + 1), args = arg ? arg.split(',') : [];
        if (name === 'sometimes' || name === 'nullable') continue;
        if (name === 'missing') { if (has) msg = 'Значение поля ' + a + ' должно отсутствовать.'; continue; }
        if (name === 'required') { if (empty) msg = 'Поле ' + a + ' обязательно.'; continue; }
        if (name === 'required_if') { if (empty && String(input[args[0]]) === args[1]) msg = 'Поле ' + a + ' обязательно для заполнения, когда ' + comAttr(args[0]) + ' содержит ' + args[1] + '.'; continue; }
        if (name === 'required_with') { var other = input[args[0]]; if (empty && other !== undefined && other !== null && String(other).trim() !== '') msg = 'Поле ' + a + ' обязательно для заполнения, когда ' + comAttr(args[0]) + ' указано.'; continue; }
        if (name === 'prohibited_unless') { if (!empty && args.slice(1).indexOf(String(input[args[0]])) < 0) msg = 'Значение поля ' + a + ' запрещено, если ' + comAttr(args[0]) + ' не состоит в ' + args.slice(1).join(', ') + '.'; continue; }
        if (!has) continue;
        if (v === null) {
          // A present null fails type rules unless the field is nullable (Validator::isNotNullIfMarkedAsNullable).
          if (nullable) break;
          if (name === 'string') msg = 'Значение поля ' + a + ' должно быть строкой.';
          else if (name === 'integer' || name === 'integer_strict') msg = 'Значение поля ' + a + ' должно быть целым числом.';
          else if (name === 'boolean') msg = 'Значение поля ' + a + ' должно быть логического типа.';
          else if (name === 'in') msg = 'Значение поля ' + a + ' отсутствует в списке разрешённых.';
          continue;
        }
        var n = Number(args[0]);
        switch (name) {
          case 'string': if (typeof v !== 'string') msg = 'Значение поля ' + a + ' должно быть строкой.'; break;
          case 'integer': if (!comIsInt(v, false)) msg = 'Значение поля ' + a + ' должно быть целым числом.'; break;
          case 'integer_strict': if (!comIsInt(v, true)) msg = 'Значение поля ' + a + ' должно быть целым числом.'; break;
          case 'boolean': if ([true, false, 0, 1, '0', '1'].indexOf(v) < 0) msg = 'Значение поля ' + a + ' должно быть логического типа.'; break;
          case 'accepted': if (['yes', 'on', '1', 1, true, 'true'].indexOf(v) < 0) msg = COM_CUSTOM[field + '.accepted'] || 'Вы должны принять ' + a + '.'; break;
          case 'min': if (numeric ? Number(v) < n : comLen(v) < n) msg = numeric ? 'Значение поля ' + a + ' должно быть не меньше ' + n + '.' : 'Количество символов в поле ' + a + ' должно быть не меньше ' + n + '.'; break;
          case 'max':
            if (comIsFile(v)) { if (v.size > n * 1024) msg = 'Размер файла в поле ' + a + ' не может быть больше ' + n + ' Кб.'; }
            else if (numeric) { if (Number(v) > n) msg = 'Значение поля ' + a + ' не может быть больше ' + n + '.'; }
            else if (comLen(v) > n) msg = 'Количество символов в значении поля ' + a + ' не может превышать ' + n + '.';
            break;
          case 'size': if (comLen(v) !== n) msg = 'Количество символов в поле ' + a + ' должно быть равным ' + n + '.'; break;
          case 'in': if (typeof v === 'object' || args.indexOf(String(v)) < 0) msg = 'Значение поля ' + a + ' отсутствует в списке разрешённых.'; break;
          case 'date': if (!comIsDate(v)) msg = 'Значение поля ' + a + ' должно быть корректной датой.'; break;
          case 'ymd': if (!comIsYmd(v)) msg = 'Значение поля ' + a + ' должно соответствовать формату даты: Y-m-d.'; break;
          // before_or_equal:today — Carbon 'today' in the app time zone, config/app.php 'timezone' => 'UTC' (not Moscow).
          case 'today_or_past': if (String(v) > new Date(now()).toISOString().slice(0, 10)) msg = COM_CUSTOM[field + '.today_or_past'] || 'Значение поля ' + a + ' должно быть датой до или равной today.'; break;
          case 'file': if (!comIsFile(v)) msg = 'В поле ' + a + ' должен быть указан файл.'; break;
          case 'mimes': if (comIsFile(v) && args.indexOf(comFileExt(v)) < 0 && !(comFileExt(v) === 'jpg' && args.indexOf('jpeg') >= 0)) msg = 'Файл, указанный в поле ' + a + ', должен быть одного из следующих типов: ' + args.join(', ') + '.'; break;
        }
      }
      if (msg !== null) errors[field] = [msg];
    });
    return errors;
  }

  /* ---------- seed builders ---------- */
  function comValidAccount(account, bic, correspondent) { // AuthorPaymentProfile.php:10-20
    if (!/^\d{20}$/.test(String(account)) || !/^\d{9}$/.test(String(bic))) return false;
    if (correspondent ? account.indexOf('301') !== 0 : account.indexOf('40') !== 0) return false;
    var prefix = correspondent || Number(bic.slice(-3)) < 50 ? '0' + bic.slice(4, 6) : bic.slice(-3);
    var digits = prefix + account, weights = [7, 1, 3], sum = 0;
    for (var i = 0; i < 23; i++) sum += Number(digits.charAt(i)) * weights[i % 3];
    return sum % 10 === 0;
  }
  function comMakeAccount(pattern, bic, correspondent) {
    for (var d = 0; d < 10; d++) { var acc = pattern.replace('?', String(d)); if (comValidAccount(acc, bic, correspondent)) return acc; }
    return pattern.replace('?', '0');
  }
  function comTariffRow(id, cid, kind, subject, title, amount, months, created) {
    return { id: id, community_id: cid, seller_user_id: COM_SELLER, kind: kind, subject_id: subject, title: title, amount_minor: amount, commission_bps: null, active: true, created_at: created, updated_at: created, period_months: months, one_time: false, archived_at: null };
  }
  function comSeedEntry(id, cid, paymentId, buyer, kind, subject, gross, occurred, months) {
    var commission = Math.floor((gross * COM_BPS + 5000) / 10000); // PaymentCheckout.php:156
    var start = kind === 'subscription' ? occurred : null;
    return {
      id: id, payment_id: paymentId, seller_user_id: COM_SELLER, community_id: cid, cause_type: 'payment', cause_id: paymentId, kind: 'capture',
      gross_minor: gross, author_minor: gross - commission, commission_minor: commission, commission_bps: COM_BPS,
      occurred_at: occurred, matures_at: comAddDays(occurred, 7), created_at: occurred, // AuthorFinance.php:21 matures 7 days later
      buyer_user_id: buyer, payment_kind: kind, subject_id: subject, period_months: months || null,
      period_start: start, period_end: start ? comAddMonths(start, months) : null
    };
  }
  function comSnapshotOf(profile, npdCheckedAt) { // AuthorPaymentProfile::snapshot (AuthorPaymentProfile.php:152-160)
    var out = { category: profile.category };
    Object.keys(profile.recipient).forEach(function (k) { out[k] = profile.recipient[k]; });
    out.profile_revision = profile.revision; out.directory_status = profile.directory_status; out.directory_revision = profile.directory_revision;
    out.directory_checked_at = profile.directory_checked_at; out.npd_status = 'confirmed'; out.npd_checked_at = npdCheckedAt;
    return out;
  }

  /* ---------- state defaults ---------- */
  registerModule('com', function () {
    var baseAt = isoAt(-18, 9, 0);
    var recipient = {
      bank_account: comMakeAccount('40817810?00000012345', COM_SEED_BIC, false), bank_name: 'Демо-банк (синтетический)', bic: COM_SEED_BIC,
      citizenship: 'Россия', cores_account: comMakeAccount('30101810?00000000123', COM_SEED_BIC, true), inn: COM_SEED_INN,
      organization_reg_date: dateAt(-420), payout_first_name: 'Алексей',
      // FormData sends booleans as '1'/'0' and the server stores the validated string as is (AuthorPaymentProfile.php:67-70, :87).
      payout_has_no_patronymic: '0', payout_last_name: 'Демо', payout_patronymic: 'Игоревич'
    };
    var profile = {
      id: 7, category: 'self_employed', revision: 3, recipient: recipient,
      directory_status: 'verified', directory_reason: null, directory_revision: 3,
      directory_checked_at: isoAt(-20, 12, 5), directory_attempted_at: isoAt(-20, 12, 4), directory_next_attempt_at: null,
      npd_status: 'confirmed', npd_checked_at: new Date(now() - 3 * 3600000).toISOString(),
      npd_attempted_at: new Date(now() - 3 * 3600000).toISOString(), npd_next_attempt_at: new Date(now() + 21 * 3600000).toISOString(),
      documents: [
        { id: 81, version: 1, recipient_revision: 2, category: 'self_employed', inn: COM_SEED_INN, mime: 'application/pdf', size: 184320, created_at: isoAt(-26, 10, 30), decision: 'rejected', reason: 'В справке не видна дата формирования. Загрузите новую выписку из приложения налоговой.', reviewer_user_id: null, reviewed_at: isoAt(-25, 15, 0) },
        { id: 82, version: 2, recipient_revision: 3, category: 'self_employed', inn: COM_SEED_INN, mime: 'application/pdf', size: 201216, created_at: isoAt(-19, 11, 10), decision: 'accepted', reason: null, reviewer_user_id: null, reviewed_at: isoAt(-18, 16, 40) }
      ]
    };
    return {
      offers: {
        1: [{
          id: 1, community_id: 1, title: 'Индивидуальный продуктовый разбор',
          description: 'За 90 минут разберём ваш продукт вместе: от гипотезы ценности до первых платящих клиентов.\n\nЧто входит:\n— аудит позиционирования и оффера;\n— разбор воронки и ключевых метрик;\n— план экспериментов на ближайшие четыре недели.\n\nПосле встречи пришлю конспект с решениями и списком задач.',
          terms: 'Встреча проходит онлайн в течение двух недель после оплаты. Перенести её можно один раз, не позднее чем за сутки.',
          status: 'published', created_at: isoAt(-45, 11, 0), updated_at: isoAt(-6, 15, 20),
          media: [{ id: '5f0c7a52-3d1e-4c8b-9a61-2b7e4d9c1a01', kind: 'image' }]
        }],
        2: []
      },
      // Two unread leads: with the visitor's own application the author home shows 3 (demo-journeys.ts:37-41).
      leads: { 1: [{ id: 1, offer_id: 1, user_id: 2, created_at: isoAt(-3, 10, 40), seen_at: null }, { id: 2, offer_id: 1, user_id: 17, created_at: isoAt(-1, 18, 15), seen_at: null }], 2: [] },
      // Purchases of the current user created by checkout; the base subscription payment 901 is flagged base:true.
      payments: [{
        id: 901, base: true, community_id: 1, buyer_user_id: 12, seller_user_id: COM_SELLER, kind: 'subscription', subject_id: 1,
        amount_minor: 490000, commission_minor: 49000, author_minor: 441000, currency: 'RUB', period_months: 1,
        period_start: baseAt, period_end: comAddMonths(baseAt, 1), status: 'succeeded', fulfillment_status: 'completed', fulfillment_error: null,
        access_revoked_at: null, expires_at: null, created_at: baseAt, updated_at: baseAt, captured_at: baseAt, retry_payment_id: null, entry: false, checks: 0
      }],
      tariffs: {
        // Material tariffs belong to 50-materials (material 9 → tariff 41); rows here are subscription tariffs,
        // tariffs created through billing-tariffs and overlays of material tariffs edited there (overlay:true).
        1: [comTariffRow(21, 1, 'subscription', 1, 'Месяц', 490000, 1, isoAt(-60, 10, 0))],
        2: [comTariffRow(25, 2, 'subscription', 2, 'Квартальное участие во втором сообществе: разборы продуктов, записи встреч, закрытые материалы и ответы автора в чате клуба', 1290000, 3, isoAt(-70, 9, 0))]
      },
      payouts: [
        {
          id: 61, seller_user_id: COM_SELLER, operation_key: 'demo-payout-61', amount_minor: 400000, currency: 'RUB', status: 'paid',
          recipient_snapshot: comSnapshotOf(profile, isoAt(-9, 9, 40)), estimated_date: dateAt(-6), schedule_blocker: null, batch_id: 5,
          paid_amount_minor: 400000, actual_transfer_date: dateAt(-6), actual_received_date: dateAt(-5), bank_reference: 'DEMO-0061',
          created_at: isoAt(-9, 10, 0), updated_at: isoAt(-5, 18, 0), allocations: [{ entry_id: 501, amount_minor: 400000 }],
          receipt: {
            status: 'accepted', due_date: comAddWorkingDays(dateAt(-5), 3), actual_received_date: dateAt(-5), current_receipt_id: 72,
            versions: [
              // The reviewer quoted a receipt number: one unbroken 120-character token in a rendered text field.
              { id: 71, version: 1, mime: 'image/jpeg', size: 96512, created_at: isoAt(-4, 19, 5), decision: 'rejected', reason: 'На чеке не видна сумма выплаты, а номер чека не найден в реестре: ' + (comHash('demo-receipt-71') + comHash('demo-receipt-71-v1')).slice(0, 120) + '. Сформируйте чек заново в приложении налоговой.' },
              { id: 72, version: 2, mime: 'application/pdf', size: 40960, created_at: isoAt(-3, 9, 20), decision: 'accepted', reason: 'Чек принят.' }
            ]
          }
        },
        {
          id: 62, seller_user_id: COM_SELLER, operation_key: 'demo-payout-62', amount_minor: 250000, currency: 'RUB', status: 'batched',
          recipient_snapshot: comSnapshotOf(profile, isoAt(-2, 9, 25)), estimated_date: comNextThursday(), schedule_blocker: null, batch_id: 6,
          paid_amount_minor: null, actual_transfer_date: null, actual_received_date: null, bank_reference: null,
          created_at: isoAt(-2, 9, 30), updated_at: isoAt(-1, 8, 0), allocations: [{ entry_id: 501, amount_minor: 41000 }, { entry_id: 502, amount_minor: 209000 }], receipt: null
        }
      ],
      paymentProfile: profile,
      ledger: {
        1: [
          comSeedEntry(501, 1, 901, 12, 'subscription', 1, 490000, baseAt, 1),
          comSeedEntry(502, 1, 811, 3, 'subscription', 1, 490000, isoAt(-11, 14, 30), 1),
          comSeedEntry(503, 1, 812, 2, 'material', 9, 290000, isoAt(-2, 16, 45), null)
        ],
        2: [comSeedEntry(504, 2, 821, 33, 'subscription', 2, 1290000, isoAt(-40, 11, 10), 3)]
      },
      // Per club: offer view log, value-question answers and the subscription cancel time.
      offerResponses: { 1: { views: [], value: {}, subscription_canceled_at: null }, 2: { views: [], value: {}, subscription_canceled_at: null } },
      extraPayments: [], // test key: purchases listed before the base payment
      refunds: [], // test key: billing-offers refunds
      offerTariffs: {}, // test key: the only source of offer tariffs ({key: tariff | tariff[]})
      subCanceled: false // test key: subscription.auto_renew = false
    };
  });

  /* ---------- offers ---------- */
  function comOffers(state, cid) { return communityMap(state, 'offers', Number(cid)); }
  function comFindOffer(state, cid, id) { var n = Number(id); return comOffers(state, cid).filter(function (o) { return Number(o.id) === n; })[0] || null; }
  function comPublishedOffer(state, cid, id) {
    return comOffers(state, cid).filter(function (o) { return o.status === 'published' && (id === undefined || Number(o.id) === Number(id)); })[0] || null;
  }
  function comOfferCommunity(state, offerId) { return [1, 2].filter(function (cid) { return comFindOffer(state, cid, offerId); })[0] || null; }
  // CommunityOffer::offerData (CommunityOffer.php:19-22). Media URLs are /api/... on the server; the demo serves DEMO_IMAGE.
  function comOfferData(offer) {
    var media = (offer.media || []).slice().sort(function (a, b) { return a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0; });
    return {
      id: offer.id, community_id: offer.community_id, title: offer.title, description: offer.description, terms: offer.terms,
      status: offer.status, created_at: offer.created_at, updated_at: offer.updated_at,
      media: media.map(function (m) { return { id: m.id, kind: m.kind, url: DEMO_IMAGE }; })
    };
  }
  function comOfferTerms(offer) { // CommunityOffer::purchaseTerms (CommunityOffer.php:13-17)
    var t = { title: offer.title, description: offer.description, terms: offer.terms };
    t.version = comHash(JSON.stringify({ title: t.title, description: t.description, terms: t.terms }));
    return t;
  }
  /* offerFor(state, cid) → the published offer of the club in participant shape or null:
   * {id, community_id, title, description, terms, status:'published', created_at, updated_at,
   *  media:[{id, kind:'image'|'video', url}], price_minor:number|null, currency:'RUB'|null}.
   * price_minor/currency are a mock extension (the server sends no price, CommunityOffer.php:21);
   * GoalHome and the offer screen read them. */
  function offerFor(state, cid) {
    var offer = comPublishedOffer(state, cid);
    if (!offer) return null;
    var data = comOfferData(offer);
    var tariff = comActiveTariffs(state, cid).filter(function (t) { return t.kind === 'offer' && t.subject_id === Number(offer.id); })[0] || null;
    data.price_minor = tariff ? tariff.amount_minor : null;
    data.currency = tariff ? 'RUB' : null;
    return data;
  }
  function comLeads(state, cid) { return communityMap(state, 'leads', Number(cid)); }
  function comResponses(state, cid) {
    if (!isPlainObject(state.offerResponses)) state.offerResponses = {};
    var r = state.offerResponses[cid];
    if (!isPlainObject(r)) r = state.offerResponses[cid] = {};
    if (!Array.isArray(r.views)) r.views = [];
    if (!isPlainObject(r.value)) r.value = {};
    if (r.subscription_canceled_at === undefined) r.subscription_canceled_at = null;
    return r;
  }
  function comPositioningComplete(state, cid) {
    var s = typeof settingsFor === 'function' ? comTry(function () { return settingsFor(state, Number(cid)); }, null) : null;
    if (s && typeof s.positioning_complete === 'boolean') return s.positioning_complete;
    var c = communityById(cid);
    return Boolean(c && c.positioning_complete);
  }

  /* ---------- tariffs (billing_tariffs rows) ---------- */
  function comNormTariff(t, cid) {
    return {
      id: Number(t.id), community_id: Number(cid), seller_user_id: t.seller_user_id === undefined ? COM_SELLER : Number(t.seller_user_id),
      kind: t.kind, subject_id: Number(t.subject_id), title: String(t.title || ''), amount_minor: Number(t.amount_minor),
      commission_bps: t.commission_bps === undefined || t.commission_bps === null ? null : Number(t.commission_bps),
      active: t.active !== false && t.active !== 0, created_at: t.created_at || null, updated_at: t.updated_at || null,
      period_months: t.period_months === undefined || t.period_months === null ? null : Number(t.period_months),
      one_time: Boolean(t.one_time), archived_at: t.archived_at || null
    };
  }
  function comTariffVersion(t) { // MaterialTariff::version (MaterialTariff.php:38-46)
    var fields = [Number(t.id), t.title, Number(t.amount_minor), Boolean(t.active), t.updated_at || null];
    if (t.kind === 'subscription') { fields.push(Number(t.period_months)); fields.push(Boolean(t.one_time)); }
    return comHash(JSON.stringify(fields));
  }
  function comTariffOut(t) { // BillingTariffController::receiptTariff (BillingTariffController.php:98-117)
    return {
      id: t.id, community_id: t.community_id, seller_user_id: t.seller_user_id, kind: t.kind, subject_id: t.subject_id, title: t.title,
      amount_minor: t.amount_minor, commission_bps: t.commission_bps, active: t.active, created_at: t.created_at, updated_at: t.updated_at,
      period_months: t.period_months, one_time: t.one_time, archived_at: t.archived_at, version: comTariffVersion(t)
    };
  }
  // state.offerTariffs: {key: tariff | tariff[]}; the club comes from tariff.community_id or the offer it sells.
  function comOfferTariffEntries(state) {
    var map = isPlainObject(state.offerTariffs) ? state.offerTariffs : {};
    var out = [];
    Object.keys(map).forEach(function (key) {
      var value = map[key];
      (Array.isArray(value) ? value : [value]).forEach(function (t, index) {
        if (!isPlainObject(t) || t.kind !== 'offer') return;
        out.push({ key: key, index: Array.isArray(value) ? index : -1, tariff: t, cid: Number(t.community_id) || comOfferCommunity(state, t.subject_id) });
      });
    });
    return out;
  }
  // Offer 1 is sold for 4 000 ₽ (tariff 11) unless offerTariffs holds its own row; an inactive row there makes it free.
  // ?case=paid adds entry tariffs 22/23.
  function comPaidExtras(state, cid) {
    if (Number(cid) !== 1) return [];
    var stored = communityMap(state, 'tariffs', 1).map(function (t) { return Number(t.id); });
    var created = isoAt(-30, 10, 0);
    var rows = (isPaidCase() ? [comTariffRow(22, 1, 'subscription', 1, 'Полгода', 890000, 6, created), comTariffRow(23, 1, 'subscription', 1, 'Год', 1190000, 12, created)] : [])
      .filter(function (t) { return stored.indexOf(t.id) < 0; });
    var sold = comOfferTariffEntries(state).some(function (e) { return e.cid === 1 && Number(e.tariff.subject_id) === 1; });
    if (!sold && comFindOffer(state, 1, 1)) rows.push(comTariffRow(11, 1, 'offer', 1, 'Индивидуальный продуктовый разбор', 400000, null, created));
    return rows;
  }
  // Writes in the paid case first persist the synthetic paid-case rows so deactivation/edits apply to them.
  function comMaterializePaid(state) {
    comPaidExtras(state, 1).forEach(function (t) {
      if (t.kind === 'offer') { if (!isPlainObject(state.offerTariffs)) state.offerTariffs = {}; state.offerTariffs[String(t.id)] = t; }
      else communityMap(state, 'tariffs', 1).push(t);
    });
  }
  // Material tariff from a 50-materials record: pricing.tariff = MaterialTariff::states row (50-materials.js materialsFor).
  function comMaterialSourceTariff(m, cid) {
    var t = m && isPlainObject(m.pricing) && isPlainObject(m.pricing.tariff) ? m.pricing.tariff : null;
    if (!t || !comIsInt(t.id, false) || !comIsInt(t.amount_minor, false)) return null;
    var row = comTariffRow(Number(t.id), cid, 'material', Number(m.id), t.title || m.title, Number(t.amount_minor), null, t.created_at || null);
    row.active = t.active !== false; row.updated_at = t.updated_at || t.created_at || null; row.archived_at = t.archived_at || null;
    return row;
  }
  // Materials of the club from 50-materials (author shape); fallback without it: material 9 «Чек-лист запуска»
  // sold by tariff 41 for 2 900 ₽ (same ids as 50-materials).
  function comMaterialCatalog(state, cid) {
    cid = Number(cid);
    var list = typeof materialsFor === 'function' ? comList(comTry(function () { return materialsFor(state, cid); }, null)) : null;
    if (list) {
      return list.filter(function (m) { return m && m.id !== undefined; }).map(function (m) {
        return { id: Number(m.id), title: m.title, status: m.status || 'published', access: m.access || 'community', cohort_id: m.cohort_id || null, deleted: Boolean(m.deleted_at), tariff: comMaterialSourceTariff(m, cid) };
      });
    }
    if (cid !== 1) return [];
    var t = comTariffRow(41, 1, 'material', 9, 'Чек-лист запуска', 290000, null, isoAt(-8, 10, 20));
    return [{ id: 9, title: 'Чек-лист запуска', status: 'published', access: 'community', cohort_id: null, deleted: false, tariff: t }];
  }
  function comMaterial(state, cid, id) { return comMaterialCatalog(state, cid).filter(function (m) { return m.id === Number(id) && !m.deleted; })[0] || null; }
  function comMaterialVisible(state, cid, m) { // PaymentAccess.php:78-79: published, community access or member of the cohort
    if (!m || m.deleted || m.status !== 'published') return false;
    if (m.access === 'community') return true;
    if (m.access === 'cohort' && m.cohort_id && typeof isInCohort === 'function') return Boolean(comTry(function () { return isInCohort(state, Number(cid), m.cohort_id, CURRENT_USER_ID); }, false));
    return false;
  }
  // Every billing_tariffs row of the club: material tariffs of 50-materials (an overlay row with the same id wins while
  // the source row is unchanged), rows stored here, ?case=paid extras and the offerTariffs test key.
  function comAllTariffs(state, cid) {
    cid = Number(cid);
    var stored = communityMap(state, 'tariffs', cid);
    var rows = [], sourced = {};
    comMaterialCatalog(state, cid).forEach(function (m) {
      if (!m.tariff || m.deleted) return;
      sourced[m.tariff.id] = true;
      var overlay = stored.filter(function (t) { return t && t.overlay && Number(t.id) === m.tariff.id; })[0];
      rows.push(comNormTariff(overlay && overlay.source_updated_at === m.tariff.updated_at ? overlay : m.tariff, cid));
    });
    stored.forEach(function (t) { if (t && !t.overlay && !sourced[Number(t.id)]) rows.push(comNormTariff(t, cid)); });
    rows = rows.concat(comPaidExtras(state, cid));
    comOfferTariffEntries(state).forEach(function (e) { if (e.cid === cid) rows.push(comNormTariff(e.tariff, cid)); });
    return rows;
  }
  function comActiveTariffs(state, cid) { // PaymentAccess::activeTariffs (PaymentAccess.php:47-50)
    return comAllTariffs(state, cid).filter(function (t) { return t.active && !t.archived_at && t.seller_user_id === COM_SELLER; });
  }
  function comSubscriptionTariffs(state, cid) { // PaymentAccess::subscriptionTariffs (PaymentAccess.php:52-56)
    return comActiveTariffs(state, cid).filter(function (t) { return t.kind === 'subscription' && t.subject_id === Number(cid); })
      .sort(function (a, b) { return (a.period_months - b.period_months) || (a.id - b.id); });
  }
  /* comMaterialTariffFor(state, cid, materialId) → active material tariff {id, title, amount_minor, active, ...} or null (for 50-materials). */
  function comMaterialTariffFor(state, cid, materialId) {
    return comActiveTariffs(state, cid).filter(function (t) { return t.kind === 'material' && t.subject_id === Number(materialId); })[0] || null;
  }
  /* entryTariffsFor(state, cid) → EntryTariff[] (pages/participant/PaidEntryCheckout.tsx:19), ordered by period then id:
   * [{id, title, amount_minor, period_months, one_time:boolean, provider_disclosure_id:null}]. Default club 1: [21 «Месяц» 4 900 ₽];
   * ?case=paid: 21, 22 «Полгода» 8 900 ₽, 23 «Год» 11 900 ₽. Callers offer checkout only when the access mode is 'paid'
   * (ParticipantAdmissionController.php:120-123). */
  function entryTariffsFor(state, cid) {
    return comSubscriptionTariffs(state, cid).map(function (t) {
      return { id: t.id, title: t.title, amount_minor: t.amount_minor, period_months: t.period_months, one_time: t.one_time, provider_disclosure_id: null };
    });
  }
  /* comEntryCheckoutFor(state, cid) → EntryCheckout {options, tariff?, provider_disclosure_id?, terms, auto_renew, pending_payment_id} or null
   * (ParticipantAdmissionController.php:116-131), for the entry module. */
  function comEntryCheckoutFor(state, cid) {
    var options = entryTariffsFor(state, cid);
    var pending = comPendingSubscription(state, Number(cid));
    if (!options.length && !pending) return null;
    var row = comSubscriptionRow(state, Number(cid));
    var out = { options: options, terms: { terms_version: null, terms_content: null }, auto_renew: Boolean(row && !row.canceled_at), pending_payment_id: pending ? pending.id : null };
    if (options.length === 1) { out.tariff = options[0]; out.provider_disclosure_id = null; }
    return out;
  }

  /* ---------- payments ---------- */
  function comNormPayment(p) {
    var status = p.status || 'pending';
    var amount = Number(p.amount_minor || 0);
    var commission = p.commission_minor === undefined || p.commission_minor === null ? Math.floor((amount * COM_BPS + 5000) / 10000) : Number(p.commission_minor);
    return {
      id: Number(p.id), community_id: Number(p.community_id || 1), buyer_user_id: p.buyer_user_id === undefined ? CURRENT_USER_ID : Number(p.buyer_user_id),
      seller_user_id: p.seller_user_id === undefined ? COM_SELLER : Number(p.seller_user_id), kind: p.kind, subject_id: Number(p.subject_id),
      amount_minor: amount, commission_minor: commission, author_minor: p.author_minor === undefined || p.author_minor === null ? amount - commission : Number(p.author_minor),
      currency: p.currency || 'RUB', period_months: p.period_months === undefined || p.period_months === null ? null : Number(p.period_months),
      period_start: p.period_start || null, period_end: p.period_end || null, status: status,
      fulfillment_status: p.fulfillment_status || (status === 'succeeded' ? 'completed' : 'pending'), fulfillment_error: p.fulfillment_error || null,
      access_revoked_at: p.access_revoked_at || (p.access_revoked ? (p.created_at || null) : null), expires_at: p.expires_at || null,
      created_at: p.created_at || null, updated_at: p.updated_at || p.created_at || null,
      captured_at: p.captured_at || (status === 'succeeded' ? p.created_at || null : null), retry_payment_id: p.retry_payment_id || null,
      entry: Boolean(p.entry), base: Boolean(p.base), checks: Number(p.checks || 0), stored: Boolean(p.__stored)
    };
  }
  /* paymentsFor(state) → purchases of the current user, newest first: checkout-created payments, then the test key
   * extraPayments, then the base subscription payment 901 (hidden in verified mode or after a paid entry).
   * Each item: {id, community_id, buyer_user_id, seller_user_id, kind:'subscription'|'event'|'material'|'offer', subject_id,
   * amount_minor, commission_minor, author_minor, currency, period_months, period_start, period_end,
   * status:'pending'|'succeeded'|'canceled', fulfillment_status:'pending'|'completed'|..., fulfillment_error, access_revoked_at,
   * expires_at, created_at, updated_at, captured_at, retry_payment_id, entry, base, checks}.
   * A purchase is fulfilled when status==='succeeded' && fulfillment_status==='completed' && !access_revoked_at
   * (PaymentAccess::fulfilledPurchases, PaymentAccess.php:127-130). */
  function paymentsFor(state) {
    var own = Array.isArray(state.payments) ? state.payments : [];
    var created = own.filter(function (p) { return p && !p.base; }).map(function (p) { var n = comNormPayment(p); n.stored = true; return n; })
      .sort(function (a, b) { return b.id - a.id; });
    var extra = (Array.isArray(state.extraPayments) ? state.extraPayments : []).filter(isPlainObject).map(comNormPayment);
    var joined = created.some(function (p) { return p.entry; });
    var base = MODE.identity === 'verified' || joined ? [] : own.filter(function (p) { return p && p.base; }).map(comNormPayment);
    return created.concat(extra, base);
  }
  function comFulfilled(p) { return p.status === 'succeeded' && p.fulfillment_status === 'completed' && !p.access_revoked_at; }
  function comHasPurchase(state, cid, kind, subject) { // PaymentAccess::has
    return paymentsFor(state).some(function (p) { return p.buyer_user_id === CURRENT_USER_ID && p.community_id === Number(cid) && p.kind === kind && p.subject_id === Number(subject) && comFulfilled(p); });
  }
  function comOwnPayment(state, cid, id) {
    return paymentsFor(state).filter(function (p) { return p.id === Number(id) && p.community_id === Number(cid) && p.buyer_user_id === CURRENT_USER_ID; })[0] || null;
  }
  function comStoredPayment(state, id) { return (Array.isArray(state.payments) ? state.payments : []).filter(function (p) { return p && !p.base && Number(p.id) === Number(id); })[0] || null; }
  function comPendingSubscription(state, cid) { // PaymentAccess::pendingSubscription (PaymentAccess.php:132-140)
    return paymentsFor(state).filter(function (p) {
      return p.community_id === cid && p.kind === 'subscription' && p.subject_id === cid && !p.access_revoked_at && p.status !== 'canceled' &&
        (p.status !== 'succeeded' || (p.fulfillment_status !== 'completed' && p.period_end && Date.parse(p.period_end) > now()));
    }).sort(function (a, b) { return b.id - a.id; })[0] || null;
  }
  function comHistoryRow(p) { // BillingTariffController.php:171-175
    return { id: p.id, kind: p.kind, subject_id: p.subject_id, amount_minor: p.amount_minor, period_months: p.period_months, status: p.status, fulfillment_status: p.fulfillment_status, fulfillment_error: p.fulfillment_error, period_start: p.period_start, period_end: p.period_end, created_at: p.created_at, access_revoked: Boolean(p.access_revoked_at) };
  }
  function comEvents(state, cid) { return typeof eventsFor === 'function' ? (comList(comTry(function () { return eventsFor(state, Number(cid)); }, null)) || []) : []; }
  // Seats of an event: own RSVP and going count from 40-events (evSummaryFor) plus unexpired pending event payments
  // here (PaymentAccess::occupied = going RSVPs + active reservations, PaymentAccess.php:186-194).
  function comEventSeats(state, cid, e) {
    var summary = typeof evSummaryFor === 'function' ? comTry(function () { return evSummaryFor(state, Number(cid), Number(e.id)); }, null) : null;
    var going = summary ? Number(summary.going_count || 0) : Number(e.going_count || (e.rsvp_counts && e.rsvp_counts.going) || 0);
    var held = paymentsFor(state).filter(function (p) { return p.kind === 'event' && p.subject_id === Number(e.id) && p.community_id === Number(cid) && p.status === 'pending' && p.expires_at && Date.parse(p.expires_at) > now(); }).length;
    var capacity = e.capacity === undefined || e.capacity === null ? null : Number(e.capacity);
    return { own: summary ? summary.status || null : null, occupied: going + held, remaining: capacity === null ? null : Math.max(0, capacity - going - held), capacity: capacity };
  }
  function comOnward(state, p) { // PaymentAccess::onwardDestination (PaymentAccess.php:11-39)
    if (p.buyer_user_id !== CURRENT_USER_ID || !comFulfilled(p)) return null;
    var cid = p.community_id, c = communityById(cid);
    if (p.kind === 'event') {
      return comEvents(state, cid).some(function (e) { return Number(e.id) === p.subject_id; }) ? { href: '/app/communities/' + cid + '/events/' + p.subject_id, label: 'Открыть оплаченное событие' } : null;
    }
    if (MODE.identity === 'verified' || !isMember(cid, CURRENT_USER_ID)) return null;
    if (p.kind === 'subscription') {
      if (!p.period_end || Date.parse(p.period_end) <= now()) return null;
      // Entry payments continue to activation; members return to the club home (entry destination).
      // PaymentAccess.php:23-26 — the participant entry destination (15-participant partDestination: goal step while the
      // activation is unstarted, otherwise the club home).
      var dest = p.entry && typeof partDestination === 'function' ? comTry(function () { return partDestination(state, c); }, null) : null;
      if (dest) return { href: dest, label: 'Продолжить в сообществе' };
      return p.entry ? { href: '/participant/entry/' + c.slug + '?activation=goal', label: 'Продолжить в сообществе' } : { href: '/app/communities/' + cid + '/dashboard', label: 'Продолжить в сообществе' };
    }
    if (p.kind === 'material') return comMaterial(state, cid, p.subject_id) ? { href: '/app/communities/' + cid + '/materials/' + p.subject_id, label: 'Открыть оплаченный материал' } : null;
    if (p.kind === 'offer') return comPublishedOffer(state, cid, p.subject_id) ? { href: '/app/communities/' + cid + '/offers/' + p.subject_id, label: 'Открыть купленное предложение' } : null;
    return null;
  }
  function comPaymentShow(state, p) { // PaymentController::show (PaymentController.php:70-84)
    var c = communityById(p.community_id);
    return {
      id: p.id, kind: p.kind, subject_id: p.subject_id, status: p.status, fulfillment_status: p.fulfillment_status, fulfillment_error: p.fulfillment_error,
      amount_minor: p.amount_minor, period_months: p.period_months, currency: p.currency,
      // Stored pending payments expose the synthetic provider page; the SPA shows it as a resume link after reconcile
      // (following it pays, comFollowCheckout). POST answers null so nothing redirects.
      confirmation_url: p.stored && p.status === 'pending' ? COM_CHECKOUT + p.id : null,
      expires_at: p.kind === 'event' ? p.expires_at : null, onward: comOnward(state, p),
      // The demo participant has an unstarted activation, so the entry page would send a renewing member to the newcomer's goal step.
      entry_return: p.entry && p.kind === 'subscription' && p.subject_id === p.community_id && c ? '/participant/entry/' + c.slug + '?payment_id=' + p.id : null,
      access_revoked: Boolean(p.access_revoked_at)
    };
  }
  // Synthetic provider capture: payment succeeds, access follows (PaymentAccess::synchronize) and the ledger gets a capture entry.
  function comCapture(state, stored) {
    var at = comNowIso();
    stored.status = 'succeeded'; stored.fulfillment_status = 'completed'; stored.captured_at = at; stored.verified_at = at; stored.updated_at = at;
    var p = comNormPayment(stored);
    var entry = comSeedEntry(nextId(state, 'comEntry'), p.community_id, p.id, p.buyer_user_id, p.kind, p.subject_id, p.amount_minor, at, p.period_months);
    entry.period_start = p.period_start; entry.period_end = p.period_end;
    communityMap(state, 'ledger', p.community_id).push(entry);
    // A paid entry makes the verified visitor a member of club 1 (mock identity switch; see open issues).
    // state.verified (15-participant/99-boot) is reset too, otherwise a reload of /participant/entry/* answers as a non-member again.
    if (p.entry && MODE.identity === 'verified') { MODE.identity = 'author'; state.verified = false; }
    // PaymentAccess::synchronize: a fulfilled event purchase makes the buyer "going" (PaymentAccess.php:242).
    if (p.kind === 'event' && typeof evApplyEventPurchase === 'function') comTry(function () { evApplyEventPurchase(state, p.subject_id); return true; }, null);
  }

  // A purchase made on the demo lives until the app is opened again, so the unpaid path can be walked every time.
  function comLaunch() {
    var session = typeof sessionStorage !== 'undefined' ? sessionStorage : null, id = null;
    try { id = session && session.getItem('clubhub_tma_demo_launch'); if (session && !id) { id = now() + '-' + Math.random(); session.setItem('clubhub_tma_demo_launch', id); } } catch (e) { id = null; }
    return id;
  }
  function comForgetPurchases(state) {
    var launch = comLaunch();
    if (!launch || !Array.isArray(state.payments)) return false;
    var old = state.payments.filter(function (p) { return p && !p.base && !p.entry && p.checks !== undefined && p.launch !== launch; });
    if (!old.length) return false;
    state.payments = state.payments.filter(function (p) { return old.indexOf(p) < 0; });
    old.forEach(function (p) {
      var rows = communityMap(state, 'ledger', p.community_id);
      for (var i = rows.length - 1; i >= 0; i--) if (rows[i].payment_id === p.id) rows.splice(i, 1);
      var key = String(p.subject_id);
      if (p.kind === 'event' && isPlainObject(state.rsvpByEvent) && Array.isArray(state.rsvpByEvent[key])) state.rsvpByEvent[key] = state.rsvpByEvent[key].filter(function (r) { return r && Number(r.user_id) !== CURRENT_USER_ID; });
    });
    return true;
  }
  // «Продолжить оплату» in a browser: no provider page exists on the demo, so the payment is captured and the page checks its status.
  function comFollowCheckout(event) {
    var link = event.target && event.target.closest ? event.target.closest('a[href^="' + COM_CHECKOUT + '"]') : null;
    if (!link) return;
    event.preventDefault(); event.stopPropagation();
    var state = loadState(), stored = comStoredPayment(state, link.href.slice(COM_CHECKOUT.length));
    if (!stored) return;
    if (stored.status === 'pending') { comCapture(state, stored); saveState(state); }
    var check = Array.prototype.filter.call(document.querySelectorAll('button'), function (b) { return /^Проверить (оплату|статус)$/.test(b.textContent.trim()) && b.offsetParent; })[0];
    if (check) check.click();
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', comFollowCheckout, true);

  /* ---------- subscription ---------- */
  // Subscription agreement 1 belongs to base payment 901; demo entry/renewal payments are one-time and create no agreement.
  function comSubscriptionRow(state, cid) {
    if (Number(cid) !== 1) return null;
    var base = paymentsFor(state).filter(function (p) { return p.base && p.community_id === 1; })[0];
    if (!base) return null;
    var canceledAt = state.subCanceled ? (comResponses(state, 1).subscription_canceled_at || comNowIso()) : null;
    return { id: 1, initial_payment_id: base.id, canceled_at: canceledAt, payment_method_ready: true, consent_version: null };
  }
  function comCoverage(state, cid) { // PaymentAccess::subscriptionCoverage (PaymentAccess.php:142-155)
    return paymentsFor(state).filter(function (p) {
      return p.community_id === cid && p.kind === 'subscription' && p.subject_id === cid && comFulfilled(p) && p.period_start && p.period_end && Date.parse(p.period_end) > Date.parse(p.period_start);
    }).sort(function (a, b) { return Date.parse(b.period_end) - Date.parse(a.period_end); })[0] || null;
  }
  function comSubscriptionShow(state, cid) { // CommunitySubscriptions::show (CommunitySubscriptions.php:168-181)
    cid = Number(cid);
    var row = comSubscriptionRow(state, cid), cov = comCoverage(state, cid);
    if (!row && !cov) return null;
    var initial = row ? paymentsFor(state).filter(function (p) { return p.id === row.initial_payment_id; })[0] : null;
    return {
      id: row ? row.id : null, auto_renew: Boolean(row && !row.canceled_at), canceled_at: row ? row.canceled_at : null,
      paid_through: cov ? cov.period_end : null, grace_until: cov && cov.base && row ? comAddDays(cov.period_end, 3) : null,
      saved_method_ready: Boolean(row && row.payment_method_ready), renewal_amount_minor: initial ? initial.amount_minor : null,
      renewal_period_months: initial ? initial.period_months : null, renewal_currency: initial ? initial.currency : null,
      pending_payment: null, notification_fallback: false
    };
  }
  /* subscriptionFor(state) → club-1 subscription of the current user in CommunitySubscriptions::show shape or null:
   * {id:1|null, auto_renew:!subCanceled, canceled_at, paid_through, grace_until, saved_method_ready, renewal_amount_minor:490000,
   *  renewal_period_months:1, renewal_currency:'RUB', pending_payment:null, notification_fallback:false, community_id:1}. */
  function subscriptionFor(state) {
    var s = comSubscriptionShow(state, 1);
    if (s) s.community_id = 1; // extra key for /participant/billing-communities (10-auth); the HTTP show omits it
    return s;
  }

  /* ---------- billing-offers helpers ---------- */
  function comAccessMode(state, cid) {
    cid = Number(cid);
    if (isPaidCase() && cid === 1) return 'paid';
    var a = typeof accessFor === 'function' ? comTry(function () { return accessFor(state, cid); }, null) : null;
    if (a && a.mode) return a.mode;
    return cid === 1 && state.accessMode ? state.accessMode : 'free';
  }
  function comIsParticipant(cid) { return MODE.identity !== 'verified' && isMember(Number(cid), CURRENT_USER_ID); }
  function comBillingRelated(state, cid) { // BillingTariffController.php:11-17, :135
    return comIsParticipant(cid) || paymentsFor(state).some(function (p) { return p.community_id === cid; }) || Boolean(comSubscriptionRow(state, cid));
  }
  // Community public-offer (terms) document = purchase_documents (BillingTariffController.php:170).
  function comPurchaseDocuments(state, cid) {
    var docs = typeof legalDocumentsFor === 'function' ? comList(comTry(function () { return legalDocumentsFor(state, Number(cid)); }, null)) : null;
    if (docs) {
      var terms = docs.filter(function (d) { return d && d.kind === 'terms' && d.id !== undefined; }).sort(function (a, b) { return Number(b.version) - Number(a.version); })[0];
      if (!terms) return [];
      var out = {};
      Object.keys(terms).forEach(function (k) { out[k] = terms[k]; });
      out.key = 'community:' + terms.id; out.required = true; out.accepted = true; out.accepted_version = terms.version;
      return [out];
    }
    return [{ id: 300 + Number(cid), kind: 'terms', version: 1, format: 'text', created_at: isoAt(-60, 12, 0), key: 'community:' + (300 + Number(cid)), required: true, accepted: true, accepted_version: 1,
      content: 'Публичная оферта клуба (синтетический документ).\n\n1. Оплата открывает доступ к выбранной покупке.\n2. Возврат можно запросить в истории платежей до начала оказания услуги.' }];
  }
  function comEventOffers(state, cid) { // PaymentAccess::appendEventOffers (PaymentAccess.php:110-120)
    return comEvents(state, cid).filter(function (e) {
      return Number(e.price_minor) > 0 && (e.currency || 'RUB') === 'RUB' && Date.parse(e.starts_at) > now() && !e.deleted_at && !comHasPurchase(state, cid, 'event', e.id);
    }).sort(function (a, b) { return Date.parse(a.starts_at) - Date.parse(b.starts_at); }).map(function (e) {
      var remaining = comEventSeats(state, cid, e).remaining;
      return { id: 'event:' + e.id, kind: 'event', subject_id: Number(e.id), title: e.title, subject_title: e.title, amount_minor: Number(e.price_minor), period_months: null, starts_at: new Date(e.starts_at).toISOString(), remaining: remaining };
    }).filter(function (t) { return t.remaining !== 0; });
  }
  // PaymentAccess::sellableOffers (PaymentAccess.php:74-102). Deviation: subscription tariffs are listed in every access
  // mode (the server lists them only in paid mode, :84) because the renewal/provider tests expect them on the free demo club.
  function comSellable(state, cid) {
    cid = Number(cid);
    var rows = comActiveTariffs(state, cid).filter(function (t) {
      if (t.kind === 'subscription') return t.subject_id === cid;
      if (t.kind === 'material') return comMaterialVisible(state, cid, comMaterial(state, cid, t.subject_id));
      if (t.kind === 'offer') return Boolean(comPublishedOffer(state, cid, t.subject_id));
      return false;
    }).sort(function (a, b) {
      var pa = a.period_months === null ? Infinity : a.period_months, pb = b.period_months === null ? Infinity : b.period_months;
      return (pa - pb) || (a.id - b.id);
    }).map(function (t) {
      var subject = t.kind === 'material' ? (comMaterial(state, cid, t.subject_id) || {}).title : t.kind === 'offer' ? comPublishedOffer(state, cid, t.subject_id).title : t.title;
      return { id: t.id, community_id: t.community_id, seller_user_id: t.seller_user_id, kind: t.kind, subject_id: t.subject_id, title: t.title, amount_minor: t.amount_minor, period_months: t.period_months, one_time: t.one_time, subject_title: subject === undefined ? null : subject };
    });
    return rows.concat(comEventOffers(state, cid));
  }
  function comRefundList(state) {
    return (Array.isArray(state.refunds) ? state.refunds : []).filter(isPlainObject).map(function (r) {
      return { id: Number(r.id), payment_id: Number(r.payment_id), community_id: r.community_id === undefined ? null : Number(r.community_id), status: r.status || 'requested', reason: r.reason || '', error_code: r.error_code || null, amount_minor: Number(r.amount_minor || 0), commission_minor: r.commission_minor === undefined ? null : r.commission_minor, currency: r.currency || 'RUB', route: r.route || null, returned_at: r.returned_at || null, confirmed_at: r.confirmed_at || null, created_at: r.created_at || null };
    });
  }

  /* ---------- ledger, finance and payouts ---------- */
  function comEntries(state, cid) { return cid ? communityMap(state, 'ledger', Number(cid)).slice() : communityMap(state, 'ledger', 1).concat(communityMap(state, 'ledger', 2)); }
  function comMature(e, at) { return Date.parse(e.matures_at) <= (at || now()); }
  function comEntryOut(e) {
    return { id: e.id, payment_id: e.payment_id, seller_user_id: e.seller_user_id, community_id: e.community_id, cause_type: e.cause_type, cause_id: e.cause_id, kind: e.kind, gross_minor: e.gross_minor, author_minor: e.author_minor, commission_minor: e.commission_minor, commission_bps: e.commission_bps, occurred_at: e.occurred_at, matures_at: e.matures_at, created_at: e.created_at };
  }
  function comPayouts(state) { if (!Array.isArray(state.payouts)) state.payouts = []; return state.payouts; }
  // Unreleased allocations (failed payouts release theirs, AuthorPayouts.php:111-113).
  function comAllocations(state) {
    var out = [];
    comPayouts(state).forEach(function (p) { if (p.status !== 'failed') (p.allocations || []).forEach(function (a) { out.push({ payout: p, entry_id: Number(a.entry_id), amount_minor: Number(a.amount_minor) }); }); });
    return out;
  }
  function comPendingRefundMinor(state, paymentIds) { // PaymentRefunds::pendingLiability (PaymentRefunds.php:19-23)
    return comRefundList(state).filter(function (r) { return r.route && ['prepared', 'pending', 'ambiguous', 'evidence_pending', 'review_required'].indexOf(r.status) >= 0 && (!paymentIds || paymentIds.indexOf(r.payment_id) >= 0); })
      .reduce(function (s, r) { return s + r.amount_minor; }, 0);
  }
  function comAvailable(state) { // AuthorPayouts::available (AuthorPayouts.php:15-21)
    var mature = comEntries(state).filter(function (e) { return comMature(e); }).reduce(function (s, e) { return s + e.author_minor; }, 0);
    var allocated = comAllocations(state).reduce(function (s, a) { return s + a.amount_minor; }, 0);
    return mature - allocated - comPendingRefundMinor(state, null);
  }
  // Seller-side payments: checkout payments of the current user plus sales recorded in the ledger.
  function comSellerPayments(state, cid) {
    var byId = {};
    var own = Array.isArray(state.payments) ? state.payments.map(comNormPayment) : [];
    own.concat((Array.isArray(state.extraPayments) ? state.extraPayments : []).filter(isPlainObject).map(comNormPayment)).forEach(function (p) { byId[p.id] = p; });
    comEntries(state).forEach(function (e) {
      if (byId[e.payment_id]) return;
      byId[e.payment_id] = comNormPayment({ id: e.payment_id, community_id: e.community_id, buyer_user_id: e.buyer_user_id, kind: e.payment_kind, subject_id: e.subject_id, amount_minor: e.gross_minor, commission_minor: e.commission_minor, author_minor: e.author_minor, period_months: e.period_months, period_start: e.period_start, period_end: e.period_end, status: 'succeeded', fulfillment_status: 'completed', created_at: e.occurred_at, captured_at: e.occurred_at });
    });
    return Object.keys(byId).map(function (k) { return byId[k]; }).filter(function (p) { return p.seller_user_id === COM_SELLER && (!cid || p.community_id === cid); });
  }
  function comFinanceRequest(ctx) { // FinanceController.php:15-22 + FinancePeriod::bounds (FinancePeriod.php:11-31)
    var input = comQueryObject(ctx.query);
    var errors = comValidate(input, { community_id: ['sometimes', 'integer', 'min:1'], from: ['required', 'date'], until: ['required', 'date'] });
    if (comHasErrors(errors)) return { error: invalid(errors) };
    var boundary = function (value, end) {
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      return m ? Date.UTC(+m[1], +m[2] - 1, +m[3] + (end ? 1 : 0)) - 3 * 3600000 : Date.parse(value);
    };
    var from = boundary(input.from.trim(), false), until = boundary(input.until.trim(), true);
    if (until <= from) return { error: invalid({ until: ['Конец периода должен быть позже его начала. Для одного дня укажите одинаковые даты.'] }) };
    var cid = input.community_id !== undefined ? Number(input.community_id) : null;
    if (cid !== null && !communityById(cid)) return { error: notFound() }; // assertAuthorScope (FinanceController.php:85-97)
    return { from: from, until: until, cid: cid };
  }
  function comInPeriod(iso, from, until) { var t = Date.parse(iso); return t >= from && t < until; }
  function comCsv(columns, rows) { // BoundedCsv::write → fputcsv; formula prefixes are neutralised (FinanceController.php:122-126)
    var cell = function (v) {
      var s = v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? '1' : '') : String(v);
      if (/^\s*[=+@-]/.test(s)) s = "'" + s;
      return /[",\n\r\t ]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [columns].concat(rows).map(function (r) { return r.map(cell).join(','); }).join('\n') + '\n';
  }
  function comMrr(state, cid) { // FinanceController.php:43-50 (current covered, uncanceled recurring payments)
    var total = 0;
    comSellerPayments(state, cid).forEach(function (p) {
      if (p.kind !== 'subscription' || !comFulfilled(p) || !p.period_start || !p.period_end || !p.period_months) return;
      if (!(Date.parse(p.period_start) <= now() && Date.parse(p.period_end) > now() && p.captured_at && Date.parse(p.captured_at) <= now())) return;
      if (p.buyer_user_id === CURRENT_USER_ID) { var row = comSubscriptionRow(state, p.community_id); if (!row || row.canceled_at || row.initial_payment_id !== p.id) return; }
      total += p.amount_minor * (27720 / p.period_months);
    });
    return Math.round(total / 27720);
  }

  /* ---------- payment profile (AuthorPaymentProfile.php) ---------- */
  function comProfile(state) { return isPlainObject(state.paymentProfile) && isPlainObject(state.paymentProfile.recipient) ? state.paymentProfile : null; }
  function comProfileDescribe(state) { // AuthorPaymentProfile::describe (AuthorPaymentProfile.php:133-150)
    var row = comProfile(state);
    if (!row) return { directory_configured: false, profile: null, can_request_payout: false, structurally_valid: false, account_ownership_verified: false, legal_status_verified: false };
    var fresh = row.npd_status === 'confirmed' && row.npd_checked_at && Date.parse(row.npd_checked_at) > now() - 86400 * 1000; // config/author_payments.php:7
    var verified = row.directory_status === 'verified' && Number(row.directory_revision) === Number(row.revision);
    var npdRequired = row.category === 'self_employed';
    var recipient = {};
    Object.keys(row.recipient).forEach(function (k) { recipient[k] = row.recipient[k]; });
    return {
      directory_configured: false, // no directory token on the demo (AuthorPaymentProfile.php:136)
      profile: {
        id: row.id, category: row.category, recipient: recipient, revision: row.revision, directory_status: row.directory_status, directory_reason: row.directory_reason,
        directory_revision: row.directory_revision, directory_checked_at: row.directory_checked_at, directory_attempted_at: row.directory_attempted_at,
        directory_next_attempt_at: row.directory_next_attempt_at, npd_status: row.npd_status, npd_checked_at: row.npd_checked_at,
        npd_attempted_at: row.npd_attempted_at, npd_next_attempt_at: row.npd_next_attempt_at
      },
      structurally_valid: true, can_request_payout: verified && (!npdRequired || Boolean(fresh)), npd_fresh: Boolean(fresh),
      account_ownership_verified: false, legal_status_verified: verified && (!npdRequired || Boolean(fresh))
    };
  }
  // hasAuthority = a file arrived in THIS request: the server never reuses a stored document, so a legal entity whose
  // signer is not the owner must attach authority_document on every save (is_owner: required|accepted without it).
  // authorityPath = the synthetic object path of that upload (a fresh one per request, like store() in the controller).
  function comProfileInput(body, hasAuthority, authorityPath) { // AuthorPaymentProfile::input (AuthorPaymentProfile.php:57-85)
    var category = typeof body.category === 'string' ? body.category.trim() : body.category;
    var legal = category === 'legal_entity';
    var spec = {
      category: ['required', 'in:self_employed,individual_entrepreneur,legal_entity'],
      inn: ['required', 'string', { re: legal ? /^\d{10}$/ : /^\d{12}$/ }],
      bic: ['required', 'string', { re: /^\d{9}$/ }], bank_account: ['required', 'string', { re: /^\d{20}$/ }],
      cores_account: ['required', 'string', { re: /^\d{20}$/ }], bank_name: ['required', 'string', 'max:250'],
      organization_reg_date: ['required', 'ymd', 'today_or_past'] // date_format:Y-m-d|before_or_equal:today (AuthorPaymentProfile.php:61)
    };
    if (legal) {
      spec.organization_name = ['required', 'string', 'max:250']; spec.kpp = ['required', 'string', { re: /^\d{9}$/ }];
      spec.ogrn = ['required', 'string', { re: /^\d{13}$/ }]; spec.is_owner = hasAuthority ? ['required', 'boolean'] : ['required', 'accepted'];
    } else {
      spec.payout_last_name = ['required', 'string', 'max:100']; spec.payout_first_name = ['required', 'string', 'max:100'];
      spec.payout_patronymic = ['nullable', 'string', 'max:100']; spec.payout_has_no_patronymic = ['required', 'boolean'];
      if (category === 'self_employed') spec.citizenship = ['required', 'string', 'max:100'];
      else spec.ogrnip = ['required', 'string', { re: /^\d{15}$/ }];
    }
    var errors = comValidate(body, spec);
    if (comHasErrors(errors)) return { errors: errors };
    var data = {};
    Object.keys(spec).forEach(function (k) { if (comHas(body, k)) { var v = body[k]; if (typeof v === 'string') { v = v.trim(); if (v === '' ) v = null; } data[k] = v; } });
    var noPatronymic = data.payout_has_no_patronymic;
    // empty($data['payout_patronymic']): '' arrives as null (ConvertEmptyStringsToNull); PHP also treats '0' as empty.
    if (!legal && (!data.payout_patronymic || data.payout_patronymic === '0') && !(noPatronymic === true || noPatronymic === 1 || noPatronymic === '1')) return { errors: { payout_patronymic: ['Укажите отчество либо отметьте его отсутствие.'] } };
    if (!comValidAccount(data.bank_account, data.bic, false)) return { errors: { bank_account: ['Счёт не соответствует БИК.'] } };
    if (!comValidAccount(data.cores_account, data.bic, true)) return { errors: { cores_account: ['Корреспондентский счёт не соответствует БИК.'] } };
    if (legal && !(data.is_owner === true || data.is_owner === 1 || data.is_owner === '1' || data.is_owner === 'true' || data.is_owner === 'yes' || data.is_owner === 'on')) data.document_path = authorityPath || null; // :83
    return { data: data };
  }
  function comSortedJson(o) { var out = {}; Object.keys(o || {}).sort().forEach(function (k) { if (k !== 'organization_status') out[k] = o[k]; }); return JSON.stringify(out); }
  function comRecheck(state) { // AuthorPaymentProfile::recheck (AuthorPaymentProfile.php:111-131); no token → pending/missing_configuration
    var row = comProfile(state);
    if (!row || (row.directory_status === 'verified' && Number(row.directory_revision) === Number(row.revision)) || (row.directory_next_attempt_at && Date.parse(row.directory_next_attempt_at) > now())) return;
    var at = comNowIso();
    row.directory_attempted_at = at; row.directory_next_attempt_at = new Date(now() + 60000).toISOString();
    row.directory_status = 'pending'; row.directory_reason = 'missing_configuration'; row.directory_revision = row.revision; row.directory_checked_at = at;
  }
  function comTaxDocs(state) { // AuthorPaymentDocuments::describe (AuthorPaymentDocuments.php:41-49)
    var p = comProfile(state);
    var versions = (Array.isArray(p.documents) ? p.documents : []).slice().sort(function (a, b) { return b.version - a.version; }).map(function (d) {
      return { id: d.id, version: d.version, recipient_revision: d.recipient_revision, category: d.category, inn: d.inn, mime: d.mime, size: d.size, created_at: d.created_at, decision: d.decision || null, reason: d.reason || null, reviewer_user_id: d.reviewer_user_id || null, reviewed_at: d.reviewed_at || null, matches_current_recipient: Number(d.recipient_revision) === Number(p.revision) };
    });
    var current = versions.filter(function (v) { return v.matches_current_recipient; })[0] || null;
    return { recipient_revision: Number(p.revision), current_document_id: current ? current.id : null, status: current ? (current.decision || 'pending') : 'not_submitted', versions: versions };
  }
  function comPayoutOut(p) { // AuthorPayoutController::index rows (AuthorPayoutController.php:11-14)
    return { id: p.id, seller_user_id: p.seller_user_id, operation_key: p.operation_key, amount_minor: p.amount_minor, currency: p.currency, status: p.status, recipient_snapshot: p.recipient_snapshot, estimated_date: p.estimated_date, schedule_blocker: p.schedule_blocker, batch_id: p.batch_id || null, paid_amount_minor: p.paid_amount_minor === undefined ? null : p.paid_amount_minor, actual_transfer_date: p.actual_transfer_date || null, actual_received_date: p.actual_received_date || null, bank_reference: p.bank_reference || null, created_at: p.created_at, updated_at: p.updated_at };
  }
  // PayoutReceipts::synchronize + describe (PayoutReceipts.php:15-57): paid payouts to self-employed recipients expect a receipt.
  function comReceiptState(payout, create) {
    if (!payout.receipt && create && payout.status === 'paid' && payout.recipient_snapshot && payout.recipient_snapshot.category === 'self_employed' && payout.actual_received_date) {
      payout.receipt = { status: 'expected', due_date: comAddWorkingDays(payout.actual_received_date, 3), actual_received_date: payout.actual_received_date, current_receipt_id: null, versions: [] };
    }
    return payout.receipt || null;
  }
  function comReceiptDescribe(payout) {
    var e = comReceiptState(payout, true);
    if (!e) return { payout_id: payout.id, receipt: null };
    return { payout_id: payout.id, receipt: {
      status: e.status, due_date: e.due_date, actual_received_date: e.actual_received_date, current_receipt_id: e.current_receipt_id,
      reminder_active: e.status !== 'accepted', overdue: e.status !== 'accepted' && e.due_date < comMskToday(),
      versions: (e.versions || []).slice().sort(function (a, b) { return a.version - b.version; }).map(function (v) { return { id: v.id, version: v.version, mime: v.mime, size: v.size, created_at: v.created_at, decision: v.decision || null, reason: v.reason || null }; })
    } };
  }

  /* ---------- value question (CommunityValueQuestion.php) ---------- */
  function comValueGuard(state, cid) { // CommunitySubscriptions::authorize (CommunitySubscriptions.php:20-28): paid club member only
    var g = needUser(); if (g) return g;
    if (!communityById(cid) || comAccessMode(state, cid) !== 'paid' || !comIsParticipant(cid)) return notFound();
    return null;
  }
  function comValueStages(state, cid) { // CommunityValueQuestion::stages (CommunityValueQuestion.php:29-43)
    var first = paymentsFor(state).filter(function (p) {
      return p.community_id === cid && p.kind === 'subscription' && p.subject_id === cid && comFulfilled(p) && p.captured_at && p.period_start && p.period_end && Date.parse(p.period_end) > Date.parse(p.period_start);
    }).sort(function (a, b) { return (Date.parse(a.captured_at) - Date.parse(b.captured_at)) || (a.id - b.id); })[0];
    if (!first) return [];
    var anchor = Date.parse(first.captured_at), stages = [];
    var row = comSubscriptionRow(state, cid);
    if (row && row.canceled_at && Date.parse(row.canceled_at) >= anchor) stages.push(['exit', Date.parse(row.canceled_at)]);
    stages.push(['intake', anchor]); stages.push(['day30', anchor + 30 * DAY]);
    return stages.filter(function (s) { return s[1] <= now(); });
  }
  function comValueShow(state, cid) {
    var answers = comResponses(state, cid).value;
    return {
      user_id: CURRENT_USER_ID, question: 'Что для вас главная ценность клуба?', options: COM_VALUE_OPTIONS,
      stages: comValueStages(state, cid).filter(function (s) { return !answers[s[0]]; }).map(function (s) { return { stage: s[0], eligible_at: new Date(s[1]).toISOString() }; })
    };
  }

  /* ---------- participant author card (Community::participantAuthorData, Community.php:116-134) ---------- */
  function comAuthorData(state, cid) {
    cid = Number(cid);
    var hasSettings = typeof settingsFor === 'function';
    var settings = hasSettings ? comTry(function () { return settingsFor(state, cid); }, null) : null;
    var card = settings && isPlainObject(settings.author_card) ? settings.author_card : null;
    // Links come from the author's profile visible in this club (Community.php:122-123, :134): user 12 has one in club 1 only.
    var hasPeople = typeof ownProfileFor === 'function';
    var own = hasPeople ? comTry(function () { return ownProfileFor(state, cid); }, null) : null;
    var links = own && Array.isArray(own.links) ? own.links.map(function (l) { return typeof l === 'string' ? l : (l && l.url) || null; }).filter(Boolean)
      : (!hasPeople && cid === 1 ? ['https://example.test/alexey-demo/cases'] : []);
    var name = (own && String(own.display_name || '').trim()) || userById(COM_SELLER).name; // Community.php:125-131
    var fallback = !hasSettings && cid === 1;
    return {
      name: name,
      biography: card ? (card.biography || '') : (fallback ? 'Двенадцать лет в продуктовом менеджменте: запускал B2B- и B2C-сервисы, последние четыре года помогаю командам находить рост через исследования.' : ''),
      credentials: card ? (card.credentials || '') : (fallback ? 'Провёл более 300 продуктовых разборов. Автор клуба «Продуктовая стратегия».' : ''),
      public_links: links
    };
  }

  /* ---------- leads ---------- */
  // Profile of uid visible in the club, from 30-people: undefined when that module is absent (built-in fallback below),
  // null when the member has no visible profile (CommunityOfferController.php:208).
  function comVisibleProfile(state, cid, uid) {
    if (uid === CURRENT_USER_ID) return typeof ownProfileFor === 'function' ? comTry(function () { return ownProfileFor(state, cid); }, null) : undefined;
    if (typeof memberCardsFor !== 'function') return undefined;
    var list = comList(comTry(function () { return memberCardsFor(state, Number(cid)); }, null)) || [];
    return list.filter(function (p) { return p && Number(p.user_id) === Number(uid); })[0] || null;
  }
  function comLeadName(state, cid, uid) { // profile display_name, else users.name (CommunityOfferController.php:201, :213)
    var p = comVisibleProfile(state, cid, uid);
    if (p && String(p.display_name || '').trim()) return p.display_name;
    var u = userById(uid);
    return u ? u.name : 'Участник';
  }
  function comLeadEmail(uid) { var u = userById(uid); return uid === CURRENT_USER_ID ? (MODE.loginEmail || CURRENT_EMAIL) : (u ? u.email : null); }
  function comLeadRow(state, cid, lead) { // CommunityOfferController.php:178-187; invented handles on a reserved host (a t.me one could be a real person); one lead signed in with a phone and has no email
    return { id: lead.id, user_id: lead.user_id, created_at: lead.created_at, seen_at: lead.seen_at || null, display_name: comLeadName(state, cid, lead.user_id), contacts: { telegram: 'https://telegram.example.test/clubhub_demo_' + lead.user_id, email: lead.user_id === 17 ? null : comLeadEmail(lead.user_id) } };
  }
  function comLeadProfile(state, cid, uid) { // ParticipantProfile visible in the club (CommunityOfferController.php:208-216)
    var p = comVisibleProfile(state, cid, uid);
    if (p === null) return null;
    if (p) {
      return { biography: p.biography || '', city: p.city || '', niche: p.niche || '', competencies: Array.isArray(p.competencies) ? p.competencies.slice() : [], help: p.help || '', request: p.request || '', photo_url: typeof p.photo_url === 'string' && p.photo_url.indexOf('data:') === 0 ? p.photo_url : null };
    }
    var u = userById(uid);
    if (!u) return null;
    if (uid === 2) { // fallback without 30-people
      return {
        biography: 'Пять лет веду B2B SaaS-продукт для отделов закупок: от первых интервью до команды из двенадцати человек.',
        city: u.city, niche: 'B2B SaaS для закупок', competencies: ['Исследования пользователей', 'Юнит-экономика', 'Запуск MVP', COM_LONG_WORD],
        help: 'Могу поделиться шаблонами интервью и расчётом юнит-экономики.', request: 'Хочу проверить ценностное предложение перед запуском платного тарифа.',
        photo_url: u.photo_url
      };
    }
    return { biography: u.about || '', city: u.city || '', niche: u.headline || '', competencies: [], help: '', request: '', photo_url: u.photo_url || null };
  }

  /* =====================================================================
   * Participant: offer and author (§3.8) — ParticipantOfferController.php
   * ===================================================================== */
  function comOfferState(state, cid, offer) { // ParticipantOfferController::state (ParticipantOfferController.php:47-60)
    if (!offer) return { offer: null, applied: false, purchased: false, purchase_available: false };
    var data = offerFor(state, cid) && Number(offerFor(state, cid).id) === Number(offer.id) ? offerFor(state, cid) : comOfferData(offer);
    return {
      offer: data,
      applied: comLeads(state, cid).some(function (l) { return Number(l.offer_id) === Number(offer.id) && l.user_id === CURRENT_USER_ID; }),
      purchased: comHasPurchase(state, cid, 'offer', offer.id),
      purchase_available: comActiveTariffs(state, cid).some(function (t) { return t.kind === 'offer' && t.subject_id === Number(offer.id); })
    };
  }
  on('GET', '/participant/communities/:cid/offer', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    return ok(comOfferState(ctx.state, cid, comPublishedOffer(ctx.state, cid)));
  });
  on('GET', '/participant/communities/:cid/offers/:offer', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    if (!/^\d+$/.test(ctx.params.offer)) return notFound();
    var offer = comPublishedOffer(ctx.state, cid, ctx.params.offer);
    if (!offer) return notFound(); // published() findOrFail (ParticipantOfferController.php:24-27)
    return ok(comOfferState(ctx.state, cid, offer));
  });
  // view and lead: 404 unless published, 422 for any input, lead repeat 200 / new 201 (ParticipantOfferController.php:90-104)
  function comOfferMutation(ctx, lead) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    if (!/^\d+$/.test(ctx.params.offer)) return notFound();
    var offer = comPublishedOffer(state, cid, ctx.params.offer);
    if (!offer) return notFound();
    if (comInputKeys(ctx).length) return invalid({ offer: ['Запрос не принимает данные.'] });
    if (!lead) {
      var views = comResponses(state, cid).views;
      views.push({ offer_id: offer.id, user_id: CURRENT_USER_ID, at: comNowIso() });
      if (views.length > 50) views.splice(0, views.length - 50);
      ctx.save();
      return noContent();
    }
    var leads = comLeads(state, cid);
    if (leads.some(function (l) { return Number(l.offer_id) === Number(offer.id) && l.user_id === CURRENT_USER_ID; })) return ok({ applied: true });
    leads.push({ id: nextId(state, 'comLead'), offer_id: offer.id, user_id: CURRENT_USER_ID, created_at: comNowIso(), seen_at: null });
    ctx.save();
    return created({ applied: true });
  }
  on('POST', '/participant/communities/:cid/offers/:offer/view', function (ctx) { return comOfferMutation(ctx, false); });
  on('POST', '/participant/communities/:cid/offers/:offer/leads', function (ctx) { return comOfferMutation(ctx, true); });
  on('GET', '/participant/communities/:cid/author', function (ctx) {
    var g = needParticipant(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid);
    var data = comAuthorData(ctx.state, cid);
    var offer = comPublishedOffer(ctx.state, cid);
    data.offer = offer ? offerFor(ctx.state, cid) : null;
    return ok(data);
  });

  /* =====================================================================
   * Payments, subscription, refunds (§3.9)
   * ===================================================================== */
  on('GET', '/communities/:cid/billing-offers', function (ctx) { // BillingTariffController::offers (BillingTariffController.php:133-176)
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c) return notFound();
    var state = ctx.state, cid = c.id;
    if (!comBillingRelated(state, cid)) return notFound();
    var eligible = comIsParticipant(cid);
    var subject = ctx.query.get('subject_id');
    var offer = ctx.query.get('kind') === 'offer' && subject && /^\d+$/.test(subject) && eligible ? comPublishedOffer(state, cid, subject) : null;
    var row = comSubscriptionRow(state, cid);
    var autoRenew = Boolean(row && !row.canceled_at);
    var tariffs = (eligible ? comSellable(state, cid) : []).filter(function (t) { return t.kind !== 'offer' || (offer && t.subject_id === Number(offer.id)); }).map(function (t) {
      var out = {};
      Object.keys(t).forEach(function (k) { out[k] = t[k]; });
      if (t.kind === 'offer') { var terms = comOfferTerms(offer); out.offer_version = terms.version; out.title = terms.title; out.subject_title = terms.title; out.offer_description = terms.description; out.offer_terms = terms.terms; }
      out.provider_disclosure_id = null; // optional enrollment is unavailable on the demo (CommunitySubscriptions.php:30-39)
      if (t.kind === 'subscription') out.auto_renew = autoRenew;
      return out;
    });
    var payments = paymentsFor(state).filter(function (p) { return p.community_id === cid && p.buyer_user_id === CURRENT_USER_ID; });
    var ids = payments.map(function (p) { return p.id; });
    return ok({
      community_name: c.name, access_mode: comAccessMode(state, cid), purchase_documents: eligible ? comPurchaseDocuments(state, cid) : [],
      provider_optional_enrollment: { available: false, terms_version: null, terms_content: null, evidence_source: 'provider_conditional', unavailable_reason: 'approved_recurring_terms_and_provider_enablement_required' },
      tariffs: tariffs, payments: payments.map(comHistoryRow),
      subscriptions: row ? [{ id: row.id, paid_through: (comCoverage(state, cid) || {}).period_end || null, grace_until: (subscriptionFor(state) || {}).grace_until || null, canceled_at: row.canceled_at, consent_version: row.consent_version }] : [],
      refunds: comRefundList(state).filter(function (r) { return ids.indexOf(r.payment_id) >= 0; }).map(function (r) { return { id: r.id, payment_id: r.payment_id, status: r.status, reason: r.reason, error_code: r.error_code, amount_minor: r.amount_minor, route: r.route, created_at: r.created_at }; })
    });
  });
  on('POST', '/communities/:cid/payments', function (ctx) { // PaymentController::store + PaymentCheckout::start
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c) return notFound();
    var state = ctx.state, body = ctx.body, cid = c.id;
    var errors = comValidate(body, { // PaymentController.php:16
      kind: ['required', 'in:subscription,event,material,offer'], subject_id: ['required', 'integer', 'min:1'],
      retry_payment_id: ['sometimes', 'required', 'integer', 'min:1'],
      amount_minor: ['missing'], seller_user_id: ['missing'], commission_bps: ['missing'], status: ['missing']
    });
    if (comHasErrors(errors)) return invalid(errors);
    var kind = String(body.kind).trim();
    errors = comValidate(body, { provider_disclosure_id: ['nullable', 'string', 'size:64'] }); // PaymentController.php:18
    if (comHasErrors(errors)) return invalid(errors);
    var lenient = kind === 'subscription' || kind === 'event';
    errors = comValidate(body, { // PaymentController.php:19-28
      accepted_purchase_offer: ['sometimes', 'required', 'string', { re: /^community:[1-9][0-9]*$/ }, 'prohibited_unless:kind,material,offer'],
      accepted_tariff_id: (lenient ? [] : ['required_with:accepted_amount_minor']).concat(['integer', 'min:1', 'prohibited_unless:kind,subscription,material,offer']),
      accepted_amount_minor: (lenient ? [] : ['required_with:accepted_tariff_id']).concat(['integer', 'min:1', 'max:999999999', 'prohibited_unless:kind,subscription,material,offer,event']),
      accepted_period_months: ['integer', 'min:1', 'max:12', 'prohibited_unless:kind,subscription'],
      accepted_one_time: ['boolean', 'prohibited_unless:kind,subscription'],
      entry_checkout: ['sometimes', 'boolean', 'prohibited_unless:kind,subscription'],
      return_search: ['sometimes', 'string', 'max:4096', 'prohibited_unless:kind,event,material'],
      accepted_offer_version: ['required_if:kind,offer', 'prohibited_unless:kind,offer', 'string', { re: /^[a-f0-9]{64}$/ }]
    });
    if (comHasErrors(errors)) return invalid(errors);
    var subject = Number(body.subject_id), member = comIsParticipant(cid), entryCheckout = comBoolOrNull(body.entry_checkout) === true;
    var same = paymentsFor(state).filter(function (p) { return p.community_id === cid && p.kind === kind && p.subject_id === subject && p.buyer_user_id === CURRENT_USER_ID; });
    var retryId = comInt(body.retry_payment_id);
    if (retryId !== null) { // PaymentCheckout.php:60-66
      var source = same.filter(function (p) { return p.id === retryId; })[0];
      if (!source) return notFound();
      if (source.status !== 'canceled' || same.some(function (p) { return p.retry_payment_id === retryId; })) return conflict();
    }
    // Buyer needs a participant membership (PaymentCheckout.php:73-74); a verified visitor holds an entry candidacy for subscription checkout.
    if (!member && !(kind === 'subscription' && MODE.identity === 'verified')) return notFound();
    if ((kind === 'event' || kind === 'material') && same.some(function (p) { return ['created', 'pending', 'waiting_for_capture'].indexOf(p.status) >= 0; })) {
      return conflict('У вас уже есть платёж. Обновите страницу, чтобы проверить его статус.'); // PaymentCheckout.php:81-90
    }
    var amount, months = null, tariff = null, offer = null, title = '';
    if (kind === 'event') { // PaymentCheckout.php:91-101
      var ev = comEvents(state, cid).filter(function (e) { return Number(e.id) === subject; })[0];
      if (!ev || !(Number(ev.price_minor) > 0) || (ev.currency || 'RUB') !== 'RUB' || !(Date.parse(ev.starts_at) > now()) || ev.deleted_at) return notFound();
      amount = Number(ev.price_minor); title = ev.title;
      if (comInt(body.accepted_amount_minor) !== amount) return conflict('Цена изменилась. Проверьте актуальную сумму и подтвердите покупку заново.', { code: 'event_checkout_terms_changed' });
      var seats = comEventSeats(state, cid, ev); // PaymentAccess::reserveEvent (PaymentAccess.php:180-182)
      if (seats.own === 'going') return conflict('Вы уже записаны.');
      if (seats.capacity !== null && seats.occupied >= seats.capacity) return conflict('Свободных мест нет.');
    } else if (kind === 'subscription') { // PaymentCheckout.php:104-131
      // The server sells subscriptions in paid mode only; the demo lists them in every mode (comSellable), so whatever it lists can be bought.
      if (subject !== cid || (comAccessMode(state, cid) !== 'paid' && !(member && comSubscriptionTariffs(state, cid).length))) return notFound();
      if (comPendingSubscription(state, cid)) return conflict('У вас уже есть платёж. Обновите страницу, чтобы проверить его статус.');
      if (entryCheckout && member) return conflict('Проверьте актуальный доступ к сообществу.');
      tariff = comSubscriptionTariffs(state, cid).filter(function (t) { return t.id === comInt(body.accepted_tariff_id); })[0] || null;
      if (!tariff || tariff.amount_minor !== comInt(body.accepted_amount_minor) || tariff.period_months !== comInt(body.accepted_period_months) || tariff.one_time !== comBoolOrNull(body.accepted_one_time)) {
        return conflict('Тариф изменился. Обновите страницу и подтвердите актуальные условия.');
      }
      var agreement = comSubscriptionRow(state, cid);
      if (agreement && !agreement.canceled_at) return conflict('Перед оплатой нового периода отключите автопродление в разделе «Подписка».');
      if ((body.provider_disclosure_id || null) !== null) return conflict('Условия автопродления изменились. Обновите предложение.');
      amount = tariff.amount_minor; months = tariff.period_months; title = tariff.title;
    } else if (kind === 'offer') { // PaymentCheckout.php:111-116
      offer = comPublishedOffer(state, cid, subject);
      if (!offer) return notFound();
      if (same.some(function (p) { return !p.access_revoked_at && p.status !== 'canceled'; })) return conflict('Для этого предложения уже есть платёж. Проверьте его статус.');
    } else if (!comMaterialVisible(state, cid, comMaterial(state, cid, subject))) {
      return notFound(); // PaymentCheckout.php:117-119
    }
    if (kind === 'offer' || kind === 'material') { // PaymentCheckout.php:133-147
      tariff = comActiveTariffs(state, cid).filter(function (t) { return t.kind === kind && t.subject_id === subject; })[0] || null;
      var docs = comPurchaseDocuments(state, cid);
      var key = docs.length ? docs[0].key : null;
      var accepted = body.accepted_purchase_offer === undefined || body.accepted_purchase_offer === null || body.accepted_purchase_offer === '' ? null : body.accepted_purchase_offer;
      if (!tariff || comInt(body.accepted_tariff_id) !== tariff.id || comInt(body.accepted_amount_minor) !== tariff.amount_minor || accepted !== key || (kind === 'offer' && body.accepted_offer_version !== comOfferTerms(offer).version)) {
        return conflict('Цена или условия покупки изменились. Проверьте актуальные условия и подтвердите покупку заново.', { code: kind + '_checkout_terms_changed' });
      }
      amount = tariff.amount_minor; title = kind === 'offer' ? offer.title : tariff.title;
    }
    var at = comNowIso();
    var commission = Math.floor((amount * COM_BPS + 5000) / 10000); // PaymentCheckout.php:156
    var start = null, end = null;
    if (kind === 'subscription') { // PaymentCheckout.php:157-164: start = max(now, paid until)
      var cov = comCoverage(state, cid);
      start = cov && Date.parse(cov.period_end) > now() ? cov.period_end : at;
      end = comAddMonths(start, months);
    }
    var id = nextId(state, 'comPayment');
    if (!Array.isArray(state.payments)) state.payments = [];
    state.payments.push({
      id: id, community_id: cid, buyer_user_id: CURRENT_USER_ID, seller_user_id: COM_SELLER, kind: kind, subject_id: subject, title: title,
      amount_minor: amount, commission_minor: commission, author_minor: amount - commission, currency: 'RUB', period_months: months, period_start: start, period_end: end,
      status: 'pending', fulfillment_status: 'pending', fulfillment_error: null, access_revoked_at: null,
      expires_at: kind === 'event' ? new Date(now() + 15 * 60000).toISOString() : null, // 15-minute seat reservation
      created_at: at, updated_at: at, captured_at: null, retry_payment_id: retryId, entry: kind === 'subscription' && entryCheckout && !member, checks: 0, launch: comLaunch()
    });
    ctx.save();
    // The real response carries the provider confirmation URL and the SPA would leave for it; the demo returns null
    // so checkout stays in the app and the payment page polls reconcile instead.
    return respond(202, { id: id, status: 'pending', fulfillment_status: 'pending', fulfillment_error: null, expires_at: kind === 'event' ? state.payments[state.payments.length - 1].expires_at : null, confirmation_url: null });
  });
  on('GET', '/communities/:cid/payments/:payment', function (ctx) {
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c || !/^\d+$/.test(ctx.params.payment)) return notFound();
    var p = comOwnPayment(ctx.state, c.id, ctx.params.payment);
    return p ? ok({ payment: comPaymentShow(ctx.state, p) }) : notFound();
  });
  on('POST', '/communities/:cid/payments/:payment/reconcile', function (ctx) { // PaymentController::reconcile (PaymentController.php:41-68)
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c || !/^\d+$/.test(ctx.params.payment)) return notFound();
    var state = ctx.state;
    var row = comOwnPayment(state, c.id, ctx.params.payment);
    if (!row) return notFound();
    for (var guard = 0; guard < 20; guard++) { // follow retry replacements
      var next = paymentsFor(state).filter(function (p) { return p.retry_payment_id === row.id && p.community_id === row.community_id && p.kind === row.kind && p.subject_id === row.subject_id; })[0];
      if (!next) break;
      row = next;
    }
    var stored = comStoredPayment(state, row.id);
    if (stored && stored.status === 'pending') {
      stored.checks = Number(stored.checks || 0) + 1;
      if (stored.checks >= 2) comCapture(state, stored);
      ctx.save();
      row = comNormPayment(stored); row.stored = true;
    }
    var payment = comPaymentShow(state, row);
    var recovery = { pending: 'active', waiting_for_capture: 'active', succeeded: 'succeeded', canceled: 'canceled' }[row.status] || 'unknown';
    if (row.status !== 'pending') payment.confirmation_url = null;
    return ok({ payment: payment, recovery: recovery });
  });
  // Seller-side sales from the ledger can be refunded by the author too (PaymentRefunds.php:31).
  function comAnyPayment(state, cid, id) {
    return paymentsFor(state).concat(comSellerPayments(state, cid)).filter(function (p) { return p.id === Number(id) && p.community_id === Number(cid); })[0] || null;
  }
  on('POST', '/communities/:cid/payments/:payment/refunds', function (ctx) { // PaymentRefundController::store + PaymentRefunds::requestFull
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c || !/^\d+$/.test(ctx.params.payment)) return notFound();
    var state = ctx.state;
    var p = comAnyPayment(state, c.id, ctx.params.payment);
    if (!p) return notFound(); // PaymentRefundController.php:15
    var errors = comValidate(ctx.body, { reason: ['required', 'string', 'max:2000'], amount_minor: ['missing'], route: ['missing'] });
    if (comHasErrors(errors)) return invalid(errors);
    if (p.buyer_user_id !== CURRENT_USER_ID && p.seller_user_id !== CURRENT_USER_ID) return forbidden();
    var existing = comRefundList(state).filter(function (r) { return r.payment_id === p.id && r.status !== 'canceled'; })[0];
    if (existing) return respond(202, { refund_id: existing.id }); // PaymentRefunds.php:34-35
    if (p.status !== 'succeeded' || !p.captured_at) return conflict(); // PaymentRefunds.php:36
    if (!Array.isArray(state.refunds)) state.refunds = [];
    var refund = { id: nextId(state, 'comRefund'), payment_id: p.id, community_id: c.id, status: 'requested', reason: ctx.body.reason.trim(), error_code: null, amount_minor: p.amount_minor, commission_minor: p.commission_minor, currency: 'RUB', route: null, returned_at: null, confirmed_at: null, created_at: comNowIso() };
    state.refunds.push(refund);
    ctx.save();
    return respond(202, { refund_id: refund.id });
  });
  on('GET', '/communities/:cid/refunds/:refund', function (ctx) { // PaymentRefundController::show (PaymentRefundController.php:20-26)
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c || !/^\d+$/.test(ctx.params.refund)) return notFound();
    var state = ctx.state;
    var r = comRefundList(state).filter(function (x) { return x.id === Number(ctx.params.refund); })[0];
    var p = r ? comAnyPayment(state, c.id, r.payment_id) : null;
    if (!r || !p || (r.community_id !== null && r.community_id !== c.id)) return notFound();
    if (p.buyer_user_id !== CURRENT_USER_ID && p.seller_user_id !== CURRENT_USER_ID) return forbidden();
    return ok({ refund: { id: r.id, payment_id: r.payment_id, amount_minor: r.amount_minor, commission_minor: r.commission_minor === null ? Math.floor((r.amount_minor * COM_BPS + 5000) / 10000) : r.commission_minor, currency: r.currency, reason: r.reason, route: r.route, status: r.status, error_code: r.error_code, returned_at: r.returned_at, confirmed_at: r.confirmed_at, created_at: r.created_at } });
  });
  on('GET', '/communities/:cid/subscription', function (ctx) { // CommunitySubscriptionController::show
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c) return notFound();
    return ok({ subscription: comSubscriptionShow(ctx.state, c.id) });
  });
  on('DELETE', '/communities/:cid/subscription', function (ctx) { // CommunitySubscriptions::cancel (CommunitySubscriptions.php:154-166)
    var g = needUser(); if (g) return g;
    var c = communityById(ctx.params.cid); if (!c) return notFound();
    var row = comSubscriptionRow(ctx.state, c.id);
    if (row && !row.canceled_at) {
      ctx.state.subCanceled = true;
      comResponses(ctx.state, c.id).subscription_canceled_at = comNowIso();
      ctx.save();
    }
    return ok({ subscription: comSubscriptionShow(ctx.state, c.id) });
  });
  on('GET', '/communities/:cid/value-question', function (ctx) {
    if (!/^\d+$/.test(ctx.params.cid)) return notFound();
    var cid = Number(ctx.params.cid);
    var g = comValueGuard(ctx.state, cid); if (g) return g;
    return ok(comValueShow(ctx.state, cid));
  });
  on('POST', '/communities/:cid/value-question', function (ctx) { // CommunityValueQuestionController::store
    var g = needUser(); if (g) return g;
    if (!/^\d+$/.test(ctx.params.cid)) return notFound();
    var cid = Number(ctx.params.cid), state = ctx.state;
    var errors = comValidate(ctx.body, { stage: ['required', 'in:intake,day30,exit'], choice: ['required', 'in:' + Object.keys(COM_VALUE_OPTIONS).join(',')] });
    if (comHasErrors(errors)) return invalid(errors);
    g = comValueGuard(state, cid); if (g) return g;
    var stage = ctx.body.stage.trim();
    var eligible = comValueStages(state, cid).filter(function (s) { return s[0] === stage; })[0];
    var answers = comResponses(state, cid).value;
    if (!eligible || answers[stage]) return conflict(); // CommunityValueQuestionController.php:27-28
    answers[stage] = { choice: ctx.body.choice.trim(), eligible_at: new Date(eligible[1]).toISOString(), answered_at: comNowIso() };
    ctx.save();
    return created(comValueShow(state, cid));
  });

  /* =====================================================================
   * Author: offers, media, leads (§3.21) — CommunityOfferController.php, OfferMediaController.php
   * ===================================================================== */
  // CommunityOfferController::data (CommunityOfferController.php:20-45): validated untrimmed, trimmed after.
  function comOfferInput(body, update) {
    var fields = ['title', 'description', 'terms', 'status'].concat(update ? [] : ['amount_minor']);
    if (Object.keys(body).some(function (k) { return fields.indexOf(k) < 0; })) return { errors: { offer: ['Передайте только поля предложения.'] } };
    var plain = function (field) {
      var controls = field === 'title' ? /[\x00-\x1F\x7F]/ : /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/;
      return function (v) { return typeof v === 'string' && (/<\/?[a-zA-Z!?][^>]*(>|$)/.test(v) || controls.test(v)) ? 'Используйте обычный текст без HTML и управляющих символов.' : null; };
    };
    var spec = {
      title: ['required', 'string', 'max:160', plain('title')], description: ['required', 'string', 'max:5000', plain('description')],
      terms: ['required', 'string', 'max:1000', plain('terms')]
    };
    if (update) spec.status = ['required', 'in:draft,published,archived'];
    else { spec.status = ['sometimes', 'required', 'in:draft,published']; spec.amount_minor = ['nullable', 'integer_strict', 'min:1', 'max:999999999']; }
    var errors = comValidate(body, spec, { trim: false });
    if (comHasErrors(errors)) return { errors: errors };
    var data = { title: body.title.trim(), description: body.description.trim(), terms: body.terms.trim() };
    if (comHas(body, 'status')) data.status = body.status;
    if (!update && body.amount_minor !== undefined && body.amount_minor !== null) data.amount_minor = body.amount_minor;
    return { data: data };
  }
  function comPublicationConflict(state, cid, status, except) { // CommunityOfferController.php:48-63
    if (status !== 'published') return null;
    var busy = comOffers(state, cid).some(function (o) { return o.status === 'published' && Number(o.id) !== Number(except); });
    return busy ? conflict('Сначала скройте опубликованное предложение.', { code: 'offer_publication_conflict' }) : null;
  }
  function comGate(state, cid) { // CommunitySetup::gate (CommunitySetup.php:84-89)
    return comPositioningComplete(state, cid) ? null : invalid({ positioning: ['Сначала завершите позиционирование.'] });
  }
  function comUnread(state, cid, offerId) { return comLeads(state, cid).filter(function (l) { return Number(l.offer_id) === Number(offerId) && !l.seen_at; }).length; }
  on('GET', '/admin/communities/:cid/offers', function (ctx) { // CommunityOfferController::index (CommunityOfferController.php:70-94)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var errors = comValidate(comQueryObject(ctx.query), { page: ['sometimes', 'integer', 'min:1', 'max:2147483647'], q: ['nullable', 'string', 'max:200'], status: ['sometimes', 'required', 'in:current,draft,published,archived'] });
    if (comHasErrors(errors)) return invalid(errors);
    var status = ctx.query.get('status'), search = (ctx.query.get('q') || '').trim().toLowerCase();
    var list = comOffers(state, cid).filter(function (o) {
      if (status === 'current' && o.status !== 'draft' && o.status !== 'published') return false;
      if (status && status !== 'current' && o.status !== status) return false;
      return !search || (o.title + ' ' + o.description).toLowerCase().indexOf(search) >= 0;
    }).sort(function (a, b) { return b.id - a.id; });
    var page = paginate(list, ctx.query, 20);
    page.data = page.data.map(function (o) { var d = comOfferData(o); d.unread_count = comUnread(state, cid, o.id); return d; });
    return ok(page);
  });
  on('POST', '/admin/communities/:cid/offers', function (ctx) { // CommunityOfferController::store (CommunityOfferController.php:104-116)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    g = comGate(state, cid); if (g) return g;
    var input = comOfferInput(ctx.body, false);
    if (input.errors) return invalid(input.errors);
    var data = input.data;
    g = comPublicationConflict(state, cid, data.status || 'draft'); if (g) return g;
    var at = comNowIso();
    var offer = { id: nextId(state, 'comOffer'), community_id: cid, title: data.title, description: data.description, terms: data.terms, status: data.status || 'draft', created_at: at, updated_at: at, media: [] };
    comOffers(state, cid).push(offer);
    if (data.amount_minor !== undefined) { // CommunityOfferCreation.php:20-33: the price becomes an active offer tariff
      if (!isPlainObject(state.offerTariffs)) state.offerTariffs = {};
      var tariff = comTariffRow(COM_TARIFF_ID_OFFSET + nextId(state, 'comTariff'), cid, 'offer', offer.id, offer.title, data.amount_minor, null, at);
      state.offerTariffs[String(tariff.id)] = tariff;
    }
    ctx.save();
    return created({ offer: comOfferData(offer) });
  });
  on('GET', '/admin/communities/:cid/offer-notifications', function (ctx) { // CommunityOfferController.php:245-251
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var ids = comOffers(state, cid).map(function (o) { return Number(o.id); });
    return ok({ unread_count: comLeads(state, cid).filter(function (l) { return ids.indexOf(Number(l.offer_id)) >= 0 && !l.seen_at; }).length });
  });
  function comAuthorOffer(ctx) {
    var g = needAuthor(ctx.params.cid); if (g) return { error: g };
    if (!/^\d+$/.test(ctx.params.offer)) return { error: notFound() };
    var offer = comFindOffer(ctx.state, ctx.params.cid, ctx.params.offer);
    return offer ? { offer: offer, cid: Number(ctx.params.cid) } : { error: notFound() };
  }
  on('GET', '/admin/communities/:cid/offers/:offer', function (ctx) {
    var r = comAuthorOffer(ctx); if (r.error) return r.error;
    return ok({ offer: comOfferData(r.offer) });
  });
  on('PUT', '/admin/communities/:cid/offers/:offer', function (ctx) { // CommunityOfferController::update (CommunityOfferController.php:118-139)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    g = comGate(state, cid); if (g) return g;
    var r = comAuthorOffer(ctx); if (r.error) return r.error;
    var input = comOfferInput(ctx.body, true);
    if (input.errors) return invalid(input.errors);
    if (r.offer.status === 'archived') return conflict('Архивное предложение нельзя изменить. Создайте новое.');
    g = comPublicationConflict(state, cid, input.data.status, r.offer.id); if (g) return g;
    var dirty = ['title', 'description', 'terms', 'status'].some(function (k) { return r.offer[k] !== input.data[k]; });
    if (dirty) {
      ['title', 'description', 'terms', 'status'].forEach(function (k) { r.offer[k] = input.data[k]; });
      r.offer.updated_at = comNowIso();
      ctx.save();
    }
    return ok({ offer: comOfferData(r.offer) });
  });
  on('POST', '/admin/communities/:cid/offers/:offer/media', function (ctx) { // OfferMediaController::upload (OfferMediaController.php:31-60)
    var r = comAuthorOffer(ctx); if (r.error) return r.error;
    var state = ctx.state;
    var g = comGate(state, r.cid); if (g) return g;
    if (r.offer.status === 'archived') return conflict();
    if (comInputKeys(ctx).some(function (k) { return k !== 'file'; })) return fail(422, 'Передайте только файл.');
    var errors = comValidate(ctx.body, { file: ['required', 'file', 'max:51200'] }); // OfferMedia.php:13
    if (comHasErrors(errors)) return invalid(errors);
    var file = ctx.body.file, kind;
    var invalidImage = invalid({ file: ['Выберите изображение JPEG, PNG или WebP до 5 МБ и 4096 × 4096 пикселей.'] });
    if (['video/mp4', 'video/webm', 'video/quicktime'].indexOf(file.type) >= 0) kind = 'video'; // OwnedVideoInspector.php:12
    else {
      errors = comValidate(ctx.body, { file: ['required', 'file', 'max:5120'] }); // OfferMedia.php:18
      if (comHasErrors(errors)) return invalid(errors);
      if (['image/jpeg', 'image/png', 'image/webp'].indexOf(file.type) < 0) return invalidImage; // OfferMedia.php:21-23 (pixel size is not read)
      kind = 'image';
    }
    var n = nextId(state, 'comMedia');
    r.offer.media = (r.offer.media || []).filter(function (m) { return m.kind !== kind; }); // one object per kind (OfferMediaController.php:47-48)
    r.offer.media.push({ id: '00000000-0000-4000-8000-' + ('000000000000' + n).slice(-12), kind: kind });
    r.offer.updated_at = comNowIso();
    ctx.save();
    return created({ offer: comOfferData(r.offer) });
  });
  on('DELETE', '/admin/communities/:cid/offers/:offer/media/:media', function (ctx) { // OfferMediaController::remove (OfferMediaController.php:62-73)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ctx.params.media)) return notFound(); // whereUuid (routes/web.php:347)
    if (comInputKeys(ctx).length) return fail(422, 'Запрос не принимает данные.');
    var r = comAuthorOffer(ctx); if (r.error) return r.error;
    g = comGate(ctx.state, r.cid); if (g) return g;
    if (r.offer.status === 'archived') return conflict();
    var before = (r.offer.media || []).length;
    r.offer.media = (r.offer.media || []).filter(function (m) { return String(m.id).toLowerCase() !== ctx.params.media.toLowerCase(); });
    if (r.offer.media.length === before) return notFound();
    r.offer.updated_at = comNowIso();
    ctx.save();
    return ok({ offer: comOfferData(r.offer) });
  });
  on('GET', '/admin/communities/:cid/offers/:offer/leads', function (ctx) { // CommunityOfferController::leads (CommunityOfferController.php:152-192)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var errors = comValidate(comQueryObject(ctx.query), { page: ['sometimes', 'integer', 'min:1', 'max:2147483647'], q: ['nullable', 'string', 'max:200'], status: ['sometimes', 'required', 'in:read,unread'] });
    if (comHasErrors(errors)) return invalid(errors);
    var r = comAuthorOffer(ctx); if (r.error) return r.error;
    var state = ctx.state, status = ctx.query.get('status'), search = (ctx.query.get('q') || '').trim().toLowerCase();
    var all = comLeads(state, r.cid).filter(function (l) { return Number(l.offer_id) === Number(r.offer.id); });
    var rows = all.filter(function (l) { return status === 'unread' ? !l.seen_at : status === 'read' ? Boolean(l.seen_at) : true; })
      .map(function (l) { return comLeadRow(state, r.cid, l); })
      .filter(function (l) { return !search || (l.display_name + ' ' + (l.contacts.email || '')).toLowerCase().indexOf(search) >= 0; })
      .sort(function (a, b) { return b.id - a.id; });
    var page = paginate(rows, ctx.query, 20);
    page.lead_total = all.length;
    page.unread_count = all.filter(function (l) { return !l.seen_at; }).length;
    return ok(page);
  });
  function comSeen(ctx) { // CommunityOfferController::seen (CommunityOfferController.php:253-274)
    var r = comAuthorOffer(ctx); if (r.error) return r.error;
    if (comInputKeys(ctx).length) return invalid({ offer: ['Запрос не принимает данные.'] });
    var leads = comLeads(ctx.state, r.cid).filter(function (l) { return Number(l.offer_id) === Number(r.offer.id); });
    if (ctx.params.lead !== undefined) {
      if (!/^\d+$/.test(ctx.params.lead)) return notFound();
      leads = leads.filter(function (l) { return Number(l.id) === Number(ctx.params.lead); });
      if (!leads.length) return notFound();
    }
    var at = comNowIso(), marked = 0;
    leads.forEach(function (l) { if (!l.seen_at) { l.seen_at = at; marked++; } });
    if (marked) ctx.save();
    return ok({ marked: marked });
  }
  on('POST', '/admin/communities/:cid/offers/:offer/leads/seen', comSeen);
  on('GET', '/admin/communities/:cid/offers/:offer/leads/:lead', function (ctx) { // CommunityOfferController::lead (CommunityOfferController.php:204-221)
    var r = comAuthorOffer(ctx); if (r.error) return r.error;
    if (!/^\d+$/.test(ctx.params.lead)) return notFound();
    var lead = comLeads(ctx.state, r.cid).filter(function (l) { return Number(l.offer_id) === Number(r.offer.id) && Number(l.id) === Number(ctx.params.lead); })[0];
    if (!lead) return notFound();
    var row = comLeadRow(ctx.state, r.cid, lead);
    row.profile = comLeadProfile(ctx.state, r.cid, lead.user_id);
    return ok({ lead: row }, { 'Cache-Control': 'private, no-store' });
  });
  on('POST', '/admin/communities/:cid/offers/:offer/leads/:lead/seen', comSeen);

  /* =====================================================================
   * Author: billing tariffs (§3.21) — BillingTariffController.php
   * ===================================================================== */
  // BillingTariffController::tariffData (BillingTariffController.php:118-126) → {data} | {error}
  function comTariffInput(state, cid, body) {
    if (comHas(body, 'period_days')) return { error: fail(422, 'Укажите срок тарифа в календарных месяцах, а не в днях.') };
    var errors = comValidate(body, {
      kind: ['required', 'in:subscription,material,offer'], subject_id: ['required', 'integer', 'min:1'], title: ['required', 'string', 'max:160'],
      amount_minor: ['required', 'integer', 'min:1', 'max:999999999'], period_months: ['nullable', 'required_if:kind,subscription', 'integer', 'min:1', 'max:12'],
      active: ['required', 'boolean']
    });
    if (body.kind === 'subscription') { var more = comValidate(body, { one_time: ['sometimes', 'boolean'] }); Object.keys(more).forEach(function (k) { errors[k] = more[k]; }); }
    if (comHasErrors(errors)) return { error: invalid(errors) };
    var data = {
      kind: body.kind, subject_id: Number(body.subject_id), title: body.title.trim(), amount_minor: Number(body.amount_minor),
      period_months: comInt(body.period_months), active: comBoolOrNull(body.active) === true
    };
    if (data.kind === 'subscription' && comHas(body, 'one_time') && body.one_time !== null && body.one_time !== '') data.one_time = comBoolOrNull(body.one_time) === true;
    if (data.kind === 'subscription') { if (data.subject_id !== cid) return { error: fail(422, 'Тариф участия относится только к этому сообществу.') }; }
    else if (data.kind === 'offer') {
      if (!comFindOffer(state, cid, data.subject_id)) return { error: notFound() };
      if (data.period_months !== null) return { error: fail(422, 'У разовой покупки нет срока.') };
    } else {
      if (!comMaterial(state, cid, data.subject_id)) return { error: notFound() };
      if (data.period_months !== null) return { error: fail(422, 'У разовой покупки нет срока.') };
    }
    return { data: data };
  }
  // Locates a stored row by id (tariffs[cid] or offerTariffs) so it can be updated in place; material tariffs of
  // 50-materials get an overlay row first (comOwnMaterialRow).
  function comStoredTariff(state, cid, id) {
    var list = communityMap(state, 'tariffs', cid);
    for (var i = 0; i < list.length; i++) if (list[i] && !list[i].overlay && Number(list[i].id) === Number(id)) return list[i];
    var e = comOfferTariffEntries(state).filter(function (x) { return x.cid === cid && Number(x.tariff.id) === Number(id); })[0];
    return e ? e.tariff : null;
  }
  function comWritableTariff(state, cid, t) { return t.kind === 'material' ? comOwnMaterialRow(state, cid, t) : comStoredTariff(state, cid, t.id); }
  function comDeactivate(state, cid, data, except) { // BillingTariffController.php:127-132 (materials: MaterialTariff.php:70-73)
    if (!data.active) return;
    comAllTariffs(state, cid).forEach(function (t) {
      if (t.id === Number(except) || !t.active || t.kind !== data.kind || t.subject_id !== data.subject_id) return;
      if (data.kind === 'subscription' && t.period_months !== data.period_months) return;
      var row = comWritableTariff(state, cid, t);
      if (row) { row.active = false; row.updated_at = comNowIso(); }
    });
  }
  function comMaterialState(state, cid, materialId) { // MaterialTariff::states (MaterialTariff.php:20-35): newest non-archived, active first
    return comAllTariffs(state, cid).filter(function (t) { return t.kind === 'material' && t.subject_id === Number(materialId) && !t.archived_at && t.seller_user_id === COM_SELLER; })
      .sort(function (a, b) { return (Number(b.active) - Number(a.active)) || (b.id - a.id); })[0] || null;
  }
  // Writable row for a material tariff t (effective row from comAllTariffs): a tariff created here is edited in place;
  // a 50-materials tariff gets an overlay copy in state.tariffs (50-materials state is not written by this module).
  function comOwnMaterialRow(state, cid, t) {
    var own = comStoredTariff(state, cid, t.id);
    if (own) return own;
    var list = communityMap(state, 'tariffs', cid);
    var source = (comMaterialCatalog(state, cid).filter(function (m) { return m.tariff && m.tariff.id === t.id; })[0] || {}).tariff || null;
    if (!source) return null;
    for (var i = list.length - 1; i >= 0; i--) {
      if (!list[i] || !list[i].overlay || Number(list[i].id) !== t.id) continue;
      if (list[i].source_updated_at === source.updated_at) return list[i];
      list.splice(i, 1); // the material editor changed the tariff since: the stale overlay is dropped
    }
    var row = comTariffRow(t.id, cid, 'material', t.subject_id, t.title, t.amount_minor, null, t.created_at);
    row.active = t.active; row.updated_at = t.updated_at; row.archived_at = t.archived_at;
    row.overlay = true; row.source_updated_at = source.updated_at;
    list.push(row);
    return row;
  }
  on('GET', '/admin/communities/:cid/billing-tariffs', function (ctx) { // BillingTariffController::index (BillingTariffController.php:21-27)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var rows = comAllTariffs(ctx.state, Number(ctx.params.cid)).filter(function (t) { return !t.archived_at; }).sort(function (a, b) { return b.id - a.id; });
    return ok({ tariffs: rows.map(comTariffOut) });
  });
  on('POST', '/admin/communities/:cid/billing-tariffs', function (ctx) { // BillingTariffController::store (BillingTariffController.php:28-48)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    var cid = Number(ctx.params.cid), state = ctx.state;
    var input = comTariffInput(state, cid, ctx.body);
    if (input.error) return input.error;
    var data = input.data, at = comNowIso();
    comMaterializePaid(state);
    if (data.kind === 'material' && comMaterialState(state, cid, data.subject_id)) return conflict('Тариф изменился. Обновите его данные перед сохранением.'); // MaterialTariff.php:61-62
    comDeactivate(state, cid, data, null);
    var row = comTariffRow(COM_TARIFF_ID_OFFSET + nextId(state, 'comTariff'), cid, data.kind, data.subject_id, data.title, data.amount_minor, data.period_months, at);
    row.active = data.active;
    if (data.kind === 'subscription') row.one_time = Boolean(data.one_time);
    if (data.kind === 'offer') { if (!isPlainObject(state.offerTariffs)) state.offerTariffs = {}; state.offerTariffs[String(row.id)] = row; }
    else communityMap(state, 'tariffs', cid).push(row);
    ctx.save();
    return created({ tariff: comTariffOut(comNormTariff(row, cid)) });
  });
  on('PUT', '/admin/communities/:cid/billing-tariffs/:tariff', function (ctx) { // BillingTariffController::update (BillingTariffController.php:49-73)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    if (!/^\d+$/.test(ctx.params.tariff)) return notFound();
    var cid = Number(ctx.params.cid), state = ctx.state, id = Number(ctx.params.tariff);
    var input = comTariffInput(state, cid, ctx.body);
    if (input.error) return input.error;
    var data = input.data;
    var existing = comAllTariffs(state, cid).filter(function (t) { return t.id === id && t.seller_user_id === COM_SELLER; })[0];
    if (!existing) return notFound();
    if (existing.archived_at) return conflict('Тариф уже в архиве. Обновите список тарифов.');
    if (existing.kind !== data.kind || existing.subject_id !== data.subject_id) return fail(422, 'Нельзя изменить назначение существующего тарифа. Создайте новый тариф.');
    comMaterializePaid(state);
    var at = comNowIso(), row;
    if (data.kind === 'material') { // MaterialTariff::save with version check (BillingTariffController.php:58-63, MaterialTariff.php:58-63)
      var v = comValidate(ctx.body, { version: ['required', 'string', 'size:64'] });
      if (comHasErrors(v)) return invalid(v);
      var current = comMaterialState(state, cid, data.subject_id);
      if (!current || current.id !== id || comTariffVersion(current) !== ctx.body.version) return conflict('Тариф изменился. Обновите его данные перед сохранением.');
      row = comOwnMaterialRow(state, cid, current);
      if (!row) return notFound();
      comDeactivate(state, cid, data, id);
      row.title = data.title; row.amount_minor = data.amount_minor; row.active = data.active; row.updated_at = at;
    } else {
      comDeactivate(state, cid, data, id);
      row = comStoredTariff(state, cid, id);
      if (!row) return notFound();
      row.title = data.title; row.amount_minor = data.amount_minor; row.active = data.active; row.period_months = data.period_months;
      if (data.one_time !== undefined) row.one_time = data.one_time;
      row.updated_at = at;
    }
    ctx.save();
    return ok({ tariff: comTariffOut(comNormTariff(row, cid)) });
  });
  on('DELETE', '/admin/communities/:cid/billing-tariffs/:tariff', function (ctx) { // BillingTariffController::archive (BillingTariffController.php:74-97)
    var g = needAuthor(ctx.params.cid); if (g) return g;
    if (!/^\d+$/.test(ctx.params.tariff)) return notFound();
    var cid = Number(ctx.params.cid), state = ctx.state, id = Number(ctx.params.tariff);
    var existing = comAllTariffs(state, cid).filter(function (t) { return t.id === id && t.seller_user_id === COM_SELLER; })[0];
    if (!existing) return notFound();
    var v = comValidate(ctx.body, { version: ['required', 'string', 'size:64'] });
    if (comHasErrors(v)) return invalid(v);
    if (!existing.archived_at) {
      if (comTariffVersion(existing) !== ctx.body.version) return conflict('Тариф изменился. Обновите список перед архивацией.');
      comMaterializePaid(state);
      var row = comWritableTariff(state, cid, existing);
      if (!row) return notFound();
      var at = comNowIso();
      row.active = false; row.archived_at = at; row.updated_at = at;
      ctx.save();
    }
    return ok({ archived: true });
  });

  /* =====================================================================
   * Author finance (§3.23) — FinanceController.php, AuthorFinance.php
   * ===================================================================== */
  on('GET', '/author/finance', function (ctx) {
    var g = needUser(); if (g) return g;
    var req = comFinanceRequest(ctx); if (req.error) return req.error;
    var state = ctx.state, cid = req.cid;
    var scope = comEntries(state, cid);
    var period = scope.filter(function (e) { return comInPeriod(e.occurred_at, req.from, req.until); }).sort(function (a, b) { return a.id - b.id; });
    var sum = function (list, key) { return list.reduce(function (s, e) { return s + Number(e[key] || 0); }, 0); };
    var sources = {};
    period.forEach(function (e) {
      var s = sources[e.payment_kind] || (sources[e.payment_kind] = { kind: e.payment_kind, gross_minor: 0, author_minor: 0, commission_minor: 0 });
      s.gross_minor += e.gross_minor; s.author_minor += e.author_minor; s.commission_minor += e.commission_minor;
    });
    var ids = scope.map(function (e) { return e.id; });
    var allocations = comAllocations(state).filter(function (a) { return ids.indexOf(a.entry_id) >= 0; });
    var mature = sum(scope.filter(function (e) { return comMature(e); }), 'author_minor');
    var immature = sum(scope.filter(function (e) { return !comMature(e); }), 'author_minor');
    var reserved = allocations.filter(function (a) { return a.payout.status === 'reserved' || a.payout.status === 'batched'; }).reduce(function (s, a) { return s + a.amount_minor; }, 0);
    var paid = allocations.filter(function (a) { return a.payout.status === 'paid'; }).reduce(function (s, a) { return s + a.amount_minor; }, 0);
    var sellerPayments = comSellerPayments(state, cid);
    var paymentIds = sellerPayments.map(function (p) { return p.id; });
    var pendingRefund = comPendingRefundMinor(state, paymentIds);
    var periodPayments = sellerPayments.filter(function (p) { return p.created_at && comInPeriod(p.created_at, req.from, req.until); }).sort(function (a, b) { return b.id - a.id; });
    var periodIds = periodPayments.map(function (p) { return p.id; });
    var row = comSubscriptionRow(state, 1);
    var at = comNowIso();
    return ok({
      currency: 'RUB', gross_minor: sum(period, 'gross_minor'), author_minor: sum(period, 'author_minor'), commission_minor: sum(period, 'commission_minor'),
      sources: Object.keys(sources).map(function (k) { return sources[k]; }),
      reserved_minor: reserved, paid_minor: paid, balance_scope: cid === null ? 'current_author_account' : 'current_community_account', balance_at: at,
      mature_minor: mature, immature_minor: immature, pending_refund_minor: pendingRefund, available_minor: mature - reserved - paid - pendingRefund,
      returns_minor: -sum(period.filter(function (e) { return e.kind === 'refund'; }), 'gross_minor'),
      other_deductions_minor: -sum(period.filter(function (e) { return e.kind !== 'capture' && e.kind !== 'refund'; }), 'author_minor'),
      mrr_minor: comMrr(state, cid), mrr_at: at,
      mrr_provenance: 'Current fulfilled paid recurring coverage normalized by each payment’s calendar-month period, with the total rounded once to minor units and an uncanceled auto-renew agreement; one-shot, refunded, failed, expired and future intervals excluded. Not cash turnover.',
      entries: period.map(comEntryOut),
      payments: periodPayments.map(function (p) { return { id: p.id, buyer_user_id: p.buyer_user_id, seller_user_id: p.seller_user_id, community_id: p.community_id, kind: p.kind, subject_id: p.subject_id, amount_minor: p.amount_minor, commission_minor: p.commission_minor, author_minor: p.author_minor, status: p.status, fulfillment_status: p.fulfillment_status, period_start: p.period_start, period_end: p.period_end, created_at: p.created_at }; }),
      refunds: comRefundList(state).filter(function (r) { return paymentIds.indexOf(r.payment_id) >= 0 && r.created_at && comInPeriod(r.returned_at || r.created_at, req.from, req.until); }).map(function (r) {
        var p = sellerPayments.filter(function (x) { return x.id === r.payment_id; })[0];
        return { id: r.id, payment_id: r.payment_id, community_id: p.community_id, amount_minor: r.amount_minor, commission_minor: r.commission_minor === null ? p.commission_minor : r.commission_minor, currency: r.currency, reason: r.reason, route: r.route, status: r.status, error_code: r.error_code, returned_at: r.returned_at, confirmed_at: r.confirmed_at, created_at: r.created_at };
      }),
      subscriptions: row && periodIds.indexOf(row.initial_payment_id) >= 0 ? [{ id: row.id, buyer_user_id: CURRENT_USER_ID, community_id: 1, paid_through: (comCoverage(state, 1) || {}).period_end || null, grace_until: (subscriptionFor(state) || {}).grace_until || null, canceled_at: row.canceled_at }] : []
    });
  });
  function comExport(ctx, history) { // FinanceController::export (FinanceController.php:99-129)
    var g = needUser(); if (g) return g;
    var req = comFinanceRequest(ctx); if (req.error) return req.error;
    if (req.until > req.from + 93 * DAY) return invalid({ until: ['Выберите период не более 93 дней или скачайте выгрузку за несколько более коротких периодов.'] });
    var state = ctx.state, columns, rows;
    if (history) {
      columns = ['id', 'buyer_user_id', 'seller_user_id', 'community_id', 'kind', 'subject_id', 'amount_minor', 'commission_minor', 'author_minor', 'currency', 'status', 'fulfillment_status', 'fulfillment_error', 'period_start', 'period_end', 'captured_at', 'verified_at', 'access_revoked_at', 'created_at', 'updated_at'];
      rows = comSellerPayments(state, req.cid).filter(function (p) { return p.created_at && comInPeriod(p.created_at, req.from, req.until); }).sort(function (a, b) { return a.id - b.id; })
        .map(function (p) { var o = {}; columns.forEach(function (c) { o[c] = c === 'verified_at' ? p.captured_at : p[c]; }); return columns.map(function (c) { return o[c]; }); });
    } else {
      columns = ['id', 'payment_id', 'kind', 'gross_minor', 'author_minor', 'commission_minor', 'occurred_at'];
      rows = comEntries(state, req.cid).filter(function (e) { return comInPeriod(e.occurred_at, req.from, req.until); }).sort(function (a, b) { return a.id - b.id; })
        .map(function (e) { return columns.map(function (c) { return e[c]; }); });
    }
    return blob(comCsv(columns, rows), 'text/csv; charset=UTF-8', history ? 'payment-history.csv' : 'finance.csv');
  }
  on('GET', '/author/finance/export', function (ctx) { return comExport(ctx, false); });
  on('GET', '/author/finance/payment-history/export', function (ctx) { return comExport(ctx, true); });

  /* ---------- payment profile (AuthorPaymentProfileController.php) ---------- */
  on('GET', '/author/payment-profile', function (ctx) {
    var g = needUser(); if (g) return g;
    return ok(comProfileDescribe(ctx.state));
  });
  on('PUT', '/author/payment-profile', function (ctx) { // update: FormData POST with _method=PUT (AuthorPaymentProfileController.php:23-52)
    var g = needUser(); if (g) return g;
    var state = ctx.state, body = ctx.body;
    var errors = comValidate(body, {
      authority_document: ['sometimes', 'file', 'mimes:pdf,jpg,jpeg,png', 'max:10240'], authority_document_sha256: ['missing'], file: ['missing'], image: ['missing'],
      document_path: ['missing'], npd_status: ['missing'], npd_checked_at: ['missing'], user_id: ['missing']
    });
    if (comHasErrors(errors)) return invalid(errors);
    var hasAuthority = comIsFile(body.authority_document);
    // Synthetic object path (not a storage key): the controller stores every upload under a new name.
    var authorityPath = hasAuthority ? 'demo/authority-' + nextId(state, 'authorityDocument') + '.' + (comFileExt(body.authority_document) || 'pdf') : null;
    var input = comProfileInput(body, hasAuthority, authorityPath);
    if (input.errors) return invalid(input.errors);
    var data = input.data;
    var row = comProfile(state);
    var recipient = {};
    Object.keys(data).forEach(function (k) { if (k !== 'category') recipient[k] = data[k]; });
    if (!(row && row.category === data.category && comSortedJson(row.recipient) === comSortedJson(recipient))) { // AuthorPaymentProfile.php:96-110
      var at = comNowIso();
      var next = row || { id: 7, documents: [], directory_attempted_at: null, directory_next_attempt_at: null };
      next.category = data.category; next.recipient = recipient; next.revision = row ? Number(row.revision) + 1 : 1;
      next.npd_status = 'unavailable'; next.npd_checked_at = null; next.npd_attempted_at = null; next.npd_next_attempt_at = null; next.updated_at = at;
      next.directory_status = 'pending'; next.directory_reason = 'missing_configuration'; next.directory_revision = null; next.directory_checked_at = null;
      state.paymentProfile = next;
    }
    comRecheck(state);
    ctx.save();
    return ok(comProfileDescribe(state));
  });
  on('POST', '/author/payment-profile/npd', function (ctx) { // CheckNpdStatus::refresh (CheckNpdStatus.php:30-49)
    var g = needUser(); if (g) return g;
    var state = ctx.state, row = comProfile(state);
    if (!row || row.category !== 'self_employed') return fail(422, 'Проверка статуса НПД доступна только самозанятым получателям.');
    if (!(row.npd_next_attempt_at && now() < Date.parse(row.npd_next_attempt_at))) {
      var at = comNowIso();
      // Offline demo: the synthetic seeded INN confirms; any other INN gets the "service unavailable" outcome.
      var status = row.recipient.inn === COM_SEED_INN ? 'confirmed' : 'unavailable';
      row.npd_attempted_at = at; row.npd_status = status; row.npd_checked_at = status === 'unavailable' ? null : at;
      row.npd_next_attempt_at = new Date(now() + (status === 'unavailable' ? 60 : 86400) * 1000).toISOString(); // config/author_payments.php:7,11
      ctx.save();
    }
    return ok(comProfileDescribe(state));
  });
  on('POST', '/author/payment-profile/recheck', function (ctx) {
    var g = needUser(); if (g) return g;
    comRecheck(ctx.state);
    ctx.save();
    return ok(comProfileDescribe(ctx.state));
  });
  on('GET', '/author/payment-profile/documents', function (ctx) {
    var g = needUser(); if (g) return g;
    if (!comProfile(ctx.state)) return conflict('Сначала сохраните реквизиты получателя, затем отправьте документы на проверку.'); // AuthorPaymentDocuments.php:31
    return ok(comTaxDocs(ctx.state));
  });
  on('POST', '/author/payment-profile/documents', function (ctx) { // AuthorPaymentDocuments::upload (AuthorPaymentDocuments.php:59-63, :156-158)
    var g = needUser(); if (g) return g;
    var state = ctx.state, body = ctx.body;
    var errors = comValidate(body, { file: ['required', 'file', 'max:51200'], recipient_revision: ['required', 'integer', 'min:1'] });
    if (comHasErrors(errors)) return invalid(errors);
    var file = body.file;
    var mime = file.type === 'application/x-zip-compressed' ? 'application/zip' : file.type;
    if (['application/pdf', 'image/jpeg', 'image/png', 'application/zip'].indexOf(mime) < 0 || file.size < 1) return invalid({ file: ['Use a PDF, JPEG, PNG or ZIP file up to 50 MiB.'] }); // server text is English
    var p = comProfile(state);
    if (!p) return conflict('Сначала сохраните реквизиты получателя, затем отправьте документы на проверку.');
    if (Number(p.revision) !== Number(body.recipient_revision)) return conflict('Recipient details changed. Reload before submitting.'); // server text is English
    if (!Array.isArray(p.documents)) p.documents = [];
    var version = p.documents.reduce(function (m, d) { return Math.max(m, Number(d.version) || 0); }, 0) + 1;
    p.documents.push({ id: nextId(state, 'comTaxDoc'), version: version, recipient_revision: Number(p.revision), category: p.category, inn: p.recipient.inn, mime: mime, size: file.size, created_at: comNowIso(), decision: null, reason: null, reviewer_user_id: null, reviewed_at: null });
    ctx.save();
    return created(comTaxDocs(state));
  });
  on('GET', '/author-payment-documents/:document/file', function (ctx) { // AuthorPaymentDocuments::download (AuthorPaymentDocuments.php:193-200)
    var g = needUser(); if (g) return g;
    var p = comProfile(ctx.state);
    var d = p && /^\d+$/.test(ctx.params.document) ? (p.documents || []).filter(function (x) { return Number(x.id) === Number(ctx.params.document); })[0] : null;
    if (!d) return notFound();
    var ext = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'application/zip': 'zip' }[d.mime] || 'pdf';
    return blob('Синтетический документ демо-стенда № ' + d.id + '. Загруженные файлы не сохраняются.', 'application/octet-stream', 'document-' + d.id + '.' + ext);
  });

  /* ---------- payouts and receipts ---------- */
  on('GET', '/author/payouts', function (ctx) { // AuthorPayoutController::index
    var g = needUser(); if (g) return g;
    var list = comPayouts(ctx.state).slice().sort(function (a, b) { return b.id - a.id; }).map(comPayoutOut);
    return ok({ available_minor: comAvailable(ctx.state), payouts: list });
  });
  on('POST', '/author/payouts', function (ctx) { // AuthorPayoutController::store + AuthorPayouts::request (AuthorPayouts.php:37-75)
    var g = needUser(); if (g) return g;
    var state = ctx.state, body = ctx.body;
    var errors = comValidate(body, { amount_minor: ['required', 'integer', 'min:1'], operation_key: ['required', 'string', 'max:128'], recipient_revision: ['required', 'integer', 'min:1'] });
    if (comHasErrors(errors)) return invalid(errors);
    var amount = Number(body.amount_minor), key = body.operation_key.trim(), revision = Number(body.recipient_revision);
    var old = comPayouts(state).filter(function (p) { return p.operation_key === key; })[0];
    if (old) {
      if (Number(old.amount_minor) !== amount || Number((old.recipient_snapshot || {}).profile_revision) !== revision) return conflict();
      return created({ payout_id: old.id });
    }
    var profile = comProfile(state);
    if (!profile || Number(profile.revision) !== revision) return invalid({ recipient_revision: ['Реквизиты изменились. Проверьте новый запрос выплаты.'] });
    if (comAvailable(state) < amount) return conflict('Недостаточно средств, доступных для выплаты.'); // AuthorPayouts.php:53 (409, not 422)
    var described = comProfileDescribe(state);
    if (!described.can_request_payout) return invalid({ recipient: ['Заполните реквизиты и подтвердите действующий статус НПД.'] }); // AuthorPaymentProfile.php:154
    var used = {};
    comAllocations(state).forEach(function (a) { used[a.entry_id] = (used[a.entry_id] || 0) + a.amount_minor; });
    var rest = amount, allocations = [];
    comEntries(state).filter(function (e) { return e.kind === 'capture' && comMature(e); }).sort(function (a, b) { return a.id - b.id; }).forEach(function (e) { // AuthorPayouts.php:77-90
      if (!rest) return;
      var part = Math.min(rest, Math.max(0, e.author_minor - (used[e.id] || 0)));
      if (part > 0) { allocations.push({ entry_id: e.id, amount_minor: part }); rest -= part; }
    });
    if (rest > 0) return conflict('Доступный остаток изменился. Обновите страницу и повторите запрос.');
    var at = comNowIso();
    var payout = {
      id: nextId(state, 'comPayout'), seller_user_id: COM_SELLER, operation_key: key, amount_minor: amount, currency: 'RUB', status: 'reserved',
      recipient_snapshot: comSnapshotOf(profile, profile.npd_checked_at), estimated_date: comNextThursday(), schedule_blocker: null, batch_id: null,
      paid_amount_minor: null, actual_transfer_date: null, actual_received_date: null, bank_reference: null, created_at: at, updated_at: at, allocations: allocations, receipt: null
    };
    payout.recipient_snapshot.npd_status = profile.npd_status;
    comPayouts(state).push(payout);
    ctx.save();
    return created({ payout_id: payout.id });
  });
  function comOwnPayout(state, id) { return /^\d+$/.test(id) ? comPayouts(state).filter(function (p) { return Number(p.id) === Number(id) && Number(p.seller_user_id) === COM_SELLER; })[0] || null : null; }
  on('GET', '/payouts/:payout/receipt', function (ctx) { // PayoutReceipts::describe (PayoutReceipts.php:46-57)
    var g = needUser(); if (g) return g;
    var payout = comOwnPayout(ctx.state, ctx.params.payout);
    if (!payout) return notFound();
    var hadReceipt = Boolean(payout.receipt);
    var out = comReceiptDescribe(payout);
    if (!hadReceipt && payout.receipt) ctx.save();
    return ok(out);
  });
  on('POST', '/payouts/:payout/receipt', function (ctx) { // PayoutReceipts::upload (PayoutReceipts.php:59-80)
    var g = needUser(); if (g) return g;
    var errors = comValidate(ctx.body, { file: ['required', 'file', 'mimes:pdf,jpg,jpeg,png', 'max:10240'] });
    if (comHasErrors(errors)) return invalid(errors);
    var state = ctx.state, payout = comOwnPayout(state, ctx.params.payout);
    if (!payout || payout.status !== 'paid') return notFound();
    var e = comReceiptState(payout, true);
    if (!e) return conflict();
    if (e.status === 'accepted') return conflict('Чек уже принят.');
    var file = ctx.body.file;
    var version = (e.versions || []).reduce(function (m, v) { return Math.max(m, v.version); }, 0) + 1;
    var id = nextId(state, 'comReceipt');
    e.versions = (e.versions || []).concat([{ id: id, version: version, mime: { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png' }[comFileExt(file)] || file.type, size: file.size, created_at: comNowIso(), decision: null, reason: null }]);
    e.current_receipt_id = id; e.status = 'pending';
    ctx.save();
    return created(comReceiptDescribe(payout));
  });
  on('GET', '/payout-receipts/:receipt/file', function (ctx) { // PayoutReceipts::download (PayoutReceipts.php:101-108)
    var g = needUser(); if (g) return g;
    var found = null;
    if (/^\d+$/.test(ctx.params.receipt)) comPayouts(ctx.state).forEach(function (p) { ((p.receipt && p.receipt.versions) || []).forEach(function (v) { if (Number(v.id) === Number(ctx.params.receipt)) found = v; }); });
    if (!found) return notFound();
    var ext = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }[found.mime] || 'pdf';
    return blob('Синтетический чек демо-стенда № ' + found.id + '. Загруженные файлы не сохраняются.', 'application/octet-stream', 'receipt-' + found.id + '.' + ext);
  });

  /* =====================================================================
   * 70-author — author cabinet: settings, positioning, branding, logo, legal documents (§3.12),
   * welcome / "Внутри клуба" (§3.13), storefront (§3.14), access, applications and invitations (§3.15),
   * analytics and preparation (§3.22), author home and /admin chooser aggregates (§2.3).
   * Ground truth (app/…): Http/Controllers/CommunitySettingsController.php, Actions/CommunitySetup.php,
   * Models/Community.php, Http/Controllers/CommunityWelcomeController.php, Actions/CommunityWelcome.php,
   * Http/Controllers/ClubStorefrontController.php, Actions/ClubStorefront.php,
   * Http/Controllers/CommunityAccessController.php, Actions/ParticipantActivation.php,
   * Http/Controllers/CommunityAnalyticsController.php, Actions/LegalDocumentFiles.php.
   * State keys owned here: settings, welcome, storefront, legal, invitations, applications, preparation,
   * and the test-written accessMode / communityLogos / customLogoEnabled (report/maps/mock-contract.md §5.2).
   * Exported helpers (other modules call them guarded): settingsFor, publishedWelcomeBlocks,
   * publishedStorefront, accessFor, legalDocumentsFor.
   * ===================================================================== */

  var ADM_HOME_BLOCKS = { events: true, discussions: true, offer: true }; // Actions/CommunityWelcome.php:11
  var ADM_MODES = ['free', 'invite', 'manual', 'paid']; // CommunityAccessController.php:57
  // Actions/ParticipantAdmission.php:14-22 (labels from lang/ru/server.php participant_admission).
  var ADM_CATALOGUE = [
    { key: 'profile', label: 'Заполнить профиль', available: true },
    { key: 'introduction', label: 'Представиться в сообществе', available: true },
    { key: 'networking', label: 'Найти полезное знакомство', available: true },
    { key: 'event_rsvp', label: 'Записаться на событие', available: true }
  ];
  var ADM_TEXT_KEYS = ['transformation', 'common_ground', 'value', 'audience', 'activities', 'values', 'rules', 'business_model', 'product_context'];
  var ADM_COMPLETE_KEYS = ['transformation', 'common_ground', 'value', 'audience', 'activities', 'values', 'business_model', 'product_context']; // Models/Community.php:137-147
  var ADM_SF_POSITIONING = ['transformation', 'common_ground', 'value', 'audience', 'activities', 'values']; // Actions/ClubStorefront.php:12
  var ADM_VISIBILITY = ['first_actions', 'metrics', 'author', 'about', 'common_ground', 'value', 'audience', 'values']; // ClubStorefront.php:14
  var ADM_ABOUT_FIELDS = ['common_ground', 'value', 'audience', 'values'];
  var ADM_FACTS = ['countries', 'project_reviews_per_year', 'matches_per_day']; // Models/Community.php:19
  var ADM_FACT_MAX = 999999999;
  var ADM_SHARED = ['name', 'welcome_text', 'positioning', 'author_name', 'biography', 'facts']; // ClubStorefrontController.php:171
  var ADM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var ADM_SCREEN_TITLES = { welcome: 'Добро пожаловать', about: 'О сообществе', culture: 'Культура и правила', first_steps: 'Первые шаги' };
  var ADM_SECTION_LABELS = { product_context: 'Контекст', common_ground: 'Что нас объединяет', transformation: 'Изменения', jobs: 'Задачи', audience: 'Для кого', value: 'Ценность', activities: 'Активности', business_model: 'Модель сообщества', values: 'Ценности', rules: 'Правила' };
  var ADM_TEXT = {
    plain: 'Используйте обычный текст без HTML.',
    control: 'Используйте обычный текст без управляющих символов.',
    gate: 'Сначала завершите позиционирование.',
    identity: 'Аккаунт изменился. Обновите страницу.',
    welcomeStale: 'Черновик изменился. Загрузите актуальную версию.',
    welcomeScreen: 'Текст этого экрана берётся из настроек сообщества.',
    shared: 'Общие сведения редактируются в разделе «О сообществе». Обновите страницу.',
    onlyFields: 'Передайте только биографию и регалии автора.',
    onlyCompetencies: 'Передайте только справочник компетенций.',
    oneLine: 'Используйте одну строку без управляющих символов.',
    inviteMode: 'Защищённые приглашения доступны только в сохранённом режиме «По приглашению». Откройте условия входа и сохраните выбранный режим.',
    legalFormat: 'Загрузите документ в формате PDF, DOC или DOCX.',
    legalExpired: 'Предпросмотр недоступен или срок его действия истёк. Загрузите документ заново.',
    photo: 'Выберите JPEG, PNG, WebP, HEIC или HEIF до 15 МБ. Не удалось обработать фото: попробуйте другое изображение.',
    photoMax: 'Фото должно быть не больше 15 МБ.',
    cardImage: 'Загрузите изображение для этой карточки.'
  };
  // One unbroken 120-character token (a pasted link) in positioning.value: shown on the preparation
  // facts list, the /admin chooser, the storefront "Зачем вступать?" block and the welcome "about" screen.
  var ADM_LONG_LINK = 'https://example.test/club/product/programma-sezona-razbory-produktov-uchastnikov-shablony-zapuska-i-rosta-metrik-vypusk1';

  /* ---------- small utilities ---------- */
  function admCid(ctx) { return Number(ctx.params.cid); }
  function admNum(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function admLen(s) { return Array.from(String(s)).length; } // mb_strlen semantics for max:N
  function admHtml(s) { return typeof s === 'string' && /<[A-Za-z!\/?]/.test(s); } // strip_tags($v) !== $v
  function admCtrl(s) { return typeof s === 'string' && /[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/.test(s); }
  function admIsInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; } // integer:strict
  function admIntLike(v) { return admIsInt(v) || (typeof v === 'string' && /^[+-]?\d+$/.test(v)); } // integer
  function admBool(v) { return v === true || v === false || v === 0 || v === 1 || v === '0' || v === '1'; } // boolean
  function admTruthy(v) { return v === true || v === 1 || v === '1'; }
  function admHas(o, k) { return isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, k); }
  function admIsFile(v) { return v !== null && typeof v === 'object' && typeof v.size === 'number' && typeof v.type === 'string'; }
  function admExt(file) { var m = /\.([A-Za-z0-9]+)$/.exec(String(file && file.name || '')); return m ? m[1].toLowerCase() : ''; }
  function admPgTime(ms) { return new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + '+00'; } // raw timestamptz row (DB::table)
  function admIso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00'); } // Carbon toIso8601String (UTC)
  function admUuid() {
    var h = ''; for (var i = 0; i < 32; i++) h += Math.floor(Math.random() * 16).toString(16);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-' + '89ab'.charAt(Math.floor(Math.random() * 4)) + h.slice(17, 20) + '-' + h.slice(20, 32);
  }
  function admToken() { var h = ''; for (var i = 0; i < 64; i++) h += Math.floor(Math.random() * 16).toString(16); return h; }
  // Deterministic 64-hex digest (stand-in for hash_hmac('sha256', …) in ClubStorefrontController.php:25-28).
  function admHash(text, size) {
    var out = '';
    for (var seed = 0; out.length < size; seed++) {
      var h = (0x811c9dc5 ^ Math.imul(seed + 1, 0x9e3779b1)) >>> 0;
      for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
      out += ('00000000' + h.toString(16)).slice(-8);
    }
    return out.slice(0, size);
  }
  // Laravel TrimStrings + ConvertEmptyStringsToNull on JSON input (bootstrap/app.php:16-17 keep them on for these routes).
  function admInput(v) {
    if (typeof v === 'string') { var t = v.trim(); return t === '' ? null : t; }
    if (Array.isArray(v)) return v.map(admInput);
    if (isPlainObject(v)) { var o = {}; Object.keys(v).forEach(function (k) { o[k] = admInput(v[k]); }); return o; }
    return v;
  }
  function admHeader(ctx, name) {
    var h = ctx.init && ctx.init.headers;
    if (!h) return null;
    if (typeof h.get === 'function') return h.get(name);
    var lower = name.toLowerCase(), found = null;
    Object.keys(h).forEach(function (k) { if (k.toLowerCase() === lower) found = String(h[k]); });
    return found;
  }
  // X-Expected-User-Id guard: CommunityWelcomeController.php:13-16, CommunityAccessController.php:16, LegalDocumentFileController.php:66.
  function admIdentity(ctx, message) {
    var v = admHeader(ctx, 'X-Expected-User-Id');
    return v !== null && v !== String(CURRENT_USER_ID) ? fail(409, message || '') : null;
  }
  function admGuard(ctx, identityMessage) {
    var u = needUser(); if (u) return u;
    if (identityMessage !== undefined) { var i = admIdentity(ctx, identityMessage); if (i) return i; }
    return needAuthor(admCid(ctx));
  }

  /* ---------- Laravel validation messages (lang/ru/validation.php) ---------- */
  var ADM_ATTRS = { image: '«Изображение»', file: '«Файл»', name: '«Название»', title: '«Название»', logo: '«Логотип»' };
  function admAttr(key) { return ADM_ATTRS[key] || String(key).replace(/_/g, ' '); }
  function admMsg(rule, key, p) {
    var a = admAttr(key);
    switch (rule) {
      case 'required': return 'Поле ' + a + ' обязательно.';
      case 'present': return 'Значение поля ' + a + ' должно быть.';
      case 'string': return 'Значение поля ' + a + ' должно быть строкой.';
      case 'array': return 'Значение поля ' + a + ' должно быть массивом.';
      case 'list': return 'Значение поля ' + a + ' должно быть списком.';
      case 'boolean': return 'Значение поля ' + a + ' должно быть логического типа.';
      case 'integer': return 'Значение поля ' + a + ' должно быть целым числом.';
      case 'uuid': return 'Значение поля ' + a + ' должно быть корректным UUID.';
      case 'in': return 'Значение поля ' + a + ' отсутствует в списке разрешённых.';
      case 'distinct': return 'Элементы в значении поля ' + a + ' не должны повторяться.';
      case 'date': return 'Значение поля ' + a + ' должно быть корректной датой.';
      case 'after': return 'Значение поля ' + a + ' должно быть датой после ' + p + '.';
      case 'regex': return 'Значение поля ' + a + ' имеет некорректный формат.';
      case 'file': return 'В поле ' + a + ' должен быть указан файл.';
      case 'json': return 'Значение поля ' + a + ' должно быть JSON строкой.';
      case 'prohibited': return 'Значение поля ' + a + ' запрещено.';
      case 'prohibits': return 'Значение поля ' + a + ' запрещает присутствие ' + p + '.';
      case 'required_without': return 'Поле ' + a + ' обязательно для заполнения, когда ' + p + ' не указано.';
      case 'required_with': return 'Поле ' + a + ' обязательно для заполнения, когда ' + p + ' указано.';
      case 'required_array_keys': return 'Массив, указанный в поле ' + a + ', обязательно должен иметь ключи: ' + p;
      case 'max.string': return 'Количество символов в значении поля ' + a + ' не может превышать ' + p + '.';
      case 'max.array': return 'Количество элементов в поле ' + a + ' не может превышать ' + p + '.';
      case 'max.numeric': return 'Значение поля ' + a + ' не может быть больше ' + p + '.';
      case 'max.file': return 'Размер файла в поле ' + a + ' не может быть больше ' + p + ' Кб.';
      case 'min.numeric': return 'Значение поля ' + a + ' должно быть не меньше ' + p + '.';
      case 'min.array': return 'Количество элементов в поле ' + a + ' должно быть не меньше ' + p + '.';
      case 'size.string': return 'Количество символов в поле ' + a + ' должно быть равным ' + p + '.';
      case 'between.numeric': return 'Значение поля ' + a + ' должно быть от ' + p + '.';
      case 'mimes': return 'Файл, указанный в поле ' + a + ', должен быть одного из следующих типов: ' + p + '.';
      default: return 'Значение поля ' + a + ' некорректно.';
    }
  }
  function admErr(errors, key, rule, p) { if (!errors[key]) errors[key] = [admMsg(rule, key, p)]; return false; }
  function admErrText(errors, key, text) { if (!errors[key]) errors[key] = [text]; return false; }
  function admFailed(errors) { return Object.keys(errors).length > 0; }
  // string + max:N (+ plain: strip_tags; + control chars for the storefront rule). Caller handles presence/null.
  function admCheckText(errors, key, value, max, mode) {
    if (typeof value !== 'string') return admErr(errors, key, 'string');
    if (max && admLen(value) > max) return admErr(errors, key, 'max.string', max);
    if (mode && admHtml(value)) return admErrText(errors, key, ADM_TEXT.plain);
    if (mode === 'storefront' && admCtrl(value)) return admErrText(errors, key, ADM_TEXT.plain); // ClubStorefrontController.php:75-79
    return true;
  }
  function admCheckInt(errors, key, value, min, max, strict) {
    if (strict ? !admIsInt(value) : !admIntLike(value)) return admErr(errors, key, 'integer');
    var n = Number(value);
    if (min !== null && n < min) return admErr(errors, key, 'min.numeric', min);
    if (max !== null && n > max) return admErr(errors, key, 'max.numeric', max);
    return true;
  }
  function admOnlyKeys(value, keys) { return isPlainObject(value) && Object.keys(value).every(function (k) { return keys.indexOf(k) >= 0; }); }

  /* ---------- default synthetic data ---------- */
  var ADM_SCREEN_IDS = {
    1: ['5f0c9a52-3b7e-4c1d-9e2a-7b8c1d2e3f40', '5f0c9a52-3b7e-4c1d-9e2a-7b8c1d2e3f41', '5f0c9a52-3b7e-4c1d-9e2a-7b8c1d2e3f42', '5f0c9a52-3b7e-4c1d-9e2a-7b8c1d2e3f43'],
    2: ['a41d7e90-6c2b-4f15-8d3e-2b9c0a1f7e60', 'a41d7e90-6c2b-4f15-8d3e-2b9c0a1f7e61', 'a41d7e90-6c2b-4f15-8d3e-2b9c0a1f7e62', 'a41d7e90-6c2b-4f15-8d3e-2b9c0a1f7e63']
  };
  function admClubScreens() {
    var ids = ADM_SCREEN_IDS[1];
    return [
      { id: ids[0], type: 'welcome', title: 'Добро пожаловать в клуб', body: 'Рады видеть вас в клубе!\n\nКаждую неделю мы разбираем продукты участников: метрики, гипотезы, ценообразование и онбординг. Приходите со своим вопросом, даже если продукт пока на стадии прототипа.\n\nНачните с короткого рассказа о себе в ленте: чем занимаетесь и какая помощь нужна прямо сейчас.' },
      { id: ids[1], type: 'about', title: 'О сообществе', body: '' },
      { id: ids[2], type: 'culture', title: 'Культура и правила', body: '' },
      // ~120 characters (the server limit for a screen title is 120, CommunityWelcomeController.php:32).
      { id: ids[3], type: 'first_steps', title: 'Первые шаги: заполните профиль, представьтесь в ленте, запишитесь на ближайший разбор и найдите одного собеседника', body: '' }
    ];
  }
  // A fresh draft: CommunityWelcome::draft() (Actions/CommunityWelcome.php:26-38), revision 0, welcome body = welcome_text.
  function admFreshScreens(cid, welcomeText) {
    var ids = ADM_SCREEN_IDS[cid] || [admUuid(), admUuid(), admUuid(), admUuid()];
    return ['welcome', 'about', 'culture', 'first_steps'].map(function (type, i) {
      return { id: ids[i], type: type, title: ADM_SCREEN_TITLES[type], body: type === 'welcome' ? (welcomeText || '') : '' };
    });
  }
  function admDefaults() {
    var clubScreens = admClubScreens();
    return {
      settings: {
        1: {
          name: 'Продуктовая стратегия',
          positioning: {
            transformation: 'Выстроят продуктовую стратегию на год, научатся проверять гипотезы до разработки и найдут окружение, с которым не страшно запускать новое.',
            common_ground: 'Мы все отвечаем за продукт: запускаем, растим метрики и ошибаемся вслух, чтобы другие не повторяли наших ошибок.',
            value: 'Еженедельные разборы, закрытая база шаблонов и знакомства с практиками из соседних ниш. Программа сезона: ' + ADM_LONG_LINK,
            jobs: ['нетворкинг', 'обмен опытом', 'экспертная помощь', 'мероприятия', 'разбор кейсов участников'],
            audience: 'Продакт-менеджерам, основателям и дизайнерам продукта, которые уже запустили хотя бы одну версию и хотят расти системно.',
            activities: 'Разборы продуктов по вторникам.\nОфлайн-встречи раз в месяц.\nБиблиотека шаблонов: интервью с клиентами, юнит-экономика, приоритизация.',
            values: 'Открытость, конкретика и уважение ко времени друг друга. Критикуем решения, а не людей.',
            business_model: 'Закрытая подписка с ежемесячной оплатой и разовые платные разборы.',
            product_context: 'Флагманское сообщество автора: к нему ведут бесплатные вебинары и рассылка о запуске продуктов.'
          },
          competency_suggestions: ['Интервью с клиентами', 'Юнит-экономика', 'Продуктовая аналитика', 'Ценообразование', 'Дизайн интерфейсов', 'Найм в продуктовую команду', 'Продажи в B2B', 'Исследования пользователей и интервью с клиентами в B2B'],
          author_card: {
            user_id: 12,
            biography: 'Десять лет запускаю цифровые продукты: от первых интервью до команды из сорока человек.\n\n**Что разбираем вместе:** позиционирование, метрики удержания и ценообразование.\n\nВ клубе веду еженедельные разборы и отвечаю на вопросы в ленте.',
            credentials: 'Запустил четыре продукта в B2B и B2C.\nНаставник акселератора для ранних команд.\nАвтор открытого курса по продуктовым исследованиям.',
            storefront: { published: true, show_totals: true, name: 'Алексей Демо', biography: 'Автор клуба и практик продуктового менеджмента. Помогаю командам находить рост без лишней разработки.', facts: { countries: 6, project_reviews_per_year: 48, matches_per_day: 3 } }
          },
          branding: { welcome_text: 'Добро пожаловать в клуб «Продуктовая стратегия». Здесь мы разбираем продукты участников, делимся опытом запусков и помогаем друг другу расти.' },
          checklist: ['profile', 'introduction', 'event_rsvp']
        },
        // Community 2: a newer, different community (positioning incomplete → branding and documents are locked).
        2: {
          name: 'Второе сообщество с длинным названием',
          positioning: {
            transformation: 'Научатся проводить интервью с пользователями так, чтобы выводы меняли продукт, а не оседали в отчётах.',
            common_ground: '',
            audience: 'Исследователям и дизайнерам, которые проводят интервью без поддержки отдела исследований.',
            jobs: []
          },
          competency_suggestions: [],
          author_card: null,
          branding: { welcome_text: '' },
          access_mode: 'manual', // DB default for a new community (migrations/2026_09_26_000009_add_participant_admission.php:12)
          checklist: null
        }
      },
      legal: {
        1: {
          current_rules: 47,
          uploads: {},
          versions: [
            { id: 41, community_id: 1, kind: 'rules', version: 1, content: 'Без спама и рекламы. Уважайте друг друга. Материалы клуба не публикуются за его пределами.', created_at: isoAt(-74, 10, 0) },
            { id: 44, community_id: 1, kind: 'terms', version: 1, content: '', created_at: isoAt(-60, 12, 30), file: true, original_name: 'Оферта клуба Продуктовая стратегия — редакция для участников сезона.pdf' },
            { id: 45, community_id: 1, kind: 'privacy', version: 1, content: 'Политика обработки данных сообщества «Продуктовая стратегия»\n\n1. Какие данные мы обрабатываем\nИмя, город и сведения профиля, которые вы заполняете сами, а также публикации и комментарии в ленте клуба.\n\n2. Зачем\nЧтобы участники могли находить друг друга, а автор — проводить встречи и разборы.\n\n3. Кто видит данные\nУчастники клуба видят ваш профиль, если вы не скрыли его из подбора. Автор видит статистику активности без содержания личных сообщений.\n\n4. Как удалить данные\nНапишите автору через раздел «Об авторе» или удалите аккаунт в настройках входа.\n\nВопросы о данных: privacy@example.test', created_at: isoAt(-60, 12, 40) },
            { id: 47, community_id: 1, kind: 'rules', version: 2, content: '1. Уважайте участников: критикуем решения, а не людей.\n2. Без спама и прямой рекламы. Рассказать о своём продукте можно в еженедельной ветке «Покажи продукт».\n3. Не публикуйте чужие данные и материалы закрытых разборов за пределами клуба.\n4. Помогаете — делитесь опытом и цифрами, а не общими советами.\n5. За нарушение правил сначала предупреждение, при повторе — ограничение доступа к ленте.', created_at: isoAt(-12, 18, 15) }
          ]
        },
        2: { current_rules: null, uploads: {}, versions: [] }
      },
      welcome: {
        1: { revision: 3, screens: clubScreens, home_blocks: { events: true, discussions: true, offer: true }, video: null, published: { version_id: 7, screens: clone(clubScreens), home_blocks: { events: true, discussions: true, offer: true } } },
        2: { revision: 0, screens: admFreshScreens(2, ''), home_blocks: null, video: null, published: null }
      },
      storefront: {
        // Saved draft, never published: the participant entry has no storefront until publish (demo-contract.mjs:53).
        1: {
          version: 2, publication: null, assets: {},
          draft: {
            hero_slides: [
              { title: 'Разборы продуктов каждую неделю', body: 'Приносите свой продукт и получайте конкретные шаги от практиков, а не общие советы.' },
              { title: 'Еженедельные разборы продуктов участников с обратной связью от практиков и подробным планом изменений на следующий квартал', body: 'Во вторник — разбор.\nВ четверг — созвон по итогам.\nВ конце месяца — офлайн-встреча.' },
              { title: 'Библиотека шаблонов', body: 'Шаблоны интервью, юнит-экономики и дорожных карт, которые участники дополняют после каждого сезона.' }
            ],
            show_logo: false, show_portrait: false, show_participants: true, show_materials: true,
            visibility: { values: false }
          }
        },
        2: { version: 0, publication: null, assets: {}, draft: null }
      },
      invitations: {
        // Exactly one invitation for club 1: use_count 2 and exactly two redemptions (review-checks.mjs:161-168).
        1: [{ id: 3, community_id: 1, created_at: admPgTime(now() - 21 * DAY - 3 * 3600000), expires_at: admPgTime(now() + 40 * DAY), use_limit: 10, use_count: 2, revoked_at: null, token_digest: admHash('synthetic-invitation-3', 64), redemptions: [{ id: 61, user_id: 17, joined_at: admPgTime(now() - 19 * DAY - 5 * 3600000) }, { id: 64, user_id: 29, joined_at: admPgTime(now() - 6 * DAY - 2 * 3600000) }] }],
        2: []
      },
      applications: {
        1: [
          { id: 52, user_id: 10, goal: 'networking', decision: 'pending', profile: { display_name: 'Мария Кузнецова', city: 'Казань', request: 'Ищу, с кем обсудить ценообразование подписки для небольшой студии.', help: 'Могу помочь с исследованиями пользователей и сценариями интервью.', competencies: ['Исследования', 'Интервью с клиентами'] }, answers: [{ question: 'Почему хотите вступить в клуб?', answer: 'Запускаю второй продукт и хочу регулярно получать обратную связь.\nПервый проект закрыла из-за ошибок в позиционировании — не хочу их повторять.' }] },
          { id: 49, user_id: 11, goal: 'material', decision: 'rejected', profile: { display_name: 'Анна Иванова', city: 'Онлайн', request: null, help: null, competencies: [] }, answers: [] }
        ],
        2: []
      },
      preparation: {
        1: {
          branding_saved: true, access_configured: true,
          // Last analytics refresh snapshot (community_member_activity). Bounded by current members at read time.
          activity: { entered: 24, activated: 17, engaged: 7, rsvp: 11, attended: 6, offer: 4, active7: 12, rsvp7: 4, matches7: 0 },
          qualification: { starts_at: admIso(Math.floor((now() - 3 * DAY) / 3600000) * 3600000), invited_core: 10, goals: { paying: 5, resolved: 3, events: 2 } },
          snapshot: null
        },
        2: {
          branding_saved: false, access_configured: false,
          activity: { entered: 8, activated: 3, engaged: 1, rsvp: 0, attended: 0, offer: 0, active7: 2, rsvp7: 0, matches7: 0 },
          qualification: null, snapshot: null
        }
      },
      accessMode: 'free',
      communityLogos: {},
      customLogoEnabled: {}
    };
  }
  registerModule('adm', function () {
    var d = admDefaults();
    // Qualification snapshot exists for the configured period: no confirmed "thanks" results and no held events yet.
    d.preparation[1].snapshot = { starts_at: d.preparation[1].qualification.starts_at, resolved: 0, events: 0 };
    return d;
  });

  /* ---------- state rows (tolerate partial test-written state) ---------- */
  function admRow(state, key, cid) {
    if (!isPlainObject(state[key])) state[key] = {};
    if (state[key][cid] === undefined || state[key][cid] === null) {
      var def = admDefaults()[key];
      state[key][cid] = def && def[cid] !== undefined ? clone(def[cid]) : null;
    }
    return state[key][cid];
  }
  function admSettingsRow(state, cid) {
    var row = admRow(state, 'settings', cid) || { name: (communityById(cid) || {}).name, positioning: {}, competency_suggestions: [], author_card: null, branding: {}, checklist: null };
    state.settings[cid] = row;
    if (!isPlainObject(row.positioning)) row.positioning = {};
    if (!isPlainObject(row.branding)) row.branding = {};
    return row;
  }
  function admLegalRow(state, cid) {
    var row = admRow(state, 'legal', cid) || { current_rules: null, uploads: {}, versions: [] };
    state.legal[cid] = row;
    if (!Array.isArray(row.versions)) row.versions = [];
    if (!isPlainObject(row.uploads)) row.uploads = {};
    return row;
  }
  function admWelcomeRow(state, cid) {
    var row = admRow(state, 'welcome', cid);
    if (!row) { row = { revision: 0, screens: admFreshScreens(cid, brandingFor(state, cid).welcome_text), home_blocks: null, video: null, published: null }; state.welcome[cid] = row; }
    return row;
  }
  function admStorefrontRow(state, cid) {
    var row = admRow(state, 'storefront', cid) || { version: 0, publication: null, assets: {}, draft: null };
    state.storefront[cid] = row;
    if (!isPlainObject(row.assets)) row.assets = {};
    return row;
  }
  function admPrepRow(state, cid) {
    var row = admRow(state, 'preparation', cid) || { branding_saved: false, access_configured: false, activity: {}, qualification: null, snapshot: null };
    state.preparation[cid] = row;
    return row;
  }
  function admList(state, key, cid) { var row = admRow(state, key, cid); if (!Array.isArray(row)) { row = []; state[key][cid] = row; } return row; }

  /* ---------- settings projections (CommunitySettingsController.php:41-46) ---------- */
  function admName(state, cid) { var s = admSettingsRow(state, cid); return s.name || (communityById(cid) || {}).name || ''; }
  function admCommunityBrief(state, cid) { var c = communityById(cid); return { id: c.id, name: admName(state, cid), slug: c.slug }; }
  // LegalDocumentVersion::toArray() + LegalDocumentFiles::descriptor(): file versions carry a data: PDF instead of an /api route.
  function admLegalArray(v) {
    var out = { id: v.id, community_id: v.community_id, kind: v.kind, version: v.version, content: v.content || '', created_at: v.created_at };
    if (v.file) { out.format = 'pdf'; out.pdf_url = DEMO_PDF; out.original_name = v.original_name || 'document.pdf'; } else { out.format = 'text'; }
    return out;
  }
  function admCurrentRules(state, cid) {
    var row = admLegalRow(state, cid);
    if (row.current_rules === null || row.current_rules === undefined) return null;
    return row.versions.filter(function (v) { return v.id === row.current_rules; })[0] || null;
  }
  // Community::positioningData(): stored positioning plus rules text and the current rules document.
  function admPositioningData(state, cid) {
    var s = admSettingsRow(state, cid);
    var out = clone(s.positioning) || {};
    delete out.author_card; delete out.competency_suggestions; delete out.rules; delete out.rules_document;
    var rules = admCurrentRules(state, cid);
    out.rules = rules ? (rules.content || '') : '';
    out.rules_document = rules ? admLegalArray(rules) : null;
    return out;
  }
  function admPositioningComplete(state, cid) {
    var p = admPositioningData(state, cid);
    var filled = ADM_COMPLETE_KEYS.every(function (k) { return typeof p[k] === 'string' && p[k].trim() !== ''; });
    return filled && Array.isArray(p.jobs) && p.jobs.some(function (j) { return typeof j === 'string' && j.trim() !== ''; });
  }
  function admPublicationRaw(state, cid) {
    var card = admSettingsRow(state, cid).author_card;
    return card && card.user_id === CURRENT_USER_ID && isPlainObject(card.storefront) ? card.storefront : null;
  }
  function admPublication(state, cid) { var p = admPublicationRaw(state, cid); return p ? clone(p) : null; }
  function admAuthorCard(state, cid) {
    var card = admSettingsRow(state, cid).author_card;
    if (!card || card.user_id !== CURRENT_USER_ID) return { biography: '', credentials: '' };
    return { biography: card.biography || '', credentials: card.credentials || '' };
  }
  function admLegalList(state, cid) {
    return admLegalRow(state, cid).versions.slice().sort(function (a, b) { return b.id - a.id; }).map(admLegalArray);
  }
  function admBranding(state, cid) { var b = brandingFor(state, cid); b.name = admName(state, cid); return b; }

  // settingsFor(state, cid) → Settings (lib/types.ts:23): {id, name, slug, positioning, competency_suggestions,
  // author_card, storefront_publication, positioning_complete, branding, legal_versions (newest id first)}; null for unknown ids.
  function settingsFor(state, cid) {
    var c = communityById(cid);
    if (!c) return null;
    var s = admSettingsRow(state, c.id);
    return {
      id: c.id, name: admName(state, c.id), slug: c.slug,
      positioning: admPositioningData(state, c.id),
      competency_suggestions: (s.competency_suggestions || []).slice(),
      author_card: admAuthorCard(state, c.id),
      storefront_publication: admPublication(state, c.id),
      positioning_complete: admPositioningComplete(state, c.id),
      branding: admBranding(state, c.id),
      legal_versions: admLegalList(state, c.id)
    };
  }
  // legalDocumentsFor(state, cid) → LegalVersion[] of the community, newest id first (same objects as settings.legal_versions).
  // Current rules = settingsFor(state, cid).positioning.rules_document; current terms/privacy = highest version per kind.
  function legalDocumentsFor(state, cid) { return communityById(cid) ? admLegalList(state, Number(cid)) : []; }

  /* ---------- access (CommunityAccessController.php:23-26) ---------- */
  function admMode(state, cid) {
    var m = state.accessMode;
    if (Number(cid) === 1) {
      if (typeof m === 'string' && ADM_MODES.indexOf(m) >= 0) return m;
      if (isPlainObject(m) && ADM_MODES.indexOf(m[1]) >= 0) return m[1];
      return 'free';
    }
    if (isPlainObject(m) && ADM_MODES.indexOf(m[cid]) >= 0) return m[cid];
    var s = admSettingsRow(state, cid);
    return ADM_MODES.indexOf(s.access_mode) >= 0 ? s.access_mode : 'manual';
  }
  function admSetMode(state, cid, mode) {
    if (Number(cid) === 1) {
      if (isPlainObject(state.accessMode)) state.accessMode[1] = mode; else state.accessMode = mode;
      return;
    }
    if (isPlainObject(state.accessMode)) state.accessMode[cid] = mode;
    admSettingsRow(state, cid).access_mode = mode;
  }
  // PaymentAccess::subscriptionReadiness(): active subscription tariffs of the single author-seller (Actions/PaymentAccess.php:58-64).
  function admPaymentReadiness(state, cid) {
    var list = typeof entryTariffsFor === 'function' ? (entryTariffsFor(state, cid) || []) : [];
    var tariffs = list.filter(function (t) {
      return t && typeof t.amount_minor === 'number' && t.active !== false && (t.kind === undefined || t.kind === 'subscription') && (t.community_id === undefined || Number(t.community_id) === Number(cid));
    }).map(function (t) { return { id: t.id, title: t.title, amount_minor: t.amount_minor, period_months: t.period_months, one_time: Boolean(t.one_time) }; });
    return { status: tariffs.length ? 'ready' : 'not_configured', tariffs: tariffs };
  }
  // TelegramMiniAppLaunch::entry with a reserved host: the demo carries no real Telegram address.
  function admTelegramLink(slug, token) {
    return 'https://telegram.example.test/clubhub_demo?startapp=v1_' + btoa(JSON.stringify([slug, token])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // accessFor(state, cid) → AccessSettings (lib/types.ts:37): {community_id, mode, checklist (null when never configured),
  // catalogue (admission checklist items), entry_url, telegram_entry_url, admission_readiness, payment_readiness}.
  function accessFor(state, cid) {
    var c = communityById(cid);
    if (!c) return null;
    var s = admSettingsRow(state, c.id);
    return {
      community_id: c.id, mode: admMode(state, c.id), checklist: Array.isArray(s.checklist) ? s.checklist.slice() : null,
      catalogue: clone(ADM_CATALOGUE), entry_url: '/participant/entry/' + c.slug, telegram_entry_url: admTelegramLink(c.slug, null),
      admission_readiness: { platform_documents_ready: true, missing_platform_documents: [] },
      payment_readiness: admPaymentReadiness(state, c.id)
    };
  }

  /* ---------- cross-module reads (guarded; other modules are optional) ---------- */
  function admEvents(state, cid) { return typeof eventsFor === 'function' ? (eventsFor(state, cid) || []) : []; }
  function admUpcoming(state, cid) {
    var list = typeof upcomingEventsFor === 'function' ? (upcomingEventsFor(state, cid) || []) : admEvents(state, cid).filter(function (e) { return Date.parse(e.starts_at) > now(); });
    return list.filter(function (e) { return !e.deleted_at && Date.parse(e.starts_at) > now(); }).sort(function (a, b) { return Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id - b.id; });
  }
  function admPosts(state, cid) { return typeof feedPostsFor === 'function' ? (feedPostsFor(state, cid) || []) : []; }
  function admMaterials(state, cid) { return typeof materialsFor === 'function' ? (materialsFor(state, cid) || []) : []; }
  function admOffer(state, cid) { return typeof offerFor === 'function' ? offerFor(state, cid) : null; }
  function admPayments(state) { return typeof paymentsFor === 'function' ? (paymentsFor(state) || []) : []; }
  // CommunityEvent::participantData(canJoin: false) (Models/CommunityEvent.php:29-37).
  function admParticipantEvent(e) {
    var out = {};
    ['id', 'community_id', 'title', 'cover', 'tz', 'format', 'capacity', 'price_minor', 'currency', 'audience', 'preparation', 'agenda', 'going_day_reminder', 'going_hour_reminder', 'maybe_day_reminder'].forEach(function (k) { out[k] = e[k] === undefined ? null : e[k]; });
    out.starts_at = e.starts_at; out.location = null; out.stream_url = null;
    return out;
  }
  function admLatestPost(state, cid) {
    var best = null;
    admPosts(state, cid).forEach(function (p) { if (p && !p.hidden && Number(p.community_id || cid) === Number(cid) && (!best || p.id > best.id)) best = p; });
    return best ? clone(best) : null;
  }
  function admPublishedMaterials(state, cid) {
    return admMaterials(state, cid).filter(function (m) { return m && m.status === 'published' && (m.access === undefined || m.access === 'community') && !m.deleted_at; }).length;
  }

  /* ---------- PHP 8 loose comparison (==) of json_decode($json, true) values ----------
   * Arrays (lists and objects alike) are equal when they hold the same key/value pairs in any key order;
   * a null or bool side compares as booleans ([] == null), null == '' only for the empty string, numeric
   * strings compare numerically. Used by the has_unpublished_changes checks below. */
  function admPhpBool(v) {
    if (Array.isArray(v)) return v.length > 0;
    if (isPlainObject(v)) return Object.keys(v).length > 0;
    return Boolean(v) && v !== '0';
  }
  function admPhpNumeric(v) { return typeof v === 'number' || (typeof v === 'string' && /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/.test(v)); }
  function admPhpEqual(a, b) {
    if (a === undefined) a = null;
    if (b === undefined) b = null;
    if (a === null && typeof b === 'string') return b === '';
    if (b === null && typeof a === 'string') return a === '';
    if (a === null || b === null || typeof a === 'boolean' || typeof b === 'boolean') return admPhpBool(a) === admPhpBool(b);
    var ca = Array.isArray(a) || isPlainObject(a), cb = Array.isArray(b) || isPlainObject(b);
    if (ca || cb) {
      if (!ca || !cb) return false;
      var ka = Object.keys(a), kb = Object.keys(b);
      return ka.length === kb.length && ka.every(function (k) { return Object.prototype.hasOwnProperty.call(b, k) && admPhpEqual(a[k], b[k]); });
    }
    if (admPhpNumeric(a) && admPhpNumeric(b)) return Number(a) === Number(b);
    return String(a) === String(b);
  }

  /* ---------- welcome (Actions/CommunityWelcome.php) ---------- */
  // (int) $draft->video_object_id: the mock keeps the video descriptor ({id, …}) on the draft row; no video → 0.
  function admWelcomeVideoId(video) { var id = isPlainObject(video) ? Number(video.id) : 0; return isFinite(id) && id > 0 ? Math.floor(id) : 0; }
  // CommunityWelcome::hasUnpublishedChanges (CommunityWelcome.php:59-82): screens compared without `sections`
  // (published snapshots carry resolved sections) and with every non-welcome body normalised to ''.
  function admWelcomeComparable(screens) {
    return (Array.isArray(screens) ? screens : []).map(function (s) {
      var out = {};
      if (isPlainObject(s)) Object.keys(s).forEach(function (k) { if (k !== 'sections') out[k] = s[k]; });
      if (!isPlainObject(s) || s.type !== 'welcome') out.body = '';
      return out;
    });
  }
  // false while nothing is published (published_version_id null); otherwise screens, home blocks (the draft's
  // null → HOME_BLOCKS, the snapshot's missing → HOME_BLOCKS) and the video object id against the published version.
  function admWelcomeUnpublished(w) {
    var p = w.published;
    if (!isPlainObject(p) || p.version_id === null || p.version_id === undefined) return false;
    return !admPhpEqual(admWelcomeComparable(w.screens), admWelcomeComparable(p.screens))
      || !admPhpEqual(w.home_blocks || ADM_HOME_BLOCKS, p.home_blocks !== undefined && p.home_blocks !== null ? p.home_blocks : ADM_HOME_BLOCKS)
      || admWelcomeVideoId(w.video) !== (Number(p.video_object_id) || 0);
  }
  function admWelcomeData(state, cid) {
    var w = admWelcomeRow(state, cid);
    return {
      home_blocks: clone(w.home_blocks || ADM_HOME_BLOCKS),
      video: w.video ? clone(w.video) : null,
      revision: w.revision,
      screens: w.screens.map(function (s) { return { id: s.id, type: s.type, title: s.title, body: s.type === 'welcome' ? s.body : '' }; }),
      published_version_id: w.published ? w.published.version_id : null,
      has_unpublished_changes: admWelcomeUnpublished(w), // CommunityWelcome.php:50
      source: { positioning: admPositioningData(state, cid), branding: admBranding(state, cid), community: admCommunityBrief(state, cid) }
    };
  }
  // CommunityWelcome::resolve(): screen sections from positioning (CommunityWelcome.php:54-76).
  function admResolve(state, cid, screens) {
    var p = admPositioningData(state, cid);
    var rules = admCurrentRules(state, cid);
    return screens.map(function (s) {
      var keys = s.type === 'about' ? ['product_context', 'common_ground', 'transformation', 'jobs', 'audience', 'value', 'activities', 'business_model'] : s.type === 'culture' ? ['values', 'rules'] : [];
      var sections = [];
      keys.forEach(function (k) {
        if (k === 'rules' && rules && rules.file) { sections.push({ title: ADM_SECTION_LABELS[k], body: '', document: admLegalArray(rules) }); return; }
        var body = p[k] === undefined || p[k] === null ? (k === 'jobs' ? [] : '') : p[k];
        if (body !== '' && !(Array.isArray(body) && body.length === 0)) sections.push({ title: ADM_SECTION_LABELS[k], body: clone(body) });
      });
      return { id: s.id, type: s.type, title: s.title, body: s.body, sections: sections };
    });
  }
  // CommunityWelcome::preview() (CommunityWelcome.php:78-98): resolved screens + an author-side dashboard without participant identity.
  function admPreview(state, cid, screens, blocks) {
    var w = admWelcomeRow(state, cid);
    var community = admCommunityBrief(state, cid);
    var branding = admBranding(state, cid);
    var s = admSettingsRow(state, cid);
    var keys = Array.isArray(s.checklist) ? s.checklist : ADM_CATALOGUE.map(function (i) { return i.key; });
    var labels = {}; ADM_CATALOGUE.forEach(function (i) { labels[i.key] = i.label; });
    var resolved = admResolve(state, cid, screens || w.screens);
    var homeBlocks = clone(blocks || w.home_blocks || ADM_HOME_BLOCKS);
    var upcoming = admUpcoming(state, cid);
    var offer = admOffer(state, cid);
    var memberTotal = null;
    if (typeof memberCardsFor === 'function') { var cards = memberCardsFor(state, cid); if (Array.isArray(cards)) memberTotal = cards.length; }
    if (memberTotal === null && typeof dashboardFor === 'function') {
      // The participant module builds the same counters for its own dashboard; trust it only for this community.
      try { var base = dashboardFor(state, cid, { home_blocks: homeBlocks }); if (base && base.community && Number(base.community.id) === Number(cid) && typeof base.member_total === 'number') memberTotal = base.member_total; } catch (e) { memberTotal = null; }
    }
    if (memberTotal === null) memberTotal = memberIds(cid).length;
    var welcomeScreen = resolved.filter(function (x) { return x.type === 'welcome'; })[0];
    return {
      screens: resolved, community: community, branding: branding,
      video: w.video ? clone(w.video) : null,
      checklist: keys.map(function (k) { return { key: k, label: labels[k] }; }),
      dashboard: {
        home_blocks: homeBlocks, member_total: memberTotal, event_total: upcoming.length,
        offer_navigation: offer ? { title: offer.title, href: '/app/communities/' + cid + '/offers/' + offer.id } : null,
        community: community, branding: branding, access_mode: admMode(state, cid),
        welcome_greeting: welcomeScreen ? welcomeScreen.body : '',
        checklist: [], next_action: null, welcome_completed: false
      },
      today: { event: upcoming[0] ? admParticipantEvent(upcoming[0]) : null, person: null, post: admLatestPost(state, cid) }
    };
  }
  // publishedWelcomeBlocks(state, cid) → HomeBlocks {events, discussions, offer} of the PUBLISHED version,
  // or the server defaults (all true) when nothing was published (ParticipantAdmission.php:365).
  function publishedWelcomeBlocks(state, cid) {
    if (!communityById(cid)) return clone(ADM_HOME_BLOCKS);
    var w = admWelcomeRow(state, Number(cid));
    return clone(w.published && isPlainObject(w.published.home_blocks) ? w.published.home_blocks : ADM_HOME_BLOCKS);
  }
  // admPublishedWelcome(state, cid) → {home_blocks, screens} of the PUBLISHED welcome version, or null when nothing was
  // published (ParticipantAdmission.php:351-359 reads the greeting from the published snapshot's welcome screen).
  function admPublishedWelcome(state, cid) {
    if (!communityById(cid)) return null;
    var w = admWelcomeRow(state, Number(cid));
    if (!isPlainObject(w.published)) return null;
    return { home_blocks: clone(isPlainObject(w.published.home_blocks) ? w.published.home_blocks : ADM_HOME_BLOCKS), screens: clone(Array.isArray(w.published.screens) ? w.published.screens : []) };
  }
  function admValidateBlocks(body, errors) {
    if (!admHas(body, 'home_blocks')) return null;
    var b = body.home_blocks;
    var keys = Object.keys(ADM_HOME_BLOCKS);
    if (!isPlainObject(b) || !admOnlyKeys(b, keys)) { admErr(errors, 'home_blocks', 'array'); return null; }
    if (!keys.every(function (k) { return admHas(b, k); })) { admErr(errors, 'home_blocks', 'required_array_keys', keys.join(', ')); return null; }
    keys.forEach(function (k) { if (b[k] !== true && b[k] !== false) admErr(errors, 'home_blocks.' + k, 'boolean'); }); // boolean:strict
    return admFailed(errors) ? null : { events: b.events, discussions: b.discussions, offer: b.offer };
  }
  // CommunityWelcomeController::screens() (CommunityWelcomeController.php:18-39). Raw body: empty strings allowed.
  function admValidateScreens(raw, errors) {
    if (!admHas(raw, 'screens')) return null;
    var list = raw.screens;
    if (!Array.isArray(list) && !isPlainObject(list)) { admErr(errors, 'screens', 'array'); return null; }
    var items = Array.isArray(list) ? list : Object.keys(list).map(function (k) { return list[k]; });
    if (items.length > 32) { admErr(errors, 'screens', 'max.array', 32); return null; }
    var seen = {};
    items.forEach(function (s, i) {
      var k = 'screens.' + i;
      if (!isPlainObject(s)) { admErr(errors, k, s === null || s === undefined ? 'required' : 'array'); return; }
      if (!admOnlyKeys(s, ['id', 'type', 'title', 'body'])) { admErr(errors, k, 'array'); return; }
      var id = typeof s.id === 'string' ? s.id.trim() : s.id;
      if (!id) admErr(errors, k + '.id', 'required');
      else if (typeof id !== 'string' || !ADM_UUID.test(id)) admErr(errors, k + '.id', 'uuid');
      else if (seen[id.toLowerCase()]) admErr(errors, k + '.id', 'distinct'); else seen[id.toLowerCase()] = true;
      if (['welcome', 'about', 'culture', 'first_steps'].indexOf(s.type) < 0) admErr(errors, k + '.type', s.type ? 'in' : 'required');
      ['title', 'body'].forEach(function (f) {
        if (!admHas(s, f)) { admErr(errors, k + '.' + f, 'present'); return; }
        var v = s[f] === null ? '' : s[f];
        if (typeof v === 'string') v = v.trim();
        admCheckText(errors, k + '.' + f, v, f === 'title' ? 120 : 10000, null);
      });
    });
    if (admFailed(errors)) return null;
    var out = items.map(function (s) { return { id: s.id.trim(), type: s.type, title: String(s.title === null ? '' : s.title).trim(), body: String(s.body === null ? '' : s.body).trim() }; });
    out.forEach(function (s, i) { if (s.type !== 'welcome' && s.body !== '') admErrText(errors, 'screens.' + i + '.body', ADM_TEXT.welcomeScreen); });
    return admFailed(errors) ? null : out;
  }
  function admRevision(body, errors) {
    var r = body.revision;
    if (r === undefined || r === null || r === '') return admErr(errors, 'revision', 'required'), null;
    if (!admIntLike(r)) return admErr(errors, 'revision', 'integer'), null;
    var n = Number(r);
    if (n < 0) return admErr(errors, 'revision', 'min.numeric', 0), null;
    if (n > 2147483646) return admErr(errors, 'revision', 'max.numeric', 2147483646), null;
    return n;
  }

  /* ---------- storefront (Actions/ClubStorefront.php, ClubStorefrontController.php) ---------- */
  // Internal image references: {logo: <logo url>, portrait: <uuid>} (the server stores object paths).
  function admImages(state, cid) {
    var out = {};
    var logo = brandingFor(state, cid).logo_url;
    if (logo) out.logo = logo;
    var pub = admPublicationRaw(state, cid);
    if (pub && typeof pub.portrait === 'string' && ADM_UUID.test(pub.portrait)) out.portrait = pub.portrait;
    return out;
  }
  function admPresentation(state, cid) {
    var b = brandingFor(state, cid);
    return { accent_color: b.accent_color, accent_color_end: b.accent_color_end, accent_gradient_angle: b.accent_gradient_angle, custom_colors_enabled: b.custom_colors_enabled, telegram_entry_url: null };
  }
  // ClubStorefront::seed() (ClubStorefront.php:23-42): shared fields always come from the community.
  function admSeedDraft(state, cid) {
    var s = admSettingsRow(state, cid);
    var b = brandingFor(state, cid);
    var raw = admPublicationRaw(state, cid);
    var legacy = raw && raw.published ? raw : {};
    var images = admImages(state, cid);
    var positioning = {};
    Object.keys(s.positioning).forEach(function (k) { if (ADM_SF_POSITIONING.indexOf(k) >= 0 && typeof s.positioning[k] === 'string') positioning[k] = s.positioning[k]; });
    var facts = {};
    ADM_FACTS.forEach(function (k) { var v = legacy.facts && legacy.facts[k]; if (admIsInt(v) && v >= 0 && v <= ADM_FACT_MAX) facts[k] = v; });
    return {
      name: admName(state, cid), welcome_text: b.welcome_text || '', positioning: positioning, hero_slides: [],
      show_logo: Boolean(b.custom_logo_enabled && images.logo), show_portrait: Boolean(legacy.portrait && images.portrait),
      show_participants: Boolean(legacy.show_totals), show_materials: Boolean(legacy.show_totals),
      author_name: legacy.name || '', biography: legacy.biography || '', facts: facts
    };
  }
  function admLayout(draft) {
    var out = {};
    ['hero_slides', 'hero_cards', 'show_logo', 'show_portrait', 'show_participants', 'show_materials', 'visibility'].forEach(function (k) { if (draft && draft[k] !== undefined) out[k] = clone(draft[k]); });
    return out;
  }
  function admWithCommunity(state, cid, layout) {
    var base = admSeedDraft(state, cid);
    var l = admLayout(layout || {});
    Object.keys(l).forEach(function (k) { base[k] = l[k]; });
    return base;
  }
  function admReviewToken(state, cid, version, draft, images) {
    return admHash(JSON.stringify([Number(cid), version, draft, images, admPresentation(state, cid)]), 64);
  }
  function admMetrics(state, cid, participants, materials) {
    var out = {};
    if (participants) out.participants = memberIds(cid).length;
    if (materials) out.materials = admPublishedMaterials(state, cid);
    return out;
  }
  // ClubStorefront::publication() (ClubStorefront.php:108-118): the stored snapshot while its publisher is still the
  // (unblocked) author — in the demo only user 12 — else null (same rule as publishedStorefront below).
  function admStorefrontPublication(state, cid) {
    var pub = admStorefrontRow(state, cid).publication;
    return isPlainObject(pub) && isPlainObject(pub.draft) && pub.publisher === CURRENT_USER_ID ? pub : null;
  }
  // ClubStorefront::publishedImages() (ClubStorefront.php:178-185): the CURRENT logo while the snapshot shows it and
  // custom logos are on; the portrait only while it is still the one the snapshot stored.
  function admPublishedImages(state, cid, snapshot) {
    var current = admImages(state, cid);
    var d = snapshot.draft || {};
    var vis = isPlainObject(d.visibility) ? d.visibility : {};
    var authorShown = vis.author === undefined || vis.author === null ? true : admPhpBool(vis.author); // ['author'] ?? true
    var out = {};
    if (admPhpBool(d.show_logo) && brandingFor(state, cid).custom_logo_enabled && current.logo) out.logo = current.logo;
    if (admPhpBool(d.show_portrait) && authorShown && current.portrait && isPlainObject(snapshot.images) && snapshot.images.portrait === current.portrait) out.portrait = current.portrait;
    return out;
  }
  // $shown in ClubStorefront::hasUnpublishedChanges(): layout() of the snapshot draft with visibility + all-true defaults.
  function admStorefrontShown(snapshot) {
    var shown = admLayout(snapshot.draft);
    var vis = isPlainObject(snapshot.draft.visibility) ? clone(snapshot.draft.visibility) : {};
    ADM_VISIBILITY.forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(vis, k)) vis[k] = true; });
    shown.visibility = vis;
    return shown;
  }
  // ClubStorefront::hasUnpublishedChanges (ClubStorefront.php:66-78, snapshot() :80-87): false without a publication; otherwise the
  // saved draft (as snapshot() would store it: empty slides dropped) against the publication, compared loosely.
  function admStorefrontUnpublished(state, cid, draft, images) {
    var publication = admStorefrontPublication(state, cid);
    if (!publication) return false;
    var current = admSnapshot(draft, images);
    return !admPhpEqual(admStorefrontShown(current), admStorefrontShown(publication))
      || !admPhpEqual(admPublishedImages(state, cid, current), admPublishedImages(state, cid, publication));
  }
  function admStorefrontState(state, cid) {
    var row = admStorefrontRow(state, cid);
    var draft = admWithCommunity(state, cid, row.draft);
    var images = admImages(state, cid);
    var p = admPresentation(state, cid);
    var b = brandingFor(state, cid);
    return {
      version: row.version, review_token: admReviewToken(state, cid, row.version, draft, images), draft: draft,
      published: admStorefrontPublication(state, cid) !== null, // ClubStorefrontController.php:44
      has_unpublished_changes: admStorefrontUnpublished(state, cid, draft, images), // ClubStorefrontController.php:45
      access_mode: admMode(state, cid), slug: communityById(cid).slug,
      accent_color: p.accent_color, accent_color_end: p.accent_color_end, accent_gradient_angle: p.accent_gradient_angle, custom_colors_enabled: p.custom_colors_enabled, telegram_entry_url: null,
      preview_assets: { logo_url: b.custom_logo_enabled && images.logo ? images.logo : null, portrait_url: images.portrait ? AVATAR : null, metrics: admMetrics(state, cid, true, true) }
    };
  }
  // ClubStorefront::snapshot() (ClubStorefront.php:60-67).
  function admSnapshot(draft, images) {
    var d = clone(draft);
    d.hero_slides = (d.hero_slides || []).filter(function (s) { return String(s.title || '').trim() !== '' || String(s.body || '').trim() !== ''; });
    var keep = { logo: d.show_logo, portrait: d.show_portrait && (!d.visibility || d.visibility.author !== false) };
    var imgs = {};
    Object.keys(images).forEach(function (k) { if (keep[k]) imgs[k] = images[k]; });
    return { draft: d, publisher: CURRENT_USER_ID, images: imgs };
  }
  // ClubStorefront::project() (ClubStorefront.php:181-204) with data: media in place of /api image routes.
  function admProject(state, cid, snapshot) {
    var row = admStorefrontRow(state, cid);
    var draft = admWithCommunity(state, cid, snapshot.draft);
    var vis = clone(draft.visibility || {});
    ADM_VISIBILITY.forEach(function (k) { if (vis[k] === undefined) vis[k] = true; });
    var current = admImages(state, cid);
    var custom = brandingFor(state, cid).custom_logo_enabled;
    var logo = snapshot.draft.show_logo && custom ? current.logo || null : null;
    var portrait = snapshot.draft.show_portrait && !(snapshot.draft.visibility && snapshot.draft.visibility.author === false) && current.portrait && snapshot.images && snapshot.images.portrait === current.portrait ? AVATAR : null;
    var positioning = clone(draft.positioning);
    ADM_ABOUT_FIELDS.forEach(function (f) { if (!vis.about || !vis[f]) delete positioning[f]; });
    if (!vis.about) delete positioning.activities;
    var out = { name: draft.name, welcome_text: draft.welcome_text, positioning: positioning, hero_slides: clone(draft.hero_slides) };
    if (draft.hero_cards !== undefined && draft.hero_cards !== null) {
      out.hero_cards = draft.hero_cards.map(function (c) {
        var bg = c.background ? row.assets[c.background] : null, av = c.avatar ? row.assets[c.avatar] : null;
        return { title: c.title, body: c.body, background_url: c.background ? ((bg && bg.url) || DEMO_IMAGE) : null, avatar_url: c.avatar ? ((av && av.url) || AVATAR) : null };
      });
    }
    var p = admPresentation(state, cid);
    out.visibility = vis;
    out.access_mode = admMode(state, cid);
    out.accent_color = p.accent_color; out.accent_color_end = p.accent_color_end; out.accent_gradient_angle = p.accent_gradient_angle; out.custom_colors_enabled = p.custom_colors_enabled; out.telegram_entry_url = null;
    out.logo_url = logo;
    var facts = {};
    if (vis.metrics) Object.keys(draft.facts || {}).forEach(function (k) { if (draft.facts[k] !== null) facts[k] = draft.facts[k]; });
    out.public_storefront = { name: vis.author ? draft.author_name : '', biography: vis.author ? draft.biography : '', facts: facts, metrics: admMetrics(state, cid, vis.metrics && draft.show_participants, vis.metrics && draft.show_materials) };
    if (portrait) out.public_storefront.portrait_url = portrait;
    return out;
  }
  // publishedStorefront(state, cid) → StorefrontProjection (lib/storefront.ts:15-20) of the published snapshot
  // (shared texts are live community data, layout is from the snapshot), or null when never published.
  function publishedStorefront(state, cid) {
    if (!communityById(cid)) return null;
    var row = admStorefrontRow(state, Number(cid));
    if (!row.publication || row.publication.publisher !== CURRENT_USER_ID) return null;
    return admProject(state, Number(cid), row.publication);
  }
  // PHP array normalisation + loose (!=) comparison for the shared-field conflict check (ClubStorefrontController.php:164-173).
  function admNorm(v) {
    if (Array.isArray(v) || isPlainObject(v)) {
      var o = {};
      Object.keys(v).forEach(function (k) { var x = admNorm(v[k]); if (x !== '') o[k] = x; });
      return o;
    }
    return typeof v === 'string' ? v.trim() : v;
  }
  function admLoose(a, b) {
    if (isPlainObject(a) && isPlainObject(b)) {
      var ka = Object.keys(a), kb = Object.keys(b);
      return ka.length === kb.length && ka.every(function (k) { return admHas(b, k) && admLoose(a[k], b[k]); });
    }
    if (isPlainObject(a) || isPlainObject(b)) return false;
    var empty = function (x) { return x === null || x === undefined || x === '' || x === false; };
    if (empty(a) && empty(b)) return true;
    if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b) && String(a).trim() !== '' && String(b).trim() !== '';
    return a === b;
  }
  function admValidateDraft(d, errors, assets) {
    var allowed = ['name', 'welcome_text', 'positioning', 'hero_slides', 'hero_cards', 'show_logo', 'show_portrait', 'show_participants', 'show_materials', 'author_name', 'biography', 'facts', 'visibility'];
    if (d === undefined || d === null) return admErr(errors, 'draft', 'required');
    if (!isPlainObject(d) || !admOnlyKeys(d, allowed)) return admErr(errors, 'draft', 'array');
    if (d.name === undefined || d.name === null) admErr(errors, 'draft.name', 'required'); else admCheckText(errors, 'draft.name', d.name, 160, 'storefront');
    [['welcome_text', 10000], ['author_name', 100], ['biography', 2000]].forEach(function (f) {
      var k = 'draft.' + f[0];
      if (!admHas(d, f[0])) admErr(errors, k, 'present'); else if (d[f[0]] !== null) admCheckText(errors, k, d[f[0]], f[1], 'storefront');
    });
    if (!admHas(d, 'positioning')) admErr(errors, 'draft.positioning', 'present');
    else if (!(isPlainObject(d.positioning) || (Array.isArray(d.positioning) && d.positioning.length === 0)) || !admOnlyKeys(Array.isArray(d.positioning) ? {} : d.positioning, ADM_SF_POSITIONING)) admErr(errors, 'draft.positioning', 'array');
    else Object.keys(d.positioning).forEach(function (k) { if (d.positioning[k] !== null) admCheckText(errors, 'draft.positioning.' + k, d.positioning[k], 10000, 'storefront'); });
    if (!admHas(d, 'hero_slides')) admErr(errors, 'draft.hero_slides', 'present');
    else if (!Array.isArray(d.hero_slides)) admErr(errors, 'draft.hero_slides', d.hero_slides === null ? 'array' : 'list');
    else if (d.hero_slides.length > 3) admErr(errors, 'draft.hero_slides', 'max.array', 3);
    else d.hero_slides.forEach(function (s, i) {
      var k = 'draft.hero_slides.' + i;
      if (!isPlainObject(s) || !admOnlyKeys(s, ['title', 'body'])) return admErr(errors, k, 'array');
      if (!admHas(s, 'title') || !admHas(s, 'body')) return admErr(errors, k, 'required_array_keys', 'title, body');
      if (s.title !== null) admCheckText(errors, k + '.title', s.title, 160, 'storefront');
      if (s.body !== null) admCheckText(errors, k + '.body', s.body, 2000, 'storefront');
    });
    if (admHas(d, 'hero_cards')) {
      if (!Array.isArray(d.hero_cards)) admErr(errors, 'draft.hero_cards', d.hero_cards === null ? 'array' : 'list');
      else if (d.hero_cards.length < 1) admErr(errors, 'draft.hero_cards', 'min.array', 1);
      else if (d.hero_cards.length > 5) admErr(errors, 'draft.hero_cards', 'max.array', 5);
      else d.hero_cards.forEach(function (c, i) {
        var k = 'draft.hero_cards.' + i;
        if (!isPlainObject(c) || !admOnlyKeys(c, ['title', 'body', 'background', 'avatar'])) return admErr(errors, k, 'array');
        if (!admHas(c, 'title') || !admHas(c, 'body')) return admErr(errors, k, 'required_array_keys', 'title, body');
        if (c.title !== null) admCheckText(errors, k + '.title', c.title, 160, 'storefront');
        if (c.body !== null) admCheckText(errors, k + '.body', c.body, 10000, 'storefront');
        ['background', 'avatar'].forEach(function (kind) {
          var v = c[kind];
          if (v === undefined || v === null) return;
          if (typeof v !== 'string' || !ADM_UUID.test(v)) admErr(errors, k + '.' + kind, 'uuid');
          else if (!assets[v] || assets[v].kind !== kind) admErrText(errors, k + '.' + kind, ADM_TEXT.cardImage); // ClubStorefrontController.php:112-116
        });
      });
    }
    ['show_logo', 'show_portrait', 'show_participants', 'show_materials'].forEach(function (k) {
      if (d[k] === undefined || d[k] === null) admErr(errors, 'draft.' + k, 'required'); else if (!admBool(d[k])) admErr(errors, 'draft.' + k, 'boolean');
    });
    if (!admHas(d, 'facts')) admErr(errors, 'draft.facts', 'present');
    else if (!(isPlainObject(d.facts) || (Array.isArray(d.facts) && d.facts.length === 0)) || !admOnlyKeys(Array.isArray(d.facts) ? {} : d.facts, ADM_FACTS)) admErr(errors, 'draft.facts', 'array');
    else Object.keys(d.facts).forEach(function (k) { if (d.facts[k] !== null) admCheckInt(errors, 'draft.facts.' + k, d.facts[k], 0, ADM_FACT_MAX, true); });
    if (admHas(d, 'visibility')) {
      if (!isPlainObject(d.visibility) && !(Array.isArray(d.visibility) && d.visibility.length === 0)) admErr(errors, 'draft.visibility', 'array');
      else if (!admOnlyKeys(Array.isArray(d.visibility) ? {} : d.visibility, ADM_VISIBILITY)) admErr(errors, 'draft.visibility', 'array');
      else Object.keys(d.visibility).forEach(function (k) { if (d.visibility[k] !== true && d.visibility[k] !== false) admErr(errors, 'draft.visibility.' + k, 'boolean'); });
    }
    return !admFailed(errors);
  }
  // ClubStorefrontController::write() (ClubStorefrontController.php:150-195). draft === null means publish.
  function admStorefrontWrite(ctx, cid, version, token, draft) {
    var state = ctx.state;
    var row = admStorefrontRow(state, cid);
    if (row.version !== version) return fail(409, '');
    var reviewed = admWithCommunity(state, cid, row.draft);
    var images = admImages(state, cid);
    if (admReviewToken(state, cid, row.version, reviewed, images) !== token) return fail(409, '');
    var publication = row.publication || null;
    if (draft !== null) {
      for (var i = 0; i < ADM_SHARED.length; i++) {
        var key = ADM_SHARED[i];
        if (!admLoose(admNorm(draft[key]), admNorm(reviewed[key]))) return fail(409, ADM_TEXT.shared);
      }
      if ((draft.hero_cards === undefined || draft.hero_cards === null) && reviewed.hero_cards) draft.hero_cards = clone(reviewed.hero_cards);
      if (draft.visibility !== undefined || reviewed.visibility !== undefined) {
        var merged = clone(isPlainObject(draft.visibility) ? draft.visibility : {});
        var old = isPlainObject(reviewed.visibility) ? reviewed.visibility : {};
        Object.keys(old).forEach(function (k) { if (merged[k] === undefined) merged[k] = old[k]; });
        draft.visibility = merged;
      }
    } else {
      draft = reviewed;
      var published = clone(images);
      if (!brandingFor(state, cid).custom_logo_enabled) delete published.logo;
      publication = admSnapshot(draft, published);
    }
    row.version = version + 1;
    row.draft = admLayout(admWithCommunity(state, cid, draft));
    row.publication = publication;
    ctx.save();
    return ok(admStorefrontState(state, cid));
  }

  /* ---------- analytics and preparation (CommunityAnalyticsController.php:62-130) ---------- */
  function admLaunch(state, cid) {
    var prep = admPrepRow(state, cid);
    var kinds = {};
    admLegalRow(state, cid).versions.forEach(function (v) { kinds[v.kind] = true; });
    return {
      positioning: admPositioningComplete(state, cid),
      branding: Boolean(prep.branding_saved),
      documents: Boolean(kinds.terms && kinds.privacy) && admCurrentRules(state, cid) !== null,
      access: Boolean(prep.access_configured),
      publication: admPosts(state, cid).some(function (p) { return p && !p.hidden; }),
      material: admMaterials(state, cid).some(function (m) { return m && m.status === 'published' && !m.deleted_at; }),
      event: admEvents(state, cid).some(function (e) { return e && !e.deleted_at; })
    };
  }
  // Unique current members with succeeded+completed, non-revoked payments captured before now (paidMembers, :108-113).
  // Only the demo user's own payments exist in the synthetic data set, so the count is 0 or 1.
  function admPaidMembers(state, cid, fromMs, toMs) {
    if (!isMember(cid, CURRENT_USER_ID)) return 0;
    var hit = admPayments(state).some(function (p) {
      if (!p || p.status !== 'succeeded' || p.fulfillment_status !== 'completed' || p.access_revoked_at) return false;
      if (p.community_id !== undefined && p.community_id !== null ? Number(p.community_id) !== Number(cid) : Number(cid) !== 1) return false;
      var at = Date.parse(p.captured_at || p.created_at);
      if (!isFinite(at) || at > now()) return false;
      return (fromMs === null || at >= fromMs) && (toMs === null || at < toMs);
    });
    return hit ? 1 : 0;
  }
  function admAnalytics(state, cid) {
    var prep = admPrepRow(state, cid);
    var members = memberIds(cid);
    // CommunityAnalyticsController.php:57-60,101 — non-removed memberships; the same population as the CRM «Все»
    // total of 30-people (review-checks.mjs:171-179 compares them).
    var total = typeof pplRosterTotal === 'function' ? Number(pplRosterTotal(state, cid)) || 0 : members.length;
    var a = prep.activity || {};
    var calculated = now() - 35 * 60000;
    var cutoff = calculated - 60000;
    var clampTo = function (n, max) { return Math.max(0, Math.min(max, Math.floor(admNum(n)))); };
    // posts7: posts by current members created in [cutoff - 7 days, cutoff) — derived from the feed module.
    var recent = admPosts(state, cid).filter(function (p) {
      var at = Date.parse(p && p.created_at);
      return p && isFinite(at) && at >= cutoff - 7 * DAY && at < cutoff && p.author && members.indexOf(Number(p.author.id)) >= 0;
    });
    var authors = {}; recent.forEach(function (p) { authors[p.author.id] = true; });
    var active7 = clampTo(Math.max(admNum(a.active7), Object.keys(authors).length), total);
    var entered = clampTo(a.entered, total);
    var rsvp = clampTo(a.rsvp, total);
    var counts = {
      entered: entered, activated: clampTo(a.activated, entered), engaged: clampTo(a.engaged, active7),
      rsvp: rsvp, attended: clampTo(a.attended, rsvp), offer: clampTo(a.offer, total), paid: admPaidMembers(state, cid, null, null)
    };
    var funnel = ['entered', 'activated', 'engaged', 'rsvp', 'attended', 'offer', 'paid'].map(function (k) { return { key: k, count: counts[k], status: 'measured' }; });
    var qualification = null;
    if (prep.qualification) {
      var q = prep.qualification;
      var start = Date.parse(q.starts_at), end = start + 14 * DAY;
      var snap = prep.snapshot && prep.snapshot.starts_at === q.starts_at ? prep.snapshot : null;
      var paying = admPaidMembers(state, cid, start, end);
      qualification = {
        starts_at: admIso(start), ends_at: admIso(end),
        goals: { paying: q.goals.paying, resolved: q.goals.resolved, events: q.goals.events },
        actual: { paying: paying, resolved: snap ? snap.resolved : null, events: snap ? snap.events : null },
        invited_core: q.invited_core, conversion: q.invited_core > 0 ? paying / q.invited_core : null,
        conversion_provenance: 'Unique current paid members captured in the 14-day interval / author-entered invited_core; zero denominator is unavailable.'
      };
    }
    return {
      launch: admLaunch(state, cid),
      admission_readiness: { platform_documents_ready: true, missing_platform_documents: [] },
      calculated_at: admIso(calculated), cutoff: admIso(cutoff), stale: false, calculation_status: 'ready',
      members: { total: total, active: typeof pplActiveTotal === 'function' ? Number(pplActiveTotal(state, cid)) || 0 : total, active7: active7 },
      weekly: { posts: recent.length, rsvp: Math.max(0, Math.floor(admNum(a.rsvp7))), matches: Math.max(0, Math.floor(admNum(a.matches7))) },
      funnel: funnel, qualification: qualification,
      policy: {
        windows: 'Rolling UTC 7/30 days: inclusive start, exclusive calculation cutoff.',
        active7: 'Current members with at least one useful action in 7 days; not an access or payment measure.',
        activation: 'Completed profile plus another useful action before cutoff.',
        funnel: 'Independent populations among current members, not sequential conversion. Engagement: 2+ useful actions in 7 days.',
        matches: 'Distinct canonical mutual pairs evidenced by the journal in 7 days, with both participants current at calculation; unilateral decisions are excluded from all activity.',
        held_events: 'Events starting in the configured 14-day period, before cutoff, with a true participant attendance journal mark before cutoff.',
        resolved: 'Thanks outcomes confirmed on the current revision by both the request owner and helper; the second confirmation must fall in the configured 14-day period before cutoff.',
        paid: 'Live unique current participants with succeeded, completed, non-revoked payments captured before the request. Qualification additionally uses the configured inclusive start and exclusive end; manual access is not payment.'
      }
    };
  }

  /* ---------- invitations and applications (CommunityAccessController.php:33-131) ---------- */
  function admInvitationMeta(inv) {
    return { id: inv.id, community_id: inv.community_id, created_at: inv.created_at, expires_at: inv.expires_at, use_limit: inv.use_limit, use_count: inv.use_count, revoked_at: inv.revoked_at };
  }
  function admApplicationRow(a) {
    return { id: a.id, user_id: a.user_id, goal: a.goal || null, decision: a.decision, profile: a.profile ? clone(a.profile) : null, answers: clone(a.answers || []) };
  }
  function admPage(query) { var p = Number(query.get('page')); return p >= 1 && Math.floor(p) === p ? p : 1; }

  /* =====================================================================
   * Handlers
   * ===================================================================== */

  /* ----- settings, enter, positioning, competencies, author card, branding, logo (§3.12) ----- */
  on('GET', '/admin/communities/:cid/settings', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    return ok(settingsFor(ctx.state, admCid(ctx)));
  });
  on('POST', '/admin/communities/:cid/enter', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    return ok(admCommunityBrief(ctx.state, admCid(ctx))); // CommunitySettingsController.php:59
  });
  on('PUT', '/admin/communities/:cid/positioning', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, body = admInput(ctx.body || {}), errors = {};
    // CommunitySettingsController.php:63-73 rules.
    if (admHas(body, 'name')) { if (body.name === null) admErr(errors, 'name', 'required'); else admCheckText(errors, 'name', body.name, 160, 'html'); }
    ['welcome_text'].concat(ADM_TEXT_KEYS).forEach(function (k) { if (admHas(body, k) && body[k] !== null) admCheckText(errors, k, body[k], 10000, 'html'); });
    if (admHas(body, 'jobs')) {
      if (!Array.isArray(body.jobs) && !isPlainObject(body.jobs)) admErr(errors, 'jobs', 'array');
      else {
        var jobKeys = Object.keys(body.jobs);
        if (jobKeys.length > 30) admErr(errors, 'jobs', 'max.array', 30);
        else jobKeys.forEach(function (k) { var v = body.jobs[k]; if (v === null || v === undefined) admErr(errors, 'jobs.' + k, 'required'); else admCheckText(errors, 'jobs.' + k, v, 200, 'html'); });
      }
    }
    if (admFailed(errors)) return invalid(errors);
    // CommunitySetup::positioning() (Actions/CommunitySetup.php:62-82).
    var s = admSettingsRow(state, cid);
    var current = admCurrentRules(state, cid);
    if (admHas(body, 'rules') && !(current && current.file)) admPublishLegal(state, cid, 'rules', body.rules === null ? '' : body.rules);
    if (admHas(body, 'welcome_text')) s.branding.welcome_text = body.welcome_text === null ? '' : body.welcome_text;
    if (typeof body.name === 'string') { s.name = body.name.trim(); s.branding.name = s.name; }
    Object.keys(body).forEach(function (k) {
      if (ADM_TEXT_KEYS.indexOf(k) >= 0 && k !== 'rules') s.positioning[k] = body[k];
      if (k === 'jobs') s.positioning.jobs = Array.isArray(body.jobs) ? body.jobs.slice() : Object.keys(body.jobs).map(function (x) { return body.jobs[x]; });
    });
    ctx.save();
    return ok({ name: admName(state, cid), branding: admBranding(state, cid), positioning: admPositioningData(state, cid), positioning_complete: admPositioningComplete(state, cid), legal_versions: admLegalList(state, cid) });
  });
  on('PUT', '/admin/communities/:cid/competencies', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), raw = ctx.body || {}, errors = {};
    if (Object.keys(raw).some(function (k) { return k !== 'competency_suggestions'; })) return invalid({ competency_suggestions: [ADM_TEXT.onlyCompetencies] }); // :79-81
    var list = admInput(raw).competency_suggestions;
    if (!admHas(raw, 'competency_suggestions')) admErr(errors, 'competency_suggestions', 'present');
    else if (!Array.isArray(list)) admErr(errors, 'competency_suggestions', list === null || isPlainObject(list) ? 'list' : 'array');
    else if (list.length > 100) admErr(errors, 'competency_suggestions', 'max.array', 100);
    else list.forEach(function (v, i) {
      var k = 'competency_suggestions.' + i;
      if (v === null || v === undefined) return admErr(errors, k, 'required');
      if (admCheckText(errors, k, v, 60, 'html') && /[\x00-\x1F\x7F]/.test(v)) admErrText(errors, k, ADM_TEXT.oneLine);
    });
    if (admFailed(errors)) return invalid(errors);
    var seen = {}, unique = [];
    list.forEach(function (tag) { var key = tag.toLocaleLowerCase('ru'); if (!seen[key]) { seen[key] = true; unique.push(tag); } });
    admSettingsRow(ctx.state, cid).competency_suggestions = unique;
    ctx.save();
    return ok({ competency_suggestions: unique.slice() });
  });
  function admAuthorCardHandler(ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, raw = ctx.body || {}, body, errors = {};
    var photo = null;
    if (ctx.method === 'POST') { // CommunitySettingsController.php:119-124
      if (raw.card === undefined || raw.card === null || raw.card === '') admErr(errors, 'card', 'required');
      else if (typeof raw.card !== 'string') admErr(errors, 'card', 'string');
      else if (raw.card.length > 100000) admErr(errors, 'card', 'max.string', 100000);
      if (!admIsFile(raw.photo)) admErr(errors, 'photo', raw.photo === undefined ? 'required' : 'file');
      else if (raw.photo.size > 15360 * 1024) admErr(errors, 'photo', 'max.file', 15360);
      var decoded = null;
      if (!errors.card) { try { decoded = JSON.parse(raw.card); } catch (e) { admErr(errors, 'card', 'json'); } }
      if (admFailed(errors)) return invalid(errors);
      if (!admOnlyKeys(decoded, ['biography', 'credentials', 'storefront'])) return fail(422, '');
      body = decoded; photo = raw.photo;
    } else {
      body = admInput(raw);
    }
    if (Object.keys(body).some(function (k) { return ['biography', 'credentials', 'storefront', 'photo'].indexOf(k) < 0; })) return invalid({ author_card: [ADM_TEXT.onlyFields] });
    ['biography', 'credentials'].forEach(function (k) { if (!admHas(body, k)) admErr(errors, k, 'present'); else if (body[k] !== null) admCheckText(errors, k, body[k], 10000, 'html'); });
    var sf = body.storefront;
    if (admHas(body, 'storefront')) {
      if (!admOnlyKeys(sf, ['published', 'show_totals', 'name', 'biography', 'facts', 'remove_portrait'])) admErr(errors, 'storefront', 'array');
      else {
        if (admHas(sf, 'remove_portrait') && !admBool(sf.remove_portrait)) admErr(errors, 'storefront.remove_portrait', 'boolean');
        ['published', 'show_totals'].forEach(function (k) { if (sf[k] === undefined || sf[k] === null) admErr(errors, 'storefront.' + k, 'required_with', 'storefront'); else if (!admBool(sf[k])) admErr(errors, 'storefront.' + k, 'boolean'); });
        if (sf.name !== undefined && sf.name !== null) admCheckText(errors, 'storefront.name', sf.name, 100, 'html');
        if (sf.biography !== undefined && sf.biography !== null) admCheckText(errors, 'storefront.biography', sf.biography, 2000, 'html');
        if (admHas(sf, 'facts')) {
          if (!admOnlyKeys(sf.facts, ADM_FACTS) && !(Array.isArray(sf.facts) && sf.facts.length === 0)) admErr(errors, 'storefront.facts', 'array');
          else if (isPlainObject(sf.facts)) Object.keys(sf.facts).forEach(function (k) { if (sf.facts[k] !== null) admCheckInt(errors, 'storefront.facts.' + k, sf.facts[k], 0, ADM_FACT_MAX, true); });
        }
      }
    }
    if (admFailed(errors)) return invalid(errors);
    ['biography', 'credentials'].forEach(function (k) { if (admCtrl(body[k])) admErrText(errors, k, ADM_TEXT.control); }); // :140-144
    if (sf) ['name', 'biography'].forEach(function (k) { if (admCtrl(sf[k])) admErrText(errors, 'storefront.' + k, ADM_TEXT.control); });
    if (admFailed(errors)) return invalid(errors);
    var card = { user_id: CURRENT_USER_ID, biography: String(body.biography || '').trim(), credentials: String(body.credentials || '').trim() };
    var removePortrait = Boolean(sf && admTruthy(sf.remove_portrait));
    if (sf) {
      card.storefront = { published: admTruthy(sf.published), show_totals: admTruthy(sf.show_totals), name: String(sf.name || '').trim(), biography: String(sf.biography || '').trim() };
      if (isPlainObject(sf.facts)) Object.keys(sf.facts).forEach(function (k) { if (sf.facts[k] !== null) { card.storefront.facts = card.storefront.facts || {}; card.storefront.facts[k] = sf.facts[k]; } });
    }
    if (photo) {
      if (!(ctx.method === 'POST' && card.storefront && !removePortrait)) return fail(422, ''); // :168-171
      var okType = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].indexOf(photo.type) >= 0 || (!photo.type && ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].indexOf(admExt(photo)) >= 0);
      if (!okType) return invalid({ photo: [ADM_TEXT.photo] });
    }
    if (!admPositioningComplete(state, cid)) return invalid({ positioning: [ADM_TEXT.gate] }); // CommunitySetup::gate()
    var s = admSettingsRow(state, cid);
    var previous = admPublication(state, cid);
    if (!card.storefront && previous) card.storefront = previous;
    if (card.storefront && !removePortrait && previous && previous.portrait) card.storefront.portrait = previous.portrait;
    // The upload is never read; the portrait becomes a fresh synthetic reference (rendered as AVATAR in projections).
    if (photo) card.storefront.portrait = admUuid();
    s.author_card = card;
    ctx.save();
    return ok({ author_card: admAuthorCard(state, cid), storefront_publication: admPublication(state, cid) });
  }
  on('PUT', '/admin/communities/:cid/author-card', admAuthorCardHandler);
  on('POST', '/admin/communities/:cid/author-card', admAuthorCardHandler);
  on('PUT', '/admin/communities/:cid/branding', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, body = admInput(ctx.body || {}), errors = {};
    // CommunitySettingsController.php:242-251.
    if (admHas(body, 'name')) { if (body.name === null) admErr(errors, 'name', 'required'); else admCheckText(errors, 'name', body.name, 160, 'html'); }
    ['custom_colors_enabled', 'custom_logo_enabled'].forEach(function (k) { if (admHas(body, k)) { if (body[k] === null) admErr(errors, k, 'required'); else if (!admBool(body[k])) admErr(errors, k, 'boolean'); } });
    if (admHas(body, 'accent_color')) { if (body.accent_color === null) admErr(errors, 'accent_color', 'required'); else if (typeof body.accent_color !== 'string') admErr(errors, 'accent_color', 'string'); else if (!/^#[a-f0-9]{6}$/i.test(body.accent_color)) admErr(errors, 'accent_color', 'regex'); }
    if (admHas(body, 'accent_color_end') && body.accent_color_end !== null) { if (typeof body.accent_color_end !== 'string') admErr(errors, 'accent_color_end', 'string'); else if (!/^#[a-f0-9]{6}$/i.test(body.accent_color_end)) admErr(errors, 'accent_color_end', 'regex'); }
    if (admHas(body, 'accent_gradient_angle')) { var ang = body.accent_gradient_angle; if (ang === null) admErr(errors, 'accent_gradient_angle', 'required'); else if (!admIntLike(ang)) admErr(errors, 'accent_gradient_angle', 'integer'); else if (Number(ang) < 0 || Number(ang) > 359) admErr(errors, 'accent_gradient_angle', 'between.numeric', '0 до 359'); }
    if (admHas(body, 'welcome_text') && body.welcome_text !== null) admCheckText(errors, 'welcome_text', body.welcome_text, 10000, 'html');
    ['logo_url', 'logo_path', 'community_id'].forEach(function (k) { if (admHas(body, k) && body[k] !== null) admErr(errors, k, 'prohibited'); });
    if (admFailed(errors)) return invalid(errors);
    if (!admPositioningComplete(state, cid)) return invalid({ positioning: [ADM_TEXT.gate] }); // :255 gate
    var s = admSettingsRow(state, cid);
    if (typeof body.name === 'string') { s.name = body.name; s.branding.name = body.name; }
    if (admHas(body, 'custom_logo_enabled')) {
      if (!isPlainObject(state.customLogoEnabled)) state.customLogoEnabled = {};
      state.customLogoEnabled[cid] = admTruthy(body.custom_logo_enabled);
    }
    if (admHas(body, 'custom_colors_enabled')) s.branding.custom_colors_enabled = admTruthy(body.custom_colors_enabled);
    if (admHas(body, 'accent_color')) s.branding.accent_color = body.accent_color;
    if (admHas(body, 'accent_color_end')) s.branding.accent_color_end = body.accent_color_end;
    if (admHas(body, 'accent_gradient_angle')) s.branding.accent_gradient_angle = Number(body.accent_gradient_angle);
    if (admHas(body, 'welcome_text')) s.branding.welcome_text = body.welcome_text === null ? '' : body.welcome_text;
    admPrepRow(state, cid).branding_saved = true; // user_actions 'branding_saved' → analytics launch.branding
    ctx.save();
    return ok({ branding: admBranding(state, cid) });
  });
  on('POST', '/admin/communities/:cid/logo', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, file = (ctx.body || {}).image;
    // CommunitySettingsController.php:291 — image|file|max:2048|mimes:png,jpg,jpeg,webp|dimensions ≤ 4096 (pixels are not inspected here).
    if (file === undefined || file === null || file === '') return invalid({ image: [admMsg('required', 'image')] });
    if (!admIsFile(file)) return invalid({ image: [admMsg('file', 'image')] });
    if (file.size > 2048 * 1024) return invalid({ image: [admMsg('max.file', 'image', 2048)] });
    var mimeOk = ['image/png', 'image/jpeg', 'image/webp'].indexOf(file.type) >= 0 || (!file.type && ['png', 'jpg', 'jpeg', 'webp'].indexOf(admExt(file)) >= 0);
    if (!mimeOk) return invalid({ image: [admMsg('mimes', 'image', 'png, jpg, jpeg, webp')] });
    if (!admPositioningComplete(state, cid)) return invalid({ positioning: [ADM_TEXT.gate] }); // :304 gate
    if (!isPlainObject(state.communityLogos)) state.communityLogos = {};
    state.communityLogos[cid] = DEMO_IMAGE; // the upload is never read
    ctx.save();
    return ok({ logo_url: brandingFor(state, cid).logo_url });
  });

  /* ----- legal documents (§3.12) ----- */
  // CommunitySetup::legal() (Actions/CommunitySetup.php:38-60): identical text re-uses the latest version.
  function admPublishLegal(state, cid, kind, content) {
    var row = admLegalRow(state, cid);
    if (kind === 'rules' && String(content).trim() === '') { row.current_rules = null; return null; }
    var latest = row.versions.filter(function (v) { return v.kind === kind; }).sort(function (a, b) { return b.version - a.version; })[0];
    var version;
    if (latest && !latest.file && latest.content === content) version = latest;
    else {
      version = { id: nextId(state, 'legalVersion'), community_id: Number(cid), kind: kind, version: (latest ? latest.version : 0) + 1, content: content, created_at: new Date(now()).toISOString() };
      row.versions.push(version);
    }
    if (kind === 'rules') row.current_rules = version.id;
    return version;
  }
  on('POST', '/admin/communities/:cid/legal-documents', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, body = admInput(ctx.body || {}), errors = {};
    // CommunitySettingsController.php:273.
    var hasUpload = body.upload_id !== undefined && body.upload_id !== null;
    var hasContent = body.content !== undefined && body.content !== null;
    if (!body.kind) admErr(errors, 'kind', 'required'); else if (['rules', 'privacy', 'terms'].indexOf(body.kind) < 0) admErr(errors, 'kind', 'in');
    if (!hasUpload && !hasContent) { admErr(errors, 'upload_id', 'required_without', 'content'); admErr(errors, 'content', 'required_without', 'upload id'); }
    if (hasUpload) { if (hasContent) admErr(errors, 'upload_id', 'prohibits', 'content'); else if (typeof body.upload_id !== 'string' || !ADM_UUID.test(body.upload_id)) admErr(errors, 'upload_id', 'uuid'); }
    if (hasContent) { if (hasUpload) admErr(errors, 'content', 'prohibits', 'upload id'); else admCheckText(errors, 'content', body.content, body.kind === 'rules' ? 10000 : 100000, 'html'); }
    if (admFailed(errors)) return invalid(errors);
    if (!admPositioningComplete(state, cid)) return invalid({ positioning: [ADM_TEXT.gate] }); // :277 gate
    var version;
    if (hasUpload) { // LegalDocumentFiles::publish() (Actions/LegalDocumentFiles.php:139-149)
      var row = admLegalRow(state, cid);
      var up = row.uploads[body.upload_id];
      if (!up || up.claimed || Date.parse(up.expires_at) <= now()) return invalid({ upload_id: [ADM_TEXT.legalExpired] });
      var latest = row.versions.filter(function (v) { return v.kind === body.kind; }).sort(function (a, b) { return b.version - a.version; })[0];
      version = { id: nextId(state, 'legalVersion'), community_id: cid, kind: body.kind, version: (latest ? latest.version : 0) + 1, content: '', created_at: new Date(now()).toISOString(), file: true, original_name: up.original_name };
      row.versions.push(version);
      up.claimed = true;
      if (body.kind === 'rules') row.current_rules = version.id;
    } else {
      version = admPublishLegal(state, cid, body.kind, body.content);
    }
    ctx.save();
    return created({ version: admLegalArray(version), positioning_complete: admPositioningComplete(state, cid) });
  });
  on('POST', '/admin/communities/:cid/legal-documents/files', function (ctx) {
    var g = admGuard(ctx, ''); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, file = (ctx.body || {}).file;
    // LegalDocumentFiles::uploadRules()/stage(): required|file|max:20480|pdf,doc,docx (content is not inspected here).
    if (file === undefined || file === null || file === '') return invalid({ file: [admMsg('required', 'file')] });
    if (!admIsFile(file)) return invalid({ file: [admMsg('file', 'file')] });
    if (file.size > 20480 * 1024) return invalid({ file: [admMsg('max.file', 'file', 20480)] });
    if (['pdf', 'doc', 'docx'].indexOf(admExt(file)) < 0) return invalid({ file: [ADM_TEXT.legalFormat] });
    var id = admUuid();
    var name = String(file.name || 'document.pdf').replace(/^.*[\\/]/, '').slice(0, 255);
    var expires = new Date(now() + DAY).toISOString();
    admLegalRow(state, cid).uploads[id] = { original_name: name, expires_at: expires, claimed: false };
    ctx.save();
    return created({ upload: { id: id, preview_url: DEMO_PDF, original_name: name, expires_at: expires } });
  });

  /* ----- welcome (§3.13) ----- */
  on('GET', '/admin/communities/:cid/welcome', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var data = admWelcomeData(ctx.state, admCid(ctx));
    ctx.save(); // CommunityWelcome::draft() creates the draft row on first read
    return ok(data);
  });
  on('POST', '/admin/communities/:cid/welcome/preview', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var cid = admCid(ctx), raw = ctx.body || {}, errors = {};
    var screens = admValidateScreens(raw, errors);
    if (admFailed(errors)) return invalid(errors);
    var blocks = admValidateBlocks(raw, errors);
    if (admFailed(errors)) return invalid(errors);
    return ok(admPreview(ctx.state, cid, screens, blocks));
  });
  on('PUT', '/admin/communities/:cid/welcome', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, raw = ctx.body || {}, errors = {};
    var revision = admRevision(raw, errors);
    if (admFailed(errors)) return invalid(errors);
    var screens = admValidateScreens(raw, errors);
    if (admFailed(errors)) return invalid(errors);
    var blocks = admValidateBlocks(raw, errors); // validated before the revision check (CommunityWelcomeController.php:67)
    if (admFailed(errors)) return invalid(errors);
    var w = admWelcomeRow(state, cid);
    if (w.revision !== revision) return conflict(ADM_TEXT.welcomeStale); // CommunityWelcome.php:103
    if (blocks) w.home_blocks = blocks;
    if (screens) w.screens = screens;
    w.revision = revision + 1;
    ctx.save();
    return ok(admWelcomeData(state, cid));
  });
  on('POST', '/admin/communities/:cid/welcome/publish', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, errors = {};
    var revision = admRevision(ctx.body || {}, errors);
    if (admFailed(errors)) return invalid(errors);
    var w = admWelcomeRow(state, cid);
    if (w.revision !== revision) return conflict(ADM_TEXT.welcomeStale); // CommunityWelcome.php:112
    // community_welcome_versions row: snapshot screens/home_blocks plus the draft's video_object_id (CommunityWelcome.php:149-151).
    w.published = { version_id: nextId(state, 'welcomeVersion'), screens: clone(w.screens), home_blocks: clone(w.home_blocks || ADM_HOME_BLOCKS), video_object_id: admWelcomeVideoId(w.video) || null };
    w.revision = revision + 1;
    ctx.save();
    return ok(admWelcomeData(state, cid));
  });
  on('POST', '/admin/communities/:cid/welcome/video', function (ctx) {
    var g = admGuard(ctx, ''); if (g) return g;
    var raw = ctx.body || {}, errors = {};
    admRevision(raw, errors); // CommunityWelcomeVideoController.php:21
    if (!admIsFile(raw.video)) admErr(errors, 'video', raw.video === undefined ? 'required' : 'file');
    else if (raw.video.size > 51200 * 1024) admErr(errors, 'video', 'max.file', 51200);
    if (admFailed(errors)) return invalid(errors);
    // No synthetic video media exists (only image/PDF data: URIs); refuse instead of inventing an /api content URL.
    return invalid({ video: ['Синтетический стенд: загрузка видео недоступна.'] });
  });
  on('DELETE', '/admin/communities/:cid/welcome/video', function (ctx) {
    var g = admGuard(ctx, ''); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, errors = {};
    var revision = admRevision(ctx.body || {}, errors);
    if (admFailed(errors)) return invalid(errors);
    var w = admWelcomeRow(state, cid);
    if (w.revision !== revision) return fail(409, ''); // CommunityWelcomeVideoController.php:65
    w.video = null;
    w.revision = revision + 1;
    ctx.save();
    return ok(admWelcomeData(state, cid));
  });

  /* ----- storefront (§3.14) ----- */
  on('GET', '/admin/communities/:cid/storefront/preview', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state;
    var row = admStorefrontRow(state, cid);
    var draft = admWithCommunity(state, cid, row.draft);
    return ok(admProject(state, cid, admSnapshot(draft, admImages(state, cid))));
  });
  on('GET', '/admin/communities/:cid/storefront', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    return ok(admStorefrontState(ctx.state, admCid(ctx)));
  });
  on('PUT', '/admin/communities/:cid/storefront', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, raw = ctx.body || {}, errors = {};
    // rejectExtra (ClubStorefrontController.php:144-149) reuses the author-card text (lang/ru/server.php:136).
    if (Object.keys(raw).some(function (k) { return ['version', 'review_token', 'draft'].indexOf(k) < 0; })) return invalid({ storefront: [ADM_TEXT.onlyFields] });
    var body = admInput(raw);
    if (body.version === undefined || body.version === null) admErr(errors, 'version', 'required'); else admCheckInt(errors, 'version', body.version, 0, null, true);
    if (body.review_token === undefined || body.review_token === null) admErr(errors, 'review_token', 'required');
    else if (typeof body.review_token !== 'string') admErr(errors, 'review_token', 'string');
    else if (body.review_token.length !== 64) admErr(errors, 'review_token', 'size.string', 64);
    var row = admStorefrontRow(state, cid);
    admValidateDraft(body.draft, errors, row.assets);
    if (admFailed(errors)) return invalid(errors);
    var d = body.draft;
    var draft = {
      name: d.name, welcome_text: d.welcome_text === null ? '' : d.welcome_text,
      positioning: {}, hero_slides: d.hero_slides.map(function (s) { return { title: s.title === null ? '' : s.title, body: s.body === null ? '' : s.body }; }),
      show_logo: admTruthy(d.show_logo), show_portrait: admTruthy(d.show_portrait), show_participants: admTruthy(d.show_participants), show_materials: admTruthy(d.show_materials),
      author_name: d.author_name === null ? '' : d.author_name, biography: d.biography === null ? '' : d.biography,
      facts: Array.isArray(d.facts) ? {} : clone(d.facts)
    };
    if (isPlainObject(d.positioning)) Object.keys(d.positioning).forEach(function (k) { if (typeof d.positioning[k] === 'string') draft.positioning[k] = d.positioning[k]; });
    if (Array.isArray(d.hero_cards)) {
      draft.hero_cards = d.hero_cards.map(function (c) {
        var card = { title: c.title === null ? '' : c.title, body: c.body === null ? '' : c.body };
        if (admHas(c, 'background')) card.background = c.background;
        if (admHas(c, 'avatar')) card.avatar = c.avatar;
        return card;
      });
    }
    if (isPlainObject(d.visibility)) draft.visibility = clone(d.visibility);
    else if (Array.isArray(d.visibility)) draft.visibility = {};
    return admStorefrontWrite(ctx, cid, body.version, body.review_token, draft);
  });
  on('POST', '/admin/communities/:cid/storefront/publish', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), raw = ctx.body || {}, errors = {};
    if (Object.keys(raw).some(function (k) { return ['version', 'review_token'].indexOf(k) < 0; })) return invalid({ storefront: [ADM_TEXT.onlyFields] });
    var body = admInput(raw);
    if (body.version === undefined || body.version === null) admErr(errors, 'version', 'required'); else admCheckInt(errors, 'version', body.version, 0, null, true);
    if (body.review_token === undefined || body.review_token === null) admErr(errors, 'review_token', 'required');
    else if (typeof body.review_token !== 'string') admErr(errors, 'review_token', 'string');
    else if (body.review_token.length !== 64) admErr(errors, 'review_token', 'size.string', 64);
    if (admFailed(errors)) return invalid(errors);
    return admStorefrontWrite(ctx, cid, body.version, body.review_token, null);
  });
  on('POST', '/admin/communities/:cid/storefront/card-image/:kind', function (ctx) {
    var kind = ctx.params.kind;
    if (kind !== 'background' && kind !== 'avatar') return notFound(); // route whereIn('kind', …)
    var g = admGuard(ctx); if (g) return g;
    var raw = ctx.body || {};
    if (Object.keys(raw).some(function (k) { return k !== 'photo'; })) return invalid({ storefront: [ADM_TEXT.onlyFields] });
    var photo = raw.photo; // ProfilePhotos::inspect() (Actions/ProfilePhotos.php:12-20)
    if (photo === undefined || photo === null || photo === '') return invalid({ photo: [admMsg('required', 'photo')] });
    if (!admIsFile(photo)) return invalid({ photo: [admMsg('file', 'photo')] });
    if (photo.size > 15360 * 1024) return invalid({ photo: [ADM_TEXT.photoMax] });
    var okType = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].indexOf(photo.type) >= 0 || (!photo.type && ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].indexOf(admExt(photo)) >= 0);
    if (!okType) return invalid({ photo: [ADM_TEXT.photo] });
    var asset = admUuid();
    admStorefrontRow(ctx.state, admCid(ctx)).assets[asset] = { kind: kind, url: kind === 'avatar' ? AVATAR : DEMO_IMAGE };
    ctx.save();
    return ok({ asset: asset });
  });

  /* ----- access, applications, invitations (§3.15) ----- */
  on('GET', '/admin/communities/:cid/access', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    return ok(accessFor(ctx.state, admCid(ctx)));
  });
  on('PUT', '/admin/communities/:cid/access', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, body = admInput(ctx.body || {}), errors = {};
    var keys = ADM_CATALOGUE.map(function (i) { return i.key; });
    // CommunityAccessController.php:57.
    var hasChecklist = admHas(body, 'checklist');
    if (!admHas(body, 'mode') || body.mode === null) { if (!hasChecklist || admHas(body, 'mode')) admErr(errors, 'mode', 'required'); }
    else if (ADM_MODES.indexOf(body.mode) < 0) admErr(errors, 'mode', 'in');
    if (hasChecklist) {
      var list = body.checklist;
      if (!Array.isArray(list)) admErr(errors, 'checklist', list !== null && isPlainObject(list) ? 'list' : 'array');
      else if (list.length > 4) admErr(errors, 'checklist', 'max.array', 4);
      else list.forEach(function (v, i) {
        var k = 'checklist.' + i;
        if (v === null || v === undefined) admErr(errors, k, 'required');
        else if (typeof v !== 'string') admErr(errors, k, 'string');
        else if (list.indexOf(v) !== i) admErr(errors, k, 'distinct');
        else if (keys.indexOf(v) < 0) admErr(errors, k, 'in');
      });
    }
    if (admFailed(errors)) return invalid(errors);
    if (admHas(body, 'mode')) admSetMode(state, cid, body.mode);
    if (hasChecklist) admSettingsRow(state, cid).checklist = body.checklist.slice();
    admPrepRow(state, cid).access_configured = true; // 'community_access_configured' (:64-66)
    ctx.save();
    return ok(accessFor(state, cid));
  });
  on('GET', '/admin/communities/:cid/applications', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var rows = admList(ctx.state, 'applications', admCid(ctx)).filter(function (a) { return a.decision; }).sort(function (a, b) { return b.id - a.id; });
    var page = admPage(ctx.query), size = 30; // simplePaginate(30)
    var slice = rows.slice((page - 1) * size, page * size);
    return ok({ applications: slice.map(admApplicationRow), has_more: rows.length > page * size });
  });
  on('PUT', '/admin/communities/:cid/applications/:id', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, body = admInput(ctx.body || {});
    if (!body.decision) return invalid({ decision: [admMsg('required', 'decision')] });
    if (body.decision !== 'approved' && body.decision !== 'rejected') return invalid({ decision: [admMsg('in', 'decision')] });
    var row = admList(state, 'applications', cid).filter(function (a) { return String(a.id) === ctx.params.id && a.decision; })[0];
    if (!row) return notFound();
    // ParticipantActivation::review() (Actions/ParticipantActivation.php:96-101): same decision is a no-op;
    // otherwise only a pending application in the saved "manual" mode can be decided.
    if (row.decision !== body.decision) {
      if (row.decision !== 'pending' || admMode(state, cid) !== 'manual') return fail(409, '');
      row.decision = body.decision;
      ctx.save();
    }
    return ok({ decision: body.decision });
  });
  on('GET', '/admin/communities/:cid/participant-invitations', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var rows = admList(ctx.state, 'invitations', admCid(ctx)).slice().sort(function (a, b) { return b.id - a.id; });
    return ok({ data: rows.map(admInvitationMeta) });
  });
  on('GET', '/admin/communities/:cid/participant-invitations/:id/redemptions', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var inv = admList(ctx.state, 'invitations', admCid(ctx)).filter(function (i) { return String(i.id) === ctx.params.id; })[0];
    if (!inv) return notFound();
    var rows = (inv.redemptions || []).slice().sort(function (a, b) { return b.id - a.id; });
    var page = admPage(ctx.query), size = 30;
    var data = rows.slice((page - 1) * size, page * size).map(function (r) { var u = userById(r.user_id) || {}; return { name: u.name || null, email: u.email || null, joined_at: r.joined_at }; });
    return ok({ data: data, has_more: rows.length > page * size }, { 'Cache-Control': 'private, no-store' });
  });
  on('POST', '/admin/communities/:cid/participant-invitations', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, body = admInput(ctx.body || {}), errors = {};
    // CommunityAccessController.php:106-114.
    if (body.expires_at !== undefined && body.expires_at !== null && (typeof body.expires_at !== 'string' || !isFinite(Date.parse(body.expires_at)))) admErr(errors, 'expires_at', 'date');
    if (body.use_limit !== undefined && body.use_limit !== null) admCheckInt(errors, 'use_limit', body.use_limit, 1, 2147483647, false);
    if (admFailed(errors)) return invalid(errors);
    if (admMode(state, cid) !== 'invite') return conflict(ADM_TEXT.inviteMode);
    if (body.expires_at && Date.parse(body.expires_at) <= now()) return invalid({ expires_at: [admMsg('after', 'expires_at', 'now')] });
    var token = admToken();
    var inv = { id: nextId(state, 'invitation'), community_id: cid, created_at: admPgTime(now()), expires_at: body.expires_at ? admPgTime(Date.parse(body.expires_at)) : null, use_limit: body.use_limit === undefined || body.use_limit === null ? null : Number(body.use_limit), use_count: 0, revoked_at: null, token_digest: admHash(token, 64), redemptions: [] };
    admList(state, 'invitations', cid).push(inv);
    ctx.save();
    return created({ invitation: admInvitationMeta(inv), link: '/participant/entry/' + communityById(cid).slug + '#invite=' + token, telegram_link: admTelegramLink(communityById(cid).slug, token), link_recoverable: true });
  });
  on('DELETE', '/admin/communities/:cid/participant-invitations/:id', function (ctx) {
    var g = admGuard(ctx, ADM_TEXT.identity); if (g) return g;
    var cid = admCid(ctx), state = ctx.state;
    var inv = admList(state, 'invitations', cid).filter(function (i) { return String(i.id) === ctx.params.id; })[0];
    if (!inv) return notFound();
    if (!inv.revoked_at) { inv.revoked_at = admPgTime(now()); ctx.save(); }
    return ok({ invitation: admInvitationMeta(inv), link: null, telegram_link: null, link_recoverable: false });
  });

  /* ----- analytics (§3.22) ----- */
  on('GET', '/admin/communities/:cid/analytics', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    return ok(admAnalytics(ctx.state, admCid(ctx)));
  });
  on('PUT', '/admin/communities/:cid/analytics', function (ctx) {
    var g = admGuard(ctx); if (g) return g;
    var cid = admCid(ctx), state = ctx.state, body = admInput(ctx.body || {}), errors = {};
    // CommunityAnalyticsController.php:27-34.
    var s = body.starts_at;
    if (s === undefined || s === null) admErr(errors, 'starts_at', 'required');
    else if (typeof s !== 'string' || !isFinite(Date.parse(s))) admErr(errors, 'starts_at', 'date');
    else if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(s)) admErr(errors, 'starts_at', 'regex');
    if (body.invited_core === undefined || body.invited_core === null) admErr(errors, 'invited_core', 'required'); else admCheckInt(errors, 'invited_core', body.invited_core, 0, 1000000, false);
    var goals = body.goals;
    if (goals === undefined || goals === null) admErr(errors, 'goals', 'required');
    else if (!admOnlyKeys(goals, ['paying', 'resolved', 'events'])) admErr(errors, 'goals', 'array');
    else ['paying', 'resolved', 'events'].forEach(function (k) { if (goals[k] === undefined || goals[k] === null) admErr(errors, 'goals.' + k, 'required'); else admCheckInt(errors, 'goals.' + k, goals[k], 0, 1000000, false); });
    if (admFailed(errors)) return invalid(errors);
    var prep = admPrepRow(state, cid);
    var startsAt = admIso(Math.floor(Date.parse(s) / 1000) * 1000);
    // Measured results for a new start appear only after the next refresh (the snapshot is keyed by starts_at).
    prep.qualification = { starts_at: startsAt, invited_core: Number(body.invited_core), goals: { paying: Number(goals.paying), resolved: Number(goals.resolved), events: Number(goals.events) } };
    ctx.save();
    return ok(admAnalytics(state, cid));
  });

  /* ----- author home aggregates owned elsewhere: fallbacks only when no earlier module registered them ----- */
  function admHasRoute(method, path) {
    return HANDLERS.some(function (h) { return h.method === method && h.re.test(path); });
  }
  if (!admHasRoute('GET', '/admin/communities/1/offer-notifications')) {
    // CommunityOfferController::notifications(): unread leads. Fallback without the offers module: no leads.
    on('GET', '/admin/communities/:cid/offer-notifications', function (ctx) {
      var g = admGuard(ctx); if (g) return g;
      return ok({ unread_count: 0 });
    });
  }
  if (!admHasRoute('GET', '/admin/communities/1/events')) {
    // CommunityEventController::index() shape (Paginated<CommunityEvent>), used only when 40-events is absent.
    on('GET', '/admin/communities/:cid/events', function (ctx) {
      var g = admGuard(ctx); if (g) return g;
      var cid = admCid(ctx);
      var list = ctx.query.get('upcoming') === '1' ? admUpcoming(ctx.state, cid) : admEvents(ctx.state, cid).slice().sort(function (a, b) { return Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id - b.id; });
      return ok(paginate(list, ctx.query, 20));
    });
  }

  /* ---------- dispatch ---------- */
  function dispatch(method, url, init) {
    var path = url.pathname.replace(/^\/api/, '');
    var state = loadState();
    var body = parseBody(init);
    method = methodOverride(method, body);
    G.__clubhubMock.requests.push({ method: method, path: path });
    for (var i = 0; i < HANDLERS.length; i++) {
      var h = HANDLERS[i];
      if (h.method !== method) continue;
      var m = h.re.exec(path);
      if (!m) continue;
      var params = {};
      h.keys.forEach(function (k, idx) { params[k] = decodeURIComponent(m[idx + 1]); });
      var ctx = { method: method, path: path, url: url, query: url.searchParams, params: params, body: body, init: init || {}, state: state, save: function () { saveState(state); } };
      var result = h.fn(ctx);
      return result;
    }
    MISSES.push(method + ' ' + path);
    if (typeof console !== 'undefined' && console.warn) console.warn('[synthetic mock] not implemented:', method, path);
    return fail(404, 'Синтетический стенд: этот запрос не реализован.', { code: 'mock_not_implemented' });
  }
  function aborted(init) { return Boolean(init && init.signal && init.signal.aborted); }
  function abortError() { return typeof DOMException !== 'undefined' ? new DOMException('Aborted', 'AbortError') : Object.assign(new Error('Aborted'), { name: 'AbortError' }); }
  function handle(url, init, input) {
    if (aborted(init)) return Promise.reject(abortError());
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var path = url.pathname.replace(/^\/api/, '');
    var fault = faultFor(method, path);
    var delay = (fault && fault.delayMs) || globalDelay();
    if (fault && fault.status) {
      return later(delay, respond(fault.status, fault.body || { message: 'Синтетическая ошибка ' + fault.status + '.' }));
    }
    var result;
    try { result = dispatch(method, url, init); }
    catch (e) { result = fail(500, 'Синтетический стенд: внутренняя ошибка.', { code: 'mock_exception', detail: String(e && e.message || e) }); }
    return later(delay, result).then(function (r) { if (aborted(init)) throw abortError(); return r; });
  }
  var originalFetch = typeof G.fetch === 'function' ? G.fetch : null;
  G.fetch = function (input, init) {
    var base = (G.location && G.location.href) || 'http://127.0.0.1/';
    var url = new URL(typeof input === 'string' ? input : (input && input.url) || String(input), base);
    if (url.pathname.indexOf('/api/') === 0) return handle(url, init || {}, typeof input === 'string' ? null : input);
    if (originalFetch) return originalFetch.apply(this, arguments);
    return Promise.reject(new TypeError('No network'));
  };

  /* ---------- deep links: ?to=<key> (test contract, report/maps/mock-contract.md §4) ----------
   * Tests parse the keys with /const routes = \{([\s\S]*?)\n  \};/ — keep one entry per line,
   * single quotes, and the two-space indented closing brace. Every key is visited by cabinet-audit;
   * do not add keys. cabinet-shortcuts rewrites the author-branding line character by character. */
  const routes = {
    'verified': '/participant/entry/product',
    'start': '/participant/entry/product',
    'goal': '/participant/entry/product?activation=goal',
    'return': '/participant/entry/product',
    'login': '/login',
    'personal': '/app',
    'home': clubBase + '/dashboard',
    'people': clubBase + '/members',
    'events': clubBase + '/events',
    'events-host': clubBase + '/events?tab=host',
    'feed': clubBase + '/feed',
    'mentions': clubBase + '/feed/mentions',
    'materials': clubBase + '/materials',
    'material-detail': clubBase + '/materials/1',
    'material-file': clubBase + '/materials/3',
    'offer': clubBase + '/offer',
    'about-author': clubBase + '/author',
    'own-profile': clubBase + '/profile',
    'request-results': clubBase + '/request-results',
    'notifications': '/app/profile/notifications',
    'payments': '/app/payments',
    'security': '/app/security',
    'author': '/admin',
    'author-home': adminBase,
    'author-prep': adminBase + '/preparation',
    'author-positioning': adminBase + '/positioning',
    'author-branding': adminBase + '/branding',
    'author-welcome': adminBase + '/welcome',
    'author-legal': adminBase + '/legal-documents',
    'author-storefront': adminBase + '/storefront',
    'author-access': adminBase + '/access',
    'author-offers': adminBase + '/offers',
    'author-crm': adminBase + '/crm',
    'author-cohorts': adminBase + '/cohorts',
    'author-events': adminBase + '/events',
    'author-event-edit': adminBase + '/events/101/edit',
    'author-rsvps': adminBase + '/events/101/rsvps',
    'author-feed': adminBase + '/feed',
    'author-materials': adminBase + '/materials',
    'author-analytics': adminBase + '/analytics',
    'author-finance': '/admin/finance?community_id=1',
  };
  var ROUTE_IDENTITY = { start: 'guest', 'return': 'guest', login: 'guest', verified: 'verified' };
  var RETURNING_ACCOUNT = 'edplace-returning-account:v1';
  var RETURNING_EMAIL = 'edplace-returning-email:v1';
  var EXPLICIT_LOGOUT = 'edplace-explicit-logout';
  function storageSet(store, key, value) { try { if (store) { if (value === null) store.removeItem(key); else store.setItem(key, value); } } catch (e) { /* ignore */ } }
  function applyDeepLink() {
    if (!G.location) return;
    var current = new URL(G.location.href);
    var to = current.searchParams.get('to');
    MODE.demoCase = current.searchParams.get('case');
    var state = loadState();
    if (STORE && !STORE.getItem(STATE_KEY)) saveState(state); // first load: persist full defaults (tests read keys back)
    if (comForgetPurchases(state)) saveState(state);
    var session = typeof sessionStorage !== 'undefined' ? sessionStorage : null;
    if (to && Object.prototype.hasOwnProperty.call(routes, to)) {
      MODE.route = to;
      MODE.identity = ROUTE_IDENTITY[to] || 'author';
      if (to === 'start') { storageSet(STORE, RETURNING_ACCOUNT, null); storageSet(STORE, RETURNING_EMAIL, null); storageSet(session, EXPLICIT_LOGOUT, null); }
      if (to === 'return') { storageSet(STORE, RETURNING_ACCOUNT, String(CURRENT_USER_ID)); storageSet(STORE, RETURNING_EMAIL, CURRENT_EMAIL); storageSet(session, EXPLICIT_LOGOUT, '1'); }
      var target = new URL(routes[to], current.origin);
      current.searchParams.forEach(function (value, key) { if (key !== 'to' && key !== 'case' && key !== 'tg') target.searchParams.set(key, value); });
      // Keep the launch hash (Telegram passes #tgWebAppData=… there).
      if (G.history && typeof G.history.replaceState === 'function') G.history.replaceState(null, '', target.pathname + target.search + current.hash);
      return;
    }
    // Entry page opened directly after a test set state.verified: answer as a non-member.
    if (/^\/participant\/entry\//.test(current.pathname) && state.verified === true) MODE.identity = 'verified';
    // The static stage serves the SPA at /tma/: open the participant home of club 1.
    if (/^\/tma\/?(index\.html)?$/.test(current.pathname) && G.history && typeof G.history.replaceState === 'function') {
      G.history.replaceState(null, '', clubBase + '/dashboard' + current.hash);
    }
  }
  applyDeepLink();
})();
