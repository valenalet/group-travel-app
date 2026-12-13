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

console.log('api: all tests passed');
