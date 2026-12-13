// Страница поездки в Telegram: расход, баланс, план, история.
// Таблицу читает и пишет Apps Script (apps-script/Api.js); доли и долги считает apps-script/Logic.js — тот же файл, что на сервере.
// Без ?api= страница работает на подделках из mock.js
(() => {
  'use strict';
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const Q = new URLSearchParams(location.search), API = Q.get('api') || '';
  const V = 1; // API_VERSION в Api.js
  const NO_TRIP = 'Нет доступа к поездке'; // так сервер отвечает и тому, у кого поездок нет совсем
  // d — ответ load; tab — экран; kind — форма расхода ('expense') или возврата ('return'); f — поля формы; edit — ID исправляемой записи;
  // back — куда вернуться из формы; cur — валюта баланса; ren — переименование {old, name}; preview — текст «кто кому» перед отправкой;
  // stale — на экране данные прошлого запуска, свежие ещё идут с сервера (enter)
  const S = { tab: 'expense', d: null, kind: 'expense', f: {}, edit: 0, back: '', cur: '', ren: null, preview: false, busy: false, stale: false };
  const $app = document.getElementById('app');

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // «1 234,5» → 1234.5; пусто → 0; не число → NaN
  const num = v => Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.'));
  const money = (v, cur) => fmt_(v) + ' ' + cur;
  const exact = (v, digits) => round_(v, digits) === v; // как в form_ (Api.js): точнее валюты сервер не примет
  const names = () => S.d.people.map(p => p.name);
  const day = iso => (!/^\d{4}-\d\d-\d\d$/.test(iso || '') ? iso || '' : iso.slice(0, 4) === S.d.today.slice(0, 4) ? dmy_(iso).slice(0, 5) : dmy_(iso));
  const loadScript = src => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error('Нет ' + src));
    document.head.append(s);
  });

  /* ---------- сервер ---------- */

  // Последний ответ load на этом телефоне — по поездке и человеку: с ним приложение открывается сразу.
  // Там же последняя открытая поездка. Только с настоящим сервером; в ключе версия API и Telegram ID
  const KEY = API ? 'travel-' + V + '-' + (tg?.initDataUnsafe?.user?.id ?? '') + ':' : '';
  const stored = k => { try { return KEY ? localStorage.getItem(KEY + k) : null; } catch (e) { return null; } };
  const store = (k, v) => { try { if (KEY) v == null ? localStorage.removeItem(KEY + k) : localStorage.setItem(KEY + k, v); } catch (e) { /* хранилище закрыто или полно — без кэша */ } };
  const cached = trip => { try { return trip ? JSON.parse(stored('trip-' + trip)) : null; } catch (e) { return null; } };
  const keep = d => { store('trip-' + d.trip.id, JSON.stringify(d)); store('last', d.trip.id); };
  // Пока данные прошлого запуска: дата и всё, что пишет в таблицу, неактивны — их «Сегодня» могло быть вчерашним
  const STALE = '[data-k=date], #save, [data-act=cancel], [data-act=send], [data-act=renSave], [data-act=trip]';

  const pause = i => new Promise(ok => setTimeout(ok, 1000 * 2 ** i));
  // Ответ сервера {ok, result} или {ok: false, error, busy?}; тестовый режим отвечает так же
  async function api(action, data) {
    const req = Object.assign({ action, v: V, trip: S.d ? S.d.trip.id : undefined }, data), read = action === 'load';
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

  /* ---------- форма ---------- */

  // Новый расход: сегодня, основная валюта, платил я, участвуют все (off — кого сняли: кто придёт в поездку позже, отмечен сам)
  function blank() {
    const d = S.d;
    Object.assign(S, { kind: 'expense', edit: 0, back: '' });
    S.f = { date: d.today, what: '', amount: '', cur: d.trip.curs[0], payer: d.me, off: {}, parts: false, share: {}, pct: {} };
  }

  // Форма → {data} для save, иначе {error} (пустой — просто не дозаполнено). Те же правила, что в form_ (Api.js)
  function check() {
    const f = S.f, d = S.d, cur = f.cur, all = names(), amount = num(f.amount), digits = decimals_(cur);
    const whole = what => what + (digits ? ' — не больше двух знаков после запятой' : ' в ' + cur + ' — без дробной части');
    if (!f.date || !d.trip.curs.includes(cur) || !(amount > 0)) return { error: '' };
    if (!exact(amount, digits)) return { error: whole('Сумма') };
    if (S.kind === 'return') {
      if (!all.includes(f.from) || !all.includes(f.to)) return { error: '' };
      return f.from === f.to ? { error: 'Кто отдал и кому — разные люди' } : { data: { date: f.date, from: f.from, to: f.to, amount, cur } };
    }
    if (!all.includes(f.payer)) return { error: '' };
    const shares = all.filter(n => !f.off[n]).map(name => {
      const v = f.parts ? String(f.share[name] || '').trim() : '';
      return !v ? { name } : f.pct[name] ? { name, pct: num(v) } : { name, amount: num(v) };
    });
    const bad = shares.find(s => s.pct != null ? !exact(s.pct, 2) : s.amount != null && !exact(s.amount, digits));
    if (bad) return { error: bad.pct != null ? bad.name + ': процент — не больше двух знаков после запятой' : whole(bad.name + ': сумма') };
    const split = splitExpense_(amount, shares, cur);
    return split.error ? { error: split.error } : { parts: split.parts, data: { date: f.date, what: f.what, amount, cur, payer: f.payer, shares } };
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
      h += '<label>За что</label>' + done(`<input data-k="what" autocomplete="off" enterkeyhint="done" maxlength="200" value="${esc(f.what)}" placeholder="Ужин, такси, отель">`) +
        '<label>Сумма</label>' + numInput('data-k="amount"', f.amount, '0') + curs() +
        '<label>Кто платил</label>' + people('set', n => f.payer === n, 'payer') +
        '<label>Кто участвовал</label>' + people('on', n => !f.off[n]) +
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
    const c = check();
    save.disabled = S.busy || S.stale || !c.data;
    calc.className = 'calc' + (c.error ? ' err' : ' hint');
    calc.innerHTML = c.error ? esc(c.error) : c.parts ? Object.keys(c.parts).map(n =>
      `<div class="row"><span>${esc(n)}</span><span class="sum">${esc(money(c.parts[n], S.f.cur))}</span></div>`).join('') : '';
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

  // Запись из «Истории» → поля формы. Имена — как в «Участниках», даже если в таблице поправили регистр
  function open(id, kind) {
    const o = S.d[kind === 'return' ? 'returns' : 'expenses'].find(x => String(x.id) === id), all = names();
    const known = n => all.find(x => norm_(x) === norm_(n == null ? '' : n)) || '';
    const f = { date: o.date, amount: fmt_(num(o.amount)), cur: String(o.cur).trim().toUpperCase(), from: known(o.from), to: known(o.to) };
    if (kind === 'expense') {
      const share = {}, pct = {}, off = Object.fromEntries(all.map(n => [n, true]));
      (parseShares_(o.shares) || []).forEach(s => {
        const n = known(s.name);
        if (!n) return; // незнакомое имя (его видно в «Баланс» → «Не посчитано») — сохранение его уберёт
        delete off[n];
        if (s.amount != null) share[n] = fmt_(s.amount);
        if (s.pct != null) { share[n] = fmt_(s.pct); pct[n] = true; }
      });
      Object.assign(f, { what: o.what, payer: known(o.payer), off, share, pct, parts: Object.keys(share).length > 0 });
    }
    Object.assign(S, { tab: 'expense', kind, edit: o.id, back: 'history', f });
    render();
    scrollTo(0, 0);
  }

  /* ---------- история ---------- */

  function histHtml() {
    const d = S.d, rows = d.expenses.map(o => Object.assign({ kind: 'expense' }, o)).concat(d.returns.map(o => Object.assign({ kind: 'return' }, o)))
      .sort((a, b) => String(b.date + b.edited).localeCompare(a.date + a.edited));
    if (!rows.length) return '<div class="card hint">Записей пока нет</div>';
    let h = '', last = null;
    rows.forEach(o => {
      if (o.date !== last) h += (last === null ? '' : '</div>') + `<h3 class="day">${esc(day(o.date))}</h3><div class="card">`;
      last = o.date;
      const exp = o.kind === 'expense', on = o.status !== 'Отменена';
      const sub = ['#' + o.id, exp ? 'платил: ' + o.payer : 'возврат', o.by && 'записал: ' + o.by,
        o.editedBy && o.editedBy !== o.by && 'изменил: ' + o.editedBy + (o.edited ? ', ' + day(o.edited.slice(0, 10)) + ' ' + o.edited.slice(11) : ''),
        on ? '' : 'отменена'].filter(Boolean).join(' · ');
      h += `<div class="item${on ? ' tap' : ' off'}"${on ? ` data-act="open" data-v="${esc(o.id)}" data-k="${o.kind}"` : ''}>` +
        `<div class="grow"><div class="t">${esc(exp ? o.what || 'Без названия' : o.from + ' → ' + o.to)}</div><div class="hint">${esc(sub)}</div></div>` +
        `<div class="sum">${esc(money(num(o.amount), o.cur))}</div></div>`;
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

  function planHtml() {
    const t = S.d.today, rows = S.d.plan.filter(p => /^\d{4}-\d\d-\d\d$/.test(p.date) && p.date >= t)
      .sort((a, b) => (a.date + String(a.time)).localeCompare(b.date + String(b.time)));
    if (!rows.length) return '<div class="card hint">С сегодняшнего дня в плане пусто. План вписывают во вкладку «План» таблицы поездки</div>';
    const title = iso => (iso === t ? 'Сегодня' : iso === shiftIso_(t, 1) ? 'Завтра' : ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'][new Date(iso + 'T00:00:00Z').getUTCDay()]) + ', ' + day(iso);
    let h = '', last = null;
    rows.forEach(p => {
      if (p.date !== last) h += (last === null ? '' : '</div>') + `<h3 class="day">${esc(title(p.date))}</h3><div class="card">`;
      last = p.date;
      // ссылку вписывают в таблицу люди: только http(s), иначе javascript: сработал бы по нажатию
      const link = /^https?:\/\//i.test(p.link) ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">Ссылка</a>` : esc(p.link);
      const sub = [esc(p.where), link, p.tag ? '👥 ' + esc(p.tag) : ''].filter(Boolean).join(' · ');
      h += `<div class="item"><div class="time">${esc(p.time)}</div><div class="grow">${esc(p.what)}${sub ? `<div class="hint">${sub}</div>` : ''}</div></div>`;
    });
    return h + '</div>';
  }

  /* ---------- действия и запуск ---------- */

  const ACT = {
    tab: t => { Object.assign(S, { tab: t, ren: null, preview: false }); render(); scrollTo(0, 0); },
    trip: id => { if (id !== String(S.d.trip.id)) enter(id).catch(e => { render(); toast(e.message || String(e), true); }); },
    // в возврате из «Отдал» другая валюта — сразу долг в ней по текущему курсу
    set: (v, k) => { S.f[k] = v; if (k === 'cur' && S.f.debt) S.f.amount = fmt_(convert_(S.f.debt, v, S.d.rates)); render(); },
    on: n => { S.f.off[n] = !S.f.off[n]; render(); },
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
    close: () => { const back = S.back; blank(); S.tab = back || 'expense'; render(); },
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
    reload: () => location.reload(),
    done: () => document.activeElement.blur(),
  };

  function render() {
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === S.tab));
    const trips = S.d.trips.length > 1 ? '<div class="chips wide seg">' + S.d.trips.map(t => chip('trip', t.id, esc(t.name), String(t.id) === String(S.d.trip.id))).join('') + '</div>' : '';
    $app.innerHTML = trips + { expense: formHtml, balance: balanceHtml, plan: planHtml, history: histHtml }[S.tab]();
    if (S.busy) $app.querySelectorAll('button').forEach(b => (b.disabled = true));
    else if (S.stale) $app.querySelectorAll(STALE).forEach(b => (b.disabled = true));
    refresh();
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled || (S.busy && b.dataset.act !== 'tab')) return;
    ACT[b.dataset.act](b.dataset.v, b.dataset.k);
  });
  document.addEventListener('input', e => {
    const el = e.target, k = el.dataset.k, s = el.dataset.s;
    if (el.dataset.r != null) { S.ren.name = el.value; return; }
    if ((!k && s == null) || el.type === 'date') return;
    if (k === 'amount' || s != null) spaced(el);
    if (s != null) S.f.share[s] = el.value; else S.f[k] = el.value;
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
    if (a.tagName === 'INPUT' && a.type !== 'date') a.scrollIntoView({ block: 'center' });
  });
  document.addEventListener('change', e => {
    if (e.target.type === 'date') { S.f.date = e.target.value || S.f.date; render(); } // «Очистить» в календаре iPhone — дата прежняя
  });
  // нажатие на календарь выбирает его дату без перерисовки: она закрыла бы календарь, который открылся этим же нажатием
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (el.type !== 'date' || S.f.date === el.value) return;
    S.f.date = el.value;
    el.closest('.row').querySelectorAll('.chip.on').forEach(c => c.classList.remove('on'));
    el.parentNode.classList.add('on');
    el.parentNode.firstChild.nodeValue = dmy_(el.value); // вместо 📅
    refresh();
  });

  // Поездка на экран: сразу данные прошлого запуска с этого телефона (запись неактивна, сверху полоска), свежие — с сервера.
  // fallback — поездка из памяти телефона: если туда больше не пускают (завершена, вышел из чата), открыть первую доступную
  async function enter(trip, fallback) {
    let fresh = api('load', { trip });
    if (fallback) fresh = fresh.catch(e => { if (e.message !== NO_TRIP) throw e; store('trip-' + trip, null); return api('load', { trip: undefined }); });
    const old = cached(trip);
    if (old) {
      S.stale = true;
      document.body.classList.add('stale'); // полоска сверху, пока идут свежие
      show(old);
    } else if (S.d) { S.busy = true; render(); } // переключение поездки без кэша
    let d;
    try {
      d = await fresh;
    } catch (e) {
      // сервер отказал (нет доступа, приложение обновилось) — прошлые данные не показываем. Нет связи или очередь — остаёмся на них
      if (!old || (e.server && !e.busy)) { if (trip) store('trip-' + trip, null); throw e; }
      return toast('Нет связи: на экране данные прошлого запуска, записать пока нельзя. Открой приложение заново', true);
    } finally {
      document.body.classList.remove('stale');
      S.busy = false;
    }
    if (!old || String(old.trip.id) !== String(d.trip.id)) { S.stale = false; return show(d); }
    const was = S.d.today;
    Object.assign(S, { d, stale: false });
    keep(d);
    if (!S.edit && S.f.date === was) S.f.date = d.today; // дату за это время поменять не могли: ставим настоящее «Сегодня»
    // печатают в поле — не перерисовываем, иначе закроется клавиатура: оживляем кнопки, свежие списки покажет следующее нажатие
    if (d.today === was && document.activeElement.tagName === 'INPUT') { $app.querySelectorAll(STALE).forEach(b => (b.disabled = false)); refresh(); }
    else render();
  }

  function show(d) {
    setData(d);
    if (!d.trip.curs.includes(S.cur)) S.cur = d.trip.curs[0];
    Object.assign(S, { ren: null, preview: false });
    blank();
    document.querySelector('nav').hidden = false;
    render();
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
    }
    if (!API) await loadScript('mock.js');
    // ссылка из чата t.me/<бот>?startapp=<ID поездки> или <ID>-<экран>: в trip уходит только ID
    const m = /^(.+?)(?:-(expense|balance|plan|history))?$/.exec((tg && tg.initDataUnsafe.start_param) || Q.get('tgWebAppStartParam') || '');
    if (m && m[2]) S.tab = m[2];
    const last = stored('last');
    await enter(m ? m[1] : last || undefined, !m && !!last);
  }

  start().catch(e => {
    document.querySelector('nav').hidden = true; // могла быть видна с данными прошлого запуска
    $app.innerHTML = '<div class="card">' + (e.message === NO_TRIP
      ? '<h3>Нет доступа к поездке</h3>Попроси, чтобы тебя добавили в чат поездки, и открой приложение заново'
      : 'Не загрузилось: ' + esc(e.message || e)) + '<br><br><button class="btn" data-act="reload">Повторить</button></div>';
  });
})();
