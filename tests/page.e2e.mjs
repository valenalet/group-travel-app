// node tests/page.e2e.mjs — страница app/ в Chrome без окна: все экраны в тестовом режиме (подделки)
// и настоящая ветка fetch против заглушки сервера. Один раз: npm install (ставит playwright-core).
// Chrome — из /Applications или путь в CHROME; SHOTS=<папка> — сохранить снимки экранов (390 px, как телефон; светлая и тёмная тема)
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
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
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
const num = s => Number(s.replace(/[^\d,-]/g, '').replace(',', '.')); // «+500 000 VND» → 500000

/* ---------- тестовый режим: стартовый экран ---------- */

const trips = (p = page) => p.locator('[data-act=trip] .title').allInnerTexts();
const back = async () => { await page.click('[data-act=back]'); await page.locator('body:not(.stale) [data-act=trip]').first().waitFor(); }; // сначала прошлый список, потом свежий
const enter = async id => { await page.click(`[data-act=trip][data-v="${id}"]`); await page.locator('nav:not([hidden])').waitFor(); };
await page.goto(SITE + '/app/');
await page.locator('[data-act=trip]').first().waitFor();
assert.deepEqual(await trips(), ['Тестовая поездка', 'Вторая поездка'], 'незавершённые, идущая первой');
assert.deepEqual(await page.locator('.crowd .nm').allInnerTexts(), ['Борис', 'Вера', 'Глеб', 'Дина', 'Ева'], 'компания без меня, с людьми завершённой поездки');
assert.equal(await page.locator('[data-act=trip][data-v="1"] .faces .ava').count(), 5, 'кружки участников на карточке');
assert.equal(await page.locator('nav').isHidden(), true, 'на стартовом экране вкладок нет');
assert.equal(await btn('Создать поездку').isVisible(), true);
if (OUT) await shot('01-home');

/* ---------- вход в поездку: открывается «План» ---------- */

await enter(1);
assert.deepEqual(await page.locator('nav button').evaluateAll(b => b.map(x => x.dataset.v)), ['plan', 'expense', 'balance', 'history'], '«План» — первая вкладка');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'plan');
assert.equal(await page.locator('.head .title').innerText(), 'Тестовая поездка');
assert.match(await page.locator('h3.day').first().innerText(), /^Сегодня, \d\d\.\d\d$/);
assert.match(await page.locator('h3.day').nth(1).innerText(), /^Завтра, /);
const flat = list => list.map(s => s.replace(/\s+/g, ' ').trim());
const evs = () => page.locator('[data-act=ev]').allInnerTexts().then(flat);
assert.deepEqual((await evs()).slice(0, 2), ['9:00 Завтрак Отель', '14:00 Выезд на пляж Холл отеля · Ссылка · 👥 Аня, Борис']);
assert.equal(await page.locator('a', { hasText: 'Ссылка' }).first().getAttribute('href'), 'https://example.com/beach');
assert.ok((await evs()).includes('20:00 Караоке 📊 Бар у моря Идут (2): Борис, Вера · Не идут (1): Глеб'), 'опрос и голоса');
assert.equal(await page.locator('text=Привязать чат').count(), 0, 'у поездки с чатом карточки нет');
assert.ok(!(await main()).includes('Прогулка по старому городу'), 'вчерашнее — свёрнуто');
if (OUT) await shot('02-plan');
await btn('Прошедшие дни: 1').click();
assert.match(await main(), /Прогулка по старому городу/);
// «назад» — на стартовый экран, и снова в поездку
await back();
assert.equal(await page.locator('nav').isHidden(), true);
await enter(1);

/* ---------- форма расхода ---------- */

await tab('expense');
await save.waitFor();
const pay = n => page.click(`[data-act=pay][data-v="${n}"]`);
assert.deepEqual(await on(), ['Сегодня', 'VND', 'Аня', 'Аня', 'Борис', 'Вера', 'Глеб', 'Дина', 'Поровну'],
  'сегодня, основная валюта, платил я, участвуют все, поровну');
