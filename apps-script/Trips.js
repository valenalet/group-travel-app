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
// новый — с именем из Telegram, а занятое (без учёта регистра) — с первой буквой фамилии, потом с номером. Только под очередью
function register_(user) {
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
  writeRow_('people', { name, id: user.id, nick: user.username || '' });
  return name;
}

// Новое имя во всех записях текущей поездки, как переименование категории в Финансах. Имена сравниваются без учёта регистра,
// как в balances_: «аня», поправленная руками, тоже переименуется. Только под очередью → новое имя
function rename_(old, name) {
  name = String(name == null ? '' : name).trim();
  if (!name || name.length > 30 || /[:;,]/.test(name)) throw new Error('Имя — до 30 знаков, без «:», «;» и «,»');
  const people = readRows_('people', 'name'), me = people.find(p => norm_(p.name) === norm_(old));
  if (!me) throw new Error('«' + old + '» нет в «Участниках»');
  const same = people.find(p => p !== me && norm_(p.name) === norm_(name));
  if (same) throw new Error('Имя «' + same.name + '» уже занято');
  const is = v => norm_(v) === norm_(old);
  // Доли переписываем по кусочкам: остальной текст, в том числе поправленный руками, — как был
  const shares = v => String(v).split(';').map(s => { const n = s.split(':')[0]; return is(n) ? s.replace(n.trim(), () => name) : s; }).join(';');
  writeRow_('people', { row: me.row, name });
  [['expenses', ['payer', 'by', 'editedBy', 'shares']], ['returns', ['from', 'to', 'by', 'editedBy']]].forEach(([key, fields]) =>
    readRows_(key, 'id').forEach(r => {
      const o = { row: r.row };
      fields.forEach(f => { const v = f === 'shares' ? shares(r[f]) : is(r[f]) ? name : r[f]; if (String(v) !== String(r[f])) o[f] = v; });
      if (Object.keys(o).length > 1) writeRow_(key, o);
    }));
  return name;
}

// «Кто кому переводит» в текущей поездке, в валюте cur (debtText_): для чата и для ассистента. rates — из rates_(trip)
function tripDebts_(trip, rates, cur, html) {
  const people = readRows_('people', 'name');
  const b = balances_(readRows_('expenses', 'id'), readRows_('returns', 'id'), people.map(p => p.name));
  return debtText_(transfers_(b.balances, rates, trip.curs), people, cur, rates, html);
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
