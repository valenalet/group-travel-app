// node tests/bot.test.mjs — webhook и ассистент (Bot.js) на подделках Google, Telegram и DeepSeek (tests/fakes.js).
// Каждый раздел — отдельный блок { } со своей подделкой (world()); сообщения идут через doPost с верным секретом, как от Telegram
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import Fakes from './fakes.js';

const dir = new URL('../apps-script/', import.meta.url);
const sources = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(new URL(f, dir), 'utf8'));
const quiet = { log() {}, warn() {}, error() {} };
// Новый запуск скрипта: кэши уровня файла пустые, как у каждого запроса в Apps Script
const run = fake => Fakes.load(sources, fake.globals);

function world() {
  const fake = Fakes.create({ crypto, console: quiet });
  Object.assign(fake.props, { TELEGRAM_TOKEN: 'T', WEBAPP_URL: 'https://example.com/exec', DEEPSEEK_KEY: 'K' });
  return fake;
}

// Скопировано из api.test.mjs: поездка 1 в чате -101 (Аня 1, Борис 2 @boris, Вера 3), 2 в чате -102 (Аня 1, Глеб 4), 3 завершена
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

// Подделке не хватает трёх вещей, дописываем здесь: сколько раз читали таблицы, сколько ждали очередь и держит ли запуск
// очередь, когда зовёт DeepSeek (у подделки releaseLock ничего не делает, занятость своим же запуском она не помнит)
function watch(fake) {
  const g = fake.globals, w = { reads: 0, held: 0, deepseek: [], waits: [] };
  const V = g.Sheets.Spreadsheets.Values, get = V.get, batchGet = V.batchGet, lock = g.LockService.getScriptLock, fetch = g.UrlFetchApp.fetch;
  V.get = (...a) => { w.reads++; return get(...a); };
  V.batchGet = (...a) => { w.reads++; return batchGet(...a); };
  g.LockService = { getScriptLock: () => { const l = lock(); return {
    waitLock: t => { l.waitLock(t); w.held++; }, tryLock: t => (w.waits.push(t), l.tryLock(t) && !!++w.held), releaseLock: () => { w.held--; } }; } };
  g.UrlFetchApp = Object.assign({}, g.UrlFetchApp, { fetch: (url, o) => {
    if (/deepseek/.test(url)) w.deepseek.push({ held: w.held, auth: o.headers && o.headers.Authorization });
    return fetch(url, o);
  } });
  return w;
}

// Telegram присылает сообщение на webhook
const post = (fake, update) => { const s = run(fake); s.doPost({ parameter: { s: s.webhookSecret_() }, postData: { contents: JSON.stringify(update) } }); };
let seq = 0;
const msg = (chat, from, text, more) => ({ update_id: ++seq,
  message: Object.assign({ message_id: 500 + seq, chat: { id: chat, type: chat < 0 ? 'supergroup' : 'private' }, from, text }, more) });
const replies = fake => fake.sent.filter(m => m.method === 'sendMessage');
const asked = fake => fake.web.log.filter(x => /deepseek/.test(x.url));
const people = (fake, id) => fake.rowsOf(id, 'Участники').map(p => [p['Имя'], p['Telegram ID'], p['Ник']]);
// Ошибки кода telegramPost_ глотает в журнал — их тут быть не должно
const clean = fake => assert.doesNotMatch(fake.logs.join('\n'), /TypeError|ReferenceError|SyntaxError|RangeError/);

const anya = { id: 1, first_name: 'Аня' }, boris = { id: 2, first_name: 'Борис', username: 'boris' };
const gleb = { id: 4, first_name: 'Глеб' }, dina = { id: 5, first_name: 'Дина' };
const ANSWER = 'Ответ ассистента'; // так отвечает подделка DeepSeek

