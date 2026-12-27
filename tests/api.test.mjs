// node tests/api.test.mjs — сервер на подделках Google и Telegram (tests/fakes.js).
// Разделы — отдельные блоки { } со своей подделкой (world()); новый раздел — перед последней строкой.
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import Fakes from './fakes.js';

const dir = new URL('../apps-script/', import.meta.url);
const sources = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(new URL(f, dir), 'utf8'));
const quiet = { log() {}, warn() {}, error() {} };
// Новый запуск скрипта: кэши уровня файла пустые, как у каждого запроса в Apps Script
const run = fake => Fakes.load(sources, fake.globals);

// Подделка с ключами, как их вписал владелец. Главная таблица — 'main'
function world() {
  const fake = Fakes.create({ crypto, console: quiet });
  Object.assign(fake.props, { TELEGRAM_TOKEN: 'T', WEBAPP_URL: 'https://example.com/exec' });
  return fake;
}

// Поездки, как их заводит владелец: «Настроить», строки в «Поездках», ещё раз «Настроить» — появились вкладки, затем «Участники».
// Первая лежит в самой главной таблице (как тестовая таблица), вторая — отдельной таблицей по ссылке, третья завершена
function setupTrips(fake) {
  run(fake).setup();
  fake.book('trip-2');
  const day = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
  const trip = (id, name, sheet, chat, more) => fake.addRow('main', 'Поездки', Object.assign({ ID: id, Название: name, Таблица: sheet, Чат: chat,
    Начало: day(-3), Конец: day(10), 'Часовой пояс': 'Asia/Ho_Chi_Minh', Валюты: 'VND, USD, RUB', 'Утренний план': '8:00' }, more));
  trip(1, 'Тестовая поездка', 'main', -101);
  trip(2, 'Вторая поездка', 'https://example.com/spreadsheets/d/trip-2/edit', -102);
  trip(3, 'Прошлая поездка', 'trip-old', -103, { Начало: day(-60), Конец: day(-50), Завершена: 'да' });
  run(fake).setup();
  const person = (sheet, name, id, nick = '') => fake.addRow(sheet, 'Участники', { Имя: name, 'Telegram ID': id, Ник: nick });
  person('main', 'Аня', 1); person('main', 'Борис', 2, 'boris'); person('main', 'Вера', 3);
  person('trip-2', 'Аня', 1); person('trip-2', 'Глеб', 4);
  return run(fake).readTrips_();
}

