// «Поездки» (кэш), время поездки, доступ человека к поездке, «Участники» сами, переименование, долги

// «Поездки» разобранными. Меняются редко — кэш на 5 минут: правка руками подхватится за это время
function trips_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('trips');
  if (hit) return JSON.parse(hit);
  const list = readTrips_().map(t => ({
    id: String(t.id).trim(), name: String(t.name), sheet: String(t.sheet), chat: String(t.chat).trim(),
    start: isoOf_(t.start), end: isoOf_(t.end), tz: String(t.tz).trim() || 'Etc/UTC',
    curs: String(t.curs).toUpperCase().split(/[\s,;]+/).filter(Boolean), morning: minutes_(t.morning), done: !!t.done,
  }));
  cache.put('trips', JSON.stringify(list), 300);
  return list;
}
function tripById_(id) { return trips_().find(t => t.id === String(id).trim()) || null; }
// Завершённая поездка чат отпускает: в нём может идти следующая
function tripByChat_(chat) { return trips_().find(t => !t.done && t.chat === String(chat)) || null; }
// Время в поясе поездки: «Изменено» в строках, «Сейчас» ассистенту; now — время запуска триггера, его задают тесты
function stamp_(trip, now = new Date()) { return Utilities.formatDate(now, trip.tz, 'yyyy-MM-dd HH:mm'); }
function today_(trip, now) { return stamp_(trip, now).slice(0, 10); }

// Таблица поездки — текущая (useTrip_); уже текущую не перечитываем
function at_(trip) { if (sheetId_ !== sheetIdOf_(trip.sheet)) useTrip_(trip); }

// Строка человека в people: по Telegram ID или по @нику, вписанному заранее без ID
function person_(people, user) {
  const nick = cleanNick_(user.username);
  return people.find(p => String(p.id) === String(user.id)) || nick && people.find(p => p.id === '' && cleanNick_(p.nick) === nick) || null;
}

// Пускают ли, ничего не записывая: есть в «Участниках» или в чате поездки (про чужих Telegram отвечает, только если бот — админ чата).
// «Да» помним 6 часов: Telegram не спрашиваем на каждый запрос, список поездок из лички не читает таблицу каждой.
// Вышедший из чата теряет доступ не сразу, а в пределах этих 6 часов
function allowed_(trip, user) {
  const cache = CacheService.getScriptCache(), key = 'in' + trip.id + ':' + user.id;
  if (cache.get(key)) return true;
  let ok = !!person_(readTab_(trip.sheet, SHEETS.people, 'name'), user);
  if (!ok && trip.chat) {
    const m = tg_('getChatMember', { chat_id: trip.chat, user_id: user.id });
    ok = !!m && (['creator', 'administrator', 'member'].includes(m.status) || m.status === 'restricted' && m.is_member === true);
  }
  if (ok) cache.put(key, '1', 21600);
  return ok;
}

// Кто едет: «Участники» без «Не едет». Только они платят, делят, тегаются и видны в балансе; доступ и имя — у всех строк
function going_(people) { return people.filter(p => !p.away); }

// Пускает в поездку → имя в «Участниках», иначе «Нет доступа к поездке». Делает её таблицу текущей.
// Кого нет в «Участниках» — вписывает (register_). write() — встать в очередь (queue_): знакомый человек в неё не встаёт
function access_(trip, user, write) {
  if (!trip || trip.done || !allowed_(trip, user)) throw new Error('Нет доступа к поездке');
  at_(trip);
  const p = person_(readRows_('people', 'name'), user);
  if (p && p.id !== '') return p.name;
  write();
  return register_(user);
}