// ---------- команды, повтор, боты, обычные сообщения, новый автор ----------
{
  const fake = world();
  setupTrips(fake);
  const w = watch(fake);
  fake.sent.length = 0;
  fake.members['-101:4'] = 'member'; // Глеб в чате первой поездки, но ещё не в её «Участниках»

  // /start в личке — подсказка про кнопку приложения, без DeepSeek
  post(fake, msg(1, anya, '/start'));
  assert.equal(replies(fake).length, 1);
  assert.match(replies(fake)[0].text, /кнопкой рядом с полем ввода/);

  // Повтор update_id (Telegram доставил ещё раз) обработан один раз: один запрос к DeepSeek, один ответ.
  // Первый вопрос за день записал курсы — одна очередь
  const twice = msg(1, anya, 'что сегодня?');
  post(fake, twice);
  post(fake, twice);
  assert.deepEqual([asked(fake).length, replies(fake).length, fake.lock.taken], [1, 2, 1]);

  // /here в группе — ID чата и куда его вписать; больше ничего: автор не вписан, DeepSeek не звали. В чате без поездки — тоже
  post(fake, msg(-101, gleb, '/here'));
  post(fake, msg(-200, anya, '/here@test_trip_bot'));
  assert.deepEqual(replies(fake).slice(2).map(r => [r.chat_id, r.text.split('\n')[0]]), [[-101, 'ID этого чата: -101'], [-200, 'ID этого чата: -200']]);
  assert.match(replies(fake)[2].text, /колонку «Чат».*«Поездки»/);
  assert.equal(people(fake, 'main').some(p => p[1] === 4), false);
  // Команда другому боту и /here в личке — молчим
  post(fake, msg(-101, anya, '/here@other_bot'));
  post(fake, msg(1, anya, '/here'));
  // Сообщения ботов пропускаем: ни ответа, ни записи
  post(fake, msg(-101, { id: 998, is_bot: true, first_name: 'Другой бот' }, '@test_trip_bot привет'));
  assert.deepEqual([replies(fake).length, asked(fake).length, fake.lock.taken], [4, 1, 1]);

  // Обычное сообщение в чате — ни DeepSeek, ни ответа. Знакомый автор не встаёт в очередь,
  // а со второго сообщения сервер не читает ни одной таблицы: автор в кэше
  post(fake, msg(-101, anya, 'всем привет'));
  let reads = w.reads;
  post(fake, msg(-101, anya, 'как дела?'));
  assert.equal(w.reads, reads);
  // Ответ человеку и чужой бот с похожим ником — не ассистенту
  post(fake, msg(-101, boris, 'да', { reply_to_message: { message_id: 1, from: anya, text: 'идём?' } }));
  post(fake, msg(-101, boris, '@test_trip_bot2 привет'));
  assert.deepEqual([replies(fake).length, asked(fake).length, fake.lock.taken], [4, 1, 1]);

  // Новый автор вписан в «Участники» под очередью, ответа нет; дальше — без очереди и без чтения таблиц
  post(fake, msg(-101, gleb, 'я тоже еду'));
  assert.deepEqual(people(fake, 'main').at(-1), ['Глеб', 4, '']);
  assert.equal(fake.lock.taken, 2);
  reads = w.reads;
  post(fake, msg(-101, gleb, 'ура'));
  assert.deepEqual([w.reads, fake.lock.taken, people(fake, 'main').length, replies(fake).length, asked(fake).length], [reads, 2, 4, 4, 1]);
  assert.equal(w.held, 0);
  clean(fake);
}