// ---------- хранение ----------
{
  const fake = world();
  const [t1, t2] = setupTrips(fake);
  const TRIP_TABS = ['Участники', 'Расходы', 'Возвраты', 'Курсы', 'План', 'Инфо'];
  const tabs = id => Object.keys(fake.book(id).tabs);

  // setup: «Поездки» и вкладки двух поездок, пустой «Лист1» убран, завершённая не открывается
  assert.equal(fake.props.MAIN_SHEET_ID, 'main');
  assert.deepEqual(tabs('main'), ['Поездки', 'Компания'].concat(TRIP_TABS));
  assert.deepEqual(tabs('trip-2'), TRIP_TABS);
  assert.equal(fake.books['trip-old'], undefined);
  assert.deepEqual(fake.tab('main', 'Поездки')[0], ['ID', 'Название', 'Таблица', 'Чат', 'Начало', 'Конец', 'Часовой пояс', 'Валюты', 'Утренний план', 'Завершена']);
  assert.deepEqual(fake.tab('trip-2', 'Расходы')[0], ['ID', 'Дата', 'За что', 'Сумма', 'Валюта', 'Курс', 'Платил', 'Доли', 'Статус', 'Записал', 'Записано', 'Изменил', 'Изменено', 'Комментарий']);
  assert.deepEqual(fake.tab('trip-2', 'Инфо'), [], 'у «Инфо» заголовков нет');
  assert.deepEqual([t1.id, t1.sheet, t2.sheet], [1, 'main', 'https://example.com/spreadsheets/d/trip-2/edit']);
  assert.equal(fake.logs.some(l => /нет доступа/.test(l)), false);
  // Telegram: webhook с секретом, кнопка меню на страницу с адресом сервера, имя бота; триггер один, хоть setup и запускали дважды
  const calls = m => fake.sent.filter(x => x.method === m);
  const s0 = run(fake);
  assert.deepEqual(calls('setWebhook').at(-1), { method: 'setWebhook', url: 'https://example.com/exec?s=' + s0.webhookSecret_(), allowed_updates: ['message', 'poll_answer'] });
  assert.equal(calls('setChatMenuButton').at(-1).menu_button.web_app.url, s0.PAGE_URL + '?api=' + encodeURIComponent('https://example.com/exec'));
  assert.equal(fake.props.BOT_USERNAME, 'test_trip_bot');
  assert.deepEqual(fake.triggers.map(t => t.fn + ' ' + t.minutes), ['tick 5']);
  assert.match(fake.logs.at(-1), /Бот @test_trip_bot подключён/);

  // Ещё раз «Настроить» ничего не портит: данные, переставленные руками колонки и «Инфо» на месте
  fake.addRow('trip-2', 'План', { Дата: new Date(2026, 11, 13), Время: 0.375, Что: 'Выезд' });
  fake.tab('trip-2', 'Инфо').push(['Отель', 'ул. Выдуманная, 1']);
  fake.tab('trip-2', 'Курсы')[0].reverse();
  const before = JSON.stringify(fake.books);
  run(fake).setup();
  assert.equal(JSON.stringify(fake.books), before);
  assert.equal(fake.triggers.length, 1);

  // Две поездки в одном запуске: useTrip_ переключает таблицу, кэши и не теряет записи прежней.
  // Колонки — по заголовкам: «За что» и «Сумма» переставлены руками, «Изменено» пропало и допишется справа
  const head = fake.tab('main', 'Расходы')[0];
  [head[2], head[3]] = [head[3], head[2]];
  head.splice(head.indexOf('Изменено'), 1);
  let s = run(fake);
  s.useTrip_(t1);
  assert.deepEqual(s.readRows_('people', 'name').map(p => [p.name, p.id, p.nick]), [['Аня', 1, ''], ['Борис', 2, 'boris'], ['Вера', 3, '']]);
  s.writeRow_('expenses', { id: 1, date: '2026-12-13', what: '=1+1', amount: 500000, cur: 'VND', rate: 1, payer: 'Аня', shares: 'Аня; Борис',
    status: 'Активна', by: 'Аня', editedBy: 'Аня', edited: '2026-12-13 08:05' });
  s.useTrip_(t2);
  assert.deepEqual(s.readRows_('people', 'name').map(p => p.name), ['Аня', 'Глеб']);
  s.writeRow_('returns', { id: 1, date: '2026-12-14', from: 'Глеб', to: 'Аня', amount: 10, cur: 'USD', rate: 25000, status: 'Активна', by: 'Глеб' });
  s.flushWrites_();
  assert.equal(fake.tab('main', 'Расходы')[0].at(-1), 'Изменено');
  const [cells] = fake.rowsOf('main', 'Расходы');
  assert.ok(cells['Дата'] instanceof Date && cells['Изменено'] instanceof Date, 'дата записана датой, а не текстом');
  assert.deepEqual([cells['За что'], cells['Сумма']], ['=1+1', 500000], '«=1+1» записан текстом, а не формулой');
  assert.equal(fake.rowsOf('trip-2', 'Расходы').length, 0);
  assert.deepEqual(fake.rowsOf('trip-2', 'Возвраты').map(r => [r['Кто'], r['Кому'], r['Сумма']]), [['Глеб', 'Аня', 10]]);
  // без ' подделка падает, как упала бы проверка: значит, проверка выше не пустая
  assert.throws(() => fake.globals.Sheets.Spreadsheets.Values.batchUpdate({ data: [{ range: "'Расходы'!R2C1:R2C1", values: [['=1+1']] }] }, 'main'), /формулой/);

  // Строка с датой туда и обратно: следующий запуск читает то же
  s = run(fake);
  s.useTrip_(t1);
  const [e] = s.readRows_('expenses', 'id');
  assert.deepEqual([e.row, s.isoOf_(e.date), s.isoOf_(e.edited, true), e.what, e.amount, e.shares], [2, '2026-12-13', '2026-12-13 08:05', '=1+1', 500000, 'Аня; Борис']);
  // «Изменено» пишут в поясе поездки
  assert.equal(fake.globals.Utilities.formatDate(new Date(Date.UTC(2026, 11, 13, 1, 5)), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm'), '2026-12-13 08:05');
  // Правка пишет только переданные поля: остальное, в том числе поправленное руками, на месте
  fake.tab('main', 'Расходы')[1][fake.tab('main', 'Расходы')[0].indexOf('Доли')] = 'Аня; Борис; Вера';
  s = run(fake);
  s.useTrip_(t1);
  s.writeRow_('expenses', { row: 2, status: 'Отменена', editedBy: 'Вера', edited: '2026-12-14 09:30' });
  s.flushWrites_();
  const [after] = fake.rowsOf('main', 'Расходы');
  assert.deepEqual([after['Статус'], after['Изменил'], after['Доли'], after['За что']], ['Отменена', 'Вера', 'Аня; Борис; Вера', '=1+1']);
  const raw = fake.globals.Sheets.Spreadsheets.Values.get('main', "'Расходы'").values;
  assert.equal(run(fake).isoOf_(raw[1][raw[0].indexOf('Изменено')], true), '2026-12-14 09:30');

  // Webhook с неверным секретом ничего не делает и ничего не возвращает; с верным — доходит до onUpdate_
  const got = [];
  const spy = () => Fakes.load(sources.concat('function onUpdate_(u) { got.push(u); }'), Object.assign({ got }, fake.globals));
  const update = { update_id: 1, message: { message_id: 1, chat: { id: -101, type: 'group' }, from: { id: 1, first_name: 'Аня' }, text: 'привет' } };
  const post = secret => spy().doPost({ parameter: { s: secret }, postData: { contents: JSON.stringify(update) } });
  const state = () => JSON.stringify([fake.books, fake.props, fake.sent, fake.cache, fake.web.log]);
  const was = state();
  assert.equal(post('wrong'), undefined);
  assert.equal(post(''), undefined);
  assert.deepEqual(got, []);
  assert.equal(state(), was);
  assert.equal(post(s0.webhookSecret_()), undefined, 'Telegram ждёт пустой ответ 200');
  assert.deepEqual(got, [update]);
}

// ---------- setup с ненастоящим токеном и недоступной таблицей ----------
{
  const fake = world();
  fake.props.TELEGRAM_TOKEN = 'not-a-token';
  for (const m of ['setWebhook', 'setChatMenuButton', 'getMe']) fake.fail[m] = 'Not Found';
  run(fake).setup();
  fake.addRow('main', 'Поездки', { ID: 1, Название: 'Тестовая поездка', Таблица: 'no-access' });
  fake.addRow('main', 'Поездки', { ID: 2, Название: 'Вторая поездка', Таблица: 'trip-2' });
  fake.book('trip-2');
  run(fake).setup();
  assert.equal(fake.tab('trip-2', 'Участники').length, 1, 'вкладки второй поездки созданы, хоть первая и недоступна');
  assert.equal(fake.triggers.length, 1);
  assert.equal(fake.props.BOT_USERNAME, undefined);
  const log = fake.logs.join('\n');
  assert.match(log, /Telegram setWebhook: .*Not Found/);
  assert.match(log, /Поездка 1: нет доступа к таблице/);
  assert.match(log, /Telegram не принял токен/);
}

// ---------- запасная отправка: упоминание не принято — те же имена текстом ----------
{
  const fake = world();
  fake.fail.sendMessage = p => p.parse_mode && "Bad Request: can't parse entities";
  const res = run(fake).sendSafe_({ chat_id: -101, text: '<a href="tg://user?id=2">Борис</a> → Аня' }, 'Борис → Аня');
  assert.ok(res.message_id);
  assert.deepEqual(fake.sent.map(m => [m.parse_mode, m.text]), [['HTML', '<a href="tg://user?id=2">Борис</a> → Аня'], [undefined, 'Борис → Аня']]);
}

// Прошло больше 6 часов: кэш пуст (подделка срок жизни не считает)
const later = fake => Object.keys(fake.cache).forEach(k => delete fake.cache[k]);
// Очередь, как её делает queue_ (Sheets.js): первый write() встаёт в очередь и сразу перечитывает таблицу (reread_), следующие ничего не делают.
// taken — сколько раз звали; during — что успел записать соседний запрос, пока этот ждал
const queue = (s, during) => { const w = () => { if (w.taken++) return; if (during) during(); s.reread_(); }; w.taken = 0; return w; };

// ---------- доступ ----------
{
  const fake = world();
  setupTrips(fake);
  const anya = { id: 1, first_name: 'Аня' }, vera = { id: 3, first_name: 'Вера' }, gleb = { id: 4, first_name: 'Глеб' };
  const dina = { id: 5, first_name: 'Дина', last_name: 'Дмитриева', username: 'Dina_Trip' };
  const people = id => fake.rowsOf(id, 'Участники').map(p => [p['Имя'], p['Telegram ID'], p['Ник']]);
  const asks = () => fake.sent.filter(m => m.method === 'getChatMember').length;
  const T = fake.tab('main', 'Поездки'), tc = h => T[0].indexOf(h);

  // «Поездки» разобраны: ID текстом, валюты списком, даты, утро в минутах. Кэш 5 минут: правка руками видна, когда он истёк
  let s = run(fake);
  const [t1, , t3] = s.trips_();
  assert.deepEqual([t1.id, t1.name, t1.chat, t1.curs, t1.tz, t1.morning, t1.done, t3.done],
    ['1', 'Тестовая поездка', '-101', ['VND', 'USD', 'RUB'], 'Asia/Ho_Chi_Minh', 480, false, true]);
  assert.ok(/^\d{4}-\d\d-\d\d$/.test(t1.start) && t1.start < s.today_(t1) && s.today_(t1) < t1.end);
  assert.deepEqual([s.tripById_(2).name, s.tripById_('2').id, s.tripByChat_(-102).id, s.tripById_(7), s.tripByChat_(-103)],
    ['Вторая поездка', '2', '2', null, null], 'чат завершённой поездки — уже не её');
  T[1][tc('Название')] = 'Вьетнам';
  assert.equal(run(fake).tripById_(1).name, 'Тестовая поездка');
  later(fake);
  assert.equal(run(fake).tripById_(1).name, 'Вьетнам');

  // Чужой — отказ, в очередь не вставал. Завершённая и неизвестная поездка — отказ и своим
  s = run(fake);
  let w = queue(s);
  assert.throws(() => s.access_(s.tripById_(1), dina, w), /Нет доступа к поездке/);
  assert.equal(asks(), 1, 'про чужую спросили Telegram');
  assert.throws(() => s.access_(s.tripById_(3), anya, w), /Нет доступа к поездке/);
  assert.throws(() => s.access_(s.tripById_(7), anya, w), /Нет доступа к поездке/);
  // Свой по Telegram ID — без очереди и без вопроса Telegram
  assert.equal(s.access_(s.tripById_(1), anya, w), 'Аня');
  assert.equal(s.access_(s.tripById_(2), anya, w), 'Аня');
  assert.deepEqual([w.taken, asks()], [0, 1]);
  // Telegram не ответил про чужого (бот не админ чата) — тот же отказ
  fake.fail.getChatMember = 'Bad Request: member list is inaccessible';
  assert.throws(() => s.access_(s.tripById_(1), dina, w), /Нет доступа к поездке/);
  delete fake.fail.getChatMember;

  // Участник чата пущен и вписан именем из Telegram; дальше узнаётся по ID, без очереди
  fake.members['-101:4'] = 'member';
  s = run(fake);
  w = queue(s);
  assert.equal(s.access_(s.tripById_(1), gleb, w), 'Глеб');
  assert.equal(w.taken, 1);
  s.flushWrites_();
  assert.deepEqual(people('main').at(-1), ['Глеб', 4, '']);
  s = run(fake);
  w = queue(s);
  assert.equal(s.access_(s.tripById_(1), gleb, w), 'Глеб');
  assert.equal(w.taken, 0);

  // Вписанный заранее @ник (без @ и регистра) привязан к своей строке, второй строки нет
  fake.addRow('main', 'Участники', { Имя: 'Дина', Ник: '@dina_trip' });
  s = run(fake);
  assert.equal(s.access_(s.tripById_(1), dina, queue(s)), 'Дина');
  s.flushWrites_();
  assert.deepEqual(people('main').filter(p => p[0] === 'Дина' || p[1] === 5), [['Дина', 5, '@dina_trip']]);

  // Пока ждал очередь, соседний запрос уже вписал этого человека: после очереди таблица перечитана, второй строки нет
  fake.members['-101:6'] = 'member';
  s = run(fake);
  const sasha = { id: 6, first_name: 'Саша', last_name: 'Котова' };
  assert.equal(s.access_(s.tripById_(1), sasha, queue(s, () => fake.addRow('main', 'Участники', { Имя: 'Саша', 'Telegram ID': 6 }))), 'Саша');
  s.flushWrites_();
  assert.deepEqual(people('main').filter(p => p[1] === 6), [['Саша', 6, '']]);

  // Два «Саши» — разные имена: с первой буквой фамилии, потом с номером; регистр не важен. Без «: ; ,» и не длиннее 30 знаков
  const join = u => { fake.members['-101:' + u.id] = 'member'; const r = run(fake), name = r.access_(r.tripById_(1), u, queue(r)); r.flushWrites_(); return name; };
  assert.equal(join({ id: 7, first_name: 'саша', last_name: 'Кузнецов', username: 'sasha_k' }), 'саша К.');
  assert.equal(join({ id: 8, first_name: 'Саша', last_name: 'Ким' }), 'Саша 2');
  assert.equal(join({ id: 9, first_name: ' Саша ' }), 'Саша 3');
  assert.equal(join({ id: 10, first_name: 'Мария-Луиза: Анна; Виктория, Елизавета' }), 'Мария-Луиза Анна Виктория Елиз');
  assert.deepEqual(people('main').filter(p => p[1] >= 6), [['Саша', 6, ''], ['саша К.', 7, 'sasha_k'], ['Саша 2', 8, ''], ['Саша 3', 9, ''],
    ['Мария-Луиза Анна Виктория Елиз', 10, '']]);

  // Поездки для лички: незавершённые, куда пускают; сначала идущая, потом ближайшая.
  // Недоступная таблица не мешает остальным, текущая поездка не меняется
  const day = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
  T[1][tc('Начало')] = day(20);
  T[1][tc('Конец')] = day(30);
  fake.addRow('main', 'Поездки', { ID: 4, Название: 'Без доступа', Таблица: 'no-access', Чат: -104 });
  later(fake);
  s = run(fake);
  s.access_(s.tripById_(1), anya, queue(s));
  assert.deepEqual(s.myTrips_(anya).map(t => t.id), ['2', '1']);
  assert.deepEqual(s.readRows_('people', 'name').slice(0, 3).map(p => p.name), ['Аня', 'Борис', 'Вера']);
  assert.match(fake.logs.join('\n'), /Поездка 4: /);
  assert.deepEqual(s.myTrips_({ id: 11, first_name: 'Ира' }), []);
  // Ответ Telegram помним 6 часов: Вера из чата второй поездки пускается и после выхода из него, пока ответ не истёк
  fake.members['-102:3'] = 'member';
  assert.deepEqual(run(fake).myTrips_(vera).map(t => t.id), ['2', '1']);
  const asked = asks();
  delete fake.members['-102:3'];
  assert.deepEqual(run(fake).myTrips_(vera).map(t => t.id), ['2', '1']);
  assert.equal(asks(), asked);
  later(fake);
  assert.deepEqual(run(fake).myTrips_(vera).map(t => t.id), ['1']);

  // rename_ переписал все колонки: «Участники», Расходы (Платил, Доли, Записал, Изменил), Возвраты (Кто, Кому, Записал, Изменил),
  // План (Кого тегнуть, Идут, Не идут, Записал, Изменил; строка без ID — тоже).
  // «аня», поправленная руками, — тоже; остальной текст долей, чужие имена и другая поездка не тронуты
  const spend = o => fake.addRow('main', 'Расходы', Object.assign({ 'За что': 'Ужин', Сумма: 900000, Валюта: 'VND', Курс: 1, Статус: 'Активна' }, o));
  const back = o => fake.addRow('main', 'Возвраты', Object.assign({ Сумма: 10, Валюта: 'USD', Курс: 25000, Статус: 'Активна' }, o));
  spend({ ID: 1, Платил: 'Аня', Доли: 'Аня: 500 000; Борис: 20%; Вера', Записал: 'Аня', Изменил: 'аня' });
  spend({ ID: 2, Платил: 'Борис: 5; аня', Доли: 'Борис;аня', Статус: 'Отменена', Записал: 'Борис', Изменил: 'Борис' });
  spend({ ID: 3, Платил: 'Борис', Доли: 'Борис: 100 000; аня: ?; Вера: ?', Записал: 'Борис', Изменил: 'Борис' });
  fake.addRow('main', 'План', { ID: 1, Что: 'Музей', 'Кого тегнуть': 'Аня, Борис', Идут: 'Борис, аня', 'Не идут': 'Вера', Записал: 'Аня', Изменил: 'Аня' });
  fake.addRow('main', 'План', { Что: 'Ужин', 'Кого тегнуть': '@boris, аня' });
  back({ ID: 1, Кто: 'Борис', Кому: 'Аня', Записал: 'Аня', Изменил: 'Аня' });
  back({ ID: 2, Кто: 'Аня', Кому: 'Вера', Записал: 'Вера', Изменил: 'Вера' });
  s = run(fake);
  s.access_(s.tripById_(1), anya, queue(s));
  assert.throws(() => s.rename_('Аня', ' борис '), /Имя «Борис» уже занято/);
  for (const bad of ['  ', 'Аня; Борис', 'Аня: 5', 'А'.repeat(31)]) assert.throws(() => s.rename_('Аня', bad), /до 30 знаков, без/);
  assert.throws(() => s.rename_('Петя', 'Пётр'), /«Петя» нет в «Участниках»/);
  assert.equal(s.rename_('Аня', ' Анна '), 'Анна');
  s.flushWrites_();
  const cells = (tab, cols) => fake.rowsOf('main', tab).map(r => cols.map(c => r[c]));
  assert.deepEqual(cells('Расходы', ['Платил', 'Доли', 'Записал', 'Изменил', 'Статус']),
    [['Анна', 'Анна: 500 000; Борис: 20%; Вера', 'Анна', 'Анна', 'Активна'], ['Борис: 5; Анна', 'Борис;Анна', 'Борис', 'Борис', 'Отменена'],
      ['Борис', 'Борис: 100 000; Анна: ?; Вера: ?', 'Борис', 'Борис', 'Активна']]);
  assert.deepEqual(cells('План', ['Кого тегнуть', 'Идут', 'Не идут', 'Записал', 'Изменил']),
    [['Анна, Борис', 'Борис, Анна', 'Вера', 'Анна', 'Анна'], ['@boris, Анна', '', '', '', '']]);
  assert.deepEqual(cells('Возвраты', ['Кто', 'Кому', 'Записал', 'Изменил']), [['Борис', 'Анна', 'Анна', 'Анна'], ['Анна', 'Вера', 'Вера', 'Вера']]);
  assert.deepEqual([people('main')[0][0], people('trip-2')[0][0]], ['Анна', 'Аня']);
  s = run(fake);
  assert.equal(s.access_(s.tripById_(1), anya, queue(s)), 'Анна');
}

// ---------- курсы ----------
{
  const fake = world();
  setupTrips(fake);
  const xml = fake.web.cbr, today = run(fake).today_(run(fake).tripById_(1));
  const hosts = () => fake.web.log.map(x => x.url.split('/')[2]);
  // Запрос страницы: курсы поездки и сколько раз звал очередь
  const rates = id => { const s = run(fake), w = queue(s), r = s.rates_(s.tripById_(id), w); s.flushWrites_(); return [r, w.taken]; };
  const table = id => fake.rowsOf(id, 'Курсы').map(r => [r['Валюта'], r['ЦБ'], r['Свой']]);
  const own = (id, cur, v) => { const rows = fake.tab(id, 'Курсы'); rows.find(r => r[0] === cur)[rows[0].indexOf('Свой')] = v; };
  // Наступил следующий день: «Обновлено» — вчера, кэш истёк
  const nextDay = id => {
    const rows = fake.tab(id, 'Курсы'), c = rows[0].indexOf('Обновлено');
    rows.slice(1).forEach(r => { r[c] = run(fake).shiftIso_(today, -1); });
    later(fake);
  };

  // Первый запрос за день: ЦБ (XML) → «Курсы», основной валюты за 1. Рубль: 1 / (31,25 / 10 000) = 320 донгов
  assert.deepEqual(rates(1), [{ VND: 1, USD: 25000, RUB: 320 }, 1]);
  assert.deepEqual(hosts(), ['www.cbr.ru']);
  assert.deepEqual(table('main'), [['VND', 1, ''], ['USD', 25000, ''], ['RUB', 320, '']]);
  const days = id => fake.rowsOf(id, 'Курсы').map(r => r['Дата ЦБ'].toDateString()); // таблица хранит дату датой
  assert.deepEqual(days('main'), Array(3).fill('Sun Dec 13 2026'), 'на какой день курс — из ответа ЦБ');
  // Курсы берутся раз в день: дальше — из «Курсов», без очереди. Ответ ЦБ общий: вторая поездка пишет свои «Курсы» без нового запроса
  assert.deepEqual(rates(1), [{ VND: 1, USD: 25000, RUB: 320 }, 0]);
  assert.deepEqual(rates(2), [{ VND: 1, USD: 25000, RUB: 320 }, 1]);
  assert.deepEqual(table('trip-2'), table('main'));
  assert.deepEqual(hosts(), ['www.cbr.ru']);
  nextDay('main');
  assert.equal(rates(1)[1], 1);
  assert.deepEqual(hosts(), ['www.cbr.ru', 'www.cbr.ru']);

  // ЦБ упал — курсы с зеркала (рубль там другой: 250 донгов)
  nextDay('main');
  fake.web.cbr = null;
  fake.web.cbrJson = fake.web.cbrJson.replace('2026-12-13', '2026-12-14');
  assert.deepEqual(rates(1), [{ VND: 1, USD: 25000, RUB: 250 }, 1]);
  assert.deepEqual(days('main'), Array(3).fill('Mon Dec 14 2026'), 'и у зеркала');
  assert.deepEqual(hosts().slice(2), ['www.cbr.ru', 'www.cbr-xml-daily.ru']);
  assert.deepEqual(table('main')[2], ['RUB', 250, '']);
  // Упали оба — прежний курс, без очереди; следующая попытка не раньше чем через час
  nextDay('main');
  fake.web.cbrJson = null;
  assert.deepEqual(rates(1), [{ VND: 1, USD: 25000, RUB: 250 }, 0]);
  assert.equal(hosts().length, 6);
  assert.match(fake.logs.join('\n'), /ЦБ и зеркало не ответили/);
  assert.deepEqual(rates(1), [{ VND: 1, USD: 25000, RUB: 250 }, 0]);
  assert.equal(hosts().length, 6, 'в течение часа сайты не спрашиваем');
  later(fake);
  rates(1);
  assert.equal(hosts().length, 8, 'через час — снова');

  // Свой курс главнее ЦБ, в том числе вписанный текстом; ЦБ в «Курсах» не тронут
  own('main', 'USD', '26 000,5');
  assert.deepEqual(rates(1)[0], { VND: 1, USD: 26000.5, RUB: 250 });
  assert.deepEqual(table('main')[1], ['USD', 25000, '26 000,5']);

  // Валюта без курса — ошибка с подсказкой, а строка для своего курса уже есть. Вписали свой — работает, без очереди и сайтов
  fake.web.cbr = xml;
  const T = fake.tab('main', 'Поездки');
  T[2][T[0].indexOf('Валюты')] = 'VND, USD, THB';
  later(fake);
  const s = run(fake);
  assert.throws(() => s.rates_(s.tripById_(2), queue(s)), /Нет курса THB: впиши свой курс во вкладку «Курсы»/);
  s.flushWrites_();
  assert.deepEqual(table('trip-2').at(-1), ['THB', '', '']);
  own('trip-2', 'THB', 900);
  const n = hosts().length;
  assert.deepEqual(rates(2), [{ VND: 1, USD: 25000, THB: 900 }, 0]);
  assert.equal(hosts().length, n);
}

// ---------- действия ----------
{
  const fake = world();
  setupTrips(fake);
  const V = run(fake).API_VERSION;
  // initData, как его подписывает Telegram: HMAC-SHA256 полей ключом HMAC('WebAppData', токен бота)
  const initData = (user, { token = 'T', authDate = Math.floor(Date.now() / 1000), tamper = false } = {}) => {
    const params = { auth_date: String(authDate), query_id: 'AAE', user: JSON.stringify(user) };
    const check = Object.keys(params).sort().map(k => k + '=' + params[k]).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
    const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
    if (tamper) params.user = JSON.stringify(Object.assign({}, user, { id: 1 }));
    return Object.entries(Object.assign(params, { hash })).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  };
  const anya = { id: 1, first_name: 'Аня' }, boris = { id: 2, first_name: 'Борис', username: 'boris' }, vera = { id: 3, first_name: 'Вера' };
  const gleb = { id: 4, first_name: 'Глеб' }, dina = { id: 5, first_name: 'Дина' };
  // Запрос страницы, как его шлёт fetch: POST без ?s=, тело-строка. По умолчанию — поездка 1
  const post = (req, init) => JSON.parse(run(fake).doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ v: V, initData: init, trip: 1 }, req)) } }).text);
  const ok = (user, action, req) => { const r = post(Object.assign({ action }, req), initData(user)); assert.equal(r.ok, true, action + ': ' + r.error); return r.result; };
  const fail = (user, action, req, re, why) => { const r = post(Object.assign({ action }, req), initData(user)); assert.equal(r.ok, false, why); assert.match(r.error, re, why); };
  const books = () => JSON.stringify(fake.books);
  // Строка вкладки поездки 1 (n — номер строки в таблице) с датами текстом. «Изменено» — время запроса в поясе поездки:
  // проверяем, что оно между началом теста и сейчас, и заменяем на «сейчас»; «Записано» (у расходов и возвратов) — так же
  const stamp = () => fake.globals.Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm'), since = stamp();
  const p2 = n => String(n).padStart(2, '0'), day = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const row = (tab, n) => {
    const o = fake.rowsOf('main', tab)[n - 2], e = o['Изменено'], t = day(e) + ' ' + p2(e.getHours()) + ':' + p2(e.getMinutes());
    assert.ok(since <= t && t <= stamp(), 'Изменено в поясе поездки: ' + t);
    if ('Записано' in o) assert.ok(o['Записано'] instanceof Date && o['Записано'] <= e, 'Записано — не позже Изменено');
    return Object.assign(o, { Дата: day(o['Дата']), Изменено: 'сейчас' }, 'Записано' in o ? { Записано: 'сейчас' } : {});
  };
  const exp = (data, more) => Object.assign({ kind: 'expense', data: Object.assign({ date: today, what: 'Ужин', amount: 300000, cur: 'VND', payers: [{ name: 'Аня' }],
    shares: [{ name: 'Аня' }, { name: 'Борис' }, { name: 'Вера' }] }, data) }, more);
  const back = data => ({ kind: 'return', data: Object.assign({ date: today, from: 'Борис', to: 'Аня', amount: 4, cur: 'USD' }, data) });
  let today = '';

  // Подпись: чужой токен, подмена после подписи, старше суток, без initData; подписан, но чужой — нет доступа. Ничего не записано
  const was = books();
  for (const [init, re, why] of [
    [initData(anya, { token: 'X' }), /Подпись Telegram не сошлась/, 'подпись чужим токеном'],
    [initData(dina, { tamper: true }), /Подпись Telegram не сошлась/, 'подменили человека после подписи'],
    [initData(anya, { authDate: Math.floor(Date.now() / 1000) - 90000 }), /Сессия устарела/, 'подпись старше суток'],
    ['', /кнопкой в боте/, 'без initData'],
    [initData(dina), /Нет доступа к поездке/, 'чужой'],
  ]) {
    const r = post(Object.assign({ action: 'save' }, exp()), init);
    assert.deepEqual([r.ok, r.busy], [false, undefined], why);
    assert.match(r.error, re, why);
  }
  assert.match(post({ action: 'load', v: V - 1 }, initData(anya)).error, /^Приложение обновилось: закрой и открой заново$/, 'старая версия страницы');
  assert.match(post({ action: 'drop' }, initData(anya)).error, /Неизвестное действие/);
  assert.equal(books(), was);
  assert.equal(fake.lock.taken, 0);

  // load: первый за день пишет курсы — под очередью. Поездки — только {id, name}: ссылка на таблицу странице не уходит
  fake.addRow('main', 'План', { Дата: new Date(2026, 11, 13), Время: 0.375, Что: 'Выезд', Где: 'Отель' });
  fake.addRow('main', 'План', { Дата: new Date(2026, 11, 14), Время: '8:00', Что: 'Завтрак' });
  let L = ok(anya, 'load');
  today = L.today;
  assert.equal(fake.lock.taken, 1);
  assert.deepEqual(L, { today, me: 'Аня',
    trip: { id: '1', name: 'Тестовая поездка', curs: ['VND', 'USD', 'RUB'], start: L.trip.start, end: L.trip.end, tz: 'Asia/Ho_Chi_Minh', morning: '8:00', chat: true, done: false },
    bot: 'test_trip_bot',
    people: [{ name: 'Аня', nick: '', ways: [] }, { name: 'Борис', nick: 'boris', ways: [] }, { name: 'Вера', nick: '', ways: [] }], away: [], sex: {}, photos: {},
    rates: { VND: 1, USD: 25000, RUB: 320 }, expenses: [], returns: [], cbrDay: '2026-12-13', ownRates: [],
    plan: [{ row: 2, id: 1, date: '2026-12-13', time: '9:00', what: 'Выезд', where: 'Отель', link: '', tag: [], going: [], notGoing: [], poll: false,
      status: 'Активно', by: '', editedBy: '', edited: '', note: '' },
    { row: 3, id: 2, date: '2026-12-14', time: '8:00', what: 'Завтрак', where: '', link: '', tag: [], going: [], notGoing: [], poll: false,
      status: 'Активно', by: '', editedBy: '', edited: '', note: '' }] });
  const s0 = run(fake);
  assert.equal(today, s0.today_(s0.tripById_(1)));
  assert.ok(L.trip.start < today && today < L.trip.end);
  // Знакомый человек и курсы за сегодня — без очереди, даже когда она занята. Без trip — первая доступная поездка
  fake.lock.busy = true;
  assert.equal(ok(anya, 'load').me, 'Аня');
  assert.deepEqual(ok(vera, 'load', { trip: undefined }).trip.id, '1');
  fake.lock.busy = false;
  assert.equal(fake.lock.taken, 1);
  // Новый участник чата вписан — под очередью
  fake.members['-101:4'] = 'member';
  L = ok(gleb, 'load');
  assert.deepEqual([L.me, L.people.at(-1), fake.lock.taken], ['Глеб', { name: 'Глеб', nick: '', ways: [] }, 2]);

  // save: расход — точные ячейки. Доли — списком имён, курс — из «Курсов», Записал и Изменил — кто сохранил
  let r = ok(anya, 'save', exp());
  assert.equal(r.id, 1);
  const E1 = { ID: 1, Дата: today, 'За что': 'Ужин', Сумма: 300000, Валюта: 'VND', Курс: 1, Платил: 'Аня', Доли: 'Аня; Борис; Вера',
    Статус: 'Активна', Записал: 'Аня', Записано: 'сейчас', Изменил: 'Аня', Изменено: 'сейчас', Комментарий: '' };
  assert.deepEqual(row('Расходы', 2), E1);
  assert.match(r.expenses[0].edited, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.deepEqual(r.expenses, [{ row: 2, id: 1, date: today, what: 'Ужин', amount: 300000, cur: 'VND', rate: 1, payer: 'Аня', shares: 'Аня; Борис; Вера',
    status: 'Активна', by: 'Аня', created: r.expenses[0].edited, editedBy: 'Аня', edited: r.expenses[0].edited, note: '' }], 'новая: Записано = Изменено');
  // Своя сумма, процент до сотых и остаток; Борис записал, что платила Аня
  const taxi = [{ name: 'Аня', amount: 10 }, { name: 'Борис', pct: 33.33 }, { name: 'Вера', amount: '' }];
  r = ok(boris, 'save', exp({ what: 'Такси', amount: 30, cur: 'USD', shares: taxi }));
  assert.equal(r.id, 2);
  const E2 = { ID: 2, Дата: today, 'За что': 'Такси', Сумма: 30, Валюта: 'USD', Курс: 25000, Платил: 'Аня', Доли: 'Аня: 10; Борис: 33,33%; Вера',
    Статус: 'Активна', Записал: 'Борис', Записано: 'сейчас', Изменил: 'Борис', Изменено: 'сейчас', Комментарий: '' };
  assert.deepEqual(row('Расходы', 3), E2);
  // Возврат записала Вера, а не получатель: в долгах сразу, кто бы ни записал (ошибся — отменят)
  r = ok(vera, 'save', back());
  assert.equal(r.id, 1);
  const R1 = { ID: 1, Дата: today, Кто: 'Борис', Кому: 'Аня', Сумма: 4, Валюта: 'USD', Курс: 25000, Статус: 'Активна',
    Записал: 'Вера', Записано: 'сейчас', Изменил: 'Вера', Изменено: 'сейчас' };
  assert.deepEqual(row('Возвраты', 2), R1);
  assert.deepEqual(r.returns.map(x => [x.row, x.id, x.date, x.from, x.to, x.amount, x.cur, x.rate, x.status, x.by]), [[2, 1, today, 'Борис', 'Аня', 4, 'USD', 25000, 'Активна', 'Вера']]);
  assert.equal(run(fake).balances_(r.expenses, r.returns, ['Аня', 'Борис', 'Вера']).balances.Борис, -250000);
  // правка — статус прежний, и новый тоже «Активна»
  ok(boris, 'save', Object.assign(back(), { id: 1 }));
  assert.deepEqual(row('Возвраты', 2), Object.assign({}, R1, { Изменил: 'Борис' }));
  ok(anya, 'save', Object.assign(back(), { id: 1 }));
  assert.deepEqual(row('Возвраты', 2), Object.assign({}, R1, { Изменил: 'Аня' }));
  r = ok(anya, 'save', back({ amount: 1 }));
  assert.deepEqual([r.id, row('Возвраты', 3).Статус], [2, 'Активна']);
  ok(anya, 'cancel', { kind: 'return', id: 2 });

  // Ошибки формы: ничего не записано. Три доли по 33,33% от 100 — не весь расход
  const before = books();
  for (const [req, re] of [
    [exp({ shares: [{ name: 'Аня', pct: 33.333 }, { name: 'Борис' }] }), /«Доля: Аня»/],
    [exp({ amount: 100, shares: ['Аня', 'Борис', 'Вера'].map(name => ({ name, pct: 33.33 })) }), /Доли дают 99,99 из 100/],
    [exp({ cur: 'USD', amount: 30, shares: [{ name: 'Аня', amount: 10.005 }, { name: 'Борис' }] }), /«Доля: Аня»/],
    [exp({ shares: [{ name: 'Аня', amount: 400000 }, { name: 'Борис' }] }), /Доли больше расхода/],
    [exp({ shares: [] }), /хотя бы одного/],
    [exp({ shares: [{ name: 'Аня' }, { name: 'Петя' }] }), /«Участвовал»/],
    [exp({ shares: 'Аня; Борис' }), /«Участвовал»/],
    [exp({ payers: [{ name: 'Петя' }] }), /«Платил»/],
    [exp({ payers: [] }), /«Платил»/],
    [exp({ payers: 'Аня' }), /«Платил»/],
    [exp({ payers: [{ name: 'Аня', amount: 200000 }, { name: 'Борис', amount: 50000 }] }), /Суммы плательщиков дают 250 000 из 300 000/],
    [exp({ payers: [{ name: 'Аня', amount: 400000 }, { name: 'Борис' }] }), /Суммы плательщиков больше расхода/],
    [exp({ cur: 'USD', amount: 30, payers: [{ name: 'Аня', amount: 10.005 }, { name: 'Борис' }] }), /«Платил: Аня»/],
    [exp({ payers: [{ name: 'Аня' }, { name: 'аня' }] }), /«Платил»/],
    [exp({ cur: 'EUR' }), /«Валюта»/],
    [exp({ date: '2026-02-31' }), /«Дата»/],
    [exp({ amount: 0 }), /«Сумма»/],
    [exp({ amount: 1000.5 }), /«Сумма»/],
    [exp({}, { kind: 'gift' }), /«Вид записи»/],
    [exp({}, { id: 99 }), /Этой записи уже нет/],
    [back({ to: 'Борис' }), /«Кому»/],
    [back({ from: 'Петя' }), /«Кто»/],
  ]) fail(anya, 'save', req, re, JSON.stringify(req));
  assert.equal(books(), before);

  // Курс строки фиксирован: «Курсы» поменялись — правка в той же валюте курс не трогает; новая запись и смена валюты берут новый
  const K = fake.tab('main', 'Курсы');
  K.find(x => x[0] === 'USD')[K[0].indexOf('Свой')] = 26000;
  const yesterday = s0.shiftIso_(today, -1);
  r = ok(vera, 'save', exp({ date: yesterday, what: 'Такси в аэропорт', amount: 30, cur: 'USD', shares: taxi }, { id: 2 }));
  assert.deepEqual([r.id, r.rates.USD], [2, 26000]);
  assert.deepEqual(row('Расходы', 3), Object.assign({}, E2, { Дата: yesterday, 'За что': 'Такси в аэропорт', Изменил: 'Вера' }));
  r = ok(vera, 'save', exp({ what: 'Сувенир', amount: 10, cur: 'USD', payers: [{ name: 'Вера' }], shares: [{ name: 'Вера' }] }));
  assert.deepEqual([r.id, row('Расходы', 4)['Курс']], [3, 26000]);
  ok(vera, 'save', exp({ what: 'Сувенир', amount: 1000, cur: 'RUB', payers: [{ name: 'Вера' }], shares: [{ name: 'Вера' }] }, { id: 3 }));
  assert.deepEqual([row('Расходы', 4)['Сумма'], row('Расходы', 4)['Курс']], [1000, 320]);
  assert.equal(fake.rowsOf('main', 'Расходы').length, 3, 'правка — та же строка');

  // cancel: статус, кто и когда; строка остаётся и в баланс не входит
  const bal = x => run(fake).balances_(x.expenses, x.returns, x.people.map(p => p.name)).balances;
  assert.deepEqual(bal(r), { Аня: 600000, Борис: -250000, Вера: -350000, Глеб: 0 });
  r = ok(vera, 'cancel', { kind: 'expense', id: 1 });
  assert.deepEqual(row('Расходы', 2), Object.assign({}, E1, { Статус: 'Отменена', Изменил: 'Вера' }));
  assert.equal(r.expenses[0].status, 'Отменена');
  assert.deepEqual(bal(r), { Аня: 400000, Борис: -150000, Вера: -250000, Глеб: 0 });
  // Отменённая правится и остаётся отменённой, вне баланса; вторая отмена ничего не пишет, чужой ID — ошибка
  r = ok(anya, 'save', exp({ note: 'дубль' }, { id: 1 }));
  assert.deepEqual([row('Расходы', 2).Статус, row('Расходы', 2).Изменил, row('Расходы', 2).Комментарий], ['Отменена', 'Аня', 'дубль']);
  assert.deepEqual(bal(r), { Аня: 400000, Борис: -150000, Вера: -250000, Глеб: 0 });
  r = ok(anya, 'save', exp({}, { id: 1 })); // комментарий — обратно
  const cancelled = books();
  ok(anya, 'cancel', { kind: 'expense', id: 1 });
  assert.equal(books(), cancelled);
  fail(anya, 'cancel', { kind: 'return', id: 7 }, /Этой записи уже нет/);
  // restore — отменённая снова «Активна» и в балансе; «Записано» прежнее. Отменяем обратно — дальше как было
  const made = fake.rowsOf('main', 'Расходы')[0]['Записано'];
  r = ok(boris, 'save', exp({}, { id: 1, restore: true }));
  assert.deepEqual(row('Расходы', 2), Object.assign({}, E1, { Изменил: 'Борис' }));
  assert.deepEqual([fake.rowsOf('main', 'Расходы')[0]['Записано'], r.expenses[0].status], [made, 'Активна']);
  assert.deepEqual(bal(r), { Аня: 600000, Борис: -250000, Вера: -350000, Глеб: 0 });
  ok(vera, 'cancel', { kind: 'expense', id: 1 });

  // sendDebts: в чат поездки, должники — упоминаниями (@ник, без ника — ссылка по ID), кнопка-ссылка на баланс. Очередь не нужна
  const msgs = () => fake.sent.filter(m => m.method === 'sendMessage');
  const button = { inline_keyboard: [[{ text: 'Открыть баланс', url: 'https://t.me/test_trip_bot?startapp=1-balance' }]] };
  fake.lock.busy = true;
  assert.deepEqual(ok(anya, 'sendDebts', { cur: 'VND' }), {});
  fake.lock.busy = false;
  assert.deepEqual(msgs().at(-1), { method: 'sendMessage', chat_id: '-101', parse_mode: 'HTML', reply_markup: button,
    text: 'Кто кому переводит:\n\n<a href="tg://user?id=3">Вера</a> → Аня: 250 000 VND\n\n@boris → Аня: 150 000 VND' });
  // Telegram не принял упоминания — те же имена текстом, кнопка на месте; не принял и текст — ошибка странице
  fake.fail.sendMessage = p => p.parse_mode && "Bad Request: can't parse entities";
  ok(anya, 'sendDebts', { cur: 'RUB' });
  assert.deepEqual(msgs().slice(-2).map(m => [m.parse_mode, m.text, m.reply_markup]), [
    ['HTML', 'Кто кому переводит:\n\n<a href="tg://user?id=3">Вера</a> → Аня: 781,25 RUB\n\n@boris → Аня: 468,75 RUB', button],
    [undefined, 'Кто кому переводит:\n\nВера → Аня: 781,25 RUB\n\nБорис → Аня: 468,75 RUB', button]]);
  fake.fail.sendMessage = 'Forbidden: bot was kicked from the group chat';
  fail(anya, 'sendDebts', { cur: 'VND' }, /Telegram не принял сообщение/);
  delete fake.fail.sendMessage;
  fail(anya, 'sendDebts', { cur: 'EUR' }, /«Валюта»/);
  // текст поправили на странице — уходит он; должники в начале строк, в любом регистре, — упоминаниями, остальное — как написано
  ok(anya, 'sendDebts', { cur: 'VND', text: ' Скиньтесь до пятницы:\nВера → Аня: 250 000 VND\nборис → Аня: 150 000 <b>VND</b>\nЕва → Аня: 1 ' });
  assert.deepEqual([msgs().at(-1).text, msgs().at(-1).reply_markup], ['Скиньтесь до пятницы:\n<a href="tg://user?id=3">Вера</a> → Аня: 250 000 VND\n' +
    '@boris → Аня: 150 000 &lt;b&gt;VND&lt;/b&gt;\nЕва → Аня: 1', button]);
  fail(anya, 'sendDebts', { cur: 'VND', text: ' \n' }, /«Текст для чата»/);

  // rename: новое имя во всех записях; переименовал себя — me новое
  r = ok(boris, 'rename', { old: 'Борис', name: 'Боря' });
  assert.deepEqual([r.me, r.people[1]], ['Боря', { name: 'Боря', nick: 'boris', ways: [] }]);
  assert.deepEqual([row('Расходы', 2)['Доли'], row('Расходы', 3)['Доли'], row('Расходы', 3)['Записал'], row('Возвраты', 2)['Кто']],
    ['Аня; Боря; Вера', 'Аня: 10; Боря: 33,33%; Вера', 'Боря', 'Боря']);
  assert.deepEqual(fake.rowsOf('main', 'Участники')[1], { Имя: 'Боря', 'Telegram ID': 2, Ник: 'boris', 'Не едет': '', Пол: '', Фото: '', 'Куда переводить': '' });
  fail(anya, 'rename', { old: 'Петя', name: 'Пётр' }, /«Петя» нет в «Участниках»/);
  fail(anya, 'rename', { old: 'Боря', name: 'аня' }, /Имя «Аня» уже занято/);

  // Очередь занята: busy, ничего не записано, новый человек не вписан
  fake.members['-101:5'] = 'member';
  fake.lock.busy = true;
  const frozen = books();
  for (const [user, req] of [[anya, Object.assign({ action: 'save' }, exp())], [anya, { action: 'cancel', kind: 'return', id: 1 }],
    [anya, { action: 'rename', old: 'Вера', name: 'Вероника' }], [dina, { action: 'load' }]]) {
    const b = post(req, initData(user));
    assert.deepEqual([b.ok, b.busy, b.error], [false, true, 'Сервер занят, попробуй ещё раз'], req.action);
  }
  assert.equal(books(), frozen);
  // Тестовый режим страницы зовёт apiRun_ сам, с выдуманным человеком; busy там — исключение BUSY
  assert.throws(() => run(fake).apiRun_(Object.assign({ action: 'save', v: V, trip: 1 }, exp()), vera), { message: 'очередь на запись занята' });
  fake.lock.busy = false;
  assert.equal(run(fake).apiRun_({ action: 'load', v: V, trip: '1' }, vera).me, 'Вера');

  // Незнакомое имя, вписанное руками, загрузка делает участником (один раз) — строка в долгах. Имя, каким участника не назвать,
  // не берёт: такая строка в долги не входит (problems у balances_). Статус без учёта регистра
  const by = n => ({ Дата: new Date(), 'За что': 'Руками', Сумма: 100, Валюта: 'VND', Курс: 1, Платил: 'Аня', Доли: 'Аня; ' + n, Статус: 'активна' });
  fake.addRow('main', 'Расходы', Object.assign({ ID: 4 }, by('Петя')));
  fake.addRow('main', 'Расходы', Object.assign({ ID: 5 }, by('Вася, Коля')));
  L = ok(anya, 'load');
  assert.deepEqual([L.people.map(p => p.name).filter(n => /Петя|Вася/.test(n)), run(fake).balances_(L.expenses, L.returns, L.people.map(p => p.name)).problems, L.expenses.at(-2).status],
    [['Петя'], ['Расходы, строка 6: «Вася, Коля» нет в «Участниках»'], 'Активна']);
  assert.equal(ok(anya, 'load').people.length, L.people.length, 'второй раз не дописывает');

  // Пока ждали очередь, соседний запрос дописал расход: после очереди таблица перечитана — ID следующий, его строка цела
  const locks = fake.globals.LockService, getLock = locks.getScriptLock;
  locks.getScriptLock = () => {
    const l = getLock();
    return Object.assign({}, l, { tryLock: t => {
      locks.getScriptLock = getLock;
      fake.addRow('main', 'Расходы', { ID: 5, 'За что': 'Соседний запрос', Сумма: 1, Валюта: 'VND', Курс: 1, Платил: 'Вера', Доли: 'Вера', Статус: 'Активна' });
      return l.tryLock(t);
    } });
  };
  assert.equal(ok(anya, 'save', exp({ shares: [{ name: 'Аня' }, { name: 'Боря' }] })).id, 6);
  assert.deepEqual(fake.rowsOf('main', 'Расходы').slice(-2).map(x => [x['ID'], x['За что']]), [[5, 'Соседний запрос'], [6, 'Ужин']]);
}


