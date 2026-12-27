// Таблица текущей поездки: вкладки по заголовкам, чтение одним batchGet, запись очередью.
// У каждой поездки своя таблица — её выбирает useTrip_. «Поездки» — в главной таблице (MAIN_SHEET_ID).

// Ключ поля → заголовок колонки. Колонки ищутся по заголовку (colsOf_), порядок здесь — только для новой таблицы
const SHEETS = {
  // Не едет — непусто (going_): доступ к поездке есть, а в новых записях и плане человека нет — так создатель может не ехать сам,
  // а убранный из поездки (leave) остаётся в своих старых записях и долгах
  people: { name: 'Участники', cols: { name: 'Имя', id: 'Telegram ID', nick: 'Ник', away: 'Не едет', sex: 'Пол', photo: 'Фото',
    ways: 'Куда переводить' } }, // Фото — от бота (photo_); Куда переводить — как у «Компании», во всех поездках человека (savePerson_)
  expenses: { name: 'Расходы', cols: { id: 'ID', date: 'Дата', what: 'За что', amount: 'Сумма', cur: 'Валюта', rate: 'Курс', payer: 'Платил',
    shares: 'Доли', status: 'Статус', by: 'Записал', created: 'Записано', editedBy: 'Изменил', edited: 'Изменено', note: 'Комментарий' } },
  // Статус возврата: «Активна» — в долгах сразу, кто бы ни записал, — или «Отменена»
  returns: { name: 'Возвраты', cols: { id: 'ID', date: 'Дата', from: 'Кто', to: 'Кому', amount: 'Сумма', cur: 'Валюта', rate: 'Курс',
    status: 'Статус', by: 'Записал', created: 'Записано', editedBy: 'Изменил', edited: 'Изменено' } },
  rates: { name: 'Курсы', cols: { cur: 'Валюта', cbr: 'ЦБ', own: 'Свой', updated: 'Обновлено', day: 'Дата ЦБ' } }, // Дата ЦБ — на какой день курс у ЦБ
  // Строки без ID (вписанные руками) получают его при load. Статус: пусто или «Активно», «Отменено». Идут / Не идут — имена через «, »
  // из опроса в чате; Опрос — ID опроса Telegram (уже отправлен — второй раз не шлём)
  plan: { name: 'План', cols: { id: 'ID', date: 'Дата', time: 'Время', what: 'Что', where: 'Где', link: 'Ссылка', tag: 'Кого тегнуть',
    going: 'Идут', notGoing: 'Не идут', poll: 'Опрос', status: 'Статус', by: 'Записал', editedBy: 'Изменил', edited: 'Изменено', note: 'Комментарий' } },
  info: { name: 'Инфо', cols: {} }, // без схемы: ассистенту уходит вся вкладка текстом
};
// Вкладки главной таблицы, пишет saveMainRow_. «Поездки» читает trips_
const TRIPS = { name: 'Поездки', cols: { id: 'ID', name: 'Название', sheet: 'Таблица', chat: 'Чат', start: 'Начало', end: 'Конец',
  tz: 'Часовой пояс', curs: 'Валюты', morning: 'Утренний план', done: 'Завершена' } };
// «Компания»: люди, добавленные до поездок, и все, кого правили. Добавил — Telegram ID: кто видит человека, пока тот ни в одной поездке (companyOf_).
// Удалён — непусто: удалили из компании (delPerson), строка остаётся
// День рождения — только здесь: в поездке он не нужен. Куда переводить — строка на способ: «RUB; Т-Банк; +7 900 000-12-34» (parseWays_)
const COMPANY = { name: 'Компания', cols: { name: 'Имя', id: 'Telegram ID', nick: 'Ник', sex: 'Пол', bday: 'День рождения', by: 'Добавил',
  ways: 'Куда переводить', off: 'Удалён' } };
