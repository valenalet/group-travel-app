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

// Кто едет: «Участники» без «Не едет». Только их выбирают в новые записи и план и тегают; в старых записях и долгах, доступ и имя — у всех строк
function going_(people) { return people.filter(p => !p.away); }

// Пускает в поездку → имя в «Участниках», иначе «Нет доступа к поездке». Делает её таблицу текущей.
// Кого нет в «Участниках» — вписывает (register_), у кого нет фото — берёт из Telegram (photo_: вне очереди, как getChatMember).
// write() — встать в очередь (queue_): знакомый человек с фото или без него, но недавно спрошенный, в неё не встаёт.
// В удалённую («Завершена») — только с done: её экран и правка из «Корзины»
function access_(trip, user, write, done) {
  if (!trip || trip.done && !done || !allowed_(trip, user)) throw new Error('Нет доступа к поездке');
  at_(trip);
  const p = person_(readRows_('people', 'name'), user), photo = p && p.photo ? '' : photo_(user);
  if (p && p.id !== '' && !photo) return p.name;
  write();
  return register_(user, photo ? { photo } : undefined);
}

// Человек в «Участниках» текущей поездки → его имя. Уже есть — как есть; заранее вписанный @ник получает Telegram ID, без фото — more.photo;
// новый — с именем из Telegram, а занятое (без учёта регистра) — с первой буквой фамилии, потом с номером. Только под очередью.
// Пол — из more или «Компании». more — ещё поля новой строки, той же записью: правку строки, ещё не дописанной в таблицу, flushWrites_ отправил бы раньше неё
function register_(user, more) {
  const people = readRows_('people', 'name'), p = person_(people, user);
  if (p) {
    const o = { row: p.row, id: p.id === '' ? user.id : null, photo: more && more.photo && !p.photo ? more.photo : null };
    if (o.id != null || o.photo) writeRow_('people', o);
    return p.name;
  }
  const clean = s => String(s || '').replace(/[:;,]/g, ' ').replace(/\s+/g, ' ').trim();
  const first = clean(user.first_name).slice(0, 30).trim() || 'Участник', last = clean(user.last_name);
  const free = n => !people.some(x => norm_(x.name) === norm_(n));
  let name = first;
  if (!free(name) && last) name = first.slice(0, 27).trim() + ' ' + [...last][0] + '.';
  for (let i = 2; !free(name); i++) name = first.slice(0, 29 - String(i).length).trim() + ' ' + i;
  const c = more && more.sex != null ? null : person_(readCompany_(), user) || {}; // пол и куда переводить — из «Компании», если их не дали
  writeRow_('people', Object.assign({ name, id: user.id, nick: user.username || '', ways: c ? c.ways : '' }, more, { sex: c ? c.sex : more.sex }));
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

// Имена из расходов и возвратов, вписанные руками, которых нет в «Участниках», — по разу. Не годится в имя (freeName_ бросает:
// занято, пусто, длинное, с «:;,») — не берём: такая строка как была — не в долгах
function strangers_() {
  const people = readRows_('people', 'name'), out = [], live = r => norm_(r.status == null ? '' : r.status) !== 'отменена';
  const add = n => { try { out.push(freeName_(n, people.concat(out.map(name => ({ name }))))); } catch (e) { /* не новое имя */ } };
  readRows_('expenses', 'id').filter(live).forEach(e => [e.payer, e.shares].forEach(t => (parseShares_(t) || []).forEach(s => add(s.name))));
  readRows_('returns', 'id').filter(live).forEach(r => [r.from, r.to].forEach(add));
  return out;
}

// Новое имя во всех записях текущей поездки, как переименование категории в Финансах. Имена сравниваются без учёта регистра,
// как в balances_: «аня», поправленная руками, тоже переименуется. Только под очередью → новое имя
function rename_(old, name) {
  const people = readRows_('people', 'name'), me = people.find(p => norm_(p.name) === norm_(old));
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
  const people = readRows_('people', 'name');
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

// Компания человека для стартового экрана и новой поездки: он сам (me, первым), люди всех его поездок, в том числе завершённых,
// и добавленные в «Компанию». Один человек — одинаковый Telegram ID, если ID нет — одинаковый ник, иначе одинаковое имя.
// key — его строка (поездка:строка, c:строка «Компании»): Telegram ID странице не уходит. at — его строки в поездках, rows — в «Компании».
// trips — незавершённые (myTrips_), past — завершённые (удалённые), обе с «Участниками» в people. Таблица, которую не открыть, не мешает остальным.
// off — «Удалён» в его строке «Компании»: на странице его нет в компании и в выборе для поездки, но key его находит.
// canCreate — создавать поездки (таблицы на Диске владельца) и править компанию может участник любой поездки; пока поездок нет — любой
function companyOf_(user) {
  flushWrites_(); // «Участники» читаем отдельными запросами, мимо кэша
  const read = t => {
    try { t.people = readTab_(t.sheet, SHEETS.people, 'name'); return true; } catch (err) { console.error('Поездка ' + t.id + ': ' + err.message); return false; }
  };
  const trips = myTrips_(user).filter(read);
  const past = trips_().filter(t => { try { return t.done && allowed_(t, user) && read(t); } catch (err) { return false; } });
  const all = [], same = (a, b) => (a.id !== '' && b.id !== '' ? String(a.id) === String(b.id)
    : a.nick && b.nick ? cleanNick_(a.nick) === cleanNick_(b.nick) : norm_(a.name) === norm_(b.name));
  const find = p => (person_([p], user) ? all.find(x => x.me) : all.find(x => !x.me && same(x, p)));
  const add = (p, key) => {
    const x = { key, name: p.name, id: p.id, nick: p.nick, sex: '', bday: '', ways: '', photo: '', me: !!person_([p], user), off: false, at: [], rows: [] };
    all.push(x);
    return x;
  };
  const fill = (x, p) => {
    if (x.id === '') x.id = p.id;
    if (!x.nick) x.nick = p.nick;
    if (!x.sex) x.sex = sex_(p.sex);
    if (!x.photo) x.photo = p.photo || ''; // у строк «Компании» фото нет
    if (!x.bday && p.bday) x.bday = isoOf_(p.bday);
    if (!x.ways) x.ways = String(p.ways || '').trim(); // текстом, как в таблице
  };
  trips.concat(past).forEach(t => t.people.forEach(p => {
    const x = find(p) || add(p, t.id + ':' + p.row);
    fill(x, p);
    x.at.push({ trip: t, p });
  }));
  // Строку «Компании», добавленную незнакомым, узнаём только по ID и нику: имя совпало бы и у чужих. Вне поездок видна только своя
  const near = [user.id].concat(...trips.concat(past).map(t => t.people.map(p => p.id))).map(String);
  readCompany_().forEach(p => {
    const x = find(near.includes(String(p.by)) ? p : Object.assign({}, p, { name: '' })) || String(p.by) === String(user.id) && add(p, 'c:' + p.row);
    if (!x) return;
    fill(x, p);
    x.rows.push(p.row);
    if (p.off && !x.me) x.off = true; // себя удалить нельзя: и удалённый другими у себя на месте
  });
  if (!all.some(x => x.me)) add({ name: user.first_name, id: user.id, nick: user.username || '' }, 'me');
  all.sort((a, b) => b.me - a.me);
  return { trips, past, all, canCreate: trips.length + past.length > 0 || !trips_().length };
}

// Человек компании x (из all; нового там нет) → имя, ник, пол, куда переводить из o (нет поля — не меняем) сразу во всех его поездках и в «Компании»,
// день рождения и «Удалён» (off) — только в ней.
// Занятое имя и ник не пройдут до первой записи. Только под очередью → номер строки «Компании» и имя, с которым он записан
// shortcut: таблицы пишутся по очереди; обрыв посередине оставит в части поездок старое имя — сохранить ещё раз
function savePerson_(user, all, x, o) {
  const others = [].concat(...all.filter(y => y !== x).map(y => [y].concat(y.at.map(a => a.p))));
  const name = o.name == null ? x.name : freeName_(o.name, others), twin = o.nick && others.find(p => cleanNick_(p.nick) === o.nick);
  if (twin) throw new Error('Ник @' + o.nick + ' уже у «' + twin.name + '»');
  x.at.forEach(({ trip, p }) => {
    const nick = o.nick != null && cleanNick_(p.nick) !== o.nick ? o.nick : null, sex = o.sex && sex_(p.sex) !== o.sex ? o.sex : null;
    const other = o.name != null && p.name !== name, ways = o.ways != null && String(p.ways).trim() !== o.ways ? o.ways : null;
    if (!other && nick === null && sex === null && ways === null) return; // таблицу, где менять нечего, не открываем
    at_(trip);
    if (other) rename_(p.name, name);
    writeRow_('people', { row: p.row, nick, sex, ways });
  });
  const c = { name, id: x.id, nick: o.nick != null ? o.nick : cleanNick_(x.nick), sex: o.sex || x.sex, bday: o.bday, ways: o.ways != null ? o.ways : x.ways, off: o.off };
  return { row: (x.rows.length ? x.rows.map(row => ({ row })) : [{ by: user.id }]).map(r => saveMainRow_(COMPANY, Object.assign(r, c)))[0], name };
}

// Строка вкладки def главной таблицы по o.row или o.id: есть — меняет только переданные поля (null и undefined — нет), нет — новая строка.
// Мимо кэша текущей поездки. Только под очередью → номер строки
function saveMainRow_(def, o) {
  const book = prop_('MAIN_SHEET_ID'), tab = "'" + def.name + "'";
  const rows = Sheets.Spreadsheets.Values.get(book, tab, RAW_).values || [];
  const head = (rows[0] || []).map(h => String(h).trim()), col = k => head.indexOf(def.cols[k]);
  const keys = Object.keys(def.cols).filter(k => o[k] != null);
  // колонки, которой не было, когда вкладку создали, — справа, как у вкладок поездки (colsOf_)
  keys.filter(k => col(k) < 0).forEach(k => {
    head.push(def.cols[k]);
    Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'RAW', data: [{ range: tab + '!R1C' + head.length + ':R1C' + head.length, values: [[def.cols[k]]] }] }, book);
  });
  const cell = v => (typeof v === 'string' && /^[=+\-@']/.test(v) ? "'" + v : v); // как в flushWrites_
  const r = o.row ? o.row - 1 : o.id ? rows.findIndex((x, i) => i > 0 && String(x[col('id')]).trim() === String(o.id)) : -1;
  if (r > 0) {
    const data = keys.map(k => ({ range: tab + '!R' + (r + 1) + 'C' + (col(k) + 1) + ':R' + (r + 1) + 'C' + (col(k) + 1), values: [[cell(o[k])]] }));
    Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: 'USER_ENTERED', data }, book);
    return r + 1;
  }
  const values = head.map(h => { const k = keys.find(x => def.cols[x] === h); return k ? cell(o[k]) : ''; });
  const at = rows.length + 1; // под последней строкой с данными, как append в flushWrites_
  Sheets.Spreadsheets.Values.append({ values: [values] }, book, tab + '!R' + at + 'C1:R' + at + 'C' + values.length, { valueInputOption: 'USER_ENTERED' });
  return at;
}
function saveTripRow_(o) {
  saveMainRow_(TRIPS, o);
  CacheService.getScriptCache().remove('trips');
}
