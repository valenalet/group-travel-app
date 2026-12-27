// Действия страницы, подпись initData, проверка форм.
// Страница шлёт POST без ?s= телом-строкой {action, v, initData, trip, ...}; doPost (Main.js) передаёт его в apiPost_.
// Ответ: {ok: true, result} или {ok: false, error, busy?}. Ответ ContentService уходит редиректом 302 — браузер проходит его сам.

const API_VERSION = 12; // страница шлёт свой номер; другой — «закрой и открой заново», чтобы старая страница не записала по-старому

// Действие: (req, user, write) → result. Всё, что пишет в таблицу, сначала зовёт write()
const API = {
  load: (req, user, write) => apiLoad_(reqTrip_(req, user), user, write, !!req.bin), // bin — и удалённую: её экран из «Корзины»
  // Новая запись (id нет) или правка той же строки. Курс фиксируется при записи: при правке прежний, если валюта та же.
  // Удалённая («Отменена») правится и остаётся удалённой; с restore — снова «Активна»
  save: (req, user, write) => {
    const trip = reqTrip_(req, user), me = access_(trip, user, write), key = tabOf_(req.kind);
    write();
    const old = req.id ? record_(key, req.id) : null, o = form_(req.kind, req.data || {}, trip, old);
    const off = old && norm_(old.status) === 'отменена' && !req.restore;
    o.rate = old && String(old.cur).trim().toUpperCase() === o.cur && Number(old.rate) > 0 ? old.rate : rates_(trip, write)[o.cur];
    const id = old ? old.id : Math.max(0, ...readRows_(key, 'id').map(r => Number(r.id) || 0)) + 1;
    const now = stamp_(trip); // одно на обе колонки: у новой записи «Записано» = «Изменено» — её не меняли
    writeRow_(key, Object.assign(old ? { row: old.row } : { id, by: me, created: now }, o, { status: off ? 'Отменена' : 'Активна', editedBy: me, edited: now }));
    return Object.assign({ id }, apiLoad_(trip, user, write));
  },
  // «Удалить» на странице. Строки не удаляются: статус «Отменена» (у события — «Отменено»), чтобы номера не повторялись, было видно, кто удалил,
  // и запись можно было восстановить (save, savePlan с restore)
  cancel: (req, user, write) => {
    const trip = reqTrip_(req, user), me = access_(trip, user, write), key = req.kind === 'plan' ? 'plan' : tabOf_(req.kind);
    const status = key === 'plan' ? 'Отменено' : 'Отменена';
    write();
    const old = record_(key, req.id);
    if (norm_(old.status) !== norm_(status)) writeRow_(key, { row: old.row, status, editedBy: me, edited: stamp_(trip) });
    return apiLoad_(trip, user, write);
  },
  // Своя сумма вместо «Имя: ?». Пишет только «Доли»: двое, вписавшие разом, не затрут друг друга, как затёрло бы сохранение всей формы
  fillShare: (req, user, write) => {
    const trip = reqTrip_(req, user), me = access_(trip, user, write);
    write();
    const old = record_('expenses', req.id), cur = String(old.cur).trim().toUpperCase(), total = Number(old.amount);
    if (norm_(old.status) === 'отменена') throw new Error('Расход удалён: сумму уже не вписать');
    const list = parseShares_(old.shares) || [], mine = list.find(s => norm_(s.name) === norm_(me));
    if (!mine) throw new Error('Тебя нет в этом расходе');
    if (!mine.wait) throw new Error('Твоя часть уже указана');
    const v = Number(req.amount), parts = splitExpense_(total, list, cur).parts || {};
    if (!(v > 0) || round_(v, decimals_(cur)) !== v) bad_('Моя часть');
    const left = round_(list.filter(s => s.amount == null && s.pct == null).reduce((a, s) => a + (parts[s.name] || 0), 0), decimals_(cur));
    if (v > left) throw new Error('Больше остатка: осталось ' + fmt_(left) + ' ' + cur);
    const next = normWait_(list.map(s => (s === mine ? { name: s.name, amount: v } : s)), total, cur), split = splitExpense_(total, next, cur);
    if (split.error) throw new Error(split.error);
    writeRow_('expenses', { row: old.row, shares: sharesText_(next), editedBy: me, edited: stamp_(trip) });
    return apiLoad_(trip, user, write);
  },
  // Стартовый экран: свои поездки с теми, кто едет, компания без Telegram ID (первым — сам), можно ли создать поездку и править компанию,
  // me — имя, с которым создатель войдёт в новую поездку. bin — удалённые («Завершена») поездки, где он есть; удалённые из компании — off. В таблицы не пишет
  home: (req, user) => {
    const { trips, past, all, canCreate } = companyOf_(user);
    const card = t => ({ id: t.id, name: t.name, start: t.start, end: t.end, curs: t.curs, chat: !!t.chat,
      people: going_(t.people).map(p => ({ name: p.name, nick: p.nick })) });
    return {
      trips: trips.map(card), bin: past.map(card),
      company: canCreate ? all.map(p => ({ key: p.key, name: p.name, nick: p.nick, sex: p.sex, bday: p.bday, ways: parseWays_(p.ways), me: p.me, off: p.off })) : [],
      canCreate, me: all[0].name, photos: photos_((canCreate ? all : []).concat(...trips.concat(past).map(t => t.people))),
    };
  },
  // 🗑 на экране поездки: «Завершена» — её нет ни в списках, ни у бота, а в «Корзине» её видят все её участники; restore — снова в списках. Ответ — как home
  delTrip: (req, user, write) => {
    const trip = tripById_(req.trip);
    if (!req.restore) access_(trip, user, write);
    else if (!trip || !trip.done || !allowed_(trip, user)) throw new Error(trip && !trip.done ? 'Поездка уже восстановлена: обнови страницу' : 'Нет доступа к поездке');
    write();
    saveTripRow_({ id: trip.id, done: req.restore ? '' : 'да' });
    return API.home(req, user);
  },
  // 🗑 на странице человека компании: «Удалён» в его строках «Компании» (нет строки — новая). Из компании и выбора для новой поездки он пропадает
  // у всех, кому виден через эти строки, в поездках остаётся. restore — снова в компании. Ответ — как home
  delPerson: (req, user, write) => {
    write();
    const { all, canCreate } = companyOf_(user), x = all.find(p => p.key === String(req.key));
    if (!canCreate) throw new Error('Компанию может править только участник одной из поездок');
    if (!x || x.me) throw new Error('Этого человека уже нет в компании: обнови страницу');
    savePerson_(user, all, x, { off: req.restore ? '' : 'да' });
    return API.home(req, user);
  },
  // 🗑 на странице человека из «Кто едет»: «Не едет» (going_) — его нет в «Кто едет» и в выборе для новых записей и плана, а в старых записях
  // и долгах он остаётся. Вернуть — правкой поездки (saveTrip): он снова в «Из компании». key — из компании: имя в поездке бывает другим
  leave: (req, user, write) => {
    const trip = reqTrip_(req, user);
    access_(trip, user, write);
    write();
    const x = companyOf_(user).all.find(p => p.key === String(req.key)), a = x && x.at.find(a => a.trip.id === trip.id);
    if (!a || a.p.away) throw new Error('Этого человека уже нет в поездке: обнови страницу');
    at_(trip);
    writeRow_('people', { row: a.p.row, away: 'да' });
    return apiLoad_(trip, user, write);
  },
  // Человек компании: новый (key нет) или правка. Правка меняет его сразу во всех поездках. Ответ — как home, key — кого сохранили.
  // trip — со страницы поездки: новый (＋ в «Кто едет») — ещё и в её «Участники», в load — она после записи
  savePerson: (req, user, write) => {
    write();
    const d = req.data || {}, { all, canCreate } = companyOf_(user), nick = cleanNick_(d.nick), name = String(d.name == null ? '' : d.name).trim();
    if (!canCreate) throw new Error('Компанию может править только участник одной из поездок');
    const x = req.key ? all.find(p => p.key === String(req.key)) : { name: '', id: '', nick: '', sex: '', at: [], rows: [] };
    if (!x) throw new Error('Этого человека уже нет в компании: обнови страницу');
    if (nick && !/^[a-z0-9_]{5,32}$/.test(nick) && nick !== cleanNick_(x.nick)) bad_('Ник');
    const sex = sex_(d.sex) || bad_('Пол'), bday = d.bday ? isoDate_(d.bday, 'День рождения') : '', ways = waysIn_(d.ways);
    if (bday && (bday < '1900' || bday > new Date().toISOString().slice(0, 10))) bad_('День рождения');
    const trip = req.trip ? tripById_(req.trip) : null;
    if (trip) access_(trip, user, write);
    // имя не меняли — в поездках, где человек записан иначе, оно остаётся своим
    const { row, name: put } = savePerson_(user, all, x, { name: name === x.name && name ? null : name, nick, sex, bday, ways });
    if (trip && !req.key) { at_(trip); writeRow_('people', { name: put, nick, sex, ways }); } // имя и ник savePerson_ проверил и по людям этой поездки
    return Object.assign({ key: req.key && req.key !== 'me' ? req.key : 'c:' + row }, API.home(req, user), trip ? { load: apiLoad_(trip, user, write) } : {});
  },
  // Новая поездка (trip нет) или правка своей, и удалённой: она остаётся удалённой. Новая: таблица на Диске владельца, вкладки, строка «Поездок», «Участники» —
  // выбранные и создатель (self: false — сам не едет). Всё, что может не пройти, проверяем до создания таблицы: иначе на Диске остались бы пустые таблицы
  saveTrip: (req, user, write) => {
    const d = req.data || {}, { all, canCreate } = companyOf_(user), old = req.trip ? tripById_(req.trip) : null;
    if (old) access_(old, user, write, true);
    else if (!canCreate) throw new Error('Создать поездку может только участник одной из поездок');
    write();
    const o = tripForm_(d), people = old ? readRows_('people', 'name') : [];
    if (old && readRows_('expenses', 'id').length + readRows_('returns', 'id').length) {
      if (o.curs[0] !== old.curs[0]) throw new Error('Основную валюту не поменять: в поездке уже есть записи');
      if (old.curs.some((c, i) => o.curs[i] !== c)) throw new Error('Валюты можно только добавить в конец');
    }
    // Новой валюте нужен курс ЦБ: без него поездка не откроется, пока владелец не впишет свой. Сменили основную — нужны все
    const main = !old || o.curs[0] !== old.curs[0], need = o.curs.filter(c => main || !old.curs.includes(c));
    const cbr = need.length && cbr_(), got = cbr ? mainRates_(cbr.rub, o.curs) : {}, miss = need.find(c => !(got[c] > 0));
    if (miss) throw new Error('ЦБ не дал курс ' + miss + ': проверь код валюты или попробуй позже');
    // Люди — только из компании: страница шлёт key, остальное (Telegram ID, ник, пол) — у сервера. back — его строка в этой поездке
    // с «Не едет» (убрали 🗑): её и возвращаем, а не вписываем второй раз
    const adds = (Array.isArray(d.people) ? d.people : bad_('Участники')).map(x => {
      const p = all.find(c => c.key === String(x && x.key));
      if (!p) throw new Error('Этого человека уже нет в компании: обнови страницу');
      const back = old && p.at.find(a => a.trip.id === old.id);
      return { name: p.name, id: p.id, nick: cleanNick_(p.nick), sex: p.sex, ways: p.ways, back: back && back.p.row };
    }).sort((a, b) => (a.id ? 1 : 0) - (b.id ? 1 : 0)); // с Telegram ID — после: register_ сам обойдёт занятое имя
    const names = people.slice();
    adds.filter(x => !x.id && !x.back).forEach(x => {
      x.name = freeName_(x.name, names);
      const twin = x.nick && names.find(p => cleanNick_(p.nick) === x.nick);
      if (twin) throw new Error('Ник @' + x.nick + ' уже у «' + twin.name + '»');
      names.push(x);
    });
    let id = old && old.id;
    if (!old) {
      id = String(Math.max(0, ...readTrips_().map(t => Number(t.id) || 0)) + 1);
      const book = SpreadsheetApp.create(o.name);
      setupTrip_(book.getId());
      SpreadsheetApp.flush(); // вкладки дальше читаются через Sheets API
      useTrip_({ sheet: book.getId() });
      o.sheet = book.getUrl();
    } else if (main) { // курсы и свои курсы были в прежней основной валюте: rates_ возьмёт новые у ЦБ
      readRows_('rates', 'cur').forEach(r => writeRow_('rates', { row: r.row, own: '', updated: '' }));
    }
    adds.forEach(x => (x.back ? writeRow_('people', { row: x.back, away: '' }) : x.id ? register_({ id: x.id, first_name: x.name, username: x.nick }, { sex: x.sex, ways: x.ways }) : writeRow_('people', { name: x.name, nick: x.nick, sex: x.sex, ways: x.ways })));
    // Создатель в «Участниках» и когда не едет: по строке его пускают в поездку, узнают в чате и не вписывают заново
    const self = all.find(p => p.me);
    if (!old) register_(Object.assign({}, user, { first_name: self.name }), { away: d.self === false ? 'да' : null, sex: self.sex, ways: self.ways });
    flushWrites_(); // доступ к новой поездке читает «Участников» отдельным запросом
    saveTripRow_(Object.assign(o, { id, curs: o.curs.join(', ') }));
    return Object.assign({ id }, apiLoad_(tripById_(id), user, write, true));
  },
  // Событие «Плана»: новое или правка той же строки. poll — опрос «Пойду / Не пойду» в чат поездки, один раз на событие; участников зовёт ответ на него.
  // Не ушёл — событие всё равно сохранено, странице — warning
  savePlan: (req, user, write) => {
    const trip = reqTrip_(req, user), me = access_(trip, user, write), d = req.data || {};
    write();
    const people = going_(readRows_('people', 'name')), names = people.map(p => p.name), text = v => String(v == null ? '' : v).trim().slice(0, 200);
    const link = String(d.link == null ? '' : d.link).trim();
    const o = { date: isoDate_(d.date), time: timeIn_(d.time, 'Время'), what: text(d.what) || bad_('Что'), where: text(d.where),
      link: !link || /^https?:\/\/\S+$/i.test(link) ? link : bad_('Ссылка'),
      tag: [].concat(d.tag || []).map(n => (names.includes(n) ? n : bad_('Участники'))).join(', '),
      note: String(d.note == null ? '' : d.note).trim().slice(0, 500) };
    const old = req.id ? record_('plan', req.id) : null;
    const off = old && norm_(old.status) === 'отменено' && !req.restore; // удалённое правится и остаётся удалённым, без опроса; с restore — снова «Активно»
    const id = old ? old.id : Math.max(0, ...readRows_('plan', 'id').map(r => Number(r.id) || 0)) + 1;
    writeRow_('plan', Object.assign(o, old ? { row: old.row } : { id, by: me }, { status: off ? 'Отменено' : 'Активно', editedBy: me, edited: stamp_(trip) }));
    let warning;
    if (d.poll && !off && !(old && String(old.poll).trim())) {
      // Под очередью, хоть это и Telegram: иначе два сохранения разом прислали бы в чат два опроса. Событие уже записано (tg_)
      const question = (dmy_(o.date) + (o.time ? ' ' + o.time : '') + ' — ' + [o.what, o.where].filter(Boolean).join(', ')).slice(0, 300);
      let res;
      try { res = trip.chat && tg_('sendPoll', { chat_id: trip.chat, question, options: [{ text: 'Пойду' }, { text: 'Не пойду' }], is_anonymous: false }); }
      catch (err) { console.error('Опрос: ' + err.message); } // сеть упала, а событие уже записано: ошибка странице дала бы повтор и второе событие
      if (!trip.chat) warning = 'Опрос не отправлен: у поездки нет чата';
      else if (!res) warning = 'Опрос не отправлен: Telegram его не принял, попробуй сохранить ещё раз';
      else {
        writeRow_('plan', { row: record_('plan', id).row, poll: res.poll.id });
        setProp_('POLL_' + res.poll.id, trip.id + ':' + id); // по нему ответ на опрос находит событие
        // в самом опросе упоминания не работают. Не ушло — опрос уже в чате, событие записано: только в журнал
        const who = tagged_(o.tag, people), ask = name => 'Ждём ответ: ' + who.map(name).join(', ');
        try { if (who.length) sendSafe_({ chat_id: trip.chat, text: ask(mention_), reply_parameters: { message_id: res.message_id, allow_sending_without_reply: true } }, ask(p => p.name)); }
        catch (err) { console.error('Участники опроса: ' + err.message); }
      }
    }
    return Object.assign({ id }, apiLoad_(trip, user, write), warning ? { warning } : {});
  },
  rename: (req, user, write) => {
    const trip = reqTrip_(req, user);
    access_(trip, user, write);
    write();
    // имя у человека одно: меняется во всех его поездках и в «Компании»
    const { all } = companyOf_(user), x = all.find(p => p.at.some(a => a.trip.id === trip.id && norm_(a.p.name) === norm_(req.old)));
    if (!x) throw new Error('«' + req.old + '» нет в «Участниках»');
    savePerson_(user, all, x, { name: String(req.name == null ? '' : req.name) });
    return apiLoad_(trip, user, write); // me — уже новое имя, если переименовал себя
  },
  // В таблицу не пишет: очередь нужна, только если это первые курсы за день или новый человек. text — со страницы, если там его
  // поправили (debtMentions_), иначе — как сейчас в долгах (tripDebts_)
  sendDebts: (req, user, write) => {
    const trip = reqTrip_(req, user);
    access_(trip, user, write);
    const rates = rates_(trip, write), cur = trip.curs.includes(req.cur) ? req.cur : bad_('Валюта');
    if (!trip.chat) throw new Error('У поездки нет чата: впиши его ID в «Поездки»');
    const own = req.text == null ? null : String(req.text).trim();
    if (own != null && (!own || own.length > 4096)) bad_('Текст для чата'); // длиннее Telegram не примет
    const text = html => (own == null ? tripDebts_(trip, rates, cur, html) : html ? debtMentions_(own, readRows_('people', 'name')) : own), msg = { chat_id: trip.chat, text: text(true) }, bot = prop_('BOT_USERNAME');
    // В группе кнопку приложения Telegram не разрешает — кнопка-ссылка открывает его сразу на балансе этой поездки
    if (bot) msg.reply_markup = { inline_keyboard: [[{ text: 'Открыть баланс', url: 'https://t.me/' + bot + '?startapp=' + trip.id + '-balance' }]] };
    if (!sendSafe_(msg, text(false))) throw new Error('Telegram не принял сообщение, попробуй ещё раз');
    return {};
  },
  // План на день — в чат по кнопке: текст со страницы (planText_, как утром, или как его поправили). План в таблице и утренний он не меняет
  sendPlan: (req, user, write) => {
    const trip = reqTrip_(req, user), text = String(req.text == null ? '' : req.text).trim();
    access_(trip, user, write);
    if (!trip.chat) throw new Error('У поездки нет чата: впиши его ID в «Поездки»');
    if (!text || text.length > 4096) bad_('Текст для чата'); // длиннее Telegram не примет
    if (!tg_('sendMessage', { chat_id: trip.chat, text })) throw new Error('Telegram не принял сообщение, попробуй ещё раз');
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

// Тестовый режим страницы зовёт его сам, с выдуманным user; busy там — исключение BUSY (Sheets.js).
// Очередь — только у записи (как в padel): компания, открывшая приложение разом, читает параллельно, а не по одному
function apiRun_(req, user) {
  if (Number(req.v) !== API_VERSION) throw new Error('Приложение обновилось: закрой и открой заново');
  const action = own_(API, req.action) ? API[req.action] : null;
  if (!action) throw new Error('Неизвестное действие: ' + req.action);
  return queue_(25000, write => action(req, user, write));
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
// Фото для кружков страницы: имя → картинка. Только то, что положил бот (photo_), — не ссылки, вписанные руками
function photos_(list) {
  return Object.fromEntries(list.filter(p => /^data:image\/jpeg;base64,[\w+/=]+$/.test(p.photo)).map(p => [norm_(p.name), p.photo]));
}
function reqTrip_(req, user) { return req.trip ? tripById_(req.trip) : myTrips_(user)[0] || null; }

// Баланс страница считает сама из expenses, returns и rates тем же Logic.js — сервер отдаёт только строки.
// people — кто едет: me не едущего в нём нет; away — остальные строки «Участников»: их старые записи и долги считаются.
// bin — пустить и в удалённую («Завершена»): trip.done
function apiLoad_(trip, user, write, bin) {
  const me = access_(trip, user, write, bin), rates = rates_(trip, write);
  // Незнакомое имя в расходе или возврате (правка руками) — новый участник: строка сразу в долгах, а лишнего удаляют из «Участников» и правят запись
  if (strangers_().length) { write(); strangers_().forEach(name => writeRow_('people', { name })); }
  const everyone = readRows_('people', 'name'), people = going_(everyone);
  // Событию, вписанному руками, — ID: по нему его правят, отменяют и находят опрос. Очередь — только если такие есть, как у курсов
  const noId = () => readRows_('plan', 'what').filter(p => p.id === '');
  if (noId().length) {
    write();
    let max = Math.max(0, ...readRows_('plan', 'id').map(p => Number(p.id) || 0));
    noId().forEach(p => writeRow_('plan', { row: p.row, id: ++max }));
  }
  const rows = key => readRows_(key, 'id').map(r =>
    Object.assign(r, { date: isoOf_(r.date), status: canon_(r.status, ['Активна', 'Отменена']), created: isoOf_(r.created, true), edited: isoOf_(r.edited, true) }));
  // заголовок курсов: на какой день курс ЦБ и у каких валют вписан свой (основная — всегда 1)
  const R = readRows_('rates', 'cur').filter(r => trip.curs.slice(1).includes(String(r.cur).trim().toUpperCase()));
  const expenses = rows('expenses'), returns = rows('returns'), list = v => String(v).split(',').map(s => s.trim()).filter(Boolean);
  return {
    today: today_(trip), me, bot: prop_('BOT_USERNAME') || '',
    trip: { id: trip.id, name: trip.name, curs: trip.curs, start: trip.start, end: trip.end, tz: trip.tz,
      morning: trip.morning == null ? '' : hhmm_(trip.morning / 1440), chat: !!trip.chat, done: trip.done },
    people: people.map(p => ({ name: p.name, nick: p.nick, ways: parseWays_(p.ways) })), // ways — куда ему переводить: «Отдать», возвраты
    away: everyone.filter(p => p.away).map(p => ({ name: p.name, nick: p.nick, ways: parseWays_(p.ways) })),
    sex: Object.fromEntries(everyone.filter(p => sex_(p.sex)).map(p => [norm_(p.name), sex_(p.sex)])), // и не едущих: они записывают и правят
    photos: photos_(everyone),
    rates, expenses, returns,
    cbrDay: R.map(r => isoOf_(r.day)).filter(Boolean).sort().pop() || '', ownRates: R.filter(r => num_(r.own) > 0).map(r => String(r.cur).trim().toUpperCase()),
    plan: readRows_('plan', 'what').map(p => Object.assign(p, { // и удалённые («Отменено»): в «Плане» страница рисует их зачёркнутыми
      date: isoOf_(p.date), time: hhmm_(p.time), tag: list(p.tag), going: list(p.going), notGoing: list(p.notGoing),
      poll: String(p.poll).trim() !== '', status: canon_(p.status || 'Активно', ['Активно', 'Отменено']), edited: isoOf_(p.edited, true) })),
  };
}

// ---------- Проверка того, что пришло со страницы ----------
// Таблицу пишет только этот код, поэтому всё из формы проверяем здесь, а не верим странице

function bad_(field) { throw new Error('Проверь поле «' + field + '»'); }

// «Куда переводить» со страницы: [{cur, bank, num}] → текст ячейки, строка на способ (parseWays_). Поля нет — не меняем (null)
function waysIn_(list) {
  if (list == null) return null;
  if (!Array.isArray(list) || list.length > 10) bad_('Куда переводить');
  return list.map(w => {
    const [cur, bank, num] = ['cur', 'bank', 'num'].map(k => String(w && w[k] != null ? w[k] : '').trim());
    if (!/^[A-Za-z]{3}$/.test(cur) || !bank || !num || bank.length > 40 || num.length > 40 || /[;\r\n]/.test(bank + num)) bad_('Куда переводить');
    return cur.toUpperCase() + '; ' + bank + '; ' + num;
  }).join('\n');
}
// Ячейка «Куда переводить» → [{cur, bank, num}]. Строку не из трёх частей (правка руками) пропускаем
function parseWays_(v) {
  return String(v == null ? '' : v).split(/\r?\n/).map(s => s.split(';').map(x => x.trim()))
    .filter(a => a.length === 3 && /^[A-Za-z]{3}$/.test(a[0]) && a[1] && a[2]).map(([cur, bank, num]) => ({ cur: cur.toUpperCase(), bank, num }));
}

function isoDate_(v, field = 'Дата') {
  const s = String(v || ''), d = new Date(s + 'T00:00:00Z');
  return /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : bad_(field); // 31.02 и подобное — нет
}

// «9:05» или пусто → «9:05» или ''. Таблица (USER_ENTERED) сделает из него время, minutes_ прочитает и то и другое
function timeIn_(v, field) {
  const s = String(v == null ? '' : v).trim();
  return !s ? '' : /^\d{1,2}:\d\d$/.test(s) && minutes_(s) !== null ? hhmm_(s) : bad_(field);
}

// Поля поездки из формы → {name, start, end, tz, curs: [...], morning}
function tripForm_(d) {
  const name = String(d.name == null ? '' : d.name).trim().slice(0, 100) || bad_('Название');
  const start = isoDate_(d.start, 'Начало'), end = isoDate_(d.end, 'Конец'), tz = String(d.tz == null ? '' : d.tz).trim();
  // Utilities.formatDate незнакомый пояс молча считает GMT, а Intl на нём падает
  try { Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch (err) { bad_('Часовой пояс'); }
  const curs = Array.isArray(d.curs) ? d.curs.map(c => String(c).trim().toUpperCase()) : [];
  if (!curs.length || curs.some((c, i) => !/^[A-Z]{3}$/.test(c) || curs.indexOf(c) !== i)) bad_('Валюты');
  return { name, start, end: end < start ? bad_('Конец') : end, tz, curs, morning: timeIn_(d.morning, 'План на день') };
}

function amount_(d, key, field) { const v = Number(d[key]); return isFinite(v) && v > 0 ? v : bad_(field); }

function tabOf_(kind) { return kind === 'expense' ? 'expenses' : kind === 'return' ? 'returns' : bad_('Вид записи'); }

function record_(key, id) {
  const r = readRows_(key, 'id').find(x => Number(x.id) === Number(id));
  if (!r) throw new Error('Этой записи уже нет');
  return r;
}

// Форма → поля строки. Имена — тех, кто едет (going_), и не едущих, уже записанных в этой записи old: правка их не теряет.
// Валюта — из валют поездки. Доли и плательщиков пишем всегда списком имён: «пусто = все» добавило бы к старым расходам тех, кто пришёл в поездку позже
function form_(kind, d, trip, old) {
  const was = old ? [old.payer, old.shares, old.from, old.to].flatMap(t => (parseShares_(t) || []).map(s => norm_(s.name))) : [];
  const names = readRows_('people', 'name').filter(p => !p.away || was.includes(norm_(p.name))).map(p => p.name);
  const person = (v, field) => (names.includes(v) ? v : bad_(field));
  const cur = trip.curs.includes(d.cur) ? d.cur : bad_('Валюта');
  // Точнее валюты (у процентов — сотых) нельзя: в таблице и в тексте долей число округлилось бы не так, как его проверили
  const exact = (v, digits, field) => (round_(v, digits) === v ? v : bad_(field));
  const o = { date: isoDate_(d.date), amount: exact(amount_(d, 'amount', 'Сумма'), decimals_(cur), 'Сумма'), cur };
  if (kind === 'return') {
    Object.assign(o, { from: person(d.from, 'Кто'), to: person(d.to, 'Кому') });
    return o.from === o.to ? bad_('Кому') : o;
  }
  // Доли и плательщики — один формат («Аня: 300 000; Борис»): те же правила точности, вместе — ровно весь расход.
  // «Впишет сам» ({name, wait}) — только у долей
  const parts = (list, field, label, wait, what) => {
    if (!Array.isArray(list)) bad_(field);
    const out = normWait_(list.map(s => {
      const name = person(s && s.name, field), has = k => s[k] !== '' && s[k] != null;
      return has('amount') ? { name, amount: exact(Number(s.amount), decimals_(cur), label + name) }
        : has('pct') ? { name, pct: exact(Number(s.pct), 2, label + name) } : wait && s.wait ? { name, wait: true } : { name };
    }), o.amount, cur);
    const split = splitExpense_(o.amount, out, cur, what);
    if (split.error) throw new Error(split.error);
    return sharesText_(out);
  };
  const shares = parts(d.shares, 'Участвовал', 'Доля: ', true);
  return Object.assign(o, { what: String(d.what == null ? '' : d.what).trim().slice(0, 200),
    payer: parts(d.payers && d.payers.length ? d.payers : null, 'Платил', 'Платил: ', false, 'Суммы плательщиков'), shares,
    note: String(d.note == null ? '' : d.note).trim().slice(0, 500) });
}