// Даты приходят числом дней с 30.12.1899 (isoOf_): так пояс таблицы и скрипта не важен
const RAW_ = { valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' };

// Кэши одного запуска относятся к таблице текущей поездки; в одном запуске бывает несколько поездок (setup, триггер)
let sheetId_, tabs_, cols_ = {}, sheets_ = {};
function useTrip_(trip) {
  reread_(); // записи прежней поездки — в её таблицу
  sheetId_ = sheetIdOf_(trip.sheet);
  sheets_ = {};
}
// «Таблица» в «Поездках» — ссылка или ID
function sheetIdOf_(v) { const m = /\/d\/([\w-]+)/.exec(v); return m ? m[1] : String(v).trim(); }

// SpreadsheetApp (~0,3 с на открытие) нужен только для дописывания пропавшего заголовка
function sheet_(key) { return sheets_[key] || (sheets_[key] = SpreadsheetApp.openById(sheetId_).getSheetByName(SHEETS[key].name)); }

// Все вкладки поездки одним запросом Sheets API (~0,2 с вместо 1,5–2 с через SpreadsheetApp) и до конца запуска.
// Нет вкладки — падает любой запрос, её создаёт «Настроить». Записи (writeRow_) сразу правят и этот кэш
function tab_(key) {
  if (!tabs_) {
    const keys = Object.keys(SHEETS);
    const res = Sheets.Spreadsheets.Values.batchGet(sheetId_, Object.assign({ ranges: keys.map(k => "'" + SHEETS[k].name + "'") }, RAW_));
    tabs_ = {};
    keys.forEach((k, i) => { tabs_[k] = res.valueRanges[i].values || []; });
  }
  return tabs_[key];
}

// Номера колонок (с 0) для SHEETS[key].cols: колонки можно переставлять. Недостающая дописывается справа
function colsOf_(key) {
  if (cols_[key]) return cols_[key];
  const rows = tab_(key), head = (rows[0] = rows[0] || []).map(h => String(h).trim());
  return (cols_[key] = Object.values(SHEETS[key].cols).map(h => {
    let i = head.indexOf(h);
    if (i < 0) { i = head.length; head.push(h); rows[0][i] = h; sheet_(key).getRange(1, i + 1).setValue(h).setFontWeight('bold'); }
    return i;
  }));
}

// Строки под заголовком → { row, ключ: значение }; idx — колонка каждого ключа из cols (−1 — её нет)
function objects_(rows, cols, idx) {
  const keys = Object.keys(cols);
  return rows.slice(1).map((r, i) => {
    const o = { row: i + 2 };
    keys.forEach((k, j) => { o[k] = r[idx[j]] === undefined ? '' : r[idx[j]]; });
    return o;
  });
}
// Строки, где заполнено поле required
function readRows_(key, required) { return objects_(tab_(key), SHEETS[key].cols, colsOf_(key)).filter(o => o[required] !== ''); }

// Одна вкладка отдельным запросом, мимо кэша текущей поездки: «Поездки», «Участники» для доступа, «План» для триггера.
// sheet — ссылка или ID таблицы, def — {name, cols}; строки, где заполнено поле required
function readTab_(sheet, def, required) {
  const rows = Sheets.Spreadsheets.Values.get(sheetIdOf_(sheet), "'" + def.name + "'", RAW_).values || [];
  const head = (rows[0] || []).map(h => String(h).trim());
  return objects_(rows, def.cols, Object.values(def.cols).map(h => head.indexOf(h))).filter(o => o[required] !== '');
}
// «Поездки» как есть, без разбора значений
function readTrips_() { return readTab_(prop_('MAIN_SHEET_ID'), TRIPS, 'id'); }
function readCompany_() { return readTab_(prop_('MAIN_SHEET_ID'), COMPANY, 'name'); }

// Не дождались очереди: страница получит busy и повторит сама, бот попробует со следующим сообщением
const BUSY = new Error('очередь на запись занята');

// Очередь на запись (LockService) — только у записи: читают все параллельно. fn(write): write() встаёт в очередь перед первой
// записью, ждёт до wait мс, не дождался — BUSY; повторный write() ничего не делает. В конце — записи в таблицу и выход из очереди
function queue_(wait, fn) {
  const lock = LockService.getScriptLock();
  let locked = false;
  const write = () => {
    if (locked) return;
    if (!lock.tryLock(wait)) throw BUSY;
    locked = true;
    reread_(); // пока ждали, в таблицу мог записать соседний запрос
  };
  try {
    return fn(write);
  } finally {
    try { flushWrites_(); } finally { if (locked) lock.releaseLock(); }
  }
}
// Встали в очередь или сменили поездку — читаем таблицу заново, как props_ = null в Финансах. Новый кэш таблицы — сбрасывать здесь
function reread_() { flushWrites_(); tabs_ = null; cols_ = {}; }

// Записи за запуск копятся в pending_ и уходят в таблицу в flushWrites_ — перед любым ответом в Telegram (tg_),
// при смене поездки и в конце запроса. Пишутся только поля, которые есть в o (null и undefined — нет):
// остальные колонки, формулы и правки руками не трогаются. Без o.row — новая строка под последней с данными
const pending_ = [];
function writeRow_(key, o) {
  const cols = colsOf_(key), rows = tab_(key);
  const cells = Object.keys(SHEETS[key].cols).map((k, j) => [cols[j], o[k]]).filter(c => c[1] != null).sort((a, b) => a[0] - b[0]);
  if (!o.row) {
    const values = new Array(cells[cells.length - 1][0] + 1).fill('');
    cells.forEach(([c, v]) => { values[c] = v; });
    rows.push(values);
    pending_.push({ key, row: rows.length, col: 0, values, append: true });
    return;
  }
  // Соседние колонки — одним куском
  const raw = rows[o.row - 1] = rows[o.row - 1] || [];
  let start = 0;
  cells.forEach(([c, v], i) => {
    raw[c] = v;
    if (i + 1 < cells.length && cells[i + 1][0] === c + 1) return; // кусок продолжается
    pending_.push({ key, row: o.row, col: cells[start][0], values: cells.slice(start, i + 1).map(x => x[1]) });
    start = i + 1;
  });
}

// Изменения строк — одним запросом, новые строки — одним запросом на вкладку (append ровно под последней строкой с данными,
// поэтому ничего не перезаписывает, и таблица при нехватке строк растёт сама). USER_ENTERED — как ввод руками:
// «2026-12-13» и «2026-12-13 08:05» становятся датами
function flushWrites_() {
  if (!pending_.length) return;
  const writes = pending_.splice(0);
  const range = w => "'" + SHEETS[w.key].name + "'!R" + w.row + 'C' + (w.col + 1) + ':R' + w.row + 'C' + (w.col + w.values.length);
  // Текст с = + - @ впереди стал бы формулой, а с ' — потерял бы её; 16 цифр и больше (ID опроса) — числом с потерей цифр.
  // ' впереди делает его текстом и в ячейку не попадает
  const cells = w => w.values.map(v => (typeof v === 'string' && /^([=+\-@']|\d{16})/.test(v) ? "'" + v : v));
  const data = writes.filter(w => !w.append).map(w => ({ range: range(w), values: [cells(w)] }));
  if (data.length) Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'USER_ENTERED', data }, sheetId_);
  Object.keys(SHEETS).forEach(key => {
    const added = writes.filter(w => w.append && w.key === key);
    if (added.length) Sheets.Spreadsheets.Values.append({ values: added.map(cells) }, sheetId_, range(added[0]), { valueInputOption: 'USER_ENTERED' });
  });
}

// Дата из Sheets API → 'yyyy-MM-dd', с time — 'yyyy-MM-dd HH:mm'. Число дней идёт по часам таблицы, поэтому считаем в UTC.
// Строка (записанное в этом же запуске или текст, вписанный руками) — как есть
function isoOf_(v, time) {
  if (typeof v !== 'number') return String(v);
  const s = new Date(time ? Math.round((v - 25569) * 1440) * 6e4 : (Math.floor(v) - 25569) * 864e5).toISOString();
  return time ? s.slice(0, 10) + ' ' + s.slice(11, 16) : s.slice(0, 10);
}

// Недостающие вкладки с заголовками. Вкладки с данными не трогает — повторный запуск безопасен
function ensureTabs_(book, defs) {
  defs.forEach(def => {
    const sh = book.getSheetByName(def.name) || book.insertSheet(def.name), header = Object.values(def.cols);
    if (sh.getLastRow() > 0 || !header.length) return;
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  const blank = book.getSheetByName('Лист1') || book.getSheetByName('Sheet1'); // пустой лист новой таблицы
  if (blank && blank.getLastRow() === 0) book.deleteSheet(blank);
}
function setupTrip_(id) { ensureTabs_(SpreadsheetApp.openById(id), Object.values(SHEETS)); }