assert.equal(await save.isDisabled(), true, 'пустая форма — «Сохранить» неактивна');
if (OUT) await shot('03-expense');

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
// без плательщика — тоже
await pay('Аня');
assert.equal(await calc(), 'Отметь, кто платил');
assert.equal(await save.isDisabled(), true);
await pay('Аня');
await save.click();
await toast(/Расход #7 записан/);
assert.equal(await amount.inputValue(), '', 'после записи форма чистая');

// поровну на некоторых, в долларах, платил другой
await what.fill('Такси');
await amount.fill('90');
await pick('cur', 'USD');
await pay('Аня');
await pay('Борис');
await toggle('Глеб');
await toggle('Дина');
assert.equal((await calc()).replace(/\s+/g, ' '), 'Аня 30 USD Борис 30 USD Вера 30 USD');
await save.click();
await toast(/Расход #8 записан/);
assert.deepEqual((await on()).slice(1, 3), ['VND', 'Аня'], 'новая форма — снова основная валюта и я');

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
if (OUT) await shot('04-shares');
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
await toast(/Расход #9 записан/);

/* ---------- история: правка и отмена ---------- */

await tab('history');
if (OUT) await shot('05-history');
const item = text => page.locator('.item', { hasText: text });
assert.match(await item('Ужин в порту').innerText(), /платил: Аня · записал: Аня · изменил: Вера/, 'кто платил, записал и изменил');
assert.match(await item('Аренда байков').innerText(), /платили: Борис 600 000 и Вера 400 000/, 'два плательщика с суммами');
assert.equal(await item('Кофе').getAttribute('data-act'), null, 'отменённую не открыть');
// доли открываются как были
await item('Музей').click();
assert.equal(await page.locator('h2').innerText(), 'Расход #9');
assert.equal(await page.locator('.chip.on[data-act=parts]').innerText(), 'Доли');
assert.deepEqual([await page.inputValue('input[data-s="Аня"]'), await page.inputValue('input[data-s="Борис"]'), await page.inputValue('input[data-s="Вера"]')], ['200 000', '20', '']);
assert.equal(await page.locator('.chip.on[data-act=pct]').getAttribute('data-v'), 'Борис');
await btn('Закрыть').click();
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'history', '«Закрыть» — обратно в «Историю»');
// и плательщики: «Борис: 600 000; Вера» — суммы, у Веры остаток
await item('Аренда байков').click();
assert.deepEqual(await page.locator('.chip.on[data-act=pay]').allInnerTexts(), ['Борис', 'Вера']);
assert.equal(await page.locator('.chip.on[data-act=payParts]').innerText(), 'Суммы');
assert.deepEqual([await page.inputValue('input[data-p="Борис"]'), await page.inputValue('input[data-p="Вера"]')], ['600 000', '']);
// «назад» из открытой записи закрывает её, а не поездку
await page.click('[data-act=back]');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'history');
// правка
await item('Обед').click();
assert.equal(await amount.inputValue(), '500 000');
await amount.fill('600000');
await save.click();
await toast(/Расход #7 сохранён/);
assert.match(await item('Обед').innerText(), /600 000 VND/);
// возврат открывается своей формой
await item('Глеб → Аня').click();
assert.equal(await page.locator('h2').innerText(), 'Возврат #1');
assert.deepEqual(await on(), ['Вчера', 'Глеб', 'Аня', 'USD']);
await btn('Закрыть').click();
// отмена
await item('Такси').click();
await btn('Отменить').click();
await toast(/Расход #8 отменён/);
assert.match(await item('Такси').innerText(), /отменена/);
assert.equal(await item('Такси').getAttribute('data-act'), null);

/* ---------- баланс ---------- */

await tab('balance');
const moves = () => page.locator('.card', { hasText: 'Кто кому переводит' }).locator('.item').allInnerTexts();
assert.deepEqual(flat(await moves()), ['Глеб → Борис 2 610 000 VND Отдал', 'Дина → Борис 840 000 VND Отдал', 'Аня → Вера 80 000 VND Отдал', 'Дина → Вера 50 000 VND Отдал']);
assert.match(await main(), /Расходы, строка 6: «Петя» нет в «Участниках»/, 'строка, испорченная руками, — в «Не посчитано»');
if (OUT) await shot('06-balance');
// переключатель валюты
await page.click('[data-act=cur][data-v="USD"]');
assert.deepEqual(flat(await moves()).slice(0, 2), ['Глеб → Борис 104,4 USD Отдал', 'Дина → Борис 33,6 USD Отдал']);
assert.match(await page.locator('.item', { hasText: 'Аня' }).last().innerText(), /-3,2 USD/);
await page.click('[data-act=cur][data-v="VND"]');
// «Отдал» в рублях закрывает долг в донгах: кто, кому, валюта и сумма подставлены, в рублях — по курсу
await page.locator('.item', { hasText: 'Глеб → Борис' }).locator('[data-act=paid]').click();
assert.equal(await page.locator('h2').innerText(), 'Возврат');
assert.deepEqual(await on(), ['Сегодня', 'Глеб', 'Борис', 'VND']);
assert.equal(await amount.inputValue(), '2 610 000');
await pick('cur', 'RUB');
assert.equal(await amount.inputValue(), '8 156,25', '2 610 000 VND по 320 за рубль');
if (OUT) await shot('07-return');
await save.click();
await toast(/Возврат #2 записан/);
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'balance', 'после «Отдал» — снова баланс');
assert.deepEqual(flat(await moves()), ['Дина → Борис 840 000 VND Отдал', 'Аня → Вера 80 000 VND Отдал', 'Дина → Вера 50 000 VND Отдал']);
assert.match(flat([await page.locator('.item', { hasText: 'Глеб' }).last().innerText()])[0], /^Глеб 0 VND заплатил 0 · потратил 3 110 000 · отдал 3 110 000$/);
// «Отправить в чат»: сначала текст, как уйдёт, потом отправка
await btn('Отправить в чат').click();
assert.equal(await page.locator('.preview').innerText(), 'Кто кому переводит:\nДина → Борис: 840 000 VND\nАня → Вера: 80 000 VND\nДина → Вера: 50 000 VND');
const sent = page.waitForEvent('console', m => m.text().startsWith('[тест] в чат'));
await page.click('[data-act=send]');
await toast(/Отправлено в чат/);
assert.match((await sent).text(), /@dina → Борис: 840 000 VND\n<a href="tg:\/\/user\?id=1">Аня<\/a> → Вера: 80 000 VND/, 'в чат — с упоминаниями');
assert.equal(await page.locator('.preview').count(), 0);
// переименование — нажатием на имя; новое имя во всей «Истории»
await page.click('[data-act=ren][data-v="Вера"]');
assert.equal(await page.inputValue('[data-r]'), 'Вера');
await page.fill('[data-r]', 'Вероника');
await page.click('[data-act=renSave]');
await toast(/«Вера» теперь «Вероника»/);
await tab('history');
const hist = await main();
assert.match(hist, /платил: Вероника · записал: Вероника/);
assert.match(hist, /платили: Борис 600 000 и Вероника 400 000/);
assert.match(hist, /изменил: Вероника/);
assert.ok(!hist.includes('Вера'), 'старого имени в «Истории» нет');

/* ---------- план: событие с опросом, правка, отмена ---------- */

await tab('plan');
await btn('+ Событие').click();
assert.equal(await page.locator('h2').innerText(), 'Новое событие');
const ev = k => page.locator(`[data-e="${k}"]`);
assert.equal(await ev('date').inputValue(), await page.evaluate(() => new Date().toLocaleDateString('sv', { timeZone: 'Asia/Ho_Chi_Minh' })), 'по умолчанию — сегодня в поясе поездки');
assert.equal(await save.isDisabled(), true, 'без «Что» не сохранить');
await ev('what').fill('Кофе на рынке');
await ev('time').fill('11:15');
await ev('link').fill('example.com');
assert.equal(await calc(), 'Ссылка — начинается с http:// или https://');
await ev('link').fill('https://example.com/market');
await page.click('[data-act=tag][data-v="Борис"]');
await ev('poll').check();
if (OUT) await shot('08-event');
await save.click();
await toast(/^Событие записано$/);
const coffee = page.locator('[data-act=ev]', { hasText: 'Кофе на рынке' });
assert.equal(flat([await coffee.innerText()])[0], '11:15 Кофе на рынке 📊 Ссылка · 👥 Борис', 'в списке — со значком опроса');
// правка: та же форма, опрос второй раз не предлагается
await coffee.click();
assert.equal(await page.locator('h2').innerText(), 'Событие');
assert.deepEqual([await ev('what').inputValue(), await ev('time').inputValue()], ['Кофе на рынке', '11:15']);
assert.deepEqual(await page.locator('.chip.on[data-act=tag]').allInnerTexts(), ['Борис']);
assert.equal(await ev('poll').count(), 0);
assert.match(await main(), /Опрос уже в чате/);
await ev('what').fill('Кофе и рынок');
await ev('time').fill('');
await save.click();
await toast(/^Событие сохранено$/);
const edited = page.locator('[data-act=ev]', { hasText: 'Кофе и рынок' });
assert.equal(flat([await edited.innerText()])[0], 'Кофе и рынок 📊 Ссылка · 👥 Борис', 'без времени');
assert.match((await evs())[0], /^Кофе и рынок/, 'без времени — сверху дня');
// отмена с подтверждением: из списка пропало
await edited.click();
await btn('Отменить событие').click();
await toast(/^Событие отменено$/);
assert.equal(await page.locator('[data-act=ev]', { hasText: 'Кофе' }).count(), 0);

// ошибка сервера — как есть: пока правил, запись отменил другой
await tab('history');
await item('Обед').click();
await page.evaluate(() => MockApi({ action: 'cancel', v: 2, trip: '1', kind: 'expense', id: 7 }));
await save.click();
await toast(/^Запись отменена: её уже не исправить$/);
assert.equal(await page.locator('h2').innerText(), 'Расход #7', 'форма осталась открытой');

/* ---------- новая поездка: из компании и новый человек ---------- */

await page.click('[data-act=back]'); // первое «назад» закрывает запись
await back();
await btn('Создать поездку').click();
assert.equal(await page.locator('h2').innerText(), 'Новая поездка');
const tf = k => page.locator(`[data-t="${k}"]`);
assert.equal(await tf('tz').inputValue(), await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'пояс — как на телефоне');
assert.equal(await tf('morning').inputValue(), '08:00');
await tf('name').fill('Горы');
await tf('start').fill('2027-03-10');
await tf('end').fill('2027-03-01');
assert.equal(await calc(), 'Конец — не раньше начала');
assert.equal(await save.isDisabled(), true);
await tf('end').fill('2027-03-20');
assert.equal(await calc(), 'Добавь хотя бы одну валюту');
await tf('cur').fill('us');
await page.click('[data-act=curAdd]');
await toast(/Код валюты — три латинские буквы/);
for (const c of ['rub', 'XYZ']) { await tf('cur').fill(c); await page.click('[data-act=curAdd]'); }
assert.deepEqual(await page.locator('[data-act=curDel]').allInnerTexts(), ['RUB ✕', 'XYZ ✕']);
const who = n => page.locator('[data-act=pick]', { hasText: n });
await who('Ева').click();
await who('Глеб').click();
assert.deepEqual(await page.locator('[data-act=pick].on .nm').allInnerTexts(), ['Глеб', 'Ева']);
await tf('nn').fill('Жора');
await tf('nk').fill('@zh');
await page.click('[data-act=addNew]');
await toast(/Ник — от 5 до 32/);
await tf('nk').fill('@Zhora_Trip');
assert.equal(await calc(), 'Нажми «Добавить» у нового участника');
await page.click('[data-act=addNew]');
assert.deepEqual(await page.locator('[data-act=addDel]').allInnerTexts(), ['Жора @zhora_trip ✕']);
if (OUT) await shot('09-new-trip');
// ЦБ не знает XYZ: ошибка сервера, поездка не создана
await save.click();
await toast(/^ЦБ не дал курс XYZ: проверь код валюты или попробуй позже$/);
await page.click('[data-act=curDel][data-v="XYZ"]');
await save.click();
assert.equal(await save.innerText(), 'Создаю поездку…', 'создание идёт несколько секунд — видно, что идёт');
await toast(/^Поездка «Горы» создана$/);
assert.equal(await page.locator('.head .title').innerText(), 'Горы');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'plan');
assert.equal(await page.locator('a', { hasText: 'Выбрать группу' }).getAttribute('href'), 'https://t.me/example_trip_bot?startgroup=trip4', 'новая поездка без чата');
await tab('expense');
assert.deepEqual((await page.locator('[data-act=on]').allInnerTexts()).sort(), ['Аня', 'Глеб', 'Ева', 'Жора']);
await back();
assert.deepEqual((await trips()).sort(), ['Вторая поездка', 'Горы', 'Тестовая поездка'], 'новая — на стартовом экране');
assert.ok((await page.locator('.crowd .nm').allInnerTexts()).includes('Жора'), 'новый человек — в компании');

/* ---------- вторая поездка: «Привязать чат», правка поездки ---------- */

await enter(2);
assert.match(await main(), /Вылет/);
assert.match(await main(), /Привязать чат\s+Выбери группу поездки/);
assert.equal(await page.locator('a', { hasText: 'Выбрать группу' }).getAttribute('href'), 'https://t.me/example_trip_bot?startgroup=trip2');
// событие без чата: опрос не предложить
await btn('+ Событие').click();
assert.equal(await ev('poll').isDisabled(), true);
assert.match(await main(), /У поездки нет чата/);
await btn('Закрыть').click();
if (OUT) await shot('10-bind');
await page.click('[data-act=editTrip]');
assert.equal(await page.locator('h2').innerText(), 'Поездка');
assert.equal(await tf('name').inputValue(), 'Вторая поездка');
assert.equal(await tf('morning').inputValue(), '08:00');
assert.deepEqual(await page.locator('.card', { hasText: 'Участники' }).locator('span.who .nm').allInnerTexts(), ['Аня', 'Борис', 'Глеб'], 'текущие — без кнопок');
assert.deepEqual((await page.locator('[data-act=pick] .nm').allInnerTexts()).sort(), ['Вероника', 'Дина', 'Ева', 'Жора'], 'из компании — кого в поездке нет');
assert.deepEqual(await page.locator('.chips span.chip').allInnerTexts(), ['VND', 'USD', 'RUB'], 'старые валюты не убрать');
await tf('cur').fill('eur');
await page.click('[data-act=curAdd]');
await who('Вероника').click();
await save.click();
await toast(/^Поездка сохранена$/);
await tab('expense');
assert.deepEqual(await page.locator('[data-act=on]').allInnerTexts(), ['Аня', 'Борис', 'Глеб', 'Вероника']);
assert.deepEqual(await page.locator('[data-k=cur]').allInnerTexts(), ['VND', 'USD', 'RUB', 'EUR']);

/* ---------- тёмная тема ---------- */

if (OUT) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.click('[data-act=editTrip]');
  await shot('11-dark-trip-form');
  await btn('Закрыть').click();
  for (const t of ['plan', 'expense', 'balance', 'history']) { await tab(t); await shot('12-dark-' + t); }
  await tab('plan');
  await btn('+ Событие').click();
  await shot('13-dark-event');
  await page.click('[data-act=back]'); // закрыло событие
  await back();
  await shot('14-dark-home');
  await page.emulateMedia({ colorScheme: 'light' });
}

/* ---------- несколько плательщиков: суммы, ошибки, баланс ---------- */

const open = async q => { await page.goto(SITE + '/app/' + q); await page.locator('nav:not([hidden]), .card').first().waitFor(); };
await open('?empty&tgWebAppStartParam=1-expense');
await what.fill('Байк');
await amount.fill('1000000');
await pay('Борис');
assert.deepEqual(await page.locator('.chip.on[data-act=payParts]').allInnerTexts(), ['Поровну'], 'двое — по умолчанию поровну');
await page.click('[data-act=payParts][data-v="1"]');
await page.fill('input[data-p="Аня"]', '700000');
assert.equal(await page.inputValue('input[data-p="Аня"]'), '700 000');
assert.equal(await save.isDisabled(), false, 'пустое поле Бориса — остаток');
await page.fill('input[data-p="Борис"]', '200000');
await wrong(/^Суммы плательщиков дают 900 000 из 1 000 000$/, 'суммы плательщиков не сходятся');
await page.fill('input[data-p="Борис"]', '400000');
await wrong(/^Суммы плательщиков больше расхода: 1 100 000 из 1 000 000$/, 'больше расхода');
await page.fill('input[data-p="Аня"]', '699999,5');
await wrong(/^Платил Аня: сумма в VND — без дробной части$/, 'точность суммы плательщика');
await page.fill('input[data-p="Аня"]', '700000');
await page.fill('input[data-p="Борис"]', '');
if (OUT) await shot('15-payers');
await save.click();
await toast(/Расход #1 записан/);
await tab('balance');
const sums = await page.locator('[data-act=ren] .sum').allInnerTexts();
assert.deepEqual(sums, ['+500 000 VND', '+100 000 VND', '-200 000 VND', '-200 000 VND', '-200 000 VND'], 'плательщики в плюсе на свои суммы минус свою долю');
assert.equal(sums.reduce((a, s) => a + num(s), 0), 0, 'сумма балансов — 0');
assert.match(flat([await page.locator('[data-act=ren][data-v="Аня"]').innerText()])[0], /заплатил 700 000 · потратил 200 000/);
assert.match(flat([await page.locator('[data-act=ren][data-v="Борис"]').innerText()])[0], /заплатил 300 000 · потратил 200 000/);
await tab('history');
assert.match(await main(), /платили: Аня 700 000 и Борис 300 000/);
// поровну: оба без сумм, в истории — просто имена
await tab('expense');
await what.fill('Вода');
await amount.fill('30000');
await pay('Борис');
await save.click();
await toast(/Расход #2 записан/);
await tab('history');
assert.match(await item('Вода').innerText(), /платили: Аня и Борис ·/);

/* ---------- кто смотрит: ?as=, ?empty, ссылка startapp ---------- */

// t.me/<бот>?startapp=2-balance — вторая поездка, сразу баланс
await open('?tgWebAppStartParam=2-balance');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'balance');
assert.equal(await page.locator('.head .title').innerText(), 'Вторая поездка');
// пустой start_param — стартовый экран
await open('?tgWebAppStartParam=');
assert.deepEqual(await trips(), ['Тестовая поездка', 'Вторая поездка']);
await open('?as=2&tgWebAppStartParam=1-expense');
assert.deepEqual(await page.locator('.chip.on[data-act=pay]').allInnerTexts(), ['Борис'], '?as=2 — платил сразу Борис');
await tab('balance');
assert.match(await main(), /Борис · я/);
await open('?as=3');
assert.deepEqual(await trips(), ['Тестовая поездка'], 'у Веры одна поездка');
// Дина вписана заранее @ником без Telegram ID: открыла приложение — это она, а не новый участник
await open('?as=5&tgWebAppStartParam=1-expense');
assert.deepEqual(await page.locator('.chip.on[data-act=pay]').allInnerTexts(), ['Дина']);
assert.equal(await page.locator('[data-act=on]').count(), 5);
// чужой: поездок нет — понятный экран, а не ошибка; по чужой ссылке — нет доступа и путь к своим поездкам
await open('?as=9');
assert.match(await main(), /Поездок пока нет\. Попроси, чтобы тебя добавили в поездку/);
assert.equal(await page.locator('[data-act=newTrip]').count(), 0, 'создавать может только участник');
assert.equal(await page.locator('nav').isHidden(), true);
if (OUT) await shot('16-no-trips');
await open('?as=9&tgWebAppStartParam=1');
assert.match(await main(), /Нет доступа к поездке\s+Попроси, чтобы тебя добавили в поездку/);
assert.equal(await page.locator('nav').isHidden(), true);
await btn('Мои поездки').click();
await page.locator('text=Поездок пока нет').waitFor();
await open('?empty&tgWebAppStartParam=1');
assert.match(await main(), /в плане пусто/);
await tab('history');
assert.match(await main(), /Записей пока нет/);
await tab('balance');
assert.match(await main(), /Все в расчёте/);

/* ---------- настоящая ветка fetch ---------- */

const posts = () => seen.filter(s => s.startsWith('POST /exec')).length;
const bodies = () => seen.filter(s => s.startsWith('body ')).map(s => JSON.parse(s.slice(5)));
const p2 = watch(await ctx.newPage(), 'p2');
const API = SITE + '/app/?api=' + encodeURIComponent(STUB + '/exec'), API1 = API + '&tgWebAppStartParam=1-expense';
// без предварительного запроса, телом-текстом, через 302; ошибка сервера показана как есть
await p2.goto(API);
await p2.locator('text=Не загрузилось: Открой приложение кнопкой в боте').waitFor({ timeout: 8000 });
assert.ok(!seen.some(s => s.startsWith('OPTIONS')), 'браузер не слал предварительный запрос');
assert.ok(seen.some(s => /^POST \/exec text\/plain/.test(s)), 'тело ушло как text/plain');
assert.deepEqual(bodies().at(-1), { action: 'home', v: 2, initData: '' }, 'без ссылки на поездку — стартовый экран');

// busy: повтор через 1 и 2 секунды, пока не дождались очереди
await open('');
const LOAD = (await page.evaluate(() => MockApi({ action: 'load', v: 2, trip: '1' }))).result;
const HOME = (await page.evaluate(() => MockApi({ action: 'home', v: 2 }))).result;
const BUSY = { ok: false, error: 'Сервер занят, попробуй ещё раз', busy: true };
seen.length = 0;
replies = [BUSY, BUSY];
reply = { ok: true, result: LOAD };
let t0 = Date.now();
await p2.goto(API1);
await p2.locator('#save').waitFor({ timeout: 10000 });
assert.equal(posts(), 3, 'два раза busy, третий — данные');
assert.ok(Date.now() - t0 >= 3000, 'пауза 1 + 2 с');
assert.deepEqual([bodies()[0].action, bodies()[0].trip], ['load', '1'], 'в trip — только ID, экран страница берёт себе');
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
assert.deepEqual(bodies()[0].data, { date: LOAD.today, what: 'Вода', amount: 50000, cur: 'VND', payers: [{ name: 'Аня' }],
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

// данные прошлого запуска: форма сразу, дата и «Сохранить» неактивны, пока сервер не ответил; печатать можно, ввод не сбивается
wait = 2500;
await p2.reload();
assert.equal(await p2.locator('body.stale').count(), 1, 'форма из кэша, сервер ещё не ответил');
assert.ok(await p2.locator('.dates button').first().isDisabled() && await p2.locator('.datepick input').isDisabled(), 'дата неактивна');
await p2.click('input[data-k="amount"]');
await p2.keyboard.type('150000');
assert.equal(await p2.locator('#save').isDisabled(), true, 'форма заполнена, но «Сохранить» ждёт сервер');
if (OUT) await shot('17-stale', p2);
await p2.locator('body:not(.stale)').waitFor();
assert.equal(await p2.evaluate(() => document.activeElement.dataset.k), 'amount', 'ответ сервера не закрыл ввод');
assert.equal(await p2.inputValue('input[data-k="amount"]'), '150 000');
assert.equal(await p2.locator('#save').isDisabled(), false, '«Сохранить» ожила');
wait = 0;

// опрос не ушёл: событие сохранено, предупреждение — красным
seen.length = 0;
reply = { ok: true, result: Object.assign({ id: 9, warning: 'Опрос не отправлен: Telegram его не принял, попробуй сохранить ещё раз' }, LOAD) };
await p2.evaluate(() => document.activeElement.blur()); // пока печатают, меню спрятано
await p2.click('nav [data-v=plan]');
await p2.click('[data-act=newEv]');
await p2.fill('[data-e=what]', 'Пикник');
await p2.check('[data-e=poll]');
await p2.click('#save');
await toast(/^Событие записано\. Опрос не отправлен: Telegram его не принял, попробуй сохранить ещё раз$/, p2);
assert.deepEqual([bodies()[0].action, bodies()[0].trip, bodies()[0].data], ['savePlan', '1',
  { date: LOAD.today, time: '', what: 'Пикник', where: '', link: '', tag: [], poll: true }]);
assert.equal(await p2.locator('#toast.err').count(), 1);
reply = { ok: true, result: LOAD };

// стартовый экран: свежий с сервера, при следующем открытии — сразу из памяти телефона, пока идёт свежий
seen.length = 0;
reply = { ok: true, result: HOME };
await p2.goto(API);
await p2.locator('[data-act=trip]').first().waitFor();
assert.deepEqual(bodies().map(b => b.action), ['home']);
wait = 2500;
await p2.reload();
assert.equal(await p2.locator('body.stale [data-act=trip]').count(), 2, 'список поездок — сразу');
await p2.locator('body:not(.stale)').waitFor();
wait = 0;
// вход в поездку из памяти телефона и «назад» — снова список
reply = { ok: true, result: LOAD };
await p2.click('[data-act=trip][data-v="1"]');
await p2.locator('nav:not([hidden])').waitFor();
reply = { ok: true, result: HOME };
await p2.click('[data-act=back]');
await p2.locator('[data-act=trip]').first().waitFor();

// сервер отказал — прошлые данные не показываем и забываем
reply = { ok: false, error: 'Нет доступа к поездке' };
await p2.goto(API1);
await p2.locator('text=Попроси, чтобы тебя добавили в поездку').waitFor();
assert.equal(await p2.locator('nav').isHidden(), true);
assert.deepEqual(await p2.evaluate(() => Object.keys(localStorage).filter(k => k.includes('trip-'))), [], 'кэш поездки стёрт');

await browser.close();
site.close(); stub.close();
assert.deepEqual(errors, [], 'ошибки на странице');
console.log('page: all tests passed');