// ---------- строка «Поездок» ----------
{
  const fake = world();
  setupTrips(fake);
  const s = run(fake);
  s.trips_(); // в кэше — до записи
  s.saveTripRow_({ id: 2, chat: '-202', name: '=Вторая' });
  s.saveTripRow_({ id: 4, name: 'Новая', sheet: 'trip-4', start: '2026-12-20', curs: 'THB, RUB' });
  const rows = fake.tab('main', 'Поездки');
  assert.deepEqual(rows[2].slice(0, 4), [2, '=Вторая', 'https://example.com/spreadsheets/d/trip-2/edit', '-202'], 'поменяли только переданные поля, формулы нет');
  assert.equal(rows.length, 5);
  assert.deepEqual([rows[4][0], rows[4][1], rows[4][2], rows[4][7]], [4, 'Новая', 'trip-4', 'THB, RUB']);
  const t = run(fake).tripById_(4);
  assert.deepEqual([t.name, t.start, t.curs], ['Новая', '2026-12-20', ['THB', 'RUB']], 'кэш «Поездок» сброшен');
  assert.equal(run(fake).tripById_(2).chat, '-202');
}

// Запрос страницы мимо подписи, как в тестовом режиме: apiRun_ с выдуманным человеком. Ответ — как его получит страница (JSON)
const api = (fake, user, action, req) => { const s = run(fake); return JSON.parse(JSON.stringify(s.apiRun_(Object.assign({ v: s.API_VERSION, action }, req), user))); };
const ANYA = { id: 1, first_name: 'Аня' }, VERA = { id: 3, first_name: 'Вера' }, GLEB = { id: 4, first_name: 'Глеб' }, DINA = { id: 5, first_name: 'Дина' };
const STRANGER = { id: 11, first_name: 'Ира' };
// Дата из ячейки (подделка хранит Date по часам машины) → yyyy-MM-dd
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

