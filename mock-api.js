(() => {
  let demoVideo = null;
  const club = { id: 1, slug: 'product', name: 'Продуктовая стратегия' };
  const club2 = { id: 2, slug: 'design-club', name: 'Клуб продуктовых дизайнеров' };
  let pendingEmail;
  const user = { id: 12, name: 'Родион Проводин', email: 'rodion@edplace.ru', is_platform_admin: false, can_manage_finance: false };
  const base = '/app/communities/1';
  const adminBase = '/admin/communities/1';
  const home = base + '/dashboard';
  const join = '/participant/entry/product';
  const routes = {
    start: join,
    verified: join + '?step=join',
    return: '/login',
    login: '/login',
    goal: join + '?activation=goal',
    home,
    feed: base + '/feed',
    mentions: base + '/feed/mentions',
    people: base + '/members',
    'own-profile': base + '/profile',
    events: base + '/events',
    'events-host': base + '/events?tab=host',
    materials: base + '/materials',
    'material-detail': base + '/materials/1?view=start',
    offer: base + '/offer',
    'about-author': base + '/author',
    'request-results': base + '/request-results',
    notifications: '/app/profile/notifications',
    payments: '/app/payments',
    personal: '/app',
    security: '/app/security',
    author: '/admin',
    'author-home': adminBase,
    'author-prep': adminBase + '/preparation',
    'author-crm': adminBase + '/crm',
    'author-cohorts': adminBase + '/cohorts',
    'author-offers': adminBase + '/offers',
    'author-feed': adminBase + '/feed',
    'author-events': adminBase + '/events',
    'author-event-edit': adminBase + '/events/42/edit',
    'author-rsvps': adminBase + '/events/42/rsvps',
    'author-materials': adminBase + '/materials',
    'author-access': adminBase + '/access',
    'author-analytics': adminBase + '/analytics',
    'author-positioning': adminBase + '/positioning',
    'author-branding': adminBase + '/branding',
    'author-storefront': adminBase + '/storefront',
    'author-welcome': adminBase + '/welcome',
    'author-legal': adminBase + '/legal-documents',
    'author-finance': '/admin/finance?community_id=1',
  };

  // Keep the paid demo separate from existing free accounts, drafts and RSVPs.
  const launchParams = new URLSearchParams(location.search);
  const paidRoutes = new Map([['paid-offer','offer'],['paid-club','verified'],['paid-events','events'],['paid-material','material-detail']]);
  const start = launchParams.get('to') || launchParams.get('tgWebAppStartParam') || '';
  const paidMeeting = launchParams.get('case') === 'paid' || paidRoutes.has(start);
  const STORE_KEY = 'clubhub_tma_demo_state_v2' + (paidMeeting ? ':paid:' + (paidRoutes.get(start) || start) : '');
  let memState = { logged: false, verified: false, profile_state: 'unstarted', goal: null, profile: null, status: null, posts: null, phone: null, last_path: null };
  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY) || sessionStorage.getItem(STORE_KEY);
      if (raw) return { ...memState, ...JSON.parse(raw) };
    } catch {}
    return { ...memState };
  }
  function saveState(next) {
    memState = { ...next };
    const serialized = JSON.stringify(memState);
    try { localStorage.setItem(STORE_KEY, serialized); } catch {}
    try { sessionStorage.setItem(STORE_KEY, serialized); } catch {}
  }

  // Remember the user's last authenticated SPA route so reopening the Mini App restores their session.
  function trackAuthenticatedPath(url) {
    try {
      const next = new URL(url, window.location.origin);
      if (next.pathname.startsWith('/app') || next.pathname.startsWith('/admin')) {
        const cur = loadState();
        if (cur.logged) {
          cur.last_path = next.pathname + next.search;
          saveState(cur);
        }
      }
    } catch {}
  }
  const origPushState = window.history.pushState.bind(window.history);
  window.history.pushState = function (state, unused, url) {
    const res = origPushState(state, unused, url);
    if (url) trackAuthenticatedPath(String(url));
    return res;
  };

  // Resolve entry route before React mounts
  const loc = new URL(window.location.href);
  const path = loc.pathname.replace(/\/index\.html$/, '').replace(/\/+$/, '') || '/';
  const sp = loc.searchParams;
  const toParam = paidRoutes.get(start) || start;
  const hasExplicitTarget = Boolean(toParam && Object.prototype.hasOwnProperty.call(routes, toParam));

  let entryKey = null;
  if (path === '/tma') {
    entryKey = hasExplicitTarget ? toParam : 'start';
  } else if (path.startsWith('/demo/')) {
    const k = path.slice(6);
    if (Object.prototype.hasOwnProperty.call(routes, k)) entryKey = k;
  } else if (path === '/') {
    entryKey = hasExplicitTarget ? toParam : 'start';
  } else if (/^\/app\/communities\/\d+$/.test(path)) {
    window.history.replaceState(null, '', path + '/dashboard' + loc.search + loc.hash);
  }

  if (entryKey) {
    const existing = loadState();
    const launch = new URLSearchParams(loc.hash.slice(1)).has('tgWebAppData') ? loc.hash : '';
    if (!hasExplicitTarget && path === '/tma' && existing.logged) {
      const target = existing.last_path && (existing.last_path.startsWith('/app') || existing.last_path.startsWith('/admin'))
        ? existing.last_path
        : home;
      window.history.replaceState(null, '', target + launch);
    } else {
      const logged = !['start', 'return', 'login'].includes(entryKey);
      const returning = entryKey === 'return';
      saveState({
        ...existing,
        logged,
        ...(entryKey === 'start' ? { registrationAccepted: false, viaTelegram: false } : {}),
        verified: entryKey === 'verified' || (logged && existing.verified),
        profile_state: logged ? (existing.profile_state || 'unstarted') : 'unstarted',
        goal: logged ? existing.goal : null,
        last_path: logged ? routes[entryKey] : null,
      });
      try {
        for (const [k, v] of [['edplace-returning-account:v1', '12'], ['edplace-returning-email:v1', 'alex@example.test']]) {
          if (returning) localStorage.setItem(k, v); else localStorage.removeItem(k);
        }
        if (returning) sessionStorage.setItem('edplace-explicit-logout', 'true');
        else sessionStorage.removeItem('edplace-explicit-logout');
      } catch {}
      const receipt = paidMeeting && entryKey === 'events' && existing.extraPayments?.find(item =>
        item.kind === 'event' && item.subject_id === 42 && String(item.id) === sp.get('receipt'));
      const destination = receipt ? base + '/events/42?payment_id=' + receipt.id : routes[entryKey];
      window.history.replaceState(null, '', destination + launch);
    }
  }

  const guest = { invitation_validated: true, draft: { id: 'guest', revision: 1, step: 5, fields: {} }, community: null, documents: [], processing_allowed: false };
  const defaultTypes = ['Запрос', 'Кейсы', 'Анонсы'].map((name, i) => ({ name, id: i + 1, active: true, position: i, is_request: !i }));
  const defaultTags = ['Продукт', 'Стратегия', 'Команда'].map((name, i) => ({ name, id: i + 1, active: true, position: i }));
  const comments = [
    { id: 101, author: { id: 3, name: 'Иван Петров' }, body: 'Мы запускали через короткий опрос в боте на 30 человек — отлично сработало!', hidden: false, created_at: new Date(Date.now() - 600000).toISOString() },
  ];
  const defaultPosts = [
    'Как вы проверяете спрос на новую функцию до начала разработки? Поделитесь опытом.',
    'Собрали обратную связь от первых пользователей. Делюсь результатами интервью.',
    'Ищу продакта или аналитика с опытом онбординга в Telegram Mini Apps — хочу обсудить воронку первого входа.',
  ].map((body, i) => ({
    id: i + 1,
    community_id: 1,
    author: i === 2
      ? { id: user.id, name: user.name, profession: 'Основатель продукта' }
      : { id: i + 2, name: ['Дарья Смирнова', 'Иван Петров'][i], profession: 'Продакт-менеджер' },
    type: i === 2 ? defaultTypes[0] : defaultTypes[i],
    tags: [defaultTags[i % defaultTags.length]],
    attachments: [],
    body,
    created_at: new Date(Date.now() - (i + 1) * 900000).toISOString(),
    comment_count: i === 0 ? comments.length : 0,
    reactions: [{ emoji: '👍', count: 3, mine: false }, { emoji: '❤️', count: 1, mine: false }],
  }));
  const paidClub = paidMeeting && ['start','verified'].includes(entryKey);
  const plans = [1,3].map((n,i)=>({id:i+1,kind:'subscription', subject_id:1, title:i?'Клуб на три месяца':'Клуб на месяц', period_months:n, amount_minor:i?1190000:490000, one_time:true, active:true}));

  const eventObj = {
    id: 42,
    community_id: 1,
    title: 'Разбор вашего продукта',
    cover: null,
    starts_at: '2027-01-18T15:00:00Z',
    tz: 'Europe/Moscow',
    format: 'online',
    price_minor: paidMeeting ? 150000 : 0,
    going_day_reminder: true, going_hour_reminder: true, maybe_day_reminder: true,
    currency: 'RUB',
    stream_url: 'https://example.test/stream',
    capacity: 15,
    from_participant: false,
    agenda: 'Обсудим гипотезы и разберём примеры участников.',
  };
  const page = { data: [], current_page: 1, last_page: 1, total: 0, per_page: 20 };
  const community = {
    ...club,
    access_mode: paidClub?'paid':'free',
    tariffs: paidClub?plans:[],
    branding: {},
    positioning: {
      transformation: 'Закрытый клуб для тех, кто развивает цифровые продукты. Обсуждаем гипотезы, делимся результатами экспериментов и вместе ищем точки роста. Каждую неделю разбираем задачи участников с приглашёнными экспертами.',
      common_ground: 'Нас объединяет интерес к тому, как люди выбирают продукты.',
      value: 'Получите обратную связь по своему продукту и найдите коллег для совместных экспериментов.',
      audience: 'Продакт-менеджерам, дизайнерам и основателям стартапов.',
    },
    public_storefront: {
      name: 'Дарья Смирнова',
      biography: 'Руковожу продуктовой командой.',
      metrics: { participants: 2, materials: 14 },
    },
  };
  const documents = ['personal_data', 'terms'].map((kind, i) => ({
    kind,
    key: kind,
    version_id: i + 1,
    version: 1,
    title: i ? 'Пользовательское соглашение' : 'Согласие на обработку персональных данных',
    content: i
      ? '1. Платформа КлабХаб предоставляет техническую возможность для участия в закрытых профессиональных сообществах, обмена опытом, записи на мероприятия и доступа к материалам автора.\n\n2. Участник обязуется соблюдать культуру общения, не размещать спам и уважать конфиденциальность кейсов других участников клуба.\n\n3. Доступ к сообществу и платным материалам регулируется условиями выбранного тарифа и правилами конкретного клуба.'
      : '1. Настоящим я даю согласие платформе КлабХаб на обработку моих персональных данных (имя, адрес электронной почты, идентификатор и контакт в Telegram, анкета участника) для регистрации, авторизации и участия в сообществах.\n\n2. Данные анкеты отображаются внутри сообщества в соответствии с выбранными настройками видимости профиля.\n\n3. Согласие может быть отозвано в разделе настроек аккаунта путём запроса на удаление учётной записи.',
    required: true,
    accepted: false,
  }));

  function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  async function readBody(init) {
    if (!init || !init.body) return {};
    if (typeof init.body === 'string') {
      try { return JSON.parse(init.body); } catch { return {}; }
    }
    return {};
  }

  // Static demo only. Never send selected files over the network. A draft belongs
  // to this page. Published attachments can be reopened in the same browser.
  const feedFiles = new Map();
  function storeFeedMedia(id, bytes) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('clubhub-demo-feed', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('files');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('files', bytes === undefined ? 'readonly' : 'readwrite');
        const files = tx.objectStore('files');
        const req = bytes === null ? files.delete(id) : bytes ? files.put(bytes,id) : files.get(id);
        tx.oncomplete = () => { db.close(); resolve(req.result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }
  async function restoreAttachment(item) {
    if (!item.localId) return item;
    let entry = feedFiles.get(item.localId);
    if (!entry) {
      try {
        const bytes = await storeFeedMedia(item.localId);
        if (!bytes) return null;
        const url = URL.createObjectURL(new Blob([bytes], {type:item.kind === 'file' ? 'application/octet-stream' : item.mime}));
        entry = { url, published: true };
        feedFiles.set(item.localId, entry);
      } catch { return null; }
    }
    return { ...item, url: entry.url };
  }

  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const rawUrl = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
    const parsed = new URL(rawUrl, window.location.origin);
    if (parsed.origin !== window.location.origin || !parsed.pathname.startsWith('/api/')) {
      return origFetch(input, init);
    }

    const p = parsed.pathname;
    const q = parsed.searchParams;
    const method = (init.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') || 'GET').toUpperCase();
    const st = loadState();
    const search = (q.get('q') || '').toLocaleLowerCase('ru').trim();
    const status = q.get('status');
    const matches = (...fields) => fields.join(' ').toLocaleLowerCase('ru').includes(search);
    const resultPage = (data) => ({ ...page, data, total: data.length });
    const logoFor = (cid = 1) => (st.customLogoEnabled?.[cid] ?? true)
      ? (st.communityLogos?.[cid] ?? (cid === 1 ? community.branding?.logo_url ?? null : null))
      : null;
    const clubFor = (cid = 1) => {
      const original = cid === 2 ? club2 : club;
      const target = st.clubDescriptions?.[cid] ? { ...original, name: st.clubDescriptions[cid].name } : original;
      const logo_url = logoFor(cid);
      return logo_url ? { ...target, logo_url, custom_logo_enabled: true } : target;
    };
    const brandingFor = (cid = 1) => ({
      custom_colors_enabled: false,
      custom_logo_enabled: st.customLogoEnabled?.[cid] ?? true,
      name: cid === 2 ? club2.name : club.name,
      accent_color: '#f97316',
      accent_color_end: '#e6550a',
      accent_gradient_angle: 135,
      welcome_text: 'Добро пожаловать в клуб! Начните со знакомства и ближайшего разбора.',
      logo_url: logoFor(cid),
    });
    const localToIso = (localStr) => {
      if (!localStr || typeof localStr !== 'string') return '2027-01-25T15:00:00Z';
      const m = localStr.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
      if (!m) return '2027-01-25T15:00:00Z';
      const d = new Date(`${m[1]}T${m[2]}:00+03:00`);
      return Number.isNaN(d.getTime()) ? '2027-01-25T15:00:00Z' : d.toISOString();
    };
    const allEventsFor = (cid = 1) => {
      if (cid !== 1) return [...(st.customEventsByClub?.[cid] || [])];
      const base42 = st.deletedEvents?.[42] ? [] : [{
        ...eventObj,
        local_starts_at: '2027-01-18T18:00',
        location: null,
        audience: null,
        preparation: null,
        going_day_reminder: true,
        going_hour_reminder: true,
        maybe_day_reminder: false,
        ...(st.eventEdits?.[42] || {}),
      }];
      return [...base42, ...(st.customEvents || [])];
    };
    const activeSubTariffs = Array.isArray(st.billingTariffs) && st.billingTariffs.length
      ? st.billingTariffs.filter(t => t.kind === 'subscription' && t.active !== false)
      : [{ id: 1, kind: 'subscription', subject_id: 1, title: 'Клуб на месяц', amount_minor: 490000, period_months: 1, active: true, one_time: false }];
    const visibleMaterial = mat => mat.status === 'published' &&
      (mat.access !== 'cohort' || Boolean(st.groups?.[mat.community_id]?.find(g => g.id === mat.cohort_id)?.members.includes(user.id)));
    const customPaidMaterials = Object.entries(st.materialPricing || {})
      .filter(([, pr]) => pr?.paid && pr?.tariff?.active)
      .map(([mid, pr]) => {
        const matId = Number(mid);
        const foundMat = matId === 1
          ? { title: 'Чек-лист запуска Telegram Mini App', status: 'published', community_id: 1, ...(st.savedMaterial || {}) }
          : (st.extraMaterials || []).find(m => m.id === matId);
        if (!foundMat || !visibleMaterial(foundMat) || st.deletedMaterials?.[matId]) return null;
        return { id: pr.tariff.id || (200 + matId), kind: 'material', subject_id: matId, title: foundMat.title, subject_title: foundMat.title, amount_minor: pr.tariff.amount_minor, currency: 'RUB', period_months: null, active: true, one_time: true };
      })
      .filter(Boolean);
    const customOfferTariffs = Object.values(st.offerTariffs || {})
      .filter(t => t && t.active !== false)
      .map(t => ({
        ...t,
        kind: 'offer',
        subject_title: t.subject_title || t.title || 'Предложение автора',
        title: t.title || t.subject_title || 'Предложение автора',
        offer_version: t.offer_version || ('v' + String(t.subject_id || 1).padStart(63, '0')),
        offer_terms: t.offer_terms || 'По предварительной записи',
        currency: 'RUB',
        period_months: null,
        one_time: true,
      }));
    const customPaidEvents = allEventsFor(1)
      .filter(ev => ev.id !== 42 && (Number(ev.price_minor) || 0) > 0)
      .map(ev => ({ id: `event:${ev.id}`, kind: 'event', subject_id: ev.id, title: ev.title, subject_title: ev.title, amount_minor: Number(ev.price_minor), currency: 'RUB', period_months: null, active: true, one_time: true }));
    const session = { user, csrf_token: 'synthetic', destination: home, communities: [clubFor(1), clubFor(2)], participant_communities: [clubFor(1)], preferredClub: { id: 1, slug: 'product' } };

    if (p.startsWith('/api/participant/notifications')) {
      const catKeys = ['events', 'mentions', 'networking', 'billing', 'club_news'];
      if (p.endsWith('/preference') && method === 'PUT') {
        const body = await readBody(init);
        st.notifPref = body.enabled === false ? 'disabled' : 'enabled';
        saveState(st);
      }
      const catMatch = p.match(/\/categories\/([a-z_]+)$/);
      if (catMatch && method === 'PUT') {
        const body = await readBody(init);
        st.notifCats = { ...(st.notifCats || {}), [catMatch[1]]: Boolean(body.enabled) };
        saveState(st);
      }
      return jsonResponse({
        notifications: { enabled: true, connected: true, delivery_status: 'ready', preference: st.notifPref || 'enabled' },
        items: [],
        communities: [{ id: 1, name: club.name, categories: catKeys.map((key) => ({ key, enabled: st.notifCats?.[key] ?? true })) }],
      });
    }
    if (p === '/api/auth/logout') {
      st.logged = false;
      st.last_path = null;
      saveState(st);
      return jsonResponse({ user: null });
    }
    if (p === '/api/auth/session') {
      return jsonResponse(st.logged ? { ...session, communities: [clubFor(1), clubFor(2)], participant_communities: [clubFor(1)] } : { ...session, user: null, preferredClub: null, destination: null, communities: [], participant_communities: [] });
    }
    if (p === '/api/auth/identity') return jsonResponse({ user });
    if (p === '/api/auth/capabilities') return jsonResponse({ passkey_enabled: false, telegram_biometric_enabled: false, telegram_phone_enabled: true });
    if (p === '/api/auth/telegram-phone/login') {
      const body = await readBody(init);
      const tgUser = window.Telegram?.WebApp?.initDataUnsafe?.user;
      const resolvedName = tgUser ? [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim() : '';
      st.logged = true;
      st.verified = true;
      st.viaTelegram = true;
      st.phone = body.phone || st.phone || '+7 (999) 123-45-67';
      st.last_path = home;
      saveState(st);
      return jsonResponse({
        ...session,
        user: { ...user, ...(resolvedName ? { name: resolvedName } : {}), phone: st.phone },
      });
    }
    if (p === '/api/auth/credentials') return jsonResponse({ credentials: [] });
    if (p === '/api/auth/sessions') return jsonResponse({ sessions: [{ id: 's-cur', method: 'email_code', user_agent: navigator.userAgent, current: true, last_seen_at: new Date().toISOString() }] });
    if (p === '/api/finance/access-alerts') return jsonResponse({ user_id: user.id, alerts: [] });
    if (p === '/api/author/finance') return jsonResponse({
      entries: [
        { id: 1, payment_id: 901, kind: 'subscription', gross_minor: 490000, author_minor: 441000, commission_minor: 49000, occurred_at: '2026-12-14T11:20:00Z' },
        { id: 2, payment_id: 902, kind: 'offer', gross_minor: 1500000, author_minor: 1350000, commission_minor: 150000, occurred_at: '2026-12-12T15:10:00Z' },
      ],
      balance_at: '2026-12-16T11:30:00Z', currency: 'RUB',
      gross_minor: 1990000, author_minor: 1791000, commission_minor: 199000,
      mature_minor: 1350000, immature_minor: 441000, reserved_minor: 0, paid_minor: 3200000, pending_refund_minor: 0,
      sources: [
        { kind: 'subscription', gross_minor: 490000, author_minor: 441000, commission_minor: 49000 },
        { kind: 'offer', gross_minor: 1500000, author_minor: 1350000, commission_minor: 150000 },
      ],
    });
    if (p === '/api/author/payment-profile/documents' && method === 'GET') return jsonResponse({
      recipient_revision: 2, current_document_id: null, status: 'not_submitted', versions: [],
    });
    if (p === '/api/author/payment-profile') return jsonResponse({
      directory_configured: true, can_request_payout: true, account_ownership_verified: true,
      profile: { category: 'self_employed', revision: 2, recipient: { full_name: 'Проводин Родион Александрович', inn: '770123456789' }, directory_status: 'verified', directory_reason: null, directory_revision: 2, directory_checked_at: '2026-12-01T10:00:00Z', directory_attempted_at: null, directory_next_attempt_at: null, npd_status: 'confirmed', npd_checked_at: '2026-12-10T09:00:00Z', npd_next_attempt_at: null },
    });
    if (p === '/api/author/payouts') return jsonResponse({
      available_minor: 1350000,
      payouts: [{ id: 1, amount_minor: 3200000, currency: 'RUB', status: 'paid', estimated_date: '2026-12-05', actual_transfer_date: '2026-12-05', actual_received_date: '2026-12-05', schedule_blocker: null, recipient_snapshot: { category: 'self_employed' } }],
    });
    if (p === '/api/author/payout-documents') return jsonResponse({ documents: [], data: [] });
    if (p === '/api/author/tax-documents' || p === '/api/author/payment-profile/documents') {
      const list = Array.isArray(st.taxDocs) ? st.taxDocs : [];
      if (method === 'POST') {
        const fd = init?.body instanceof FormData ? init.body : null;
        const f = fd ? fd.get('file') || fd.get('document') : null;
        const size = f && typeof f === 'object' && 'size' in f ? Number(f.size) || 24576 : 24576;
        const mime = f && typeof f === 'object' && 'type' in f && f.type ? String(f.type) : 'application/pdf';
        const nextId = Math.max(100, ...list.map(d => Number(d.id) || 0)) + 1;
        const nextRow = {
          id: nextId,
          version: list.length + 1,
          decision: null,
          category: 'self_employed',
          inn: '770123456789',
          recipient_revision: 2,
          matches_current_recipient: true,
          created_at: new Date().toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }),
          size,
          mime,
          reason: null,
          reviewed_at: null,
          reviewer_user_id: null,
        };
        const updated = [nextRow, ...list];
        st.taxDocs = updated;
        saveState(st);
        return jsonResponse({ status: 'pending', recipient_revision: 2, current_document_id: nextRow.id, versions: updated }, 201);
      }
      return jsonResponse({
        status: list.length ? (list[0].decision || 'pending') : 'not_uploaded',
        recipient_revision: 2,
        current_document_id: list[0]?.id ?? null,
        versions: list,
      });
    }
    if (p.startsWith('/api/platform/payouts')) return jsonResponse({ payouts: resultPage([]), batches: [] });
    if (p.startsWith('/api/platform/finance/communities')) return jsonResponse(resultPage([club, club2]));
    if (p.startsWith('/api/platform/finance')) return jsonResponse({
      currency: 'RUB', gross_minor: 1990000, author_minor: 1791000, commission_minor: 199000, returns_minor: 0, other_deductions_minor: 0,
      mature_minor: 1350000, immature_minor: 441000, reserved_minor: 0, paid_minor: 3200000, pending_refund_minor: 0, available_minor: 1350000,
      balance_scope: 'current_community_account', balance_at: '2026-12-16T11:30:00Z', mrr_minor: 490000, mrr_at: '2026-12-16T11:30:00Z', mrr_provenance: 'measured',
      core_conversion: null, sources: [], entries: [], payments: [], refunds: [], subscriptions: [], audits: [], exceptions: [],
    });
    if (p === '/api/participant/billing-communities') return jsonResponse({ communities: [{ id: club.id, name: club.name }] });
    if (/^\/api\/communities\/\d+\/billing-offers$/.test(p)) return jsonResponse({
      community_name: club.name,
      access_mode: 'free',
      purchase_documents: documents,
      tariffs: [
        ...(paidMeeting && q.get('kind') === 'material' ? [{ id: 8, kind:'material',subject_id:1, title:'Чек-лист запуска Telegram Mini App',amount_minor:85000, active:true }] : []),
        ...(paidMeeting && q.get('kind') === 'event' ? [{ id: 'event:42', kind: 'event', subject_id: 42, subject_title: eventObj.title, amount_minor: eventObj.price_minor, active: true }] : []),
        ...customPaidEvents,
        ...activeSubTariffs.map(t => ({
          id: t.id,
          kind: 'subscription',
          subject_id: 1,
          title: t.title || 'Клуб на месяц',
          subject_title: club.name,
          amount_minor: Number(t.amount_minor) || 490000,
          currency: 'RUB',
          period_months: Number(t.period_months) || 1,
          active: true,
          one_time: Boolean(t.one_time),
          auto_renew: !t.one_time && !st.subCanceled,
        })),
        ...(paidMeeting
          ? [{ id: 2, kind: 'offer', subject_id: 1, title: 'Индивидуальный продуктовый разбор', subject_title: 'Индивидуальный продуктовый разбор', amount_minor: 400000, offer_version:'a'.repeat(64), offer_terms:'По предварительной записи · онлайн в Zoom / Телемост', currency: 'RUB', period_months: null, active: true, one_time: true }]
          : [
              ...customOfferTariffs,
              ...customPaidMaterials,
              ...(!customPaidMaterials.some(m => m.subject_id === 9) ? [{ id: 9, kind: 'material', subject_id: 9, title: 'Запись воркшопа по юнит-экономике', subject_title: 'Запись воркшопа по юнит-экономике', amount_minor: 290000, currency: 'RUB', period_months: null, active: true, one_time: true }] : []),
            ]),
      ],
      payments: [
        ...(st.extraPayments || []),
        { id: 901, kind: 'subscription', subject_id: 1, amount_minor: 490000, period_months: 1, status: 'succeeded', fulfillment_status: 'completed', created_at: '2026-12-14T11:20:00Z', period_end: '2027-01-14T11:20:00Z' },
      ],
      refunds: st.refunds || [],
      subscriptions: [{ id: 1, auto_renew: !st.subCanceled, paid_through: st.paidThrough || '2027-01-14T11:20:00Z', grace_until: null, renewal_amount_minor: activeSubTariffs[0]?.amount_minor || 490000, renewal_period_months: activeSubTariffs[0]?.period_months || 1, renewal_currency: 'RUB' }],
    });
    if (/^\/api\/communities\/\d+\/payments$/.test(p) && method === 'POST') {
      const body = await readBody(init);
      const nextId = 902 + (st.extraPayments?.length || 0);
      const created = {
        id: nextId,
        kind: body.kind || 'subscription',
        subject_id: body.subject_id ?? 1,
        amount_minor: body.accepted_amount_minor ?? (body.kind === 'offer' ? 1500000 : 490000),
        period_months: body.accepted_period_months ?? (body.kind === 'subscription' ? 1 : null),
        status: 'succeeded',
        fulfillment_status: 'completed',
        created_at: new Date().toISOString(),
        period_end: body.kind === 'subscription' ? '2027-02-14T11:20:00Z' : null,
      };
      if (paidMeeting && body.kind === 'material') {
        if (body.accepted_amount_minor !== 85000 || body.subject_id !== 1) return jsonResponse({},409);
        Object.assign(created,{status:'pending',fulfillment_status:'pending'});
      }
      if (paidMeeting && body.kind === 'offer') {
        if (body.accepted_amount_minor!==400000 || body.accepted_offer_version!=='a'.repeat(64)) return jsonResponse({},409);
        Object.assign(created,{status:'pending',fulfillment_status:'pending'});
      }
      if(paidClub && body.entry_checkout){
        const plan=plans.find(x=>x.id===body.accepted_tariff_id);
        if (!plan || plan.amount_minor!==body.accepted_amount_minor || plan.period_months!==body.accepted_period_months) return jsonResponse({},409);
        Object.assign(created,{status:'pending',fulfillment_status:'pending',entry_return:join+'?payment_id='+created.id});
      }
      if (body.kind === 'event') {
        const targetEv = allEventsFor(1).find(ev => ev.id === Number(body.subject_id ?? 42)) || eventObj;
        const expectedPrice = body.subject_id && Number(body.subject_id) !== 42 ? Number(targetEv.price_minor) : (paidMeeting ? eventObj.price_minor : 0);
        if (!expectedPrice || body.accepted_amount_minor !== expectedPrice) return jsonResponse({}, 409);
        if (paidMeeting || Number(body.subject_id) === 42) {
          created.status = 'pending';
          created.fulfillment_status = 'pending';
          created.confirmation_url = (location.hostname === '127.0.0.1' || location.hostname === 'localhost')
            ? 'https://checkout.example.test/' + created.id
            : 'https://rodion-ux.github.io/tma/?v=' + (new URLSearchParams(location.search).get('v') || '66') + '&to=events&case=paid&receipt=' + created.id;
        } else {
          st.eventRsvps = { ...(st.eventRsvps || {}), [targetEv.id]: 'going' };
        }
      }
      const nextSubState = (created.kind === 'subscription' && !paidClub)
        ? { subCanceled: Boolean(body.accepted_one_time), paidThrough: created.period_end || '2027-02-14T11:20:00Z' }
        : {};
      saveState({ ...st, ...nextSubState, extraPayments: [created, ...(st.extraPayments || [])] });
      return jsonResponse(created);
    }
    const paymentReconcileMatch = p.match(/^\/api\/communities\/\d+\/payments\/(\d+)\/reconcile$/);
    if (paymentReconcileMatch && method === 'POST') {
      const pid = Number(paymentReconcileMatch[1]);
      const allPayments = [
        ...(st.extraPayments || []),
        { id: 901, kind: 'subscription', subject_id: 1, amount_minor: 490000, period_months: 1, status: 'succeeded', fulfillment_status: 'completed', created_at: '2026-12-14T11:20:00Z', period_end: '2027-01-14T11:20:00Z' },
      ];
      const found = allPayments.find((item) => item.id === pid) || allPayments[0];
      if (paidMeeting && found.status === 'pending') {
        found.checks = (found.checks || 0) + 1;
        if (found.checks > 1) {
          found.status = 'succeeded';
          found.fulfillment_status = 'completed';
          if(found.kind==='event')st.status = 'going';
          if(found.entry_return){found.onward={href:join+'?activation=goal'};st.entryPurchased=true;}
        }
        saveState(st);
      }
      return jsonResponse({
        payment: found,
        recovery: found.status === 'succeeded' ? 'succeeded' : found.status === 'canceled' ? 'canceled' : 'active',
      });
    }
    const paymentDetailMatch = p.match(/^\/api\/communities\/\d+\/payments\/(\d+)$/);
    if (paymentDetailMatch && method === 'GET') {
      const pid = Number(paymentDetailMatch[1]);
      const allPayments = [
        ...(st.extraPayments || []),
        { id: 901, kind: 'subscription', subject_id: 1, amount_minor: 490000, period_months: 1, status: 'succeeded', fulfillment_status: 'completed', created_at: '2026-12-14T11:20:00Z', period_end: '2027-01-14T11:20:00Z' },
      ];
      return jsonResponse(allPayments.find((item) => item.id === pid) || allPayments[0]);
    }
    if (/^\/api\/communities\/\d+\/subscription$/.test(p)) {
      if (method === 'DELETE') { st.subCanceled = true; saveState(st); return jsonResponse({ ok: true }); }
      return jsonResponse({ subscription: { id: 1, auto_renew: !st.subCanceled, paid_through: st.paidThrough || '2027-01-14T11:20:00Z', grace_until: null, renewal_amount_minor: activeSubTariffs[0]?.amount_minor || 490000, renewal_period_months: activeSubTariffs[0]?.period_months || 1, renewal_currency: 'RUB' } });
    }
    if (/^\/api\/communities\/\d+\/payments\/\d+\/refunds$/.test(p) && method === 'POST') {
      const body = await readBody(init);
      const next = [...(st.refunds || []), { id: 70 + (st.refunds?.length || 0), payment_id: Number(p.split('/').at(-2)), status: 'requested', reason: body.reason || 'Запрос возврата', amount_minor: 490000, created_at: new Date().toISOString() }];
      saveState({ ...st, refunds: next });
      return jsonResponse({ ok: true });
    }
    if (p === '/api/participant/home') return jsonResponse({ user, unavailable_memberships: [] });
    // The participant and author views use the same local records.
    const taxonomyClubId = Number(p.match(/communities\/(\d+)/)?.[1] || 1);
    const { types = defaultTypes, tags = defaultTags } = st.feedTaxonomy?.[taxonomyClubId] ?? {};
    const fileRoute = p.match(/^\/api\/(participant|admin)\/communities\/(\d+)\/feed\/attachments(?:\/([\w-]+))?$/);
    if (fileRoute) {
      const [, role, communityId, uploadId] = fileRoute;
      if (method === 'DELETE' && uploadId) {
        const entry = feedFiles.get(uploadId);
        if (entry && !entry.published && entry.communityId === communityId && entry.role === role) {
          URL.revokeObjectURL(entry.url);
          feedFiles.delete(uploadId);
        }
        return jsonResponse({ok:true});
      }
      const file = init.body instanceof FormData && init.body.get('file');
      if (method !== 'POST' || !(file instanceof File) || !file.size) return jsonResponse({message:'Выберите непустой файл.'},422);
      const kind = /^image\/(jpeg|png|webp)$/.test(file.type) ? 'image'
        : /\.(mp4|mov|m4v|webm)$/i.test(file.name) ? 'video'
        : /\.(pdf|docx?)$/i.test(file.name) ? 'file' : null;
      if (!kind || file.size > ({image:5, video:50, file:20})[kind]*1024*1024) return jsonResponse({message:'Проверьте формат и размер вложения.'},422);
      const id = crypto.randomUUID();
      const blob = file.slice(0, file.size, kind === 'file' ? 'application/octet-stream' : file.type);
      const url = URL.createObjectURL(blob);
      const attachment = {id, kind, mime:file.type, size:file.size, filename:file.name, url, expires_at:new Date(Date.now()+3600000).toISOString()};
      feedFiles.set(id, {url, attachment, communityId, role, blob});
      return jsonResponse({attachment},201);
    }
    const demoPosts = st.posts ?? defaultPosts;
    if (st.posts && /\/(feed|dashboard)(\/|$)/.test(p)) {
      for (const post of demoPosts) {
        if (post.attachments?.some(item=>item.localId)) post.attachments = (await Promise.all(post.attachments.map(restoreAttachment))).filter(Boolean);
      }
    }
    const commentsFor = id => [...(id === 1 ? comments : []), ...(st.commentsByPost?.[id] ?? [])]
      .map(row => ({ ...row, can_edit:row.author?.id === user.id && row.can_delete === true, hidden: Boolean(st.hiddenComments?.[row.id]) }));
    async function savePost(data, current) {
      if (data.attachments) {
        const files = [];
        for (const item of data.attachments) {
          if (item.kind === 'link') { files.push({...item,id:files.length+1}); continue; }
          const entry = feedFiles.get(item.upload_id);
          if (!entry?.attachment || entry.attachment.kind !== item.kind || Number(entry.communityId) !== taxonomyClubId ||
              entry.role !== p.split('/')[2] || Date.parse(entry.attachment.expires_at) <= Date.now()) {
            return jsonResponse({message:'Загрузите вложение повторно.'},422);
          }
          files.push({...entry.attachment, localId:item.upload_id, id:files.length+1});
        }
        for (const item of files.filter(f=>f.localId)) {
          const entry = feedFiles.get(item.localId);
          try {
            await storeFeedMedia(item.localId,await entry.blob.arrayBuffer());
          } catch { /* Private webviews can limit storage to the current session. */ }
          entry.published = true;
        }
        data.attachments = files;
      }
      const now = new Date().toISOString();
      const post = {
        ...(current ?? {
          id: Math.max(100, ...demoPosts.map(item => item.id)) + 1, community_id: 1,
          author: { id: user.id, name: st.profile?.display_name || user.name, profession: st.profile?.profession || 'Основатель продукта' },
          created_at: now, comment_count: 0, reactions: [],
        }),
        body: data.body, body_marks: data.body_marks || [],
        is_introduction: current?.is_introduction ?? !!data.is_introduction,
        type: types.find(t => t.id === Number(data.type_id)) || types[0],
        tags: tags.filter(t => data.tag_ids?.includes(t.id)),
        attachments: data.attachments ?? current?.attachments ?? [],
        updated_at: now,
      };
      st.posts = current ? demoPosts.map(item => item.id === current.id ? post : item) : [post, ...demoPosts];
      saveState(st);
      return jsonResponse({ post });
    }
    function offerLeads(id) {
      const leadProfiles = [
        { photo_url: null, biography: 'Руковожу продуктовой командой в B2B SaaS. Запустила 3 новых направления с нуля до $1M ARR.', city: 'Москва', niche: 'Продукт', competencies: ['Продуктовая стратегия', 'Исследования', 'Рост', 'Юнит-экономика'], request: 'Ищу опыт запуска платных подписок в Telegram Mini App и кейсы удержания.', help: 'Помогу разобрать воронку активации, приоритизацию бэклога и структуру интервью с клиентами.' },
        { photo_url: null, biography: 'Основатель дизайн-студии и продуктовый дизайнер. Специализируюсь на дизайн-системах и мобильных продуктах.', city: 'Санкт-Петербург', niche: 'Дизайн', competencies: ['UX-дизайн', 'Дизайн-системы', 'Прототипирование'], request: 'Ищу сильного продакта или фаундера для обмена опытом по AI-инструментам.', help: 'Разберу интерфейс вашего продукта, подскажу, как упростить онбординг и поднять конверсию.' },
      ];
      const list = id === 1 ? ['Дарья Смирнова', 'Иван Петров'].map((display_name, i) => ({
        id: i + 1, user_id: i + 2, display_name, contacts: { email: ['daria@example.test', 'ivan@example.test'][i], telegram: null },
        created_at: '2026-12-15T10:00:00Z', profile: leadProfiles[i],
      })) : [];
      const created = st.applications?.[id] ?? (id === 1 && st.offerApplied ? '2026-12-16T10:00:00Z' : null);
      if (created) list.unshift({
        id: id + 2, user_id: user.id, display_name: st.profile?.display_name || user.name,
        contacts: { email: user.email, telegram: null }, created_at: created, profile: st.profile ? { photo_url: st.profile.photo_url || null, biography: st.profile.biography || '', city: st.profile.city || '', niche: st.profile.niche || '', competencies: st.profile.competencies || [], request: st.profile.request || '', help: st.profile.help || '' } : null,
      });
      return list.map(row => ({ ...row, seen_at: st.seenLeads?.[row.id] || null }));
    }
    const adminMatch = p.match(/^\/api\/admin\/communities\/(\d+)(\/.*)?$/);
    if (adminMatch) {
      const cid = Number(adminMatch[1]);
      const sub = adminMatch[2] || '';
      const description = st.clubDescriptions?.[cid];
      const aSettings = {
        id: cid, name: clubFor(cid).name, slug: cid === 2 ? club2.slug : club.slug,
        positioning_complete: cid === 1, competency_suggestions: ['Продуктовая стратегия', 'Исследования', 'UX-дизайн'],
        positioning: { ...community.positioning, ...description?.positioning },
        author_card: { biography: 'Продуктовый дизайнер и основатель КлабХаба.', credentials: '10+ лет в продуктовом дизайне' },
        storefront_publication: { published: true, show_totals: true, name: 'Родион Проводин', biography: 'Продуктовый дизайнер и основатель КлабХаба.', facts: { countries: 8, project_reviews_per_year: 48, matches_per_day: 12 } },
        branding: { custom_colors_enabled: false, custom_logo_enabled: st.customLogoEnabled?.[cid] ?? true, name: cid === 2 ? club2.name : club.name, accent_color: '#f97316', accent_color_end: '#e6550a', accent_gradient_angle: 135, welcome_text: 'Добро пожаловать в клуб! Начните со знакомства и ближайшего разбора.', logo_url: st.communityLogos?.[cid] ?? null },
        legal_versions: [{ id: 1, kind: 'rules', version: 2, content: 'Правила сообщества: уважаем друг друга, делимся опытом без спама.', created_at: '2026-12-10T10:00:00Z' }],
      };
      if (description) aSettings.branding = { ...aSettings.branding, name: description.name, welcome_text: description.welcome_text };
      if (sub === '/enter') return jsonResponse({ ok: true });
      if (sub === '/settings') return jsonResponse(aSettings);
      if (sub === '/branding' && method === 'PUT') {
        const body = await readBody(init);
        st.customLogoEnabled = { ...(st.customLogoEnabled || {}), [cid]: body.custom_logo_enabled !== false };
        saveState(st);
        return jsonResponse({ branding: { ...aSettings.branding, custom_logo_enabled: st.customLogoEnabled[cid] } });
      }
      if (sub === '/logo' && method === 'POST') {
        let logoUrl = st.communityLogos?.[cid] || null;
        if (init?.body instanceof FormData) {
          const f = init.body.get('image');
          if (f && typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
            try {
              const bmp = await createImageBitmap(f);
              const maxSide = 256;
              const scale = Math.min(1, maxSide / Math.max(bmp.width || 1, bmp.height || 1));
              const w = Math.max(1, Math.round(bmp.width * scale));
              const h = Math.max(1, Math.round(bmp.height * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(bmp, 0, 0, w, h);
                logoUrl = canvas.toDataURL('image/webp', 0.88);
              }
              bmp.close();
            } catch { /* Fall back to FileReader below. */ }
          }
          if (!logoUrl && f && typeof FileReader !== 'undefined') {
            logoUrl = await new Promise((resolve) => {
              const r = new FileReader();
              r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
              r.onerror = () => resolve(null);
              r.readAsDataURL(f);
            });
          }
        }
        logoUrl = logoUrl || 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="24" fill="#fa9b28"/><text x="48" y="60" font-size="36" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">ПС</text></svg>');
        st.communityLogos = { ...(st.communityLogos || {}), [cid]: logoUrl };
        saveState(st);
        return jsonResponse({ logo_url: logoUrl });
      }
      if (sub === '/analytics') return jsonResponse({
        admission_readiness: { platform_documents_ready: true, missing_platform_documents: [] },
        launch: { positioning: cid === 1, branding: cid === 1, documents: cid === 1, access: true, publication: cid === 1, material: cid === 1, event: cid === 1 },
        calculated_at: '2026-12-16T11:30:00Z', cutoff: '2026-12-16T11:30:00Z', stale: false,
        members: { total: cid === 1 ? 2 : 0, active7: cid === 1 ? 2 : 0 },
        weekly: { posts: 14, rsvp: 19, matches: 8 },
        funnel: [
          { key: 'entered', count: 32, status: 'measured' }, { key: 'activated', count: 27, status: 'measured' },
          { key: 'engaged', count: 24, status: 'measured' }, { key: 'rsvp', count: 19, status: 'measured' },
          { key: 'attended', count: 15, status: 'measured' }, { key: 'offer', count: 9, status: 'measured' }, { key: 'paid', count: 6, status: 'measured' },
        ],
        qualification: null,
      });
      if (sub === '/access') {
        if (method === 'PUT') {
          const body = await readBody(init);
          st.accessMode = body.mode || 'free';
          saveState(st);
        }
        return jsonResponse({
          community_id: cid, mode: st.accessMode || 'free', checklist: ['profile', 'introduction', 'event'],
          catalogue: [{ key: 'profile', label: 'Заполнить профиль', available: true }, { key: 'introduction', label: 'Представиться в ленте', available: true }],
          entry_url: 'https://rodion-ux.github.io/tma/?to=start', telegram_entry_url: 'https://t.me/edplacestage_bot/app?startapp=start',
          admission_readiness: { platform_documents_ready: true, missing_platform_documents: [] },
          payment_readiness: { status: 'ready', tariffs: [{ title: 'Клуб на месяц', amount_minor: 490000, period_months: 1 }] },
        });
      }
      if (sub === '/participant-invitations') {
        const baseRows = [{ id: 101, community_id: cid, created_at: '2026-12-12T10:00:00Z', expires_at: null, use_limit: 50, use_count: 2, revoked_at: st.revokedInvites?.[101] || null }, ...(st.extraInvites || [])];
        if (method === 'POST') {
          const body = await readBody(init);
          const invitation = { id: 102 + (st.extraInvites?.length || 0), community_id: cid, created_at: new Date().toISOString(), expires_at: body.expires_at ?? null, use_limit: body.use_limit ?? null, use_count: 0, revoked_at: null };
          st.extraInvites = [invitation, ...(st.extraInvites || [])];
          saveState(st);
          return jsonResponse({ invitation, link: `https://rodion-ux.github.io/tma/?to=start&invite=${invitation.id}`, telegram_link: `https://t.me/edplacestage_bot/app?startapp=invite_${invitation.id}` });
        }
        return jsonResponse({ data: baseRows });
      }
      const inviteRedemptionsMatch = sub.match(/^\/participant-invitations\/(\d+)\/redemptions$/);
      if (inviteRedemptionsMatch) {
        if (Number(inviteRedemptionsMatch[1]) !== 101 || Number(q.get('page') || 1) > 1) {
          return jsonResponse({ data: [], has_more: false });
        }
        return jsonResponse({
          data: [
            { name: 'Дарья Смирнова', email: 'daria@example.test', joined_at: '2026-12-14T11:20:00Z' },
            { name: 'Иван Петров', email: 'ivan@example.test', joined_at: '2026-12-15T09:10:00Z' },
          ],
          has_more: false,
        });
      }
      const inviteDeleteMatch = sub.match(/^\/participant-invitations\/(\d+)$/);
      if (inviteDeleteMatch && method === 'DELETE') {
        const iid = Number(inviteDeleteMatch[1]);
        const revoked_at = new Date().toISOString();
        st.revokedInvites = { ...(st.revokedInvites || {}), [iid]: revoked_at };
        saveState(st);
        return jsonResponse({ invitation: { id: iid, community_id: cid, created_at: '2026-12-12T10:00:00Z', expires_at: null, use_limit: 50, use_count: 2, revoked_at }, link: null, telegram_link: null });
      }
      if (['/welcome', '/welcome/publish', '/welcome/preview'].includes(sub)) {
        const body = method !== 'GET' ? await readBody(init) : {};
        const current = st.welcomeDrafts?.[cid] || {
          revision: 4, published_version_id: 12, home_blocks: { events: true, discussions: true, offer: true },
        };
        if (sub === '/welcome/preview') return jsonResponse({ screens: [], video: null, community: clubFor(cid), branding: aSettings.branding, checklist: [], dashboard: { community: clubFor(cid), branding: aSettings.branding, access_mode: 'free', member_total: 2, event_total: allEventsFor(cid).length, home_blocks: body.home_blocks || current.home_blocks, checklist: [], next_action: null, welcome_completed: true }, today: { event: allEventsFor(cid)[0] || eventObj, person: null, post: defaultPosts[0] } });
        let draft = current;
        if (method !== 'GET') {
          if (body.revision !== current.revision) return jsonResponse({ message: 'Обновите черновик.' }, 409);
          const publish = sub === '/welcome/publish';
          draft = {
            revision: current.revision + 1,
            home_blocks: publish ? current.home_blocks : body.home_blocks,
            published_version_id: current.published_version_id + Number(publish),
          };
          st.welcomeDrafts = { ...st.welcomeDrafts, [cid]: draft };
          if (publish) st.publishedBlocks = { ...st.publishedBlocks, [cid]: draft.home_blocks };
          saveState(st);
        }
        return jsonResponse({ ...draft, screens: [{ id: 's1', type: 'welcome', title: 'Добро пожаловать', body: 'Короткое знакомство с ритмом и правилами клуба.' }], video: null, source: { positioning: aSettings.positioning, branding: aSettings.branding, community: clubFor(cid) } });
      }
      if (sub === '/storefront' || sub === '/storefront/publish') {
        const body = method !== 'GET' ? await readBody(init) : {};
        const baseDraft = { name: aSettings.name, welcome_text: aSettings.branding.welcome_text, positioning: aSettings.positioning, hero_slides: [{ title: 'Живые разборы каждую неделю', body: 'Приносите реальные задачи.' }], hero_cards: [{ title: 'Познакомиться с коллегами', body: 'Подбор по целям' }], show_logo: true, show_portrait: true, show_participants: true, show_materials: true, author_name: 'Родион Проводин', biography: aSettings.author_card.biography, facts: { countries: 8, project_reviews_per_year: 48, matches_per_day: 12 }, visibility: { about: true, author: true, facts: true }, ...(st.storefrontDraft?.[cid] || {}) };
        let version = st.storefrontVersion?.[cid] || 4;
        const token = () => 'demo-' + version;
        if (method !== 'GET') {
          if (body.version !== version || body.review_token !== token()) return jsonResponse({ message: 'Обновите витрину.' }, 409);
          if (body.draft) st.storefrontDraft = { ...st.storefrontDraft, [cid]: body.draft };
          if (sub === '/storefront/publish') st.demoStorefront = { ...st.demoStorefront, [cid]: baseDraft };
          st.storefrontVersion = { ...st.storefrontVersion, [cid]: ++version };
          saveState(st);
        }
        return jsonResponse({ version, published: true, review_token: token(), slug: 'product', access_mode: 'free', draft: { ...baseDraft, ...(body.draft || {}) }, preview_assets: { logo_url: aSettings.branding.logo_url, portrait_url: null, metrics: { participants: 2, materials: 14 } } });
      }
      if (sub === '/offer-notifications') {
        const ids = cid === 1 ? [1, ...(st.extraOffers || []).map(row => row.id)] : [];
        return jsonResponse({ unread_count: ids.flatMap(offerLeads).filter(row => !row.seen_at).length });
      }
      if (sub === '/events/calendar') {
        const reqMonth = q.get('month') || '2027-01';
        const reqDay = q.get('day') || '';
        const clubEvents = allEventsFor(cid);
        const monthEvents = clubEvents.filter(ev => (ev.local_starts_at || '').slice(0, 7) === reqMonth);
        const day_totals = {};
        for (const ev of monthEvents) {
          const dayKey = (ev.local_starts_at || '').slice(0, 10);
          if (dayKey) day_totals[dayKey] = (day_totals[dayKey] || 0) + 1;
        }
        const data = reqDay ? monthEvents.filter(ev => (ev.local_starts_at || '').slice(0, 10) === reqDay) : monthEvents;
        return jsonResponse({
          ...resultPage(data),
          rituals: [],
          ritual_last_page: 1,
          day_totals,
        });
      }
      if (/^\/events\/\d+\/rsvps\/export$/.test(sub)) {
        const csv = '\uFEFFИмя,Почта,Ответ,Посещение\nДарья Смирнова,daria@example.test,Иду,Нет\n';
        return new Response(csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="event-42-rsvps.csv"',
          },
        });
      }
      if (sub === '/events') {
        if (method === 'POST') {
          const body = await readBody(init);
          const clubEvents = allEventsFor(cid);
          const nextId = Math.max(42, ...clubEvents.map(ev => Number(ev.id) || 0)) + 1;
          const localStarts = body.local_starts_at || '2027-01-25T18:00';
          const created = {
            ...eventObj,
            ...body,
            id: nextId,
            community_id: cid,
            local_starts_at: localStarts,
            starts_at: localToIso(localStarts),
            tz: body.tz || 'Europe/Moscow',
            price_minor: Number(body.price_minor) || 0,
            currency: 'RUB',
            capacity: body.capacity === '' || body.capacity === null || body.capacity === undefined ? null : Number(body.capacity),
            from_participant: false,
            going_day_reminder: body.going_day_reminder !== false,
            going_hour_reminder: body.going_hour_reminder !== false,
            maybe_day_reminder: Boolean(body.maybe_day_reminder),
          };
          if (cid === 1) st.customEvents = [...(st.customEvents || []), created];
          else st.customEventsByClub = { ...(st.customEventsByClub || {}), [cid]: [...(st.customEventsByClub?.[cid] || []), created] };
          saveState(st);
          return jsonResponse({ event: created }, 201);
        }
        const clubEvents = allEventsFor(cid).filter(ev => (!q.get('format') || q.get('format') === ev.format) && matches(ev.title || '', ev.agenda || ''));
        const day_totals = {};
        for (const ev of clubEvents) {
          const dayKey = (ev.local_starts_at || '').slice(0, 10);
          if (dayKey) day_totals[dayKey] = (day_totals[dayKey] || 0) + 1;
        }
        return jsonResponse({ ...resultPage(clubEvents), rituals: [], ritual_last_page: 1, day_totals });
      }
      const adminEventMatch = sub.match(/^\/events\/(\d+)$/);
      if (adminEventMatch) {
        const eid = Number(adminEventMatch[1]);
        const clubEvents = allEventsFor(cid);
        const existing = clubEvents.find(ev => ev.id === eid);
        if (!existing) return jsonResponse({}, 404);
        if (method === 'DELETE') {
          if (eid === 42) st.deletedEvents = { ...(st.deletedEvents || {}), 42: true };
          else if (cid === 1) st.customEvents = (st.customEvents || []).filter(ev => ev.id !== eid);
          else st.customEventsByClub = { ...(st.customEventsByClub || {}), [cid]: (st.customEventsByClub?.[cid] || []).filter(ev => ev.id !== eid) };
          saveState(st);
          return jsonResponse({ ok: true });
        }
        if (method === 'PUT') {
          const body = await readBody(init);
          const localStarts = body.local_starts_at || existing.local_starts_at || '2027-01-18T18:00';
          const updated = {
            ...existing,
            ...body,
            id: eid,
            local_starts_at: localStarts,
            starts_at: localToIso(localStarts),
            price_minor: body.price_minor !== undefined ? (Number(body.price_minor) || 0) : (existing.price_minor || 0),
          };
          if (eid === 42) st.eventEdits = { ...(st.eventEdits || {}), 42: updated };
          else if (cid === 1) st.customEvents = (st.customEvents || []).map(ev => ev.id === eid ? updated : ev);
          else st.customEventsByClub = { ...(st.customEventsByClub || {}), [cid]: (st.customEventsByClub?.[cid] || []).map(ev => ev.id === eid ? updated : ev) };
          saveState(st);
          return jsonResponse({ event: updated });
        }
        return jsonResponse({ event: existing });
      }
      const rosterMatch = sub.match(/^\/events\/(\d+)\/rsvps(?:\/(\d+)\/attendance)?$/);
      if (rosterMatch) {
        const eid = Number(rosterMatch[1]);
        const attendanceRowId = rosterMatch[2] ? Number(rosterMatch[2]) : null;
        const targetEv = allEventsFor(cid).find(ev => ev.id === eid) || eventObj;
        const myStatus = eid === 42 ? st.status : st.eventRsvps?.[eid];
        const myGoing = ['going', 'maybe'].includes(myStatus);
        const baseRows = eid === 42 ? [
          { id: 1, user_id: 2, name: 'Дарья Смирнова', email: 'daria@example.test', status: 'going', attended_at: null, attendance_marked_at: null, attendance_marked_by: null, created_at: '2026-12-14T10:00:00Z', updated_at: '2026-12-14T10:00:00Z' },
          { id: 2, user_id: 3, name: 'Иван Петров', email: 'ivan@example.test', status: 'going', attended_at: null, attendance_marked_at: null, attendance_marked_by: null, created_at: '2026-12-14T12:15:00Z', updated_at: '2026-12-14T12:15:00Z' },
          { id: 3, user_id: 4, name: 'Анна Соколова', email: 'anna@example.test', status: 'going', attended_at: null, attendance_marked_at: null, attendance_marked_by: null, created_at: '2026-12-15T08:30:00Z', updated_at: '2026-12-15T08:30:00Z' },
          { id: 4, user_id: 5, name: 'Максим Орлов', email: 'maxim@example.test', status: 'maybe', attended_at: null, attendance_marked_at: null, attendance_marked_by: null, created_at: '2026-12-15T14:10:00Z', updated_at: '2026-12-15T14:10:00Z' },
        ] : [];
        const rows = [
          ...baseRows,
          ...(myGoing ? [{ id: 5, user_id: user.id, name: user.name, email: user.email, status: myStatus, attended_at: null, attendance_marked_at: null, attendance_marked_by: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }] : []),
        ].map(row => {
          const saved = st.attendance?.[`${eid}:${row.id}`] || (eid === 42 ? st.attendance?.[row.id] : null);
          if (!saved) return row;
          const { attended_at, attendance_marked_at, attendance_marked_by, updated_at } = saved;
          return { ...row, attended_at, attendance_marked_at, attendance_marked_by, updated_at };
        });
        if (attendanceRowId && method === 'PUT') {
          const row = rows.find(item => item.id === attendanceRowId);
          if (!row) return jsonResponse({}, 404);
          const now = new Date().toISOString();
          Object.assign(row, { attended_at: (await readBody(init)).attended ? now : null, attendance_marked_at: now, attendance_marked_by: user.id, updated_at: now });
          const { attended_at, attendance_marked_at, attendance_marked_by, updated_at } = row;
          const patch = { attended_at, attendance_marked_at, attendance_marked_by, updated_at };
          st.attendance = { ...st.attendance, [`${eid}:${row.id}`]: patch, ...(eid === 42 ? { [row.id]: patch } : {}) };
          saveState(st);
          return jsonResponse({ attendance: row, event_id: eid });
        }
        const data = rows.filter(row => (!status || row.status === status) && matches(row.name, row.email));
        return jsonResponse({ ...resultPage(data), event: targetEv, deleted_at: null, event_total: rows.length, going_count: rows.filter(r => r.status === 'going').length, maybe_count: rows.filter(r => r.status === 'maybe').length, attended_count: rows.filter(r => r.attended_at).length, next_ritual: null });
      }
      const candidates = sub === '/members/candidates/introductions' || sub === '/members/candidates/request-results';
      if (candidates || sub === '/members' || sub === '/crm/members') {
        const rows = [{ user_id: 2, name: 'Дарья Смирнова', email: 'daria@example.test', status: 'active', membership_status: 'active', author_participation: false, removed: false, manual_granted: false, manual_revoked: false, access: true, subscription_status: 'active', activity7: 9, activity30: 28, last_action: 'feed_post_created', last_action_at: '2026-12-16T10:15:00Z', welcome_completed: true, checklist: [] }, { user_id: 3, name: 'Иван Петров', email: 'ivan@example.test', status: 'active', membership_status: 'active', author_participation: false, removed: false, manual_granted: true, manual_revoked: false, access: true, subscription_status: null, activity7: 5, activity30: 14, last_action: 'event_rsvp_changed', last_action_at: '2026-12-15T18:40:00Z', welcome_completed: true, checklist: [] }];
        if (candidates) {
          const data = rows.filter(row => row.user_id !== Number(q.get('exclude')) && matches(row.name, row.email))
            .map(({ user_id, name, email }) => ({ user_id, name, email }));
          return jsonResponse({ data, meta: { current_page: 1, last_page: 1, total: data.length } });
        }
        const data = rows.filter(row => (!status || row.status === status) && matches(row.name, row.email)
          && (!q.get('access') || row.access === (q.get('access') === 'granted')));
        const sort = q.get('sort') || 'name';
        data.sort((a, b) => String(a[sort]).localeCompare(String(b[sort]), 'ru', { numeric: true }) * (q.get('direction') === 'desc' ? -1 : 1));
        return jsonResponse({ data, meta: { current_page: 1, last_page: 1, total: data.length }, calculated_at: '2026-12-16T11:30:00Z' });
      }
      if (sub === '/value-question') return jsonResponse({
        paid_users: 1, answered_users: 0, unanswered_users: 1, distribution: [],
      });
      const memberDetailMatch = sub.match(/^\/(?:crm\/)?members\/(\d+)$/);
      if (memberDetailMatch) {
        const uid = Number(memberDetailMatch[1]);
        const isIvan = uid === 3;
        return jsonResponse({
          member: {
            user_id: uid,
            name: isIvan ? 'Иван Петров' : 'Дарья Смирнова',
            email: isIvan ? 'ivan@example.test' : 'daria@example.test',
            status: 'active',
            membership_status: 'active',
            author_participation: false,
            removed: false,
            manual_granted: isIvan,
            manual_revoked: false,
            access: true,
            subscription_status: isIvan ? null : 'active',
            activity7: isIvan ? 5 : 9,
            activity30: isIvan ? 14 : 28,
            last_action: isIvan ? 'event_rsvp_changed' : 'feed_post_created',
            last_action_at: '2026-12-16T10:15:00Z',
            welcome_completed: true,
            checklist: [
              { key: 'profile', label: 'Заполнить профиль', available: true, completed: true },
              { key: 'introduction', label: 'Представиться в ленте', available: true, completed: !isIvan },
            ],
            profile: {
              display_name: isIvan ? 'Иван Петров' : 'Дарья Смирнова',
              city: isIvan ? 'Санкт-Петербург' : 'Москва',
              niche: isIvan ? 'Product Design' : 'B2B SaaS',
              competencies: isIvan ? ['UX-дизайн', 'Дизайн-системы'] : ['Продуктовая стратегия', 'Исследования', 'Рост'],
              help: isIvan ? 'Разберу интерфейс вашего продукта.' : 'Помогу разобрать воронку активации и приоритизацию бэклога.',
              request: isIvan ? 'Ищу продакта для обмена опытом по AI.' : 'Ищу опыт запуска платных подписок в Telegram Mini App.',
            },
            materials: [{ id: 1, title: 'Чек-лист запуска Telegram Mini App', manual_granted: isIvan }],
          },
          calculated_at: '2026-12-16T11:30:00Z',
        });
      }
      if (sub.match(/^\/(?:crm\/)?members\/\d+\/materials\/\d+$/)) return jsonResponse({ ok: true });
      if (sub === '/applications/501' && method === 'PUT') {
        st.review = (await readBody(init)).decision;
        saveState(st);
        return jsonResponse({ ok: true });
      }
      if (sub === '/applications') return jsonResponse({ applications: [{ id: 501, user_id: 9, decision: st.review || 'pending', profile: { display_name: 'Максим Орлов', city: 'Москва', request: 'Разобрать стратегию' }, answers: [] }], has_more: false });
      if (sub === '/cohorts' || sub.startsWith('/cohorts/')) {
        const people = [{ id: 2, name: 'Дарья Смирнова', email: 'daria@example.test' }, { id: 3, name: 'Иван Петров', email: 'ivan@example.test' }, { id: 4, name: 'Анна Соколова', email: 'anna@example.test' }];
        const groups = st.groups ??= {};
        const rows = groups[cid] ??= [
          { id: 1, community_id: cid, name: 'Поток «Запуск 2026»', description: 'Участники первого запуска клуба', members: [2,3] },
          { id: 2, community_id: cid, name: 'Менторы и эксперты', description: 'Приглашённые практики для разборов', members: [4] },
          ...(st.extraCohorts || []).filter(r=>r.community_id===cid).map((r,i)=>({...r,id:3+i,members:[]})),
        ];
        const info = row => ({ ...row, member_count: row.members.length });
        const [, , id, list, person] = sub.split('/');
        if (!id && method === 'GET') return jsonResponse(resultPage(rows.filter(row => matches(row.name, row.description)).map(info)));
        const row = rows.find(r => r.id === Number(id));
        if (id && !row) return jsonResponse({}, 404);
        if (list === 'members') {
          if (method === 'PUT') {
            row.members = row.members.filter(uid=>uid!==Number(person));
            if ((await readBody(init)).enabled) row.members.push(Number(person));
            saveState(st);
            return jsonResponse({ ok: true });
          }
          return jsonResponse(resultPage(people.filter(r => row.members.includes(r.id) !== (q.get('available') === '1') && matches(r.name,r.email))));
        }
        if (method === 'DELETE') {
          groups[cid] = rows.filter(r=>r!==row);
          saveState(st);
          return jsonResponse({ ok: true });
        }
        const body = await readBody(init);
        const changed = row || { id: Math.max(0,...rows.map(r=>r.id))+1, community_id: cid, members: [] };
        Object.assign(changed, {name:body.name,description:body.description});
        if (!row) rows.unshift(changed);
        saveState(st);
        return jsonResponse({cohort:info(changed)});
      }
      if (sub === '/curriculum' || sub.startsWith('/curriculum/')) {
        const periods = [
          { id: 1, title: 'Декабрь · Фундамент продукта', theme: 'От глубинных интервью и проверки спроса до понятного первого экрана Mini App.', starts_on: '2026-12-01', ends_on: '2026-12-31', position: 1, task: 'Пройдите чек-лист запуска и поделитесь в ленте 3 главными инсайтами из интервью.', status: 'published', completed: true, materials: [{ id: 1, title: 'Чек-лист запуска Telegram Mini App' }], events: [{ id: 42, title: eventObj.title }] },
          { id: 2, title: 'Январь · Активация и рост', theme: 'Как удерживать участников в клубе, строить ритуалы и экономику подписок.', starts_on: '2027-01-01', ends_on: '2027-01-31', position: 2, task: 'Соберите 3 гипотезы активации на первую неделю и принесите на разбор.', status: 'published', completed: false, materials: [], events: [] },
        ];
        if (method === 'POST' || method === 'PUT') {
          const body = await readBody(init);
          return jsonResponse({ period: { ...periods[0], ...body, id: body.id || 3, materials: [], events: [] } });
        }
        if (method === 'DELETE') return jsonResponse({ ok: true });
        return jsonResponse({ data: cid === 1 ? periods : [], progress: { total: 2, completed: 1 }, can_configure: true, featured_materials: [{ id: 1, title: 'Чек-лист запуска Telegram Mini App' }], materials: [{ id: 1, title: 'Чек-лист запуска Telegram Mini App' }], events: [{ id: 42, title: eventObj.title }] });
      }
      if (sub === '/offers' || /^\/offers\/\d+/.test(sub)) {
        const offer = { id: 1, community_id: cid, title: 'Индивидуальный продуктовый разбор', description: '60 минут разбора вашего продукта 1-на-1: воронка активации, онбординг, удержание и монетизация.', terms: 'По предварительной записи · онлайн в Zoom / Телемост', status: 'published', published: true, price_minor: 1500000, currency: 'RUB', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-15T14:20:00Z', ...(st.savedOffer || {}) };
        const all = (cid === 1 ? [offer, ...(st.extraOffers || [])] : []).map(row => {
          const rows = offerLeads(row.id);
          return { ...row, unread_count: rows.filter(item => !item.seen_at).length, leads_count: rows.length };
        });
        const id = Number(sub.split('/')[2]);
        if (sub === '/offers' && method === 'GET') return jsonResponse(resultPage(all.filter(row => matches(row.title) && (!status || (status === 'current' ? row.status !== 'archived' : status === row.status)))));
        if (sub === '/offers' || /^\/offers\/\d+$/.test(sub)) {
          const current = all.find(r=>r.id===id);
          if (id && !current) return jsonResponse({},404);
          if (method === 'GET') return jsonResponse({offer:current});
          const body = await readBody(init);
          if (current?.status === 'archived') return jsonResponse({},409);
          if (body.status==='published' && all.some(r=>r.id!==id && r.status==='published')) return jsonResponse({code:'offer_publication_conflict'},409);
          const now = new Date().toISOString();
          const saved = { ...(current || {id:Math.max(...all.map(r=>r.id))+1,community_id:cid,created_at:now,unread_count:0,leads_count:0}), ...body, published:body.status==='published', updated_at:now };
          if (saved.id===1) st.savedOffer = saved;
          else st.extraOffers = [saved,...(st.extraOffers || []).filter(r=>r.id!==id)];
          if (body.amount_minor) {
            (st.offerTariffs ??= {})[saved.id] = {
              id: saved.id + 10,
              version: 1,
              seller_user_id: user.id,
              kind: 'offer',
              subject_id: saved.id,
              title: saved.title,
              subject_title: saved.title,
              amount_minor: Number(body.amount_minor),
              offer_version: 'v' + String(saved.id).padStart(63, '0'),
              offer_terms: saved.terms,
              active: true,
            };
          }
          if (st.offerTariffs?.[saved.id]) {
            st.offerTariffs[saved.id] = { ...st.offerTariffs[saved.id], title: saved.title, subject_title: saved.title, offer_terms: saved.terms };
          }
          saveState(st);
          return jsonResponse({offer:saved});
        }
        if (!all.some(row => row.id === id)) return jsonResponse({}, 404);
        const leads = offerLeads(id);
        const unread_count = leads.filter(item => !item.seen_at).length;
        if (sub.endsWith('/leads')) {
          const data = leads.filter(row => matches(row.display_name, row.contacts.email) && (!status || status === (row.seen_at ? 'read' : 'unread')));
          return jsonResponse({ ...resultPage(data), lead_total: leads.length, unread_count });
        }
        const leadId = Number(sub.split('/')[4]);
        if (leadId && !leads.some(item => item.id === leadId)) return jsonResponse({}, 404);
        if (sub.endsWith('/seen') && method === 'POST') {
          const seenLeads = { ...st.seenLeads };
          for (const row of leads) if (!row.seen_at && (!leadId || leadId === row.id)) seenLeads[row.id] = new Date().toISOString();
          saveState({ ...st, seenLeads });
          return jsonResponse({ marked: leadId ? 1 : unread_count });
        }
        return jsonResponse({ lead: leads.find(item => item.id === leadId) || null });
      }
      if (sub.startsWith('/billing-tariffs') && ['POST', 'PUT', 'DELETE'].includes(method)) {
        const body = method === 'DELETE' ? {} : await readBody(init);
        const existing = Array.isArray(st.billingTariffs) ? st.billingTariffs : [
          { id: 1, version: 1, seller_user_id: user.id, kind: 'subscription', subject_id: cid, title: 'Клуб на месяц', amount_minor: 490000, period_months: 1, active: true },
        ];
        const idMatch = sub.match(/^\/billing-tariffs\/(\d+)$/);
        const targetId = idMatch ? Number(idMatch[1]) : null;
        if (method === 'DELETE' && targetId) {
          st.billingTariffs = existing.filter(t => t.id !== targetId);
          saveState(st);
          return jsonResponse({ ok: true });
        }
        if (body.kind === 'offer') {
          const prevOfferTariff = st.offerTariffs?.[body.subject_id];
          const tariff = {
            ...prevOfferTariff,
            ...body,
            id: targetId || prevOfferTariff?.id || (Number(body.subject_id) || 1) + 10,
            version: (prevOfferTariff?.version || body.version || 0) + 1,
            seller_user_id: user.id,
            subject_title: body.title || prevOfferTariff?.title || 'Предложение автора',
            offer_version: 'v' + String(body.subject_id || 1).padStart(63, '0'),
          };
          (st.offerTariffs ??= {})[body.subject_id] = tariff;
          saveState(st);
          return jsonResponse({ tariff });
        }
        const nextId = targetId || (Math.max(10, ...existing.map(t => Number(t.id) || 0)) + 1);
        const prev = existing.find(t => t.id === nextId);
        const tariff = {
          id: nextId,
          version: (prev?.version || 0) + 1,
          seller_user_id: user.id,
          kind: body.kind || 'subscription',
          subject_id: body.subject_id ?? cid,
          title: body.title || 'Тариф сообщества',
          amount_minor: Number(body.amount_minor) || 490000,
          period_months: body.kind === 'subscription' ? (Number(body.period_months) || 1) : null,
          one_time: body.kind === 'subscription' ? Boolean(body.one_time) : undefined,
          active: body.active !== false,
        };
        st.billingTariffs = [tariff, ...existing.filter(t => t.id !== nextId)];
        saveState(st);
        return jsonResponse({ tariff }, method === 'POST' ? 201 : 200);
      }
      if (sub === '/offers/tariffs' || sub === '/tariffs' || sub === '/billing-tariffs') {
        const baseTariffs = Array.isArray(st.billingTariffs) ? st.billingTariffs : [
          { id: 1, version: 1, seller_user_id: user.id, kind: 'subscription', subject_id: cid, title: 'Клуб на месяц', amount_minor: 490000, period_months: 1, active: true },
        ];
        return jsonResponse({ tariffs: [...baseTariffs, ...Object.values(st.offerTariffs || {})] });
      }
      if (sub === '/feed/settings') {
        if (method === 'PUT') {
          const body = await readBody(init);
          function ordered(items, previous) {
            let lastId = Math.max(0, ...previous.map(item => item.id));
            return items.filter(item => !item.delete).map((item, index) => ({
              ...item, id: item.id ?? ++lastId, position: index + 1,
            }));
          }
          st.feedTaxonomy = { ...st.feedTaxonomy, [cid]: {
            types: ordered(body.types, types), tags: ordered(body.tags, tags),
          } };
          saveState(st);
        }
        return jsonResponse({ types, tags, moderators: [], allow_participant_posts: true, moderation_mode: 'post', ...st.feedTaxonomy?.[cid] });
      }
      if (sub === '/feed/posts' && method === 'POST' && cid === 1) return savePost(await readBody(init));
      const edit = sub.match(/^\/feed\/posts\/(\d+)$/);
      if (edit && method === 'PUT') {
        const current = demoPosts.find(row => row.id === Number(edit[1]) && row.community_id === cid && row.author.id === user.id);
        return current ? savePost(await readBody(init), current) : jsonResponse({}, 404);
      }
      const commentChange = sub.match(/^\/feed\/comments\/(\d+)\/visibility$/);
      if (commentChange && method === 'PUT') {
        const id = Number(commentChange[1]);
        if (!demoPosts.some(post => post.community_id === cid && commentsFor(post.id).some(row => row.id === id))) return jsonResponse({}, 404);
        (st.hiddenComments ??= {})[id] = Boolean((await readBody(init)).hidden);
        saveState(st);
        return jsonResponse({ ok: true });
      }
      const visibilityChange = sub.match(/^\/feed\/posts\/(\d+)\/visibility$/);
      if (visibilityChange && method === 'PUT') {
        st.hiddenPosts = { ...st.hiddenPosts, [visibilityChange[1]]: (await readBody(init)).hidden };
        saveState(st);
        return jsonResponse({ ok: true });
      }
      if (sub === '/feed/moderation' || sub === '/feed') {
        const posts = demoPosts.filter(post => post.community_id === cid).map(row => ({ ...row, reactions: st.reactions?.[row.id] || row.reactions, comment_count: row.comment_count + (st.commentsByPost?.[row.id]?.length || 0), hidden: Boolean(st.hiddenPosts?.[row.id]) }));
        const data = posts.filter(row => (!q.get('post_id') || row.id===Number(q.get('post_id'))) && matches(row.body, row.author.name) && (!q.get('visibility') || row.hidden === (q.get('visibility') === 'hidden')));
        return jsonResponse({ ...resultPage(data), types, tags, can_configure: true, moderation_counts: {
          hidden_posts: posts.filter(row => row.hidden).length, hidden_comments: posts.flatMap(post => commentsFor(post.id)).filter(row => row.hidden).length,
        } });
      }
      const feedRestrictionMatch = sub.match(/^\/feed\/members\/(\d+)\/restriction$/);
      if (feedRestrictionMatch) {
        const uid = Number(feedRestrictionMatch[1]);
        const current = st.feedRestrictions?.[uid] || { blocked: false, reason: null };
        if (method === 'PUT') {
          const body = await readBody(init);
          const next = { blocked: Boolean(body.blocked), reason: body.blocked ? (body.reason || null) : null };
          st.feedRestrictions = { ...(st.feedRestrictions || {}), [uid]: next };
          saveState(st);
          return jsonResponse({ member: { ...next, can_change: uid !== user.id } });
        }
        return jsonResponse({ member: { ...current, can_change: uid !== user.id } });
      }
      if (sub.match(/^\/feed\/\d+\/comments$/)) {
        const id = Number(sub.split('/')[2]);
        return jsonResponse(resultPage(commentsFor(id)));
      }
      if (sub === '/profile-reports' || sub === '/feed/reports') return jsonResponse({ ...page, report_count: 0, pending_count: 0 });
      if (sub === '/materials/media' && method === 'POST') {
        return jsonResponse({ id: 'media-' + Date.now() }, 201);
      }
      if (sub === '/materials/categories') {
        const extraCats = (st.extraMaterials || []).map(m => m.category).filter(Boolean);
        const allCats = [...new Set(['Запуск', 'Исследования', 'Рост', 'Разборы', ...extraCats])];
        return jsonResponse({ data: allCats, current_page: 1, last_page: 1, total: allCats.length });
      }
      if (/^\/materials\/\d+\/pricing$/.test(sub)) {
        const mid = Number(sub.split('/')[2]);
        const savedPr = st.materialPricing?.[mid];
        return jsonResponse(savedPr ? { editable: true, ...savedPr } : { editable: true, paid: false, tariff: null, version: '1' });
      }
      const adminMatFileMatch = sub.match(/^\/materials\/(\d+)\/file$/);
      if (adminMatFileMatch && method === 'POST') {
        const mid = Number(adminMatFileMatch[1]);
        const f = init?.body instanceof FormData ? init.body.get('file') : null;
        const base1 = { id: 1, community_id: cid, title: 'Чек-лист запуска Telegram Mini App', description: 'Пошаговая проверка от витрины и согласий до первого возврата участника в клуб.', category: 'Запуск', competency_tags: ['Продуктовая стратегия', 'UX-дизайн'], featured_month: '2026-12', type: 'start_here', format: 'article', body: '## 1. Первый экран и ценность\nУчастник за 5 секунд понимает, для кого клуб и что он получит после вступления.\n\n## 2. Безболезненный вход\nСократите количество шагов до первого полезного действия и покажите понятную цель.\n\n## 3. Первый возврат\nЗапланируйте ближайшую встречу и закрепите пост знакомства в ленте.', url: null, file_name: null, file_size: null, download_allowed: true, access: 'community', cohort_id: null, status: 'published', created_at: '2026-12-10T11:00:00Z', updated_at: '2026-12-14T11:00:00Z', ...(st.savedMaterial || {}) };
        const currentMat = mid === 1 ? base1 : (st.extraMaterials || []).find(m => m.id === mid);
        if (!currentMat) return jsonResponse({}, 404);
        const fileName = f && typeof f === 'object' && 'name' in f ? String(f.name) : 'document.pdf';
        const fileSize = f && typeof f === 'object' && 'size' in f ? Number(f.size) || 1024 : 1024;
        const updated = {
          ...currentMat,
          file_name: fileName,
          file_size: fileSize,
          ...(currentMat.format === 'video' ? { video_status: 'ready', video_ready: true } : {}),
          updated_at: new Date().toISOString(),
        };
        if (mid === 1) st.savedMaterial = updated;
        else st.extraMaterials = (st.extraMaterials || []).map(m => m.id === mid ? updated : m);
        saveState(st);
        const pricing = st.materialPricing?.[mid] || { paid: false, editable: true, tariff: null, version: '1' };
        return jsonResponse({ material: updated, pricing });
      }
      const adminMatMatch = sub.match(/^\/materials(?:\/(\d+))?$/);
      if (adminMatMatch) {
        const mid = adminMatMatch[1] ? Number(adminMatMatch[1]) : null;
        const baseMaterial = { id: 1, community_id: cid, title: 'Чек-лист запуска Telegram Mini App', description: 'Пошаговая проверка от витрины и согласий до первого возврата участника в клуб.', category: 'Запуск', competency_tags: ['Продуктовая стратегия', 'UX-дизайн'], featured_month: '2026-12', type: 'start_here', format: 'article', body: '## 1. Первый экран и ценность\nУчастник за 5 секунд понимает, для кого клуб и что он получит после вступления.\n\n## 2. Безболезненный вход\nСократите количество шагов до первого полезного действия и покажите понятную цель.\n\n## 3. Первый возврат\nЗапланируйте ближайшую встречу и закрепите пост знакомства в ленте.', url: null, file_name: null, file_size: null, download_allowed: true, access: 'community', cohort_id: null, status: 'published', created_at: '2026-12-10T11:00:00Z', updated_at: '2026-12-14T11:00:00Z', ...(st.savedMaterial || {}) };
        const allMats = [
          ...(cid === 1 && !st.deletedMaterials?.[1] ? [baseMaterial] : []),
          ...(st.extraMaterials || []).filter(m => m.community_id === cid && !st.deletedMaterials?.[m.id]),
        ];
        const pricingFor = (id) => {
          const savedPr = st.materialPricing?.[id];
          return savedPr ? { editable: true, ...savedPr } : { paid: false, editable: true, tariff: null, version: '1' };
        };
        const applyPricing = (id, incoming) => {
          if (!incoming) return pricingFor(id);
          if (incoming.free) {
            const nextPr = { paid: false, editable: true, tariff: null, version: String(Number(pricingFor(id).version || 1) + 1) };
            st.materialPricing = { ...(st.materialPricing || {}), [id]: nextPr };
            return nextPr;
          }
          if (incoming.amount_minor) {
            const nextPr = {
              paid: true,
              editable: true,
              tariff: { id: incoming.id || (200 + id), amount_minor: Number(incoming.amount_minor), active: incoming.active !== false },
              version: String(Number(pricingFor(id).version || 1) + 1),
            };
            st.materialPricing = { ...(st.materialPricing || {}), [id]: nextPr };
            return nextPr;
          }
          return pricingFor(id);
        };
        if (method === 'DELETE' && mid) {
          st.deletedMaterials = { ...(st.deletedMaterials || {}), [mid]: true };
          st.extraMaterials = (st.extraMaterials || []).filter(m => m.id !== mid);
          saveState(st);
          return jsonResponse({ ok: true });
        }
        if (method === 'POST' && !mid) {
          const body = await readBody(init);
          const { pricing: incomingPricing, ...rest } = body;
          const nextId = Math.max(10, ...allMats.map(m => Number(m.id) || 0)) + 1;
          const now = new Date().toISOString();
          const created = {
            id: nextId,
            community_id: cid,
            title: rest.title || 'Новый материал',
            description: rest.description || '',
            category: rest.category || 'Практика',
            competency_tags: Array.isArray(rest.competency_tags) ? rest.competency_tags : [],
            featured_month: rest.featured_month ?? null,
            type: rest.type || 'article',
            format: rest.format || 'article',
            body: rest.body ?? '',
            url: rest.url ?? null,
            file_name: null,
            file_size: null,
            download_allowed: Boolean(rest.download_allowed),
            access: rest.access || 'community',
            cohort_id: rest.cohort_id ?? null,
            status: rest.status || 'draft',
            created_at: now,
            updated_at: now,
          };
          st.extraMaterials = [created, ...(st.extraMaterials || [])];
          const pricing = applyPricing(nextId, incomingPricing);
          saveState(st);
          return jsonResponse({ material: created, pricing }, 201);
        }
        if (method === 'PUT' && mid) {
          const body = await readBody(init);
          const { pricing: incomingPricing, ...rest } = body;
          const target = allMats.find(m => m.id === mid);
          if (!target) return jsonResponse({}, 404);
          const nextMaterial = { ...target, ...rest, id: mid, updated_at: new Date().toISOString() };
          if (mid === 1) st.savedMaterial = nextMaterial;
          else st.extraMaterials = (st.extraMaterials || []).map(m => m.id === mid ? nextMaterial : m);
          const pricing = applyPricing(mid, incomingPricing);
          saveState(st);
          return jsonResponse({ material: nextMaterial, pricing });
        }
        if (mid) {
          const target = allMats.find(m => m.id === mid);
          if (!target) return jsonResponse({}, 404);
          return jsonResponse({ material: target, pricing: pricingFor(mid) });
        }
        const catFilter = q.get('category') || '';
        const typeFilter = q.get('type') || '';
        const filteredMats = allMats
          .filter(m => (!catFilter || m.category === catFilter) && (!typeFilter || m.type === typeFilter) && matches(m.title || '', m.description || '', m.category || ''))
          .map(m => ({ ...m, pricing: pricingFor(m.id) }));
        const extraCats = allMats.map(m => m.category).filter(Boolean);
        return jsonResponse({ ...page, data: filteredMats, total: filteredMats.length, categories: [...new Set(['Запуск', 'Исследования', 'Рост', 'Разборы', ...extraCats])], can_manage: true, can_configure: true, competency_suggestions: ['Продуктовая стратегия', 'Исследования', 'UX-дизайн'] });
      }
      if (sub === '/legal-documents') {
        if (method === 'POST') {
          const body = await readBody(init);
          const created = { id: 2, kind: body.kind || 'rules', version: 3, content: body.content || 'Обновлённая редакция правил сообщества.', created_at: new Date().toISOString() };
          return jsonResponse({ version: created, versions: [created, ...aSettings.legal_versions] });
        }
        return jsonResponse({ versions: aSettings.legal_versions, platform_documents: [] });
      }
      if (sub === '/positioning' && method === 'PUT') {
        const { name, welcome_text, ...fields } = await readBody(init);
        const positioning = { ...aSettings.positioning, ...fields };
        st.clubDescriptions = { ...st.clubDescriptions, [cid]: { name, welcome_text, positioning } };
        saveState(st);
        return jsonResponse({ ...aSettings, name, positioning, branding: { ...aSettings.branding, name, welcome_text } });
      }
      if (sub === '/branding' || sub === '/author-card') {
        const body = await readBody(init);
        return jsonResponse({ ...aSettings, positioning: { ...aSettings.positioning, ...(body.positioning || body) }, branding: { ...aSettings.branding, ...(body.branding || body) }, author_card: { ...aSettings.author_card, ...(body.author_card || body) } });
      }
      return jsonResponse({ ...page, ...aSettings, ok: true });
    }
    if (p === '/api/auth/email/start') {
      const body = await readBody(init);
      const email = String(body.email || 'alex@example.test');
      pendingEmail = email;
      const masked = email.includes('@') ? email[0] + '***@' + email.split('@')[1] : 'a***@example.test';
      return jsonResponse({
        transaction_id: 'synthetic',
        masked_email: masked + ' (демо-код: 123456)',
        status: 'sent',
        expires_at: new Date(Date.now() + 300000).toISOString(),
        resend_after: new Date(Date.now() + 60000).toISOString(),
      });
    }
    if (p === '/api/auth/email/verify') {
      const body = await readBody(init);
      if (body.code === '000000') return jsonResponse({ code: 'invalid_code', message: 'Неверный код' }, 422);
      st.logged = true;
      st.verified = true;
      st.viaTelegram = false;
      if (pendingEmail) user.email = pendingEmail;
      pendingEmail = undefined;
      st.last_path = home;
      saveState(st);
      return jsonResponse(session);
    }
    if (p.includes('/guest/')) {
      const body = await readBody(init);
      if (!body.community_slug && !body.draft_id) return jsonResponse(guest);
      if (p.endsWith('/consents')) {
        if (!documents.every(d => body.documents?.some(input => d.key === input.key && input.version === d.version)))
          return jsonResponse({message:'Подтвердите обязательные документы.'},422);
        st.registrationAccepted = true;
        saveState(st);
      }
      return jsonResponse({
        ...guest,
        community: { ...community, ...clubFor(1), branding: brandingFor(1) },
        documents: documents.map((d) => ({ ...d, accepted: !!st.registrationAccepted })),
        processing_allowed: !!st.registrationAccepted,
        draft: { ...guest.draft, step: body.step || 0, revision: 2, email: body.email },
      });
    }
    if (p === '/api/participant/entry/product/activation') {
      const data = await readBody(init);
      st.profile_state = ({ skip: 'skipped', defer: 'deferred', save: 'saved' })[data.intent] || 'skipped';
      st.goal = data.goal || null;
      if (data.profile) st.profile = { ...st.profile, ...data.profile, telegram_contact: data.profile.telegram_username };
      saveState(st);
      return jsonResponse({ destination: home });
    }
    if(p=== '/api/participant/entry/product' && paidClub && !st.entryPurchased && st.verified && !q.has('show_activation')){
       return jsonResponse({ community: { ...community, ...clubFor(1), branding: brandingFor(1) },mode:'paid',positioning:community.positioning,branding:brandingFor(1),access:'payment_required',existing_participant:false,activation_allowed:false,verified_email:st.viaTelegram?null:user.email,documents:documents.map(d=>({...d,accepted:true})),checkout:{options:plans, pending_payment_id:st.extraPayments?.find(x=>x.entry_return && x.status==='pending')?.id,auto_renew:false}});
    }
    const published = st.demoStorefront?.[1];
    const storefront = published && {
      ...brandingFor(1),
      logo_url: published.show_logo ? logoFor(1) : null, telegram_entry_url: null, access_mode: 'free',
      name: published.name, welcome_text: published.welcome_text, positioning: published.positioning,
      hero_cards: published.hero_cards, hero_slides: published.hero_slides, visibility: published.visibility,
      public_storefront: {
        name: published.author_name, biography: published.biography, facts: published.facts,
        metrics: { participants: published.show_participants ? 2 : undefined, materials: published.show_materials ? 14 : undefined },
      },
    };
    if (p === '/api/participant/entry/product' && !st.entryPurchased && st.verified && !q.has('show_activation')) {
      if (method === 'POST') return jsonResponse({ community_id: 1, destination: join + '?activation=goal' });
      return jsonResponse({
        community: { ...community, ...clubFor(1), branding: brandingFor(1) },
        storefront,
        positioning: community.positioning,
        mode: 'free',
        branding: brandingFor(1),
        documents: documents.map((d) => ({ ...d, accepted: true })),
        existing_participant: false,
        access: 'ready',
        activation_allowed: false,
        verified_email: st.viaTelegram ? null : user.email,
      });
    }
    if (p === '/api/participant/entry/product') {
      if (method === 'POST') return jsonResponse({ community_id: 1, destination: join + '?activation=goal' });
      return jsonResponse({
        community: { ...community, ...clubFor(1), branding: brandingFor(1) },
        storefront,
        positioning: community.positioning,
        mode: 'free',
        branding: brandingFor(1),
        documents: [],
        access: 'ready',
        activation_allowed: true,
        profile_state: st.profile_state || 'unstarted',
        notification_preferences: { events: st.notifCats?.events ?? true, club_news: st.notifCats?.club_news ?? true },
        profile: st.profile || null,
        goal: st.goal || null,
        destination: join + (q.has('show_deferred_profile') ? '?activation=profile' : '?activation=goal'),
        verified_email: st.viaTelegram ? null : user.email,
      });
    }
    if (p.endsWith('/admission')) return jsonResponse({ community: { ...community, ...clubFor(1), branding: brandingFor(1) }, branding: brandingFor(1) });
    const participantRsvpMatch = p.match(/\/events\/(\d+)\/rsvp$/);
    if (p.endsWith('/rsvp') && method === 'PUT') {
      const targetEid = participantRsvpMatch ? Number(participantRsvpMatch[1]) : 42;
      const body = await readBody(init);
      if (targetEid === 42) st.status = body.status || null;
      else st.eventRsvps = { ...(st.eventRsvps || {}), [targetEid]: body.status || null };
      saveState(st);
    }
    const rsvpFor = (ev) => {
      const eid = ev.id;
      const curStatus = eid === 42 ? (st.status || null) : (st.eventRsvps?.[eid] || null);
      const isGoing = Number(curStatus === 'going');
      const baseGoing = eid === 42 ? 3 : 0;
      const baseMaybe = eid === 42 ? 1 : 0;
      const cap = ev.capacity === null || ev.capacity === undefined ? null : Number(ev.capacity);
      const isPaidEv = eid === 42 ? paidMeeting : (Number(ev.price_minor) || 0) > 0;
      const paidUnlocked = !isPaidEv || Boolean(st.extraPayments?.some(x => x.kind === 'event' && (x.subject_id ?? 42) === eid && x.status === 'succeeded'));
      return {
        event_id: eid,
        status: curStatus,
        going_count: baseGoing + isGoing,
        maybe_count: baseMaybe + Number(curStatus === 'maybe'),
        remaining: cap !== null ? Math.max(0, cap - (baseGoing + isGoing)) : null,
        capacity: cap,
        full: cap !== null && (baseGoing + isGoing) >= cap,
        rsvp_available: paidUnlocked,
        reminder_attention: ['going', 'maybe'].includes(curStatus) && !isPaidEv
          ? (st.notifPref === 'disabled' ? 'telegram_disabled' : st.notifCats?.events === false ? 'community_disabled' : null)
          : null,
      };
    };
    const rsvp = rsvpFor(allEventsFor(1).find(e => e.id === 42) || eventObj);
    const eventParticipantsMatch = p.match(/\/events\/(\d+)\/participants$/);
    if (eventParticipantsMatch) {
      const eid = Number(eventParticipantsMatch[1]);
      const basePeople = eid === 42 ? ['Дарья Смирнова', 'Иван Петров', 'Анна Соколова'].map((name, i) => ({ name, id: i + 2, user_id: i + 2 })) : [];
      const curStatus = eid === 42 ? st.status : st.eventRsvps?.[eid];
      if (curStatus === 'going') basePeople.push({ name: user.name, id: user.id, user_id: user.id });
      return jsonResponse(resultPage(basePeople));
    }
    const actions = {
      networking: ['Посмотреть участников', '/members'],
      help: ['Создать запрос', '/feed?compose=request'],
      experience: ['Открыть ленту', '/feed'],
      material: ['Открыть библиотеку', '/materials'],
      event: ['Посмотреть встречу', '/events/42'],
      offer: ['Посмотреть предложение', '/offer'],
    };
    const [label, href] = actions[st.goal] || [];
    const ownProfile = { user_id: 12, community_id: 1, photo_url: null, display_name: 'Родион Проводин', biography: 'Продуктовый дизайнер и основатель КлабХаба.', city: 'Москва', niche: 'Дизайн', profession: 'Product Designer', competencies: ['Продуктовая стратегия', 'UX-дизайн', 'Рост'], help: 'Помогу с продуктовым дизайном и архитектурой Mini App.', request: 'Обмен опытом по запуску и росту закрытых сообществ.', links: ['https://portfolio.example.test'], matching_visible: true, matching_hidden: false, telegram_contact: '@rodion_ux' };
    const currentProfile = st.profile ? { ...ownProfile, ...st.profile } : ownProfile;
    const postList = demoPosts.filter(item => !st.hiddenPosts?.[item.id]).map(item => ({
      ...item, reactions: st.reactions?.[item.id] || item.reactions,
      comment_count: commentsFor(item.id).filter(row => !row.hidden).length,
    }));
    const commentMatch = p.match(/\/feed\/(\d+)\/comments(?:\/(\d+))?$/);
    if (commentMatch) {
      const pid = Number(commentMatch[1]);
      const cidNum = commentMatch[2] ? Number(commentMatch[2]) : null;
      if (!postList.some(post => post.id === pid)) return jsonResponse({}, 404);
      const extraComments = st.commentsByPost?.[pid] || [];
      const allComments = commentsFor(pid).filter(row => !row.hidden);
      if (method === 'POST') {
        const body = await readBody(init);
        const created = {
          id: Math.max(900, st.lastCommentId || 0, ...Object.values(st.commentsByPost || {}).flat().map(row => row.id)) + 1,
          post_id: pid,
          body: String(body.body || '').trim(),
          body_marks: body.body_marks || [],
          hidden: false,
          can_delete: true, can_edit: true,
          created_at: new Date().toISOString(),
          author: { id: user.id, name: currentProfile.display_name, profession: currentProfile.profession },
        };
        const nextByPost = { ...(st.commentsByPost || {}), [pid]: [...extraComments, created] };
        saveState({ ...st, lastCommentId: created.id, commentsByPost: nextByPost });
        return jsonResponse({ comment: created });
      }
      if (cidNum && (method === 'PUT' || method === 'DELETE')) {
        const mine = extraComments.find(row => row.id === cidNum && row.author?.id === user.id && !st.hiddenComments?.[cidNum]);
        if (!mine) return jsonResponse({message:'Комментарий недоступен.'},403);
        if (method === 'PUT') {
          const data = await readBody(init);
          if (!data.body?.trim()) return jsonResponse({message:'Введите текст комментария.'},422);
          const comment = {...mine,body:data.body.trim(),body_marks:data.body_marks || [],can_edit:true};
          saveState({...st,commentsByPost:{...st.commentsByPost,[pid]:extraComments.map(row=>row.id === cidNum ? comment : row)}});
          return jsonResponse({comment});
        }
        const nextByPost = { ...(st.commentsByPost || {}), [pid]: extraComments.filter((c) => c.id !== cidNum) };
        saveState({ ...st, commentsByPost: nextByPost });
        return jsonResponse({ ok: true });
      }
      const targetId = q.get('comment_id');
      return jsonResponse({ ...resultPage(allComments), target_found: targetId ? allComments.some((c) => String(c.id) === targetId) : undefined });
    }
    if (p.endsWith('/feed/mentions')) return jsonResponse({ items: [] });

    const allParticipantEvents = allEventsFor(1);
    const primaryEvent = allParticipantEvents[0] || eventObj;
    if (p.endsWith('/dashboard')) {
      const activeClub = clubFor(1);
      return jsonResponse({
        community: activeClub,
        branding: { ...activeClub, ...brandingFor(1) },
        member_total: 2,
        home_blocks: st.publishedBlocks?.[1],
        event_total: allParticipantEvents.length,
        today: { event: primaryEvent, post: postList[0] },
        event_rsvp: rsvpFor(primaryEvent),
        profile_state: st.profile_state,
        goal: st.goal || null,
        recommendation_state: 'ready',
        next_action: href ? { label, href: base + href } : null,
        recommendation_subject: st.goal === 'event' ? { ...primaryEvent, kind: 'event' } : null,
      });
    }
    const isMineEvents = q.get('mine') === '1' || q.get('tab') === 'mine' || q.get('scope') === 'mine';
    const filterKind = q.get('participants') === '1' ? 'participants' : q.get('free') === '1' ? 'free' : q.get('format') || q.get('filter') || 'all';
    const visibleEvents = allParticipantEvents.filter((ev) => {
      const evRsvp = rsvpFor(ev);
      if (isMineEvents && evRsvp.status !== 'going' && evRsvp.status !== 'maybe') return false;
      if (filterKind === 'free') return (ev.price_minor || 0) === 0;
      if (filterKind === 'participants') return Boolean(ev.from_participant);
      if (['online', 'offline', 'hybrid'].includes(filterKind)) return ev.format === filterKind;
      return true;
    });
    if (p.endsWith('/events')) return jsonResponse({ ...page, data: visibleEvents, total: visibleEvents.length });
    if (p.endsWith('/events/rsvps')) return jsonResponse({ ...page, data: visibleEvents.map(rsvpFor), total: visibleEvents.length });
    if (participantRsvpMatch) {
      const targetEv = allParticipantEvents.find(ev => ev.id === Number(participantRsvpMatch[1])) || primaryEvent;
      return jsonResponse({ rsvp: rsvpFor(targetEv) });
    }
    if (p.endsWith('/rsvp')) return jsonResponse({ rsvp });
    const participantEventDetailMatch = p.match(/\/events\/(\d+)$/);
    if (participantEventDetailMatch) {
      const targetEv = allParticipantEvents.find(ev => ev.id === Number(participantEventDetailMatch[1]));
      if (!targetEv) return jsonResponse({}, 404);
      return jsonResponse({ event: targetEv, community: clubFor(1), branding: brandingFor(1) });
    }
    if (p.endsWith('/communities')) return jsonResponse({ data: [clubFor(1)] });
    const originalOffer = {
      id: 1,
      community_id: 1,
      title: 'Индивидуальный продуктовый разбор',
      description: '60 минут разбора вашего продукта 1-на-1: воронка активации, онбординг, удержание и монетизация.',
      terms: 'По предварительной записи · онлайн в Zoom / Телемост',
      status: 'published',
      published: true,
      price_minor: paidMeeting ? 400000 : null,
      currency: 'RUB',
      created_at: '2026-12-01T10:00:00Z',
      updated_at: '2026-12-15T14:20:00Z',
      ...(st.savedOffer ? { ...st.savedOffer, price_minor: paidMeeting ? 400000 : null } : {}),
    };
    const rawParticipantOffer = [originalOffer, ...(st.extraOffers || [])].find(row => row.status === 'published') || null;
    const activeOfferTariff = rawParticipantOffer && st.offerTariffs?.[rawParticipantOffer.id]?.active !== false
      ? st.offerTariffs?.[rawParticipantOffer.id]
      : null;
    const isOfferPaid = paidMeeting || Boolean(activeOfferTariff && Number(activeOfferTariff.amount_minor) > 0);
    const participantOffer = rawParticipantOffer ? {
      ...rawParticipantOffer,
      price_minor: paidMeeting ? 400000 : (activeOfferTariff ? Number(activeOfferTariff.amount_minor) : null),
      currency: 'RUB',
    } : null;
    if (p.endsWith('/author')) {
      return jsonResponse({
        name: 'Родион Проводин',
        biography: 'Продуктовый дизайнер и основатель КлабХаба. Помогаю командам и экспертам запускать закрытые сообщества и Mini App в Telegram.',
        credentials: '10+ лет в продуктовом дизайне, запуске цифровых сервисов и развитии EdTech-продуктов',
        public_links: ['https://t.me/rodion_ux'],
        offer: participantOffer,
      });
    }
    if (/\/offers\/\d+\/view$/.test(p) && method === 'POST') return jsonResponse({ ok: true });
    if (/\/offers\/\d+\/leads$/.test(p) && method === 'POST') {
      const id = Number(p.split('/').at(-2));
      if (participantOffer?.id !== id) return jsonResponse({}, 404);
      if (!offerLeads(id).some(row => row.user_id === user.id)) {
        (st.applications ??= {})[id] = new Date().toISOString();
        saveState(st);
      }
      return jsonResponse({ applied: true });
    }
    if (p.endsWith('/offer') || /\/offers\/\d+$/.test(p)) {
      const offerPurchased = isOfferPaid && Boolean(participantOffer && st.extraPayments?.some(x => x.kind === 'offer' && x.status === 'succeeded' && x.subject_id === participantOffer.id));
      return jsonResponse({
        offer: participantOffer,
        applied: !isOfferPaid && Boolean(participantOffer && offerLeads(participantOffer.id).some(row => row.user_id === user.id)),
        purchased: offerPurchased,
        purchase_available: isOfferPaid,
      });
    }
    if (/\/request-results\/\d+\/confirm$/.test(p) && method === 'POST') return jsonResponse({ ok: true });
    if (p.endsWith('/request-results')) return jsonResponse(resultPage([]));
    const participantMembers = [
      { user_id: 2, community_id: 1, photo_url: null, display_name: 'Дарья Смирнова', biography: 'Руковожу продуктовой командой в B2B SaaS. Запустила 3 новых направления с нуля до $1M ARR.', city: 'Москва', niche: 'Продукт', profession: 'Head of Product', competencies: ['Продуктовая стратегия', 'Исследования', 'Рост', 'Юнит-экономика'], help: 'Помогу разобрать воронку активации, приоритизацию бэклога и структуру интервью с клиентами.', request: 'Ищу опыт запуска платных подписок в Telegram Mini App и кейсы удержания.', links: ['https://t.me/daria_pm'], matching_visible: true, matching_hidden: false, telegram_contact: '@daria_pm' },
      { user_id: 3, community_id: 1, photo_url: null, display_name: 'Иван Петров', biography: 'Основатель дизайн-студии и продуктовый дизайнер. Специализируюсь на дизайн-системах и мобильных продуктах.', city: 'Санкт-Петербург', niche: 'Дизайн', profession: 'Product Design Lead', competencies: ['UX-дизайн', 'Дизайн-системы', 'Прототипирование'], help: 'Разберу интерфейс вашего продукта, подскажу, как упростить онбординг и поднять конверсию.', request: 'Ищу сильного продакта или фаундера для обмена опытом по AI-инструментам.', links: ['https://t.me/ivan_ux'], matching_visible: true, matching_hidden: false, telegram_contact: '@ivan_ux' },
      { user_id: 4, community_id: 1, photo_url: null, display_name: 'Анна Соколова', biography: 'Growth-маркетолог и исследователь. Выстраиваю CJM, реферальные механики и retention-коммуникации.', city: 'Казань', niche: 'Маркетинг', profession: 'Growth Lead', competencies: ['Рост', 'Исследования', 'Retention'], help: 'Поделюсь рабочими сценариями возврата пользователей и шаблоном когортного анализа.', request: 'Интересны кейсы комьюнити-маркетинга и партнёрских запусков.', links: ['https://t.me/anna_growth'], matching_visible: true, matching_hidden: false, telegram_contact: '@anna_growth' },
      { user_id: 5, community_id: 1, photo_url: null, display_name: 'Максим Орлов', biography: 'Технический директор и сооснователь EdTech-стартапа. Собираю быстрые MVP и AI-агентов.', city: 'Екатеринбург', niche: 'Разработка', profession: 'CTO / Co-founder', competencies: ['Архитектура', 'AI-продукты', 'MVP'], help: 'Подскажу, как быстро проверить гипотезу без переписывания бэкенда и выбрать стек.', request: 'Ищу контакты экспертов по B2B-продажам и корпоративным пилотам.', links: ['https://t.me/max_cto'], matching_visible: true, matching_hidden: false, telegram_contact: '@max_cto' },
    ];
    const publishedExtraMaterials = (st.extraMaterials || [])
      .filter(m => m.community_id === 1 && m.status === 'published' && !st.deletedMaterials?.[m.id])
      .map(m => ({ ...m, saved: false }));
    const libraryMaterials = [
      ...publishedExtraMaterials,
      ...(!st.deletedMaterials?.[1] ? [{ id: 1, community_id: 1, title: 'Чек-лист запуска Telegram Mini App', description: 'Пошаговая проверка от витрины и согласий до первого возврата участника в клуб.', category: 'Запуск', competency_tags: ['Продуктовая стратегия', 'UX-дизайн'], featured_month: '2026-12', type: 'start_here', format: 'article', body: '## 1. Первый экран и ценность\nУчастник за 5 секунд понимает, для кого клуб и что он получит после вступления.\n\n## 2. Безболезненный вход\nСократите количество шагов до первого полезного действия и покажите понятную цель.\n\n## 3. Первый возврат\nЗапланируйте ближайшую встречу и закрепите пост знакомства в ленте.', url: null, file_name: null, file_size: null, download_allowed: true, access: 'community', cohort_id: null, status: 'published', saved: true, created_at: '2026-12-10T11:00:00Z', updated_at: '2026-12-14T11:00:00Z', ...(st.savedMaterial || {}) }] : []),
      { id: 2, community_id: 1, title: 'Шаблон интервью с пользователями (CustDev)', description: 'Готовые вопросы, которые помогают вскрыть реальную боль без наводящих подсказок.', category: 'Исследования', competency_tags: ['Исследования', 'Продукт'], featured_month: null, type: 'template', format: 'article', body: '## Структура интервью на 25 минут\n1. Контекст последней задачи (без упоминания вашего решения).\n2. Что пошло не так и сколько времени/денег потеряли.\n3. Как решают проблему сейчас и за что уже платят.', url: null, file_name: null, file_size: null, download_allowed: true, access: 'community', cohort_id: null, status: 'published', saved: false, created_at: '2026-12-09T16:30:00Z', updated_at: '2026-12-12T16:30:00Z' },
      { id: 3, community_id: 1, title: 'Гайд: как поднять активацию в первую неделю', description: 'Разбор 7 механик онбординга: выбор цели, быстрый профиль и первый мэтч.', category: 'Рост', competency_tags: ['Рост', 'Retention'], featured_month: null, type: 'guide', format: 'article', body: '## Главный принцип\nНе просите заполнить 15 полей сразу — сначала дайте выбрать цель и покажите, зачем заполнять профиль.', url: null, file_name: null, file_size: null, download_allowed: true, access: 'community', cohort_id: null, status: 'published', saved: false, created_at: '2026-12-08T14:00:00Z', updated_at: '2026-12-11T10:00:00Z' },
      { id: 4, community_id: 1, title: 'Запись разбора: метрики и экономика подписок', description: 'Живой разбор 3 кейсов участников клуба с цифрами конверсии и churn.', category: 'Разборы', competency_tags: ['Юнит-экономика', 'Продуктовая стратегия'], featured_month: null, type: 'recording', format: 'link', body: null, url: 'https://example.test/watch/metrics-review', file_name: null, file_size: null, download_allowed: false, access: 'community', cohort_id: null, status: 'published', saved: false, created_at: '2026-12-05T18:00:00Z', updated_at: '2026-12-06T09:00:00Z' },
    ].filter(visibleMaterial).map(mat => {
      const customPr = st.materialPricing?.[mat.id];
      if (customPr?.paid && customPr.tariff) {
        const unlocked = Boolean(st.extraPayments?.some(x => x.kind === 'material' && x.status === 'succeeded' && x.subject_id === mat.id));
        return { ...mat, is_paid: true, price_minor: customPr.tariff.amount_minor, purchase_required: !unlocked, purchase_available: !unlocked && !paidMeeting && customPr.tariff.active, currency: 'RUB', body: unlocked ? mat.body : null, url: unlocked ? mat.url : null };
      }
      return mat;
    });
    if (/\/members\/\d+\/video$/.test(p)) return jsonResponse({ video: Number(p.split('/').at(-2)) === user.id ? demoVideo : null });
    if (p.endsWith('/profile/video')) {
      if (demoVideo) URL.revokeObjectURL(demoVideo.url);
      const file = init?.body instanceof FormData && init.body.get('file');
      demoVideo = file ? { id: 1, duration: 0, size: file.size, url: URL.createObjectURL(file), updated_at: new Date().toISOString() } : null;
      return jsonResponse({ video: demoVideo });
    }
    if (p.endsWith('/profile/comments')) {
      const myComments = Object.entries(st.commentsByPost || {}).flatMap(([postIdStr, items]) => {
        const targetPost = postList.find((pt) => String(pt.id) === postIdStr);
        if (!targetPost) return [];
        return (items || []).filter(c => !st.hiddenComments?.[c.id]).map((c) => ({
          id: c.id,
          post_id: Number(postIdStr),
          body: c.body,
          body_marks: c.body_marks || [],
          created_at: c.created_at,
          post: { id: targetPost.id, body: targetPost.body, body_marks: targetPost.body_marks || [], created_at: targetPost.created_at },
        }));
      });
      return jsonResponse(resultPage(myComments));
    }
    if (p.endsWith('/profile') || p.endsWith('/profile/matching')) {
      if (method === 'PUT' || method === 'POST') {
        const body = await readBody(init);
        const nextProfile = { ...currentProfile, ...(body.profile || body) };
        saveState({ ...st, profile: nextProfile, profile_state: 'saved' });
        return jsonResponse({ profile: nextProfile, competencies: ['Продуктовая стратегия', 'Исследования', 'UX-дизайн', 'Рост', 'Юнит-экономика'] });
      }
      return jsonResponse({ profile: currentProfile, competencies: ['Продуктовая стратегия', 'Исследования', 'UX-дизайн', 'Рост', 'Юнит-экономика'] });
    }
    if ((p.endsWith('/profile-reports') || p.endsWith('/feed/reports')) && method === 'POST') return jsonResponse({ ok: true });
    if (p.endsWith('/recommendations')) return jsonResponse({ status: 'ready', data: participantMembers.map((m, i) => ({ ...m, relevance_label: i < 2 ? 'high' : 'possible', viewed: false })) });
    if (/\/networking\/decisions\/\d+$/.test(p)) {
      const targetId = Number(p.split('/').pop());
      const body = await readBody(init);
      const decision = body.decision === 'like' ? 'like' : 'skip';
      saveState({ ...st, choices: { ...st.choices, [targetId]: decision } });
      return jsonResponse({ decision, match_id: null });
    }
    if (p.endsWith('/networking/candidates') || p.endsWith('/networking/swipe')) {
      const unswiped = participantMembers.filter((m) => !st.choices?.[m.user_id]);
      return jsonResponse({ candidate: unswiped[0] || null, candidates: unswiped, remaining: unswiped.length, matched: false });
    }
    const incoming = participantMembers.slice(1, 3).map((participant,i) => ({ participant, id: 10 + i }));
    const requests = incoming.filter(row => !st.responses?.[row.id]);
    const response = p.match(/\/networking\/requests\/(\d+)\/respond$/);
    if (response && method === 'POST') {
      const body = await readBody(init);
      saveState({ ...st, responses: { ...st.responses, [response[1]]: body.decision } });
      return jsonResponse({ ok: true });
    }
    if (p.endsWith('/networking/matches')) {
      const data = [
        ...incoming.filter(row => st.responses?.[row.id] === 'accept').map(row => ({
          id: row.id, profile: row.participant, created_at: new Date().toISOString(), telegram: null,
        })),
      ];
      return jsonResponse({ ...resultPage(data), incomingRequests: requests, incomingRequestCount: requests.length });
    }
    if (/\/networking\/matches\/\d+$/.test(p)) {
      const match = incoming.find(row => row.id === Number(p.split('/').pop()) && st.responses?.[row.id]==='accept');
      if (!match) return jsonResponse({},404);
      return jsonResponse({match:{id:match.id,profile:match.participant}, starter:'Привет! Мы познакомились в клубе. Давай обсудим твой запрос?', telegram_url:match.participant.links.find(url=>url.startsWith('https://t.me/')) || null});
    }
    if (p.endsWith('/rituals')) return jsonResponse({ rituals: [], can_moderate: false, can_propose: sp.get('case') !== 'restricted' });
    if (p.endsWith('/event-proposals') && method === 'POST') {
      st.proposal = { ...await readBody(init), id: 91, status: 'draft' };
      saveState(st);
      return jsonResponse({proposal:st.proposal});
    }
    if (p.endsWith('/event-proposals/91/submit') && st.proposal) {
      st.proposal.status = 'submitted';
      saveState(st);
      return jsonResponse({proposal:st.proposal});
    }
    if (p.endsWith('/event-proposals')) return jsonResponse({ proposals: st.proposal?[st.proposal]:[], can_moderate: false });
    const curriculumCompletionMatch = p.match(/\/curriculum\/(\d+)\/completion$/);
    if (curriculumCompletionMatch) {
      const periodId = Number(curriculumCompletionMatch[1]);
      const body = method === 'PUT' || method === 'POST' ? await readBody(init) : {};
      const nextCompleted = { 1: true, 2: false, ...(st.curriculumCompleted || {}) };
      nextCompleted[periodId] = body.completed !== undefined ? Boolean(body.completed) : !nextCompleted[periodId];
      saveState({ ...st, curriculumCompleted: nextCompleted });
      return jsonResponse({ ok: true, completed: nextCompleted[periodId] });
    }
    if (p.endsWith('/curriculum')) {
      const completionMap = { 1: true, 2: false, ...(st.curriculumCompleted || {}) };
      const items = [
        { id: 1, title: 'Декабрь · Фундамент продукта', theme: 'От глубинных интервью и проверки спроса до понятного первого экрана Mini App.', starts_on: '2026-12-01', ends_on: '2026-12-31', position: 1, task: 'Пройдите чек-лист запуска и поделитесь в ленте 3 главными инсайтами из интервью.', status: 'published', completed: Boolean(completionMap[1]), materials: [{ id: 1, title: libraryMaterials[0].title }, { id: 2, title: libraryMaterials[1].title }], events: [{ id: 42, title: eventObj.title }] },
        { id: 2, title: 'Январь · Активация и рост', theme: 'Как удерживать участников в клубе, строить ритуалы и экономику подписок.', starts_on: '2027-01-01', ends_on: '2027-01-31', position: 2, task: 'Соберите 3 гипотезы активации на первую неделю и принесите на разбор.', status: 'published', completed: Boolean(completionMap[2]), materials: [{ id: 3, title: libraryMaterials[2].title }, { id: 4, title: libraryMaterials[3].title }], events: [] },
      ];
      return jsonResponse({
        data: items,
        progress: { total: items.length, completed: items.filter((item) => item.completed).length },
        can_configure: false,
        featured_materials: [{ id: 1, title: libraryMaterials[0].title }],
      });
    }
    if(paidMeeting){
      const unlocked=st.extraPayments?.some(x=>x.kind==='material' && x.status==='succeeded' && x.subject_id===1);
      Object.assign(libraryMaterials[0],{is_paid:true, price_minor:85000, purchase_required:!unlocked, purchase_available:true, currency:'RUB'});
      if(!unlocked)libraryMaterials[0].body=null;
    }
    if (p.endsWith('/materials/resume')) return jsonResponse({ resume: null });
    if (p.endsWith('/materials/categories')) {
      const extraCats = publishedExtraMaterials.map(m => m.category).filter(Boolean);
      const allCats = [...new Set(['Запуск', 'Исследования', 'Рост', 'Разборы', ...extraCats])];
      return jsonResponse({ data: allCats, current_page: 1, last_page: 1, total: allCats.length });
    }
    if (p.endsWith('/materials') || p.endsWith('/materials/search')) {
      const body = method === 'POST' ? await readBody(init) : {};
      const qText = String(body.q ?? q.get('q') ?? '').toLowerCase();
      const cat = String(body.category ?? q.get('category') ?? '');
      const kind = String(body.type ?? q.get('type') ?? '');
      const filtered = libraryMaterials.filter((m) => {
        if (kind === 'start_here') return m.id <= 2;
        if (kind && m.type !== kind) return false;
        if (cat && m.category !== cat) return false;
        if (qText.startsWith('#')) return m.competency_tags.some(tag => tag.toLowerCase() === qText.slice(1));
        if (qText && !(m.title + ' ' + m.description).toLowerCase().includes(qText)) return false;
        return true;
      });
      return jsonResponse({ ...page, data: filtered, total: filtered.length, featured_materials: libraryMaterials.filter(m => !m.purchase_required).slice(0, 1), competency_suggestions: ['Продуктовая стратегия', 'Исследования', 'UX-дизайн', 'Рост'], can_manage: false, can_configure: false });
    }
    if (/\/materials\/\d+\/open$/.test(p)) {
      const mid = Number(p.split('/').slice(-2, -1)[0]);
      const mat = libraryMaterials.find((m) => m.id === mid);
      if (!mat) return jsonResponse({ message: 'Материал недоступен.' }, 404);
      if (mat.purchase_required) return jsonResponse({ message: 'Требуется покупка.' }, 403);
      return jsonResponse({ material: { ...mat, content_version: 'v1', reading_position: 0 } });
    }
    if (/\/materials\/\d+\/position$/.test(p)) return jsonResponse({ ok: true });
    if (/\/materials\/\d+$/.test(p)) {
      const mid = Number(p.split('/').pop());
      const mat = libraryMaterials.find((m) => m.id === mid);
      if (!mat) return jsonResponse({ message: 'Материал недоступен.' }, 404);
      return jsonResponse({ material: mat, saved: Boolean(mat.saved), position: 0 });
    }
    if (p.endsWith('/members')) {
      const qText = (q.get('q') || '').toLowerCase();
      const city = q.get('city') || '';
      const niche = q.get('niche') || '';
      const comp = q.get('competency') || '';
      const filtered = participantMembers.filter((m) => (!qText || (m.display_name + m.help + m.request + m.profession).toLowerCase().includes(qText)) && (!city || m.city === city) && (!niche || m.niche === niche) && (!comp || m.competencies.includes(comp)));
      return jsonResponse({
        ...page,
        data: filtered.map(m => {
          const pending = requests.find(r => r.participant.user_id === m.user_id);
          const accepted = incoming.find(r => r.participant.user_id === m.user_id && st.responses?.[r.id] === 'accept');
          return { ...m, directRequestStatus: pending ? 'incoming_pending' : accepted ? 'matched' : st.choices?.[m.user_id]==='like' ? 'outgoing_pending' : 'available',
            directRequestId: pending?.id ?? null, directMatchId: accepted?.id ?? null,
            networking: { eligible: true, decision: st.choices?.[m.user_id] || null, match_id: accepted?.id ?? null } };
        }),
        total: filtered.length,
        filter_options: {
          city: [...new Set(participantMembers.map(m => m.city))],
          niche: ['Продукт', 'Дизайн', 'Маркетинг', 'Разработка'],
          competency: ['Продуктовая стратегия', 'Исследования', 'UX-дизайн', 'Рост', 'AI-продукты'],
        },
      });
    }
    if (p.endsWith('/networking/requests') && method === 'POST') {
      const body = await readBody(init);
      saveState({ ...st, choices: { ...st.choices, [body.participant_id]: 'like' } });
      return jsonResponse({ ok: true });
    }
    const opened = p.match(/\/recommendations\/(\d+)\/open$/);
    if (opened || /\/members\/\d+$/.test(p)) {
      const uid = Number(opened?.[1] || p.split('/').pop());
      const profile = participantMembers.find(m => m.user_id === uid);
      const pending = requests.find(row => row.participant.user_id === uid);
      const accepted = incoming.find(row => row.participant.user_id === uid && st.responses?.[row.id] === 'accept');
      const decision = st.choices?.[uid] ?? null;
      const match = accepted?.id ?? null;
      return jsonResponse({ profile, networking: { decision, match_id: match, eligible: true, telegram_url: match ? profile?.links.find(url=>url.startsWith('https://t.me/')) || null : null },
        directRequestStatus: match ? 'matched' : pending ? 'incoming_pending' : decision === 'like' ? 'outgoing_pending' : 'available',
        directRequestId: pending?.id || null, directMatchId: match, comments: [] });
    }
    if (p.endsWith('/reactions')) {
      const { emoji, active } = await readBody(init);
      const post = postList.find(row => row.id===Number(p.split('/').at(-2)));
      if (!post) return jsonResponse({},404);
      const reactions = post.reactions.map(r=>({...r, mine:false, count:r.count-Number(r.mine)}));
      if (active) {
        const found = reactions.find(r=>r.emoji===emoji);
        if (found) { found.mine = true; found.count++; }
        else reactions.push({emoji,count:1,mine:true});
      }
      (st.reactions ??= {})[post.id] = reactions.filter(r=>r.count);
      saveState(st);
      return jsonResponse({post:{...post,reactions:st.reactions[post.id]}});
    }
    if (p.endsWith('/feed') && method === 'POST') return savePost(await readBody(init));
    if (p.endsWith('/feed')) {
      return jsonResponse({
        types, tags, can_attach_documents: true,
        ...resultPage(postList.filter((x) => (!q.get('type_id') || x.type.id == q.get('type_id')) && (!q.get('tag_id') || x.tags.some(tag=>tag.id==q.get('tag_id'))))),
      });
    }
    if (/feed\/\d+$/.test(p)) {
      const id = Number(p.split('/').pop());
      const post = postList.find(item => item.id === id);
      if (!post) return jsonResponse({ message: 'Публикация недоступна.' }, 404);
      const mine = post.community_id === taxonomyClubId && post.author?.id === user.id;
      if (method !== 'GET' && !mine) return jsonResponse({message:'Можно изменить только свою публикацию.'},403);
      if (method === 'PUT') {
        const {body,body_marks,type_id,tag_ids} = await readBody(init);
        return savePost({body,body_marks,type_id,tag_ids},post);
      }
      if (method === 'DELETE') {
        st.posts = demoPosts.filter(row=>row.id !== id);
        delete st.commentsByPost?.[id];
        delete st.reactions?.[id];
        saveState(st);
        for (const {localId} of post.attachments || []) {
          if (!localId || st.posts.some(row=>row.attachments?.some(file=>file.localId===localId))) continue;
          const file = feedFiles.get(localId);
          if (file) URL.revokeObjectURL(file.url);
          feedFiles.delete(localId);
          try { await storeFeedMedia(localId,null); } catch { /* No persistent storage in some webviews. */ }
        }
        return jsonResponse({ok:true});
      }
      return jsonResponse({post: mine ? {...post,can_delete:true,edit_taxonomy:{types,tags}} : post});
    }
    return jsonResponse({ ...page, items: [], credentials: [] });
  };
})();