// ---------- ассистент: упоминание, ответ боту, что уходит в DeepSeek ----------
{
  const fake = world();
  const [t1] = setupTrips(fake);
  const w = watch(fake);
  fake.sent.length = 0;
  fake.tab('main', 'Инфо').push(['Отель', 'ул. Выдуманная, 1'], ['Рейс', 'XX 123', '14:05']);
  fake.addRow('main', 'План', { Дата: new Date(2026, 11, 14), Время: 0.375, Что: 'Выезд', Где: 'Отель', Идут: 'Аня, Борис', 'Не идут': 'Вера',
    Комментарий: 'Паспорта\nи зарядки' });
  fake.addRow('main', 'План', { Дата: new Date(2026, 11, 14), Время: '20:00', Что: 'Караоке', Статус: 'ОТМЕНЕНО' });
  fake.addRow('main', 'Расходы', { ID: 1, Дата: new Date(2026, 11, 13), 'За что': 'Ужин', Сумма: 900000, Валюта: 'VND', Курс: 1,
    Платил: 'Аня', Доли: 'Аня; Борис; Вера', Статус: 'Активна', Записал: 'Аня' });
  fake.addRow('main', 'Участники', { Имя: 'Ева', 'Не едет': 'да' }); // не едет: ни в участниках, ни в долгах

  // Упоминание (регистр ника не важен) — ответ в тот же чат на это сообщение, обычным текстом
  const ask = msg(-101, boris, '@Test_Trip_Bot где отель?');
  post(fake, ask);
  assert.deepEqual(replies(fake), [{ method: 'sendMessage', chat_id: -101, text: ANSWER, reply_to_message_id: ask.message.message_id }]);
  const [q] = asked(fake);
  assert.equal(q.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(q.payload.model, 'deepseek-flash');
  const [sys, user] = q.payload.messages;
  assert.deepEqual([sys.role, user.role, user.content], ['system', 'user', '@Test_Trip_Bot где отель?']);
  const s = run(fake);
  for (const part of [s.ASSISTANT_PROMPT, 'Поездка: Тестовая поездка', 'Сейчас: ' + s.today_(s.tripById_(t1.id)), 'Спрашивает: Борис',
    'Участники: Аня, Борис @boris, Вера', 'План (Дата | Время | Что | Где | Ссылка | Кого тегнуть | Идут | Не идут | Комментарий):\n2026-12-14 | 9:00 | Выезд | Отель |  |  | Аня, Борис | Вера | Паспорта и зарядки\n\n',
    'Инфо:\nОтель | ул. Выдуманная, 1\nРейс | XX 123 | 14:05', 'Кто кому переводит:\n\nБорис → Аня: 300 000 VND\n\nВера → Аня: 300 000 VND'])
    assert.ok(sys.content.includes(part), 'в промпте нет: ' + part);
  assert.doesNotMatch(sys.content, /Караоке/, 'отменённое событие ассистенту не уходит');
  assert.doesNotMatch(sys.content, /Ева/, 'кто не едет, того ассистент не знает');
  // Telegram ID не уходят: ни чата, ни ссылок на людей, ни колонки ID, ни полей сообщения Telegram
  assert.doesNotMatch(JSON.stringify(q.payload), /-101|tg:\/\/|Telegram ID|"(id|from|chat)"|<a /);
  // Курсы за день записаны под очередью, а DeepSeek звали уже без неё; ключ — из Script Properties
  assert.equal(fake.lock.taken, 1);
  assert.equal(fake.rowsOf('main', 'Курсы').length, 3);
  assert.deepEqual(w.deepseek, [{ held: 0, auth: 'Bearer K' }]);

  // Ответ на сообщение бота — ответ в тот же чат; DeepSeek видит и то сообщение. Знакомый и курсы за сегодня — без очереди
  const bot = { id: 999, is_bot: true, first_name: 'Бот', username: 'test_trip_bot' };
  const re = msg(-101, anya, 'а во сколько выезд?', { reply_to_message: { message_id: 7, from: bot, text: 'Отель на ул. Выдуманной, 1' } });
  post(fake, re);
  assert.deepEqual(replies(fake).at(-1), { method: 'sendMessage', chat_id: -101, text: ANSWER, reply_to_message_id: re.message.message_id });
  assert.equal(asked(fake).at(-1).payload.messages[1].content, 'В ответ на сообщение:\nОтель на ул. Выдуманной, 1\n\nа во сколько выезд?');
  assert.match(asked(fake).at(-1).payload.messages[0].content, /Спрашивает: Аня/);
  assert.equal(fake.lock.taken, 1);

  // Личка: поездка — куда пускают. Глебу — вторая, ответ в личку
  post(fake, msg(4, gleb, 'что в плане?'));
  assert.deepEqual([replies(fake).at(-1).chat_id, replies(fake).at(-1).text], [4, ANSWER]);
  assert.match(asked(fake).at(-1).payload.messages[0].content, /Поездка: Вторая поездка[\s\S]*Спрашивает: Глеб[\s\S]*Инфо:\nпусто\n\nВсе в расчёте$/);
  // Чужому в личке и упоминанию в чате без поездки — короткая подсказка без DeepSeek
  post(fake, msg(5, dina, 'привет'));
  post(fake, msg(-200, anya, '@test_trip_bot привет'));
  assert.deepEqual(replies(fake).slice(-2).map(r => r.chat_id), [5, -200]);
  assert.match(replies(fake).at(-2).text, /Не нашёл поездку/);
  assert.match(replies(fake).at(-1).text, /\/here/);
  assert.equal(asked(fake).length, 3);
  assert.deepEqual(w.deepseek.map(d => d.held), [0, 0, 0]);
  clean(fake);
}

// ---------- очередь занята: автор не вписан, ассистент всё равно ответил ----------
{
  const fake = world();
  setupTrips(fake);
  const w = watch(fake);
  fake.sent.length = 0;
  fake.members['-101:4'] = 'member';
  fake.lock.busy = true;
  const ask = msg(-101, gleb, '@test_trip_bot сколько я должен?');
  post(fake, ask);
  assert.deepEqual(replies(fake), [{ method: 'sendMessage', chat_id: -101, text: ANSWER, reply_to_message_id: ask.message.message_id }]);
  // Курсов за сегодня нет, а записать их нельзя — DeepSeek узнаёт, что долги сейчас не посчитать
  assert.match(asked(fake)[0].payload.messages[0].content, /Спрашивает: Глеб[\s\S]*Долги сейчас не посчитать \(очередь на запись занята\)$/);
  assert.deepEqual([fake.lock.taken, w.held, people(fake, 'main').some(p => p[1] === 4)], [0, 0, false]);
  // Очередь освободилась — следующее сообщение вписало автора
  fake.lock.busy = false;
  post(fake, msg(-101, gleb, 'ок'));
  assert.deepEqual(people(fake, 'main').at(-1), ['Глеб', 4, '']);
  assert.equal(replies(fake).length, 1);
  clean(fake);
}

// ---------- DeepSeek упал или ответил слишком длинно ----------
{
  const fake = world();
  setupTrips(fake);
  fake.sent.length = 0;
  fake.web.deepseek = null;
  post(fake, msg(1, anya, 'где отель?'));
  const [r] = replies(fake);
  assert.equal(asked(fake).length, 1);
  assert.match(r.text, /^Не получилось ответить/);
  assert.ok(r.text.length < 60, 'ответ об ошибке короткий');
  assert.match(fake.logs.join('\n'), /Ассистент: /);
  // Пустой ответ — то же самое, а не пустое сообщение, которое Telegram не примет
  fake.web.deepseek = '  ';
  post(fake, msg(1, anya, 'а сейчас?'));
  assert.match(replies(fake).at(-1).text, /^Не получилось ответить/);
  // Длиннее 4 096 знаков Telegram не примет — обрезаем
  fake.web.deepseek = 'а'.repeat(5000);
  post(fake, msg(1, anya, 'расскажи всё'));
  assert.equal(replies(fake).at(-1).text, 'а'.repeat(4096));
}

// ---------- опрос «Пойду / Не пойду»: голоса → «Идут» и «Не идут» ----------
{
  const fake = world();
  setupTrips(fake);
  const w = watch(fake);
  fake.sent.length = 0;
  fake.members['-101:4'] = 'member'; // Глеб в чате первой поездки, но не в её «Участниках»
  fake.addRow('main', 'План', { ID: 1, Дата: new Date(2026, 11, 14), Что: 'Выезд' });
  fake.addRow('main', 'План', { ID: 2, Дата: new Date(2026, 11, 14), Что: 'Ужин', Идут: 'Вера' });
  Object.assign(fake.props, { POLL_p1: '1:2', POLL_p3: '3:1' }); // p3 — опрос завершённой поездки
  const vote = (user, ids, poll = 'p1') => post(fake, { update_id: ++seq, poll_answer: { poll_id: poll, user, option_ids: ids } });
  const cells = () => fake.rowsOf('main', 'План').map(r => [r['ID'], r['Идут'], r['Не идут']]);

  vote(anya, [0]); // «Пойду»
  assert.deepEqual(cells(), [[1, '', ''], [2, 'Вера, Аня', '']]);
  vote(anya, [1]); // передумала — «Не пойду»
  assert.deepEqual(cells(), [[1, '', ''], [2, 'Вера', 'Аня']]);
  vote(boris, [1]);
  assert.deepEqual(cells(), [[1, '', ''], [2, 'Вера', 'Аня, Борис']]);
  vote(anya, []); // отозвала голос
  assert.deepEqual(cells(), [[1, '', ''], [2, 'Вера', 'Борис']]);
  // Глеба нет в «Участниках» — вписан, голос под его именем
  vote(gleb, [0]);
  assert.deepEqual(people(fake, 'main').at(-1), ['Глеб', 4, '']);
  assert.deepEqual(cells(), [[1, '', ''], [2, 'Вера, Глеб', 'Борис']]);
  // Неизвестный опрос и опрос завершённой поездки — ничего не пишут, в очередь не встают, ошибок в журнале нет
  const [taken, logs] = [fake.lock.taken, fake.logs.length];
  vote(anya, [0], 'p2');
  vote(anya, [0], 'p3');
  assert.deepEqual([cells(), fake.lock.taken, fake.logs.length], [[[1, '', ''], [2, 'Вера, Глеб', 'Борис']], taken, logs]);
  // Голос ждёт очередь несколько секунд, а не бросается сразу, как ответ на сообщение
  assert.ok(w.waits.length === taken && w.waits.every(t => t >= 3000), 'ждали: ' + w.waits);
  assert.deepEqual([replies(fake).length, w.held], [0, 0]);
  clean(fake);
}

// ---------- привязка чата: /start trip<ID> по ссылке startgroup из приложения ----------
{
  const fake = world();
  setupTrips(fake);
  fake.sent.length = 0;
  const trips = fake.tab('main', 'Поездки'), chatOf = id => fake.rowsOf('main', 'Поездки').find(t => String(t.ID) === id)['Чат'];
  trips[2][trips[0].indexOf('Чат')] = ''; // вторая поездка ещё без чата

  post(fake, msg(-201, dina, '/start trip2')); // Дина не участник
  post(fake, msg(-101, gleb, '/start@test_trip_bot trip2')); // чат уже у первой поездки
  post(fake, msg(-201, anya, '/start trip3')); // поездка завершена
  assert.equal(chatOf('2'), '');
  post(fake, msg(-201, gleb, '/start@test_trip_bot trip2'));
  assert.equal(chatOf('2'), '-201');
  assert.deepEqual(replies(fake).map(r => [r.chat_id, r.text]), [
    [-201, 'Привязать чат может только участник поездки.'],
    [-101, 'Этот чат уже привязан к поездке «Тестовая поездка». Для новой поездки заведи отдельную группу или отметь ту поездку завершённой.'],
    [-201, 'Не нашёл такую поездку, или она уже завершена.'],
    [-201, 'Чат привязан к поездке «Вторая поездка»: сюда будут приходить план дня, напоминания и опросы'],
  ]);
  assert.equal(run(fake).tripByChat_(-201).id, '2', 'кэш «Поездок» сброшен');
  clean(fake);
}

console.log('bot: all tests passed');
