// Действия страницы, подпись initData, проверка форм.
// Страница шлёт POST без ?s= телом-строкой {action, v, initData, trip, ...}; doPost (Main.js) передаёт его в apiPost_.
// Ответ: {ok: true, result} или {ok: false, error, busy?}. Ответ ContentService уходит редиректом 302 — браузер проходит его сам.

const API_VERSION = 1; // страница шлёт свой номер; другой — «закрой и открой заново», чтобы старая страница не записала по-старому
// Не дождались очереди: отвечаем busy, страница повторит сама
const BUSY = new Error('busy');

// Действие: (req, user, write) → result. Всё, что пишет в таблицу, сначала зовёт write()
const API = {
  load: (req, user, write) => apiLoad_(reqTrip_(req, user), user, write),
  // Новая запись (id нет) или правка той же строки. Курс фиксируется при записи: при правке прежний, если валюта та же
  save: (req, user, write) => {
    const trip = reqTrip_(req, user), me = access_(trip, user, write), key = tabOf_(req.kind);
    write();
    const o = form_(req.kind, req.data || {}, trip), old = req.id ? record_(key, req.id) : null;
    if (old && norm_(old.status) === 'отменена') throw new Error('Запись отменена: её уже не исправить');
    o.rate = old && String(old.cur).trim().toUpperCase() === o.cur && Number(old.rate) > 0 ? old.rate : rates_(trip, write)[o.cur];
    const id = old ? old.id : Math.max(0, ...readRows_(key, 'id').map(r => Number(r.id) || 0)) + 1;
    writeRow_(key, Object.assign(o, old ? { row: old.row } : { id, status: 'Активна', by: me }, { editedBy: me, edited: stamp_(trip) }));
    return Object.assign({ id }, apiLoad_(trip, user, write));
  },
  // Строки не удаляются: статус «Отменена», чтобы номера не повторялись и было видно, кто отменил
  cancel: (req, user, write) => {
    const trip = reqTrip_(req, user), me = access_(trip, user, write), key = tabOf_(req.kind);
    write();
    const old = record_(key, req.id);
    if (norm_(old.status) !== 'отменена') writeRow_(key, { row: old.row, status: 'Отменена', editedBy: me, edited: stamp_(trip) });
    return apiLoad_(trip, user, write);
  },
  rename: (req, user, write) => {
    const trip = reqTrip_(req, user);
    access_(trip, user, write);
    write();
    rename_(req.old, req.name);
    return apiLoad_(trip, user, write); // me — уже новое имя, если переименовал себя
  },
  // В таблицу не пишет: очередь нужна, только если это первые курсы за день или новый человек
  sendDebts: (req, user, write) => {
    const trip = reqTrip_(req, user);
    access_(trip, user, write);
    const rates = rates_(trip, write), cur = trip.curs.includes(req.cur) ? req.cur : bad_('Валюта');
    if (!trip.chat) throw new Error('У поездки нет чата: впиши его ID в «Поездки»');
    const people = readRows_('people', 'name');
    const debts = transfers_(balances_(readRows_('expenses', 'id'), readRows_('returns', 'id'), people.map(p => p.name)).balances, rates, trip.curs);
    const msg = { chat_id: trip.chat, text: debtText_(debts, people, cur, rates, true) }, bot = prop_('BOT_USERNAME');
    // В группе кнопку приложения Telegram не разрешает — кнопка-ссылка открывает его сразу на балансе этой поездки
    if (bot) msg.reply_markup = { inline_keyboard: [[{ text: 'Открыть баланс', url: 'https://t.me/' + bot + '?startapp=' + trip.id + '-balance' }]] };
    if (!sendSafe_(msg, debtText_(debts, people, cur, rates, false))) throw new Error('Telegram не принял сообщение, попробуй ещё раз');
    return {};
  },
};

