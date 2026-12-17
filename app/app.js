// Страница поездок в Telegram: стартовый экран (поездки, компания, новая поездка) и поездка — план, расход, баланс, история.
// Таблицу читает и пишет Apps Script (apps-script/Api.js); доли и долги считает apps-script/Logic.js — тот же файл, что на сервере.
// Без ?api= страница работает на подделках из mock.js
(() => {
  'use strict';
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const BB = tg && tg.isVersionAtLeast('6.1') ? tg.BackButton : null; // нет её — «назад» стрелкой в шапке поездки
  const Q = new URLSearchParams(location.search), API = Q.get('api') || '';
  const V = 8; // API_VERSION в Api.js
  const NO_TRIP = 'Нет доступа к поездке';
  // view — '' (загрузка), 'home' или 'trip'; h — ответ home; d — ответ load; tab — экран поездки ('' — обзор с плитками разделов); kind — форма расхода ('expense') или возврата ('return');
  // f — поля формы; edit — ID исправляемой записи; back — куда вернуться из формы; cur — валюта баланса; ren — переименование {old, name};
  // preview — видно, что уйдёт в чат: true — «кто кому», дата — план на этот день; text — он же, если его поправили (null — как есть); ev — форма события; card — ID события в карточке; past — видны прошедшие дни плана; tf — форма поездки;
  // stale — на экране данные прошлого запуска, свежие ещё идут с сервера (enter, goHome); fill — форма «Моя часть» {id, amount};
  // pair — раскрытый долг в «Балансе» («от→кому»); man — форма человека компании {key, name, nick, sex, bday}, key пустой — новый;
  // one — key человека, чья страница открыта
  const S = { view: '', h: null, tab: '', d: null, kind: 'expense', f: {}, edit: 0, back: '', cur: '', ren: null, preview: false, text: null,
    ev: null, card: null, past: false, log: false, tf: null, busy: false, stale: false, fill: null, pair: '', man: null, one: '', conv: { sum: '', from: '', to: '' } };
  const $app = document.getElementById('app'), BOOT = $app.innerHTML;
  let hit = {}; // data-* нажатой кнопки: бледнеет, пока идёт запись (render)
  let nav = 0; // номер перехода: ответ сервера, пришедший после следующего перехода, экран не трогает

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const money = (v, cur) => fmt_(v) + ' ' + cur;
  const exact = (v, digits) => round_(v, digits) === v; // как в form_ (Api.js): точнее валюты сервер не примет
  const names = () => S.d.people.map(p => p.name);
  // Имя из записи → как в «Участниках», даже если в таблице поправили регистр; незнакомое → ''
  const known = n => names().find(x => norm_(x) === norm_(n == null ? '' : n)) || '';
  // Глагол по полу человека («Участники», «Пол»); пол не указан — «отдал(а)»
  const did = (n, verb, f = verb + 'а') => ({ М: verb, Ж: f }[(S.d.sex || {})[norm_(n)]] || verb + '(а)');
  const utcToday = () => new Date().toISOString().slice(0, 10); // как у сервера вне поездки
  const year = () => (S.d ? S.d.today : utcToday()).slice(0, 4);
  const full = iso => (/^\d{4}-\d\d-\d\d$/.test(iso || '') ? dmy_(iso) : iso || '');
  const day = iso => (full(iso).slice(6) === year() ? full(iso).slice(0, 5) : full(iso)); // этот год не пишем; в «Истории» — full
  const range = t => [t.start, t.end].filter(Boolean).map(full).join(' – '); // поездки бывают в разные годы
  const hm = t => (minutes_(t) === null ? '' : hhmm_(t).padStart(5, '0')); // «8:00» → «08:00»: так его берёт поле времени
  const loadScript = src => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error('Нет ' + src));
    document.head.append(s);
  });

  /* ---------- сервер ---------- */

  // Последние ответы home и load на этом телефоне: с ними приложение открывается сразу.
  // Только с настоящим сервером; в ключе версия API и Telegram ID
  const KEY = API ? 'travel-' + V + '-' + (tg?.initDataUnsafe?.user?.id ?? '') + ':' : '';
  const stored = k => { try { return KEY ? localStorage.getItem(KEY + k) : null; } catch (e) { return null; } };
  const store = (k, v) => { try { if (KEY) v == null ? localStorage.removeItem(KEY + k) : localStorage.setItem(KEY + k, v); } catch (e) { /* хранилище закрыто или полно — без кэша */ } };
  const cached = k => { try { return JSON.parse(stored(k)); } catch (e) { return null; } };
  const keep = d => store('trip-' + d.trip.id, JSON.stringify(d));
  // Пока данные прошлого запуска: дата и всё, что пишет в таблицу, неактивны — их «Сегодня» могло быть вчерашним
  // ✎ и ＋ стартового экрана — тоже: открытая форма разошлась бы со списком, который ещё идёт с сервера
  const STALE = '[data-k=date], #save, [data-act=cancel], [data-act=cancelEv], [data-act=send], [data-act=renSave], [data-act=confirm], [data-act=paid], [data-act=undo], [data-act=editTrip], [data-act=man]';

  const pause = i => new Promise(ok => setTimeout(ok, 1000 * 2 ** i));
  // Ответ сервера {ok, result} или {ok: false, error, busy?}; тестовый режим отвечает так же
  async function api(action, data) {
    const req = Object.assign({ action, v: V, trip: S.d ? S.d.trip.id : undefined }, data), read = action === 'load' || action === 'home';
    // тело — строка: браузер шлёт её как text/plain без предварительного запроса, на который Apps Script не отвечает
    const body = JSON.stringify(Object.assign(req, { initData: tg ? tg.initData : '' }));
    for (let i = 0; ; i++) {
      let j;
      try {
        j = API ? await (await fetch(API, { method: 'POST', body })).json() : await window.MockApi(req);
      } catch (e) {
        // нет сети или Google отдал страницу ошибки вместо JSON. Чтение повторяем, запись нет: она могла пройти, вышел бы дубль
        if (read && i < 2) { await pause(i); continue; }
        throw new Error(read ? 'Сервер Google не ответил' : 'Сервер Google не ответил. Проверь «Историю», прежде чем повторять');
      }
      // busy: сервер не дождался очереди на запись и ничего не записал — повторяем через 1, 2 и 4 секунды
      if (j.busy && i < 3) { await pause(i); continue; }
      if (!j.ok) throw Object.assign(new Error(j.error), { server: true, busy: !!j.busy });
      return j.result;
    }
  }

  function setData(d) { S.d = d; keep(d); }
  function setHome(h) { S.h = h; store('home', JSON.stringify(h)); }

  let toastTimer;
  function toast(msg, err) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = err ? 'err' : '';
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), err ? 6000 : 2500);
  }

  const ask = text => new Promise(ok => (tg && tg.isVersionAtLeast('6.2') ? tg.showConfirm(text, ok) : ok(confirm(text))));

  // Запрос с записью: до ответа нажатая кнопка бледнеет, остальные не нажимаются (render), ошибка видна внизу. fn возвращает текст подсказки
  async function run(fn) {
    if (S.busy) return;
    S.busy = true;
    render();
    try {
      const msg = await fn();
      if (msg) toast(msg);
    } catch (e) {
      toast(e.message || String(e), true);
    }
    S.busy = false;
    render();
  }

  /* ---------- картинки людей ---------- */

  // Кружок с первой буквой; цвет — от имени, одинаковый при каждом запуске
  const ava = name => {
    const n = String(name), hue = [...norm_(n)].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 0);
    return `<span class="ava" style="background:hsl(${hue} 50% 45%)" aria-hidden="true">${esc(([...n.trim()][0] || '?').toUpperCase())}</span>`;
  };
  // С именем под кружком; act — кружок-кнопка, с on — переключатель
  const who = (name, act, v, on, me) => (act ? `<button class="who${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}"${on == null ? '' : ` aria-pressed="${!!on}"`}>` : '<span class="who">') +
    ava(name) + `<span class="nm">${esc(name)}${me ? '<span class="hint"> · я</span>' : ''}</span>` + (act ? '</button>' : '</span>');
  const faces = (list, max = 7) => `<div class="faces" role="img" aria-label="${esc(list.map(p => p.name).join(', '))}">` +
    list.slice(0, max).map(p => ava(p.name)).join('') + (list.length > max ? `<span class="ava more">+${list.length - max}</span>` : '') + '</div>';

  // Значок-кнопка: ✎ и ＋, как у списков finance-app
  const tool = (act, v, icon, aria) => `<button class="tool" data-act="${act}" data-v="${esc(v)}" aria-label="${esc(aria)}">${icon}</button>`;
  const head = (title, plus) => `<div class="row tools"><h3 class="day grow">${title}</h3>${plus}</div>`; // заголовок со значками справа
  // Что уйдёт в чат — до отправки; day — план на этот день, его текст можно поправить; '' — долги: только посмотреть, в чате там упоминания
  const askSend = (text, day) => (day ? done(`<textarea data-x rows="1" maxlength="4096" aria-label="Текст для чата">${esc(S.text ?? text)}</textarea>`)
    : `<div class="preview">${esc(text)}</div>`) + `<div class="row" style="margin-top:8px"><button class="btn small" data-act="send" data-v="${day}">Отправить</button>` +
    `<button class="btn small ghost" data-act="preview" data-v="${day}">Отмена</button></div>`;

  /* ---------- стартовый экран, страница и форма человека, форма поездки ---------- */

  function homeHtml() {
    const h = S.h;
    // без единой поездки ＋ можно не заметить — вместо него большая кнопка
    const big = h.canCreate && !h.trips.length;
    // ✎ — рядом с кнопкой карточки, а не в ней: кнопку в кнопку не вложить
    let out = '<div class="home">' + head('Поездки', h.canCreate && !big ? tool('newTrip', '', '＋', 'Создать поездку') : '') + (h.trips.length ? h.trips.map(t => `<div class="trip"><button class="card" data-act="trip" data-v="${esc(t.id)}">` +
      `<b class="title">${esc(t.name)}</b><div class="hint">${esc(range(t))}</div>${faces(t.people)}</button>` +
      tool('editTrip', t.id, '✎', 'Изменить поездку «' + t.name + '»') + '</div>').join('')
      : '<div class="card hint">Поездок пока нет. ' + (h.canCreate ? 'Создай первую' : 'Попроси, чтобы тебя добавили в поездку, — она появится здесь') + '</div>');
    if (big) out += '<button class="btn" data-act="newTrip">Создать поездку</button>';
    if (h.canCreate) {
      out += head('Компания', tool('man', '', '＋', 'Добавить человека в компанию')) + '<div class="card crowd">' + h.company.map(p => who(p.name, 'one', p.key, null, p.me)).join('') + '</div>';
    }
    return out + '</div>';
  }

  const one = () => S.one && S.h.company.find(p => p.key === S.one);
  // Страница человека компании; «Изменить» — форма, её «Закрыть» и «Сохранить» вернут сюда
  function oneHtml(p) {
    const row = (label, v) => `<label>${label}</label>` + (v ? `<div class="val">${esc(v)}</div>` : '<div class="val hint">Не указан</div>');
    return `<div class="row head">${ava(p.name)}<h2 class="grow">${esc(p.name)}${p.me ? '<span class="hint"> · я</span>' : ''}</h2>` +
      '<button class="btn small ghost" data-act="close">Закрыть</button></div><div class="card">' + row('Пол', { М: 'Мужской', Ж: 'Женский' }[p.sex]) +
      row('День рождения', full(p.bday)) + row('Ник в Telegram', p.nick && '@' + cleanNick_(p.nick)) + '</div>' +
      `<button class="btn ghost" data-act="man" data-v="${esc(p.key)}">Изменить</button>`;
  }

  // Те же правила, что у сервера (savePerson, freeName_). Занятое имя и ник проверит он
  function manCheck() {
    const m = S.man, name = m.name.trim(), nick = cleanNick_(m.nick);
    if (!name) return { error: '' };
    if (/[:;,]/.test(name)) return { error: 'Имя — без «:», «;» и «,»' };
    if (!m.sex) return { error: 'Выбери пол' };
    if (m.bday && (m.bday < '1900' || m.bday > utcToday())) return { error: 'Проверь день рождения' };
    if (nick && !/^[a-z0-9_]{5,32}$/.test(nick)) return { error: 'Ник — от 5 до 32 латинских букв, цифр и «_»' };
    return { data: { name, nick, sex: m.sex, bday: m.bday } };
  }

  function manHtml() {
    const m = S.man, text = (k, ph, more) => done(`<input data-m="${k}" autocomplete="off" enterkeyhint="done" value="${esc(m[k])}" placeholder="${ph}" ${more}>`);
    return `<div class="row head"><h2 class="grow">${m.key ? 'Изменить' : 'Новый человек'}</h2><button class="btn small ghost" data-act="close">Закрыть</button></div>` +
      '<div class="card"><label>Имя</label>' + text('name', 'Имя', 'maxlength="30"') +
      '<label>Пол</label><div class="chips wide">' + chip('sex', 'М', 'Мужской', m.sex === 'М') + chip('sex', 'Ж', 'Женский', m.sex === 'Ж') + '</div>' +
      `<label>День рождения</label><input type="date" data-m="bday" min="1900-01-01" max="${utcToday()}" value="${esc(m.bday)}">` +
      '<label>Ник в Telegram</label>' + text('nick', '@ник', 'autocapitalize="off" spellcheck="false"') +
      '<div class="hint" style="margin-top:6px">По нику бот узнает человека, когда тот откроет приложение</div>' +
      (m.key ? '<div class="hint" style="margin-top:6px">Имя и пол изменятся во всех поездках</div>' : '') + '</div>' +
      '<div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveMan">Сохранить</button>';
  }

  // Новая поездка (t нет) или правка: старые валюты остаются на местах, участники только добавляются
  function tripForm(t) {
    S.tf = t ? { id: t.id, name: t.name, start: t.start, end: t.end, tz: t.tz, curs: t.curs.slice(), old: t.curs.slice(), am: !!t.morning, morning: hm(t.morning) || '08:00' }
      : { id: '', name: '', start: '', end: '', tz: Intl.DateTimeFormat().resolvedOptions().timeZone, curs: [], old: [], am: true, morning: '08:00' };
    Object.assign(S.tf, { cur: '', pick: {}, self: true });
    render();
    scrollTo(0, 0);
  }

  // Компания, кого в поездке ещё нет. Страница не знает Telegram ID — сверяем по имени и нику
  function offer() {
    const t = S.tf, here = t.id ? S.d.people : [], nick = p => cleanNick_(p.nick);
    return S.h.company.filter(p => !p.me && !here.some(x => norm_(x.name) === norm_(p.name) || (nick(x) && nick(x) === nick(p))));
  }

  function tripCheck() {
    const t = S.tf, iso = v => /^\d{4}-\d\d-\d\d$/.test(v);
    if (!t.name.trim() || !iso(t.start) || !iso(t.end)) return { error: '' };
    if (t.end < t.start) return { error: 'Конец — не раньше начала' };
    try { new Intl.DateTimeFormat('en-US', { timeZone: t.tz.trim() }); } catch (e) { return { error: 'Нет такого часового пояса: выбери из списка' }; }
    if (t.am && !t.morning) return { error: 'Укажи время плана на день' };
    if (!t.curs.length) return { error: 'Добавь хотя бы одну валюту' };
    if (t.cur.trim()) return { error: 'Нажми «Добавить» у валюты' };
    return { data: { name: t.name.trim(), start: t.start, end: t.end, tz: t.tz.trim(), curs: t.curs, morning: t.am ? t.morning : '', self: t.self,
      people: Object.keys(t.pick).filter(k => t.pick[k]).map(key => ({ key })) } };
  }

  function tripFormHtml() {
    const t = S.tf, zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [], list = offer();
    const text = (k, ph, more) => done(`<input data-t="${k}" autocomplete="off" enterkeyhint="done" value="${esc(t[k])}" placeholder="${ph}"${more || ''}>`);
    let h = `<div class="row head"><h2 class="grow">${t.id ? 'Поездка' : 'Новая поездка'}</h2><button class="btn small ghost" data-act="close">Закрыть</button></div>` +
      '<div class="card"><label>Название</label>' + text('name', 'Вьетнам, весна', ' maxlength="100"') +
      `<div class="two"><div><label>Начало</label><input type="date" data-t="start" value="${esc(t.start)}"></div>` +
      `<div><label>Конец</label><input type="date" data-t="end" value="${esc(t.end)}"></div></div>` +
      '<label>Часовой пояс</label>' + text('tz', 'Asia/Ho_Chi_Minh', ' list="zones" autocapitalize="off" spellcheck="false"') +
      '<datalist id="zones">' + zones.map(z => `<option value="${esc(z)}">`).join('') + '</datalist>' +
      '<div class="hint" style="margin-top:6px">По нему приложение знает, какое сегодня число, а бот присылает сообщения</div>' +
      '<label>Валюты — первая основная</label>' + (t.curs.length ? '<div class="chips">' + t.curs.map(c => (t.old.includes(c)
        ? `<span class="chip">${esc(c)}</span>` : chip('curDel', c, esc(c) + ' ✕', false))).join('') + '</div>' : '') +
      '<div class="row add">' + text('cur', 'Код: VND, USD', ' maxlength="3" autocapitalize="characters"') + '<button class="btn small ghost" data-act="curAdd">Добавить</button></div>' +
      `<label class="check"><input type="checkbox" data-t="am"${t.am ? ' checked' : ''}>Присылать план на день</label>` +
      (t.am ? '<div style="margin-top:8px">' + done(`<input type="time" data-t="morning" value="${esc(t.morning)}" aria-label="Время плана на день">`) + '</div>' : '') + '</div>';
    if (t.id) h += S.d.trip.chat ? '<div class="card hint">Чат привязан</div>' : bindHtml(); // о чате спрашивают в настройках поездки
    // создатель — кружок-переключатель: может создать поездку и не ехать сам
    h += '<div class="card"><h3>Участники</h3><div class="crowd">' + (t.id ? S.d.people.map(p => who(p.name)).join('') : who(S.h.me, 'self', '', !!t.self)) + '</div>';
    h += '<div class="row tools"><label class="grow">Из компании</label>' + tool('man', '', '＋', 'Добавить человека в компанию') + '</div>' +
      (list.length ? '<div class="crowd">' + list.map(p => who(p.name, 'pick', p.key, !!t.pick[p.key])).join('') + '</div>'
        : '<div class="hint">Все из компании уже здесь. ＋ добавит нового человека</div>') + '</div>';
    return h + `<div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveTrip">${t.id ? 'Сохранить' : S.busy ? 'Создаю поездку…' : 'Создать поездку'}</button>`;
  }

  /* ---------- форма расхода ---------- */

  // Новый расход: сегодня, основная валюта, платил я, участвуют все (off — кого сняли: кто придёт в поездку позже, отмечен сам)
  function blank() {
    const d = S.d;
    Object.assign(S, { kind: 'expense', edit: 0, back: '' });
    S.f = { date: d.today, what: '', amount: '', cur: d.trip.curs[0], pay: { [d.me]: true }, paid: {}, payParts: false, off: {}, parts: false, share: {}, note: '' };
  }

  const whole = (what, cur) => what + (decimals_(cur) ? ' — не больше двух знаков после запятой' : ' в ' + cur + ' — без дробной части');

  // Форма → {data} для save, иначе {error} (пустой — просто не дозаполнено). Те же правила, что в form_ (Api.js)
  function check() {
    const f = S.f, d = S.d, cur = f.cur, all = names(), amount = num_(f.amount), digits = decimals_(cur);
    if (!f.date || !d.trip.curs.includes(cur) || !(amount > 0)) return { error: '' };
    if (!exact(amount, digits)) return { error: whole('Сумма', cur) };
    if (S.kind === 'return') {
      if (!all.includes(f.from) || !all.includes(f.to)) return { error: '' };
      return f.from === f.to ? { error: 'Кто отдал и кому — разные люди' } : { data: { date: f.date, from: f.from, to: f.to, amount, cur } };
    }
    // своя сумма; пустое поле у плательщиков — поровну из остатка, у участников — «впишет сам» (normWait_: один пустой — просто остаток)
    const parts = (who, vals) => who.map(name => {
      const v = vals ? String(vals[name] || '').trim() : '';
      return v ? { name, amount: num_(v) } : { name };
    });
    const payers = all.filter(n => f.pay[n]), pays = parts(payers, payers.length > 1 && f.payParts ? f.paid : null);
    if (!payers.length) return { error: 'Отметь, кто платил' };
    const badPay = pays.find(s => s.amount != null && !exact(s.amount, digits));
    if (badPay) return { error: whole('Платил ' + badPay.name + ': сумма', cur) };
    const paid = splitExpense_(amount, pays, cur, 'Суммы плательщиков');
    if (paid.error) return { error: paid.error };
    const who = all.filter(n => !f.off[n]);
    const shares = f.parts ? normWait_(parts(who, f.share).map(s => (s.amount == null ? { name: s.name, wait: true } : s)), amount, cur) : parts(who);
    const bad = shares.find(s => s.amount != null && !exact(s.amount, digits));
    if (bad) return { error: whole(bad.name + ': сумма', cur) };
    const split = splitExpense_(amount, shares, cur);
    return split.error ? { error: split.error }
      : { parts: split.parts, paid: paid.parts, data: { date: f.date, what: f.what, amount, cur, payers: pays, shares, note: f.note } };
  }

  // Суммы плательщиков (k = 'p') или участников ('s'): ровно одно пустое поле — в нём остаток, его видно сразу (refresh).
  // На сервер оно уходит пустым — «остаток». Остаток не больше 0 — поле пустое, ошибку покажет check
  function rest(k) {
    const f = S.f, vals = k === 'p' ? f.paid : f.share, who = names().filter(n => (k === 'p' ? f.pay[n] : !f.off[n]));
    const empty = who.filter(n => !String(vals[n] || '').trim());
    const left = round_(num_(f.amount) - who.reduce((a, n) => a + num_(vals[n]), 0), decimals_(f.cur));
    return empty.length === 1 && left > 0 ? { [empty[0]]: fmt_(left) } : {};
  }

  // Под формой — по участникам, кто кому должен за этот расход (owes_: так его делит и баланс, строки сходятся с ним); покрывший свою часть
  // сам зачёркнут: видно, что он учтён. У записи из «Истории» зачёркнут и долг, который пара уже закрыла (pairDebts_)
  function owesHtml(c) {
    const cur = c.data.cur, d = S.d, wait = c.data.shares.filter(s => s.wait).map(s => s.name), moves = owes_(c.paid, c.parts);
    const done = !S.edit ? [] : pairDebts_(d.expenses, d.returns, names(), d.rates, d.trip.curs).flatMap(p => p.items)
      .filter(it => it.kind === 'expense' && it.row.id === S.edit && !it.open);
    const line = (text, v, off) => `<div class="row${off ? ' off' : ''}"><span class="t">${esc(text)}</span><span class="sum">${esc(money(v, cur))}</span></div>`;
    return (!moves.length ? '<div>Никто никому не должен</div>' : Object.keys(c.parts).filter(n => c.parts[n] > 0).map(n => {
      const own = moves.filter(t => t.from === n);
      return own.length ? own.map(t => line(n + ' → ' + t.to, t.amount, done.some(it => it.from === n && it.to === t.to))).join('') : line(n, c.parts[n], true);
    }).join('')) + (wait.length ? `<div>Пока поровну — ждём сумму: ${esc(wait.join(', '))}</div>` : '');
  }

  const chip = (act, v, label, on, k) => `<button class="chip${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}"${k ? ` data-k="${k}"` : ''}>${label}</button>`;
  // ✓ справа в поле: прячет клавиатуру, у цифровой клавиатуры iPhone своей «Готово» нет. В неактивном поле ничего не делает
  const done = input => `<span class="inp">${input}<button class="done" data-act="done" tabindex="-1" aria-label="Готово">✓</button></span>`;
  const numInput = (attr, v, ph) => done(`<input ${attr} inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${esc(v)}" placeholder="${ph}">`);
  // all — действие первого чипа «Все», чтобы не нажимать каждого: горит, когда отмечены все (ACT.onAll, ACT.tagAll)
  const people = (act, on, k, all) => '<div class="chips">' + (all ? chip(all, '', 'Все', names().every(on)) : '') +
    names().map(n => chip(act, n, esc(n), on(n), k)).join('') + '</div>';
  const curs = () => '<div class="chips wide" style="margin-top:8px">' + S.d.trip.curs.map(c => chip('set', c, esc(c), S.f.cur === c, 'cur')).join('') + '</div>';

  // «Сегодня», «Вчера», позавчера и 📅 — прозрачное поле даты поверх кнопки. В поле день перед позавчера: нажатие выбирает его
  // и пишет на кнопке (focusin ниже), а открывшийся календарь — любую другую дату
  function dateRow(label) {
    const t = S.d.today, days = [t, shiftIso_(t, -1), shiftIso_(t, -2)], own = !days.includes(S.f.date), v = own ? S.f.date : shiftIso_(t, -3);
    return `<label>${label}</label><div class="row dates">` + days.map((d, i) => chip('set', d, i < 2 ? ['Сегодня', 'Вчера'][i] : dmy_(d), S.f.date === d, 'date')).join('') +
      `<div class="chip datepick${own ? ' on' : ''}">${own ? dmy_(v) : '📅'}<input type="date" data-k="date" value="${esc(v)}" aria-label="Календарь"></div></div>`;
  }

  function formHtml() {
    const f = S.f, ret = S.kind === 'return';
    let h = S.edit || ret ? `<div class="row head"><h2 class="grow">${ret ? 'Возврат' : 'Расход'}${S.edit ? ' #' + esc(S.edit) : ''}</h2>` +
      '<button class="btn small ghost" data-act="close">Закрыть</button></div>' : '';
    h += '<div class="card">' + dateRow('Дата');
    if (ret) {
      h += '<label>Кто отдал</label>' + people('set', n => f.from === n, 'from') + '<label>Кому</label>' + people('set', n => f.to === n, 'to') +
        '<label>Сумма</label>' + numInput('data-k="amount"', f.amount, '0') + curs();
    } else {
      const pay = names().filter(n => f.pay[n]);
      h += '<label>За что</label>' + done(`<input data-k="what" autocomplete="off" enterkeyhint="done" maxlength="200" value="${esc(f.what)}" placeholder="Ужин, такси, отель">`) +
        '<label>Сумма</label>' + numInput('data-k="amount"', f.amount, '0') + curs() +
        '<label>Платил</label>' + people('pay', n => !!f.pay[n]);
      // двое и больше: поровну или у каждого своя сумма; пустое поле — остаток
      if (pay.length > 1) {
        h += '<div class="chips wide mode">' + chip('payParts', '', 'Поровну', !f.payParts) + chip('payParts', '1', 'Суммы', f.payParts) + '</div>';
        if (f.payParts) h += pay.map(n => `<div class="row share"><span class="grow">${esc(n)}</span>` + numInput(`data-p="${esc(n)}"`, f.paid[n] || '', '') + '</div>').join('');
      }
      h += '<label>Участвовал</label>' + people('on', n => !f.off[n], '', 'onAll') +
        '<div class="chips wide mode">' + chip('parts', '', 'Поровну', !f.parts) + chip('parts', '1', 'Суммой', f.parts) + '</div>';
      // у каждого своя сумма; пустое поле — человек впишет сам (fillShare), одно пустое — остаток (rest)
      if (f.parts) {
        h += names().filter(n => !f.off[n]).map(n => `<div class="row share"><span class="grow">${esc(n)}</span>` +
          numInput(`data-s="${esc(n)}"`, f.share[n] || '', '') + '</div>').join('');
      }
      h += '<label>Комментарий</label>' + done(`<textarea data-k="note" rows="2" maxlength="500" placeholder="Необязательно">${esc(f.note)}</textarea>`);
    }
    h += '</div><div id="calc" class="calc"></div><button id="save" class="btn" data-act="save">Сохранить</button>';
    if (S.edit) h += '<button class="btn danger" data-act="cancel">Отменить</button>';
    return h;
  }

  // Ввод в поле не перерисовывает форму (иначе слетит курсор) — только разбивку и кнопку
  function refresh() {
    const calc = document.getElementById('calc'), save = document.getElementById('save');
    if (!save) return;
    const c = S.man ? manCheck() : S.tf ? tripCheck() : S.fill ? fillCheck() : planLike() && S.ev ? evCheck() : check();
    save.disabled = S.stale || !c.data;
    calc.className = 'calc' + (c.error ? ' err' : ' hint');
    calc.innerHTML = c.error ? esc(c.error) : c.parts ? owesHtml(c) : '';
    // пустое поле с остатком (rest) — по мере ввода; поле, где сейчас печатают, не трогаем
    $app.querySelectorAll('[data-s], [data-p]').forEach(el => {
      const k = el.dataset.s != null ? 's' : 'p', n = el.dataset[k], typed = String((k === 's' ? S.f.share : S.f.paid)[n] || '').trim();
      if (!typed && el !== document.activeElement) el.value = rest(k)[n] || '';
      el.toggleAttribute('data-auto', !typed && !!el.value);
    });
  }

  // Поле с текстом для чата — по высоте текста: видно всё, что уйдёт
  function fit() {
    const el = $app.querySelector('[data-x]');
    if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
  }

  // Ответ сервера после записи — на экран; печатают в поле — не перерисовываем, иначе закроется клавиатура
  function settle() {
    if (!document.activeElement.matches('input, textarea')) return render();
    $app.querySelectorAll(STALE).forEach(b => (b.disabled = false));
    refresh();
  }

  // «1500000» → «1 500 000» прямо в поле, точка → запятая; курсор остаётся после той же цифры
  function spaced(el) {
    const v = el.value, kept = s => s.replace(/[^\d,.]/g, '').length, at = kept(v.slice(0, el.selectionStart));
    const [int, ...frac] = v.replace(/[^\d,.]/g, '').split(/[,.]/);
    const out = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (frac.length ? ',' + frac.join('') : '');
    if (out === v) return;
    let i = 0;
    for (let n = 0; i < out.length && n < at; i++) if (out[i] !== ' ') n++;
    el.value = out;
    el.setSelectionRange(i, i);
  }

  async function save() {
    const was = S.edit, kind = S.kind, back = S.back, to = S.f.to, r = await api('save', { kind, id: was || undefined, data: check().data });
    setData(r);
    blank();
    if (back) S.tab = back;
    scrollTo(0, 0);
    // возврат, записанный не получателем, войдёт в долги, когда получатель подтвердит (Api.js save)
    return (kind === 'return' ? 'Возврат #' : 'Расход #') + r.id + (was ? ' сохранён' : ' записан') + (kind === 'return' && to !== r.me ? '. Ждём, что ' + to + ' подтвердит' : '');
  }

  // Запись из «Истории» → поля формы
  function open(id, kind) {
    const o = S.d[kind === 'return' ? 'returns' : 'expenses'].find(x => String(x.id) === id), all = names();
    const f = { date: o.date, amount: fmt_(num_(o.amount)), cur: String(o.cur).trim().toUpperCase(), from: known(o.from), to: known(o.to) };
    if (kind === 'expense') {
      const share = {}, off = Object.fromEntries(all.map(n => [n, true])), pay = {}, paid = {};
      // незнакомое имя (его видно в «Баланс» → «Не посчитано») — сохранение его уберёт
      const list = (parseShares_(o.shares) || []).map(s => Object.assign({}, s, { name: known(s.name) })).filter(s => s.name);
      const parts = splitExpense_(num_(o.amount), list, f.cur).parts || {};
      list.forEach(s => {
        delete off[s.name];
        if (s.amount != null) share[s.name] = fmt_(s.amount);
        else if (s.pct != null && parts[s.name] != null) share[s.name] = fmt_(parts[s.name]); // процент, вписанный руками, — суммой: в форме процентов нет
      });
      // у плательщиков процентов в форме нет: вписанный руками процент станет остатком
      (parseShares_(o.payer) || []).forEach(s => {
        const n = known(s.name);
        if (!n) return;
        pay[n] = true;
        if (s.amount != null) paid[n] = fmt_(s.amount);
      });
      Object.assign(f, { what: o.what, pay, paid, payParts: Object.keys(paid).length > 0, off, share,
        parts: list.some(s => s.amount != null || s.pct != null || s.wait), note: String(o.note == null ? '' : o.note) });
    }
    Object.assign(S, { tab: 'expense', kind, edit: o.id, back: 'history', f });
    render();
    scrollTo(0, 0);
  }

  /* ---------- история ---------- */

  // «Аня: 300 000; Борис» → «платили: Аня 300 000 и Борис 200 000»; суммы — только если их вписали и они разные
  function paidBy(o) {
    const list = parseShares_(o.payer);
    if (!list || !list.length) return 'платил: ' + o.payer;
    const parts = splitExpense_(num_(o.amount), list, String(o.cur).trim().toUpperCase()).parts, v = parts ? Object.values(parts) : [];
    const sums = list.some(s => s.amount != null || s.pct != null) && v.some(x => x !== v[0]);
    const n = list.map(s => s.name + (sums ? ' ' + fmt_(parts[s.name]) : ''));
    return n.length > 1 ? 'платили: ' + n.slice(0, -1).join(', ') + ' и ' + n[n.length - 1] : did(list[0].name, 'платил') + ': ' + n[0];
  }

  // Кто ещё не вписал свою сумму («Имя: ?»)
  const waits = o => (parseShares_(o.shares) || []).filter(s => s.wait).map(s => s.name);

  function histHtml() {
    const d = S.d, rows = d.expenses.map(o => Object.assign({ kind: 'expense' }, o)).concat(d.returns.map(o => Object.assign({ kind: 'return' }, o)))
      .sort((a, b) => String(b.date + b.edited).localeCompare(a.date + a.edited));
    if (!rows.length) return '<div class="card hint">Записей пока нет</div>';
    let h = '', last = null;
    rows.forEach(o => {
      if (o.date !== last) h += (last === null ? '' : '</div>') + `<h3 class="day">${esc(full(o.date))}</h3><div class="card">`;
      last = o.date;
      const exp = o.kind === 'expense', on = o.status !== 'Отменена';
      const sub = ['#' + o.id, exp ? paidBy(o) : 'возврат', !exp && awaiting_(o.status) && o.status.toLowerCase(), exp && on && waits(o).length && 'ждём: ' + waits(o).join(', '), o.by && did(o.by, 'записал') + ': ' + o.by,
        o.editedBy && o.editedBy !== o.by && did(o.editedBy, 'изменил') + ': ' + o.editedBy + (o.edited ? ', ' + full(o.edited.slice(0, 10)) + ' ' + o.edited.slice(11) : ''),
        on ? '' : 'отменена'].filter(Boolean).join(' · ');
      h += `<div class="item${on ? ' tap' : ' off'}"${on ? ` data-act="open" data-v="${esc(o.id)}" data-k="${o.kind}"` : ''}>` +
        `<div class="grow"><div class="t">${esc(exp ? o.what || 'Без названия' : o.from + ' → ' + o.to)}</div><div class="hint">${esc(sub)}</div>` +
        (exp && o.note ? `<div class="hint note">${esc(o.note)}</div>` : '') + '</div>' +
        `<div class="sum">${esc(money(num_(o.amount), o.cur))}</div></div>`;
    });
    return h + '</div>';
  }

  /* ---------- «запиши свою часть» ---------- */

  // Расходы, где ждут мою сумму. Кто не едет, того нет в people: вписывать ему нечего, fillShare не примет
  const mine = () => (known(S.d.me) ? S.d.expenses.filter(o => o.status !== 'Отменена' && waits(o).some(n => norm_(n) === norm_(S.d.me))) : []);

  // Карточка — во вкладке «Расход», где записывают суммы; в обзоре про неё говорит число на плитке. Над открытой формой её нет (render)
  function waitHtml() {
    const list = mine();
    return !list.length ? '' : '<h3 class="day">Запиши свою часть</h3><div class="card">' + list.map(o => `<div class="item tap" data-act="fill" data-v="${esc(o.id)}">` +
      `<div class="grow"><div class="t">${esc(o.what || 'Без названия')}</div><div class="hint">${esc(paidBy(o))}</div></div>` +
      `<div class="sum">${esc(money(num_(o.amount), o.cur))}</div></div>`).join('') + '</div>';
  }

  // Расход формы «Моя часть»: вписанные суммы, кого ещё ждут, остаток — как считает fillShare (Api.js)
  function fillOf() {
    const o = S.d.expenses.find(x => String(x.id) === String(S.fill.id)), cur = String(o.cur).trim().toUpperCase(), total = num_(o.amount);
    const list = parseShares_(o.shares) || [], parts = splitExpense_(total, list, cur).parts || {}, free = s => s.amount == null && s.pct == null;
    return { o, cur, total, parts, fixed: list.filter(s => !free(s)), others: list.filter(s => s.wait && norm_(s.name) !== norm_(S.d.me)).map(s => s.name),
      left: round_(list.filter(free).reduce((a, s) => a + (parts[s.name] || 0), 0), decimals_(cur)) };
  }

  function fillCheck() {
    const { cur, left } = fillOf(), v = num_(S.fill.amount);
    if (!(v > 0)) return { error: '' };
    if (!exact(v, decimals_(cur))) return { error: whole('Сумма', cur) };
    return v > left ? { error: 'Больше остатка: осталось ' + money(left, cur) } : { data: v };
  }

  function fillHtml() {
    const { o, cur, total, parts, fixed, others, left } = fillOf();
    const line = (n, v) => `<div class="item"><div class="grow">${esc(n)}</div><div class="sum">${esc(money(v, cur))}</div></div>`;
    return '<div class="row head"><h2 class="grow">Моя часть</h2><button class="btn small ghost" data-act="close">Закрыть</button></div>' +
      `<div class="card"><b class="title">${esc(o.what || 'Без названия')}</b><div class="hint">${esc(day(o.date) + ' · ' + paidBy(o))}</div>` +
      line('Всего', total) + fixed.map(s => line(s.name, parts[s.name])).join('') + line('Осталось', left) +
      (others.length ? `<div class="hint" style="margin-top:6px">Ещё не вписали: ${esc(others.join(', '))}</div>` : '') +
      '<label>Моя часть</label>' + numInput('data-w', S.fill.amount, '0') + '</div>' +
      '<div id="calc" class="calc"></div><button id="save" class="btn" data-act="fillSave">Сохранить</button>';
  }

  /* ---------- баланс ---------- */

  // moves — пары с долгом: каждый объясняется расходами (pairDebts_, как в чате и у ассистента)
  // my — только мои: их и видно в «Балансе», в чат уходят все
  function debts() {
    const d = S.d, b = balances_(d.expenses, d.returns, names()), moves = pairDebts_(d.expenses, d.returns, names(), d.rates, d.trip.curs).filter(t => t.amount);
    return Object.assign(b, { moves, my: moves.filter(t => [t.from, t.to].includes(d.me)) });
  }

  // Возвраты, записанные не получателем (Api.js save): в долги войдут, когда получатель подтвердит. Ответил «Ещё нет» — isLate
  const pending = () => S.d.returns.filter(r => awaiting_(r.status)), isLate = r => r.status === 'Ещё не получен';

  // Из чего сложился долг: всё, что было у пары после последнего полного расчёта (pairDebts_, fresh). Столбец — с кого эта сумма:
  // мой красный, второго зелёный; возврат — у получателя. «Всего» — только когда заняты оба: иначе это та же сумма, что в строке
  function whyHtml(t, cv) {
    const me = S.d.me, two = [me, t.from === me ? t.to : t.from], all = n => t.fresh.reduce((s, it) => s + (it.from === n ? it.amount : 0), 0);
    const line = (name, of) => `<tr><td>${esc(name)}</td>` + two.map((n, i) => `<td class="${i ? 'plus' : 'minus'}">${of(n) ? fmt_(cv(of(n))) : ''}</td>`).join('') + '</tr>';
    return `<table><thead><tr><td>За что</td>${two.map(n => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>` +
      t.fresh.map(it => line(it.kind === 'return' ? it.to + ' ' + did(it.to, 'вернул') : it.row.what || 'Без названия', n => it.from === n && it.amount)).join('') +
      '</tbody>' + (two.every(all) ? `<tfoot>${line('Всего', all)}</tfoot>` : '') + '</table>';
  }

  const toMe = () => pending().filter(r => known(r.to) === S.d.me);

  // Что стало с долгом после ✓: пара — как в «Балансе»
  function afterReturn(r) {
    const from = known(r.from), me = S.d.me, t = debts().my.find(x => [x.from, x.to].includes(from));
    const left = t && money(convert_(t.amount, S.cur, S.d.rates), S.cur);
    return 'Записано' + (!from ? '' : !t ? `. ${from} тебе больше не ${did(from, 'должен', 'должна')}`
      : t.to === me ? `. ${from} ещё ${did(from, 'должен', 'должна')} ${left}` : `. Теперь ${t.from} → ${t.to}: ${left}`);
  }

  function balanceHtml() {
    const d = S.d, c = S.cur, b = debts(), cv = v => convert_(v, c, d.rates);
    // нажатие на строку (не на ✓) раскрывает под ней, из чего сложился долг; раскрыта одна. Возврат этой пары, который ждёт
    // подтверждения второго, — тоже под строкой: в сумме его ещё нет, а ✓ у отдавшего нет — второй раз не запишет. Ждёт меня — в строке
    // сумма возврата и ✓ (не получил — просто не нажимает). Возврат мне без долга в мою сторону — отдельной строкой в «Получить»
    const incoming = r => `<div class="sum">${esc(money(num_(r.amount), r.cur))}</div>` +
      `<button class="btn small icon" data-act="confirm" data-v="${esc(r.id)}" aria-label="${did(d.me, 'Получил')}">✓</button>`;
    const item = (t, i) => {
      const key = t.from + '→' + t.to, of = n => known(n) === t.from || known(n) === t.to;
      const why = pending().filter(r => of(r.from) && of(r.to) && known(r.to) !== d.me).map(r => `<div>${isLate(r) ? esc(r.to) + ' ещё не ' + did(r.to, 'получил') : 'ждём, что ' + esc(r.to) + ' подтвердит'}: ${esc(money(cv(num_(r.amount) * num_(r.rate)), c))}</div>`)
        .join('') + (S.pair === key ? whyHtml(t, cv) : '');
      const r = t.to === d.me && toMe().find(x => known(x.from) === t.from), sent = t.from === d.me && pending().some(x => known(x.from) === d.me && known(x.to) === t.to);
      return `<div class="card debt"><div class="item tap" data-act="pair" data-v="${esc(key)}"><div class="grow">${esc(t.to === d.me ? t.from : t.to)}</div>` +
        (r ? incoming(r) : `<div class="sum">${esc(money(cv(t.amount), c))}</div>` + (sent ? ''
          : `<button class="btn small ghost icon" data-act="paid" data-v="${i}" aria-label="${did(d.me, t.to === d.me ? 'Получил' : 'Отдал')}">✓</button>`)) + '</div>' +
        (why ? `<div class="why hint">${why}</div>` : '') + '</div>';
    };
    // me — моё место в долге; номер строки — в общем debts().my: по нему его найдёт ✓
    const list = (title, me, more = '') => {
      const rows = b.my.map((t, i) => (t[me] === d.me ? item(t, i) : '')).join('') + more;
      return rows && `<h3 class="day">${title}</h3>${rows}`;
    };
    const lone = toMe().filter(r => !b.my.some(t => t.to === d.me && t.from === known(r.from)))
      .map(r => `<div class="card debt"><div class="item"><div class="grow">${esc(r.from)}</div>${incoming(r)}</div></div>`).join('');
    let h = '<h3 class="day">По людям</h3><div class="card">' + names().map(n => {
      if (S.ren && S.ren.old === n) {
        return `<div class="item"><div class="grow"><label>Новое имя для «${esc(n)}»</label>` +
          done(`<input data-r maxlength="30" autocomplete="off" enterkeyhint="done" value="${esc(S.ren.name)}">`) +
          '<div class="row" style="margin-top:8px"><button class="btn small" data-act="renSave">Сохранить</button>' +
          '<button class="btn small ghost" data-act="renCancel">Отмена</button></div></div></div>';
      }
      // итог = заплатил − потратил + отдал возвратами − получил: возвраты пишем отдельно, иначе цифры не сходятся
      const v = cv(b.balances[n]), back = cv(b.balances[n] - b.paid[n] + b.spent[n]);
      return `<div class="item tap" data-act="ren" data-v="${esc(n)}"><div class="grow"><div class="row"><span class="grow">${esc(n)}` +
        `${n === d.me ? '<span class="hint"> · я</span>' : ''}</span><span class="sum${v > 0 ? ' plus' : v < 0 ? ' minus' : ''}">${v > 0 ? '+' : ''}${esc(money(v, c))}</span></div>` +
        '<div class="hint">' + [['заплатил', cv(b.paid[n])], ['потратил', cv(b.spent[n])], back && [back > 0 ? 'отдал' : 'получил', Math.abs(back)]]
          .filter(Boolean).map(([verb, v]) => `<span class="nw">${did(n, verb)} ${fmt_(v)}</span>`).join(' · ') + '</div></div></div>'; // число не рвётся на две строки
    }).join('') + '<div class="hint" style="margin-top:6px">Плюс — ему должны. Нажми на имя, чтобы переименовать</div>';
    // текст — как уйдёт в чат, только без упоминаний: окно Telegram showConfirm длинный текст не принимает
    h += (S.preview ? askSend(debtText_(b.moves, d.people, c, d.rates, false), '')
      : '<button class="btn small ghost send" data-act="preview">Отправить в чат долги всех</button>') + '</div>';
    h += b.my.length || lone ? list('Получить', 'to', lone) + list('Отдать', 'from') : '<div class="card hint">Ты в расчёте со всеми</div>';
    h += d.expenses.filter(o => o.status !== 'Отменена' && waits(o).length).map(o => `<div class="hint under">#${esc(o.id)} ` +
      `${esc(o.what || 'Без названия')} — ждём сумму: ${esc(waits(o).join(', '))}. Пока их части поровну</div>`).join('');
    if (d.problems.length) {
      h += '<h3 class="day">Не посчитано</h3><div class="card">' + d.problems.map(p => `<div class="item err">${esc(p)}</div>`).join('') +
        '<div class="hint" style="margin-top:6px">Поправь эти строки в таблице поездки</div></div>';
    }
    // мои возвраты по дням, свёрнуты, как прошедшие дни плана: отданные (и те, что ждут подтверждения) и полученные; ждущие моего
    // ответа — в «Получить» с ✓. ↶ отменяет возврат (cancel): долг возвращается, строка в таблице остаётся «Отменена»
    const log = d.returns.filter(r => (known(r.from) === d.me ? r.status !== 'Отменена' : known(r.to) === d.me && r.status === 'Активна'))
      .sort((x, y) => String(y.date).localeCompare(x.date) || y.id - x.id); // в один день — по номеру: новые сверху
    const row = r => {
      const gave = known(r.from) === d.me, note = [did(d.me, gave ? 'отдал' : 'получил'),
        awaiting_(r.status) && (isLate(r) ? r.to + ' ещё не ' + did(r.to, 'получил') : 'ждём, что ' + r.to + ' подтвердит')].filter(Boolean).join(' · ');
      return `<div class="item"><div class="grow"><div class="t">${esc(gave ? r.to : r.from)}</div><div class="hint">${esc(note)}</div></div>` +
        `<div class="sum">${esc(money(num_(r.amount), r.cur))}</div><button class="btn small ghost icon" data-act="undo" data-v="${esc(r.id)}" aria-label="Отменить">${UNDO}</button></div>`;
    };
    if (log.length) h += `<button class="btn ghost" data-act="log">${S.log ? 'Скрыть историю возвратов' : 'История возвратов'}</button>` + (!S.log ? ''
      : [...new Set(log.map(r => r.date))].map(t => `<h3 class="day">${esc(dayTitle(t))}</h3><div class="card">` + log.filter(r => r.date === t).map(row).join('') + '</div>').join(''));
    return h;
  }

  /* ---------- план ---------- */

  const dayTitle = iso => {
    const t = S.d.today;
    return (iso === t ? 'Сегодня' : iso === shiftIso_(t, 1) ? 'Завтра' : ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][new Date(iso + 'T00:00:00Z').getUTCDay()]) + ', ' + day(iso);
  };

  // ссылку вписывают в таблицу люди: только http(s), иначе javascript: сработал бы по нажатию
  const web = (url, text, more) => `<a${more || ''} href="${esc(url)}" target="_blank" rel="noopener">${text}</a>`;
  const isUrl = v => /^https?:\/\/\S+$/i.test(String(v).trim());
  // «Где» — название места, «Ссылка» — любая карта. Вписанное в таблицу не ссылкой остаётся текстом
  const mapUrl = p => (isUrl(p.link) ? p.link : '');

  // «Участники» события (в таблице — «Кого тегнуть»): отмечены все — «Все», а не список имён. Хранятся всё равно имена: их понимают сервер и таблица
  const tags = p => (names().every(n => p.tag.map(known).includes(n)) ? 'Все' : p.tag.join(', '));

  // Метка контуром, в стиле ✎ и ✓: такого символа в шрифтах нет
  const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.5s7-6.6 7-12a7 7 0 0 0-14 0c0 5.4 7 12 7 12z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

  // Место открывается: у места без ссылки стрелки нет
  const GO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M8.5 7H17v8.5"/></svg>';

  const SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.5 2.5 11 13M21.5 2.5l-6.5 19-4-8.5-8.5-4z"/></svg>';

  // Кто идёт: «Участники» и ответившие «Пойду» (их же зовёт напоминание) без ответивших «Не пойду»
  const crew = p => [...new Set([...p.tag.map(n => known(n) || n), ...p.going])].filter(n => !p.notGoing.includes(n));

  // Строка плана: название, место (есть ссылка — со стрелкой и открывает карту) и кружки тех, кто идёт. Ссылка, опрос и «Не идут» — в карточке
  function evItem(p) {
    const map = mapUrl(p), who = crew(p), where = esc(String(p.where).trim()), place = PIN + `<span>${where || 'На карте'}${map && '&nbsp;' + GO}</span>`;
    return `<div class="item tap" data-act="ev" data-v="${esc(p.id)}"><div class="time">${esc(p.time)}</div><div class="grow">${esc(p.what)}` +
      (map ? web(map, place, ' class="map" title="Открыть карту"') : where && `<div class="map">${place}</div>`) + '</div>' +
      (who.length ? faces(who.map(name => ({ name })), who.length > 5 ? 4 : 5) : '') + '</div>';
  }

  // Карточка события: всё о нём без правки; «Изменить» — форма, её «Закрыть» вернёт сюда
  function cardHtml(p) {
    const row = (label, v) => (v ? `<label>${label}</label><div class="val">${v}</div>` : ''), map = mapUrl(p);
    const by = [p.by && did(p.by, 'записал') + ': ' + p.by, p.editedBy && p.editedBy !== p.by && did(p.editedBy, 'изменил') + ': ' + p.editedBy +
      (p.edited ? ', ' + day(p.edited.slice(0, 10)) + ' ' + p.edited.slice(11) : '')].filter(Boolean).map(esc).join('<br>');
    return `<div class="row head"><h2 class="grow">${esc(p.what)}${p.poll ? ' <span class="poll" title="Опрос в чате">📊</span>' : ''}</h2>` +
      '<button class="btn small ghost" data-act="close">Закрыть</button></div><div class="card">' +
      `<div class="two"><div>${row('Дата', esc(dayTitle(p.date)))}</div><div>${row('Время', esc(p.time))}</div></div>` + row('Где', esc(p.where)) + row('Ссылка на карту', map ? web(map, esc(map)) : esc(p.link)) +
      row('Участники', esc(tags(p))) + row('Идут', esc(p.going.join(', '))) +
      row('Не идут', esc(p.notGoing.join(', '))) + row('Комментарий', esc(p.note)) +
      (by ? `<div class="hint" style="margin-top:12px">${by}</div>` : '') + '</div>' +
      (map ? web(map, 'Открыть карту', ' class="btn"') : '') + '<button class="btn ghost" data-act="editEv">Изменить</button>';
  }

  // День плана: в заголовке — самолётик (план на день в чат; нет чата или событий — нет и его) и plus, в карточке — события или,
  // после самолётика, текст, который уйдёт
  const dayHtml = (iso, rows, plus) => head(dayTitle(iso), (rows.length && S.d.trip.chat ? tool('preview', iso, SEND, 'Отправить в чат план на ' + dmy_(iso)) : '') + plus) +
    (!rows.length ? '<div class="card hint">На сегодня планов нет' : '<div class="card">' + (S.preview === iso ? askSend(planText_(rows, iso), iso) : rows.map(evItem).join(''))) + '</div>';
  const daysHtml = rows => [...new Set(rows.map(p => p.date))].map(iso => dayHtml(iso, rows.filter(p => p.date === iso), '')).join('');

  // Чата нет — ссылка, по которой бот добавится в выбранную группу и запомнит её (/start trip<ID>, Bot.js)
  const bindHtml = () => (S.d.trip.chat || !S.d.bot ? '' : '<div class="card"><h3>Привязать чат</h3><div class="hint">Выбери группу поездки: бот добавится в неё ' +
    'и запомнит чат. Туда будут приходить план дня, напоминания и опросы</div>' +
    `<a class="btn small bind" href="https://t.me/${esc(encodeURIComponent(S.d.bot))}?startgroup=trip${esc(encodeURIComponent(S.d.trip.id))}" target="_blank" rel="noopener">Выбрать группу</a></div>`);

  const evOf = id => S.d.plan.find(x => String(x.id) === String(id));

  // по дате и времени; без времени — в начале дня, как в утреннем плане
  const planRows = () => S.d.plan.filter(p => /^\d{4}-\d\d-\d\d$/.test(p.date))
    .sort((a, b) => a.date.localeCompare(b.date) || (minutes_(a.time) ?? -1) - (minutes_(b.time) ?? -1));

  function planHtml() {
    if (S.ev) return evHtml();
    if (S.card && evOf(S.card)) return cardHtml(evOf(S.card)); // событие отменили в таблице — снова список
    const t = S.d.today, rows = planRows();
    const next = rows.filter(p => p.date >= t), past = rows.filter(p => p.date < t);
    let h = bindHtml() + '<button class="btn ghost mb" data-act="newEv">+ Событие</button>' +
      (next.length ? daysHtml(next) : '<div class="card hint">С сегодняшнего дня в плане пусто</div>');
    if (past.length) h += `<button class="btn ghost" data-act="past">${S.past ? 'Скрыть прошедшие дни' : 'Прошедшие дни'}</button>` + (S.past ? daysHtml(past) : '');
    return h;
  }

  function evCheck() {
    const e = S.ev, link = e.link.trim();
    if (!/^\d{4}-\d\d-\d\d$/.test(e.date) || !e.what.trim()) return { error: '' };
    if (e.time && minutes_(e.time) === null) return { error: 'Время — как 9:30' };
    if (link && !isUrl(link)) return { error: 'Ссылка на карту — начинается с http:// или https://' };
    return { data: { date: e.date, time: e.time, what: e.what.trim(), where: e.where.trim(), link, tag: names().filter(n => e.tag[n]), poll: !!e.poll, note: e.note.trim() } };
  }

  function evHtml() {
    const e = S.ev, text = (k, ph, more) => done(`<input data-e="${k}" autocomplete="off" enterkeyhint="done" value="${esc(e[k])}" placeholder="${ph}"${more}>`);
    let h = `<div class="row head"><h2 class="grow">${e.id ? 'Событие' : 'Новое событие'}</h2><button class="btn small ghost" data-act="close">Закрыть</button></div>` +
      `<div class="card"><div class="two"><div><label>Дата</label><input type="date" data-e="date" value="${esc(e.date)}"></div>` +
      `<div><label>Время</label>${done(`<input type="time" data-e="time" value="${esc(e.time)}">`)}</div></div>` +
      '<label>Что</label>' + text('what', 'Ужин, экскурсия, выезд', ' maxlength="200"') + '<label>Где</label>' + text('where', 'Лобби отеля, ресторан', ' maxlength="200"') +
      '<label>Ссылка на карту</label>' + text('link', 'https://', ' type="url" inputmode="url"') + '<label>Участники</label>' + people('tag', n => !!e.tag[n], '', 'tagAll') +
      '<label>Комментарий</label>' + done(`<textarea data-e="note" rows="3" maxlength="500" placeholder="Что взять, о чём договорились">${esc(e.note)}</textarea>`);
    // опрос — один на событие: второй раз сервер его не шлёт
    h += e.polled ? '<div class="check">📊 Опрос уже в чате</div>'
      : `<label class="check"><input type="checkbox" data-e="poll"${e.poll ? ' checked' : ''}${S.d.trip.chat ? '' : ' disabled'}>Создать опрос в чате</label>` +
        (S.d.trip.chat ? '' : '<div class="hint">У поездки нет чата: опрос некуда прислать</div>');
    h += '</div><div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveEv">Сохранить</button>';
    return h + (e.id ? '<button class="btn danger" data-act="cancelEv">Отменить событие</button>' : '');
  }

  /* ---------- обзор поездки ---------- */

  const plural = (n, one, few, many) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
  const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5); // дней от a до b (ISO)

  // Курсы, по которым считаются долги: 1 дорогой валюты в дешёвой, какая бы ни была основной, — «1 RUB = 320 VND», а не «1 VND = 0 RUB»
  function ratesHtml() {
    const curs = S.d.trip.curs, R = S.d.rates, one = (a, b, v) => `<div class="card"><div class="hint">1 ${esc(a)}</div><b>${esc(money(round_(v, v < 100 ? 2 : 0), b))}</b></div>`;
    const own = S.d.ownRates || [], title = (S.d.cbrDay ? 'Курс ЦБ РФ на ' + dmy_(S.d.cbrDay) : 'Курс') + (own.length ? ' · свой: ' + own.join(', ') : '');
    return curs.length < 2 ? '' : `<h3 class="day">${esc(title)}</h3><div class="rates">` + curs.flatMap((a, i) => curs.slice(i + 1).map(b => (R[b] < R[a] ? one(a, b, R[a] / R[b]) : one(b, a, R[b] / R[a])))).join('') +
      '</div>' + convHtml();
  }

  // Быстрый пересчёт по этим же курсам одной строкой: сумма, её валюта → в какую = итог и «Скопировать»; итог не влез — он строкой ниже.
  // ✓ в поле — только пока оно активно: иначе строка не влезет. Выбор живёт, пока открыто приложение
  function convHtml() {
    const curs = S.d.trip.curs, v = S.conv;
    if (!curs.includes(v.from) || !curs.includes(v.to)) [v.from, v.to] = curs; // первый раз или валюты другой поездки
    const pick = (k, label) => `<select data-c="${k}" aria-label="${label}">${curs.map(c => `<option${c === v[k] ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
    return `<div class="card conv">${numInput('data-c="sum" aria-label="Сколько перевести"', v.sum, '0')}` +
      `${pick('from', 'Из какой валюты')}<span class="sep">→</span>${pick('to', 'В какую валюту')}` +
      `<span class="res"><span class="sep">=</span><output>${converted()}</output>${tool('copy', '', COPY, 'Скопировать')}</span></div>`;
  }
  const converted = () => fmt_(convert_((num_(S.conv.sum) || 0) * S.d.rates[S.conv.from], S.conv.to, S.d.rates));
  const UNDO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
  const COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>';
  // В буфер обмена: Clipboard API; нет его или отказал — старым способом, через выделение
  const copyText = t => (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject(new Error('нет Clipboard API'))).catch(() => {
    const a = Object.assign(document.createElement('textarea'), { value: t, readOnly: true }); // readOnly: на iPhone не откроет клавиатуру
    document.body.append(a);
    a.select();
    a.setSelectionRange(0, t.length);
    const ok = document.execCommand('copy');
    a.remove();
    if (!ok) throw new Error('не скопировалось');
  });
  function conv(el) {
    const v = S.conv, k = el.dataset.c, was = v[k];
    if (k === 'sum') spaced(el);
    v[k] = el.value;
    if (v.from === v.to) v[k === 'from' ? 'to' : 'from'] = was; // выбрали ту же валюту — меняются местами
    $app.querySelectorAll('.conv select').forEach(s => (s.value = v[s.dataset.c]));
    $app.querySelector('.conv output').textContent = converted();
  }

  // Первый экран поездки: под названием — день поездки, плитки разделов, курсы и план на сегодня. Событие из него открывается здесь же
  // (planHtml), без меню снизу
  function overHtml() {
    if (S.ev || (S.card && evOf(S.card))) return planHtml();
    const d = S.d, t = d.trip, iso = s => /^\d{4}-\d\d-\d\d$/.test(s || '');
    // n — сколько ждёт моего ответа в разделе: сами блоки — там
    const tile = (v, icon, name, n) => `<button class="tile" data-act="tab" data-v="${v}"><span>${icon}</span>${name}${n ? `<b class="badge" aria-label="ждут ответа: ${n}">${n}</b>` : ''}</button>`;
    let h = '';
    if (iso(t.start) && iso(t.end)) {
      const all = gap(t.start, t.end) + 1, k = gap(t.start, d.today) + 1, days = n => plural(n, 'день', 'дня', 'дней');
      const pct = Math.round(100 * Math.min(k / all, 1)) + '%';
      h += '<div class="days"><div class="big">' + (k < 1 ? days(1 - k).replace(/^\d+/, '<b>$&</b>') + ' до поездки' : k > all ? 'Поездка закончилась' : `<b>${k}</b> день из ${all}`) + '</div>' +
        (k < 1 ? '' : `<div class="row"><div class="bar"><i style="width:${pct}"></i></div><b>${pct}</b></div>`) + '</div>';
    }
    h += '<div class="tiles">' + tile('plan', '🗓️', 'План') + tile('expense', '✏️', 'Расход', mine().length) +
      tile('balance', '⚖️', 'Баланс', toMe().length) + tile('history', '🧾', 'История') + '</div>' + ratesHtml();
    const today = planRows().filter(p => p.date === d.today);
    return h + (t.start <= d.today && d.today <= t.end ? dayHtml(d.today, today, tool('newEv', '', '＋', 'Добавить событие на сегодня')) : daysHtml(today)); // в поездке — и в пустой день
  }

  /* ---------- действия и запуск ---------- */

  // Что закроет «назад»: форма человека (обратно в форму поездки или на его страницу), форма поездки, страница человека, «Моя часть», события, карточка события, открытая запись или возврат; иначе — раздел (ACT.back)
  // событие открывают и из «Сегодня» обзора: там же его карточка и форма, «назад» — снова обзор
  const planLike = () => !S.tab || S.tab === 'plan';
  const sub = () => (S.man ? 'man' : S.tf ? 'tf' : one() ? 'one' : S.fill ? 'fill' : planLike() && S.ev ? 'ev' : planLike() && S.card && evOf(S.card) ? 'card'
    : S.tab === 'expense' && (S.edit || S.kind === 'return') ? 'f' : '');

  const ACT = {
    // в обзор — без формы события, оставленной открытой в «Плане»
    // итог конвертера без пробелов («781,25», «2570700»): так его примет любое поле
    copy: () => { const t = converted().replace(/\s/g, ''); copyText(t).then(() => toast('Скопировано: ' + t), () => toast('Не получилось скопировать', true)); },
    tab: t => { Object.assign(S, { tab: t, ren: null, preview: false, fill: null, card: null, pair: '' }, t ? {} : { ev: null }); render(); scrollTo(0, 0); },
    trip: id => { S.tab = ''; enter(id).catch(e => { toast(e.message || String(e), true); goHome().catch(fail); }); },
    home: () => goHome().catch(fail),
    back: () => (sub() ? ACT.close() : S.tab ? ACT.tab('') : ACT.home()), // из раздела — в обзор, из обзора — на стартовый экран
    set: (v, k) => { S.f[k] = v; render(); },
    on: n => { S.f.off[n] = !S.f.off[n]; render(); },
    // «Все»: отмечены все — снять всех, иначе отметить всех
    onAll: () => { const off = names().every(n => !S.f.off[n]); S.f.off = Object.fromEntries(names().map(n => [n, off])); render(); },
    pay: n => { S.f.pay[n] = !S.f.pay[n]; render(); },
    payParts: v => { S.f.payParts = !!v; render(); },
    parts: v => { S.f.parts = !!v; render(); },
    fill: id => { S.fill = { id, amount: '' }; render(); scrollTo(0, 0); },
    fillSave: () => run(async () => {
      setData(await api('fillShare', { id: S.fill.id, amount: fillCheck().data }));
      S.fill = null;
      return 'Сумма записана';
    }),
    save: () => run(save),
    cancel: () => ask('Отменить ' + (S.kind === 'return' ? 'возврат' : 'расход') + ' #' + S.edit + '? Строка останется в таблице, но в баланс не войдёт.').then(yes => yes && run(async () => {
      const id = S.edit, kind = S.kind;
      setData(await api('cancel', { kind, id }));
      blank();
      S.tab = 'history';
      return (kind === 'return' ? 'Возврат #' : 'Расход #') + id + ' отменён';
    })),
    open,
    close: () => {
      const s = sub(), back = S.back;
      if (s === 'man') S.man = null;
      else if (s === 'tf') return ACT.home(); // форму поездки открывают со стартового экрана — на него и возвращаемся, со свежим списком
      else if (s === 'one') S.one = '';
      else if (s === 'ev') S.ev = null; // у события из карточки — обратно в карточку
      else if (s === 'card') S.card = null;
      else if (s === 'fill') S.fill = null;
      else { blank(); S.tab = back || 'expense'; }
      render();
    },
    // ✓ в строке долга: возврат на весь долг в основной валюте, без формы — после вопроса, вдруг нажали случайно. Часть долга или
    // другая валюта — правкой возврата в «Истории». Записал не получатель — войдёт в долги, когда тот подтвердит
    paid: i => {
      const t = debts().my[i], d = S.d, me = d.me, amount = convert_(t.amount, S.cur, d.rates);
      ask(`${t.to === me ? t.from : t.to}: ${money(amount, S.cur)}. Точно ${did(me, t.to === me ? 'получил' : 'отдал')}?`).then(yes => yes && run(async () => {
        const r = await api('save', { kind: 'return', data: { date: d.today, from: t.from, to: t.to, amount, cur: S.cur } });
        setData(r);
        return t.to === me ? afterReturn(S.d.returns.find(x => String(x.id) === String(r.id))) : 'Записано. Ждём, что ' + t.to + ' подтвердит';
      }));
    },
    pair: k => { S.pair = S.pair === k ? '' : k; render(); },
    confirm: id => {
      const o = S.d.returns.find(r => String(r.id) === String(id));
      ask(`${o.from}: ${money(num_(o.amount), o.cur)}. Точно ${did(S.d.me, 'получил')}?`).then(yes => yes && run(async () => {
        setData(await api('confirmReturn', { id }));
        return afterReturn(S.d.returns.find(r => String(r.id) === String(id)));
      }));
    },
    undo: id => {
      const o = S.d.returns.find(r => String(r.id) === String(id));
      ask(`${known(o.from) === S.d.me ? o.to : o.from}: ${money(num_(o.amount), o.cur)}. Отменить возврат?`).then(yes => yes && run(async () => {
        setData(await api('cancel', { kind: 'return', id }));
        return 'Возврат отменён';
      }));
    },
    preview: day => { S.preview = S.preview !== (day || true) && (day || true); S.text = null; render(); },
    send: day => {
      if (day) S.text = document.querySelector('[data-x]').value; // уйдёт ровно то, что на экране
      if (day && !S.text.trim()) return toast('Текст пустой — отправлять нечего', true);
      run(async () => {
        await (day ? api('sendPlan', { text: S.text }) : api('sendDebts', { cur: S.cur }));
        S.preview = false;
        return 'Отправлено в чат';
      });
    },
    ren: n => { S.ren = { old: n, name: n }; render(); document.querySelector('[data-r]').focus(); },
    renCancel: () => { S.ren = null; render(); },
    // имена в форме устарели — форма заново
    renSave: () => run(async () => {
      const r = S.ren;
      setData(await api('rename', { old: r.old, name: r.name.trim() }));
      S.ren = null;
      blank();
      return '«' + r.old + '» теперь «' + r.name.trim() + '»';
    }),
    // план
    newEv: () => { S.ev = { id: 0, date: S.d.today, time: '', what: '', where: '', link: '', tag: {}, poll: false, polled: false, note: '' }; render(); scrollTo(0, 0); },
    ev: id => { S.card = id; render(); scrollTo(0, 0); },
    editEv: () => {
      const p = evOf(S.card);
      S.ev = { id: p.id, date: p.date, time: hm(p.time), what: String(p.what), where: String(p.where), link: String(p.link),
        tag: Object.fromEntries(p.tag.map(known).filter(Boolean).map(n => [n, true])), poll: false, polled: p.poll, note: String(p.note) };
      render();
      scrollTo(0, 0);
    },
    tag: n => { S.ev.tag[n] = !S.ev.tag[n]; render(); },
    tagAll: () => { const on = !names().every(n => S.ev.tag[n]); S.ev.tag = Object.fromEntries(names().map(n => [n, on])); render(); },
    past: () => { S.past = !S.past; render(); },
    log: () => { S.log = !S.log; render(); },
    saveEv: () => run(async () => {
      const id = S.ev.id, r = await api('savePlan', { id: id || undefined, data: evCheck().data });
      setData(r);
      S.ev = null;
      const msg = id ? 'Событие сохранено' : 'Событие записано';
      if (!r.warning) return msg;
      toast(msg + '. ' + r.warning, true); // событие сохранено, опрос — нет: красным, чтобы заметили
    }),
    cancelEv: () => ask('Отменить событие? Оно пропадёт из плана и напоминаний.').then(yes => yes && run(async () => {
      setData(await api('cancel', { kind: 'plan', id: S.ev.id }));
      S.ev = S.card = null;
      return 'Событие отменено';
    })),
    // компания
    one: key => { S.one = key; render(); scrollTo(0, 0); },
    man: key => {
      const p = S.h.company.find(x => x.key === key) || { name: '', nick: '', sex: '', bday: '' };
      S.man = { key, name: p.name, nick: p.nick && '@' + cleanNick_(p.nick), sex: p.sex, bday: p.bday };
      render();
      scrollTo(0, 0);
    },
    sex: v => { S.man.sex = v; render(); },
    // новый человек из формы поездки сразу в ней отмечен
    saveMan: () => run(async () => {
      const m = S.man, r = await api('savePerson', { key: m.key || undefined, data: manCheck().data });
      setHome(r);
      if (S.tf && !m.key) S.tf.pick[r.key] = true;
      Object.assign(S, { man: null, one: m.key && r.key }); // свой key после первой правки — уже строка «Компании»
      return m.key ? 'Сохранено' : '«' + m.name.trim() + '» — в компании';
    }),
    // поездка
    newTrip: () => tripForm(null),
    // ✎ на карточке: поездка — тем же load, что при входе, и сразу её форма. Ответ, ещё идущий с сервера, экран уже не трогает
    editTrip: id => run(async () => { nav++; setData(await api('load', { trip: id })); tripForm(S.d.trip); }),
    self: () => { S.tf.self = !S.tf.self; render(); },
    pick: k => { S.tf.pick[k] = !S.tf.pick[k]; render(); },
    curAdd: () => {
      const t = S.tf, c = t.cur.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(c)) return toast('Код валюты — три латинские буквы, например USD', true);
      if (!t.curs.includes(c)) t.curs.push(c);
      t.cur = '';
      render();
    },
    curDel: c => { S.tf.curs = S.tf.curs.filter(x => x !== c); render(); },
    saveTrip: () => run(async () => {
      const t = S.tf, r = await api('saveTrip', { trip: t.id || undefined, data: tripCheck().data });
      scrollTo(0, 0);
      if (t.id) { keep(r); goHome().catch(fail); return 'Поездка сохранена'; } // правят со стартового экрана — на него, со свежим списком
      nav++; // список стартового экрана, если ещё идёт, уже не нужен
      S.tab = 'plan';
      show(r);
      return 'Поездка «' + r.trip.name + '» создана';
    }),
    reload: () => location.reload(),
    done: () => document.activeElement.blur(),
  };

  function render() {
    const inTrip = S.view === 'trip' && !S.tf;
    if (inTrip && S.fill && !mine().some(o => String(o.id) === String(S.fill.id))) S.fill = null; // уже вписали (правкой расхода)
    document.querySelector('nav').hidden = !inTrip || !S.tab; // в обзоре разделы — плитками
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === S.tab));
    $app.innerHTML = S.man ? manHtml() : S.tf ? tripFormHtml() : one() ? oneHtml(one()) : !inTrip ? homeHtml() : headHtml() + (S.fill ? fillHtml()
      : (S.tab === 'expense' && !sub() ? waitHtml() : '') + { '': overHtml, plan: planHtml, expense: formHtml, balance: balanceHtml, history: histHtml }[S.tab]());
    if (S.stale) $app.querySelectorAll(STALE).forEach(b => (b.disabled = true));
    if (BB) BB[S.view === 'trip' || S.tf || S.man || one() ? 'show' : 'hide']();
    refresh();
    fit();
    // идёт запись: бледнеет только нажатая кнопка, остальные ждут с прежним видом (.hold); плитки разделов работают, как меню снизу
    if (S.busy) $app.querySelectorAll('button:enabled:not([data-act=tab])').forEach(b => {
      b.disabled = true;
      b.classList.toggle('hold', b.dataset.act !== hit.act || b.dataset.v !== hit.v);
    });
  }

  function headHtml() {
    const t = S.d.trip;
    return '<div class="row head">' + (BB ? '' : '<button class="back" data-act="back" aria-label="Назад">‹</button>') +
      `<div class="grow"><b class="title">${esc(t.name)}</b><div class="hint">${esc(range(t))}</div></div></div>`;
  }

  document.addEventListener('click', e => {
    // ссылка внутри строки плана не открывает карточку события. В Telegram t.me — его методом, иначе он закроет приложение,
    // остальные — openLink: target=_blank внутри Telegram открывается не всегда
    const a = e.target.closest('a');
    if (a) {
      if (tg && /^https?:\/\//.test(a.href)) { e.preventDefault(); a.href.startsWith('https://t.me/') ? tg.openTelegramLink(a.href) : tg.openLink(a.href); }
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled || (S.busy && b.dataset.act !== 'tab')) return;
    if (!S.busy) hit = b.dataset;
    ACT[b.dataset.act](b.dataset.v, b.dataset.k);
  });
  // Поля форм события (data-e), поездки (data-t) и человека (data-m): без перерисовки
  function field(el) {
    const o = el.dataset.e ? S.ev : el.dataset.t ? S.tf : el.dataset.m ? S.man : null;
    if (!o) return false;
    o[el.dataset.e || el.dataset.t || el.dataset.m] = el.type === 'checkbox' ? el.checked : el.value;
    el.dataset.t === 'am' ? render() : refresh(); // галочка плана на день показывает и прячет его время
    return true;
  }
  document.addEventListener('input', e => {
    const el = e.target, k = el.dataset.k, s = el.dataset.s, p = el.dataset.p;
    if (el.dataset.c != null) return conv(el);
    if (el.dataset.r != null) { S.ren.name = el.value; return; }
    if (el.dataset.x != null) { S.text = el.value; return fit(); }
    if (el.dataset.w != null) { spaced(el); S.fill.amount = el.value; return refresh(); }
    if (field(el) || (!k && s == null && p == null) || el.type === 'date') return;
    if (k === 'amount' || s != null || p != null) spaced(el);
    if (s != null) S.f.share[s] = el.value; else if (p != null) S.f.paid[p] = el.value; else S.f[k] = el.value;
    refresh();
  });
  // У цифровой клавиатуры iPhone нет «Готово», а Telegram не показывает над клавиатурой полосу с ним: клавиатура прячется
  // нажатием мимо полей и кнопок (кнопки и так перерисовывают форму, поле пропадает) и клавишей ввода на текстовой
  document.addEventListener('pointerdown', e => {
    const a = document.activeElement;
    if (a && a.matches('input, textarea') && !e.target.closest('input, textarea, button')) a.blur();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
  // клавиатура открылась — Telegram сделал окно приложения ниже: поле, где печатаешь, — на середину экрана, а не к самой клавиатуре
  addEventListener('resize', () => {
    const a = document.activeElement;
    if (a.matches('textarea, input:not([type=date], [type=time], [type=checkbox])')) a.scrollIntoView({ block: 'center' });
  });
  document.addEventListener('change', e => {
    if (field(e.target)) return; // календарь и время на iPhone шлют только change
    if (e.target.dataset.k === 'date') { S.f.date = e.target.value || S.f.date; render(); } // «Очистить» в календаре iPhone — дата прежняя
  });
  // нажатие на календарь выбирает его дату без перерисовки: она закрыла бы календарь, который открылся этим же нажатием
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (el.dataset.k !== 'date' || S.f.date === el.value) return;
    S.f.date = el.value;
    el.closest('.row').querySelectorAll('.chip.on').forEach(c => c.classList.remove('on'));
    el.parentNode.classList.add('on');
    el.parentNode.firstChild.nodeValue = dmy_(el.value); // вместо 📅
    refresh();
  });

  // нажали на поле с остатком — оно выделено, набранное заменит остаток. На click: курсор браузер уже поставил
  document.addEventListener('click', e => { if (e.target.matches('[data-auto]')) e.target.setSelectionRange(0, e.target.value.length); });
  // ушли из пустого поля суммы — в нём снова остаток (во время focusout фокус уже у body, refresh поле не пропустит)
  document.addEventListener('focusout', e => { if (e.target.matches('[data-s], [data-p]')) refresh(); });

  // Стартовый экран: сразу прошлый список (этого запуска или с телефона), свежий — с сервера
  async function goHome() {
    const my = ++nav, old = S.h || cached('home');
    Object.assign(S, { view: 'home', tf: null, man: null, one: '', h: old, stale: !!old });
    document.body.classList.add('stale');
    if (old) render();
    else { $app.innerHTML = BOOT; document.querySelector('nav').hidden = true; if (BB) BB.hide(); }
    let h;
    try {
      h = await api('home');
    } catch (e) {
      if (my !== nav) return;
      document.body.classList.remove('stale');
      if (!old || (e.server && !e.busy)) throw e;
      return toast('Нет связи: на экране прошлый список поездок. Открой приложение заново', true);
    }
    if (my !== nav) return;
    document.body.classList.remove('stale');
    setHome(h);
    S.stale = false;
    settle();
  }

  // Поездка на экран: сразу данные прошлого запуска с этого телефона (запись неактивна, сверху полоска), свежие — с сервера
  async function enter(trip) {
    const my = ++nav, fresh = api('load', { trip }), old = cached('trip-' + trip);
    document.body.classList.add('stale'); // полоска сверху, пока идут свежие
    if (old) { S.stale = true; show(old); }
    else if (S.view) { S.busy = true; render(); } // со стартового экрана без кэша: до ответа кнопки не нажимаются
    let d;
    try {
      d = await fresh;
    } catch (e) {
      // сервер отказал (нет доступа, приложение обновилось) — прошлые данные не показываем. Нет связи или очередь — остаёмся на них
      const refused = !old || (e.server && !e.busy);
      if (refused) store('trip-' + trip, null);
      if (my !== nav) return;
      if (refused) throw e;
      return toast('Нет связи: на экране данные прошлого запуска, записать пока нельзя. Открой приложение заново', true);
    } finally {
      if (my === nav) { document.body.classList.remove('stale'); S.busy = false; }
    }
    if (my !== nav) return keep(d);
    if (!old || String(old.trip.id) !== String(d.trip.id)) { S.stale = false; return show(d); }
    const was = S.d.today;
    Object.assign(S, { d, stale: false });
    keep(d);
    if (!S.edit && S.f.date === was) S.f.date = d.today; // дату за это время поменять не могли: ставим настоящее «Сегодня»
    if (d.today === was) settle(); else render();
  }

  function show(d) {
    setData(d);
    S.cur = d.trip.curs[0]; // валюта «Баланса» — основная
    Object.assign(S, { view: 'trip', tf: null, ev: null, card: null, past: false, log: false, ren: null, preview: false, fill: null, pair: '' });
    blank();
    render();
  }

  function fail(e) {
    document.querySelector('nav').hidden = true; // могла быть видна с данными прошлого запуска
    if (BB) BB.hide();
    $app.innerHTML = '<div class="card">' + (e.message === NO_TRIP
      ? '<h3>Нет доступа к поездке</h3>Попроси, чтобы тебя добавили в поездку, и открой приложение заново'
      : 'Не загрузилось: ' + esc(e.message || e)) + '<br><br><button class="btn" data-act="reload">Повторить</button>' +
      (S.view === 'home' ? '' : '<button class="btn ghost" data-act="home">Мои поездки</button>') + '</div>';
  }

  async function start() {
    if (tg) {
      tg.ready();
      tg.expand();
      if (tg.isVersionAtLeast('6.1')) { tg.setHeaderColor('secondary_bg_color'); tg.setBackgroundColor('secondary_bg_color'); }
      // календарь и поля ввода — в теме Telegram, даже если у телефона другая
      const scheme = () => (document.documentElement.style.colorScheme = tg.colorScheme);
      scheme();
      tg.onEvent('themeChanged', scheme);
      if (BB) BB.onClick(() => { if (!S.busy) ACT.back(); });
    }
    if (!API) { await loadScript('../tests/fakes.js'); await loadScript('mock.js'); }
    // ссылка из чата t.me/<бот>?startapp=<ID поездки> (обзор) или <ID>-<экран> — сразу в поездку (в trip уходит только ID); без неё — стартовый экран
    const m = /^(.+?)(?:-(expense|balance|plan|history))?$/.exec((tg && tg.initDataUnsafe.start_param) || Q.get('tgWebAppStartParam') || '');
    if (!m) return goHome();
    S.tab = m[2] || '';
    await enter(m[1]);
  }

  start().catch(fail);
})();