// Человек в «Участниках» текущей поездки → его имя. Уже есть — как есть; заранее вписанный @ник получает Telegram ID;
// новый — с именем из Telegram, а занятое (без учёта регистра) — с первой буквой фамилии, потом с номером. Только под очередью.
// more — ещё поля новой строки, той же записью: правку строки, ещё не дописанной в таблицу, flushWrites_ отправил бы раньше неё
function register_(user, more) {
  const people = readRows_('people', 'name'), p = person_(people, user);
  if (p) {
    if (p.id === '') writeRow_('people', { row: p.row, id: user.id });
    return p.name;
  }
  const clean = s => String(s || '').replace(/[:;,]/g, ' ').replace(/\s+/g, ' ').trim();
  const first = clean(user.first_name).slice(0, 30).trim() || 'Участник', last = clean(user.last_name);
  const free = n => !people.some(x => norm_(x.name) === norm_(n));
  let name = first;
  if (!free(name) && last) name = first.slice(0, 27).trim() + ' ' + [...last][0] + '.';
  for (let i = 2; !free(name); i++) name = first.slice(0, 29 - String(i).length).trim() + ' ' + i;
  writeRow_('people', Object.assign({ name, id: user.id, nick: user.username || '' }, more));
  return name;
}

// Имя участника: до 30 знаков, без «: ; ,» (они делят «Доли»), не занятое в people без учёта регистра → имя без пробелов по краям
function freeName_(name, people) {
  name = String(name == null ? '' : name).trim();
  if (!name || name.length > 30 || /[:;,]/.test(name)) throw new Error('Имя — до 30 знаков, без «:», «;» и «,»');
  const same = people.find(p => norm_(p.name) === norm_(name));
  if (same) throw new Error('Имя «' + same.name + '» уже занято');
  return name;
}

// Новое имя во всех записях текущей поездки, как переименование категории в Финансах. Имена сравниваются без учёта регистра,
// как в balances_: «аня», поправленная руками, тоже переименуется. Только под очередью → новое имя
function rename_(old, name) {
  const people = readRows_('people', 'name'), me = going_(people).find(p => norm_(p.name) === norm_(old));
  if (!me) throw new Error('«' + old + '» нет в «Участниках»');
  name = freeName_(name, people.filter(p => p !== me));
  const is = v => norm_(v) === norm_(old);
  // Списки имён переписываем по кусочкам: остальной текст, в том числе поправленный руками, — как был
  const list = sep => v => String(v).split(sep).map(s => { const n = s.split(':')[0]; return is(n) ? s.replace(n.trim(), () => name) : s; }).join(sep);
  const how = { payer: list(';'), shares: list(';'), tag: list(','), going: list(','), notGoing: list(',') };
  writeRow_('people', { row: me.row, name });
  [['expenses', 'id', ['payer', 'shares', 'by', 'editedBy']], ['returns', 'id', ['from', 'to', 'by', 'editedBy']],
    ['plan', 'what', ['tag', 'going', 'notGoing', 'by', 'editedBy']]].forEach(([key, required, fields]) =>
    readRows_(key, required).forEach(r => {
      const o = { row: r.row };
      fields.forEach(f => { const v = how[f] ? how[f](r[f]) : is(r[f]) ? name : r[f]; if (String(v) !== String(r[f])) o[f] = v; });
      if (Object.keys(o).length > 1) writeRow_(key, o);
    }));
  return name;
}

// «Кто кому переводит» в текущей поездке, в валюте cur: долги по парам (pairDebts_, как на странице), текстом debtText_.
// Для чата и для ассистента. rates — из rates_(trip)
function tripDebts_(trip, rates, cur, html) {
  const people = going_(readRows_('people', 'name'));
  const pairs = pairDebts_(readRows_('expenses', 'id'), readRows_('returns', 'id'), people.map(p => p.name), rates, trip.curs);
  return debtText_(pairs.filter(p => p.amount), people, cur, rates, html);
}

