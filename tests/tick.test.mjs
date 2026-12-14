// node tests/tick.test.mjs — триггер tick_: утренний план и напоминания (apps-script/Tick.js) на подделках (tests/fakes.js).
// Время запусков задано по Хошимину через UTC: тест не зависит от пояса процесса (TZ=... node tests/tick.test.mjs)
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import Fakes from './fakes.js';

const dir = new URL('../apps-script/', import.meta.url);
const sources = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(new URL(f, dir), 'utf8'));
const quiet = { log() {}, warn() {}, error() {} };
// Новый запуск скрипта: кэши уровня файла (props_) пустые, как у каждого запуска триггера
const run = (fake, src = sources) => Fakes.load(src, fake.globals);

// Время по Хошимину (UTC+7, без перевода часов) → Date
const hcm = (iso, h, m = 0, s = 0) => new Date(Date.parse(iso + 'T00:00:00Z') + ((h - 7) * 60 + m) * 6e4 + s * 1e3);
const date = d => new Date(2026, 11, d); // ячейка-дата, как её вписал человек

// Пять поездок: 1 — таблицы нет, даты не заданы (падает в каждом запуске); 2 — идёт 12–14.12, в главной таблице;
// 3 — завершена, 4 — без чата, 5 — ещё не началась. У 3–5 на 13.12 тоже есть события
function world(trip2 = {}) {
  const fake = Fakes.create({ crypto, console: quiet });
  Object.assign(fake.props, { TELEGRAM_TOKEN: 'T', WEBAPP_URL: 'https://example.com/exec' });
  run(fake).setup();
  const trip = (id, name, sheet, chat, more) => fake.addRow('main', 'Поездки', Object.assign({ ID: id, Название: name, Таблица: sheet, Чат: chat,
    Начало: date(12), Конец: date(14), 'Часовой пояс': 'Asia/Ho_Chi_Minh', Валюты: 'VND', 'Утренний план': '8:00' }, more));
  trip(1, 'Сломанная', 'no-access', -101, { Начало: '', Конец: '' });
  trip(2, 'Вьетнам', 'main', -102, Object.assign({ 'Утренний план': 8 / 24 }, trip2));
  trip(3, 'Прошлая', 'trip-3', -103, { Завершена: 'да' });
  trip(4, 'Без чата', 'trip-4', '');
  trip(5, 'Будущая', 'trip-5', -105, { Начало: date(20), Конец: date(25) });
  ['trip-3', 'trip-4', 'trip-5'].forEach(id => fake.book(id));
  run(fake).setup();
  run(fake).setupTrip_('trip-3'); // завершённую setup не трогает, а «План» ей для проверки нужен
  const plan = (sheet, d, time, what, more) => fake.addRow(sheet, 'План', Object.assign({ Дата: date(d), Время: time, Что: what }, more));
  plan('main', 11, '10:00', 'Сборы');
  // Идут: Борис и Аня уже в «Кого тегнуть» — упомянуты один раз, Вера добавилась
  plan('main', 13, 14 / 24, 'Выезд в аэропорт', { 'Кого тегнуть': 'Аня, @Boris, Дина', Идут: 'Борис, Вера, аня' });
  plan('main', 13, '', 'Купить сим-карту');
  plan('main', 13, 9 / 24, 'Завтрак', { Где: 'Отель', Идут: 'Вера', 'Не идут': 'Борис' });
  plan('main', 13, '11:00', 'Экскурсия', { Статус: 'отменено', 'Кого тегнуть': 'Аня' }); // отменённое — ни в плане, ни в напоминаниях
  plan('main', 13, '12:35', 'Обед', { Где: 'Кафе <Сайгон>', Ссылка: 'https://example.com/cafe?a=1&b=2' });
  plan('main', 13, 0, 'Ночной поезд');
  plan('main', 14, '10:00', 'Музей');
  plan('main', 15, '10:00', 'Вылет');
  ['trip-3', 'trip-4', 'trip-5'].forEach(s => plan(s, 13, '9:00', 'Чужое событие', { 'Кого тегнуть': 'Глеб' }));
  const person = (name, id, nick = '') => fake.addRow('main', 'Участники', { Имя: name, 'Telegram ID': id, Ник: nick });
  person('Аня', 1); person('Борис', 2, 'boris'); person('Вера', 3);
  // Чтения таблиц: «id вкладка»; batchGet (все вкладки сразу) триггеру не нужен
  const V = fake.globals.Sheets.Spreadsheets.Values, get = V.get;
  fake.reads = [];
  V.get = (id, range, o) => { fake.reads.push(id + ' ' + range.replace(/'/g, '')); return get(id, range, o); };
  V.batchGet = () => { throw new Error('триггер читает только нужные вкладки'); };
  fake.sent.length = 0; // вызовы setup
  return fake;
}

// Сутки запусков через 5 минут с разбросом в секундах, как у настоящего триггера → [{ d, m: минуты по Хошимину, msgs, reads }]
const JITTER = [37, 0, 12, 50, 25]; // 12:35 — запуск ровно в начале минуты: граница окна
function day(fake, d, before = () => {}, src) {
  const out = [];
  for (let i = 0; i < 288; i++) {
    before(i * 5);
    const n = fake.sent.length, r = fake.reads.length;
    run(fake, src).tick_(hcm(d, 0, i * 5, JITTER[i % 5]));
    out.push({ d, m: i * 5 + JITTER[i % 5] / 60, msgs: fake.sent.slice(n), reads: fake.reads.slice(r) });
  }
  return out;
}
const sends = runs => runs.flatMap(r => r.msgs.map(x => Object.assign({ d: r.d, m: Math.floor(r.m) }, x)));

// ---------- пять дней подряд: до поездки, пустой день, два дня с планом, после ----------
{
  const fake = world();
  const runs = day(fake, '2026-12-11').concat(day(fake, '2026-12-12'));
  assert.deepEqual(sends(runs), [], 'до начала и в день без событий — тишина');
  assert.equal(fake.props.PLAN_DAY_2, '2026-12-12', 'пустой день тоже запомнен');
  runs.push(...day(fake, '2026-12-13'));
  // Музей перенесли с 10:00 на 10:20 в 9:30
  runs.push(...day(fake, '2026-12-14', m => {
    if (m !== 570) return;
    const rows = fake.tab('main', 'План');
    rows.find(r => r[rows[0].indexOf('Что')] === 'Музей')[rows[0].indexOf('Время')] = '10:20';
  }));
  const after = runs.length;
  runs.push(...day(fake, '2026-12-15'));
  assert.deepEqual(sends(runs.slice(after)), [], 'после конца — тишина');

  const all = sends(runs);
  assert.ok(all.every(x => x.method === 'sendMessage' && x.chat_id === '-102'), 'пишет только идущая поездка с чатом');
  // Утро: 8:00 по Хошимину (по UTC было бы 15:00), раз в день, по времени, без времени — в начале; текст без разметки
  const morning = all.filter(x => x.text.startsWith('План'));
  assert.deepEqual(morning.map(x => [x.d, x.m, x.parse_mode]), [['2026-12-13', 480, undefined], ['2026-12-14', 480, undefined]]);
  assert.equal(morning[0].text, 'План на 13.12.2026:\nКупить сим-карту\n0:00 — Ночной поезд\n9:00 — Завтрак, Отель\n' +
    '12:35 — Обед, Кафе <Сайгон>, https://example.com/cafe?a=1&b=2\n14:00 — Выезд в аэропорт');
  assert.equal(morning[1].text, 'План на 14.12.2026:\n10:00 — Музей');
  // Напоминания: каждое один раз, в первый запуск не раньше события; перенесённое — в новое время; дела без времени — нет
  const reminders = all.filter(x => x.text.startsWith('Напоминание'));
  assert.deepEqual(reminders.map(x => [x.d, x.m, x.parse_mode, x.text]), [
    ['2026-12-13', 0, 'HTML', 'Напоминание: 0:00 — Ночной поезд'],
    ['2026-12-13', 540, 'HTML', 'Напоминание: 9:00 — Завтрак, Отель\n<a href="tg://user?id=3">Вера</a>'],
    ['2026-12-13', 755, 'HTML', 'Напоминание: 12:35 — Обед, Кафе &lt;Сайгон&gt;, https://example.com/cafe?a=1&amp;b=2'],
    ['2026-12-13', 840, 'HTML', 'Напоминание: 14:00 — Выезд в аэропорт\n<a href="tg://user?id=1">Аня</a>, @boris, Дина, <a href="tg://user?id=3">Вера</a>'],
    ['2026-12-14', 620, 'HTML', 'Напоминание: 10:20 — Музей'],
  ]);
  assert.equal(all.length, morning.length + reminders.length, 'других сообщений нет');

  // Чтения: идущая поездка — только «План», «Участники» — только ради упоминаний (9:00 — только «Идут»); остальные поездки не читаются
  for (const r of runs) {
    const want = ['no-access План'].concat(r.d >= '2026-12-12' && r.d <= '2026-12-14' ? ['main План'] : [],
      r.d === '2026-12-13' && [540, 840].includes(Math.floor(r.m)) ? ['main Участники'] : []);
    assert.deepEqual(r.reads.filter(x => x !== 'main Поездки'), want, r.d + ' ' + r.m);
  }
  // Поездка без таблицы падает в каждом запуске и не мешает второй
  assert.equal(fake.logs.filter(l => l.startsWith('Поездка 1: ')).length, runs.length);
  assert.deepEqual(Object.keys(fake.props).filter(k => /^(PLAN_DAY|TICK)_/.test(k)).sort(), ['PLAN_DAY_2', 'TICK_2']);
}

// ---------- первый запуск, упоминание не принято, без утреннего плана ----------
{
  const fake = world({ 'Утренний план': '' });
  fake.fail.sendMessage = p => p.parse_mode && 'Bad Request: chat member not found';
  // Первый запуск в 14:03: прошедшие с утра события не шлются пачкой, 14:00 — шлётся
  run(fake).tick_(hcm('2026-12-13', 14, 3, 10));
  assert.deepEqual(fake.sent.map(x => [x.parse_mode, x.text]), [
    ['HTML', 'Напоминание: 14:00 — Выезд в аэропорт\n<a href="tg://user?id=1">Аня</a>, @boris, Дина, <a href="tg://user?id=3">Вера</a>'],
    [undefined, 'Напоминание: 14:00 — Выезд в аэропорт\nАня, Борис, Дина, Вера'],
  ]);
  run(fake).tick_(hcm('2026-12-13', 14, 8, 10));
  assert.equal(fake.sent.length, 2, 'повтора нет');
  assert.equal(fake.props.PLAN_DAY_2, undefined, '«Утренний план» пустой — утра нет');
}

// ---------- LEAD_MIN: напоминание за 30 минут ----------
{
  const fake = world();
  const src = sources.map(s => s.replace('const LEAD_MIN = 0;', 'const LEAD_MIN = 30;'));
  assert.notDeepEqual(src, sources);
  const reminders = sends(day(fake, '2026-12-13', () => {}, src)).filter(x => x.text.startsWith('Напоминание'));
  // 0:00 — в первом запуске: накануне триггер этой поездки не смотрел
  assert.deepEqual(reminders.map(x => [x.m, x.text.split('\n')[0]]), [[0, 'Напоминание: 0:00 — Ночной поезд'],
    [510, 'Напоминание: 9:00 — Завтрак, Отель'], [725, 'Напоминание: 12:35 — Обед, Кафе &lt;Сайгон&gt;, https://example.com/cafe?a=1&amp;b=2'],
    [810, 'Напоминание: 14:00 — Выезд в аэропорт']]);
}

console.log('tick: all tests passed');
