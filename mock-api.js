(() => {
  const club = { id: 1, slug: 'product', name: 'Продуктовая стратегия' };
  const user = { id: 12, email: 'alex@example.test', is_platform_admin: false };
  const base = '/app/communities/1';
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
    people: base + '/members',
    events: base + '/events',
    materials: base + '/materials',
  };

  const STORE_KEY = 'clubhub_tma_demo_state_v1';
  let memState = { logged: false, verified: false, profile_state: 'unstarted', goal: null, profile: null, status: null, posts: null };
  function loadState() {
    try {
      const raw = sessionStorage.getItem(STORE_KEY);
      if (raw) return { ...memState, ...JSON.parse(raw) };
    } catch {}
    return { ...memState };
  }
  function saveState(next) {
    memState = { ...next };
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(memState)); } catch {}
  }

  // Resolve entry route before React mounts
  const loc = new URL(window.location.href);
  const path = loc.pathname.replace(/\/+$/, '') || '/';
  const sp = loc.searchParams;
  const tgStart = sp.get('tgWebAppStartParam') || '';
  const toParam = sp.get('to') || tgStart;

  let entryKey = null;
  if (path === '/tma') {
    entryKey = Object.prototype.hasOwnProperty.call(routes, toParam) ? toParam : 'start';
  } else if (path.startsWith('/demo/')) {
    const k = path.slice(6);
    if (Object.prototype.hasOwnProperty.call(routes, k)) entryKey = k;
  } else if (path === '/') {
    entryKey = Object.prototype.hasOwnProperty.call(routes, toParam) ? toParam : 'start';
  }

  if (entryKey) {
    const logged = !['start', 'return', 'login'].includes(entryKey);
    const returning = entryKey === 'return';
    saveState({
      logged,
      verified: entryKey === 'verified',
      profile_state: 'unstarted',
      goal: null,
      profile: null,
      status: null,
      posts: null,
    });
    try {
      for (const [k, v] of [['edplace-returning-account:v1', '12'], ['edplace-returning-email:v1', 'alex@example.test']]) {
        if (returning) localStorage.setItem(k, v); else localStorage.removeItem(k);
      }
      if (returning) sessionStorage.setItem('edplace-explicit-logout', 'true');
      else sessionStorage.removeItem('edplace-explicit-logout');
    } catch {}
    window.history.replaceState(null, '', routes[entryKey]);
  }

  const guest = { invitation_validated: true, draft: { id: 'guest', revision: 1, step: 5, fields: {} }, community: null, documents: [], processing_allowed: false };
  const types = ['Запрос', 'Кейсы', 'Анонсы'].map((name, i) => ({ name, id: i + 1, active: true, position: i, is_request: !i }));
  const tags = ['Продукт', 'Стратегия', 'Команда'].map((name, i) => ({ name, id: i + 1, active: true, position: i }));
  const defaultPosts = [
    'Как вы проверяете спрос на новую функцию до начала разработки? Поделитесь опытом.',
    'Собрали обратную связь от первых пользователей. Делюсь результатами интервью.',
  ].map((body, i) => ({
    id: i + 1,
    community_id: 1,
    author: { id: i + 2, name: ['Дарья Смирнова', 'Иван Петров'][i], profession: 'Продакт-менеджер' },
    type: types[i],
    tags: [tags[i]],
    attachments: [],
    body,
    created_at: new Date(Date.now() - 1200000).toISOString(),
    comment_count: 3,
    reactions: [{ emoji: '👍', count: 3, mine: false }, { emoji: '❤️', count: 1, mine: false }],
  }));
  const eventObj = {
    id: 42,
    community_id: 1,
    title: 'Разбор вашего продукта',
    cover: null,
    starts_at: '2027-01-18T15:00:00Z',
    tz: 'Europe/Moscow',
    format: 'online',
    price_minor: 0,
    currency: 'RUB',
    stream_url: 'https://example.test/stream',
    capacity: 15,
    agenda: 'Обсудим гипотезы и разберём примеры участников.',
  };
  const page = { data: [], current_page: 1, last_page: 1, total: 0, per_page: 20 };
  const community = {
    ...club,
    access_mode: 'free',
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
      metrics: { participants: 32, materials: 14 },
    },
  };
  const documents = ['personal_data', 'terms'].map((kind, i) => ({
    kind,
    key: kind,
    version_id: i + 1,
    version: '1',
    title: i ? 'Пользовательское соглашение' : 'Согласие на обработку персональных данных',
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
    const session = { user, csrf_token: 'synthetic', destination: home, communities: [], participant_communities: [club], preferredClub: { id: 1, slug: 'product' } };

    if (p === '/api/auth/logout') {
      st.logged = false;
      saveState(st);
      return jsonResponse({ user: null });
    }
    if (p === '/api/auth/session') {
      return jsonResponse(st.logged ? session : { ...session, user: null, preferredClub: null, destination: null, participant_communities: [] });
    }
    if (p === '/api/auth/identity') return jsonResponse({ user });
    if (p === '/api/auth/capabilities') return jsonResponse({ passkey_enabled: false, telegram_biometric_enabled: false });
    if (p === '/api/auth/email/start') {
      const body = await readBody(init);
      const email = String(body.email || 'alex@example.test');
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
      saveState(st);
      return jsonResponse(session);
    }
    if (p.includes('/guest/')) {
      const body = await readBody(init);
      if (!body.community_slug && !body.draft_id) return jsonResponse(guest);
      return jsonResponse({
        ...guest,
        community,
        documents: documents.map((d) => ({ ...d, accepted: !!body.draft_id })),
        processing_allowed: !!body.draft_id,
        draft: { ...guest.draft, step: body.step || 0, revision: 2, email: body.email },
      });
    }
    if (p === '/api/participant/entry/product/activation') {
      const data = await readBody(init);
      st.profile_state = ({ skip: 'skipped', defer: 'deferred', save: 'saved' })[data.intent] || 'skipped';
      st.goal = data.goal || null;
      st.profile = data.profile || null;
      saveState(st);
      return jsonResponse({ destination: home });
    }
    if (p === '/api/participant/entry/product' && st.verified && !q.has('show_activation')) {
      if (method === 'POST') return jsonResponse({ community_id: 1, destination: join + '?activation=goal' });
      return jsonResponse({
        community,
        positioning: community.positioning,
        mode: 'free',
        branding: {},
        documents: documents.map((d) => ({ ...d, accepted: true })),
        existing_participant: false,
        access: 'ready',
        activation_allowed: false,
        verified_email: user.email,
      });
    }
    if (p === '/api/participant/entry/product') {
      return jsonResponse({
        community,
        positioning: community.positioning,
        mode: 'free',
        branding: {},
        documents: [],
        access: 'ready',
        activation_allowed: true,
        profile_state: st.profile_state || 'unstarted',
        notification_preferences: { events: false, club_news: false },
        profile: st.profile || null,
        goal: st.goal || null,
        destination: join + (q.has('show_deferred_profile') ? '?activation=profile' : '?activation=goal'),
        verified_email: user.email,
      });
    }
    if (p.endsWith('/admission')) return jsonResponse({ community });
    if (p.endsWith('/rsvp') && method === 'PUT') {
      const body = await readBody(init);
      st.status = body.status || null;
      saveState(st);
    }
    const going = Number(st.status === 'going');
    const rsvp = {
      event_id: 42,
      status: st.status || null,
      going_count: 6 + going,
      maybe_count: 2 + Number(st.status === 'maybe'),
      remaining: 9 - going,
      capacity: 15,
      full: false,
      rsvp_available: true,
    };
    const actions = {
      networking: ['Посмотреть участников', '/members'],
      help: ['Создать запрос', '/feed?compose=request'],
      experience: ['Открыть ленту', '/feed'],
      material: ['Открыть библиотеку', '/materials'],
      event: ['Посмотреть встречу', '/events/42'],
      offer: ['Посмотреть предложение', '/offer'],
    };
    const [label, href] = actions[st.goal] || [];
    const postList = Array.isArray(st.posts) && st.posts.length ? st.posts : defaultPosts;

    if (p.endsWith('/dashboard')) {
      return jsonResponse({
        community: club,
        branding: club,
        member_total: 32,
        event_total: 4,
        today: { event: eventObj, post: postList[0] },
        event_rsvp: rsvp,
        profile_state: st.profile_state,
        goal: st.goal || null,
        recommendation_state: 'ready',
        next_action: href ? { label, href: base + href } : null,
        recommendation_subject: st.goal === 'event' ? { ...eventObj, kind: 'event' } : null,
      });
    }
    if (p.endsWith('/events')) return jsonResponse({ ...page, data: [eventObj], total: 1 });
    if (p.endsWith('/rsvp')) return jsonResponse({ rsvp });
    if (p.endsWith('/events/42')) return jsonResponse({ event: eventObj });
    if (p.endsWith('/communities')) return jsonResponse({ data: [club] });
    if (p.endsWith('/profile') || p.endsWith('/profile/matching')) return jsonResponse({ profile: null, competencies: [] });
    if (p.endsWith('/recommendations')) return jsonResponse({ status: 'ready', data: [] });
    if (p.endsWith('/networking/matches')) return jsonResponse({ ...page, incomingRequests: [], incomingRequestCount: 0 });
    if (p.endsWith('/rituals')) return jsonResponse({ rituals: [], can_moderate: false, can_propose: false });
    if (p.endsWith('/event-proposals')) return jsonResponse({ proposals: [], can_moderate: false });
    if (p.endsWith('/curriculum')) return jsonResponse({ data: [], progress: { total: 0, completed: 0 }, can_configure: false });
    if (p.endsWith('/members')) {
      return jsonResponse({
        ...page,
        total: 32,
        filter_options: {
          city: ['Москва', 'Санкт-Петербург', 'Казань'],
          niche: ['Продукт', 'Дизайн', 'Разработка'],
          competency: ['Стратегия', 'Исследования', 'Рост'],
        },
      });
    }
    if (p.endsWith('/reactions')) {
      const { emoji, active } = await readBody(init);
      return jsonResponse({ post: { ...postList[0], reactions: [{ emoji, count: active ? 4 : 3, mine: active }] } });
    }
    if (p.endsWith('/feed') && method === 'POST') {
      const data = await readBody(init);
      const post = {
        ...defaultPosts[0],
        ...data,
        id: 100 + postList.length,
        type: types.find((t) => t.id === Number(data.type_id)) || types[0],
        author: { id: 12, name: 'Алексей', profession: 'Участник' },
        tags: tags.filter((t) => data.tag_ids?.includes(t.id)),
        attachments: [],
        reactions: [],
        comment_count: 0,
        created_at: new Date().toISOString(),
      };
      st.posts = [post, ...postList];
      saveState(st);
      return jsonResponse({ post });
    }
    if (p.endsWith('/feed')) {
      return jsonResponse({
        ...page,
        types,
        tags,
        data: postList.filter((x) => !q.get('type_id') || x.type.id == q.get('type_id')),
        total: postList.length,
      });
    }
    if (/feed\/\d+$/.test(p)) {
      const id = Number(p.split('/').pop());
      return jsonResponse({ post: postList.find((post) => post.id === id) || postList[0] });
    }
    return jsonResponse({ ...page, items: [], credentials: [] });
  };
})();