// Поездки, куда человека пускают, — для лички и переключателя: незавершённые, сначала идущая, потом ближайшая по датам
// (не начавшаяся или уже закончившаяся). Таблица, которую не открыть, не мешает остальным. Текущую поездку не меняет
function myTrips_(user) {
  const day = s => Date.parse(s) / 864e5;
  const gap = t => { const d = day(today_(t)), g = Math.max(day(t.start) - d, d - day(t.end), 0); return g >= 0 ? g : Infinity; };
  return trips_().filter(t => {
    if (t.done) return false;
    try { return allowed_(t, user); } catch (err) { console.error('Поездка ' + t.id + ': ' + err.message); return false; }
  }).sort((a, b) => gap(a) - gap(b));
}

// Компания человека для стартового экрана и новой поездки: люди всех его поездок, в том числе завершённых, кроме него самого.
// Один человек — одинаковый Telegram ID, если ID нет — одинаковый ник, иначе одинаковое имя. key — его строка (поездка:строка):
// Telegram ID странице не уходит. trips — незавершённые (myTrips_) с «Участниками» в people. Таблица, которую не открыть, не мешает остальным.
// canCreate — создавать поездки (таблицы на Диске владельца) может участник любой поездки; пока поездок нет — любой
function companyOf_(user) {
  const read = t => {
    try { t.people = readTab_(t.sheet, SHEETS.people, 'name'); return true; } catch (err) { console.error('Поездка ' + t.id + ': ' + err.message); return false; }
  };
  const trips = myTrips_(user).filter(read);
  const past = trips_().filter(t => { try { return t.done && allowed_(t, user) && read(t); } catch (err) { return false; } });
  const all = [];
  trips.concat(past).forEach(t => t.people.forEach(p => {
    if (person_([p], user)) return;
    const same = all.find(x => x.id !== '' && p.id !== '' ? String(x.id) === String(p.id)
      : x.nick && p.nick ? cleanNick_(x.nick) === cleanNick_(p.nick) : norm_(x.name) === norm_(p.name));
    if (!same) return all.push(Object.assign({}, p, { key: t.id + ':' + p.row }));
    if (same.id === '') same.id = p.id;
    if (!same.nick) same.nick = p.nick;
  }));
  return { trips, all, canCreate: trips.length + past.length > 0 || !trips_().length };
}

// Строка «Поездок» по o.id: есть — меняет только переданные поля (null и undefined — нет), нет — новая строка.
// Главная таблица — мимо кэша текущей поездки. Только под очередью
function saveTripRow_(o) {
  const book = prop_('MAIN_SHEET_ID'), tab = "'" + TRIPS.name + "'";
  const rows = Sheets.Spreadsheets.Values.get(book, tab, RAW_).values || [];
  const head = (rows[0] || []).map(h => String(h).trim()), col = k => head.indexOf(TRIPS.cols[k]);
  const keys = Object.keys(TRIPS.cols).filter(k => o[k] != null);
  keys.forEach(k => { if (col(k) < 0) throw new Error('В «Поездках» нет колонки «' + TRIPS.cols[k] + '»: запусти «Бот → Настроить»'); });
  const cell = v => (typeof v === 'string' && /^[=+\-@']/.test(v) ? "'" + v : v); // как в flushWrites_
  const r = rows.findIndex((x, i) => i > 0 && String(x[col('id')]).trim() === String(o.id));
  if (r > 0) {
    const data = keys.map(k => ({ range: tab + '!R' + (r + 1) + 'C' + (col(k) + 1) + ':R' + (r + 1) + 'C' + (col(k) + 1), values: [[cell(o[k])]] }));
    Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'USER_ENTERED', data }, book);
  } else {
    const values = head.map(h => { const k = keys.find(x => TRIPS.cols[x] === h); return k ? cell(o[k]) : ''; });
    const at = rows.length + 1; // под последней строкой с данными, как append в flushWrites_
    Sheets.Spreadsheets.Values.append({ values: [values] }, book, tab + '!R' + at + 'C1:R' + at + 'C' + values.length, { valueInputOption: 'USER_ENTERED' });
  }
  CacheService.getScriptCache().remove('trips');
}
