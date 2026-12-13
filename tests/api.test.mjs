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
  assert.deepEqual(tabs('main'), ['Поездки'].concat(TRIP_TABS));
  assert.deepEqual(tabs('trip-2'), TRIP_TABS);
  assert.equal(fake.books['trip-old'], undefined);
  assert.deepEqual(fake.tab('main', 'Поездки')[0], ['ID', 'Название', 'Таблица', 'Чат', 'Начало', 'Конец', 'Часовой пояс', 'Валюты', 'Утренний план', 'Завершена']);
  assert.deepEqual(fake.tab('trip-2', 'Расходы')[0], ['ID', 'Дата', 'За что', 'Сумма', 'Валюта', 'Курс', 'Платил', 'Доли', 'Статус', 'Записал', 'Изменил', 'Изменено']);
  assert.deepEqual(fake.tab('trip-2', 'Инфо'), [], 'у «Инфо» заголовков нет');
  assert.deepEqual([t1.id, t1.sheet, t2.sheet], [1, 'main', 'https://example.com/spreadsheets/d/trip-2/edit']);
  assert.equal(fake.logs.some(l => /нет доступа/.test(l)), false);
  // Telegram: webhook с секретом, кнопка меню на страницу с адресом сервера, имя бота; триггер один, хоть setup и запускали дважды
  const calls = m => fake.sent.filter(x => x.method === m);
  const s0 = run(fake);
  assert.deepEqual(calls('setWebhook').at(-1), { method: 'setWebhook', url: 'https://example.com/exec?s=' + s0.webhookSecret_(), allowed_updates: ['message'] });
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
  head.pop();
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
  assert.equal(run(fake).isoOf_(fake.globals.Sheets.Spreadsheets.Values.get('main', "'Расходы'").values[1][11], true), '2026-12-14 09:30');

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

  // rename_ переписал все колонки: «Участники», Расходы (Платил, Доли, Записал, Изменил), Возвраты (Кто, Кому, Записал, Изменил).
  // «аня», поправленная руками, — тоже; остальной текст долей, чужие имена и другая поездка не тронуты
  const spend = o => fake.addRow('main', 'Расходы', Object.assign({ 'За что': 'Ужин', Сумма: 900000, Валюта: 'VND', Курс: 1, Статус: 'Активна' }, o));
  const back = o => fake.addRow('main', 'Возвраты', Object.assign({ Сумма: 10, Валюта: 'USD', Курс: 25000, Статус: 'Активна' }, o));
  spend({ ID: 1, Платил: 'Аня', Доли: 'Аня: 500 000; Борис: 20%; Вера', Записал: 'Аня', Изменил: 'аня' });
  spend({ ID: 2, Платил: 'Борис', Доли: 'Борис;аня', Статус: 'Отменена', Записал: 'Борис', Изменил: 'Борис' });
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
    [['Анна', 'Анна: 500 000; Борис: 20%; Вера', 'Анна', 'Анна', 'Активна'], ['Борис', 'Борис;Анна', 'Борис', 'Борис', 'Отменена']]);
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
  assert.deepEqual(rates(1), [{ VND: 1, USD: 25000, RUB: 250 }, 1]);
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
  // проверяем, что оно между началом теста и сейчас, и заменяем на «сейчас»
  const stamp = () => fake.globals.Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd HH:mm'), since = stamp();
  const p2 = n => String(n).padStart(2, '0'), day = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const row = (tab, n) => {
    const o = fake.rowsOf('main', tab)[n - 2], e = o['Изменено'], t = day(e) + ' ' + p2(e.getHours()) + ':' + p2(e.getMinutes());
    assert.ok(since <= t && t <= stamp(), 'Изменено в поясе поездки: ' + t);
    return Object.assign(o, { Дата: day(o['Дата']), Изменено: 'сейчас' });
  };
  const exp = (data, more) => Object.assign({ kind: 'expense', data: Object.assign({ date: today, what: 'Ужин', amount: 300000, cur: 'VND', payer: 'Аня',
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
  assert.deepEqual(L, { today, me: 'Аня', trips: [{ id: '1', name: 'Тестовая поездка' }, { id: '2', name: 'Вторая поездка' }],
    trip: { id: '1', name: 'Тестовая поездка', curs: ['VND', 'USD', 'RUB'], start: L.trip.start, end: L.trip.end },
    people: [{ name: 'Аня', nick: '' }, { name: 'Борис', nick: 'boris' }, { name: 'Вера', nick: '' }],
    rates: { VND: 1, USD: 25000, RUB: 320 }, expenses: [], returns: [],
    plan: [{ date: '2026-12-13', time: '9:00', what: 'Выезд', where: 'Отель', link: '', tag: '' }, { date: '2026-12-14', time: '8:00', what: 'Завтрак', where: '', link: '', tag: '' }],
    problems: [] });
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
  assert.deepEqual([L.me, L.people.at(-1), fake.lock.taken], ['Глеб', { name: 'Глеб', nick: '' }, 2]);

  // save: расход — точные ячейки. Доли — списком имён, курс — из «Курсов», Записал и Изменил — кто сохранил
  let r = ok(anya, 'save', exp());
  assert.equal(r.id, 1);
  const E1 = { ID: 1, Дата: today, 'За что': 'Ужин', Сумма: 300000, Валюта: 'VND', Курс: 1, Платил: 'Аня', Доли: 'Аня; Борис; Вера',
    Статус: 'Активна', Записал: 'Аня', Изменил: 'Аня', Изменено: 'сейчас' };
  assert.deepEqual(row('Расходы', 2), E1);
  assert.match(r.expenses[0].edited, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.deepEqual(r.expenses, [{ row: 2, id: 1, date: today, what: 'Ужин', amount: 300000, cur: 'VND', rate: 1, payer: 'Аня', shares: 'Аня; Борис; Вера',
    status: 'Активна', by: 'Аня', editedBy: 'Аня', edited: r.expenses[0].edited }]);
  // Своя сумма, процент до сотых и остаток; Борис записал, что платила Аня
  const taxi = [{ name: 'Аня', amount: 10 }, { name: 'Борис', pct: 33.33 }, { name: 'Вера', amount: '' }];
  r = ok(boris, 'save', exp({ what: 'Такси', amount: 30, cur: 'USD', shares: taxi }));
  assert.equal(r.id, 2);
  const E2 = { ID: 2, Дата: today, 'За что': 'Такси', Сумма: 30, Валюта: 'USD', Курс: 25000, Платил: 'Аня', Доли: 'Аня: 10; Борис: 33,33%; Вера',
    Статус: 'Активна', Записал: 'Борис', Изменил: 'Борис', Изменено: 'сейчас' };
  assert.deepEqual(row('Расходы', 3), E2);
  // Возврат
  r = ok(vera, 'save', back());
  assert.equal(r.id, 1);
  assert.deepEqual(row('Возвраты', 2), { ID: 1, Дата: today, Кто: 'Борис', Кому: 'Аня', Сумма: 4, Валюта: 'USD', Курс: 25000, Статус: 'Активна',
    Записал: 'Вера', Изменил: 'Вера', Изменено: 'сейчас' });
  assert.deepEqual(r.returns.map(x => [x.row, x.id, x.date, x.from, x.to, x.amount, x.cur, x.rate, x.status, x.by]), [[2, 1, today, 'Борис', 'Аня', 4, 'USD', 25000, 'Активна', 'Вера']]);

  // Ошибки формы: ничего не записано. Три доли по 33,33% от 100 — не весь расход
  const before = books();
  for (const [req, re] of [
    [exp({ shares: [{ name: 'Аня', pct: 33.333 }, { name: 'Борис' }] }), /«Доля: Аня»/],
    [exp({ amount: 100, shares: ['Аня', 'Борис', 'Вера'].map(name => ({ name, pct: 33.33 })) }), /Доли дают 99,99 из 100/],
    [exp({ cur: 'USD', amount: 30, shares: [{ name: 'Аня', amount: 10.005 }, { name: 'Борис' }] }), /«Доля: Аня»/],
    [exp({ shares: [{ name: 'Аня', amount: 400000 }, { name: 'Борис' }] }), /Доли больше расхода/],
    [exp({ shares: [] }), /хотя бы одного/],
    [exp({ shares: [{ name: 'Аня' }, { name: 'Петя' }] }), /«Кто участвовал»/],
    [exp({ shares: 'Аня; Борис' }), /«Кто участвовал»/],
    [exp({ payer: 'Петя' }), /«Кто платил»/],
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
  r = ok(vera, 'save', exp({ what: 'Сувенир', amount: 10, cur: 'USD', payer: 'Вера', shares: [{ name: 'Вера' }] }));
  assert.deepEqual([r.id, row('Расходы', 4)['Курс']], [3, 26000]);
  ok(vera, 'save', exp({ what: 'Сувенир', amount: 1000, cur: 'RUB', payer: 'Вера', shares: [{ name: 'Вера' }] }, { id: 3 }));
  assert.deepEqual([row('Расходы', 4)['Сумма'], row('Расходы', 4)['Курс']], [1000, 320]);
  assert.equal(fake.rowsOf('main', 'Расходы').length, 3, 'правка — та же строка');

  // cancel: статус, кто и когда; строка остаётся и в баланс не входит
  const bal = x => run(fake).balances_(x.expenses, x.returns, x.people.map(p => p.name)).balances;
  assert.deepEqual(bal(r), { Аня: 600000, Борис: -250000, Вера: -350000, Глеб: 0 });
  r = ok(vera, 'cancel', { kind: 'expense', id: 1 });
  assert.deepEqual(row('Расходы', 2), Object.assign({}, E1, { Статус: 'Отменена', Изменил: 'Вера' }));
  assert.equal(r.expenses[0].status, 'Отменена');
  assert.deepEqual(bal(r), { Аня: 400000, Борис: -150000, Вера: -250000, Глеб: 0 });
  // Отменённую не исправить, вторая отмена ничего не пишет, чужой ID — ошибка
  fail(anya, 'save', exp({}, { id: 1 }), /отменена/);
  const cancelled = books();
  ok(anya, 'cancel', { kind: 'expense', id: 1 });
  assert.equal(books(), cancelled);
  fail(anya, 'cancel', { kind: 'return', id: 7 }, /Этой записи уже нет/);

  // sendDebts: в чат поездки, должники — упоминаниями (@ник, без ника — ссылка по ID), кнопка-ссылка на баланс. Очередь не нужна
  const msgs = () => fake.sent.filter(m => m.method === 'sendMessage');
  const button = { inline_keyboard: [[{ text: 'Открыть баланс', url: 'https://t.me/test_trip_bot?startapp=1-balance' }]] };
  fake.lock.busy = true;
  assert.deepEqual(ok(anya, 'sendDebts', { cur: 'VND' }), {});
  fake.lock.busy = false;
  assert.deepEqual(msgs().at(-1), { method: 'sendMessage', chat_id: '-101', parse_mode: 'HTML', reply_markup: button,
    text: 'Кто кому переводит:\n<a href="tg://user?id=3">Вера</a> → Аня: 250 000 VND\n@boris → Аня: 150 000 VND' });
  // Telegram не принял упоминания — те же имена текстом, кнопка на месте; не принял и текст — ошибка странице
  fake.fail.sendMessage = p => p.parse_mode && "Bad Request: can't parse entities";
  ok(anya, 'sendDebts', { cur: 'RUB' });
  assert.deepEqual(msgs().slice(-2).map(m => [m.parse_mode, m.text, m.reply_markup]), [
    ['HTML', 'Кто кому переводит:\n<a href="tg://user?id=3">Вера</a> → Аня: 781,25 RUB\n@boris → Аня: 468,75 RUB', button],
    [undefined, 'Кто кому переводит:\nВера → Аня: 781,25 RUB\nБорис → Аня: 468,75 RUB', button]]);
  fake.fail.sendMessage = 'Forbidden: bot was kicked from the group chat';
  fail(anya, 'sendDebts', { cur: 'VND' }, /Telegram не принял сообщение/);
  delete fake.fail.sendMessage;
  fail(anya, 'sendDebts', { cur: 'EUR' }, /«Валюта»/);

  // rename: новое имя во всех записях; переименовал себя — me новое
  r = ok(boris, 'rename', { old: 'Борис', name: 'Боря' });
  assert.deepEqual([r.me, r.people[1]], ['Боря', { name: 'Боря', nick: 'boris' }]);
  assert.deepEqual([row('Расходы', 2)['Доли'], row('Расходы', 3)['Доли'], row('Расходы', 3)['Записал'], row('Возвраты', 2)['Кто']],
    ['Аня; Боря; Вера', 'Аня: 10; Боря: 33,33%; Вера', 'Боря', 'Боря']);
  assert.deepEqual(fake.rowsOf('main', 'Участники')[1], { Имя: 'Боря', 'Telegram ID': 2, Ник: 'boris' });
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

  // Строка, испорченная руками, — в problems; статус без учёта регистра
  fake.addRow('main', 'Расходы', { ID: 4, Дата: new Date(), 'За что': 'Руками', Сумма: 100, Валюта: 'VND', Курс: 1, Платил: 'Аня', Доли: 'Аня; Петя', Статус: 'активна' });
  L = ok(anya, 'load');
  assert.deepEqual([L.problems, L.expenses.at(-1).status], [['Расходы, строка 5: «Петя» нет в «Участниках»'], 'Активна']);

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

console.log('api: all tests passed');
