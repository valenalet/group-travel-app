// node tests/page.e2e.mjs — страница app/ в Chrome без окна: все экраны в тестовом режиме (подделки)
// и настоящая ветка fetch против заглушки сервера. Один раз: npm install (ставит playwright-core).
// Chrome — из /Applications или путь в CHROME; SHOTS=<папка> — сохранить снимки экранов (360 px, светлая и тёмная тема)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = process.env.SHOTS || '';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };
const site = http.createServer((q, r) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': (TYPES[path.extname(f)] || 'text/plain') + '; charset=utf-8' });
  fs.createReadStream(f).pipe(r);
});
// Как Apps Script: POST /exec → 302 на GET /echo с JSON. Предварительный OPTIONS не обслуживаем — если браузер его пошлёт, запрос упадёт.
// replies — ответы по очереди, потом reply на всё; 'html' — Google отдал страницу ошибки вместо JSON; wait — задержка ответа, мс
const seen = [];
let replies = [], reply = { ok: false, error: 'Открой приложение кнопкой в боте' }, wait = 0, out;
const stub = http.createServer((q, r) => {
  seen.push(q.method + ' ' + q.url + ' ' + (q.headers['content-type'] || ''));
  if (q.method === 'POST' && q.url.startsWith('/exec')) {
    let body = '';
    q.on('data', c => (body += c));
    return q.on('end', () => {
      seen.push('body ' + body);
      out = replies.length ? replies.shift() : reply;
      r.writeHead(302, { location: '/echo', 'access-control-allow-origin': '*' });
      r.end();
    });
  }
  if (q.method === 'GET' && q.url === '/echo') {
    const html = out === 'html';
    r.writeHead(200, { 'content-type': html ? 'text/html' : 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    const body = html ? '<!doctype html><title>Ошибка</title>' : JSON.stringify(out);
    return setTimeout(() => r.end(body), wait);
  }
  r.writeHead(405); r.end();
});
await new Promise(ok => site.listen(0, ok));
await new Promise(ok => stub.listen(0, ok));
const SITE = 'http://localhost:' + site.address().port, STUB = 'http://127.0.0.1:' + stub.address().port;

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2 });
const errors = [];
const watch = (p, name) => {
  p.on('pageerror', e => errors.push(name + ' pageerror: ' + e.message));
  p.on('dialog', d => d.accept());
  return p;
};
const page = watch(await ctx.newPage(), 'page');
// тестовый режим — без ошибок и в консоли; в настоящей ветке ошибки сети — часть проверки
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });

const shot = (name, p = page) => p.screenshot({ path: path.join(OUT || os.tmpdir(), 'travel-' + name + '.png'), fullPage: true });
const toast = async (re, p = page) => {
  try { await p.locator('#toast', { hasText: re }).waitFor({ timeout: 5000 }); }
  catch (e) { await shot('fail', p); throw new Error('снимок в ' + (OUT || os.tmpdir()) + '; нет подсказки ' + re + '; на экране: ' + await p.locator('#toast').innerText() + ' | ' + errors.join('; ')); }
  await p.locator('#toast').evaluate(t => (t.hidden = true));
};
const btn = (text, scope = page) => scope.locator('button', { hasText: text }).first();
const tab = (v, p = page) => p.click(`nav button[data-v="${v}"]`);
const pick = (k, v) => page.click(`[data-act=set][data-k="${k}"][data-v="${v}"]`);
const toggle = v => page.click(`[data-act=on][data-v="${v}"]`);
const on = (p = page) => p.locator('.chip.on').allInnerTexts();
const amount = page.locator('input[data-k="amount"]'), what = page.locator('input[data-k="what"]'), save = page.locator('#save');
const calc = () => page.locator('#calc').innerText();
const main = (p = page) => p.locator('main').innerText();

/* ---------- тестовый режим: форма расхода ---------- */

await page.goto(SITE + '/app/');
await save.waitFor();
assert.deepEqual(await on(), ['Тестовая поездка', 'Сегодня', 'VND', 'Аня', 'Аня', 'Борис', 'Вера', 'Глеб', 'Дина', 'Поровну'],
  'поездка, сегодня, основная валюта, платил я, участвуют все, поровну');
assert.equal(await save.isDisabled(), true, 'пустая форма — «Сохранить» неактивна');
if (OUT) await shot('1-expense');

