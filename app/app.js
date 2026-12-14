// Страница поездок в Telegram: стартовый экран (поездки, компания, новая поездка) и поездка — план, расход, баланс, история.
// Таблицу читает и пишет Apps Script (apps-script/Api.js); доли и долги считает apps-script/Logic.js — тот же файл, что на сервере.
// Без ?api= страница работает на подделках из mock.js
(() => {
  'use strict';
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const BB = tg && tg.isVersionAtLeast('6.1') ? tg.BackButton : null; // нет её — «назад» стрелкой в шапке поездки
  const Q = new URLSearchParams(location.search), API = Q.get('api') || '';
  const V = 2; // API_VERSION в Api.js
  const NO_TRIP = 'Нет доступа к поездке';
  // view — '' (загрузка), 'home' или 'trip'; h — ответ home; d — ответ load; tab — экран поездки; kind — форма расхода ('expense') или возврата ('return');
  // f — поля формы; edit — ID исправляемой записи; back — куда вернуться из формы; cur — валюта баланса; ren — переименование {old, name};
  // preview — текст «кто кому» перед отправкой; ev — форма события; past — видны прошедшие дни плана; tf — форма поездки;
  // stale — на экране данные прошлого запуска, свежие ещё идут с сервера (enter, goHome)
  const S = { view: '', h: null, tab: 'plan', d: null, kind: 'expense', f: {}, edit: 0, back: '', cur: '', ren: null, preview: false,
    ev: null, past: false, tf: null, busy: false, stale: false };
  const $app = document.getElementById('app'), BOOT = $app.innerHTML;
  let nav = 0; // номер перехода: ответ сервера, пришедший после следующего перехода, экран не трогает

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const money = (v, cur) => fmt_(v) + ' ' + cur;
  const exact = (v, digits) => round_(v, digits) === v; // как в form_ (Api.js): точнее валюты сервер не примет
  const names = () => S.d.people.map(p => p.name);
  // Имя из записи → как в «Участниках», даже если в таблице поправили регистр; незнакомое → ''
  const known = n => names().find(x => norm_(x) === norm_(n == null ? '' : n)) || '';
  const year = () => (S.d ? S.d.today : new Date().toISOString()).slice(0, 4);
  const day = iso => (!/^\d{4}-\d\d-\d\d$/.test(iso || '') ? iso || '' : iso.slice(0, 4) === year() ? dmy_(iso).slice(0, 5) : dmy_(iso));
  const range = t => [t.start, t.end].filter(Boolean).map(day).join(' – ');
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
  const STALE = '[data-k=date], #save, [data-act=cancel], [data-act=cancelEv], [data-act=send], [data-act=renSave]';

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

  // Запрос с записью: кнопки гаснут до ответа, ошибка видна внизу. fn возвращает текст подсказки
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
  // С именем под кружком; act — кружок-переключатель
  const who = (name, act, v, on) => (act ? `<button class="who${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}" aria-pressed="${!!on}">` : '<span class="who">') +
    ava(name) + `<span class="nm">${esc(name)}</span>` + (act ? '</button>' : '</span>');
  const faces = list => `<div class="faces" role="img" aria-label="${esc(list.map(p => p.name).join(', '))}">` +
    list.slice(0, 7).map(p => ava(p.name)).join('') + (list.length > 7 ? `<span class="ava more">+${list.length - 7}</span>` : '') + '</div>';

  /* ---------- стартовый экран и форма поездки ---------- */

  function homeHtml() {
    const h = S.h;
    let out = '<h3 class="day">Поездки</h3>' + (h.trips.length ? h.trips.map(t => `<button class="card trip" data-act="trip" data-v="${esc(t.id)}">` +
      `<b class="title">${esc(t.name)}</b><div class="hint">${esc(range(t))}</div>${faces(t.people)}</button>`).join('')
      : '<div class="card hint">Поездок пока нет. ' + (h.canCreate ? 'Создай первую' : 'Попроси, чтобы тебя добавили в поездку, — она появится здесь') + '</div>');
    if (h.canCreate) out += '<button class="btn" data-act="newTrip">Создать поездку</button>';
    if (h.company.length) out += '<h3 class="day">Компания</h3><div class="card crowd">' + h.company.map(p => who(p.name)).join('') + '</div>';
    return out;
  }

  // Новая поездка (t нет) или правка: старые валюты остаются на местах, участники только добавляются
  function tripForm(t) {
    S.tf = t ? { id: t.id, name: t.name, start: t.start, end: t.end, tz: t.tz, curs: t.curs.slice(), old: t.curs.slice(), morning: hm(t.morning) }
      : { id: '', name: '', start: '', end: '', tz: Intl.DateTimeFormat().resolvedOptions().timeZone, curs: [], old: [], morning: '08:00' };
    Object.assign(S.tf, { cur: '', pick: {}, add: [], nn: '', nk: '' });
    render();
    scrollTo(0, 0);
  }

  // Компания, кого в поездке ещё нет. Страница не знает Telegram ID — сверяем по имени и нику
  function offer() {
    const t = S.tf, here = t.id ? S.d.people : [], nick = p => cleanNick_(p.nick);
    return S.h.company.filter(p => !here.some(x => norm_(x.name) === norm_(p.name) || (nick(x) && nick(x) === nick(p))));
  }

  function tripCheck() {
    const t = S.tf, iso = v => /^\d{4}-\d\d-\d\d$/.test(v);
    if (!t.name.trim() || !iso(t.start) || !iso(t.end)) return { error: '' };
    if (t.end < t.start) return { error: 'Конец — не раньше начала' };
    try { new Intl.DateTimeFormat('en-US', { timeZone: t.tz.trim() }); } catch (e) { return { error: 'Нет такого часового пояса: выбери из списка' }; }
    if (!t.curs.length) return { error: 'Добавь хотя бы одну валюту' };
    if (t.cur.trim() || t.nn.trim()) return { error: 'Нажми «Добавить» у ' + (t.cur.trim() ? 'валюты' : 'нового участника') };
    return { data: { name: t.name.trim(), start: t.start, end: t.end, tz: t.tz.trim(), curs: t.curs, morning: t.morning,
      people: Object.keys(t.pick).filter(k => t.pick[k]).map(key => ({ key })).concat(t.add) } };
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
      '<label>Валюты — первая основная</label>' + (t.curs.length ? '<div class="chips">' + t.curs.map(c => (t.old.includes(c)
        ? `<span class="chip">${esc(c)}</span>` : chip('curDel', c, esc(c) + ' ✕', false))).join('') + '</div>' : '') +
      '<div class="row add">' + text('cur', 'Код: VND, USD', ' maxlength="3" autocapitalize="characters"') + '<button class="btn small ghost" data-act="curAdd">Добавить</button></div>' +
      `<label>Утренний план в чат</label><input type="time" data-t="morning" value="${esc(t.morning)}">` +
      '<div class="hint" style="margin-top:6px">Пусто — без утреннего плана</div></div>';
    h += '<div class="card"><h3>Участники</h3>' + (t.id ? '<div class="crowd">' + S.d.people.map(p => who(p.name)).join('') + '</div>' : '<div class="hint">Ты будешь в поездке сам</div>');
    if (list.length) h += '<label>Из компании</label><div class="crowd">' + list.map(p => who(p.name, 'pick', p.key, t.pick[p.key])).join('') + '</div>';
    h += '<label>Новый участник</label>' + (t.add.length ? '<div class="chips" style="margin-bottom:8px">' + t.add.map((p, i) => chip('addDel', i, esc(p.name + (p.nick ? ' @' + p.nick : '')) + ' ✕', false)).join('') + '</div>' : '') +
      '<div class="two">' + text('nn', 'Имя', ' maxlength="30"') + text('nk', '@ник', ' autocapitalize="off" spellcheck="false"') + '</div>' +
      '<button class="btn small ghost add" data-act="addNew">Добавить</button><div class="hint" style="margin-top:6px">По нику бот узнает человека, когда тот откроет приложение</div></div>';
    return h + `<div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveTrip">${t.id ? 'Сохранить' : S.busy ? 'Создаю поездку…' : 'Создать поездку'}</button>`;
  }

  /* ---------- форма расхода ---------- */

  // Новый расход: сегодня, основная валюта, платил я, участвуют все (off — кого сняли: кто придёт в поездку позже, отмечен сам)
  function blank() {
    const d = S.d;
    Object.assign(S, { kind: 'expense', edit: 0, back: '' });
    S.f = { date: d.today, what: '', amount: '', cur: d.trip.curs[0], pay: { [d.me]: true }, paid: {}, payParts: false, off: {}, parts: false, share: {}, pct: {} };
  }

  // Форма → {data} для save, иначе {error} (пустой — просто не дозаполнено). Те же правила, что в form_ (Api.js)
  function check() {
    const f = S.f, d = S.d, cur = f.cur, all = names(), amount = num_(f.amount), digits = decimals_(cur);
    const whole = what => what + (digits ? ' — не больше двух знаков после запятой' : ' в ' + cur + ' — без дробной части');
    if (!f.date || !d.trip.curs.includes(cur) || !(amount > 0)) return { error: '' };
    if (!exact(amount, digits)) return { error: whole('Сумма') };
    if (S.kind === 'return') {
      if (!all.includes(f.from) || !all.includes(f.to)) return { error: '' };
      return f.from === f.to ? { error: 'Кто отдал и кому — разные люди' } : { data: { date: f.date, from: f.from, to: f.to, amount, cur } };
    }
    // своя сумма (или процент); пустое поле — поровну из остатка. Плательщики — так же, только суммы
    const parts = (who, vals, pct) => who.map(name => {
      const v = vals ? String(vals[name] || '').trim() : '';
      return !v ? { name } : pct && pct[name] ? { name, pct: num_(v) } : { name, amount: num_(v) };
    });
    const payers = all.filter(n => f.pay[n]), pays = parts(payers, payers.length > 1 && f.payParts ? f.paid : null);
    if (!payers.length) return { error: 'Отметь, кто платил' };
    const badPay = pays.find(s => s.amount != null && !exact(s.amount, digits));
    if (badPay) return { error: whole('Платил ' + badPay.name + ': сумма') };
    const paid = splitExpense_(amount, pays, cur, 'Суммы плательщиков');
    if (paid.error) return { error: paid.error };
    const shares = parts(all.filter(n => !f.off[n]), f.parts ? f.share : null, f.pct);
    const bad = shares.find(s => s.pct != null ? !exact(s.pct, 2) : s.amount != null && !exact(s.amount, digits));
    if (bad) return { error: bad.pct != null ? bad.name + ': процент — не больше двух знаков после запятой' : whole(bad.name + ': сумма') };
    const split = splitExpense_(amount, shares, cur);
    return split.error ? { error: split.error } : { parts: split.parts, data: { date: f.date, what: f.what, amount, cur, payers: pays, shares } };
  }

  const chip = (act, v, label, on, k) => `<button class="chip${on ? ' on' : ''}" data-act="${act}" data-v="${esc(v)}"${k ? ` data-k="${k}"` : ''}>${label}</button>`;
  // ✓ справа в поле: прячет клавиатуру, у цифровой клавиатуры iPhone своей «Готово» нет. В неактивном поле ничего не делает
  const done = input => `<span class="inp">${input}<button class="done" data-act="done" tabindex="-1" aria-label="Готово">✓</button></span>`;
  const numInput = (attr, v, ph) => done(`<input ${attr} inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${esc(v)}" placeholder="${ph}">`);
  const people = (act, on, k) => '<div class="chips">' + names().map(n => chip(act, n, esc(n), on(n), k)).join('') + '</div>';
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
        '<label>Кто платил</label>' + people('pay', n => !!f.pay[n]);
      // двое и больше: поровну или у каждого своя сумма; пустое поле — остаток
      if (pay.length > 1) {
        h += '<div class="chips wide mode">' + chip('payParts', '', 'Поровну', !f.payParts) + chip('payParts', '1', 'Суммы', f.payParts) + '</div>';
        if (f.payParts) h += pay.map(n => `<div class="row share"><span class="grow">${esc(n)}</span>` + numInput(`data-p="${esc(n)}"`, f.paid[n] || '', 'остаток') + `<span class="chip">${esc(f.cur)}</span></div>`).join('');
      }
      h += '<label>Кто участвовал</label>' + people('on', n => !f.off[n]) +
        '<div class="chips wide mode">' + chip('parts', '', 'Поровну', !f.parts) + chip('parts', '1', 'Доли', f.parts) + '</div>';
      // своя сумма или процент; пустое поле — часть из остатка поровну
      if (f.parts) {
        h += names().filter(n => !f.off[n]).map(n => `<div class="row share"><span class="grow">${esc(n)}</span>` +
          numInput(`data-s="${esc(n)}"`, f.share[n] || '', 'поровну') + chip('pct', n, f.pct[n] ? '%' : esc(f.cur), !!f.pct[n]) + '</div>').join('');
      }
    }
    h += '</div><div id="calc" class="calc"></div><button id="save" class="btn" data-act="save">Сохранить</button>';
    if (S.edit) h += '<button class="btn danger" data-act="cancel">Отменить</button>';
    return h;
  }

  // Ввод в поле не перерисовывает форму (иначе слетит курсор) — только разбивку и кнопку
  function refresh() {
    const calc = document.getElementById('calc'), save = document.getElementById('save');
    if (!save) return;
    const c = S.tf ? tripCheck() : S.tab === 'plan' && S.ev ? evCheck() : check();
    save.disabled = S.busy || S.stale || !c.data;
    calc.className = 'calc' + (c.error ? ' err' : ' hint');
    calc.innerHTML = c.error ? esc(c.error) : c.parts ? Object.keys(c.parts).map(n =>
      `<div class="row"><span>${esc(n)}</span><span class="sum">${esc(money(c.parts[n], S.f.cur))}</span></div>`).join('') : '';
  }

  // Ответ сервера после записи — на экран; печатают в поле — не перерисовываем, иначе закроется клавиатура
  function settle() {
    if (document.activeElement.tagName !== 'INPUT') return render();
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
    const was = S.edit, kind = S.kind, back = S.back, r = await api('save', { kind, id: was || undefined, data: check().data });
    setData(r);
    blank();
    if (back) S.tab = back;
    scrollTo(0, 0);
    return (kind === 'return' ? 'Возврат #' : 'Расход #') + r.id + (was ? ' сохранён' : ' записан');
  }

  // Запись из «Истории» → поля формы
  function open(id, kind) {
    const o = S.d[kind === 'return' ? 'returns' : 'expenses'].find(x => String(x.id) === id), all = names();
    const f = { date: o.date, amount: fmt_(num_(o.amount)), cur: String(o.cur).trim().toUpperCase(), from: known(o.from), to: known(o.to) };
    if (kind === 'expense') {
      const share = {}, pct = {}, off = Object.fromEntries(all.map(n => [n, true])), pay = {}, paid = {};
      (parseShares_(o.shares) || []).forEach(s => {
        const n = known(s.name);
        if (!n) return; // незнакомое имя (его видно в «Баланс» → «Не посчитано») — сохранение его уберёт
        delete off[n];
        if (s.amount != null) share[n] = fmt_(s.amount);
        if (s.pct != null) { share[n] = fmt_(s.pct); pct[n] = true; }
      });
      // у плательщиков процентов в форме нет: вписанный руками процент станет остатком
      (parseShares_(o.payer) || []).forEach(s => {
        const n = known(s.name);
        if (!n) return;
        pay[n] = true;
        if (s.amount != null) paid[n] = fmt_(s.amount);
      });
      Object.assign(f, { what: o.what, pay, paid, payParts: Object.keys(paid).length > 0, off, share, pct, parts: Object.keys(share).length > 0 });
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
    return n.length > 1 ? 'платили: ' + n.slice(0, -1).join(', ') + ' и ' + n[n.length - 1] : 'платил: ' + n[0];
  }

  function histHtml() {
    const d = S.d, rows = d.expenses.map(o => Object.assign({ kind: 'expense' }, o)).concat(d.returns.map(o => Object.assign({ kind: 'return' }, o)))
      .sort((a, b) => String(b.date + b.edited).localeCompare(a.date + a.edited));
    if (!rows.length) return '<div class="card hint">Записей пока нет</div>';
    let h = '', last = null;
    rows.forEach(o => {
      if (o.date !== last) h += (last === null ? '' : '</div>') + `<h3 class="day">${esc(day(o.date))}</h3><div class="card">`;
      last = o.date;
      const exp = o.kind === 'expense', on = o.status !== 'Отменена';
      const sub = ['#' + o.id, exp ? paidBy(o) : 'возврат', o.by && 'записал: ' + o.by,
        o.editedBy && o.editedBy !== o.by && 'изменил: ' + o.editedBy + (o.edited ? ', ' + day(o.edited.slice(0, 10)) + ' ' + o.edited.slice(11) : ''),
        on ? '' : 'отменена'].filter(Boolean).join(' · ');
      h += `<div class="item${on ? ' tap' : ' off'}"${on ? ` data-act="open" data-v="${esc(o.id)}" data-k="${o.kind}"` : ''}>` +
        `<div class="grow"><div class="t">${esc(exp ? o.what || 'Без названия' : o.from + ' → ' + o.to)}</div><div class="hint">${esc(sub)}</div></div>` +
        `<div class="sum">${esc(money(num_(o.amount), o.cur))}</div></div>`;
    });
    return h + '</div>';
  }

  /* ---------- баланс ---------- */

  function debts() {
    const d = S.d, b = balances_(d.expenses, d.returns, names());
    return Object.assign(b, { moves: transfers_(b.balances, d.rates, d.trip.curs) });
  }

  function balanceHtml() {
    const d = S.d, c = S.cur, b = debts(), cv = v => convert_(v, c, d.rates);
    let h = '<div class="chips wide seg">' + d.trip.curs.map(x => chip('cur', x, esc(x), x === c)).join('') + '</div>';
    h += '<div class="card"><h3>Кто кому переводит</h3>' + (b.moves.length ? b.moves.map((t, i) => '<div class="item">' +
      `<div class="grow">${esc(t.from)} → ${esc(t.to)}</div><div class="sum">${esc(money(cv(t.amount), c))}</div>` +
      `<button class="btn small ghost" data-act="paid" data-v="${i}">Отдал</button></div>`).join('') : '<div class="hint">Все в расчёте</div>');
    // текст — как уйдёт в чат, только без упоминаний: окно Telegram showConfirm длинный текст не принимает
    h += S.preview ? `<div class="preview">${esc(debtText_(b.moves, d.people, c, d.rates, false))}</div>` +
      '<div class="row"><button class="btn small" data-act="send">Отправить</button><button class="btn small ghost" data-act="preview">Отмена</button></div>'
      : '<button class="btn small ghost send" data-act="preview">Отправить в чат</button>';
    h += '</div><div class="card"><h3>По людям</h3>' + names().map(n => {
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
        '<div class="hint">' + ['заплатил ' + fmt_(cv(b.paid[n])), 'потратил ' + fmt_(cv(b.spent[n])), back && (back > 0 ? 'отдал ' : 'получил ') + fmt_(Math.abs(back))]
          .filter(Boolean).map(s => `<span class="nw">${esc(s)}</span>`).join(' · ') + '</div></div></div>'; // число не рвётся на две строки
    }).join('') + '<div class="hint" style="margin-top:6px">Плюс — ему должны. Нажми на имя, чтобы переименовать</div></div>';
    if (d.problems.length) {
      h += '<div class="card"><h3>Не посчитано</h3>' + d.problems.map(p => `<div class="item err">${esc(p)}</div>`).join('') +
        '<div class="hint" style="margin-top:6px">Поправь эти строки в таблице поездки</div></div>';
    }
    return h;
  }

  /* ---------- план ---------- */

  const dayTitle = iso => {
    const t = S.d.today;
    return (iso === t ? 'Сегодня' : iso === shiftIso_(t, 1) ? 'Завтра' : ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][new Date(iso + 'T00:00:00Z').getUTCDay()]) + ', ' + day(iso);
  };

  function evItem(p) {
    // ссылку вписывают в таблицу люди: только http(s), иначе javascript: сработал бы по нажатию
    const link = /^https?:\/\//i.test(p.link) ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">Ссылка</a>` : esc(p.link);
    const sub = [esc(p.where), link, p.tag.length ? '👥 ' + esc(p.tag.join(', ')) : ''].filter(Boolean).join(' · ');
    const votes = [p.going.length && `Идут (${p.going.length}): ${p.going.join(', ')}`, p.notGoing.length && `Не идут (${p.notGoing.length}): ${p.notGoing.join(', ')}`]
      .filter(Boolean).join(' · ');
    return `<div class="item tap" data-act="ev" data-v="${esc(p.id)}"><div class="time">${esc(p.time)}</div><div class="grow">${esc(p.what)}` +
      (p.poll ? ' <span class="poll" title="Опрос в чате">📊</span>' : '') + (sub ? `<div class="hint">${sub}</div>` : '') + (votes ? `<div class="hint">${esc(votes)}</div>` : '') + '</div></div>';
  }

  function daysHtml(rows) {
    let h = '', last = null;
    rows.forEach(p => {
      if (p.date !== last) h += (last === null ? '' : '</div>') + `<h3 class="day">${esc(dayTitle(p.date))}</h3><div class="card">`;
      last = p.date;
      h += evItem(p);
    });
    return h + '</div>';
  }

  // Чата нет — ссылка, по которой бот добавится в выбранную группу и запомнит её (/start trip<ID>, Bot.js)
  const bindHtml = () => (S.d.trip.chat || !S.d.bot ? '' : '<div class="card"><h3>Привязать чат</h3><div class="hint">Выбери группу поездки: бот добавится в неё ' +
    'и запомнит чат. Туда будут приходить план дня, напоминания и опросы</div>' +
    `<a class="btn small bind" href="https://t.me/${esc(encodeURIComponent(S.d.bot))}?startgroup=trip${esc(encodeURIComponent(S.d.trip.id))}" target="_blank" rel="noopener">Выбрать группу</a></div>`);

  function planHtml() {
    if (S.ev) return evHtml();
    // без времени — в начале дня, как в утреннем плане
    const t = S.d.today, rows = S.d.plan.filter(p => /^\d{4}-\d\d-\d\d$/.test(p.date))
      .sort((a, b) => a.date.localeCompare(b.date) || (minutes_(a.time) ?? -1) - (minutes_(b.time) ?? -1));
    const next = rows.filter(p => p.date >= t), past = rows.filter(p => p.date < t);
    let h = bindHtml() + '<button class="btn ghost mb" data-act="newEv">+ Событие</button>' +
      (next.length ? daysHtml(next) : '<div class="card hint">С сегодняшнего дня в плане пусто</div>');
    if (past.length) h += `<button class="btn ghost" data-act="past">${S.past ? 'Скрыть прошедшие дни' : 'Прошедшие дни: ' + past.length}</button>` + (S.past ? daysHtml(past) : '');
    return h;
  }

  function evCheck() {
    const e = S.ev, link = e.link.trim();
    if (!/^\d{4}-\d\d-\d\d$/.test(e.date) || !e.what.trim()) return { error: '' };
    if (e.time && minutes_(e.time) === null) return { error: 'Время — как 9:30' };
    if (link && !/^https?:\/\/\S+$/i.test(link)) return { error: 'Ссылка — начинается с http:// или https://' };
    return { data: { date: e.date, time: e.time, what: e.what.trim(), where: e.where.trim(), link, tag: names().filter(n => e.tag[n]), poll: !!e.poll } };
  }

  function evHtml() {
    const e = S.ev, text = (k, ph, more) => done(`<input data-e="${k}" autocomplete="off" enterkeyhint="done" value="${esc(e[k])}" placeholder="${ph}"${more}>`);
    let h = `<div class="row head"><h2 class="grow">${e.id ? 'Событие' : 'Новое событие'}</h2><button class="btn small ghost" data-act="close">Закрыть</button></div>` +
      `<div class="card"><div class="two"><div><label>Дата</label><input type="date" data-e="date" value="${esc(e.date)}"></div>` +
      `<div><label>Время</label><input type="time" data-e="time" value="${esc(e.time)}"></div></div>` +
      '<label>Что</label>' + text('what', 'Ужин, экскурсия, выезд', ' maxlength="200"') + '<label>Где</label>' + text('where', 'Адрес или место', ' maxlength="200"') +
      '<label>Ссылка</label>' + text('link', 'https://', ' type="url" inputmode="url"') + '<label>Кого тегнуть</label>' + people('tag', n => !!e.tag[n]);
    // опрос — один на событие: второй раз сервер его не шлёт
    h += e.polled ? '<div class="check">📊 Опрос уже в чате</div>'
      : `<label class="check"><input type="checkbox" data-e="poll"${e.poll ? ' checked' : ''}${S.d.trip.chat ? '' : ' disabled'}>Спросить в чате, кто пойдёт</label>` +
        (S.d.trip.chat ? '' : '<div class="hint">У поездки нет чата: опрос некуда прислать</div>');
    h += '</div><div id="calc" class="calc"></div><button id="save" class="btn" data-act="saveEv">Сохранить</button>';
    return h + (e.id ? '<button class="btn danger" data-act="cancelEv">Отменить событие</button>' : '');
  }

  /* ---------- действия и запуск ---------- */

  // Что закроет «назад»: форма поездки, события, открытая запись или возврат; иначе — на стартовый экран
  const sub = () => (S.tf ? 'tf' : S.tab === 'plan' && S.ev ? 'ev' : S.tab === 'expense' && (S.edit || S.kind === 'return') ? 'f' : '');

  const ACT = {
    tab: t => { Object.assign(S, { tab: t, ren: null, preview: false }); render(); scrollTo(0, 0); },
    trip: id => { S.tab = 'plan'; enter(id).catch(e => { toast(e.message || String(e), true); goHome().catch(fail); }); },
    home: () => goHome().catch(fail),
    back: () => (sub() ? ACT.close() : ACT.home()),
    // в возврате из «Отдал» другая валюта — сразу долг в ней по текущему курсу
    set: (v, k) => { S.f[k] = v; if (k === 'cur' && S.f.debt) S.f.amount = fmt_(convert_(S.f.debt, v, S.d.rates)); render(); },
    on: n => { S.f.off[n] = !S.f.off[n]; render(); },
    pay: n => { S.f.pay[n] = !S.f.pay[n]; render(); },
    payParts: v => { S.f.payParts = !!v; render(); },
    parts: v => { S.f.parts = !!v; render(); },
    pct: n => { S.f.pct[n] = !S.f.pct[n]; render(); },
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
      if (s === 'tf') S.tf = null;
      else if (s === 'ev') S.ev = null;
      else { blank(); S.tab = back || 'expense'; }
      render();
    },
    // «Отдал»: возврат на весь долг в валюте баланса; debt — долг в основной валюте, чтобы пересчитать при смене валюты
    paid: i => {
      const t = debts().moves[i], d = S.d;
      Object.assign(S, { tab: 'expense', kind: 'return', edit: 0, back: 'balance',
        f: { date: d.today, from: t.from, to: t.to, cur: S.cur, debt: t.amount, amount: fmt_(convert_(t.amount, S.cur, d.rates)) } });
      render();
      scrollTo(0, 0);
    },
    cur: c => { S.cur = c; render(); },
    preview: () => { S.preview = !S.preview; render(); },
    send: () => run(async () => {
      await api('sendDebts', { cur: S.cur });
      S.preview = false;
      return 'Отправлено в чат';
    }),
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
    newEv: () => { S.ev = { id: 0, date: S.d.today, time: '', what: '', where: '', link: '', tag: {}, poll: false, polled: false }; render(); scrollTo(0, 0); },
    ev: id => {
      const p = S.d.plan.find(x => String(x.id) === id);
      S.ev = { id: p.id, date: p.date, time: hm(p.time), what: String(p.what), where: String(p.where), link: String(p.link),
        tag: Object.fromEntries(p.tag.map(known).filter(Boolean).map(n => [n, true])), poll: false, polled: p.poll };
      render();
      scrollTo(0, 0);
    },
    tag: n => { S.ev.tag[n] = !S.ev.tag[n]; render(); },
    past: () => { S.past = !S.past; render(); },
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
      S.ev = null;
      return 'Событие отменено';
    })),
    // поездка
    newTrip: () => tripForm(null),
    editTrip: () => run(async () => { if (!S.h) setHome(await api('home')); tripForm(S.d.trip); }), // компания — из ответа home
    pick: k => { S.tf.pick[k] = !S.tf.pick[k]; render(); },
    curAdd: () => {
      const t = S.tf, c = t.cur.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(c)) return toast('Код валюты — три латинские буквы, например USD', true);
      if (!t.curs.includes(c)) t.curs.push(c);
      t.cur = '';
      render();
    },
    curDel: c => { S.tf.curs = S.tf.curs.filter(x => x !== c); render(); },
    // те же правила, что у сервера (freeName_, ник в saveTrip): ошибка видна сразу, а не после долгого создания
    addNew: () => {
      const t = S.tf, name = t.nn.trim(), nick = cleanNick_(t.nk);
      if (!name || name.length > 30 || /[:;,]/.test(name)) return toast('Имя — до 30 знаков, без «:», «;» и «,»', true);
      if (nick && !/^[a-z0-9_]{5,32}$/.test(nick)) return toast('Ник — от 5 до 32 латинских букв, цифр и «_»', true);
      const taken = (t.id ? names() : []).concat(t.add.map(p => p.name)).find(n => norm_(n) === norm_(name));
      if (taken) return toast('Имя «' + taken + '» уже занято', true);
      t.add.push({ name, nick });
      t.nn = t.nk = '';
      render();
    },
    addDel: i => { S.tf.add.splice(Number(i), 1); render(); },
    saveTrip: () => run(async () => {
      const t = S.tf, r = await api('saveTrip', { trip: t.id || undefined, data: tripCheck().data });
      nav++; // список стартового экрана, если ещё идёт, уже не нужен
      if (!t.id) S.tab = 'plan';
      show(r);
      scrollTo(0, 0);
      return t.id ? 'Поездка сохранена' : 'Поездка «' + r.trip.name + '» создана';
    }),
    reload: () => location.reload(),
    done: () => document.activeElement.blur(),
  };

  function render() {
    const inTrip = S.view === 'trip' && !S.tf;
    document.querySelector('nav').hidden = !inTrip;
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === S.tab));
    $app.innerHTML = S.tf ? tripFormHtml() : !inTrip ? homeHtml() : headHtml() + { plan: planHtml, expense: formHtml, balance: balanceHtml, history: histHtml }[S.tab]();
    if (S.busy) $app.querySelectorAll('button').forEach(b => (b.disabled = true));
    else if (S.stale) $app.querySelectorAll(STALE).forEach(b => (b.disabled = true));
    if (BB) BB[S.view === 'trip' || S.tf ? 'show' : 'hide']();
    refresh();
  }

  function headHtml() {
    const t = S.d.trip;
    return '<div class="row head">' + (BB ? '' : '<button class="back" data-act="back" aria-label="Назад">‹</button>') +
      `<div class="grow"><b class="title">${esc(t.name)}</b><div class="hint">${esc(range(t))}</div></div>` +
      '<button class="btn small ghost" data-act="editTrip" aria-label="Изменить поездку">✏️</button></div>';
  }

  document.addEventListener('click', e => {
    // ссылка внутри строки плана не открывает форму события; t.me в Telegram — его методом, иначе он закроет приложение
    const a = e.target.closest('a');
    if (a) { if (tg && a.href.startsWith('https://t.me/')) { e.preventDefault(); tg.openTelegramLink(a.href); } return; }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled || (S.busy && b.dataset.act !== 'tab')) return;
    ACT[b.dataset.act](b.dataset.v, b.dataset.k);
  });
  // Поля форм события (data-e) и поездки (data-t): без перерисовки
  function field(el) {
    const o = el.dataset.e ? S.ev : el.dataset.t ? S.tf : null;
    if (!o) return false;
    o[el.dataset.e || el.dataset.t] = el.type === 'checkbox' ? el.checked : el.value;
    refresh();
    return true;
  }
  document.addEventListener('input', e => {
    const el = e.target, k = el.dataset.k, s = el.dataset.s, p = el.dataset.p;
    if (el.dataset.r != null) { S.ren.name = el.value; return; }
    if (field(el) || (!k && s == null && p == null) || el.type === 'date') return;
    if (k === 'amount' || s != null || p != null) spaced(el);
    if (s != null) S.f.share[s] = el.value; else if (p != null) S.f.paid[p] = el.value; else S.f[k] = el.value;
    refresh();
  });
  // У цифровой клавиатуры iPhone нет «Готово», а Telegram не показывает над клавиатурой полосу с ним: клавиатура прячется
  // нажатием мимо полей и кнопок (кнопки и так перерисовывают форму, поле пропадает) и клавишей ввода на текстовой
  document.addEventListener('pointerdown', e => {
    const a = document.activeElement;
    if (a && a.tagName === 'INPUT' && !e.target.closest('input, button')) a.blur();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });
  // клавиатура открылась — Telegram сделал окно приложения ниже: поле, где печатаешь, — на середину экрана, а не к самой клавиатуре
  addEventListener('resize', () => {
    const a = document.activeElement;
    if (a.tagName === 'INPUT' && !/date|time|checkbox/.test(a.type)) a.scrollIntoView({ block: 'center' });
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

  // Стартовый экран: сразу прошлый список (этого запуска или с телефона), свежий — с сервера
  async function goHome() {
    const my = ++nav, old = S.h || cached('home');
    Object.assign(S, { view: 'home', tf: null, h: old, stale: !!old });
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
    else if (S.view) { S.busy = true; render(); } // со стартового экрана без кэша: кнопки гаснут до ответа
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
    if (!d.trip.curs.includes(S.cur)) S.cur = d.trip.curs[0];
    Object.assign(S, { view: 'trip', tf: null, ev: null, past: false, ren: null, preview: false });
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
    // ссылка из чата t.me/<бот>?startapp=<ID поездки> или <ID>-<экран> — сразу в поездку (в trip уходит только ID); без неё — стартовый экран
    const m = /^(.+?)(?:-(expense|balance|plan|history))?$/.exec((tg && tg.initDataUnsafe.start_param) || Q.get('tgWebAppStartParam') || '');
    if (!m) return goHome();
    if (m[2]) S.tab = m[2];
    await enter(m[1]);
  }

  start().catch(fail);
})();