// ---------- стартовый экран: свои поездки, компания без Telegram ID, можно ли создавать ----------
{
  const fake = world();
  setupTrips(fake);
  // Борис во второй поездке под другим именем (тот же Telegram ID), Дина в обеих только ником, «вера» без ID и ника — по имени
  fake.addRow('trip-2', 'Участники', { Имя: 'Боря', 'Telegram ID': 2 });
  fake.addRow('main', 'Участники', { Имя: 'Дина', Ник: '@Dina_Trip' });
  fake.addRow('trip-2', 'Участники', { Имя: 'Динара', Ник: 'dina_trip' });
  fake.addRow('trip-2', 'Участники', { Имя: 'вера' });
  const h = api(fake, ANYA, 'home', {}), t1 = run(fake).tripById_(1);
  const card = (id, name, people) => ({ id, name, start: t1.start, end: t1.end, curs: ['VND', 'USD', 'RUB'], chat: true, people });
  const who = list => list.map(([name, nick = '']) => ({ name, nick }));
  assert.deepEqual(h, {
    bin: [],
    trips: [card('1', 'Тестовая поездка', who([['Аня'], ['Борис', 'boris'], ['Вера'], ['Дина', '@Dina_Trip']])),
      card('2', 'Вторая поездка', who([['Аня'], ['Глеб'], ['Боря'], ['Динара', 'dina_trip'], ['вера']]))],
    // один человек из двух поездок — одна запись; сама Аня — первой; Telegram ID нет
    company: [['1:2', 'Аня'], ['1:3', 'Борис', 'boris'], ['1:4', 'Вера'], ['1:5', 'Дина', '@Dina_Trip'], ['2:3', 'Глеб']]
      .map(([key, name, nick = ''], i) => ({ key, name, nick, sex: '', bday: '', ways: [], me: !i, off: false })),
    canCreate: true, me: 'Аня', photos: {},
  });
  // Глеб — только во второй поездке: первой и людей из неё не видит
  const g = api(fake, GLEB, 'home', {});
  assert.deepEqual([g.trips.map(t => t.id), g.company.map(p => p.name), g.canCreate], [['2'], ['Глеб', 'Аня', 'Боря', 'Динара', 'вера'], true]);
  // Чужой: ни поездок, ни компании, создавать нельзя. Участник только завершённой поездки — создавать может
  assert.deepEqual(api(fake, STRANGER, 'home', {}), { trips: [], bin: [], company: [], canCreate: false, me: 'Ира', photos: {} });
  fake.book('trip-old');
  run(fake).setupTrip_('trip-old');
  fake.addRow('trip-old', 'Участники', { Имя: 'Дина', 'Telegram ID': 5 });
  fake.addRow('trip-old', 'Участники', { Имя: 'Глеб', 'Telegram ID': 4 });
  // Люди завершённой (удалённой) поездки остаются в компании: из них собирают следующую. Сама она — в «Корзине»
  const t3 = run(fake).tripById_(3);
  assert.deepEqual(api(fake, DINA, 'home', {}), { trips: [], bin: [{ id: '3', name: 'Прошлая поездка', start: t3.start, end: t3.end, curs: ['VND', 'USD', 'RUB'], chat: true,
    people: [{ name: 'Дина', nick: '' }, { name: 'Глеб', nick: '' }] }], company: [{ key: '3:2', name: 'Дина', nick: '', sex: '', bday: '', ways: [], me: true, off: false },
    { key: '3:3', name: 'Глеб', nick: '', sex: '', bday: '', ways: [], me: false, off: false }], canCreate: true, me: 'Дина', photos: {} });
  // Поездок нет совсем — создавать и собирать компанию может любой
  const empty = world();
  run(empty).setup();
  assert.deepEqual(api(empty, STRANGER, 'home', {}), { trips: [], bin: [], company: [{ key: 'me', name: 'Ира', nick: '', sex: '', bday: '', ways: [], me: true, off: false }], canCreate: true, me: 'Ира', photos: {} });
}

