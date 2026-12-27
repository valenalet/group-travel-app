// Страница поездок в Telegram: поездка (главная, план, расход, баланс, история) и страница «Поездки» (поездки, компания, новая поездка).
// Таблицу читает и пишет Apps Script (apps-script/Api.js); доли и долги считает apps-script/Logic.js — тот же файл, что на сервере.
// Без ?api= страница работает на подделках из mock.js
(() => {
  'use strict';
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const BB = tg && tg.isVersionAtLeast('6.1') ? tg.BackButton : null; // нет её — «назад» стрелкой в шапке поездки
  const Q = new URLSearchParams(location.search), API = Q.get('api') || '';
  const V = 12; // API_VERSION в Api.js
  const NO_TRIP = 'Нет доступа к поездке';
  // view — '' (загрузка), 'home' или 'trip'; h — ответ home; d — ответ load; tab — экран поездки ('' — главная); kind — форма расхода ('expense') или возврата ('return');
  // f — поля формы; edit — ID исправляемой записи; back — куда вернуться из формы; cur — валюта баланса;
  // preview — видно, что уйдёт в чат: true — «кто кому», дата — план на этот день; text — он же, если его поправили (null — как есть); ev — форма события; card — ID события в карточке; past — видны прошедшие дни плана; hist — «История расходов» под формой; log — «История возвратов»; tf — форма поездки;
  // stale — на экране данные прошлого запуска, свежие ещё идут с сервера (enter, goHome); fill — экран траты {id, s}: s — что вписали в «Кто сколько» (имя → текст поля);
  // pair — раскрытый долг в «Балансе» («от→кому»); peer — человек, раскрытый в «По людям»; man — форма человека компании {key, name, nick, sex, bday}, key пустой — новый;
  // one — key человека, чья страница открыта; at — ID поездки на «Главной»: к ней ведёт меню со страницы «Поездки»; bin — «Корзина» на «Поездках» раскрыта
  const S = { view: '', h: null, bin: false, tab: '', d: null, kind: 'expense', f: {}, edit: 0, back: '', cur: '', preview: false, text: null,
    ev: null, card: null, past: false, hist: false, log: false, tf: null, busy: false, stale: false, fill: null, ret: '', pair: '', peer: '', man: null, one: '', at: '', choose: false, bg: false, conv: { sum: '', from: '', to: '' }, gcs: {} };
  const $app = document.getElementById('app'), BOOT = $app.innerHTML, $sw = document.getElementById('swipe');
  let hit = {}; // data-* нажатой кнопки: бледнеет, пока идёт запись (render)
  let nav = 0; // номер перехода: ответ сервера, пришедший после следующего перехода, экран не трогает

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const money = (v, cur) => fmt_(v) + ' ' + cur;
  // со знаком: плюс — ему, минус — с него; цвет — тот же
  const pm = (v, f) => (v > 0 ? '+' : '') + f(v), tone = v => (v > 0 ? 'plus' : v < 0 ? 'minus' : '');
  const exact = (v, digits) => round_(v, digits) === v; // как в form_ (Api.js): точнее валюты сервер не примет
  const names = () => S.d.people.map(p => p.name); // кто едет: их выбирают в новые записи и план
  // и убранные из поездки (Load.away): их старые записи и долги считаются
  const everybody = () => S.d.people.concat(S.d.away || []), everyone = () => everybody().map(p => p.name);
  // в форме — ещё и убранные, уже записанные в эту запись (formOf: extra): правка их не теряет, как у form_
  const fnames = (f = S.f) => names().concat(f.extra || []);
  // Имя из записи → как в «Участниках», даже если в таблице поправили регистр; незнакомое → ''
  const known = n => everyone().find(x => norm_(x) === norm_(n == null ? '' : n)) || '';
  // Глагол по полу человека («Участники», «Пол»); пол не указан — «отдал(а)»
  const did = (n, verb, f = verb + 'а') => ({ М: verb, Ж: f }[(S.d.sex || {})[norm_(n)]] || verb + '(а)');
  const utcToday = () => new Date().toISOString().slice(0, 10); // как у сервера вне поездки
  const year = () => (S.d ? S.d.today : utcToday()).slice(0, 4);
  const full = iso => (/^\d{4}-\d\d-\d\d$/.test(iso || '') ? dmy_(iso) : iso || '');
  const day = iso => (full(iso).slice(6) === year() ? full(iso).slice(0, 5) : full(iso)); // этот год не пишем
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
  // ＋ человека — тоже: открытая форма разошлась бы со списком, который ещё идёт с сервера. Карточка поездки — нет: её форму editTrip грузит заново
  const STALE = '[data-k=date], #save, [data-act^=del], [data-act^=undel], [data-act=leave], [data-act=send], [data-act=paid], [data-act=man]';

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

  // Вопрос «Нет / Да» окном Telegram (danger — «Да» красным); в браузере — confirm
  const ask = (title, text, danger) => new Promise(ok => (tg && tg.isVersionAtLeast('6.2')
    ? tg.showPopup({ title, message: text, buttons: [{ id: 'no', type: 'default', text: 'Нет' }, { id: 'yes', type: danger ? 'destructive' : 'default', text: 'Да' }] }, id => ok(id === 'yes'))
    : ok(confirm(title + '\n' + text))));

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

  // Кружок: фото из Telegram (photos в ответе сервера — сначала того экрана, где мы), без него — первая буква; цвет — от имени,
  // одинаковый при каждом запуске
  const ava = name => {
    const n = String(name), hue = [...norm_(n)].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 0);
    const src = (S.view === 'trip' ? [S.d, S.h] : [S.h, S.d]).map(x => x && x.photos && x.photos[norm_(n)]).find(Boolean);
    return `<span class="ava" style="background:hsl(${hue} 50% 45%)" aria-hidden="true">` +
      (src ? `<img src="${esc(src)}" alt="">` : esc(([...n.trim()][0] || '?').toUpperCase())) + '</span>';
  };
  // С именем под кружком; act — кружок-кнопка, с on — переключатель
  const who = (name, act, v, on, me) => (act ? `<button class="who${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}"${on == null ? '' : ` aria-pressed="${!!on}"`}>` : '<span class="who">') +
    ava(name) + `<span class="nm">${esc(name)}${me ? '<span class="hint"> · я</span>' : ''}</span>` + (act ? '</button>' : '</span>');
  // «Кто едет» картинкой (scenes.js): у поездки во Вьетнам (в валютах VND) — сцена дня, по кругу с первого дня поездки, у всех одна; у других и больше 8 человек — кружки в ряд.
  // Значок 🖼 у «Кто едет» и «Участников» — экран «Фон» (bgHtml): там можно оставить одну сцену
  const scenes = () => { const d = S.d; return window.Scenes && d.people.length && d.people.length <= 8 && (d.trip.curs || []).includes('VND') ? Scenes.vn : null; };
  // act — кружки-кнопки и «· я»; inner — внутри карточки: картинка уже на её отступы
  function crowdHtml(cls, act, inner) {
    const d = S.d, t = d.trip, set = scenes(), me = p => !!act && norm_(p.name) === norm_(d.me);
    if (!set) return `<div class="${cls}">` + d.people.map(p => who(p.name, act, p.name, null, me(p))).join('') + '</div>';
    const k = /^\d{4}-\d\d-\d\d$/.test(t.start || '') ? gap(t.start, d.today) : 0, W = $app.clientWidth - 24 - (inner ? 28 : 0), own = bgOf(t.id);
    const [H, html] = set[set[own] ? own : (k % set.length + set.length) % set.length][0](d.people.map(p => ({ ava: ava(p.name),
      nm: esc(p.name) + (me(p) ? '<span class="hint"> · я</span>' : ''), act: act ? `data-act="${act}" data-v="${esc(p.name)}"` : '' })), W);
    return `<div class="${cls} scene" style="height:${H}px">${html}</div>`;
  }
  // Свой фон у поездки: номер сцены или '' — каждый день новая. Только у меня и только на этом телефоне;
  // ключ — без версии API (обновление не сбросит выбор) и пишется и в тестовом режиме. Хранилище закрыто — выбор до закрытия приложения
  const bgs = {}, bgKey = id => 'travel-bg-' + (tg?.initDataUnsafe?.user?.id ?? '') + '-' + id;
  const bgOf = id => {
    if (!(id in bgs)) try { bgs[id] = localStorage.getItem(bgKey(id)) || ''; } catch (e) { bgs[id] = ''; }
    return bgs[id];
  };
  const bgSet = (id, v) => { bgs[id] = v; try { v ? localStorage.setItem(bgKey(id), v) : localStorage.removeItem(bgKey(id)); } catch (e) { /* только в памяти */ } };
  const bgTool = () => (scenes() ? tool('bg', '', svg(IMG_D), 'Сменить фон') : '');
  // Экран «Фон» (S.bg): «Каждый день новый» или одна сцена всегда — уменьшенные, с людьми поездки без имён, одной высоты (ниже — крупнее, обрезана по бокам)
  function bgHtml() {
    const d = S.d, own = bgOf(d.trip.id), W = $app.clientWidth - 24, s = (W - 10) / 2 / W, bh = Math.round(118 * s);
    const people = d.people.map(p => ({ ava: ava(p.name), nm: '', act: '' }));
    return viewHead('Фон', '', BACK) + `<div class="card"><button class="item opt" data-act="pickBg" data-v="" aria-pressed="${!own}">Каждый день новый</button></div>` +
      '<h3 class="day">Или всегда один</h3><div class="picks">' + Scenes.vn.map(([f, name], i) => {
        const [H, html] = f(people, W);
        return `<button class="pick" data-act="pickBg" data-v="${i}" aria-pressed="${own === String(i)}"><span class="th" style="height:${bh}px">` +
          `<span class="scene" style="width:${W}px;height:${H}px;transform:translateX(-50%) scale(${Math.max(s, bh / H)})">${html}</span></span>${name}</button>`;
      }).join('') + '</div><div class="hint" style="margin:0 4px">Фон выбираешь для себя: у остальных он не поменяется</div>';
  }
  const faces = (list, max = 7) => `<div class="faces" role="img" aria-label="${esc(list.map(p => p.name).join(', '))}">` +
    list.slice(0, max).map(p => ava(p.name)).join('') + (list.length > max ? `<span class="ava more">+${list.length - max}</span>` : '') + '</div>';

  // Значок-кнопка: ✎ и ＋, как у списков finance-app
  const tool = (act, v, icon, aria) => `<button class="tool" data-act="${act}" data-v="${esc(v)}" aria-label="${esc(aria)}">${icon}</button>`;
  const head = (title, plus) => `<div class="row tools"><h3 class="day grow">${title}</h3>${plus}</div>`; // заголовок со значками справа
  // Что уйдёт в чат — до отправки, текст можно поправить; day — план на этот день, '' — долги
  const askSend = (text, day) => done(`<textarea data-x rows="1" maxlength="4096" aria-label="Текст для чата">${esc(S.text ?? text)}</textarea>`) +
    `<div class="row" style="margin-top:8px"><button class="btn small" data-act="send" data-v="${day}">Отправить</button>` +
    `<button class="btn small ghost" data-act="preview" data-v="${day}">Отмена</button></div>`;

  /* ---------- страница «Поездки», страница и форма человека, форма поездки ---------- */

  function homeHtml() {
    const h = S.h;
    // без единой поездки ＋ можно не заметить — вместо него большая кнопка
    const big = h.canCreate && !h.trips.length;
    // карточка — экран поездки (aboutTrip); переключают поездку названием на «Главной»
    const card = (t, off) => `<button class="card trip${off ? ' off' : ''}" data-act="aboutTrip" data-v="${esc(t.id)}">` +
      `<b class="title">${esc(t.name)}</b><div class="hint">${esc(range(t))}</div>${faces(t.people)}</button>`;
    let out = '<div class="home">' + head('Поездки', h.canCreate && !big ? tool('newTrip', '', '＋', 'Создать поездку') : '') + (h.trips.length ? h.trips.map(t => card(t)).join('')
      : '<div class="card hint">Поездок пока нет. ' + (h.canCreate ? 'Создай первую' : 'Попроси, чтобы тебя добавили в поездку, — она появится здесь') + '</div>');
    if (big) out += '<button class="btn" data-act="newTrip">Создать поездку</button>';
    if (h.canCreate) {
      out += head('Компания', tool('man', '', '＋', 'Добавить человека в компанию')) + '<div class="card crowd">' + h.company.filter(p => !p.off).map(p => who(p.name, 'one', p.key, null, p.me)).join('') + '</div>';
    }
    // «Корзина» — удалённые поездки и люди компании, свёрнута, как «История». Открываются те же экраны: в шапке ↩ (вернуть) и карандаш, как у удалённого расхода
    const trips = h.bin || [], men = h.company.filter(p => p.off);
    if (trips.length || men.length) out += more('bin', S.bin, ['Корзина', 'Скрыть корзину']) + (!S.bin ? ''
      : (trips.length ? '<h3 class="day">Поездки</h3>' + trips.map(t => card(t, true)).join('') : '') +
      (men.length ? '<h3 class="day">Компания</h3><div class="card crowd gone">' + men.map(p => who(p.name, 'one', p.key)).join('') + '</div>' : ''));
    return out + '</div>';
  }

  const one = () => S.one && S.h.company.find(p => p.key === S.one);
  // Страница человека компании; карандаш — форма, её «Закрыть» и «Сохранить» вернут сюда. «Куда переводить» — банк, валюта, ниже номер и ⧉
  function oneHtml(p) {
    const row = (label, v) => `<label>${label}</label>` + (v ? `<div class="val">${esc(v)}</div>` : '<div class="val hint">Не указан</div>');
    const ways = (p.ways || []).map(w => `<label>${esc(w.bank)}, ${esc(w.cur)}</label><div class="val copy"><span class="grow">${esc(w.num)}</span>` +
      tool('copyWay', w.num, COPY, 'Скопировать') + '</div>').join('');
    // 🗑: открыт из «Кто едет» — убрать из поездки (leave), из компании — из неё (delMan). Себя — нет. Удалённый из компании (из «Корзины») — ↩ и карандаш
    const tools = p.off && S.view !== 'trip' ? undo('undelMan', p.key) + pen('man', p.key) : pen('man', p.key) + (p.me ? '' : bin(S.view === 'trip' ? 'leave' : 'delMan', p.key));
    return `<div class="row head">${BACK}${ava(p.name)}<h2 class="grow">${esc(p.name)}${p.me ? '<span class="hint"> · я</span>' : ''}</h2>${tools}</div>` +
      '<div class="card">' + row('Пол', { М: 'Мужской', Ж: 'Женский' }[p.sex]) +
      row('День рождения', full(p.bday)) + row('Ник в Telegram', p.nick && '@' + cleanNick_(p.nick)) + '</div>' +
      (ways ? '<h3 class="day">Куда переводить</h3><div class="card">' + ways + '</div>' : '');
  }

  // Те же правила, что у сервера (savePerson, freeName_). Занятое имя и ник проверит он
  function manCheck() {
    const m = S.man, name = m.name.trim(), nick = cleanNick_(m.nick);
    if (!name) return { error: '' };
    if (/[:;,]/.test(name)) return { error: 'Имя — без «:», «;» и «,»' };
    if (!m.sex) return { error: 'Выбери пол' };
    if (m.bday && (m.bday < '1900' || m.bday > utcToday())) return { error: 'Проверь день рождения' };
    if (nick && !/^[a-z0-9_]{5,32}$/.test(nick)) return { error: 'Ник — от 5 до 32 латинских букв, цифр и «_»' };
    const ways = m.ways.map(w => ({ cur: w.cur, bank: w.bank.trim(), num: w.num.trim() })).filter(w => w.bank || w.num); // пустой способ — не способ
    if (ways.some(w => !w.bank || !w.num)) return { error: 'Куда переводить: впиши и банк, и номер' };
    if (ways.some(w => /;/.test(w.bank + w.num))) return { error: 'Банк и номер — без «;»' };
    return { data: { name, nick, sex: m.sex, bday: m.bday, ways } };
  }
  // валюты способов перевода — всех своих поездок: переводят в валюте поездки
  // shortcut: другой валюты не выбрать, пока нет поездки с ней — тогда и способ в ней не нужен
  const wayCurs = () => [...new Set([].concat(S.d ? S.d.trip.curs : [], ...(S.h ? S.h.trips.map(t => t.curs) : []), S.man.ways.map(w => w.cur)))];

  function manHtml() {
    const m = S.man, text = (k, ph, more) => done(`<input data-m="${k}" autocomplete="off" enterkeyhint="done" value="${esc(m[k])}" placeholder="${ph}" ${more}>`);
    return `<div class="row head">${BACK}<h2 class="grow">${m.key ? 'Изменить' : 'Новый человек'}</h2></div>` +
      '<div class="card"><label>Имя</label>' + text('name', 'Имя', 'maxlength="30"') +
      '<label>Пол</label><div class="chips wide">' + chip('sex', 'М', 'Мужской', m.sex === 'М') + chip('sex', 'Ж', 'Женский', m.sex === 'Ж') + '</div>' +
      `<label>День рождения</label><input type="date" data-m="bday" min="1900-01-01" max="${utcToday()}" value="${esc(m.bday)}">` +
      '<label>Ник в Telegram</label>' + text('nick', '@ник', 'autocapitalize="off" spellcheck="false"') +
      '<div class="hint" style="margin-top:6px">По нику бот узнает человека, когда тот откроет приложение</div>' +
      (!m.key && m.trip ? '<div class="hint" style="margin-top:6px">Человек появится в этой поездке и в компании</div>' : '') + '</div>' +
      waysHtml() + '<div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveMan">Сохранить</button>' + CANCEL;
  }
  // «Куда переводить»: способ — валюта, банк и ✕ строкой, ниже номер. Поля — data-way (номер способа) и data-wk (что в нём)
  function waysHtml() {
    const curs = wayCurs(), inp = (i, k, v, ph, more) => done(`<input data-way="${i}" data-wk="${k}" autocomplete="off" enterkeyhint="done" maxlength="40" value="${esc(v)}" placeholder="${ph}"${more}>`);
    if (!curs.length) return '';
    return '<div class="card"><h3>Куда переводить</h3>' + S.man.ways.map((w, i) => '<div class="way"><div class="row">' +
      `<select data-way="${i}" data-wk="cur" aria-label="Валюта">${curs.map(c => `<option${c === w.cur ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>` +
      inp(i, 'bank', w.bank, 'Банк', '') + tool('wayDel', i, svg(X_D), 'Убрать способ') + '</div>' +
      inp(i, 'num', w.num, 'Номер карты, телефона или счёта', ' inputmode="text"') + '</div>').join('') +
      `<button class="btn small ghost" data-act="wayAdd">＋ ${S.man.ways.length ? 'Ещё способ' : 'Добавить способ'}</button></div>`;
  }

  // Экран поездки (S.tv): о ней без правки; карандаш — форма (её «Отмена» и «Сохранить» вернут сюда), «назад» — «Поездки».
  // Удалённая (из «Корзины») — ↩ и карандаш, правка её не восстанавливает
  function tripHtml() {
    const t = S.d.trip, row = (label, v) => `<label>${label}</label><div class="val">${esc(v)}</div>`;
    return viewHead(t.name, t.done ? undo('undelTrip') + pen('editTrip') : pen('editTrip') + bin('delTrip'), BACK) + `<div class="card"><div class="two"><div>${row('Начало', dayTitle(t.start))}</div><div>${row('Конец', dayTitle(t.end))}</div></div>` +
      row('Часовой пояс', t.tz) + row('Валюты', [t.curs[0] + ' — основная'].concat(t.curs.slice(1)).join(', ')) +
      row('План на день', t.morning ? 'Каждый день в ' + hm(t.morning) : 'Выключен') + row('Чат', t.chat ? 'Привязан' : 'Не привязан') + '</div>' +
      '<div class="card"><div class="row card-head"><h3 class="grow">Участники</h3>' + bgTool() + '</div>' + crowdHtml('crowd', '', true) + '</div>';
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
    return S.h.company.filter(p => !p.me && !p.off && !here.some(x => norm_(x.name) === norm_(p.name) || (nick(x) && nick(x) === nick(p))));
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
    let h = `<div class="row head">${BACK}<h2 class="grow">${t.id ? 'Поездка' : 'Новая поездка'}</h2></div>` +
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
    return h + `<div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveTrip">${t.id ? 'Сохранить' : S.busy ? 'Создаю поездку…' : 'Создать поездку'}</button>` + CANCEL;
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
  function check(f = S.f, kind = S.kind) {
    const d = S.d, cur = f.cur, all = fnames(f), amount = num_(f.amount), digits = decimals_(cur);
    if (!f.date || !d.trip.curs.includes(cur) || !(amount > 0)) return { error: '' };
    if (!exact(amount, digits)) return { error: whole('Сумма', cur) };
    if (kind === 'return') {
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
    const f = S.f, vals = k === 'p' ? f.paid : f.share, who = fnames().filter(n => (k === 'p' ? f.pay[n] : !f.off[n]));
    const empty = who.filter(n => !String(vals[n] || '').trim());
    const left = round_(num_(f.amount) - who.reduce((a, n) => a + num_(vals[n]), 0), decimals_(f.cur));
    return empty.length === 1 && left > 0 ? { [empty[0]]: fmt_(left) } : {};
  }

  // Под формой — по участникам, кто кому должен за этот расход (owes_: так его делит и баланс, строки сходятся с ним); покрывший свою часть
  // сам зачёркнут: видно, что он учтён. У записи из «Истории расходов» зачёркнут и долг, который пара уже закрыла (pairDebts_)
  function owesHtml(c) {
    const cur = c.data.cur, d = S.d, wait = c.data.shares.filter(s => s.wait).map(s => s.name), moves = owes_(c.paid, c.parts);
    const done = !S.edit ? [] : pairDebts_(d.expenses, d.returns, everyone(), d.rates, d.trip.curs).flatMap(p => p.items)
      .filter(it => it.kind === 'expense' && it.row.id === S.edit && !it.open);
    const line = (text, v, off) => `<div class="row${off ? ' off' : ''}"><span class="t">${esc(text)}</span><span class="sum">${esc(money(v, cur))}</span></div>`;
    return (!moves.length ? '<div>Никто никому не должен</div>' : Object.keys(c.parts).filter(n => c.parts[n] > 0).map(n => {
      const own = moves.filter(t => t.from === n);
      return own.length ? own.map(t => line(n + ' → ' + t.to, t.amount, done.some(it => it.from === n && it.to === t.to))).join('') : line(n, c.parts[n], true);
    }).join('')) + (wait.length ? `<div>Пока поровну — ждём сумму: ${esc(wait.join(', '))}</div>` : '');
  }

  // «История» внизу «Плана», «Расхода» и «Баланса» — везде одна и та же, свёрнута; «Корзина» на «Поездках» — такая же
  const more = (act, open, [show, hide] = ['История', 'Скрыть историю']) => `<button class="btn ghost more" data-act="${act}">${open ? hide : show}</button>`;
  const chip = (act, v, label, on, k) => `<button class="chip${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}"${k ? ` data-k="${k}"` : ''}>${label}</button>`;
  // ✓ справа в поле: прячет клавиатуру, у цифровой клавиатуры iPhone своей «Готово» нет. В неактивном поле ничего не делает
  const done = input => `<span class="inp">${input}<button class="done" data-act="done" tabindex="-1" aria-label="Готово">✓</button></span>`;
  const numInput = (attr, v, ph) => done(`<input ${attr} inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${esc(v)}" placeholder="${ph}">`);
  // all — действие первого чипа «Все», чтобы не нажимать каждого: горит, когда отмечены все (ACT.onAll, ACT.tagAll)
  const people = (act, on, k, all, ns = names()) => '<div class="chips">' + (all ? chip(all, '', 'Все', ns.every(on)) : '') +
    ns.map(n => chip(act, n, esc(n), on(n), k)).join('') + '</div>';
  const curs = () => '<div class="chips wide" style="margin-top:8px">' + S.d.trip.curs.map(c => chip('set', c, esc(c), S.f.cur === c, 'cur')).join('') + '</div>';

  // «Сегодня», «Вчера», позавчера и 📅 — прозрачное поле даты поверх кнопки. В поле день перед позавчера: нажатие выбирает его
  // и пишет на кнопке (focusin ниже), а открывшийся календарь — любую другую дату
  function dateRow(label) {
    const t = S.d.today, days = [t, shiftIso_(t, -1), shiftIso_(t, -2)], own = !days.includes(S.f.date), v = own ? S.f.date : shiftIso_(t, -3);
    return `<label>${label}</label><div class="row dates">` + days.map((d, i) => chip('set', d, i < 2 ? ['Сегодня', 'Вчера'][i] : dmy_(d), S.f.date === d, 'date')).join('') +
      `<div class="chip datepick${own ? ' on' : ''}">${own ? dmy_(v) : '📅'}<input type="date" data-k="date" value="${esc(v)}" aria-label="Календарь"></div></div>`;
  }

  function formHtml() {
    const f = S.f, ret = S.kind === 'return', o = rec(), ns = fnames();
    let h = S.edit || ret ? `<div class="row head"><h2 class="grow">${ret ? 'Возврат' : 'Расход'}${S.edit ? ' #' + esc(S.edit) : ''}</h2>` +
      '</div>' + (o ? whoHtml(o) : '') : '<h3 class="day">Новый расход</h3>'; // свой заголовок — не сливаться с «Запиши свою часть» над ней
    h += '<div class="card">' + dateRow('Дата');
    if (ret) {
      // валюта записи — списком в строке суммы; под ней — она же в другой валюте (retPay): сменил валюту записи — число прежнее
      h += '<label>Кто отдал</label>' + people('set', n => f.from === n, 'from', '', ns) + '<label>Кому</label>' + people('set', n => f.to === n, 'to', '', ns) +
        '<label>Сумма</label><div class="amt">' + numInput('data-k="amount"', f.amount, '0') +
        `<select data-k="cur" aria-label="Валюта">${curOpts(f.cur)}</select></div>` + retPay(num_(f.amount) || 0, f.cur, f.to);
    } else {
      const pay = ns.filter(n => f.pay[n]);
      h += '<label>За что</label>' + done(`<input data-k="what" autocomplete="off" enterkeyhint="done" maxlength="200" value="${esc(f.what)}" placeholder="Ужин, такси, отель">`) +
        '<label>Сумма</label>' + numInput('data-k="amount"', f.amount, '0') + curs() +
        '<label>Платил</label>' + people('pay', n => !!f.pay[n], '', '', ns);
      // двое и больше: поровну или у каждого своя сумма; пустое поле — остаток
      if (pay.length > 1) {
        h += '<div class="chips wide mode">' + chip('payParts', '', 'Поровну', !f.payParts) + chip('payParts', '1', 'Суммы', f.payParts) + '</div>';
        if (f.payParts) h += pay.map(n => `<div class="row share"><span class="grow">${esc(n)}</span>` + numInput(`data-p="${esc(n)}"`, f.paid[n] || '', '') + '</div>').join('');
      }
      h += '<label>Участвовал</label>' + people('on', n => !f.off[n], '', 'onAll', ns) +
        '<div class="chips wide mode">' + chip('parts', '', 'Поровну', !f.parts) + chip('parts', '1', 'Суммой', f.parts) + '</div>';
      // у каждого своя сумма; пустое поле — человек впишет сам (fillShare), одно пустое — остаток (rest)
      if (f.parts) {
        h += ns.filter(n => !f.off[n]).map(n => `<div class="row share"><span class="grow">${esc(n)}</span>` +
          numInput(`data-s="${esc(n)}"`, f.share[n] || '', '') + '</div>').join('');
      }
      h += '<label>Комментарий</label>' + done(`<textarea data-k="note" rows="2" maxlength="500" placeholder="Необязательно">${esc(f.note)}</textarea>`);
    }
    h += `</div><div id="calc" class="calc"></div><button id="save" class="btn" data-act="save">Сохранить</button>`;
    if (S.edit || ret) h += CANCEL; // удаляют 🗑 на экране записи (ACT.del)
    // под новым расходом — «История расходов», свёрнута, как прошедшие дни плана
    else if (S.d.expenses.length) h += more('hist', S.hist) + (S.hist ? histHtml() : '');
    return h;
  }

  // Ввод в поле не перерисовывает форму (иначе слетит курсор) — только разбивку и кнопку
  function refresh() {
    const calc = document.getElementById('calc'), save = document.getElementById('save');
    if (!save) return;
    const fill = sub() === 'fill', c = S.man ? manCheck() : S.tf ? tripCheck() : fill ? fillCheck() : planLike() && S.ev ? evCheck() : check();
    save.disabled = S.stale || !c.data && !S.man; // у человека «Сохранить» нажимается всегда: что не так — всплывёт (saveMan)
    if (fill) {
      // у кого своей суммы нет — его доля заново, «Осталось» — тем, кто ещё не вписал. «Сохранить» — когда есть что: правка или ждём сумм
      const { was, list, parts, left } = fillOf(), l = $app.querySelector('.left input');
      $app.querySelectorAll('[data-w]').forEach((el, j) => { if (S.fill.s[el.dataset.w] == null && !list[j].wait && list[j].name in parts) el.value = fmt_(parts[list[j].name]); });
      if (l) l.value = fmt_(left);
      save.hidden = c.error === '' && !was.some(s => s.wait);
    }
    calc.className = 'calc' + (c.error ? ' err' : ' hint');
    calc.innerHTML = c.error && !S.man ? esc(c.error) : c.parts ? owesHtml(c) : '';
    const pay = sub() === 'f' && S.kind === 'return' && $app.querySelector('.pay'); // правка возврата: сумма или валюта записи — «В другой валюте» заново
    if (pay) pay.outerHTML = retPay(num_(S.f.amount) || 0, S.f.cur, S.f.to);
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
    const was = S.edit, kind = S.kind, back = S.back;
    const r = await api('save', { kind, id: was || undefined, data: check().data });
    setData(r);
    blank();
    if (back) S.tab = back;
    scrollTo(0, 0);
    return (kind === 'return' ? 'Возврат #' : 'Расход #') + r.id + (was ? ' сохранён' : ' записан');
  }

  // Запись, открытая в форме (S.edit); пропала из таблицы — undefined
  const rec = () => S.edit && S.d[S.kind === 'return' ? 'returns' : 'expenses'].find(x => String(x.id) === String(S.edit));

  // Под заголовком открытой записи: кто записал и когда (у строк, записанных до колонки «Записано», — без даты),
  // ниже — последнее изменение: правка, отмена или восстановление — «изменил». Обе — с датой и временем. Не меняли — только первая строка (сам поправил в ту же минуту — тоже)
  function whoHtml(o) {
    const off = o.status === 'Отменена', made = o.created || '', changed = off || o.editedBy !== o.by || (made !== '' && o.edited !== made);
    const line = (n, verb, at) => { const v = did(n, verb); return `<div class="hint">${esc(v[0].toUpperCase() + v.slice(1) + ': ' + n + (at ? ', ' + at : ''))}</div>`; };
    const at = t => t && full(t.slice(0, 10)) + t.slice(10);
    const h = (o.by ? line(o.by, 'записал', at(made)) : '') + (changed && o.editedBy ? line(o.editedBy, 'изменил', at(o.edited)) : '');
    return h && `<div class="stamp">${h}</div>`;
  }

  // Запись → поля формы
  function formOf(o, kind) {
    const all = names(), f = { date: o.date, amount: fmt_(num_(o.amount)), cur: String(o.cur).trim().toUpperCase(), from: known(o.from), to: known(o.to) };
    if (kind === 'expense') {
      const share = {}, off = Object.fromEntries(all.map(n => [n, true])), pay = {}, paid = {};
      // незнакомое имя (правка таблицы руками) — сохранение его уберёт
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
    // убранные из поездки, уже записанные здесь: в форме остаются (fnames)
    f.extra = [...new Set([o.payer, o.shares, o.from, o.to].flatMap(t => (parseShares_(t) || []).map(s => known(s.name))))].filter(n => n && !all.includes(n));
    return f;
  }

  // карандаш на экране траты или возврата → форма
  function open(id, kind) {
    const o = S.d[kind === 'return' ? 'returns' : 'expenses'].find(x => String(x.id) === id);
    Object.assign(S, { tab: 'expense', kind, edit: o.id, back: kind === 'return' ? 'balance' : 'expense', f: formOf(o, kind) });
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

  const PEN_D = 'M4.5 19.5l1-4.5L15.8 4.7a2 2 0 0 1 2.9 0l.6.6a2 2 0 0 1 0 2.9L9 18.5zM14 6.5l3.5 3.5';

  // Расходы по дням, новые сверху: кружок того, кто платил, за что, сколько. Подробности — на экране траты (fillHtml).
  // Значок на кружке — про всех: карандаш — кто-то не вписал свою сумму; часы — кто-то не рассчитался; ✓ — рассчитались все (pairDebts_); ✕ — отменена.
  // Пока суммы не вписаны, часов нет: сколько отдавать, ещё неясно. Нет долгов (платил за себя, незнакомое имя в «Долях») — нет значка. Своё — на плашках: «Запиши свою часть», долги на «Балансе».
  // Отменённый — бледный, с ✕; открывается — его можно восстановить. Возвраты — в «Истории» на «Балансе»
  function histHtml() {
    const d = S.d, items = pairDebts_(d.expenses, d.returns, everyone(), d.rates, d.trip.curs).flatMap(p => p.items).filter(it => it.kind === 'expense');
    const owe = new Set(items.filter(it => it.open).map(it => it.row.id)), had = new Set(items.map(it => it.row.id));
    const rows = d.expenses.slice().sort((a, b) => String(b.date + b.edited).localeCompare(a.date + a.edited));
    let h = '', last = null;
    rows.forEach(o => {
      if (o.date !== last) h += (last === null ? '' : '</div>') + `<h3 class="day">${esc(dayTitle(o.date))}</h3><div class="card">`;
      last = o.date;
      const on = o.status !== 'Отменена', ps = parseShares_(o.payer), pay = ps && ps.length ? ps.slice(0, 2) : [{ name: String(o.payer) }];
      const k = !on ? 'off' : waits(o).length ? 'ask' : owe.has(o.id) ? 'owe' : had.has(o.id) ? 'ok' : '';
      h += `<div class="item tap${on ? '' : ' off'}" data-act="fill" data-v="${esc(o.id)}">` +
        `<span class="pays">${pay.map(s => ava(s.name)).join('')}${badge(k, { ask: 'Ждём суммы', owe: 'Ждём перевода', ok: 'Все рассчитались', off: 'Удалён' }[k])}</span>` +
        `<div class="grow t">${esc(o.what || 'Без названия')}</div>` +
        `<div class="sum">${esc(money(num_(o.amount), o.cur))}</div></div>`;
    });
    return h + '</div>';
  }

  /* ---------- «запиши свою часть» ---------- */

  // Расходы, где ждут мою сумму. Кто не едет, того нет в people: вписывать ему нечего, fillShare не примет
  const mine = () => (known(S.d.me) ? S.d.expenses.filter(o => o.status !== 'Отменена' && waits(o).some(n => norm_(n) === norm_(S.d.me))) : []);

  // Карточка — во вкладке «Расход», где записывают суммы; в меню про неё говорит число на «Расходе». Над открытой формой её нет (render)
  function waitHtml() {
    const list = mine();
    return !list.length ? '' : '<h3 class="day">Запиши свою часть</h3><div class="card asks">' + list.map(o => `<div class="item tap" data-act="fill" data-v="${esc(o.id)}">` +
      `<div class="grow">${esc(o.what || 'Без названия')}</div>` + // кто платил — на экране траты (fillHtml)
      `<div class="sum">${esc(money(num_(o.amount), o.cur))}</div></div>`).join('') + '</div>';
  }

  // Экран траты (S.fill): доли из таблицы (was) и с тем, что вписали в «Кто сколько» (list: пустое поле — «впишет сам»), их суммы
  // и сколько осталось тем, кто ещё не вписал
  function fillOf() {
    const o = S.d.expenses.find(x => String(x.id) === String(S.fill.id)), cur = String(o.cur).trim().toUpperCase(), total = num_(o.amount);
    const was = parseShares_(o.shares) || [], list = was.map(s => {
      const v = S.fill.s[s.name];
      return v == null ? s : String(v).trim() ? { name: s.name, amount: num_(v) } : { name: s.name, wait: true };
    });
    const parts = splitExpense_(total, list, cur).parts || {};
    const left = round_(total - list.reduce((a, s) => a + (s.wait ? 0 : s.amount != null ? s.amount || 0 : parts[s.name] || 0), 0), decimals_(cur));
    return { o, cur, total, was, list, parts, left };
  }

  // Доли для «Сохранить»: без незнакомых имён (как в форме, formOf), правила — как у form_. Ничего не поменяли — сохранять нечего
  function fillCheck() {
    const { cur, total, was, list } = fillOf();
    if (list.every((s, j) => s === was[j])) return { error: '' };
    const bad = list.find(s => s.amount != null && !exact(s.amount, decimals_(cur)));
    if (bad) return { error: whole(bad.name + ': сумма', cur) };
    const next = normWait_(list.map(s => Object.assign({}, s, { name: known(s.name) })).filter(s => s.name), total, cur), split = splitExpense_(total, next, cur);
    return split.error ? { error: split.error } : { data: next };
  }

  // Значки: в шапке экрана траты — кнопки, на кружке в «Кто сколько» — что с человеком по этой трате
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const X_D = 'M6.5 6.5l11 11M17.5 6.5l-11 11';
  const IMG_D = 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM4 16.5l4.5-4.5 4 4 2.5-2.5 5 5M17 9a1.5 1.5 0 1 1-3 0a1.5 1.5 0 1 1 3 0'; // 🖼 «Сменить фон»
  const UNDO_D = 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11'; // ↩ «Восстановить» у удалённой записи
  const BIN_D = 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 10.5v6M14 10.5v6'; // 🗑 «Удалить»
  const STATUS = {
    paid: 'M4 8h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 8l11-3.5V8M15.5 14h1', // кошелёк
    ask: PEN_D,
    ok: 'M5 12.5l4.5 4.5L19 7',
    owe: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2', // часы
    off: X_D,
  };
  const badge = (k, label) => k ? `<i class="${k}" role="img" aria-label="${esc(label)}">${svg(STATUS[k])}</i>` : '';

  // Экран траты: сверху — о ней без правки, карандаш — форма (её «Отмена» вернёт сюда), 🗑 — удалить. Ниже — «Кто сколько»: поле у каждого, правится здесь же.
  // Статус — значком на кружке: платил; ждём его сумму (поле в рамке); ждём перевода; рассчитался (долг закрыт, pairDebts_).
  // Кто кому сколько — на «Балансе». Удалённая (статус «Отменена») — без полей своей части и статусов, в шапке ↩ и карандаш
  function fillHtml() {
    const { o, cur, total, was, parts, left } = fillOf(), p = paidBy(o), i = p.indexOf(': '), on = o.status !== 'Отменена', d = S.d; // «платила: Вера» → подпись и значение
    const row = (label, v) => (v ? `<label>${label}</label><div class="val">${v}</div>` : '');
    const payers = (parseShares_(o.payer) || []).map(s => norm_(s.name));
    const debts = on ? pairDebts_(d.expenses, d.returns, everyone(), d.rates, d.trip.curs).flatMap(t => t.items).filter(it => it.kind === 'expense' && it.row.id === o.id) : [];
    const status = s => {
      const own = debts.filter(it => norm_(it.from) === norm_(s.name));
      const k = !on ? '' : payers.includes(norm_(s.name)) ? 'paid' : s.wait ? 'ask' : !own.length ? '' : own.some(it => it.open) ? 'owe' : 'ok';
      const label = { paid: did(s.name, 'платил'), ask: 'ждём сумму', owe: 'ждём перевода', ok: did(s.name, 'рассчитался', 'рассчиталась') }[k];
      return badge(k, label);
    };
    const share = s => {
      const v = S.fill.s[s.name] ?? (s.wait || !(s.name in parts) ? '' : fmt_(parts[s.name])), n = esc(s.name);
      return `<div class="row share${on && s.wait ? ' ask' : ''}"><span class="st">${ava(s.name)}${status(s)}</span><span class="grow">${n}</span>` +
        (on ? numInput(`data-w="${n}" aria-label="${n}"`, v, '') : `<span class="inp"><input disabled value="${esc(v)}" aria-label="${n}"></span>`) + '</div>';
    };
    return viewHead(o.what || 'Без названия', marks(!on)) + whoHtml(o) +
      `<div class="card"><div class="two"><div>${row('Дата', esc(dayTitle(o.date)))}</div><div>${row('Сумма', esc(money(total, cur)))}</div></div>` +
      row(p[0].toUpperCase() + p.slice(1, i), esc(p.slice(i + 2))) + row('Комментарий', esc(o.note)) + '</div>' +
      '<h3 class="day">Кто сколько</h3><div class="card sums">' + was.map(share).join('') +
      (on && was.some(s => s.wait) ? `<div class="row share left"><span class="grow">Осталось</span><span class="inp"><input disabled value="${esc(fmt_(left))}" aria-label="Осталось"></span></div>` : '') + '</div>' +
      (on ? '<div id="calc" class="calc"></div><button id="save" class="btn" data-act="fillSave">Сохранить</button>' : '');
  }

  // Шапка экранов без правки — траты, возврата (ниже — кто записал и изменил), поездки, человека, события: карандаш — форма (act).
  // Обратно — BackButton Telegram или свайп вправо (в браузере — ‹, BACK). У траты, возврата и события за карандашом — 🗑 (ACT.del),
  // у удалённой записи 🗑 нет, перед карандашом — ↩ (ACT.undel); правка её не восстанавливает: marks
  const pen = (act = 'edit', v = '') => `<button class="tool sq" data-act="${act}" data-v="${esc(v)}" aria-label="Изменить">${svg(PEN_D)}</button>`;
  const bin = (act = 'del', v = '') => `<button class="tool sq del" data-act="${act}" data-v="${esc(v)}" aria-label="Удалить">${svg(BIN_D)}</button>`;
  const undo = (act = 'undel', v = '') => `<button class="tool sq" data-act="${act}" data-v="${esc(v)}" aria-label="Восстановить">${svg(UNDO_D)}</button>`;
  const marks = (off, act) => (off ? undo() + pen(act) : pen(act) + bin());
  const viewHead = (title, tools, back = '') => `<div class="row head">${back}<h2 class="grow">${esc(title)}</h2>${tools}</div>`;
  const BACK = BB ? '' : '<button class="back" data-act="back" aria-label="Назад">‹</button>'; // экраны без шапки поездки
  const CANCEL = '<button class="btn ghost" data-act="close">Отмена</button>'; // под «Сохранить» формы: выйти без сохранения

  /* ---------- экран возврата ---------- */

  const retOf = () => S.d.returns.find(x => String(x.id) === String(S.ret));
  // В какой валюте показать возврат в валюте cur: выбранная в списке (S.gcs[':ret'] — одна на все возвраты поездки, в именах «:» не бывает),
  // иначе основная; возврат в основной — в первой другой
  const retCur = cur => { const curs = S.d.trip.curs, g = S.gcs[':ret']; return curs.includes(g) ? g : cur !== S.cur ? S.cur : curs.find(c => c !== cur); };
  // Возврат a в валюте cur — в другой валюте, как «К переводу» (payHtml), по сегодняшнему курсу. Валюта у поездки одна — блока нет
  const retPay = (a, cur, to) => { const g = retCur(cur); return g && S.d.rates[cur] ? payHtml('В другой валюте', ':ret', convert_(a * S.d.rates[cur], g, S.d.rates), g, cur, to) : ''; };

  // Экран возврата (S.ret): о нём без правки, как экран траты; карандаш — форма (её «Отмена» вернёт сюда), 🗑 — удалить, у удалённого — ↩ и карандаш
  function retHtml() {
    const o = retOf(), cur = String(o.cur).trim().toUpperCase(), a = num_(o.amount), off = o.status === 'Отменена';
    const who = (label, n) => `<div><label>${label}</label><div class="val person">${ava(n)}<span>${esc(n)}</span></div></div>`;
    return viewHead('Возврат', marks(off)) + whoHtml(o) +
      `<div class="card"><div class="two"><div><label>Дата</label><div class="val">${esc(dayTitle(o.date))}</div></div><div><label>Сумма</label><div class="val">${esc(money(a, cur))}</div></div></div>` +
      `<div class="two">${who(did(o.from, 'Отдал'), o.from)}${who(did(o.to, 'Получил'), o.to)}</div>${retPay(a, cur, o.to)}</div>`;
  }

  /* ---------- баланс ---------- */

  // moves — пары с долгом: каждый объясняется расходами (pairDebts_, как в чате и у ассистента)
  // my — только мои: их и видно в «Балансе», в чат уходят все
  function debts() {
    const d = S.d, b = balances_(d.expenses, d.returns, everyone()), moves = pairDebts_(d.expenses, d.returns, everyone(), d.rates, d.trip.curs).filter(t => t.amount);
    return Object.assign(b, { moves, my: moves.filter(t => [t.from, t.to].includes(d.me)) });
  }
  // в какой валюте отдать этому человеку — выбор в «К переводу» (payHtml), живёт, пока открыта поездка; нет такой в поездке — основная
  const giveCur = n => (S.d.trip.curs.includes(S.gcs[n]) ? S.gcs[n] : S.cur);

  // Из чего сложился долг: всё, что было у пары после последнего полного расчёта (pairDebts_, fresh). Столбец — с кого эта сумма:
  // мой красный, второго зелёный; возврат — у получателя. «Всего» — только когда заняты оба: иначе это та же сумма, что в строке
  function whyHtml(t, cv) {
    const me = S.d.me, two = [me, t.from === me ? t.to : t.from], all = n => t.fresh.reduce((s, it) => s + (it.from === n ? it.amount : 0), 0);
    const line = (name, of) => `<tr><td>${esc(name)}</td>` + two.map((n, i) => `<td class="${i ? 'plus' : 'minus'}">${of(n) ? fmt_(cv(of(n))) : ''}</td>`).join('') + '</tr>';
    return `<table><thead><tr><td>За что</td>${two.map(n => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>` +
      t.fresh.map(it => line(it.kind === 'return' ? it.to + ' ' + did(it.to, 'вернул') : it.row.what || 'Без названия', n => it.from === n && it.amount)).join('') +
      '</tbody>' + (two.every(all) ? `<tfoot>${line('Всего', all)}</tfoot>` : '') + '</table>';
  }

  const curOpts = v => S.d.trip.curs.map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('');
  // Курс пары — «1 дорогая = N дешёвой», чтобы не было «0,00004»; та же валюта — «1 VND = 1 VND». В «К переводу» и в конвертере «Главной»
  const rateOf = (a, b) => { const r = S.d.rates[a] / S.d.rates[b]; return r >= 1 ? `1 ${a} = ${fmt_(r)} ${b}` : `1 ${b} = ${fmt_(1 / r)} ${a}`; };
  // Под «За что» — «К переводу» (и «В другой валюте» у возврата — label): сверху мелко «… по ЦБ РФ на 13.12.2026:», ниже курс к валюте base
  // на голубой подложке, сумма v в валюте g, список валют (data-g — ключ n в S.gcs) и ⧉. Ниже — куда переводить получателю to в валюте g:
  // «На Т-Банк:», номер и ⧉; способа в этой валюте нет — ничего
  function payHtml(label, n, v, g, base, to) {
    const d = S.d, ways = ((everybody().find(p => norm_(p.name) === norm_(to)) || {}).ways || []).filter(w => w.cur === g);
    const src = [g, base].some(x => (d.ownRates || []).includes(x)) ? 'по своему курсу' : 'по ЦБ РФ' + (d.cbrDay ? ' на ' + dmy_(d.cbrDay) : '');
    return `<div class="pay"><div class="src">${label} ${src}:</div><div class="line"><span class="grow"><span class="rate">${rateOf(g, base)}</span></span><output>${fmt_(v)}</output>` +
      `<select data-g="${esc(n)}" aria-label="В какой валюте">${curOpts(g)}</select>` + tool('copyPay', '', COPY, 'Скопировать') + '</div>' +
      ways.map(w => `<div class="src bank">На ${esc(w.bank)}:</div><div class="line"><span class="grow num">${esc(w.num)}</span>${tool('copyWay', w.num, COPY, 'Скопировать')}</div>`).join('') + '</div>';
  }

  // Под человеком в «По людям» — с кем он в долгах. «Получить» / «Отдать» — долг пары за траты (pairDebts_ без возвратов), «Осталось» —
  // с возвратами, со знаком: плюс — ему. «Итого» по «Осталось» — его итог в строке. Кружки на узком экране прячет CSS
  function peerHtml(n, cv) {
    const d = S.d, ns = everyone(), of = rs => pairDebts_(d.expenses, rs, ns, d.rates, d.trip.curs).reduce((o, t) =>
      Object.assign(o, t.to === n ? { [t.from]: (o[t.from] || 0) + t.amount } : t.from === n ? { [t.to]: (o[t.to] || 0) - t.amount } : {}), {});
    const was = of([]), now = of(d.returns), who = ns.filter(m => m !== n && (was[m] || now[m]));
    if (!who.length) return '<div class="why hint">Долгов нет</div>';
    const get = m => Math.max(was[m] || 0, 0), give = m => Math.max(-(was[m] || 0), 0), left = m => now[m] || 0, all = f => who.reduce((x, m) => x + f(m), 0);
    const num = (v, cls) => `<td class="${v ? cls : ''}">${v ? fmt_(cv(v)) : ''}</td>`;
    const line = (name, g, o, l) => `<tr><td>${name}</td>${num(g, 'plus')}${num(o, 'minus')}<td class="${tone(l)}">${pm(cv(l), fmt_)}</td></tr>`;
    return '<div class="why hint wide"><table><thead><tr><td>Кто</td><th>Получить</th><th>Отдать</th><th>Осталось</th></tr></thead><tbody>' +
      who.map(m => line(`<span class="nw">${ava(m)}${esc(m)}</span>`, get(m), give(m), left(m))).join('') +
      `</tbody><tfoot>${line('Итого', all(get), all(give), all(left))}</tfoot></table></div>`;
  }

  function balanceHtml() {
    const d = S.d, c = S.cur, b = debts(), cv = v => convert_(v, c, d.rates), cash = v => money(v, c);
    // «Отдать» — кому должен я; кто должен мне — в «По людям». Нажатие на строку (не на ✓) раскрывает под ней, из чего сложился долг,
    // и «К переводу»; раскрыта одна. Сумма — в основной валюте, выбор в «К переводу» её не меняет. ✓ — возврат на весь долг (ACT.paid), номер строки — в общем
    // debts().my: по нему его найдёт ✓
    const item = (t, i) => {
      const key = t.from + '→' + t.to, g = giveCur(t.to);
      return `<div class="card debt"><div class="item tap" data-act="pair" data-v="${esc(key)}">${ava(t.to)}<div class="grow">${esc(t.to)}</div>` +
        `<div class="sum minus">${esc(pm(-cv(t.amount), cash))}</div>` +
        `<button class="btn small ghost icon" data-act="paid" data-v="${i}" aria-label="${did(d.me, 'Отдал')}">✓</button></div>` +
        (S.pair === key ? `<div class="why hint">${whyHtml(t, cv)}${payHtml('К переводу', t.to, convert_(t.amount, g, d.rates), g, S.cur, t.to)}</div>` : '') + '</div>';
    };
    const give = b.my.map((t, i) => (t.from === d.me ? item(t, i) : '')).join('');
    let h = '<h3 class="day">Отдать</h3>' + (give || `<div class="card hint">${b.my.length ? 'Ты никому не ' + did(d.me, 'должен', 'должна') : 'Ты в расчёте со всеми'}</div>`);
    // «По людям»: итог каждого, и убранного из поездки, пока он в записях; нажатие раскрывает, с кем он в долгах (peerHtml), раскрыт один.
    // Переименовать — на странице человека
    const ns = names();
    h += '<h3 class="day">По людям</h3>' + everyone().filter(n => ns.includes(n) || b.paid[n] || b.spent[n] || b.balances[n]).map(n => {
      const v = cv(b.balances[n]);
      return `<div class="card debt"><div class="item tap" data-act="peer" data-v="${esc(n)}">${ava(n)}<div class="grow">${esc(n)}</div>` +
        `<div class="sum ${tone(v)}">${esc(pm(v, cash))}</div></div>${S.peer === n ? peerHtml(n, cv) : ''}</div>`;
    }).join('');
    // текст — как уйдёт в чат; должники в начале строк станут там упоминаниями (sendDebts)
    h += S.preview ? '<div class="card">' + askSend(debtText_(b.moves, everybody(), c, d.rates, false), '') + '</div>'
      : '<button class="btn ghost" data-act="preview">Отправить в чат долги всех</button>';
    // возвраты всех, и отменённые, по дням, свёрнуто, как прошедшие дни плана. Строка — как в «Истории расходов»: кружок и имя → кружок и имя,
    // значок на получателе: ✓ — в долгах, ✕ — удалён (бледный, зачёркнут). Нажатие — экран возврата (retHtml): там правка, 🗑 и ↩
    const log = d.returns.slice().sort((x, y) => String(y.date).localeCompare(x.date) || y.id - x.id); // в один день — по номеру: новые сверху
    const row = r => {
      const on = r.status !== 'Отменена';
      return `<div class="item tap ret${on ? '' : ' off'}" data-act="ret" data-v="${esc(r.id)}"><span class="pays">${ava(r.from)}</span><span class="t">${esc(r.from)}</span>` +
        `<span class="to">${TO}</span><span class="pays">${ava(r.to)}${badge(on ? 'ok' : 'off', on ? 'Учтён' : 'Удалён')}</span><span class="grow t">${esc(r.to)}</span>` +
        `<div class="sum">${esc(money(num_(r.amount), r.cur))}</div></div>`;
    };
    if (log.length) h += more('log', S.log) + (!S.log ? ''
      : [...new Set(log.map(r => r.date))].map(t => `<h3 class="day">${esc(dayTitle(t))}</h3><div class="card">` + log.filter(r => r.date === t).map(row).join('') + '</div>').join(''));
    return h;
  }

  /* ---------- план ---------- */

  // «сб, 26.12.2026»: так дни везде — в плане, в историях, в «Дате» траты и возврата
  const dayTitle = iso => {
    const t = S.d.today;
    return (iso === t ? 'Сегодня' : iso === shiftIso_(t, 1) ? 'Завтра' : ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][new Date(iso + 'T00:00:00Z').getUTCDay()]) + ', ' + full(iso);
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
    return `<div class="item tap${live(p) ? '' : ' off'}" data-act="ev" data-v="${esc(p.id)}"><div class="time">${esc(p.time)}</div><div class="grow">${esc(p.what)}` +
      (map ? web(map, place, ' class="map" title="Открыть карту"') : where && `<div class="map">${place}</div>`) + '</div>' +
      (who.length ? faces(who.map(name => ({ name })), who.length > 5 ? 4 : 5) : '') + '</div>';
  }

  // Карточка события: всё о нём без правки; карандаш — форма, её «Отмена» вернёт сюда; 🗑 — удалить, у удалённого — ↩ и карандаш
  function cardHtml(p) {
    const row = (label, v) => (v ? `<label>${label}</label><div class="val">${v}</div>` : ''), map = mapUrl(p);
    const by = [p.by && did(p.by, 'записал') + ': ' + p.by, p.editedBy && p.editedBy !== p.by && did(p.editedBy, 'изменил') + ': ' + p.editedBy +
      (p.edited ? ', ' + day(p.edited.slice(0, 10)) + ' ' + p.edited.slice(11) : '')].filter(Boolean).map(esc).join('<br>');
    return `<div class="row head"><h2 class="grow">${esc(p.what)}${p.poll ? ' <span class="poll" title="Опрос в чате">📊</span>' : ''}</h2>${marks(!live(p), 'editEv')}</div>` +
      '<div class="card">' +
      `<div class="two"><div>${row('Дата', esc(dayTitle(p.date)))}</div><div>${row('Время', esc(p.time))}</div></div>` + row('Где', esc(p.where)) + row('Ссылка на карту', map ? web(map, esc(map)) : esc(p.link)) +
      row('Участники', esc(tags(p))) + row('Идут', esc(p.going.join(', '))) +
      row('Не идут', esc(p.notGoing.join(', '))) + row('Комментарий', esc(p.note)) +
      (by ? `<div class="hint" style="margin-top:12px">${by}</div>` : '') + '</div>' +
      (map ? web(map, 'Открыть карту', ' class="btn"') : '');
  }

  // День плана: в заголовке — самолётик (план на день в чат; нет чата или событий, день прошёл — нет и его) и plus, в карточке — события или,
  // после самолётика, текст, который уйдёт. Удалённые — в списке зачёркнутыми, в чат не уходят
  const dayHtml = (iso, rows, plus) => {
    const on = rows.filter(live);
    return head(dayTitle(iso), (on.length && S.d.trip.chat && iso >= S.d.today ? tool('preview', iso, SEND, 'Отправить в чат план на ' + dmy_(iso)) : '') + plus) +
      (!rows.length ? '<div class="card hint">На сегодня планов нет' : '<div class="card">' + (S.preview === iso ? askSend(planText_(on, iso), iso) : rows.map(evItem).join(''))) + '</div>';
  };
  const daysHtml = rows => [...new Set(rows.map(p => p.date))].map(iso => dayHtml(iso, rows.filter(p => p.date === iso), '')).join('');

  // Чата нет — ссылка, по которой бот добавится в выбранную группу и запомнит её (/start trip<ID>, Bot.js)
  const bindHtml = () => (S.d.trip.chat || !S.d.bot ? '' : '<div class="card"><h3>Привязать чат</h3><div class="hint">Выбери группу поездки: бот добавится в неё ' +
    'и запомнит чат. Туда будут приходить план дня, напоминания и опросы</div>' +
    `<a class="btn small bind" href="https://t.me/${esc(encodeURIComponent(S.d.bot))}?startgroup=trip${esc(encodeURIComponent(S.d.trip.id))}" target="_blank" rel="noopener">Выбрать группу</a></div>`);

  const evOf = id => S.d.plan.find(x => String(x.id) === String(id));
  const live = p => p.status !== 'Отменено'; // удалённое событие: в «Плане» — зачёркнутым, больше нигде

  // по дате и времени; без времени — в начале дня, как в утреннем плане
  const planRows = () => S.d.plan.filter(p => /^\d{4}-\d\d-\d\d$/.test(p.date))
    .sort((a, b) => a.date.localeCompare(b.date) || (minutes_(a.time) ?? -1) - (minutes_(b.time) ?? -1));

  function planHtml() {
    if (S.ev) return evHtml();
    if (S.card && evOf(S.card)) return cardHtml(evOf(S.card)); // событие стёрли в таблице — снова список
    const t = S.d.today, rows = planRows();
    const next = rows.filter(p => p.date >= t), past = rows.filter(p => p.date < t);
    let h = bindHtml() + '<button class="btn ghost mb" data-act="newEv">+ Событие</button>' +
      (next.length ? daysHtml(next) : '<div class="card hint">С сегодняшнего дня в плане пусто</div>');
    if (past.length) h += more('past', S.past) + (S.past ? daysHtml(past) : '');
    return h;
  }

  function evCheck(e = S.ev) {
    const link = e.link.trim();
    if (!/^\d{4}-\d\d-\d\d$/.test(e.date) || !e.what.trim()) return { error: '' };
    if (e.time && minutes_(e.time) === null) return { error: 'Время — как 9:30' };
    if (link && !isUrl(link)) return { error: 'Ссылка на карту — начинается с http:// или https://' };
    return { data: { date: e.date, time: e.time, what: e.what.trim(), where: e.where.trim(), link, tag: names().filter(n => e.tag[n]), poll: !!e.poll, note: e.note.trim() } };
  }

  // Поля формы события из записи плана: карандаш (ACT.editEv) и ↩ (ACT.undel). Ушедших из поездки в «Участниках» нет
  const evForm = p => ({ id: p.id, date: p.date, time: hm(p.time), what: String(p.what), where: String(p.where), link: String(p.link),
    tag: Object.fromEntries(p.tag.map(known).filter(Boolean).map(n => [n, true])), poll: false, polled: p.poll, off: !live(p), note: String(p.note) });

  function evHtml() {
    const e = S.ev, text = (k, ph, more) => done(`<input data-e="${k}" autocomplete="off" enterkeyhint="done" value="${esc(e[k])}" placeholder="${ph}"${more}>`);
    let h = `<div class="row head"><h2 class="grow">${e.id ? 'Событие' : 'Новое событие'}</h2></div>` +
      `<div class="card"><div class="two"><div><label>Дата</label><input type="date" data-e="date" value="${esc(e.date)}"></div>` +
      `<div><label>Время</label>${done(`<input type="time" data-e="time" value="${esc(e.time)}">`)}</div></div>` +
      '<label>Что</label>' + text('what', 'Ужин, экскурсия, выезд', ' maxlength="200"') + '<label>Где</label>' + text('where', 'Лобби отеля, ресторан', ' maxlength="200"') +
      '<label>Ссылка на карту</label>' + text('link', 'https://', ' type="url" inputmode="url"') + '<label>Участники</label>' + people('tag', n => !!e.tag[n], '', 'tagAll') +
      '<label>Комментарий</label>' + done(`<textarea data-e="note" rows="3" maxlength="500" placeholder="Что взять, о чём договорились">${esc(e.note)}</textarea>`);
    // опрос — один на событие: второй раз сервер его не шлёт; у удалённого — никакого
    h += e.off ? '' : e.polled ? '<div class="check">📊 Опрос уже в чате</div>'
      : `<label class="check"><input type="checkbox" data-e="poll"${e.poll ? ' checked' : ''}${S.d.trip.chat ? '' : ' disabled'}>Создать опрос в чате</label>` +
        (S.d.trip.chat ? '' : '<div class="hint">У поездки нет чата: опрос некуда прислать</div>');
    h += '</div><div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveEv">Сохранить</button>';
    return h + CANCEL;
  }

  /* ---------- главная поездки ---------- */

  const plural = (n, one, few, many) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
  const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5); // дней от a до b (ISO)

  // Курсы, по которым считаются долги: заголовок — откуда они, ниже пересчёт. Курс всех пар — справочно: виден курс выбранной (rateOf)
  function ratesHtml() {
    const own = S.d.ownRates || [], title = (S.d.cbrDay ? 'Курс ЦБ РФ на ' + dmy_(S.d.cbrDay) : 'Курс') + (own.length ? ' · свой: ' + own.join(', ') : '');
    return S.d.trip.curs.length < 2 ? '' : `<h3 class="day">${esc(title)}</h3>` + convHtml();
  }

  // Быстрый пересчёт по этим же курсам одной строкой: сумма, её валюта → в какую; ниже курс пары на подложке, = итог и «Скопировать».
  // ✓ в поле — только пока оно активно: иначе строка не влезет. Выбор живёт, пока открыто приложение
  function convHtml() {
    const curs = S.d.trip.curs, v = S.conv;
    if (!curs.includes(v.from) || !curs.includes(v.to)) [v.from, v.to] = curs; // первый раз или валюты другой поездки
    const pick = (k, label) => `<select data-c="${k}" aria-label="${label}">${curs.map(c => `<option${c === v[k] ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
    return `<div class="card conv">${numInput('data-c="sum" aria-label="Сколько перевести"', v.sum, '0')}` +
      `${pick('from', 'Из какой валюты')}<span class="sep to">${TO}</span>${pick('to', 'В какую валюту')}` +
      `<span class="res"><span class="rate">${rateOf(v.from, v.to)}</span><span class="sep">=</span><output>${converted()}</output>${tool('copy', '', COPY, 'Скопировать')}</span></div>`;
  }
  const converted = () => fmt_(convert_((num_(S.conv.sum) || 0) * S.d.rates[S.conv.from], S.conv.to, S.d.rates));
  const TO = '<svg viewBox="0 0 28 12" aria-hidden="true"><path d="M1 6h25M21 1l5 5-5 5"/></svg>'; // длинная стрелка конвертера и «Истории возвратов»: в шрифтах такой нет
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
  const copyOut = v => { const t = v.replace(/\s/g, ''); copyText(t).then(() => toast('Скопировано: ' + t), () => toast('Не получилось скопировать', true)); };
  function conv(el) {
    const v = S.conv, k = el.dataset.c, was = v[k];
    if (k === 'sum') spaced(el);
    v[k] = el.value;
    if (v.from === v.to) v[k === 'from' ? 'to' : 'from'] = was; // выбрали ту же валюту — меняются местами
    $app.querySelectorAll('.conv select').forEach(s => (s.value = v[s.dataset.c]));
    $app.querySelector('.conv output').textContent = converted();
    $app.querySelector('.conv .rate').textContent = rateOf(v.from, v.to);
  }

  // Главная поездки: под названием — кто едет, день поездки, курсы и план на сегодня. Событие из него открывается здесь же (planHtml)
  function overHtml() {
    if (S.ev || (S.card && evOf(S.card))) return planHtml();
    const d = S.d, t = d.trip, iso = s => /^\d{4}-\d\d-\d\d$/.test(s || '');
    // кружок — страница человека, ＋ — новый человек сразу в поездке и в компании
    let h = head('Кто едет', bgTool() + tool('man', '', '＋', 'Добавить человека в поездку и в компанию')) + (d.people.length ? crowdHtml('card crowd', 'who') : '');
    if (iso(t.start) && iso(t.end)) {
      const all = gap(t.start, t.end) + 1, k = gap(t.start, d.today) + 1, days = n => plural(n, 'день', 'дня', 'дней');
      const pct = Math.round(100 * Math.min(k / all, 1)) + '%';
      h += '<div class="days"><div class="big">' + (k < 1 ? days(1 - k).replace(/^\d+/, '<b>$&</b>') + ' до поездки' : k > all ? 'Поездка закончилась' : `<b>${k}</b> день из ${all}`) + '</div>' +
        (k < 1 ? '' : `<div class="row"><div class="bar"><i style="width:${pct}"></i></div><b>${pct}</b></div>`) + '</div>';
    }
    h += ratesHtml();
    const today = planRows().filter(p => p.date === d.today && live(p));
    return h + (t.start <= d.today && d.today <= t.end ? dayHtml(d.today, today, tool('newEv', '', '＋', 'Добавить событие на сегодня')) : daysHtml(today)); // в поездке — и в пустой день
  }

  /* ---------- действия и запуск ---------- */

  // Что закроет «назад»: форма человека (обратно в форму поездки или на его страницу), форма поездки, страница человека, форма расхода (обратно на экран траты) или возврата,
  // экран траты или возврата, события, карточка события; иначе — раздел (ACT.back)
  // событие открывают и из «Сегодня» главной: там же его карточка и форма, «назад» — снова главная
  const planLike = () => !S.tab || S.tab === 'plan';
  const sub = () => (S.bg ? 'bg' : S.man ? 'man' : S.tf ? 'tf' : S.tv ? 'tv' : one() ? 'one' : S.tab === 'expense' && (S.edit || S.kind === 'return') ? 'f' : S.fill ? 'fill' : S.ret ? 'ret'
    : planLike() && S.ev ? 'ev' : planLike() && S.card && evOf(S.card) ? 'card' : '');
  // Экран (where) и его прокрутка, когда с него ушли (render): «назад» возвращает туда же (backY)
  const where = () => (S.view === 'trip' ? [S.at, S.tab, sub()] : [S.view, S.man && 'man', S.tf && 'tf', S.tv && 'tv', S.one, S.bg && 'bg']).join();
  const ys = {}, backY = () => scrollTo(0, ys[where()] || 0);
  let shown = '';

  const REC = { fill: ['expense', 'расход'], ret: ['return', 'возврат'], card: ['plan', 'событие'] }; // sub() → вид записи, как назвать в вопросе

  const ACT = {
    // на главную — без формы события, оставленной открытой в «Плане»; со страницы «Поездки» — в поездку на «Главной»
    // итог конвертера без пробелов («781,25», «2570700»): так его примет любое поле
    copy: () => copyOut(converted()),
    copyPay: () => copyOut($app.querySelector('.pay output').value), // ⧉ «К переводу» и «В другой валюте» — что на экране: блок там один
    copyWay: v => copyOut(v.replace(/[()-]/g, '')), // номер карты, телефона, счёта — одними цифрами: так его примет поле банка
    tab: t => {
      S.choose = false;
      if (t === 'trips') return ACT.home();
      if (S.view !== 'trip') return ACT.trip(S.at, t);
      Object.assign(S, { bg: false, tab: t, preview: false, fill: null, ret: '', card: null, pair: '', peer: '' }, t ? {} : { ev: null });
      render();
      scrollTo(0, 0);
    },
    trip: (id, tab = '') => { S.tab = tab; enter(id).catch(e => { toast(e.message || String(e), true); goHome().catch(fail); }); },
    home: () => goHome().catch(fail),
    // название на «Главной» — список поездок: сразу прошлый, свежий — с сервера
    choose: () => {
      S.choose = !S.choose;
      S.h = S.h || cached('home');
      render();
      if (S.choose) api('home').then(h => { setHome(h); if (S.choose) render(); }, e => { if (!S.h) { S.choose = false; render(); toast(e.message || String(e), true); } });
    },
    back: () => { if (sub()) return ACT.close(); if (S.tab) ACT.tab(''); else ACT.home(); backY(); }, // из раздела — на главную
    set: (v, k) => { S.f[k] = v; render(); },
    on: n => { S.f.off[n] = !S.f.off[n]; render(); },
    // «Все»: отмечены все — снять всех, иначе отметить всех
    onAll: () => { const ns = fnames(), off = ns.every(n => !S.f.off[n]); S.f.off = Object.fromEntries(ns.map(n => [n, off])); render(); },
    pay: n => { S.f.pay[n] = !S.f.pay[n]; render(); },
    payParts: v => { S.f.payParts = !!v; render(); },
    parts: v => { S.f.parts = !!v; render(); },
    fill: id => { S.fill = { id, s: {} }; render(); scrollTo(0, 0); },
    // только своя сумма вместо «?» — fillShare: двое, вписавшие разом, не затрут друг друга. Иначе — весь расход, как из формы (save)
    fillSave: () => run(async () => {
      const { o, cur, was, list } = fillOf(), shares = fillCheck().data, j = list.findIndex((s, k) => s !== was[k]);
      const own = list.every((s, k) => s === was[k] || k === j) && was[j].wait && list[j].amount != null && norm_(list[j].name) === norm_(S.d.me);
      setData(await (own ? api('fillShare', { id: o.id, amount: list[j].amount }) : api('save', { kind: 'expense', id: o.id, data: { date: o.date, what: o.what,
        amount: num_(o.amount), cur, note: o.note, payers: (parseShares_(o.payer) || []).map(s => Object.assign({}, s, { name: known(s.name) })), shares } })));
      if (S.fill) S.fill.s = {}; // пока шла запись, могли уйти в другой раздел
      return own ? 'Сумма записана' : 'Расход #' + o.id + ' сохранён';
    }),
    edit: () => (sub() === 'ret' ? open(S.ret, 'return') : open(String(S.fill.id), 'expense')),
    ret: id => { S.ret = id; render(); scrollTo(0, 0); },
    // 🗑 на экране траты, возврата и события — с вопросом. Строка остаётся в таблице (cancel: статус «Отменена» / «Отменено»), в «Истории»
    // и «Плане» — зачёркнутой; экран тот же, в шапке — ↩ и карандаш. Подсказки внизу нет: перемену видно по шапке
    del: () => {
      const s = sub(), [kind, what] = REC[s], id = { fill: S.fill && S.fill.id, ret: S.ret, card: S.card }[s];
      ask(`Удалить ${what}?`, `В ${s === 'card' ? 'плане' : 'истории'} останется зачёркнутым, его можно восстановить.`, true)
        .then(yes => yes && run(async () => { setData(await api('cancel', { kind, id })); }));
    },
    // ↩ у удалённой записи — с вопросом: снова в долгах (в плане). Те же поля и проверки, что у формы (formOf, evForm), только форму не показываем
    undel: () => {
      const s = sub(), [kind, what] = REC[s];
      ask(`Восстановить ${what}?`, s === 'card' ? 'Оно снова будет в плане и напоминаниях.' : 'Он снова будет отображаться в долгах.').then(yes => yes && run(async () => {
        const o = s === 'card' ? evOf(S.card) : s === 'ret' ? retOf() : fillOf().o, c = s === 'card' ? evCheck(evForm(o)) : check(formOf(o, kind), kind);
        if (!c.data) throw new Error(c.error || 'Не восстановить как есть');
        setData(await api(s === 'card' ? 'savePlan' : 'save', { kind, id: o.id, restore: true, data: c.data }));
      }));
    },
    save: () => run(save),
    close: () => {
      const s = sub(), back = S.back;
      // новую поездку открывают со страницы «Поездки» — на неё и возвращаемся, со свежим списком; правку — с экрана поездки, на него
      if ((s === 'tf' && !S.tv) || s === 'tv') ACT.home();
      else {
        if (s === 'tf') S.tf = null;
        if (s === 'bg') S.bg = false;
        else if (s === 'man') S.man = null;
        else if (s === 'one') S.one = '';
        else if (s === 'ev') S.ev = null; // у события из карточки — обратно в карточку
        else if (s === 'card') S.card = null;
        else if (s === 'fill') S.fill = null;
        else if (s === 'ret') S.ret = '';
        else { blank(); S.tab = back || 'expense'; }
        render();
      }
      backY();
    },
    // ✓ в строке долга: возврат на весь долг в валюте «К переводу», без формы и без вопроса, в долгах сразу, кто бы ни нажал. Ошибся —
    // открой возврат в «Истории возвратов»: 🗑 (ACT.del); отдал часть — там же правка
    paid: i => {
      const t = debts().my[i], d = S.d, g = giveCur(t.to), amount = convert_(t.amount, g, d.rates);
      run(async () => {
        setData(await api('save', { kind: 'return', data: { date: d.today, from: t.from, to: t.to, amount, cur: g } }));
        const left = debts().my.find(x => [x.from, x.to].includes(t.to)); // остаток — разве что от округления: его гасит eps в pairDebts_
        return 'Записано. ' + (left ? `Теперь ${left.from} → ${left.to}: ${money(convert_(left.amount, g, S.d.rates), g)}` : 'Долга больше нет');
      });
    },
    pair: k => { S.pair = S.pair === k ? '' : k; render(); },
    peer: n => { S.peer = S.peer === n ? '' : n; render(); },
    preview: day => { S.preview = S.preview !== (day || true) && (day || true); S.text = null; render(); },
    send: day => {
      if (day) S.text = document.querySelector('[data-x]').value; // уйдёт ровно то, что на экране
      if (S.text != null && !S.text.trim()) return toast('Текст пустой — отправлять нечего', true);
      run(async () => {
        // у долгов S.text — только если текст поправили, иначе сервер соберёт его сам
        await (day ? api('sendPlan', { text: S.text }) : api('sendDebts', { cur: S.cur, text: S.text }));
        S.preview = false;
        return 'Отправлено в чат';
      });
    },
    // план
    newEv: () => { S.ev = { id: 0, date: S.d.today, time: '', what: '', where: '', link: '', tag: {}, poll: false, polled: false, note: '' }; render(); scrollTo(0, 0); },
    ev: id => { S.card = id; render(); scrollTo(0, 0); },
    editEv: () => {
      S.ev = evForm(evOf(S.card));
      render();
      scrollTo(0, 0);
    },
    tag: n => { S.ev.tag[n] = !S.ev.tag[n]; render(); },
    tagAll: () => { const on = !names().every(n => S.ev.tag[n]); S.ev.tag = Object.fromEntries(names().map(n => [n, on])); render(); },
    past: () => { S.past = !S.past; render(); },
    hist: () => { S.hist = !S.hist; render(); },
    bin: () => { S.bin = !S.bin; render(); },
    log: () => { S.log = !S.log; render(); },
    saveEv: () => run(async () => {
      const id = S.ev.id, r = await api('savePlan', { id: id || undefined, data: evCheck().data });
      setData(r);
      S.ev = null;
      const msg = id ? 'Событие сохранено' : 'Событие записано';
      if (!r.warning) return msg;
      toast(msg + '. ' + r.warning, true); // событие сохранено, опрос — нет: красным, чтобы заметили
    }),
    // компания
    one: key => { S.one = key; render(); scrollTo(0, 0); },
    bg: () => { S.bg = true; render(); scrollTo(0, 0); }, // 🖼 у «Кто едет» и «Участников» — экран «Фон»
    pickBg: v => { bgSet(S.d.trip.id, v); render(); },
    // кружок в «Кто едет»: ключа у людей поездки нет — в компании ищем по нику, иначе по имени. Список компании — прошлый, нет там — свежий
    who: n => run(async () => {
      const p = S.d.people.find(x => x.name === n) || {}, nick = cleanNick_(p.nick);
      const find = () => S.h && ((nick && S.h.company.find(x => cleanNick_(x.nick) === nick)) || S.h.company.find(x => norm_(x.name) === norm_(n)));
      S.h = S.h || cached('home');
      if (!find()) setHome(await api('home'));
      if (!find()) throw new Error('«' + n + '» нет в компании: обнови страницу');
      S.one = find().key;
      render();
      scrollTo(0, 0);
    }),
    // trip — форма открыта в поездке: сервер вернёт и её, новый человек будет и в ней
    man: key => {
      const p = (S.h && S.h.company.find(x => x.key === key)) || { name: '', nick: '', sex: '', bday: '' };
      S.man = { key, trip: S.view === 'trip' && !S.tf ? S.d.trip.id : '', name: p.name, nick: p.nick && '@' + cleanNick_(p.nick), sex: p.sex, bday: p.bday,
        ways: (p.ways || []).map(w => Object.assign({}, w)) };
      render();
      scrollTo(0, 0);
    },
    sex: v => { S.man.sex = v; render(); },
    wayAdd: () => { S.man.ways.push({ cur: wayCurs()[0], bank: '', num: '' }); render(); },
    wayDel: i => { S.man.ways.splice(i, 1); render(); },
    // новый человек из формы поездки сразу в ней отмечен
    saveMan: () => run(async () => {
      const m = S.man, c = manCheck();
      if (!c.data) throw new Error(c.error || 'Впиши имя');
      const { load, ...r } = await api('savePerson', { key: m.key || undefined, trip: m.trip || undefined, data: c.data });
      setHome(r);
      if (load) setData(load);
      if (S.tf && !m.key) S.tf.pick[r.key] = true;
      Object.assign(S, { man: null, one: m.key && r.key }); // свой key после первой правки — уже строка «Компании»
      return m.key ? 'Сохранено' : '«' + m.name.trim() + '» — в ' + (m.trip ? 'поездке и в компании' : 'компании');
    }),
    // 🗑 у поездки, человека из «Кто едет» и из компании — с вопросом. Строки остаются: поездка — «Завершена», человек — «Не едет»
    // в поездке или «Удалён» в «Компании». Поездку и человека компании возвращает ↩ на их экране (открыть — из «Корзины» на «Поездках»), убранного из поездки — её правка
    delTrip: () => ask('Удалить поездку?', 'Она пропадёт у всех участников, её можно восстановить.', true).then(yes => yes && run(async () => {
      const id = S.d.trip.id;
      setHome(await api('delTrip', { trip: id }));
      if (String(S.at) === String(id)) S.at = ''; // меню вело бы в удалённую
      Object.assign(S, { view: 'home', tv: false, tf: null });
      scrollTo(0, 0);
    })),
    undelTrip: () => ask('Восстановить поездку?', 'Она снова появится у всех участников.').then(yes => yes && run(async () => {
      setHome(await api('delTrip', { trip: S.d.trip.id, restore: true }));
      S.d.trip.done = false; // экран тот же, в шапке снова 🗑
    })),
    leave: key => ask('Удалить из поездки?', one().name + ' останется в расходах и балансе. Вернуть можно в правке поездки.', true).then(yes => yes && run(async () => {
      setData(await api('leave', { key }));
      S.one = '';
    }).then(backY)),
    delMan: key => ask('Удалить из компании?', one().name + ' останется в поездках, где уже есть. Восстановить можно в корзине.', true).then(yes => yes && run(async () => {
      setHome(await api('delPerson', { key }));
      S.one = '';
    }).then(backY)),
    undelMan: key => {
      const p = S.h.company.find(x => x.key === key);
      ask('Вернуть в компанию?', p.name + ' снова будет в компании.').then(yes => yes && run(async () => { setHome(await api('delPerson', { key, restore: true })); }));
    },
    // поездка
    newTrip: () => tripForm(null),
    // карточка на «Поездках»: поездка — тем же load, что при входе, и её экран. Список, ещё идущий с сервера, экран уже не трогает
    aboutTrip: id => run(async () => { nav++; document.body.classList.remove('stale'); S.stale = false; setData(await api('load', { trip: id, bin: true })); S.tv = true; scrollTo(0, 0); }),
    editTrip: () => tripForm(S.d.trip),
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
      if (t.id) { setData(r); S.tf = null; return 'Поездка сохранена'; } // правят с экрана поездки — на него; ✕ — «Поездки» со свежим списком
      nav++; // список «Поездок», если ещё идёт, уже не нужен
      S.tab = 'plan';
      show(r);
      return 'Поездка «' + r.trip.name + '» создана';
    }),
    reload: () => location.reload(),
    done: () => document.activeElement.blur(),
  };

  function render() {
    const inTrip = S.view === 'trip' && !S.tf;
    if (inTrip && S.fill && !S.d.expenses.some(o => String(o.id) === String(S.fill.id))) S.fill = null; // пропал из таблицы
    if (inTrip && S.ret && !retOf()) S.ret = '';
    if (where() !== shown) { ys[shown] = scrollY; shown = where(); } // уходим с экрана: прокрутка ещё его
    // меню — в поездке и на странице «Поездки», если есть куда вернуться; числа — сколько ждёт меня: своя часть расхода, скольким отдать
    const menu = document.querySelector('nav'), n = S.d && String(S.d.trip.id) === String(S.at) ? { expense: mine().length, balance: debts().my.filter(x => x.from === S.d.me).length } : {};
    menu.hidden = !S.at || !!(S.tf || S.tv || S.man || one());
    menu.querySelectorAll('button').forEach(b => {
      b.classList.toggle('on', b.dataset.v === (S.view === 'trip' ? (sub() === 'f' && S.back) || S.tab : 'trips'));
      const c = b.querySelector('.badge');
      if (c) { c.textContent = n[b.dataset.v] || ''; c.hidden = !n[b.dataset.v]; }
    });
    $app.innerHTML = S.bg ? bgHtml() : S.man ? manHtml() : S.tf ? tripFormHtml() : S.tv ? tripHtml() : one() ? oneHtml(one()) : !inTrip ? homeHtml() : headHtml() + (sub() === 'fill' ? fillHtml() : sub() === 'ret' ? retHtml()
      : (S.tab === 'expense' && !sub() ? waitHtml() : '') + { '': overHtml, plan: planHtml, expense: formHtml, balance: balanceHtml }[S.tab]());
    if (S.stale) $app.querySelectorAll(STALE).forEach(b => (b.disabled = true));
    if (BB) BB[canBack() ? 'show' : 'hide']();
    refresh();
    fit();
    // идёт запись: бледнеет только нажатая кнопка, остальные ждут с прежним видом (.hold); меню снизу работает
    if (S.busy) $app.querySelectorAll('button:enabled').forEach(b => {
      b.disabled = true;
      b.classList.toggle('hold', b.dataset.act !== hit.act || b.dataset.v !== hit.v);
    });
  }

  // на «Главной» название открывает список других поездок (текущая — в заголовке): нажатие на поездку переключает, на название — закрывает
  function headHtml() {
    const t = S.d.trip, main = !(S.tab || sub()), name = (x, more = '') => `<b class="title">${esc(x.name)}${more}</b><div class="hint">${esc(range(x))}</div>`;
    if (!main) return '<div class="row head">' + BACK + `<div class="grow">${name(t)}</div></div>`;
    return `<div class="row head"><button class="grow" data-act="choose" aria-expanded="${S.choose}">` + name(t, CHEV) + '</button></div>' + (!S.choose ? ''
      : '<div class="card choose">' + (!S.h ? '<div class="hint">Загружаю поездки…</div>' : S.h.trips.filter(x => String(x.id) !== String(t.id))
        .map(x => `<div class="item tap" data-act="trip" data-v="${esc(x.id)}"><div class="grow">${name(x)}</div></div>`).join('') || '<div class="hint">Других поездок нет</div>') + '</div>');
  }
  const CHEV = '<svg class="chev" viewBox="0 0 12 8" aria-hidden="true"><path d="M1.5 1.5 6 6l4.5-4.5"/></svg>';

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
  // Поля форм события (data-e), поездки (data-t) и человека (data-m, способы перевода — data-way): без перерисовки
  function field(el) {
    if (el.dataset.way != null) { S.man.ways[el.dataset.way][el.dataset.wk] = el.value; refresh(); return true; }
    const o = el.dataset.e ? S.ev : el.dataset.t ? S.tf : el.dataset.m ? S.man : null;
    if (!o) return false;
    o[el.dataset.e || el.dataset.t || el.dataset.m] = el.type === 'checkbox' ? el.checked : el.value;
    el.dataset.t === 'am' ? render() : refresh(); // галочка плана на день показывает и прячет его время
    return true;
  }
  document.addEventListener('input', e => {
    const el = e.target, k = el.dataset.k, s = el.dataset.s, p = el.dataset.p;
    if (el.dataset.c != null) return conv(el);
    if (el.dataset.g != null) { S.gcs[el.dataset.g] = el.value; return render(); }
    if (el.dataset.x != null) { S.text = el.value; return fit(); }
    if (el.dataset.w != null) { // стёр то, чего и не было, — не правка
      spaced(el);
      S.fill.s[el.dataset.w] = el.value;
      if (!el.value.trim() && !el.defaultValue) delete S.fill.s[el.dataset.w];
      return refresh();
    }
    if (field(el) || (!k && s == null && p == null) || el.type === 'date') return;
    if (k === 'amount' || s != null || p != null) spaced(el);
    if (s != null) S.f.share[s] = el.value; else if (p != null) S.f.paid[p] = el.value; else S.f[k] = el.value;
    refresh();
  });
  // «Назад» есть везде, кроме главной поездки и страницы «Поездки»: BackButton, ‹ в браузере и свайп вправо
  const canBack = () => !!(S.view === 'trip' ? S.tab || sub() : S.tf || S.tv || S.man || one());
  // Свайп вправо — «назад»: экран едет за пальцем, слева кружок ‹ (#swipe); отпустил дальше 80px — назад. Начат на поле или пошёл вертикально — нет
  let sw = null;
  const swipeTo = x => { $app.style.transform = x ? `translateX(${x}px)` : ''; $sw.hidden = !x; $sw.style.opacity = Math.min(x / 80, 1); };
  document.addEventListener('touchstart', e => {
    const t = e.touches[0];
    sw = e.touches.length === 1 && canBack() && !S.busy && !e.target.closest('input, textarea, select') ? { x: t.clientX, y: t.clientY, dx: 0 } : null;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!sw) return;
    const t = e.touches[0], dx = t.clientX - sw.x, dy = Math.abs(t.clientY - sw.y);
    if (!sw.dx && dy > 10 && dy > dx) sw = null; // прокрутка
    else if (sw.dx || dx > 10) swipeTo((sw.dx = Math.max(1, Math.min(dx, 120))));
  }, { passive: true });
  const swEnd = e => { if (!sw) return; const go = e.type === 'touchend' && sw.dx >= 80; sw = null; swipeTo(0); if (go) ACT.back(); };
  document.addEventListener('touchend', swEnd);
  document.addEventListener('touchcancel', swEnd);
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
    Object.assign(S, { view: 'home', bg: false, tf: null, tv: false, man: null, one: '', h: old, stale: !!old });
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

  // Поездка на экран: сразу данные прошлого запуска с этого телефона (запись неактивна, сверху полоска), свежие — с сервера.
  // trip нет — поездку выберет сервер (идущая, иначе ближайшая), а пока на экране та, что была на «Главной» в прошлый раз
  async function enter(trip) {
    const key = 'trip-' + (trip || stored('at')), my = ++nav, fresh = api('load', { trip }), old = cached(key);
    document.body.classList.add('stale'); // полоска сверху, пока идут свежие
    if (old) { S.stale = true; show(old); }
    else if (S.view) { S.busy = true; render(); } // со страницы «Поездки» без кэша: до ответа кнопки не нажимаются
    let d;
    try {
      d = await fresh;
    } catch (e) {
      // сервер отказал (нет доступа, приложение обновилось) — прошлые данные не показываем. Нет связи или очередь — остаёмся на них
      const refused = !old || (e.server && !e.busy);
      if (refused) store(key, null);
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
    Object.assign(S, { view: 'trip', at: d.trip.id, choose: false, tf: null, tv: false, ev: null, card: null, past: false, hist: false, log: false, preview: false, fill: null, ret: '', pair: '', peer: '', gcs: {} });
    store('at', d.trip.id);
    blank();
    render();
    scrollTo(0, 0);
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
    // ссылка из чата t.me/<бот>?startapp=<ID поездки> (главная) или <ID>-<экран> — в эту поездку (в trip уходит только ID);
    // без неё — в идущую, иначе в ближайшую; поездок нет — на страницу «Поездки»
    const m = /^(.+?)(?:-(expense|balance|plan))?$/.exec((tg && tg.initDataUnsafe.start_param) || Q.get('tgWebAppStartParam') || '');
    S.tab = m && m[2] || '';
    await enter(m ? m[1] : '').catch(e => { if (m || e.message !== NO_TRIP) throw e; return goHome(); });
  }

  start().catch(fail);
})();