function apiPost_(e) {
  let out;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    out = { ok: true, result: apiRun_(req, checkInit_(req.initData)) };
  } catch (err) {
    console.error(err && err.stack || err);
    out = err === BUSY ? { ok: false, error: 'Сервер занят, попробуй ещё раз', busy: true } : { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Тестовый режим страницы зовёт его сам, с выдуманным user; busy там — исключение BUSY (message 'busy').
// Очередь — только у записи (как в padel): компания, открывшая приложение разом, читает параллельно, а не по одному
function apiRun_(req, user) {
  if (Number(req.v) !== API_VERSION) throw new Error('Приложение обновилось: закрой и открой заново');
  const action = own_(API, req.action) ? API[req.action] : null;
  if (!action) throw new Error('Неизвестное действие: ' + req.action);
  const lock = LockService.getScriptLock();
  let locked = false;
  const write = () => {
    if (locked) return;
    if (!lock.tryLock(25000)) throw BUSY;
    locked = true;
    reread_(); // пока ждали, в таблицу мог записать соседний запрос
  };
  try {
    return action(req, user, write);
  } finally {
    try { flushWrites_(); } finally { if (locked) lock.releaseLock(); }
  }
}

// Подпись Telegram Mini App: HMAC-SHA256 всех полей initData, кроме hash, ключом HMAC('WebAppData', токен бота).
// Подделать без токена нельзя; подпись старше суток не принимаем
function checkInit_(initData) {
  if (!initData) throw new Error('Открой приложение кнопкой в боте');
  const params = {};
  String(initData).split('&').forEach(kv => {
    const i = kv.indexOf('=');
    const dec = s => decodeURIComponent(s.replace(/\+/g, ' '));
    params[dec(kv.slice(0, i))] = dec(kv.slice(i + 1));
  });
  const hash = params.hash;
  delete params.hash;
  const check = Object.keys(params).sort().map(k => k + '=' + params[k]).join('\n');
  const secret = Utilities.computeHmacSha256Signature(prop_('TELEGRAM_TOKEN'), 'WebAppData');
  const sign = Utilities.computeHmacSha256Signature(Utilities.newBlob(check).getBytes(), secret);
  const hex = sign.map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  if (!hash || hex !== hash) throw new Error('Подпись Telegram не сошлась');
  if (Date.now() / 1000 - Number(params.auth_date) > 86400) throw new Error('Сессия устарела: закрой приложение и открой заново');
  return JSON.parse(params.user);
}

// ---------- Что отдаём странице ----------

// Поездка запроса; trip нет — первая из доступных: идущая, иначе ближайшая. Пускать ли — решает access_
function reqTrip_(req, user) { return req.trip ? tripById_(req.trip) : myTrips_(user)[0] || null; }

// Баланс страница считает сама из expenses, returns и rates тем же Logic.js — сервер отдаёт только строки
function apiLoad_(trip, user, write) {
  const me = access_(trip, user, write), rates = rates_(trip, write), people = readRows_('people', 'name');
  const rows = key => readRows_(key, 'id').map(r =>
    Object.assign(r, { date: isoOf_(r.date), status: canon_(r.status, ['Активна', 'Отменена']), edited: isoOf_(r.edited, true) }));
  const expenses = rows('expenses'), returns = rows('returns');
  return {
    today: today_(trip), me,
    trips: myTrips_(user).map(t => ({ id: t.id, name: t.name })), // без ссылки на таблицу
    trip: { id: trip.id, name: trip.name, curs: trip.curs, start: trip.start, end: trip.end },
    people: people.map(p => ({ name: p.name, nick: p.nick })),
    rates, expenses, returns,
    plan: readRows_('plan', 'what').map(p => ({ date: isoOf_(p.date), time: hhmm_(p.time), what: p.what, where: p.where, link: p.link, tag: p.tag })),
    problems: balances_(expenses, returns, people.map(p => p.name)).problems,
  };
}

// Время из «Плана» (доля суток или «8:00») → «08:00»; непонятное — как вписано
function hhmm_(v) { const m = minutes_(v); return m === null ? String(v) : pad2_(Math.floor(m / 60)) + ':' + pad2_(m % 60); }

// ---------- Проверка того, что пришло со страницы ----------
// Таблицу пишет только этот код, поэтому всё из формы проверяем здесь, а не верим странице

function bad_(field) { throw new Error('Проверь поле «' + field + '»'); }

function isoDate_(v) {
  const s = String(v || ''), d = new Date(s + 'T00:00:00Z');
  return /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : bad_('Дата'); // 31.02 и подобное — нет
}

function amount_(d, key, field) { const v = Number(d[key]); return isFinite(v) && v > 0 ? v : bad_(field); }

function tabOf_(kind) { return kind === 'expense' ? 'expenses' : kind === 'return' ? 'returns' : bad_('Вид записи'); }

function record_(key, id) {
  const r = readRows_(key, 'id').find(x => Number(x.id) === Number(id));
  if (!r) throw new Error('Этой записи уже нет');
  return r;
}

function stamp_(trip) { return Utilities.formatDate(new Date(), trip.tz, 'yyyy-MM-dd HH:mm'); }

// Форма → поля строки. Имена — из «Участников», валюта — из валют поездки. Доли пишем всегда списком имён:
// «пусто = все» добавило бы к старым расходам тех, кто пришёл в поездку позже
function form_(kind, d, trip) {
  const names = readRows_('people', 'name').map(p => p.name);
  const person = (v, field) => (names.includes(v) ? v : bad_(field));
  const cur = trip.curs.includes(d.cur) ? d.cur : bad_('Валюта');
  // Точнее валюты (у процентов — сотых) нельзя: в таблице и в тексте долей число округлилось бы не так, как его проверили
  const exact = (v, digits, field) => (round_(v, digits) === v ? v : bad_(field));
  const o = { date: isoDate_(d.date), amount: exact(amount_(d, 'amount', 'Сумма'), decimals_(cur), 'Сумма'), cur };
  if (kind === 'return') {
    Object.assign(o, { from: person(d.from, 'Кто'), to: person(d.to, 'Кому') });
    return o.from === o.to ? bad_('Кому') : o;
  }
  if (!Array.isArray(d.shares)) bad_('Кто участвовал');
  const shares = d.shares.map(s => {
    const name = person(s && s.name, 'Кто участвовал'), has = k => s[k] !== '' && s[k] != null;
    return has('amount') ? { name, amount: exact(Number(s.amount), decimals_(cur), 'Доля: ' + name) }
      : has('pct') ? { name, pct: exact(Number(s.pct), 2, 'Доля: ' + name) } : { name };
  });
  const split = splitExpense_(o.amount, shares, cur);
  if (split.error) throw new Error(split.error);
  return Object.assign(o, { what: String(d.what == null ? '' : d.what).trim().slice(0, 200), payer: person(d.payer, 'Кто платил'), shares: sharesText_(shares) });
}