// ---------- новая поездка и правка поездки ----------
{
  const fake = world();
  setupTrips(fake);
  const books = () => JSON.stringify(fake.books);
  const key = (user, name) => api(fake, user, 'home', {}).company.find(p => p.name === name).key;
  const DINA_KEY = api(fake, ANYA, 'savePerson', { data: { name: ' Дина ', nick: 'https://t.me/Dina_Trip', sex: 'Ж' } }).key;
  const data = (more) => Object.assign({ name: 'Новая поездка', start: '2027-01-10', end: '2027-01-20', tz: 'Europe/Moscow', curs: ['rub', 'USD'],
    morning: '08:30', people: [{ key: key(ANYA, 'Глеб') }, { key: DINA_KEY }] }, more);

  // Ошибки формы и чужой: ни таблицы, ни строки «Поездок»
  const was = books();
  for (const [user, d, re] of [
    [STRANGER, {}, /^Error: Создать поездку может только участник одной из поездок$/],
    [ANYA, { name: ' ' }, /«Название»/],
    [ANYA, { start: '2027-02-30' }, /«Начало»/],
    [ANYA, { end: '2027-01-09' }, /«Конец»/],
    [ANYA, { tz: 'Mars/Base' }, /«Часовой пояс»/],
    [ANYA, { tz: '' }, /«Часовой пояс»/],
    [ANYA, { curs: ['RUB', 'US'] }, /«Валюты»/],
    [ANYA, { curs: ['RUB', 'rub'] }, /«Валюты»/],
    [ANYA, { curs: [] }, /«Валюты»/],
    [ANYA, { curs: ['RUB', 'XYZ'] }, /ЦБ не дал курс XYZ/],
    [ANYA, { morning: '25:00' }, /«План на день»/],
    [ANYA, { people: [{ name: 'Ева' }] }, /обнови страницу/], // только из компании
    [ANYA, { people: [{ key: '9:9' }] }, /обнови страницу/],
    [GLEB, { people: [{ key: '1:3' }] }, /обнови страницу/], // Борис из чужой для Глеба поездки
  ]) assert.throws(() => api(fake, user, 'saveTrip', { data: data(d) }), re, JSON.stringify(d));
  assert.equal(books(), was);

  // Создание: таблица с вкладками, строка «Поездок» (ID — следующий), «Участники»: выбранные и создатель с Telegram ID
  const r = api(fake, ANYA, 'saveTrip', { data: data() });
  assert.equal(r.id, '4');
  const sheet = Object.keys(fake.books).find(id => fake.books[id].title === 'Новая поездка');
  assert.deepEqual(Object.keys(fake.book(sheet).tabs), ['Участники', 'Расходы', 'Возвраты', 'Курсы', 'План', 'Инфо']);
  const T = fake.rowsOf('main', 'Поездки').at(-1);
  assert.deepEqual([T.ID, T.Название, T.Таблица, T.Чат, ymd(T.Начало), ymd(T.Конец), T['Часовой пояс'], T.Валюты, T['Утренний план'], T.Завершена],
    [4, 'Новая поездка', 'https://example.com/spreadsheets/d/' + sheet + '/edit', '', '2027-01-10', '2027-01-20', 'Europe/Moscow', 'RUB, USD', '8:30', '']);
  assert.deepEqual(fake.rowsOf(sheet, 'Участники').map(p => [p.Имя, p['Telegram ID'], p.Ник, p.Пол]), [['Дина', '', 'dina_trip', 'Ж'], ['Глеб', 4, '', ''], ['Аня', 1, '', '']]);
  assert.deepEqual([r.me, r.trip, r.rates, r.people.map(p => p.name)], ['Аня',
    { id: '4', name: 'Новая поездка', curs: ['RUB', 'USD'], start: '2027-01-10', end: '2027-01-20', tz: 'Europe/Moscow', morning: '8:30', chat: false, done: false },
    { RUB: 1, USD: 78.125 }, ['Дина', 'Глеб', 'Аня']]);
  assert.deepEqual([r.cbrDay, r.ownRates], ['2026-12-13', []], 'странице — на какой день курс ЦБ');
  // Новая поездка открывается у приглашённого, а Дина привяжется по нику
  assert.equal(api(fake, GLEB, 'load', { trip: '4' }).me, 'Глеб');
  assert.equal(api(fake, Object.assign({ username: 'dina_trip' }, DINA), 'load', { trip: '4' }).me, 'Дина');
  assert.deepEqual(api(fake, GLEB, 'home', {}).trips.map(t => t.id), ['2', '4']);

  // Создатель не едет (self: false): в «Участниках» с «Не едет», доступ и имя на месте, а в людях поездки, деньгах и плане его нет
  const away = api(fake, ANYA, 'saveTrip', { data: data({ name: 'Без меня', self: false, people: [{ key: key(ANYA, 'Глеб') }] }) });
  const awaySheet = Object.keys(fake.books).find(id => fake.books[id].title === 'Без меня');
  assert.deepEqual(fake.rowsOf(awaySheet, 'Участники').map(p => [p.Имя, p['Telegram ID'], p['Не едет']]), [['Глеб', 4, ''], ['Аня', 1, 'да']]);
  assert.deepEqual([away.me, away.people.map(p => p.name)], ['Аня', ['Глеб']]);
  const L5 = api(fake, ANYA, 'load', { trip: away.id });
  assert.deepEqual([L5.me, L5.people.map(p => p.name), fake.rowsOf(awaySheet, 'Участники').length], ['Аня', ['Глеб'], 2], 'load не вписывает её заново');
  assert.deepEqual(api(fake, ANYA, 'home', {}).trips.find(t => t.id === away.id).people.map(p => p.name), ['Глеб'], 'на карточке — кто едет');
  const was5 = books();
  for (const [action, req, re] of [
    ['save', { kind: 'expense', data: { date: '2027-01-10', what: 'Ужин', amount: 100, cur: 'RUB', payers: [{ name: 'Аня' }], shares: [{ name: 'Глеб' }] } }, /«Платил»/],
    ['save', { kind: 'expense', data: { date: '2027-01-10', what: 'Ужин', amount: 100, cur: 'RUB', payers: [{ name: 'Глеб' }], shares: [{ name: 'Аня' }] } }, /«Участвовал»/],
    ['savePlan', { data: { date: '2027-01-10', what: 'Вылет', tag: ['Аня'] } }, /«Участники»/],
  ]) assert.throws(() => api(fake, ANYA, action, Object.assign({ trip: away.id }, req)), re, action);
  assert.equal(books(), was5);

  // Старая таблица без колонок «Не едет» и «Пол»: colsOf_ допишет их справа при первом чтении
  fake.tab('main', 'Участники')[0].splice(3);
  api(fake, ANYA, 'load', { trip: '1' });
  assert.deepEqual(fake.tab('main', 'Участники')[0], ['Имя', 'Telegram ID', 'Ник', 'Не едет', 'Пол', 'Фото', 'Куда переводить']);

  // Правка: основную валюту при записях не поменять, старые валюты не убрать
  api(fake, ANYA, 'save', { trip: '1', kind: 'expense', data: { date: '2026-12-13', what: 'Ужин', amount: 100000, cur: 'VND', payers: [{ name: 'Аня' }], shares: [{ name: 'Аня' }] } });
  const edit = (user, trip, more) => api(fake, user, 'saveTrip', { trip, data: data(Object.assign({ name: 'Вьетнам', start: '2026-12-10', end: '2026-12-25',
    tz: 'Asia/Ho_Chi_Minh', curs: ['VND', 'USD', 'RUB'], morning: '8:00', people: [] }, more)) });
  const before = books();
  assert.throws(() => edit(ANYA, '1', { curs: ['USD', 'VND', 'RUB'] }), /^Error: Основную валюту не поменять: в поездке уже есть записи$/);
  assert.throws(() => edit(ANYA, '1', { curs: ['VND', 'RUB'] }), /Валюты можно только добавить в конец/);
  assert.throws(() => edit(GLEB, '1', {}), /Нет доступа к поездке/);
  assert.equal(books(), before);
  // Новая валюта в конец, название, без утреннего плана, Глеб из компании — с его Telegram ID
  let e = edit(ANYA, '1', { curs: ['VND', 'USD', 'RUB', 'EUR'], morning: '', people: [{ key: key(ANYA, 'Глеб') }] });
  assert.deepEqual([e.id, e.trip.name, e.trip.curs, e.trip.morning, e.rates.EUR, e.people.at(-1)], ['1', 'Вьетнам', ['VND', 'USD', 'RUB', 'EUR'], '', 28960, { name: 'Глеб', nick: '', ways: [] }]);
  assert.deepEqual([fake.rowsOf('main', 'Поездки')[0]['Утренний план'], run(fake).tripById_(1).morning], ['', null], 'без утреннего плана: ячейка пустая, tick_ утро не шлёт');
  assert.deepEqual(fake.rowsOf('main', 'Участники').at(-1), { Имя: 'Глеб', 'Telegram ID': 4, Ник: '', 'Не едет': '', Пол: '', Фото: '', 'Куда переводить': '' });
  assert.equal(api(fake, GLEB, 'load', { trip: '1' }).me, 'Глеб');
  // Без записей основную валюту поменять можно: курсы, в том числе свой, пересчитаны от новой
  api(fake, ANYA, 'load', { trip: '2' });
  const K = fake.tab('trip-2', 'Курсы');
  K.find(x => x[0] === 'USD')[K[0].indexOf('Свой')] = 26000;
  assert.deepEqual(api(fake, ANYA, 'load', { trip: '2' }).ownRates, ['USD'], 'и у каких валют свой курс');
  e = edit(ANYA, '2', { name: 'Вторая поездка', curs: ['USD', 'VND'] });
  assert.deepEqual(e.rates, { USD: 1, VND: 0.00004 });
  assert.deepEqual(fake.rowsOf('trip-2', 'Курсы').map(x => [x.Валюта, x.ЦБ, x.Свой, x.Обновлено !== '']), [['VND', 0.00004, '', true], ['USD', 1, '', true],
    ['RUB', 320, '', false]], 'RUB убрали: его прежний курс помечен устаревшим');
}