// сумма: пробелы по тысячам по мере ввода, точка — запятая, буквы стираются
await amount.pressSequentially('1500000');
assert.equal(await amount.inputValue(), '1 500 000');
await amount.fill('12.5аб');
assert.equal(await amount.inputValue(), '12,5');
assert.equal(await calc(), 'Сумма в VND — без дробной части');
assert.equal(await save.isDisabled(), true);
await pick('cur', 'USD');
assert.match(await calc(), /Аня\s+2,5 USD/, 'в долларах центы можно');
await pick('cur', 'VND');

// поровну на всех
await what.fill('Обед');
await amount.fill('500000');
for (const n of ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина']) assert.match(await calc(), new RegExp(n + '\\s+100 000 VND'));
// никого не отметили — не сохранить
for (const n of ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина']) await toggle(n);
assert.equal(await calc(), 'Отметь хотя бы одного участника');
assert.equal(await save.isDisabled(), true);
for (const n of ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина']) await toggle(n);
await save.click();
await toast(/Расход #6 записан/);
assert.equal(await amount.inputValue(), '', 'после записи форма чистая');

// поровну на некоторых, в долларах, платил другой
await what.fill('Такси');
await amount.fill('90');
await pick('cur', 'USD');
await pick('payer', 'Борис');
await toggle('Глеб');
await toggle('Дина');
assert.equal((await calc()).replace(/\s+/g, ' '), 'Аня 30 USD Борис 30 USD Вера 30 USD');
await save.click();
await toast(/Расход #7 записан/);
assert.deepEqual((await on()).slice(2, 4), ['VND', 'Аня'], 'новая форма — снова основная валюта и я');

// доли: своя сумма, процент, остальным поровну из остатка
await what.fill('Музей');
await amount.fill('1000000');
await page.click('[data-act=parts][data-v="1"]');
await page.fill('input[data-s="Аня"]', '200000');
assert.equal(await page.inputValue('input[data-s="Аня"]'), '200 000');
await page.fill('input[data-s="Борис"]', '20');
await page.click('[data-act=pct][data-v="Борис"]');
assert.equal(await page.inputValue('input[data-s="Борис"]'), '20', 'переключатель % не стёр поле');
for (const n of ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина']) assert.match(await calc(), new RegExp(n + '\\s+200 000 VND'));
if (OUT) await shot('2-shares');
// ошибочные доли: «Сохранить» неактивна, под формой — почему
const wrong = async (re, why) => { assert.match(await calc(), re, why); assert.equal(await save.isDisabled(), true, why); };
await page.fill('input[data-s="Аня"]', '2000000');
await wrong(/^Доли больше расхода: 2 200 000 из 1 000 000$/, 'доли больше расхода');
await page.fill('input[data-s="Аня"]', '200000');
await page.fill('input[data-s="Борис"]', '33,333');
await wrong(/^Борис: процент — не больше двух знаков после запятой$/, 'процент до сотых');
await page.fill('input[data-s="Борис"]', '120');
await wrong(/^Борис: процент — больше 0 и не больше 100$/, 'процент больше 100');
await page.fill('input[data-s="Борис"]', '20');
for (const n of ['Вера', 'Глеб', 'Дина']) await toggle(n);
await wrong(/^Доли дают 400 000 из 1 000 000$/, 'свои доли у всех — в сумме весь расход');
for (const n of ['Вера', 'Глеб', 'Дина']) await toggle(n);
assert.equal(await save.isDisabled(), false);
await save.click();
await toast(/Расход #8 записан/);

/* ---------- история: правка и отмена ---------- */

await tab('history');
if (OUT) await shot('3-history');
const item = text => page.locator('.item', { hasText: text });
assert.match(await item('Ужин в порту').innerText(), /записал: Аня · изменил: Вера/, 'кто записал и кто изменил');
assert.equal(await item('Кофе').getAttribute('data-act'), null, 'отменённую не открыть');
// доли открываются как были
await item('Музей').click();
assert.equal(await page.locator('h2').innerText(), 'Расход #8');
assert.equal(await page.locator('.chip.on[data-act=parts]').innerText(), 'Доли');
assert.deepEqual([await page.inputValue('input[data-s="Аня"]'), await page.inputValue('input[data-s="Борис"]'), await page.inputValue('input[data-s="Вера"]')], ['200 000', '20', '']);
assert.equal(await page.locator('.chip.on[data-act=pct]').getAttribute('data-v'), 'Борис');
await btn('Закрыть').click();
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'history', '«Закрыть» — обратно в «Историю»');
// правка
await item('Обед').click();
assert.equal(await amount.inputValue(), '500 000');
await amount.fill('600000');
await save.click();
await toast(/Расход #6 сохранён/);
assert.match(await item('Обед').innerText(), /600 000 VND/);
// возврат открывается своей формой
await item('Глеб → Аня').click();
assert.equal(await page.locator('h2').innerText(), 'Возврат #1');
assert.deepEqual(await on(), ['Тестовая поездка', 'Вчера', 'Глеб', 'Аня', 'USD']);
await btn('Закрыть').click();
// отмена
await item('Такси').click();
await btn('Отменить').click();
await toast(/Расход #7 отменён/);
assert.match(await item('Такси').innerText(), /отменена/);
assert.equal(await item('Такси').getAttribute('data-act'), null);

/* ---------- баланс ---------- */

await tab('balance');
const moves = () => page.locator('.card', { hasText: 'Кто кому переводит' }).locator('.item').allInnerTexts();
const flat = list => list.map(s => s.replace(/\s+/g, ' ').trim());
assert.deepEqual(flat(await moves()), ['Глеб → Борис 2 360 000 VND Отдал', 'Дина → Борис 640 000 VND Отдал', 'Аня → Борис 80 000 VND Отдал', 'Вера → Борис 20 000 VND Отдал']);
assert.match(await main(), /Расходы, строка 6: «Петя» нет в «Участниках»/, 'строка, испорченная руками, — в «Не посчитано»');
if (OUT) await shot('4-balance');
// переключатель валюты
await page.click('[data-act=cur][data-v="USD"]');
assert.deepEqual(flat(await moves()).slice(0, 2), ['Глеб → Борис 94,4 USD Отдал', 'Дина → Борис 25,6 USD Отдал']);
assert.match(await page.locator('.item', { hasText: 'Аня' }).last().innerText(), /-3,2 USD/);
await page.click('[data-act=cur][data-v="VND"]');
// «Отдал» в рублях закрывает долг в донгах: кто, кому, валюта и сумма подставлены, в рублях — по курсу
await page.locator('.item', { hasText: 'Глеб → Борис' }).locator('[data-act=paid]').click();
assert.equal(await page.locator('h2').innerText(), 'Возврат');
assert.deepEqual(await on(), ['Тестовая поездка', 'Сегодня', 'Глеб', 'Борис', 'VND']);
assert.equal(await amount.inputValue(), '2 360 000');
await pick('cur', 'RUB');
assert.equal(await amount.inputValue(), '7 375', '2 360 000 VND по 320 за рубль');
if (OUT) await shot('5-return');
await save.click();
await toast(/Возврат #2 записан/);
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'balance', 'после «Отдал» — снова баланс');
assert.deepEqual(flat(await moves()), ['Дина → Борис 640 000 VND Отдал', 'Аня → Борис 80 000 VND Отдал', 'Вера → Борис 20 000 VND Отдал']);
assert.match(flat([await page.locator('.item', { hasText: 'Глеб' }).last().innerText()])[0], /^Глеб 0 VND заплатил 0 · потратил 2 860 000 · отдал 2 860 000$/);
// «Отправить в чат»: сначала текст, как уйдёт, потом отправка
await btn('Отправить в чат').click();
assert.equal(await page.locator('.preview').innerText(), 'Кто кому переводит:\nДина → Борис: 640 000 VND\nАня → Борис: 80 000 VND\nВера → Борис: 20 000 VND');
if (OUT) await shot('6-preview');
const sent = page.waitForEvent('console', m => m.text().startsWith('[тест] в чат'));
await page.click('[data-act=send]');
await toast(/Отправлено в чат/);
assert.match((await sent).text(), /@dina → Борис: 640 000 VND\n<a href="tg:\/\/user\?id=1">Аня<\/a> → Борис: 80 000 VND/, 'в чат — с упоминаниями');
assert.equal(await page.locator('.preview').count(), 0);
// переименование — нажатием на имя; новое имя во всей «Истории»
await page.click('[data-act=ren][data-v="Вера"]');
assert.equal(await page.inputValue('[data-r]'), 'Вера');
await page.fill('[data-r]', 'Вероника');
if (OUT) await shot('7-rename');
await page.click('[data-act=renSave]');
await toast(/«Вера» теперь «Вероника»/);
await tab('history');
const hist = await main();
assert.match(hist, /платил: Вероника · записал: Вероника/);
assert.match(hist, /изменил: Вероника/);
assert.ok(!hist.includes('Вера'), 'старого имени в «Истории» нет');

/* ---------- план ---------- */

await tab('plan');
if (OUT) await shot('8-plan');
assert.match(await page.locator('h3.day').first().innerText(), /^Сегодня, \d\d\.\d\d$/);
assert.match(await page.locator('h3.day').nth(1).innerText(), /^Завтра, /);
assert.deepEqual(flat(await page.locator('.item').allInnerTexts()).slice(0, 2), ['09:00 Завтрак Отель', '14:00 Выезд на пляж Холл отеля · Ссылка · 👥 Аня, Борис']);
assert.ok(!(await main()).includes('Прогулка по старому городу'), 'вчерашнего нет');
assert.equal(await page.locator('a', { hasText: 'Ссылка' }).first().getAttribute('href'), 'https://example.com/beach');

/* ---------- переключатель поездки ---------- */

await page.click('[data-act=trip][data-v="2"]');
await page.locator('.chip.on[data-act=trip]', { hasText: 'Вторая поездка' }).waitFor();
assert.match(await main(), /Вылет/, 'экран тот же — план, уже второй поездки');
await tab('expense');
assert.deepEqual(await page.locator('[data-act=on]').allInnerTexts(), ['Аня', 'Борис', 'Глеб'], 'люди второй поездки');
await tab('history');
assert.match(await main(), /Билеты на поезд/);
await page.click('[data-act=trip][data-v="1"]');
await page.locator('.item', { hasText: 'Обед' }).waitFor();
// ошибка сервера — как есть: пока правил, запись отменил другой
await item('Обед').click();
await page.evaluate(() => MockApi({ action: 'cancel', v: 1, trip: '1', kind: 'expense', id: 6 }));
await save.click();
await toast(/^Запись отменена: её уже не исправить$/);
assert.equal(await page.locator('h2').innerText(), 'Расход #6', 'форма осталась открытой');

/* ---------- тёмная тема ---------- */

if (OUT) {
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const t of ['expense', 'balance', 'plan', 'history']) { await tab(t); await shot('9-dark-' + t); }
  await page.emulateMedia({ colorScheme: 'light' });
}

/* ---------- кто смотрит: ?as=, ?empty, ссылка startapp ---------- */

const open = async q => { await page.goto(SITE + '/app/' + q); await page.locator('nav:not([hidden]), .card').first().waitFor(); };
await open('?as=2');
assert.deepEqual((await on()).slice(3, 4), ['Борис'], '?as=2 — платил сразу Борис');
await tab('balance');
assert.match(await main(), /Борис · я/);
await open('?as=3');
assert.equal(await page.locator('[data-act=trip]').count(), 0, 'у Веры одна поездка — переключателя нет');
// Дина вписана заранее @ником без Telegram ID: открыла приложение — это она, а не новый участник
await open('?as=5');
assert.deepEqual((await on()).slice(2, 3), ['Дина']);
assert.equal(await page.locator('[data-act=on]').count(), 5);
// чужой: поездок нет — понятный экран, а не ошибка
await open('?as=9');
assert.match(await main(), /Нет доступа к поездке\s+Попроси, чтобы тебя добавили в чат поездки/);
assert.equal(await page.locator('nav').isHidden(), true);
if (OUT) await shot('10-no-access');
await open('?empty');
await tab('history');
assert.match(await main(), /Записей пока нет/);
await tab('balance');
assert.match(await main(), /Все в расчёте/);
await tab('plan');
assert.match(await main(), /в плане пусто/);
// t.me/<бот>?startapp=2-balance — вторая поездка, сразу баланс
await open('?tgWebAppStartParam=2-balance');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'balance');
assert.equal(await page.locator('.chip.on[data-act=trip]').innerText(), 'Вторая поездка');

/* ---------- настоящая ветка fetch ---------- */

const posts = () => seen.filter(s => s.startsWith('POST /exec')).length;
const bodies = () => seen.filter(s => s.startsWith('body ')).map(s => JSON.parse(s.slice(5)));
const p2 = watch(await ctx.newPage(), 'p2');
const API = SITE + '/app/?api=' + encodeURIComponent(STUB + '/exec');
// без предварительного запроса, телом-текстом, через 302; ошибка сервера показана как есть
await p2.goto(API);
await p2.locator('text=Не загрузилось: Открой приложение кнопкой в боте').waitFor({ timeout: 8000 });
assert.ok(!seen.some(s => s.startsWith('OPTIONS')), 'браузер не слал предварительный запрос');
assert.ok(seen.some(s => /^POST \/exec text\/plain/.test(s)), 'тело ушло как text/plain');
assert.deepEqual(bodies().at(-1), { action: 'load', v: 1, initData: '' }, 'без поездки — сервер выберет сам');

// busy: повтор через 1 и 2 секунды, пока не дождались очереди
const LOAD = (await page.evaluate(() => MockApi({ action: 'load', v: 1, trip: '1' }))).result;
const BUSY = { ok: false, error: 'Сервер занят, попробуй ещё раз', busy: true };
seen.length = 0;
replies = [BUSY, BUSY];
reply = { ok: true, result: LOAD };
let t0 = Date.now();
await p2.reload();
await p2.locator('#save').waitFor({ timeout: 10000 });
assert.equal(posts(), 3, 'два раза busy, третий — данные');
assert.ok(Date.now() - t0 >= 3000, 'пауза 1 + 2 с');
// чтение при обрыве повторяется
seen.length = 0;
replies = ['html'];
await p2.reload();
await p2.locator('body:not(.stale)').waitFor({ timeout: 8000 });
assert.equal(posts(), 2, 'load повторён');
// запись при обрыве — нет: она могла пройти
const fillP2 = async () => { await p2.fill('input[data-k="what"]', 'Вода'); await p2.fill('input[data-k="amount"]', '50000'); };
await fillP2();
seen.length = 0;
replies = ['html'];
await p2.click('#save');
await toast(/Сервер Google не ответил. Проверь «Историю», прежде чем повторять/, p2);
await p2.waitForTimeout(1500);
assert.equal(posts(), 1, 'save не повторён');
assert.deepEqual(bodies()[0].data, { date: LOAD.today, what: 'Вода', amount: 50000, cur: 'VND', payer: 'Аня',
  shares: ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина'].map(name => ({ name })) });
assert.deepEqual([bodies()[0].action, bodies()[0].kind, bodies()[0].trip], ['save', 'expense', '1']);
// запись при busy повторяется: сервер ничего не записал
seen.length = 0;
replies = [BUSY];
reply = { ok: true, result: Object.assign({ id: 42 }, LOAD) };
await p2.click('#save');
await toast(/Расход #42 записан/, p2);
assert.equal(posts(), 2);
reply = { ok: true, result: LOAD };

// данные прошлого запуска: форма сразу, дата, поездки и «Сохранить» неактивны, пока сервер не ответил; печатать можно, ввод не сбивается
wait = 2500;
await p2.reload();
assert.equal(await p2.locator('body.stale').count(), 1, 'форма из кэша, сервер ещё не ответил');
assert.ok(await p2.locator('.dates button').first().isDisabled() && await p2.locator('.datepick input').isDisabled(), 'дата неактивна');
assert.equal(await p2.locator('[data-act=trip]').first().isDisabled(), true, 'поездку не переключить');
await p2.click('input[data-k="amount"]');
await p2.keyboard.type('150000');
assert.equal(await p2.locator('#save').isDisabled(), true, 'форма заполнена, но «Сохранить» ждёт сервер');
if (OUT) await shot('11-stale', p2);
await p2.locator('body:not(.stale)').waitFor();
assert.equal(await p2.evaluate(() => document.activeElement.dataset.k), 'amount', 'ответ сервера не закрыл ввод');
assert.equal(await p2.inputValue('input[data-k="amount"]'), '150 000');
assert.equal(await p2.locator('#save').isDisabled(), false, '«Сохранить» ожила');
wait = 0;
// ссылка startapp: в trip уходит только ID, экран страница берёт себе
seen.length = 0;
await p2.goto(API + '&tgWebAppStartParam=1-plan');
await p2.locator('body:not(.stale)').waitFor();
assert.equal(bodies()[0].trip, '1');
assert.equal(await p2.locator('nav .on').getAttribute('data-v'), 'plan');
// поездка из памяти телефона больше не пускает — первая доступная
seen.length = 0;
replies = [{ ok: false, error: 'Нет доступа к поездке' }];
await p2.goto(API);
await p2.locator('body:not(.stale)').waitFor();
await p2.locator('#save').waitFor();
assert.deepEqual(bodies().map(b => b.trip), ['1', undefined]);
// сервер отказал — прошлые данные не показываем и забываем
reply = { ok: false, error: 'Нет доступа к поездке' };
await p2.reload();
await p2.locator('text=Попроси, чтобы тебя добавили в чат поездки').waitFor();
assert.equal(await p2.locator('nav').isHidden(), true);
assert.deepEqual(await p2.evaluate(() => Object.keys(localStorage).filter(k => k.includes('trip-'))), [], 'кэш поездки стёрт');

await browser.close();
site.close(); stub.close();
assert.deepEqual(errors, [], 'ошибки на странице');
console.log('page: all tests passed');