// ---------- компания: добавить человека, исправить — сразу во всех его поездках ----------
{
  const fake = world();
  setupTrips(fake);
  const people = sheet => fake.rowsOf(sheet, 'Участники').map(p => [p.Имя, p.Ник, p.Пол]), company = () => fake.rowsOf('main', 'Компания').map(p => Object.values(p));
  const list = user => api(fake, user, 'home', {}).company.map(p => [p.key, p.name, p.nick, p.sex]);
  const put = (user, key, name, sex, nick = '') => api(fake, user, 'savePerson', { key, data: { name, nick, sex } });
  const books = () => JSON.stringify(fake.books), was = books();
  for (const [user, key, name, sex, nick, re] of [
    [STRANGER, undefined, 'Ева', 'Ж', '', /^Error: Компанию может править только участник одной из поездок$/],
    [ANYA, undefined, 'Ева', '', '', /«Пол»/], [ANYA, undefined, 'Ева', 'X', '', /«Пол»/], [ANYA, undefined, 'Ева', 'Ж', 'a b', /«Ник»/],
    [ANYA, undefined, ' ', 'Ж', '', /Имя — до 30 знаков/], [ANYA, undefined, 'Аня; Борис', 'Ж', '', /Имя — до 30 знаков/],
    [ANYA, undefined, 'вера', 'Ж', '', /Имя «Вера» уже занято/], [ANYA, undefined, 'Ева', 'Ж', '@Boris', /Ник @boris уже у «Борис»/],
    [ANYA, '1:4', 'Глеб', 'Ж', '', /Имя «Глеб» уже занято/], // Глеб — в другой поездке, но компания одна
    [ANYA, '9:9', 'Ева', 'Ж', '', /обнови страницу/], [GLEB, '1:3', 'Боря', 'М', '', /обнови страницу/],
  ]) assert.throws(() => put(user, key, name, sex, nick), re, [key, name, sex, nick].join());
  assert.equal(books(), was);

  // Новый человек: строка «Компании», ни в одной таблице поездки его нет. Видит его только тот, кто добавил
  let h = put(ANYA, undefined, ' Ева ', 'Ж', 't.me/Eva_Trip');
  assert.deepEqual([h.key, h.company.at(-1)], ['c:2', { key: 'c:2', name: 'Ева', nick: 'eva_trip', sex: 'Ж', bday: '', ways: [], me: false, off: false }]);
  assert.deepEqual(company(), [['Ева', '', 'eva_trip', 'Ж', '', 1, '', '']]);
  assert.deepEqual([list(VERA).map(p => p[1]), list(GLEB).map(p => p[1])], [['Вера', 'Аня', 'Борис'], ['Глеб', 'Аня']]);

  // Правка: себя — в обеих поездках, с записями; имя, ник и пол — и в «Компании», чтобы пол знали в следующих поездках
  fake.addRow('trip-2', 'Расходы', { ID: 1, 'За что': 'Ужин', Сумма: 10, Валюта: 'VND', Курс: 1, Платил: 'Аня', Статус: 'Активна', Записал: 'Аня' });
  h = put(ANYA, '1:2', 'Анна', 'Ж');
  assert.deepEqual([h.me, people('main')[0], people('trip-2')[0], fake.rowsOf('trip-2', 'Расходы')[0].Платил], ['Анна', ['Анна', '', 'Ж'], ['Анна', '', 'Ж'], 'Анна']);
  assert.deepEqual(company().at(-1), ['Анна', 1, '', 'Ж', '', 1, '', '']);
  assert.deepEqual(api(fake, ANYA, 'load', { trip: '2' }).sex, { анна: 'Ж' });

  // День рождения — в «Компании», в поездках его нет; переименование его не трогает, пустой — стирает
  const born = (user, key, name, bday) => api(fake, user, 'savePerson', { key, data: { name, sex: 'Ж', bday } }).company.find(p => p.key === key).bday;
  assert.equal(born(ANYA, '1:2', 'Анна', '1994-05-03'), '1994-05-03');
  assert.equal(born(VERA, '1:4', 'Вера', '2000-02-29'), '2000-02-29');
  assert.equal(api(fake, ANYA, 'home', {}).company.find(p => p.name === 'Вера').bday, '2000-02-29', 'вписала Вера — видит и Анна');
  api(fake, ANYA, 'rename', { trip: '1', old: 'Анна', name: 'Аня' });
  assert.equal(api(fake, ANYA, 'home', {}).company[0].bday, '1994-05-03');
  for (const bad of ['1994-02-30', '1899-12-31', '2999-01-01', '03.05.1994']) assert.throws(() => born(ANYA, '1:2', 'Анна', bad), /«День рождения»/, bad);
  assert.equal(born(ANYA, '1:2', 'Анна', ''), '');

  // Ева без ника в поездке: Борис исправил — у Ани не появилась вторая Ева (строка «Компании» узнана по имени: Аня — из его поездки)
  put(ANYA, 'c:2', 'Ева', 'Ж');
  api(fake, ANYA, 'saveTrip', { trip: '1', data: { name: 'Тестовая поездка', start: '2026-12-10', end: '2026-12-25', tz: 'Asia/Ho_Chi_Minh', curs: ['VND', 'USD', 'RUB'], morning: '', people: [{ key: 'c:2' }] } });
  assert.deepEqual(people('main').at(-1), ['Ева', '', 'Ж']);
  api(fake, { id: 2, first_name: 'Борис' }, 'rename', { trip: '1', old: 'Ева', name: 'Евгения' });
  assert.deepEqual([people('main').at(-1)[0], company()[0][0], list(ANYA).map(p => p[1])], ['Евгения', 'Евгения', ['Анна', 'Борис', 'Вера', 'Евгения', 'Глеб']]);
  // Незнакомый Глебу человек с тем же именем из чужой «Компании» к его людям не приклеится: пол Евгении в его поездке не известен
  fake.addRow('main', 'Компания', { Имя: 'Жора', Пол: 'М', Добавил: 2 });
  fake.addRow('trip-2', 'Участники', { Имя: 'Жора' });
  assert.deepEqual(list(GLEB).at(-1).slice(1), ['Жора', '', '']);

  // Вошёл в другую поездку из чата — пол уже известен по Telegram ID; новая поездка — с именем и полом из компании
  put({ id: 2, first_name: 'Борис' }, '1:3', 'Борис', 'М', 'boris');
  fake.members['-102:2'] = 'member';
  assert.deepEqual(api(fake, { id: 2, first_name: 'Boris' }, 'load', { trip: '2' }).sex, { анна: 'Ж', boris: 'М' });
  const made = api(fake, ANYA, 'saveTrip', { data: { name: 'Ещё', start: '2027-01-10', end: '2027-01-20', tz: 'Europe/Moscow', curs: ['RUB'], morning: '', people: [] } });
  assert.deepEqual([made.me, made.sex], ['Анна', { анна: 'Ж' }]);

  // ＋ в «Кто едет» (trip): новый — и в «Компании», и в «Участниках» этой поездки, в ответе — её load. Не своя поездка — ничего не записано
  const before = books();
  assert.throws(() => api(fake, GLEB, 'savePerson', { trip: '1', data: { name: 'Зоя', sex: 'Ж' } }), /Нет доступа к поездке/);
  assert.equal(books(), before);
  h = api(fake, ANYA, 'savePerson', { trip: '1', data: { name: ' Зоя ', nick: '@Zoya_Trip', sex: 'Ж' } });
  assert.deepEqual([people('main').at(-1), h.load.people.at(-1), h.company.filter(p => p.name === 'Зоя').length, company().at(-1).slice(0, 4)],
    [['Зоя', 'zoya_trip', 'Ж'], { name: 'Зоя', nick: 'zoya_trip', ways: [] }, 1, ['Зоя', '', 'zoya_trip', 'Ж']]);
  assert.equal(api(fake, ANYA, 'savePerson', { key: h.company.find(p => p.name === 'Евгения').key, trip: '1', data: { name: 'Евгения', sex: 'Ж' } }).load.people.filter(p => p.name === 'Евгения').length, 1, 'правка с trip — в поездку второй раз не пишет');

  // «Куда переводить»: как ник — во всех поездках человека и в «Компании», строка на способ; странице — списком
  const boris = api(fake, ANYA, 'home', {}).company.find(p => p.name === 'Борис').key, cell = (sheet, n) => fake.rowsOf(sheet, 'Участники').find(p => p.Имя === n)['Куда переводить'];
  const pay = (ways, key = boris, trip) => api(fake, ANYA, 'savePerson', { key, trip, data: { name: 'Борис', sex: 'М', nick: 'boris', ways } });
  const quiet = books();
  for (const bad of ['RUB', [null], [{ cur: 'RU', bank: 'Т-Банк', num: '1' }], [{ cur: 'RUB', bank: ' ', num: '1' }], [{ cur: 'RUB', bank: 'Т-Банк', num: '' }],
    [{ cur: 'RUB', bank: 'Т;Банк', num: '1' }], [{ cur: 'RUB', bank: 'Т-Банк', num: '1\n2' }], [{ cur: 'RUB', bank: 'Т-Банк', num: '1'.repeat(41) }],
    Array(11).fill({ cur: 'RUB', bank: 'Т-Банк', num: '1' })]) assert.throws(() => pay(bad), /«Куда переводить»/, JSON.stringify(bad));
  assert.equal(books(), quiet, 'ошибка — ничего не записано');
  assert.deepEqual(fake.tab('main', 'Компания')[0].splice(-2), ['Куда переводить', 'Удалён']); // «Компания» старая, колонок ещё нет: допишутся при записи
  const two = [{ cur: 'RUB', bank: 'Т-Банк', num: '+7 900 000-12-34' }, { cur: 'VND', bank: 'Vietcombank', num: '9704 0000 0000 0000' }];
  h = pay([{ cur: 'rub', bank: ' Т-Банк ', num: '+7 900 000-12-34' }, two[1]], boris, '1');
  const text = 'RUB; Т-Банк; +7 900 000-12-34\nVND; Vietcombank; 9704 0000 0000 0000';
  assert.deepEqual([cell('main', 'Борис'), cell('trip-2', 'Boris'), fake.rowsOf('main', 'Компания').find(p => p.Имя === 'Борис')['Куда переводить']], [text, text, text]);
  assert.deepEqual([h.company.find(p => p.key === boris).ways, h.load.people.find(p => p.name === 'Борис').ways], [two, two]);
  assert.deepEqual(api(fake, { id: 2, first_name: 'Борис' }, 'load', { trip: '2' }).people.find(p => p.name === 'Boris').ways, two, 'и в другой его поездке (там он — Boris)');
  pay(undefined);
  assert.equal(cell('main', 'Борис'), text, 'без поля — не трогаем');
  // вошёл в поездку из чата заново — способы из «Компании», как пол
  const P = fake.tab('trip-2', 'Участники');
  P.splice(P.findIndex(r => r[0] === 'Boris'), 1);
  assert.deepEqual(api(fake, { id: 2, first_name: 'Борис' }, 'load', { trip: '2' }).people.find(p => p.name === 'Борис').ways, two, 'вошёл из чата');
  // новая поездка — со способами из компании; руками испорченная строка пропускается
  const t = api(fake, ANYA, 'saveTrip', { data: { name: 'Озеро', start: '2027-02-01', end: '2027-02-05', tz: 'Europe/Moscow', curs: ['RUB'], morning: '', people: [{ key: boris }] } });
  assert.deepEqual(t.people.find(p => p.name === 'Борис').ways, two);
  fake.tab('main', 'Участники').find(r => r[0] === 'Борис')[fake.tab('main', 'Участники')[0].indexOf('Куда переводить')] = 'Т-Банк +7 900\nRUB; Сбер; 2200 0000\nRUB;;1';
  assert.deepEqual(api(fake, ANYA, 'load', { trip: '1' }).people.find(p => p.name === 'Борис').ways, [{ cur: 'RUB', bank: 'Сбер', num: '2200 0000' }]);
  pay([]);
  assert.deepEqual([cell('main', 'Борис'), cell('trip-2', 'Борис')], ['', ''], 'пустой список — стирает');
}

// ---------- события «Плана»: создать, исправить, опрос в чат, отменить ----------
{
  const fake = world();
  setupTrips(fake);
  const polls = () => fake.sent.filter(m => m.method === 'sendPoll');
  const cells = (sheet, n) => { const o = fake.rowsOf(sheet, 'План')[n - 2]; return Object.assign(o, { Дата: ymd(o.Дата), Изменено: o.Изменено instanceof Date }); };
  api(fake, ANYA, 'load', { trip: '1' }); // курсы за сегодня записаны

  // Строка, вписанная руками без ID, получает ID при load — под очередью; дальше load в очередь не встаёт
  fake.addRow('main', 'План', { Дата: new Date(2026, 11, 20), Что: 'Руками' });
  let taken = fake.lock.taken, L = api(fake, VERA, 'load', { trip: '1' });
  assert.deepEqual([fake.lock.taken - taken, L.plan.map(p => [p.id, p.what])], [1, [[1, 'Руками']]]);
  fake.lock.busy = true;
  assert.deepEqual(api(fake, VERA, 'load', { trip: '1' }).plan.map(p => p.id), [1]);
  fake.lock.busy = false;

  // Новое событие с опросом: точные ячейки, опрос неанонимный в чат поездки, POLL_ — поездка и событие
  const ev = { date: '2026-12-20', time: '09:30', what: 'Музей', where: 'Центр', link: 'https://example.com/museum', tag: ['Аня', 'Борис'], poll: true,
    note: '  Взять студенческие\nи наличные \n' };
  let r = api(fake, ANYA, 'savePlan', { trip: '1', data: ev });
  const pollId = n => '5' + String(n).padStart(18, '0'), poll = pollId(1); // как в подделке: 19 цифр, а длинные ID в репозитории ловит git grep
  assert.deepEqual([r.id, r.warning], [2, undefined]);
  const P2 = { ID: 2, Дата: '2026-12-20', Время: '9:30', Что: 'Музей', Где: 'Центр', Ссылка: 'https://example.com/museum', 'Кого тегнуть': 'Аня, Борис',
    Идут: '', 'Не идут': '', Опрос: poll, Статус: 'Активно', Записал: 'Аня', Изменил: 'Аня', Изменено: true, Комментарий: 'Взять студенческие\nи наличные' };
  assert.deepEqual(cells('main', 3), P2, 'ID опроса — текстом, все цифры на месте');
  assert.deepEqual(polls(), [{ method: 'sendPoll', chat_id: '-101', question: '20.12.2026 9:30 — Музей, Центр',
    options: [{ text: 'Пойду' }, { text: 'Не пойду' }], is_anonymous: false }]);
  assert.equal(fake.props['POLL_' + poll], '1:2');
  // участников зовёт ответ на опрос: в самом опросе упоминания не работают
  const calls = () => fake.sent.filter(m => m.method === 'sendMessage' && /^Ждём ответ/.test(m.text));
  assert.deepEqual(calls(), [{ method: 'sendMessage', parse_mode: 'HTML', chat_id: '-101', text: 'Ждём ответ: <a href="tg://user?id=1">Аня</a>, @boris',
    reply_parameters: { message_id: calls()[0].reply_parameters.message_id, allow_sending_without_reply: true } }]);
  assert.ok(calls()[0].reply_parameters.message_id > 0);
  assert.deepEqual(r.plan[1], { row: 3, id: 2, date: '2026-12-20', time: '9:30', what: 'Музей', where: 'Центр', link: 'https://example.com/museum',
    tag: ['Аня', 'Борис'], going: [], notGoing: [], poll: true, status: 'Активно', by: 'Аня', editedBy: 'Аня', edited: r.plan[1].edited, note: 'Взять студенческие\nи наличные' });
  // Правка той же строки: опрос второй раз не шлётся
  r = api(fake, VERA, 'savePlan', { trip: '1', id: 2, data: Object.assign({}, ev, { time: '', what: 'Музей истории', tag: [], note: undefined }) });
  assert.deepEqual(cells('main', 3), Object.assign({}, P2, { Время: '', Что: 'Музей истории', 'Кого тегнуть': '', Изменил: 'Вера', Комментарий: '' }));
  assert.equal(polls().length, 1);
  // Длинный вопрос обрезан до 300 знаков, комментарий — до 500
  r = api(fake, ANYA, 'savePlan', { trip: '1', data: { date: '2026-12-21', what: 'М'.repeat(200), where: 'Г'.repeat(200), poll: true, note: 'К'.repeat(600) } });
  assert.equal(polls().at(-1).question.length, 300);
  assert.equal(calls().length, 1, 'участников не выбрали — звать некого');
  assert.deepEqual([cells('main', 4).Комментарий.length, r.plan.find(p => p.id === 3).note.length], [500, 500]);

  // Ошибки формы: ничего не записано
  const was = JSON.stringify(fake.books);
  for (const [d, re] of [[{ what: ' ' }, /«Что»/], [{ date: '' }, /«Дата»/], [{ time: '25:00' }, /«Время»/], [{ time: '9' }, /«Время»/],
    [{ link: 'javascript:alert(1)' }, /«Ссылка»/], [{ tag: ['Петя'] }, /«Участники»/]]) {
    assert.throws(() => api(fake, ANYA, 'savePlan', { trip: '1', data: Object.assign({}, ev, d) }), re, JSON.stringify(d));
  }
  assert.throws(() => api(fake, ANYA, 'savePlan', { trip: '1', id: 99, data: ev }), /Этой записи уже нет/);
  assert.throws(() => api(fake, STRANGER, 'savePlan', { trip: '1', data: ev }), /Нет доступа к поездке/);
  assert.equal(JSON.stringify(fake.books), was);

  // Telegram не принял опрос: событие сохранено, warning; следующее сохранение с галочкой шлёт его снова
  fake.fail.sendPoll = 'Bad Request: chat not found';
  r = api(fake, ANYA, 'savePlan', { trip: '1', data: Object.assign({}, ev, { what: 'Ужин' }) });
  assert.deepEqual([r.id, r.warning, cells('main', 5).Опрос], [4, 'Опрос не отправлен: Telegram его не принял, попробуй сохранить ещё раз', '']);
  delete fake.fail.sendPoll;
  r = api(fake, ANYA, 'savePlan', { trip: '1', id: 4, data: Object.assign({}, ev, { what: 'Ужин' }) });
  assert.deepEqual([r.warning, cells('main', 5).Опрос, fake.props['POLL_' + pollId(3)]], [undefined, pollId(3), '1:4']);
  // Упоминания не ушли: опрос в чате и записан, событие сохранено, повтора со страницы нет
  fake.fail.sendMessage = 'Bad Request';
  r = api(fake, ANYA, 'savePlan', { trip: '1', id: 1, data: Object.assign({}, ev, { what: 'Руками' }) });
  assert.deepEqual([r.warning, cells('main', 2).Опрос, fake.props['POLL_' + pollId(4)]], [undefined, pollId(4), '1:1']);
  delete fake.fail.sendMessage;
  // Сеть упала на опросе: событие сохранено, warning, а не ошибка (повтор со страницы завёл бы второе событие)
  const fetchAll = fake.globals.UrlFetchApp.fetchAll;
  fake.globals.UrlFetchApp.fetchAll = () => { throw new Error('Address unavailable'); };
  r = api(fake, ANYA, 'savePlan', { trip: '1', data: Object.assign({}, ev, { what: 'Пляж' }) });
  fake.globals.UrlFetchApp.fetchAll = fetchAll;
  assert.deepEqual([r.id, r.warning, cells('main', 6).Что, cells('main', 6).Опрос], [5, 'Опрос не отправлен: Telegram его не принял, попробуй сохранить ещё раз', 'Пляж', '']);
  // У поездки нет чата: событие сохранено, опроса нет, warning
  run(fake).saveTripRow_({ id: 2, chat: '' });
  const n = polls().length;
  r = api(fake, ANYA, 'savePlan', { trip: '2', data: Object.assign({}, ev, { tag: ['Глеб'] }) });
  assert.deepEqual([r.id, r.warning, polls().length, fake.rowsOf('trip-2', 'План').map(p => p.Что)], [1, 'Опрос не отправлен: у поездки нет чата', n, ['Музей']]);

  // Удаление («Удалить» = cancel): статус, кто и когда; строка остаётся, в load — со статусом (страница зачёркивает), исправить нельзя
  r = api(fake, VERA, 'cancel', { trip: '1', kind: 'plan', id: 2 });
  assert.deepEqual(cells('main', 3), Object.assign({}, P2, { Время: '', Что: 'Музей истории', 'Кого тегнуть': '', Статус: 'Отменено', Изменил: 'Вера', Комментарий: '' }));
  const st = x => x.plan.map(p => p.id + ' ' + p.status);
  assert.deepEqual(st(r), ['1 Активно', '2 Отменено', '3 Активно', '4 Активно', '5 Активно']);
  assert.deepEqual(st(api(fake, ANYA, 'load', { trip: '1' })), st(r));
  // правка удалённого: остаётся удалённым; опрос (у «Пляжа» его ещё нет) не уходит
  api(fake, VERA, 'cancel', { trip: '1', kind: 'plan', id: 5 });
  const asked = polls().length;
  r = api(fake, ANYA, 'savePlan', { trip: '1', id: 5, data: Object.assign({}, ev, { what: 'Пляж у отеля' }) });
  assert.deepEqual([cells('main', 6).Что, cells('main', 6).Статус, cells('main', 6).Изменил, cells('main', 6).Опрос, polls().length, st(r)[4]],
    ['Пляж у отеля', 'Отменено', 'Аня', '', asked, '5 Отменено']);
  // ↩ — savePlan с restore: снова «Активно», кто восстановил; опрос у события уже был — второй не уходит
  const sent = polls().length;
  r = api(fake, ANYA, 'savePlan', { trip: '1', id: 2, restore: true, data: Object.assign({}, ev, { what: 'Музей истории', time: '', tag: [], note: '' }) });
  assert.deepEqual([cells('main', 3).Статус, cells('main', 3).Изменил, polls().length, st(r)[1]], ['Активно', 'Аня', sent, '2 Активно']);
}

// ---------- комментарий, «впишет сам» («Имя: ?») и fillShare ----------
{
  const fake = world();
  setupTrips(fake);
  const BORIS = { id: 2, first_name: 'Борис', username: 'boris' };
  const today = api(fake, ANYA, 'load', { trip: '1' }).today;
  fake.members['-101:4'] = 'member';
  api(fake, GLEB, 'load', { trip: '1' }); // Глеб — в «Участниках»
  const save = (user, data, id) => api(fake, user, 'save', { trip: '1', kind: 'expense', id, data: Object.assign({ date: today, what: 'Ужин', amount: 900000, cur: 'VND',
    payers: [{ name: 'Аня' }], shares: [{ name: 'Аня', amount: 300000 }, { name: 'Борис', wait: true }, { name: 'Вера', wait: true }] }, data) });
  const cell = (n, h) => fake.rowsOf('main', 'Расходы')[n - 2][h];

  // Комментарий: без пробелов по краям, переводы строк на месте, не длиннее 500. Ждущие — «Имя: ?»; пока их части поровну
  let r = save(ANYA, { note: '  Чаевые включены\nсчёт у Ани  ' });
  assert.deepEqual([cell(2, 'Доли'), cell(2, 'Комментарий'), r.expenses[0].note, r.expenses[0].shares],
    ['Аня: 300 000; Борис: ?; Вера: ?', 'Чаевые включены\nсчёт у Ани', 'Чаевые включены\nсчёт у Ани', 'Аня: 300 000; Борис: ?; Вера: ?']);
  assert.deepEqual(run(fake).balances_(r.expenses, [], ['Аня', 'Борис', 'Вера']).spent, { Аня: 300000, Борис: 300000, Вера: 300000 });
  save(ANYA, { note: 'х'.repeat(600) }, 1);
  assert.equal(cell(2, 'Комментарий').length, 500);
  // Ждать нечего — просто имя: ждёт один (его часть — весь остаток) или остатка нет. Плательщику «впишет сам» не бывает
  save(ANYA, { shares: [{ name: 'Аня', amount: 300000 }, { name: 'Борис', wait: true }] }, 1);
  assert.equal(cell(2, 'Доли'), 'Аня: 300 000; Борис');
  save(ANYA, { shares: [{ name: 'Аня', amount: 900000 }, { name: 'Борис', wait: true }, { name: 'Вера', wait: true }] }, 1);
  assert.equal(cell(2, 'Доли'), 'Аня: 900 000; Борис; Вера');
  save(ANYA, { payers: [{ name: 'Аня', wait: true }, { name: 'Борис', wait: true }] }, 1);
  assert.equal(cell(2, 'Платил'), 'Аня; Борис');

  // fillShare: вписал свою сумму — меняются только «Доли», Изменил и Изменено; курс и комментарий не тронуты
  r = save(ANYA, { what: 'Рынок', amount: 1000000, note: 'фрукты', shares: [{ name: 'Аня', amount: 100000 }, { name: 'Борис', wait: true }, { name: 'Вера', wait: true }, { name: 'Глеб', wait: true }] });
  const K = fake.tab('main', 'Курсы');
  K.find(x => x[0] === 'VND')[K[0].indexOf('Свой')] = 2; // курс поменялся — строка свой не меняет
  const before = fake.rowsOf('main', 'Расходы')[1];
  r = api(fake, BORIS, 'fillShare', { trip: '1', id: r.id, amount: 200000 });
  const after = fake.rowsOf('main', 'Расходы')[1];
  assert.deepEqual([after.Доли, after.Изменил, after.Курс, after.Комментарий, after.Записал], ['Аня: 100 000; Борис: 200 000; Вера: ?; Глеб: ?', 'Борис', 1, 'фрукты', 'Аня']);
  assert.deepEqual(Object.keys(before).filter(h => h !== 'Изменено' && String(before[h]) !== String(after[h])), ['Доли', 'Изменил'], 'Изменено — та же минута');
  assert.equal(r.expenses[1].shares, 'Аня: 100 000; Борис: 200 000; Вера: ?; Глеб: ?');
  // Ошибки: не жду — уже вписал, нет в расходе, больше остатка, точность и ноль. Ничего не записано
  fake.members['-101:5'] = 'member';
  api(fake, DINA, 'load', { trip: '1' }); // Дина — в «Участниках», но не в расходе
  const was = JSON.stringify(fake.books);
  for (const [user, amount, re] of [[BORIS, 1, /^Error: Твоя часть уже указана$/], [DINA, 1, /^Error: Тебя нет в этом расходе$/],
    [ANYA, 1, /^Error: Твоя часть уже указана$/], [VERA, 700001, /^Error: Больше остатка: осталось 700 000 VND$/], [VERA, 0.5, /«Моя часть»/],
    [VERA, 0, /«Моя часть»/], [VERA, 'много', /«Моя часть»/]]) assert.throws(() => api(fake, user, 'fillShare', { trip: '1', id: 2, amount }), re, String(amount));
  assert.throws(() => api(fake, VERA, 'fillShare', { trip: '1', id: 9, amount: 1 }), /Этой записи уже нет/);
  assert.equal(JSON.stringify(fake.books), was);
  // Предпоследний вписал — последний больше не ждёт: его часть — весь остаток
  r = api(fake, VERA, 'fillShare', { trip: '1', id: 2, amount: 300000 });
  assert.equal(cell(3, 'Доли'), 'Аня: 100 000; Борис: 200 000; Вера: 300 000; Глеб');
  assert.throws(() => api(fake, GLEB, 'fillShare', { trip: '1', id: 2, amount: 400000 }), /Твоя часть уже указана/);
  // Вписал весь остаток — ждать остальным нечего
  save(ANYA, { shares: [{ name: 'Аня', amount: 300000 }, { name: 'Борис', wait: true }, { name: 'Вера', wait: true }, { name: 'Глеб', wait: true }] }, 2);
  api(fake, BORIS, 'fillShare', { trip: '1', id: 2, amount: 600000 });
  assert.equal(cell(3, 'Доли'), 'Аня: 300 000; Борис: 600 000; Вера; Глеб');
  // Отменённый — не вписать
  save(ANYA, {}, 2);
  api(fake, ANYA, 'cancel', { trip: '1', kind: 'expense', id: 2 });
  assert.throws(() => api(fake, BORIS, 'fillShare', { trip: '1', id: 2, amount: 1 }), /^Error: Расход удалён: сумму уже не вписать$/);
}

// ---------- долги по парам в чат: кто кому за свои расходы, а не меньше переводов; возврат — когда получатель подтвердил ----------
{
  const fake = world();
  setupTrips(fake);
  const BORIS = { id: 2, first_name: 'Борис', username: 'boris' };
  const today = api(fake, ANYA, 'load', { trip: '1' }).today;
  const spend = (user, payer, share, amount) => api(fake, user, 'save', { trip: '1', kind: 'expense',
    data: { date: today, what: 'Ужин', amount, cur: 'VND', payers: [{ name: payer }], shares: [{ name: share }] } });
  const debts = () => { api(fake, ANYA, 'sendDebts', { trip: '1', cur: 'VND' }); return fake.sent.filter(m => m.method === 'sendMessage').at(-1).text; };
  spend(ANYA, 'Аня', 'Вера', 500000);
  spend(BORIS, 'Борис', 'Аня', 300000);
  const ANYA_A = '<a href="tg://user?id=1">Аня</a>', VERA_A = '<a href="tg://user?id=3">Вера</a>';
  // меньше переводов дало бы «Вера → Борис 300 000, Вера → Аня 200 000»: такой перевод ни одним расходом не объяснить
  assert.equal(debts(), 'Кто кому переводит:\n\n' + VERA_A + ' → Аня: 500 000 VND\n\n' + ANYA_A + ' → Борис: 300 000 VND');
  api(fake, VERA, 'save', { trip: '1', kind: 'return', data: { date: today, from: 'Вера', to: 'Аня', amount: 500000, cur: 'VND' } });
  assert.equal(debts(), 'Кто кому переводит:\n\n' + ANYA_A + ' → Борис: 300 000 VND', 'возврат записала Вера, а не получатель, — в долгах сразу');
}

// ---------- sendPlan: текст плана со страницы — в чат поездки как есть. В таблицу не пишет, утренний план не отменяет ----------
{
  const fake = world();
  setupTrips(fake);
  api(fake, VERA, 'load', { trip: '1' }); // курсы за сегодня записаны
  const before = JSON.stringify(fake.books), msgs = () => fake.sent.filter(m => m.method === 'sendMessage'), count = msgs().length;
  const send = (who, text) => api(fake, who, 'sendPlan', { trip: '1', text });
  fake.lock.busy = true;
  assert.deepEqual(send(VERA, ' План на 20.12.2026:\n8:00 — Завтрак, Кафе <А>\n'), {});
  fake.lock.busy = false;
  assert.deepEqual(msgs().slice(count), [{ method: 'sendMessage', chat_id: '-101', text: 'План на 20.12.2026:\n8:00 — Завтрак, Кафе <А>' }]);
  assert.deepEqual([JSON.stringify(fake.books), fake.props.PLAN_DAY_1], [before, undefined]);
  for (const [who, text, re] of [[ANYA, ' \n', /«Текст для чата»/], [ANYA, undefined, /«Текст для чата»/], [ANYA, 'я'.repeat(4097), /«Текст для чата»/], [STRANGER, 'План', /Нет доступа к поездке/]]) {
    assert.throws(() => send(who, text), re);
  }
  assert.equal(msgs().length, count + 1, 'с ошибкой — в чат ничего');
  fake.fail.sendMessage = 'Forbidden: bot was kicked from the group chat';
  assert.throws(() => send(ANYA, 'План'), /Telegram не принял сообщение/);
  delete fake.fail.sendMessage;
}

// ---------- фото из Telegram: берёт сам вошедший — в «Фото» строкой data:, странице — по имени, только такие ----------
{
  const fake = world();
  setupTrips(fake);
  const calls = m => fake.sent.filter(x => x.method === m).length, row = n => fake.rowsOf('main', 'Участники')[n];
  const jpeg = s => 'data:image/jpeg;base64,' + btoa(s);
  fake.photos[1] = btoa('\xff\xd8 anya');
  const L = api(fake, ANYA, 'load', { trip: '1' });
  assert.deepEqual([row(0).Фото, L.photos], [jpeg('\xff\xd8 anya'), { аня: jpeg('\xff\xd8 anya') }], 'фото — в её строку и странице');
  assert.deepEqual(fake.sent.filter(x => x.method === 'getFile').map(x => x.file_id), ['s1'], 'берёт маленькое, 160 px');
  // уже с фото — Telegram не спрашиваем, в очередь не встаём
  const sent = fake.sent.length, taken = fake.lock.taken;
  api(fake, ANYA, 'load', { trip: '1' });
  assert.deepEqual([fake.sent.length, fake.lock.taken], [sent, taken]);
  // у Веры фото нет или скрыто: буква, снова спросим не раньше чем через 6 часов
  api(fake, VERA, 'load', { trip: '1' });
  api(fake, VERA, 'load', { trip: '1' });
  assert.deepEqual([row(2).Фото, calls('getUserProfilePhotos')], ['', 2]);
  delete fake.cache.ph3; // прошло 6 часов, а она открыла фото
  fake.photos[3] = btoa('vera');
  assert.equal(api(fake, VERA, 'load', { trip: '1' }).photos.вера, jpeg('vera'));
  // новый участник из чата — сразу с фото
  fake.members['-101:4'] = 'member';
  fake.photos[4] = btoa('gleb');
  api(fake, GLEB, 'load', { trip: '1' });
  assert.deepEqual([row(3).Имя, row(3).Фото], ['Глеб', jpeg('gleb')]);
  // ссылку, вписанную руками, странице не отдаём; на стартовом экране — фото людей его поездок
  const rows = fake.tab('main', 'Участники');
  rows[2][rows[0].indexOf('Фото')] = 'https://example.com/boris.jpg';
  assert.deepEqual(Object.keys(api(fake, ANYA, 'home', {}).photos), ['аня', 'вера', 'глеб']);
  // Telegram не ответил — без фото, вход не ломается
  fake.fail.getUserProfilePhotos = 'Bad Request: user not found';
  delete fake.cache.ph2;
  assert.equal(api(fake, { id: 2, first_name: 'Борис', username: 'boris' }, 'load', { trip: '1' }).me, 'Борис');
  delete fake.fail.getUserProfilePhotos;
}

// ---------- 🗑: поездка — в «Корзину» и обратно, участник — «Не едет» (старые записи и долги — с ним), человек компании — «Удалён» ----------
{
  const fake = world();
  setupTrips(fake);
  const BORIS = { id: 2, first_name: 'Борис' }, books = () => JSON.stringify(fake.books);
  const key = (user, name) => api(fake, user, 'home', {}).company.find(p => p.name === name).key;
  // Поездка: удаляет любой её участник — «Завершена»: её нет в списках и по ней не пускают, а в «Корзине» она у всех её участников
  assert.throws(() => api(fake, GLEB, 'delTrip', { trip: '1' }), /Нет доступа к поездке/);
  let h = api(fake, BORIS, 'delTrip', { trip: '1' });
  assert.deepEqual([h.trips, h.bin.map(t => t.id), fake.rowsOf('main', 'Поездки')[0].Завершена], [[], ['1'], 'да']);
  h = api(fake, ANYA, 'home', {});
  assert.deepEqual([h.trips.map(t => t.id), h.bin.map(t => [t.id, t.people.length])], [['2'], [['1', 3]]]);
  assert.throws(() => api(fake, ANYA, 'load', { trip: '1' }), /Нет доступа к поездке/);
  // Её экран из «Корзины» (bin) открывается, правка её не восстанавливает; записать в неё нельзя
  assert.deepEqual([api(fake, ANYA, 'load', { trip: '1', bin: true }).trip.done, api(fake, ANYA, 'load', { bin: true }).trip.id], [true, '2']);
  assert.throws(() => api(fake, GLEB, 'load', { trip: '1', bin: true }), /Нет доступа к поездке/);
  const L1 = api(fake, ANYA, 'saveTrip', { trip: '1', data: { name: 'Старая поездка', start: '2026-12-10', end: '2026-12-25', tz: 'Asia/Ho_Chi_Minh',
    curs: ['VND', 'USD', 'RUB'], morning: '8:00', people: [] } });
  assert.deepEqual([L1.trip.name, L1.trip.done, fake.rowsOf('main', 'Поездки')[0].Завершена], ['Старая поездка', true, 'да']);
  assert.throws(() => api(fake, ANYA, 'savePlan', { trip: '1', data: { date: '2026-12-13', what: 'Ужин' } }), /Нет доступа к поездке/);
  // Вернуть — тоже любой её участник; чужой — нет, уже возвращённую — «обнови страницу»
  assert.throws(() => api(fake, GLEB, 'delTrip', { trip: '1', restore: true }), /Нет доступа к поездке/);
  h = api(fake, VERA, 'delTrip', { trip: '1', restore: true });
  assert.deepEqual([h.trips.map(t => t.id), h.bin, fake.rowsOf('main', 'Поездки')[0].Завершена], [['1'], [], '']);
  assert.throws(() => api(fake, VERA, 'delTrip', { trip: '1', restore: true }), /обнови страницу/);

  // Участник: Аня убирает Бориса — «Не едет». Его расход остаётся в долгах (away: страница считает и его), доступ у него есть
  const exp = (payer, shares, more) => ({ trip: '1', kind: 'expense', data: Object.assign({ date: '2026-12-13', what: 'Ужин', amount: 300000, cur: 'VND',
    payers: [{ name: payer }], shares: shares.map(name => ({ name })) }, more) });
  api(fake, ANYA, 'save', exp('Борис', ['Аня', 'Борис', 'Вера']));
  const said = () => { api(fake, ANYA, 'sendDebts', { trip: '1', cur: 'VND' }); return fake.sent.at(-1).text; }, debts = said();
  assert.match(debts, /Аня<\/a> → Борис: 100 000 VND\n\n.*Вера<\/a> → Борис: 100 000 VND$/);
  let L = api(fake, ANYA, 'leave', { trip: '1', key: key(ANYA, 'Борис') });
  assert.deepEqual([L.people.map(p => p.name), L.away.map(p => p.name), fake.rowsOf('main', 'Участники')[1]['Не едет']], [['Аня', 'Вера'], ['Борис'], 'да']);
  assert.deepEqual(run(fake).balances_(L.expenses, L.returns, L.people.concat(L.away).map(p => p.name)).balances, { Аня: -100000, Вера: -100000, Борис: 200000 });
  assert.equal(said(), debts, 'в чат — те же долги');
  assert.equal(api(fake, BORIS, 'load', { trip: '1' }).me, 'Борис', 'видит, кто ему должен');
  assert.throws(() => api(fake, ANYA, 'leave', { trip: '1', key: key(ANYA, 'Борис') }), /обнови страницу/);
  // В новую запись и план его не выбрать; старую запись с ним править можно — он в ней остаётся
  const was = books();
  assert.throws(() => api(fake, ANYA, 'save', exp('Аня', ['Аня', 'Борис'])), /«Участвовал»/);
  assert.throws(() => api(fake, ANYA, 'savePlan', { trip: '1', data: { date: '2026-12-13', what: 'Ужин', tag: ['Борис'] } }), /«Участники»/);
  assert.equal(books(), was);
  api(fake, ANYA, 'save', Object.assign(exp('Борис', ['Аня', 'Борис', 'Вера'], { what: 'Ужин у моря' }), { id: 1 }));
  assert.deepEqual(['За что', 'Платил', 'Доли'].map(k => fake.rowsOf('main', 'Расходы')[0][k]), ['Ужин у моря', 'Борис', 'Аня; Борис; Вера']);
  // Вернуть — правкой поездки: та же строка без «Не едет», второй не появилось
  L = api(fake, ANYA, 'saveTrip', { trip: '1', data: { name: 'Тестовая поездка', start: '2026-12-10', end: '2026-12-25', tz: 'Asia/Ho_Chi_Minh',
    curs: ['VND', 'USD', 'RUB'], morning: '8:00', people: [{ key: key(ANYA, 'Борис') }] } });
  assert.deepEqual([L.people.map(p => p.name), L.away, fake.rowsOf('main', 'Участники').map(p => p.Имя + ':' + p['Не едет'])], [['Аня', 'Борис', 'Вера'], [], ['Аня:', 'Борис:', 'Вера:']]);

  // Компания: Аня удаляет Глеба — строки «Компании» у него не было, появилась с «Удалён». В поездке он остаётся, у себя самого — на месте; себя удалить нельзя
  assert.throws(() => api(fake, STRANGER, 'delPerson', { key: '2:3' }), /^Error: Компанию может править только участник одной из поездок$/);
  assert.throws(() => api(fake, ANYA, 'delPerson', { key: key(ANYA, 'Аня') }), /обнови страницу/);
  const gleb = key(ANYA, 'Глеб');
  h = api(fake, ANYA, 'delPerson', { key: gleb });
  assert.deepEqual([h.company.filter(p => p.off).map(p => p.key), fake.rowsOf('main', 'Компания').map(p => [p.Имя, p['Telegram ID'], p.Добавил, p.Удалён])], [[gleb], [['Глеб', 4, 1, 'да']]]);
  assert.deepEqual([api(fake, ANYA, 'load', { trip: '2' }).people.map(p => p.name), api(fake, GLEB, 'home', {}).company.map(p => p.name + ':' + p.off)], [['Аня', 'Глеб'], ['Глеб:false', 'Аня:false']]);
  h = api(fake, ANYA, 'delPerson', { key: gleb, restore: true });
  assert.deepEqual([h.company.find(p => p.key === gleb).off, fake.rowsOf('main', 'Компания')[0].Удалён], [false, '']);
}

console.log('api: all tests passed');
