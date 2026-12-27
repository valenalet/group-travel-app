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
// строка — в середину экрана (не под меню снизу: иначе клик ещё докрутит); итог — прокрутка, куда «назад» должно вернуть
const centre = async l => { await l.evaluate(e => e.scrollIntoView({ block: 'center' })); return page.evaluate(() => scrollY); };
const scrolled = () => page.evaluate(() => scrollY);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [], dialogs = [];
let no = 0; // столько следующих вопросов — «Нет»
const watch = (p, name) => {
  p.on('pageerror', e => errors.push(name + ' pageerror: ' + e.message));
  p.on('dialog', d => { dialogs.push(d.message()); no-- > 0 ? d.dismiss() : d.accept(); });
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
const tab = (v, p = page) => p.click(`nav:not([hidden]) button[data-v="${v}"]`);
// «История расходов» — под формой нового расхода, свёрнута; раскрытой так и остаётся
const expHist = async () => { await tab('expense'); const b = page.locator('[data-act=hist]'); if (await b.innerText() === 'История') await b.click(); };
const pick = (k, v) => page.click(`[data-act=set][data-k="${k}"][data-v="${v}"]`);
const toggle = v => page.click(`[data-act=on][data-v="${v}"]`);
const on = (p = page) => p.locator('.chip.on').allInnerTexts();
const amount = page.locator('input[data-k="amount"]'), what = page.locator('input[data-k="what"]'), save = page.locator('#save');
const calc = () => page.locator('#calc').innerText();
const main = (p = page) => p.locator('main').innerText();
const flat = list => list.map(s => s.replace(/\s+/g, ' ').trim());
const num = s => Number(s.replace(/[^\d,-]/g, '').replace(',', '.')); // «+500 000 VND» → 500000
// ошибка формы: «Сохранить» неактивна, под формой — почему
const wrong = async (re, why) => { assert.match(await calc(), re, why); assert.equal(await save.isDisabled(), true, why); };
// у формы человека под ней пусто, «Сохранить» нажимается — ошибка всплывает внизу
const nope = async (re, why) => { assert.equal(await calc(), '', why); await save.click(); await toast(re); };
// «Доли» расхода, как в таблице
const shares = id => page.evaluate(id => MockApi({ action: 'load', v: 12, trip: '1' }).then(r => r.result.expenses.find(e => e.id === id).shares), id);

/* ---------- тестовый режим: сразу в поездку, «Поездки» — в меню ---------- */

const trips = (p = page) => p.locator('.trip .title').allInnerTexts();
const main1 = (p = page) => p.locator('nav:not([hidden]) button.on[data-v=""]').waitFor(); // на экране главная поездки
// «Поездки» в меню: сначала прошлый список, потом свежий
const leave = async () => { await tab('trips'); await page.locator('body:not(.stale) .trip').first().waitFor(); };
// в поездку: «Главная» в меню, другая поездка — из списка под её названием
const title = () => page.click('.head [data-act=choose]');
const enter = async id => {
  await tab('');
  await main1();
  await title();
  await page.locator('.choose .item, .choose .hint:text("Других поездок нет")').first().waitFor();
  const to = page.locator(`.choose [data-act=trip][data-v="${id}"]`);
  if (!(await to.count())) return title();
  await to.click();
  await page.locator('.head [aria-expanded=false]').waitFor();
};
await page.goto(SITE + '/app/');
await main1();
assert.equal(await page.locator('.head .title').innerText(), 'Тестовая поездка', 'без ссылки — сразу в идущую поездку');
await leave();
assert.deepEqual(await trips(), ['Тестовая поездка', 'Вторая поездка'], 'незавершённые, идущая первой');
const crew = () => page.locator('.home .crowd .nm').allInnerTexts();
assert.deepEqual(await crew(), ['Аня · я', 'Борис', 'Вера', 'Глеб', 'Дина', 'Ева'], 'компания: я первая, с людьми завершённой поездки');
assert.equal(await page.locator('.trip[data-v="1"] .faces .ava').count(), 5, 'кружки участников на карточке');
assert.deepEqual(await page.locator('.trip[data-v="1"] .faces .ava').evaluateAll(l => l.map(x => (x.querySelector('img') ? 'фото' : x.textContent))),
  ['фото', 'фото', 'В', 'фото', 'Д'], 'фото из Telegram — у Ани, Бориса и Глеба; у Веры скрыто, Дина ещё не заходила — буква');
const YEARS = /^\d\d\.\d\d\.\d{4} – \d\d\.\d\d\.\d{4}$/;
for (const r of await page.locator('.trip .hint').allInnerTexts()) assert.match(r, YEARS, 'даты поездки — с годом, и в этом году тоже');
assert.deepEqual([await page.locator('nav .on').getAttribute('data-v'), await page.locator('.trip').evaluateAll(l => l.map(x => getComputedStyle(x).boxShadow))], ['trips', ['none', 'none']], 'меню есть и здесь; карточки без подсветки');
assert.equal(await btn('Создать поездку').count(), 0, 'поездки есть — вместо большой кнопки ＋');
const signs = await page.locator('.home .tool').evaluateAll(l => l.map(x => x.getBoundingClientRect()).map(r => Math.round((r.left + r.right) / 2)));
assert.ok(signs.length === 2 && new Set(signs).size === 1, '＋ поездок и компании — одним столбиком: ' + signs);
const mid = await page.evaluate(() => { const l = document.querySelector('.home').children, top = l[0].getBoundingClientRect().top; return { top, bottom: innerHeight - l[l.length - 1].getBoundingClientRect().bottom }; });
assert.ok(mid.top > 60 && mid.bottom > 60, 'поездки — посередине экрана, а не у верхнего края: ' + JSON.stringify(mid));
assert.equal(await page.locator('[data-act=aboutTrip]').count(), 2, 'карточка — экран поездки, ✎ нет');
if (OUT) await shot('01-home');

/* ---------- вход в поездку: главная, затем «План» ---------- */

// Текст строки — посередине между краем карточки и линией: и у первой строки, и у последней
const level = async (where, n) => {
  const gaps = await page.locator(':is(.day, .tools) + .card > .item').evaluateAll(l => l.map(x => {
    const c = x.parentNode.getBoundingClientRect(), r = x.getBoundingClientRect(), g = x.querySelector('.grow').getBoundingClientRect();
    return (g.top - (x.previousElementSibling ? r.top : c.top)) - ((x.nextElementSibling ? r.bottom : c.bottom) - g.bottom);
  }));
  assert.ok(gaps.length >= n && gaps.every(x => Math.abs(x) <= 1), where + ': текст не посередине строки: ' + gaps);
};

await enter(1);
assert.deepEqual(flat(await page.locator('nav button').allInnerTexts()), ['Главная', 'План', 'Расход 1', 'Баланс 3', 'Поездки'], 'числа в меню — сколько ждёт: своя часть расхода, кому отдать');
assert.equal(await page.locator('.head .back').count(), 0, 'с главной «назад» некуда');
assert.equal(await page.locator('.head .title').innerText(), 'Тестовая поездка');
assert.match(await page.locator('.head .hint').innerText(), YEARS);
assert.equal(await page.locator('.head [data-act=editTrip]').count(), 0, 'поездку правят со стартового экрана, не из шапки');
// название — список других поездок (текущая — в заголовке), нажатие на поездку переключает
await title();
assert.deepEqual(await page.locator('.choose .item').evaluateAll(l => l.map(x => [x.querySelector('.title').textContent, x.dataset.act])), [['Вторая поездка', 'trip']]);
if (OUT) await shot('02a-choose');
await title();
assert.equal(await page.locator('.choose').count(), 0, 'второе нажатие закрывает');
await enter(2);
assert.equal(await page.locator('.head .title').innerText(), 'Вторая поездка');
await leave();
await tab('');
await main1();
assert.equal(await page.locator('.head .title').innerText(), 'Вторая поездка', '«Главная» со страницы «Поездки» — в выбранную');
await enter(1);
assert.equal(await page.locator('.head .title').innerText(), 'Тестовая поездка');
// под названием — кто едет, день поездки, курсы и план на сегодня; вписать сумму «Рыбного ресторана» — в разделе
assert.deepEqual((await page.locator('.head + .tools + .crowd .nm').allInnerTexts()).sort(), ['Аня · я', 'Борис', 'Вера', 'Глеб', 'Дина'], 'кто едет — сразу под названием');
assert.equal(await page.locator('.crowd.scene svg').count() > 0, true, 'у поездки во Вьетнам — картинкой');
// 🖼 у «Кто едет» — экран «Фон»: каждый день новый или всегда один; выбор помнит телефон
{
  const art = l => l.evaluate(e => e.querySelector('svg').innerHTML), day = await art(page.locator('.crowd.scene'));
  const names = sel => page.locator(sel).evaluateAll(l => l.map(b => b.lastChild.textContent)); // у картинки ещё буквы кружков
  await page.click('main > .tools [data-act=bg]');
  assert.deepEqual(await names('.pick'), ['Мотобайки', 'Фонарики', 'Лодки', 'Ханой', 'Мост Дракона', 'Золотой мост', 'Лотосы']);
  assert.deepEqual(await names('main [aria-pressed=true]'), ['Каждый день новый'], 'сначала — по кругу');
  await page.locator('.pick', { hasText: 'Лотосы' }).click();
  assert.deepEqual(await names('main [aria-pressed=true]'), ['Лотосы']);
  const lotus = await art(page.locator('.pick[aria-pressed=true]'));
  assert.notEqual(lotus, day, 'сегодня по кругу — не лотосы');
  await page.click('[data-act=back]');
  assert.equal(await art(page.locator('.crowd.scene')), lotus, 'на «Главной» — выбранный');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('travel-bg-')).length), 1, 'помнит телефон');
  await page.click('main > .tools [data-act=bg]');
  await page.click('[data-act=pickBg][data-v=""]');
  await page.click('[data-act=back]');
  assert.equal(await art(page.locator('.crowd.scene')), day, 'снова по кругу');
}
assert.equal(flat([await page.locator('.crowd + .days').innerText()])[0], '4 день из 14 29%', 'день поездки — под «Кто едет»');
assert.deepEqual(flat(await page.locator('main > .card:not(.conv, .crowd)').allInnerTexts()), ['9:00 Завтрак Отель 14:00 Выезд на пляж Холл отеля']);
const pairRate = () => page.locator('.conv .rate').innerText();
assert.deepEqual([await page.locator('.rates').count(), await pairRate()], [0, '1 USD = 25 000 VND'], 'плашек всех пар нет — курс выбранной пары у итога');
// конвертер под курсами: число, из какой валюты, в какую; выбрали ту же валюту — меняются местами
{
  const sum = page.locator('.conv input'), from = page.locator('[data-c=from]'), to = page.locator('[data-c=to]');
  const state = async () => [await sum.inputValue(), await from.inputValue(), flat([await page.locator('.conv output').innerText()])[0], await to.inputValue()].join(' ');
  assert.equal(await state(), ' VND 0 USD');
  await sum.pressSequentially('1250000');
  assert.equal(await state(), '1 250 000 VND 50 USD');
  await to.selectOption('RUB');
  assert.equal(await state(), '1 250 000 VND 3 906,25 RUB');
  assert.equal(await pairRate(), '1 RUB = 320 VND', 'курс — за дорогую валюту, а не «1 VND = 0 RUB»');
  await from.selectOption('RUB');
  assert.equal(await state(), '1 250 000 RUB 400 000 000 VND', 'местами');
  await from.selectOption('USD');
  await sum.fill('0.5');
  assert.equal(await state(), '0,5 USD 12 500 VND');
  await sum.fill('abc');
  assert.equal(await state(), ' USD 0 VND', 'не число — 0');
  await to.selectOption('RUB');
  assert.equal(await pairRate(), '1 USD = 78,13 RUB');
  await to.selectOption('VND');
  // сумма, валюты и стрелка — строкой, итог — второй строкой, справа; «Скопировать» кладёт итог без пробелов
  await sum.fill('100');
  // ✓ в поле, как везде, — пока оно активно: прячет клавиатуру
  assert.equal(await page.locator('.conv .done').isVisible(), true);
  await page.click('.conv .done');
  assert.deepEqual([await page.evaluate(() => document.activeElement.tagName), await page.locator('.conv .done').isVisible()], ['BODY', false]);
  const box = await page.locator('.conv > *').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return [r.top + r.height / 2, r.right]; }));
  const mid = box.slice(0, -1).map(x => x[0]), res = box.at(-1), pill = await page.locator('.conv .rate').boundingBox(), out = await page.locator('.conv output').boundingBox();
  assert.ok(Math.abs(pill.y + pill.height / 2 - (out.y + out.height / 2)) < 2 && pill.x < box[0][1], 'курс — в строке итога, слева');
  assert.ok(Math.max(...mid) - Math.min(...mid) < 4 && res[0] > mid[0] + 20 && Math.abs(res[1] - box.at(-2)[1]) < 2, 'итог — под валютой «в какую»: ' + box);
  await page.evaluate(() => { navigator.clipboard.writeText = t => (window.copied = t, Promise.resolve()); });
  await page.click('.conv [data-act=copy]');
  assert.deepEqual([await page.evaluate(() => window.copied), await page.locator('#toast').innerText()], ['2500000', 'Скопировано: 2500000']);
}
assert.doesNotMatch(await main(), /Потрачено|Мой баланс/, 'итоги в обзоре ничего не дают сделать');
assert.match((await page.locator('h3.day').allInnerTexts()).join('|'), /^Кто едет\|Курс ЦБ РФ на 13\.12\.2026\|Сегодня, \d\d\.\d\d\.\d{4}$/, 'заголовки — над карточками; дата — из ответа ЦБ');
assert.deepEqual(flat(await page.locator('[data-act=ev]').allInnerTexts()).map(s => s.split(' ')[0]), ['9:00', '14:00'], 'только сегодняшнее');
await level('Обзор', 2);
assert.deepEqual(await page.locator('main > .tools .tool').evaluateAll(b => b.map(x => x.dataset.act)), ['bg', 'man', 'preview', 'newEv'], '🖼 и ＋ у «Кто едет»; у «Сегодня» самолётик — слева от ＋');
if (OUT) await shot('02-overview');
// событие с главной — его карточка там же; карандаш и «Отмена» формы — снова карточка, «назад» — главная
await page.click('[data-act=ev]');
await page.locator('[data-act=editEv]').waitFor();
assert.equal(await page.locator('nav .on').getAttribute('data-v'), '');
await page.click('[data-act=editEv]');
await page.locator('[data-e=what]').waitFor();
await btn('Отмена').click();
await page.locator('[data-act=editEv]').waitFor();
await page.click('[data-act=back]');
await page.locator('.days').waitFor();
assert.equal(await page.locator('.head .back').count(), 0);
await tab('plan');
assert.deepEqual(await page.locator('nav button').evaluateAll(b => b.map(x => x.dataset.v)), ['', 'plan', 'expense', 'balance', 'trips'], '«Главная» — первая, «Поездки» — последняя');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'plan');
assert.match(await page.locator('h3.day').first().innerText(), /^Сегодня, \d\d\.\d\d\.\d{4}$/);
assert.match(await page.locator('h3.day').nth(1).innerText(), /^Завтра, /);
const evs = () => page.locator('[data-act=ev]').allInnerTexts().then(flat);
await level('План', 5);
assert.deepEqual((await evs()).slice(0, 3), ['9:00 Завтрак Отель', '14:00 Выезд на пляж Холл отеля',
  '10:30 Экскурсия на острова Пристань В Д'], 'название, место и кружки — без ссылки');
assert.ok((await evs()).includes('20:00 Караоке Бар у моря В'), 'из опроса — кто идёт, без «Не идут»');
assert.deepEqual(await page.locator('.item .faces').evaluateAll(l => l.map(x => x.getAttribute('aria-label'))), ['Аня, Борис', 'Аня, Борис, Вера, Глеб, Дина', 'Борис, Вера']);
const cols = await page.locator('main > .tools .tool, .item .ava:last-child').evaluateAll(l => l.map(x => x.getBoundingClientRect()).map(r => Math.round((r.left + r.right) / 2)));
assert.equal(new Set(cols).size, 1, 'самолётик и последний кружок — одним столбиком: ' + cols);
assert.equal(await page.locator('text=Привязать чат').count(), 0, 'у поездки с чатом карточки нет');
assert.ok(!(await main()).includes('Прогулка по старому городу'), 'вчерашнее — свёрнуто');
if (OUT) await shot('02-plan');
// самолётик у каждого дня: сначала текст, как уйдёт, его можно поправить, потом отправка; повторное нажатие и «Отмена» — снова события, правка забыта
const days = await page.locator('h3.day').count(), plane = n => page.locator('main > .tools [data-act=preview]').nth(n);
assert.equal(await page.locator('main > .tools [data-act=preview]').count(), days, 'у каждого дня');
await plane(0).click();
const text = page.locator('[data-x]');
assert.match(await text.inputValue(), /^План на \d\d\.\d\d\.\d{4}:\n9:00 — Завтрак, Отель\n14:00 — Выезд на пляж, Холл отеля, https:\/\/maps\.google\.com\/\?q=beach$/);
if (OUT) await shot('02a-plan-send');
// весь текст виден, ✓ — посередине его высоты
const fits = () => text.evaluate(t => { const a = t.getBoundingClientRect(), b = t.nextElementSibling.getBoundingClientRect();
  return [t.scrollHeight <= t.clientHeight, Math.round(a.top + a.height / 2 - b.top - b.height / 2)]; });
assert.deepEqual(await fits(), [true, 0]);
await plane(0).click();
assert.equal(await text.count(), 0);
await plane(1).click();
await text.fill('Другое');
await btn('Отмена').click();
assert.equal((await evs())[2], '10:30 Экскурсия на острова Пристань В Д');
await plane(1).click();
const planText = await text.inputValue();
assert.match(planText, /^План на \d\d\.\d\d\.\d{4}:\n10:30 — Экскурсия на острова, Пристань, https:/, 'после «Отмены» — текст по плану');
await text.fill('  ');
await page.click('[data-act=send]');
await toast(/^Текст пустой — отправлять нечего$/);
await text.fill(planText + '\nБерём:\nкрем\nводу\nполотенца');
assert.deepEqual(await fits(), [true, 0], 'поле выросло вместе с текстом');
if (OUT) await shot('02c-plan-edit');
const planned = page.waitForEvent('console', m => m.text().startsWith('[тест] в чат'));
await page.click('[data-act=send]');
await toast(/^Отправлено в чат$/);
assert.ok((await planned).text().includes(planText + '\nБерём:\nкрем\nводу\nполотенца'), 'ушёл поправленный текст');
assert.equal(await text.count(), 0, 'отправлено — снова события');
assert.equal((await evs())[2], '10:30 Экскурсия на острова Пристань В Д', 'сам план прежний');
assert.equal(await page.locator('[data-act=past]').innerText(), 'История', 'без числа');
// «История» — про всю вкладку: от карточки над ней отступ больше, чем между карточками
const gap = await page.locator('[data-act=past]').evaluate(b => b.getBoundingClientRect().top - b.previousElementSibling.getBoundingClientRect().bottom);
assert.equal(gap, 32);
const planes = () => page.locator('main > .tools [data-act=preview]').count(), ahead = await planes();
await page.click('[data-act=past]');
assert.equal(await page.locator('[data-act=past]').innerText(), 'Скрыть историю');
assert.match(await main(), /Прогулка по старому городу/);
assert.equal(await planes(), ahead, 'у прошедших дней самолётика нет: они уже прошли');
// «Поездки» — список, и снова в поездку
await leave();
await enter(1);

/* ---------- «Запиши свою часть»: в «Рыбном ресторане» ждут сумм от Ани и Глеба ---------- */

const banner = () => page.locator('h3:text-is("Запиши свою часть") + .card');
assert.equal(await banner().count(), 0, 'на главной — только число в меню');
await tab('plan');
assert.equal(await banner().count(), 0, 'над планом её нет');
await tab('expense');
assert.equal(flat([await banner().innerText()])[0], 'Рыбный ресторан 2 400 000 VND', 'кто платил — уже в форме');
assert.deepEqual(await page.locator('h3.day').allInnerTexts(), ['Запиши свою часть', 'Новый расход'], 'у формы — свой заголовок');
await banner().locator('[data-act=fill]').click();
// экран траты: в заголовке — она сама и значки «Изменить», «Удалить» (✕ нет: «назад» и свайп); ниже — «Кто сколько»: поле у каждого, правится здесь же, кто не вписал — пусто
assert.equal(await page.locator('h2').innerText(), 'Рыбный ресторан');
const tools = () => page.locator('.head .tool').evaluateAll(l => l.map(b => b.ariaLabel));
assert.deepEqual(await tools(), ['Изменить', 'Удалить']);
assert.match(flat([await main()])[0], / Рыбный ресторан Записал: Борис, \d\d\.\d\d\.\d{4} \d\d:\d\d Дата .+, \d\d\.\d\d\.\d{4} Сумма 2 400 000 VND Платил Борис Комментарий Каждый впишет, сколько заказал Кто сколько .+ Осталось Сохранить$/);
const fields = () => page.locator('.sums input').evaluateAll(l => l.map(x => [x.ariaLabel, x.value, x.disabled]));
assert.deepEqual(await fields(), [['Борис', '900 000', false], ['Аня', '', false], ['Глеб', '', false], ['Дина', '500 000', false], ['Осталось', '1 000 000', true]]);
// статусы — значком на кружке; чьей суммы ждём — поле в рамке. Кто кому сколько — на «Балансе»
const badges = () => page.locator('.sums .share:not(.left)').evaluateAll(l => l.map(r => r.querySelector('.grow').textContent + ': ' +
  (r.querySelector('.st i')?.ariaLabel || '—') + (r.classList.contains('ask') ? ', в рамке' : '')));
assert.deepEqual(await badges(), ['Борис: платил', 'Аня: ждём сумму, в рамке', 'Глеб: ждём сумму, в рамке', 'Дина: ждём перевода']);
// «назад» закрывает форму, а не поездку
await page.click('[data-act=back]');
assert.equal(await banner().count(), 1);
await banner().locator('[data-act=fill]').click();
const mine = page.locator('input[data-w="Аня"]');
await mine.fill('1000001');
await wrong(/^Доли больше расхода: 2 400 001 из 2 400 000$/, 'больше остатка');
const left = () => page.locator('.left input').inputValue();
assert.equal(await left(), '-1', 'больше остатка — «Осталось» с минусом');
await mine.fill('400000');
assert.equal(await mine.inputValue(), '400 000');
assert.equal(await left(), '600 000', '«Осталось» — сразу за вводом');
if (OUT) await shot('03a-fill');
await save.click();
await toast(/^Сумма записана$/); // только своя сумма вместо «?» — fillShare
assert.equal(await shares(7), 'Борис: 900 000; Аня: 400 000; Глеб; Дина: 500 000', 'Глеб остался один — его часть просто остаток');
// экран остаётся: сумм больше не ждём — ни «Осталось», ни «Сохранить»; теперь Аня должна Борису
assert.deepEqual([await page.locator('.left').count(), await save.isHidden()], [0, true]);
assert.deepEqual(await badges(), ['Борис: платил', 'Аня: ждём перевода', 'Глеб: ждём перевода', 'Дина: ждём перевода']);
await page.click('[data-act=back]');
assert.equal(await banner().count(), 0, 'вписала — карточки нет');

/* ---------- форма расхода ---------- */

await tab('expense');
await save.waitFor();
const pay = n => page.click(`[data-act=pay][data-v="${n}"]`);
assert.deepEqual(await on(), ['Сегодня', 'VND', 'Аня', 'Все', 'Аня', 'Борис', 'Вера', 'Глеб', 'Дина', 'Поровну'],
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
assert.match(await calc(), /Борис → Аня\s+2,5 USD/, 'в долларах центы можно');
await pick('cur', 'VND');

// поровну на всех: под формой — кто кому должен за этот расход; Аня заплатила и за себя — её долга нет
await what.fill('Обед');
await amount.fill('500000');
assert.equal(flat([await calc()])[0], 'Аня 100 000 VND Борис → Аня 100 000 VND Вера → Аня 100 000 VND Глеб → Аня 100 000 VND Дина → Аня 100 000 VND');
assert.equal(flat([await page.locator('#calc .off').innerText()])[0], 'Аня 100 000 VND', 'своя часть плательщика — зачёркнута');
// комментарий — в несколько строк
await page.fill('textarea[data-k=note]', 'Счёт у Ани\nчаевые включены');
// «Все» горит, пока отмечены все: нажатие снимает всех — не сохранить
const everyone = page.locator('[data-act=onAll]');
await everyone.click();
assert.equal(await page.locator('.chip.on[data-act=on]').count(), 0);
assert.equal(await calc(), 'Отметь хотя бы одного участника');
assert.equal(await save.isDisabled(), true);
await toggle('Аня');
assert.equal(await calc(), 'Никто никому не должен', 'участник один — сам плательщик');
// «Все» не горит — нажатие отмечает всех
assert.equal(await page.locator('[data-act=onAll].on').count(), 0);
await everyone.click();
assert.deepEqual(await page.locator('.chip.on[data-act=on]').allInnerTexts(), ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина']);
// без плательщика — тоже
await pay('Аня');
assert.equal(await calc(), 'Отметь, кто платил');
assert.equal(await save.isDisabled(), true);
await pay('Аня');
await save.click();
await toast(/Расход #8 записан/);
assert.equal(await amount.inputValue(), '', 'после записи форма чистая');
assert.equal(await page.inputValue('textarea[data-k=note]'), '');

// поровну на некоторых, в долларах, платил другой
await what.fill('Такси');
await amount.fill('90');
await pick('cur', 'USD');
await pay('Аня');
await pay('Борис');
await toggle('Глеб');
await toggle('Дина');
assert.equal(flat([await calc()])[0], 'Аня → Борис 30 USD Борис 30 USD Вера → Борис 30 USD', 'по порядку участников');
await save.click();
await toast(/Расход #9 записан/);
assert.deepEqual((await on()).slice(1, 3), ['VND', 'Аня'], 'новая форма — снова основная валюта и я');

// «Суммой»: у каждого своя сумма, валюта — одна выше. Несколько пустых — каждый впишет сам, одно пустое — остаток
const share = n => page.locator(`input[data-s="${n}"]`);
await what.fill('Музей');
await amount.fill('1000000');
await page.click('[data-act=parts][data-v="1"]');
assert.equal(await page.locator('.share .chip').count(), 0, 'у сумм нет переключателя валюты');
await share('Аня').fill('200000');
assert.equal(await share('Аня').inputValue(), '200 000');
assert.equal(await share('Борис').getAttribute('placeholder'), '', 'пустое поле без подсказки');
assert.match(flat([await calc()])[0], / Пока поровну — ждём сумму: Борис, Вера, Глеб, Дина$/);
for (const n of ['Глеб', 'Дина']) await toggle(n);
await share('Борис').fill('300000');
assert.equal(await share('Вера').inputValue(), '500 000', 'одно пустое поле — остаток');
assert.equal(flat([await calc()])[0], 'Аня 200 000 VND Борис → Аня 300 000 VND Вера → Аня 500 000 VND', 'ждать некого');
if (OUT) await shot('04-shares');
await share('Аня').fill('2000000');
await wrong(/^Доли больше расхода: 2 300 000 из 1 000 000$/, 'больше расхода');
assert.equal(await share('Вера').inputValue(), '', 'остатка нет — поле пустое');
await share('Аня').fill('200000');
await share('Борис').fill('33,5');
await wrong(/^Борис: сумма в VND — без дробной части$/, 'точность суммы');
await share('Борис').fill('300000');
await share('Вера').fill('400000');
await wrong(/^Доли дают 900 000 из 1 000 000$/, 'вписаны все — в сумме весь расход');
await share('Вера').fill('');
await what.click(); // ушли из поля — в нём снова остаток
assert.equal(await share('Вера').inputValue(), '500 000');
await save.click();
await toast(/Расход #10 записан/);
assert.equal(await shares(10), 'Аня: 200 000; Борис: 300 000; Вера');
// двое без суммы — «Имя: ?», каждый впишет сам; пока их части поровну
await what.fill('Ужин');
await amount.fill('900000');
await page.click('[data-act=parts][data-v="1"]');
for (const n of ['Глеб', 'Дина']) await toggle(n);
await share('Аня').fill('300000');
assert.equal(flat([await calc()])[0], 'Аня 300 000 VND Борис → Аня 300 000 VND Вера → Аня 300 000 VND Пока поровну — ждём сумму: Борис, Вера');
await save.click();
await toast(/Расход #11 записан/);
assert.equal(await shares(11), 'Аня: 300 000; Борис: ?; Вера: ?');
assert.equal(await banner().count(), 0, 'Аня свою сумму вписала — ждём не её');

/* ---------- история расходов: правка и отмена ---------- */

// вкладки «История» нет: расходы — под формой нового, свёрнуты, как прошедшие дни плана
await tab('expense');
assert.equal(await page.locator('[data-act=hist] ~ *').count(), 0, 'свёрнута');
assert.equal(await page.locator('[data-act=hist]').evaluate(b => b.getBoundingClientRect().top - b.previousElementSibling.getBoundingClientRect().bottom), 32, 'от «Сохранить» — тот же отступ');
await expHist();
assert.ok((await page.locator('[data-act=hist] ~ h3.day').allInnerTexts()).every(s => /^[А-Яа-я]+, \d\d\.\d\d\.\d{4}$/.test(s)), 'даты «Истории» — с днём недели и годом');
await level('История', 5);
if (OUT) await shot('05-history');
const item = text => page.locator('.item', { hasText: text });
// «История возвратов»: строка — «кто → кому сумма значок»; ret — строка возврата a → b
const rets = () => page.locator('[data-act=ret]').evaluateAll(l => l.map(x => { const t = x.querySelectorAll('.t'); return `${t[0].textContent} → ${t[1].textContent} ${x.querySelector('.sum').textContent} ${x.querySelector('i').getAttribute('aria-label')}`; }));
const ret = (a, b) => page.locator('[data-act=ret]', { has: page.locator(`.t:text-is("${a}") ~ .t:text-is("${b}")`) });
// экран возврата: подпись — значение (у людей — имя без кружка); блок «В другой валюте»: сумма, валюта, откуда курс и курс
const retView = () => page.locator('main .card label').evaluateAll(l => l.map(x => x.textContent + ': ' + (x.nextElementSibling.querySelector(':scope > span:last-child') || x.nextElementSibling).textContent));
const other = async () => [await page.locator('.pay output').innerText(), await page.locator('.pay select').inputValue(), await page.locator('.pay').locator('.src:not(.bank), .rate').allInnerTexts()];
const way = () => page.locator('.pay').locator('.bank, .num').allInnerTexts(); // куда переводить получателю: «На Т-Банк:» и номер
// строка — кружок того, кто платил, за что, сколько; номер, кто записал и комментарий — в открытом расходе
assert.deepEqual(flat([await item('Обед').innerText()]), [await item('Обед').locator('.pays').innerText() + ' Обед 500 000 VND'].map(s => s.trim()), 'без комментария');
assert.deepEqual([await item('Аренда байков').locator('.pays .ava').count(), await item('Обед').locator('.pays .ava').count()], [2, 1], 'платили двое — два кружка');
// значок на кружке — про всех: карандаш — кто-то не вписал сумму (тогда часов нет), часы — кто-то не рассчитался, ✓ — рассчитались все.
// У отменённого «Кофе» — ✕
const marks = () => page.locator('[data-act=hist] ~ .card .item:has(.pays i)').evaluateAll(l => l.map(e => e.querySelector('.t').textContent + ': ' + e.querySelector('.pays i').ariaLabel));
// без порядка: строки одного дня — по времени правки с точностью до минуты, записанные в одну минуту меняются местами
assert.deepEqual((await marks()).sort(), ['Обед', 'Такси', 'Музей', 'Ужин', 'Кофе', 'Экскурсия', 'Аренда байков', 'Рыбный ресторан', 'Ужин в порту', 'Отель, две ночи']
  .map(t => t + ': ' + ({ Ужин: 'Ждём суммы', Кофе: 'Удалён' }[t] || 'Ждём перевода')).sort(), 'у «Сим-карты» долгов нет: Аня платила за себя');
assert.equal(await page.locator('[data-act=ret]').count(), 0, 'возвраты — не здесь, а в «Истории возвратов»');
// строка открывает экран траты; карандаш — форма, её «Отмена» — снова экран траты, «назад» — «История»
const edit = async t => { await item(t).click(); await page.click('[data-act=edit]'); };
const shut = async () => { await btn('Отмена').click(); await page.click('[data-act=back]'); };
// удалённый — бледный и зачёркнутый, с ✕, но открывается: без полей своей части и статусов, в шапке ↩ и карандаш, внизу кнопок нет; удаление — «Изменила»
const y = await centre(item('Кофе'));
assert.equal(await item('Кофе').locator('.t').evaluate(e => getComputedStyle(e).textDecorationLine), 'line-through');
await item('Кофе').click();
assert.equal(await page.locator('h2').innerText(), 'Кофе');
assert.match(await page.locator('.stamp').innerText(), /^Записал: Глеб, \d\d\.\d\d\.\d{4} \d\d:\d\d\nИзменила: Вера, \d\d\.\d\d\.\d{4} \d\d:\d\d$/);
assert.deepEqual([await page.locator('.sums input:enabled').count(), await page.locator('.st i').count(), await page.locator('#app .btn').count(), await tools()], [0, 0, 0, ['Восстановить', 'Изменить']]);
if (OUT) await shot('05b-cancelled');
// свайп вправо — «назад»: короче 80px или вертикально — ничего; дальше — туда же в «Историю», откуда открыли
const swipe = (dx, dy = 0) => page.evaluate(([dx, dy]) => {
  const at = (x, y) => [new Touch({ identifier: 1, target: document.body, clientX: x, clientY: y })];
  const fire = (type, x, y) => document.body.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === 'touchend' ? [] : at(x, y), changedTouches: at(x, y) }));
  fire('touchstart', 20, 300);
  for (let i = 1; i <= 5; i++) fire('touchmove', 20 + dx * i / 5, 300 + dy * i / 5);
  fire('touchend', 20 + dx, 300 + dy);
}, [dx, dy]);
await swipe(60);
await swipe(100, 150);
assert.deepEqual([await page.locator('h2').innerText(), await page.locator('#app').getAttribute('style'), await page.locator('#swipe').isHidden()], ['Кофе', '', true], 'короткий и вертикальный — ничего');
await swipe(100);
assert.ok(y > 0 && await scrolled() === y, 'свайп с экрана траты — туда же в «Историю»');
// Аня платила; Борис, Вера и Глеб рассчитались (Аня сама им должна больше), Дина — ещё нет. Ничего не правили и сумм не ждём — «Сохранить» нет
await item('Ужин в порту').click();
assert.match(await page.locator('.stamp').innerText(), /^Записала: Аня, \d\d\.\d\d\.\d{4} \d\d:\d\d\nИзменила: Вера, \d\d\.\d\d\.\d{4} \d\d:\d\d$/, 'кто записал и кто изменил — под заголовком');
assert.deepEqual(await badges(), ['Аня: платила', 'Борис: рассчитался', 'Вера: рассчиталась', 'Глеб: рассчитался', 'Дина: ждём перевода']);
assert.equal(await save.isHidden(), true);
if (OUT) await shot('05a-settled');
// своя сумма Бориса — остальные делят остаток поровну, сразу; закрыли — правка пропала
await page.fill('input[data-w="Борис"]', '400000');
assert.deepEqual((await fields()).map(f => f[1]), ['300 000', '400 000', '300 000', '300 000', '300 000']);
assert.equal(await save.isEnabled(), true);
await page.click('[data-act=back]');
await item('Ужин в порту').click();
assert.deepEqual((await fields()).map(f => f[1]), ['320 000', '320 000', '320 000', '320 000', '320 000']);
// в форме — кто кому: зачёркнут долг, который пара уже закрыла
await page.click('[data-act=edit]');
assert.deepEqual(flat(await page.locator('#calc .off').allInnerTexts()), ['Аня 320 000 VND', 'Борис → Аня 320 000 VND', 'Вера → Аня 320 000 VND', 'Глеб → Аня 320 000 VND']);
assert.match(await calc(), /Дина → Аня\s+320 000 VND$/);
await shut();
// суммы открываются в форме как были: одно пустое поле — остаток
await edit('Музей');
assert.equal(await page.locator('h2').innerText(), 'Расход #10');
assert.equal(await page.locator('.chip.on[data-act=parts]').innerText(), 'Суммой');
assert.deepEqual([await share('Аня').inputValue(), await share('Борис').inputValue(), await share('Вера').inputValue()], ['200 000', '300 000', '500 000']);
assert.equal(await share('Вера').getAttribute('data-auto'), '', 'остаток, а не вписанная сумма');
await shut();
// процент, вписанный в таблицу руками («Глеб: 25%» у «Экскурсии»), открывается суммой — и на экране траты, и в форме
await item('Экскурсия').click();
assert.deepEqual((await fields()).map(f => f[1]), ['2 000', '2 375', '2 375', '2 250'], 'Борис и Вера — поровну из остатка');
await page.click('[data-act=edit]');
assert.equal(await page.locator('.chip.on[data-act=parts]').innerText(), 'Суммой');
assert.deepEqual(await Promise.all(['Аня', 'Борис', 'Вера', 'Глеб'].map(n => share(n).inputValue())), ['2 000', '', '', '2 250']);
await shut();
assert.deepEqual([await page.locator('nav .on').getAttribute('data-v'), await page.locator('[data-act=hist]').innerText()], ['expense', 'Скрыть историю'], '«назад» — обратно в «Историю расходов»');
// и плательщики: «Борис: 600 000; Вера» — суммы, у Веры остаток
await edit('Аренда байков');
assert.deepEqual(await page.locator('.chip.on[data-act=pay]').allInnerTexts(), ['Борис', 'Вера']);
assert.equal(await page.locator('.chip.on[data-act=payParts]').innerText(), 'Суммы');
assert.deepEqual([await page.inputValue('input[data-p="Борис"]'), await page.inputValue('input[data-p="Вера"]')], ['600 000', '400 000']);
// «назад» из формы — на экран траты, ещё раз — в «Историю», а не из поездки
await page.click('[data-act=back]');
assert.equal(await page.locator('h2').innerText(), 'Аренда байков');
// чужая сумма с экрана траты — весь расход заново (save): плательщики и остальные доли — как были
await page.fill('input[data-w="Глеб"]', '250 000');
await save.click();
await toast(/^Расход #6 сохранён$/);
assert.deepEqual([await shares(6), await page.evaluate(() => MockApi({ action: 'load', v: 12, trip: '1' }).then(r => r.result.expenses.find(e => e.id === 6).payer))],
  ['Борис; Вера; Глеб: 250 000; Дина', 'Борис: 600 000; Вера']);
await page.click('[data-act=back]');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'expense');
// правка в форме — после неё снова экран траты
await edit('Обед');
assert.equal(await amount.inputValue(), '500 000');
assert.equal(await page.inputValue('textarea[data-k=note]'), 'Счёт у Ани\nчаевые включены');
await amount.fill('600000');
await save.click();
await toast(/Расход #8 сохранён/);
assert.deepEqual([await page.locator('h2').innerText(), (await page.locator('main .card .two').innerText()).includes('600 000 VND')], ['Обед', true]);
await page.click('[data-act=back]');
assert.match(await item('Обед').innerText(), /600 000 VND/);
// возврат — в «Истории возвратов» на «Балансе»: кружок и имя → кружок и имя, ✓ — в долгах. Нажатие — экран возврата: о нём без правки
// и он же в другой валюте, как «К переводу»: сначала в основной, курс — от валюты возврата
await tab('balance');
await page.click('[data-act=log]');
assert.deepEqual(await rets(), ['Глеб → Аня 20 USD Учтён']);
await ret('Глеб', 'Аня').click();
assert.equal(await page.locator('h2').innerText(), 'Возврат');
assert.match((await retView()).join('|'), /^Дата: \S+, \d\d\.\d\d\.\d{4}\|Сумма: 20 USD\|Отдал: Глеб\|Получила: Аня$/);
assert.deepEqual(await other(), ['500 000', 'VND', ['В другой валюте по ЦБ РФ на 13.12.2026:', '1 USD = 25 000 VND']]);
// у Ани есть куда перевести в донгах — ниже банк и номер с ⧉ (копирует без пробелов); в рублях способа нет — ничего
assert.deepEqual(await way(), ['На Techcombank:', '1903 0000 0000 00']);
await page.evaluate(() => { navigator.clipboard.writeText = t => (window.copied = t, Promise.resolve()); });
await page.click('.pay [data-act=copyWay]');
assert.equal(await page.evaluate(() => window.copied), '1903 0000 0000 00'.replace(/ /g, ''));
await page.selectOption('.pay select', 'RUB');
assert.deepEqual([await other(), await way()], [['1 562,5', 'RUB', ['В другой валюте по ЦБ РФ на 13.12.2026:', '1 USD = 78,13 RUB']], []]);
await page.click('.pay [data-act=copyPay]');
assert.equal(await page.evaluate(() => window.copied), '1562,5');
// карандаш — форма: валюта записи — списком в строке суммы, под ней — «В другой валюте» по мере ввода; в меню горит «Баланс»
await page.click('[data-act=edit]');
assert.deepEqual([await page.locator('h2').innerText(), await on(), await page.inputValue('select[data-k=cur]'), await page.locator('nav .on').getAttribute('data-v')],
  ['Возврат #1', ['Вчера', 'Глеб', 'Аня'], 'USD', 'balance']);
assert.deepEqual(await other(), ['1 562,5', 'RUB', ['В другой валюте по ЦБ РФ на 13.12.2026:', '1 USD = 78,13 RUB']], 'выбранная валюта — та же');
await amount.fill('40');
assert.deepEqual(await other(), ['3 125', 'RUB', ['В другой валюте по ЦБ РФ на 13.12.2026:', '1 USD = 78,13 RUB']]);
await page.selectOption('select[data-k=cur]', 'RUB');
assert.deepEqual([await amount.inputValue(), await other()], ['40', ['40', 'RUB', ['В другой валюте по ЦБ РФ на 13.12.2026:', '1 RUB = 1 RUB']]], 'сменил валюту записи — число прежнее');
// «Отмена» — обратно на экран возврата, без правки; «назад» — в «Историю возвратов»
await btn('Отмена').click();
assert.deepEqual([await page.locator('h2').innerText(), (await retView())[1]], ['Возврат', 'Сумма: 20 USD']);
await page.click('[data-act=back]');
assert.deepEqual([await rets(), await page.locator('nav .on').getAttribute('data-v')], [['Глеб → Аня 20 USD Учтён'], 'balance']);
await page.click('[data-act=log]');
await expHist();
// в форме удалять нечем: внизу «Сохранить» и «Отмена»
await edit('Такси');
assert.deepEqual(await page.locator('#app > .btn').allInnerTexts(), ['Сохранить', 'Отмена']);
await btn('Отмена').click();
// 🗑 — с вопросом: «Нет» — ничего; «Да» — тот же экран, в шапке ↩ и карандаш, поля без правки, подсказки нет; в «Истории» — бледный
const said = dialogs.length;
no = 1;
await page.click('[data-act=del]');
assert.deepEqual([dialogs.slice(said), await tools()], [['Удалить расход?\nВ истории останется зачёркнутым, его можно восстановить.'], ['Изменить', 'Удалить']], '«Нет»');
await page.click('[data-act=del]');
await page.locator('[data-act=undel]').waitFor();
assert.deepEqual([await tools(), await page.locator('.sums input:enabled').count()], [['Восстановить', 'Изменить'], 0]);
// карандаш удалённого — та же форма: «Сохранить» и «Отмена»
await page.click('[data-act=edit]');
assert.deepEqual(await page.locator('#app > .btn').allInnerTexts(), ['Сохранить', 'Отмена']);
await btn('Отмена').click();
await page.click('[data-act=back]');
assert.equal(await item('Такси').getAttribute('class'), 'item tap off');
// передумали — ↩, тоже с вопросом: снова в долгах, поля снова правятся. И удаляем обратно
await item('Такси').click();
await page.click('[data-act=undel]');
await page.locator('[data-act=del]').waitFor();
assert.deepEqual([dialogs.at(-1), await page.locator('.sums input:enabled').count() > 0], ['Восстановить расход?\nОн снова будет отображаться в долгах.', true]);
await page.click('[data-act=back]');
assert.equal(await item('Такси').getAttribute('class'), 'item tap');
await item('Такси').click();
await page.click('[data-act=del]');
await page.locator('[data-act=undel]').waitFor();

/* ---------- баланс ---------- */

await tab('balance');
// блок — заголовок и по карточке на человека
const owe = t => page.locator(`h3:text-is("${t}")`).evaluateAll(([h]) => {
  const rows = []; for (let e = h?.nextElementSibling; e?.matches('.debt'); e = e.nextElementSibling) rows.push(e.querySelector('.item').innerText); return rows;
});
const gives = async () => flat(await owe('Отдать'));
const pair = k => page.locator(`[data-act=pair][data-v="${k}"]`), under = k => page.locator(`[data-act=pair][data-v="${k}"] + .why`);
// долги по парам: каждый объясняется расходами, а не «меньше переводов». Аня видит только, кому должна она, — «Отдать»;
// кто должен ей — в «По людям». У имени кружок, сумма с минусом, красным
assert.deepEqual(await gives(), ['Борис -860 000 VND ✓', 'Глеб -60 000 VND ✓']);
assert.deepEqual([await page.locator('[data-act=pair] .sum').evaluateAll(l => l.map(x => x.className)), await page.locator('h3:text-is("Получить")').count()],
  [['sum minus', 'sum minus'], 0], 'блока «Получить» нет');
assert.doesNotMatch(await main(), /ждём сумму/, 'чьих сумм ждём — в «Расходе» и «Истории», не здесь');
// нажатие на строку, а не на ✓, раскрывает, из чего сложился долг: таблица, столбец на каждого. Глеб отдал Ане больше,
// чем был должен за ужин: возврат — в столбце Ани; «Всего» — есть суммы у обоих
await pair('Аня→Глеб').locator('.grow').click();
const table = k => under(k).locator('tr').evaluateAll(rs => rs.map(r => [...r.cells].map(c => c.textContent.replace(/\s/g, ' ') + (c.className && c.textContent ? ' ' + c.className : '')).join(' | ')));
assert.deepEqual(await table('Аня→Глеб'), ['За что | Аня | Глеб', 'Ужин в порту |  | 320 000 plus', 'Глеб вернул | 500 000 minus | ', 'Обед |  | 120 000 plus', 'Всего | 500 000 minus | 440 000 plus']);
// под «За что» — «К переводу»: сначала основная валюта, курс 1 к 1. Другая — пересчёт по курсу, сумма в строке — в основной;
// ⧉ копирует число, ✓ запишет возврат в ней
const toPay = under('Аня→Глеб').locator('.pay'), payNow = async () => [await toPay.locator('output').innerText(), await toPay.locator('select').inputValue(), await toPay.locator('.src, .rate').allInnerTexts()];
assert.deepEqual(await payNow(), ['60 000', 'VND', ['К переводу по ЦБ РФ на 13.12.2026:', '1 VND = 1 VND']]);
await toPay.locator('select').selectOption('USD');
const [sum, cur, rate] = await payNow();
assert.deepEqual([sum, cur, await gives()], ['2,4', 'USD', ['Борис -860 000 VND ✓', 'Глеб -60 000 VND ✓']], 'строка — в основной');
assert.deepEqual(rate, ['К переводу по ЦБ РФ на 13.12.2026:', '1 USD = 25 000 VND']);
await page.evaluate(() => { navigator.clipboard.writeText = t => (window.copied = t, Promise.resolve()); });
await toPay.locator('[data-act=copyPay]').click();
assert.deepEqual([await page.evaluate(() => window.copied), await page.locator('#toast').innerText()], ['2,4', 'Скопировано: 2,4']);
if (OUT) await shot('06-balance');
await pair('Аня→Борис').locator('.grow').click();
assert.deepEqual([await under('Аня→Глеб').count(), await page.locator('.why table').count()], [0, 1], 'раскрыта одна пара');
// куда переводить Борису — в валюте из списка: банк и номер; в USD способа нет — ничего
const bw = () => under('Аня→Борис').locator('.bank, .num').allInnerTexts(), bsel = under('Аня→Борис').locator('.pay select');
assert.deepEqual(await bw(), ['На Vietcombank:', '9704 0000 0000 0000']);
await bsel.selectOption('RUB');
assert.deepEqual(await bw(), ['На Т-Банк:', '+7 900 000-12-34']);
await under('Аня→Борис').locator('[data-act=copyWay]').click();
const phone = '+7 900 000-12-34'.replace(/[ -]/g, ''); // тот же номер без пробелов и дефисов
assert.deepEqual([await page.evaluate(() => window.copied), await page.locator('#toast').innerText()], [phone, 'Скопировано: ' + phone]);
await bsel.selectOption('USD');
assert.deepEqual(await bw(), []);
await bsel.selectOption('VND');
if (OUT) await shot('06b-balance-way');
await pair('Аня→Борис').locator('.grow').click();
assert.equal(await page.locator('.why table').count(), 0, 'второе нажатие сворачивает');
// в строке только ✓; ✓ — без вопроса возврат на весь долг, сразу в долгах
const gleb = pair('Аня→Глеб'), icons = () => gleb.locator('button').evaluateAll(l => l.map(x => x.innerText + ' ' + x.getAttribute('aria-label')));
assert.deepEqual([await icons(), await gives()], [['✓ Отдала'], ['Борис -860 000 VND ✓', 'Глеб -60 000 VND ✓']]);
assert.doesNotMatch(await main(), /Нажми на строку|подтверд/);
const tile = async () => flat([await page.locator('nav [data-v=balance]').innerText()])[0];
assert.equal(await tile(), 'Баланс 2', 'число — кому отдать');
await tab('balance');
const asked = dialogs.length;
assert.deepEqual(await page.evaluate(async () => {
  document.querySelector('[data-act=pair][data-v="Аня→Глеб"] [data-act=paid]').click();
  return [...document.querySelectorAll('main button')].filter(b => getComputedStyle(b).opacity < 1).map(b => b.innerText);
}), ['✓'], 'пока идёт запись, бледнеет только нажатая кнопка');
await toast(/^Записано\. Долга больше нет$/);
assert.equal(dialogs.length, asked, '✓ — без вопроса');
assert.deepEqual([await pair('Аня→Глеб').count(), await page.locator('nav .on').getAttribute('data-v')], [0, 'balance'], 'долг закрыт — строки нет; формы нет — остаёмся в балансе');
// пара закрыла долг Глеба за ужин — на экране траты он по-прежнему рассчитался
await expHist();
await item('Ужин в порту').click();
assert.deepEqual(await badges(), ['Аня: платила', 'Борис: рассчитался', 'Вера: рассчиталась', 'Глеб: рассчитался', 'Дина: ждём перевода'], 'Дина не отдавала');
await page.click('[data-act=back]');
await tab('balance');
// «По людям»: итог каждого; нажатие раскрывает, с кем он в долгах: «Получить» / «Отдать» — долг пары за траты, «Осталось» — с возвратами.
// «Итого» по «Осталось» — тот же итог, что в строке; раскрыт один, второе нажатие сворачивает
const peer = n => page.locator(`[data-act=peer][data-v="${n}"]`);
const peerTable = n => peer(n).locator('+ .why tr').evaluateAll(rs => rs.map(r => [...r.cells].map(c => c.textContent.replace(/\s/g, ' ') + (c.className && c.textContent ? ' ' + c.className : '')).join(' | ')));
assert.deepEqual(await page.locator('.debt [data-act=peer]').evaluateAll(l => l.map(x => x.innerText.replace(/\s+/g, ' '))),
  ['Аня +180 000 VND', 'Борис +4 550 000 VND', 'В Вера -470 000 VND', 'Глеб -3 070 000 VND', 'Д Дина -1 190 000 VND'], 'своё имя — без «· я»');
await peer('Аня').click();
// Глеб вернул больше, чем был должен, Аня отдала ему остаток — 0
assert.deepEqual(await peerTable('Аня'), ['Кто | Получить | Отдать | Осталось', 'Борис |  | 860 000 minus | -860 000 minus', 'ВВера | 600 000 plus |  | +600 000 plus',
  'Глеб | 440 000 plus |  | 0', 'ДДина | 440 000 plus |  | +440 000 plus', 'Итого | 1 480 000 plus | 860 000 minus | +180 000 plus'], 'итого — как в строке Ани');
await peer('Борис').click();
assert.deepEqual([await page.locator('.why table').count(), await peer('Аня').locator('+ .why').count()], [1, 0], 'раскрыт один');
await peer('Борис').click();
assert.equal(await page.locator('.why table').count(), 0, 'второе нажатие сворачивает');
await pair('Аня→Борис').locator('[data-act=paid]').click();
await toast(/^Записано\. Долга больше нет$/);
assert.deepEqual([await gives(), await page.locator('h3:text-is("Отдать") + .card').innerText()], [[], 'Ты никому не должна'], 'отдавать некому, а должны ей');
if (OUT) await shot('07a-paid');
assert.equal(await tile(), 'Баланс', 'отдавать некому — числа нет');
await tab('balance');
// «Отдать» — наверху, «История возвратов» — внизу, свёрнута: возвраты всех, по дням, новые сверху
assert.equal(await page.locator('main h3').first().innerText(), 'Отдать');
await page.click('[data-act=log]');
assert.deepEqual(await rets(), ['Аня → Борис 860 000 VND Учтён', 'Аня → Глеб 2,4 USD Учтён', 'Глеб → Аня 20 USD Учтён'], 'Глебу — в выбранной валюте; и полученный');
assert.match(await page.locator('[data-act=log] + h3').innerText(), /^Сегодня, /);
const got = ret('Глеб', 'Аня'), yr = await centre(got);
await got.click();
assert.equal(await page.locator('h2').innerText(), 'Возврат');
await page.click('[data-act=back]');
assert.ok(yr > 0 && await scrolled() === yr, '‹ из возврата — туда же в «Историю возвратов»');
// ошибся — открыть возврат: 🗑 в шапке, за карандашом, — с вопросом; «Да» — долг Борису снова с ✓. Остаёмся на экране, в шапке только ↩,
// подсказки нет; в «Истории» строка бледная, зачёркнутая, с ✕
const heads = () => page.locator('h2 ~ button').evaluateAll(l => l.map(b => b.dataset.act));
const quiet = () => page.evaluate(() => { const t = document.getElementById('toast'); t.hidden = true; t.textContent = ''; });
assert.equal(await page.locator('.ret button').count(), 0, 'в строках «Истории» кнопок нет');
await ret('Аня', 'Борис').click();
assert.deepEqual(await heads(), ['edit', 'del']);
if (OUT) await shot('07b-ret-del');
await quiet();
await page.click('[data-act=del]');
await page.locator('[data-act=undel]').waitFor();
assert.deepEqual([dialogs.at(-1), await page.locator('#toast').isHidden(), await page.locator('h2').innerText(), await heads(), await page.locator('#app > .btn').count()],
  ['Удалить возврат?\nВ истории останется зачёркнутым, его можно восстановить.', true, 'Возврат', ['undel', 'edit'], 0], 'тот же экран, без подсказки и кнопок внизу');
await page.click('[data-act=back]');
assert.deepEqual([await gives(), (await rets())[0], await ret('Аня', 'Борис').getAttribute('class')], [['Борис -860 000 VND ✓'], 'Аня → Борис 860 000 VND Удалён', 'item tap ret off']);
// передумал — ↩ с вопросом: снова в долгах, в шапке снова карандаш и 🗑; в форме возврата удалять нечем, внизу «Отмена»
await ret('Аня', 'Борис').click();
await page.click('[data-act=undel]');
await page.locator('[data-act=del]').waitFor();
assert.deepEqual([dialogs.at(-1), await heads()], ['Восстановить возврат?\nОн снова будет отображаться в долгах.', ['edit', 'del']]);
await page.click('[data-act=edit]');
assert.deepEqual(await page.locator('#app > .btn').allInnerTexts(), ['Сохранить', 'Отмена']);
await btn('Отмена').click();
// и снова 🗑: долг Борису нужен дальше
await page.click('[data-act=del]');
await page.locator('[data-act=undel]').waitFor();
await page.click('[data-act=back]');
assert.deepEqual([await gives(), (await rets())[0]], [['Борис -860 000 VND ✓'], 'Аня → Борис 860 000 VND Удалён']);
if (OUT) await shot('07b-history');
// в чат — долги всех, не только мои: сначала текст, как уйдёт, его можно поправить, потом отправка. Строки одного должника — блоком,
// блоки — через пустую строку
await btn('Отправить в чат долги всех').click();
const all = 'Кто кому переводит:\n\nГлеб → Борис: 2 250 000 VND\nГлеб → Вера: 820 000 VND\n\nАня → Борис: 860 000 VND\n\n' +
  'Вера → Борис: 790 000 VND\nВера → Аня: 600 000 VND\n\nДина → Борис: 650 000 VND\nДина → Аня: 440 000 VND\nДина → Вера: 100 000 VND';
assert.equal(await page.locator('.card [data-x]').inputValue(), all);
if (OUT) await shot('07c-debts-send');
let sent = page.waitForEvent('console', m => m.text().startsWith('[тест] в чат'));
await page.click('[data-act=send]');
await toast(/Отправлено в чат/);
assert.match((await sent).text(), /<a href="tg:\/\/user\?id=4">Глеб<\/a> → Борис: 2 250 000 VND\n<a href="tg:\/\/user\?id=4">Глеб<\/a> → Вера: 820 000 VND\n\n<a href="tg:\/\/user\?id=1">Аня<\/a> → Борис: 860 000 VND\n[^]*\n\n@dina → Борис: 650 000 VND/, 'в чат — с упоминаниями');
assert.equal(await page.locator('[data-x]').count(), 0);
// поправленный текст уходит как есть, должники в начале строк — всё равно упоминаниями
await btn('Отправить в чат долги всех').click();
await page.fill('[data-x]', 'До пятницы:\nДина → Борис: 650 000 VND');
sent = page.waitForEvent('console', m => m.text().startsWith('[тест] в чат'));
await page.click('[data-act=send]');
await toast(/Отправлено в чат/);
assert.equal((await sent).text(), '[тест] в чат поездки ушло:\nДо пятницы:\n@dina → Борис: 650 000 VND');
// переименовать — на странице человека: имя меняется во всех его поездках и во всей «Истории»
await leave();
await page.locator('[data-act=one]', { hasText: 'Вера' }).click();
await page.click('.head [data-act=man]');
await page.fill('[data-m="name"]', 'Вероника');
await save.click();
await toast(/^Сохранено$/);
await page.click('[data-act=back]');
await enter(1);
await expHist();
assert.ok(!(await main()).includes('Вера'), 'старого имени в «Истории» нет');
await item('Экскурсия').click();
assert.match(await page.locator('.stamp').innerText(), /^Записала: Вероника, \d\d\.\d\d\.\d{4} \d\d:\d\d$/, 'не меняли — одна строка; имя новое');
assert.equal(await page.locator('.val', { hasText: 'Вероника' }).count(), 1, 'платила — Вероника');
await page.click('[data-act=back]');
await item('Ужин в порту').click();
assert.match(await page.locator('.stamp').innerText(), /\nИзменила: Вероника, /);
await page.click('[data-act=back]');

/* ---------- план: событие с опросом, правка, отмена ---------- */

await tab('plan');
const ev = k => page.locator(`[data-e="${k}"]`), row = text => page.locator('[data-act=ev]', { hasText: text });
// Метка — у любого места. Есть ссылка — ещё и стрелка, и место открывает карту; нет — просто текст
const place = async text => [await row(text).locator('a.map').count(), await row(text).locator('.map svg').count()];
assert.deepEqual([await place('Завтрак'), await place('Экскурсия на острова')], [[0, 1], [1, 2]], '[ссылка, значки]');
assert.equal(await row('Прощальный ужин').locator('a.map').getAttribute('href'), 'https://maps.google.com/?q=seafood+restaurant');
// Место открывает карту, а не карточку (переход здесь гасим: в тесте в сеть не ходим)
await row('Прощальный ужин').locator('a.map').evaluate(a => { a.addEventListener('click', e => e.preventDefault(), { once: true }); a.click(); });
assert.equal(await page.locator('[data-act=editEv]').count(), 0);
// нажатие на строку — карточка, а не форма
await row('Экскурсия на острова').click();
assert.equal(await page.locator('h2').innerText(), 'Экскурсия на острова');
assert.equal(await page.locator('[data-e]').count(), 0, 'в карточке полей нет');
assert.match(await main(), /Дата\s+Завтра, \d\d\.\d\d\.\d{4}\s+Время\s+10:30\s+Где\s+Пристань\s+Ссылка на карту\s+https:\/\/maps\.google\.com\/\?q=islands\s+Участники\s+Все\s+Комментарий\s+Взять купальники и наличные/);
assert.equal(await page.locator('a.btn', { hasText: 'Открыть карту' }).getAttribute('href'), 'https://maps.google.com/?q=islands');
if (OUT) await shot('08-card');
// карандаш — форма; «Отмена» формы — снова карточка, «назад» с карточки — список. Кнопки «Изменить» внизу нет
assert.deepEqual([await btn('Изменить').count(), await tools()], [0, ['Изменить', 'Удалить']]);
await page.click('[data-act=editEv]');
assert.equal(await page.locator('h2').innerText(), 'Событие');
assert.equal(await ev('note').inputValue(), 'Взять купальники и наличные');
assert.equal(await page.locator('[data-act=tagAll].on').count(), 1, 'выбраны все — «Все» горит');
await btn('Отмена').click();
assert.equal(await page.locator('h2').innerText(), 'Экскурсия на острова');
await page.click('[data-act=back]');
assert.equal(await page.locator('[data-act=newEv]').count(), 1);
// голоса опроса и кто записал; переименованная Вера — новым именем
await row('Караоке').click();
assert.match(await main(), /Идут\s+Борис, Вероника\s+Не идут\s+Глеб/);
assert.match(await main(), /записала: Аня/);
await page.click('[data-act=back]');

await btn('+ Событие').click();
assert.equal(await page.locator('h2').innerText(), 'Новое событие');
assert.equal(await ev('date').inputValue(), await page.evaluate(() => new Date().toLocaleDateString('sv', { timeZone: 'Asia/Ho_Chi_Minh' })), 'по умолчанию — сегодня в поясе поездки');
assert.equal(await save.isDisabled(), true, 'без «Что» не сохранить');
await ev('what').fill('Кофе на рынке');
await ev('time').fill('11:15');
await ev('link').fill('example.com');
assert.equal(await calc(), 'Ссылка на карту — начинается с http:// или https://');
await ev('link').fill('');
// «Все» отмечает всех, горит, только пока отмечены все; нажатие на горящее снимает всех
const tagged = () => page.locator('.chip.on[data-act=tag]').count();
await page.click('[data-act=tagAll]');
assert.equal(await tagged(), 5);
await page.click('[data-act=tag][data-v="Борис"]');
assert.equal(await page.locator('[data-act=tagAll].on').count(), 0, 'сняли одного — «Все» не горит');
await page.click('[data-act=tagAll]');
assert.equal(await tagged(), 5, 'не горит — отмечает всех');
await page.click('[data-act=tagAll]');
assert.equal(await tagged(), 0, 'горит — снимает всех');
await page.click('[data-act=tag][data-v="Борис"]');
await ev('note').fill('Купить <кофе>\nдомой');
await ev('poll').check();
if (OUT) await shot('08-event');
await save.click();
await toast(/^Событие записано$/);
const coffee = row('Кофе на рынке');
assert.equal(flat([await coffee.innerText()])[0], '11:15 Кофе на рынке');
assert.equal(await coffee.locator('.map').count(), 0, 'ни места, ни ссылки — нет и метки');
// в карточке комментарий как вписан: с переносом строки, «<» — текстом; кнопки карты нет
await coffee.click();
if (OUT) await shot('08-card-note');
assert.equal(await page.locator('.val').last().innerText(), 'Купить <кофе>\nдомой');
assert.equal(await page.locator('a.btn').count(), 0);
// правка: та же форма, опрос второй раз не предлагается; ‹ — тот же порядок, что «Отмена»
await page.click('[data-act=editEv]');
await page.click('[data-act=back]');
assert.equal(await page.locator('[data-act=editEv]').count(), 1, '‹ из формы — в карточку');
await page.click('[data-act=editEv]');
assert.equal(await page.locator('h2').innerText(), 'Событие');
assert.equal(await ev('note').inputValue(), 'Купить <кофе>\nдомой');
assert.deepEqual([await ev('what').inputValue(), await ev('time').inputValue()], ['Кофе на рынке', '11:15']);
assert.deepEqual(await page.locator('.chip.on[data-act=tag]').allInnerTexts(), ['Борис']);
assert.equal(await ev('poll').count(), 0);
assert.match(await main(), /Опрос уже в чате/);
await ev('what').fill('Кофе и рынок');
await ev('link').fill('https://maps.apple.com/?q=market'); // карта любая, не только Google
await ev('time').fill('');
await save.click();
await toast(/^Событие сохранено$/);
assert.equal(await page.locator('h2').innerText(), 'Кофе и рынок 📊', 'после правки — снова карточка');
assert.deepEqual(await page.locator('.val a, a.btn').evaluateAll(l => l.map(x => x.getAttribute('href'))),
  ['https://maps.apple.com/?q=market', 'https://maps.apple.com/?q=market'], '«Ссылка на карту» и «Открыть карту»');
await page.click('[data-act=back]');
const edited = row('Кофе и рынок');
assert.equal(flat([await edited.innerText()])[0], 'Кофе и рынок На карте', 'без времени; названия места нет, есть ссылка — «На карте»');
// ‹ из карточки — туда же в «План»: окно ниже, чтобы список прокручивался
await page.setViewportSize({ width: 390, height: 420 });
const low = page.locator('[data-act=ev]').last(), yp = await centre(low);
await low.click();
await page.click('[data-act=back]');
assert.ok(yp > 0 && await scrolled() === yp, '‹ из карточки — туда же в «План»');
await page.setViewportSize({ width: 390, height: 844 });
assert.equal(await edited.locator('a.map').getAttribute('href'), 'https://maps.apple.com/?q=market');
assert.match((await evs())[0], /^Кофе и рынок/, 'без времени — сверху дня');
// в форме события удалять нечем; 🗑 на карточке — с вопросом: в «Плане» остаётся зачёркнутым, в шапке — ↩ и карандаш
await edited.click();
await page.click('[data-act=editEv]');
assert.deepEqual(await page.locator('#app > .btn').allInnerTexts(), ['Сохранить', 'Отмена']);
await btn('Отмена').click();
await page.click('[data-act=del]');
await page.locator('[data-act=undel]').waitFor();
assert.deepEqual([dialogs.at(-1), await tools()], ['Удалить событие?\nВ плане останется зачёркнутым, его можно восстановить.', ['Восстановить', 'Изменить']]);
// форма удалённого — без опроса
await page.click('[data-act=editEv]');
assert.deepEqual([await page.locator('[data-e=poll]').count(), await page.locator('#app > .btn').allInnerTexts()], [0, ['Сохранить', 'Отмена']]);
await btn('Отмена').click();
await page.click('[data-act=back]');
assert.deepEqual([await edited.getAttribute('class'), await edited.locator('.grow').evaluate(e => getComputedStyle(e).textDecorationLine)], ['item tap off', 'line-through']);
// ↩ — снова в плане; удаляем обратно
await edited.click();
await page.click('[data-act=undel]');
await page.locator('[data-act=del]').waitFor();
assert.equal(dialogs.at(-1), 'Восстановить событие?\nОно снова будет в плане и напоминаниях.');
await page.click('[data-act=back]');
assert.equal(await edited.getAttribute('class'), 'item tap');
await edited.click();
await page.click('[data-act=del]');
await page.locator('[data-act=undel]').waitFor();
await page.click('[data-act=back]');

// пока правил, запись удалил другой: правка сохранена, запись так и осталась удалённой
await expHist();
await edit('Обед');
await page.evaluate(() => MockApi({ action: 'cancel', v: 12, trip: '1', kind: 'expense', id: 8 }));
await save.click();
await toast(/^Расход #8 сохранён$/);
assert.deepEqual([await page.locator('h2').innerText(), await tools()], ['Обед', ['Восстановить', 'Изменить']], 'снова экран траты — уже удалённой');
await page.click('[data-act=back]');
assert.equal(await item('Обед').getAttribute('class'), 'item tap off');

/* ---------- компания: нажатие — страница человека, карандаш — форма ---------- */

await leave();
const mf = k => page.locator(`[data-m="${k}"]`), sex = v => page.click(`[data-act=sex][data-v="${v}"]`);
assert.deepEqual(await crew(), ['Аня · я', 'Борис', 'Вероника', 'Глеб', 'Дина', 'Ева'], 'переименованная — под новым именем');
const one = n => page.locator('[data-act=one]', { hasText: n }).click(), facts = async () => [await page.locator('h2').innerText(), ...await page.locator('.card .val').allInnerTexts()];
await one('Аня');
// «Куда переводить» — банк и валюта, ниже номер с ⧉; нет способов — блока нет
assert.deepEqual([...await facts(), await page.locator('h3.day + .card label').allInnerTexts()], ['Аня · я', 'Женский', '03.05.1994', 'Не указан', '1903 0000 0000 00', ['Techcombank, VND']]);
assert.deepEqual([await btn('Изменить').count(), await tools()], [0, ['Изменить']], 'карандаш — значком в шапке, ✕ нет');
if (OUT) await shot('01a-me');
await page.click('[data-act=back]');
await one('Ева');
assert.deepEqual([await facts(), await page.locator('h3.day').count()], [['Ева', 'Не указан', 'Не указан', '@eva_trip'], 0]);
await page.click('.head [data-act=man]');
assert.deepEqual([await page.locator('h2').innerText(), await mf('name').inputValue(), await mf('nick').inputValue()], ['Изменить', 'Ева', '@eva_trip']);
await nope(/^Выбери пол$/, 'пол обязателен');
await sex('Ж');
await mf('bday').fill('2999-01-01');
await nope(/^Проверь день рождения$/, 'ещё не родилась');
await mf('bday').fill('1996-02-29');
if (OUT) await shot('01b-person');
await mf('nick').fill('@ev');
await nope(/^Ник — от 5 до 32/, 'короткий ник');
await mf('nick').fill('@eva_trip');
await save.click();
await toast(/^Сохранено$/);
assert.deepEqual(await facts(), ['Ева', 'Женский', '29.02.1996', '@eva_trip'], 'после сохранения — снова страница человека');
// «Куда переводить» в форме: способ — валюта, банк, номер; без номера не сохранить, ✕ убирает способ
await page.click('.head [data-act=man]');
const wf = (i, k) => page.locator(`[data-way="${i}"][data-wk="${k}"]`);
await btn('Добавить способ').click();
assert.equal(await wf(0, 'cur').inputValue(), 'VND', 'валюта — первая из валют поездок');
await wf(0, 'bank').fill('Сбер');
await nope(/^Куда переводить: впиши и банк, и номер$/, 'без номера');
await wf(0, 'num').fill('2200 0000 0000 0000');
await wf(0, 'cur').selectOption('RUB');
await btn('Ещё способ').click();
await wf(1, 'bank').fill('Лишний');
if (OUT) await shot('01c-person-ways');
await page.click('[data-act=wayDel][data-v="1"]');
assert.equal(await wf(1, 'bank').count(), 0);
await save.click();
await toast(/^Сохранено$/);
assert.deepEqual([...await facts(), await page.locator('h3.day + .card label').allInnerTexts()], ['Ева', 'Женский', '29.02.1996', '@eva_trip', '2200 0000 0000 0000', ['Сбер, RUB']]);
await page.click('.head [data-act=man]');
await btn('Отмена').click();
assert.equal((await facts())[0], 'Ева', '«Отмена» в форме — тоже на его страницу');
await page.click('[data-act=back]');
await page.click('.home [data-act=man]');
assert.equal(await page.locator('h2').innerText(), 'Новый человек');
await nope(/^Впиши имя$/, 'без имени');
await mf('name').fill('борис');
await sex('М');
await save.click();
await toast(/^Имя «Борис» уже занято$/);
assert.equal(await mf('name').inputValue(), 'борис', 'ошибка сервера — форма на месте');
await btn('Отмена').click();
assert.equal((await crew()).length, 6, '«Отмена» у нового — стартовый экран, никого не добавили');

/* ---------- новая поездка: люди — из компании ---------- */

await page.click('[data-act=newTrip]');
assert.equal(await page.locator('h2').innerText(), 'Новая поездка');
const tf = k => page.locator(`[data-t="${k}"]`);
assert.equal(await tf('tz').inputValue(), await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'пояс — как на телефоне');
assert.equal(await tf('morning').inputValue(), '08:00');
assert.equal(await tf('am').isChecked(), true, 'план на день по умолчанию — в 8:00');
assert.equal(await page.locator('.check', { has: tf('am') }).innerText(), 'Присылать план на день');
assert.equal(await page.locator('.inp', { has: tf('morning') }).locator('[data-act=done]').count(), 1, '✓ у времени: в Telegram на iPhone «Готово» может не быть');
assert.match(await main(), /По нему приложение знает, какое сегодня число, а бот присылает сообщения\n/);
// создатель — кружок-переключатель, сначала включён
const self = page.locator('[data-act=self]');
assert.deepEqual([await self.locator('.nm').innerText(), await self.getAttribute('aria-pressed')], ['Аня', 'true']);
assert.doesNotMatch(await main(), /Ты будешь в поездке сам/);
if (OUT) await shot('09-new-trip-morning');
await tf('name').fill('Горы');
await tf('start').fill('2027-03-10');
await tf('end').fill('2027-03-01');
assert.equal(await calc(), 'Конец — не раньше начала');
assert.equal(await save.isDisabled(), true);
await tf('end').fill('2027-03-20');
await tf('morning').fill('');
assert.equal(await calc(), 'Укажи время плана на день');
await tf('am').uncheck();
assert.equal(await tf('morning').count(), 0, 'без плана на день — без времени');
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
// кого-то не хватило: ＋ — та же форма человека, после неё — снова форма поездки, он в ней отмечен
await page.click('[data-act=man]');
await mf('name').fill('Жора');
await mf('nick').fill('@Zhora_Trip');
await sex('М');
await save.click();
await toast(/^«Жора» — в компании$/);
assert.deepEqual([await tf('name').inputValue(), await page.locator('[data-act=pick].on .nm').allInnerTexts()], ['Горы', ['Глеб', 'Ева', 'Жора']], 'форма поездки не сбилась');
await self.click();
assert.equal(await self.getAttribute('aria-pressed'), 'false', 'сама не едет');
if (OUT) await shot('09-new-trip');
// ЦБ не знает XYZ: ошибка сервера, поездка не создана
await save.click();
await toast(/^ЦБ не дал курс XYZ: проверь код валюты или попробуй позже$/);
await page.click('[data-act=curDel][data-v="XYZ"]');
await page.evaluate(() => { const f = MockApi; window.MockApi = req => { window.lastReq = req; return f(req); }; });
await save.click();
assert.equal(await save.innerText(), 'Создаю поездку…', 'создание идёт несколько секунд — видно, что идёт');
await toast(/^Поездка «Горы» создана$/);
assert.equal(await page.locator('.head .title').innerText(), 'Горы');
assert.deepEqual(await page.evaluate(() => [lastReq.data.morning, lastReq.data.self]), ['', false], 'без плана на день — morning пустой; создатель не едет');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'plan');
assert.equal(await page.locator('a', { hasText: 'Выбрать группу' }).getAttribute('href'), 'https://t.me/example_trip_bot?startgroup=trip4', 'новая поездка без чата');
// Аня не едет: в поездке она есть, а в участниках расхода, плательщиках и балансе её нет
await tab('expense');
assert.deepEqual((await page.locator('[data-act=on]').allInnerTexts()).sort(), ['Глеб', 'Ева', 'Жора']);
assert.equal(await page.locator('.chip.on[data-act=pay]').count(), 0, 'платил — никто, пока не отметят');
await tab('balance');
assert.deepEqual((await page.locator('[data-act=peer]').evaluateAll(b => b.map(x => x.dataset.v))).sort(), ['Глеб', 'Ева', 'Жора']);
assert.doesNotMatch(await main(), / · я/);
// «Кто едет»: кружок — страница человека из компании, ＋ — новый человек сразу в поездке и в компании
await tab('');
await page.locator('.crowd [data-act=who]', { hasText: 'Жора' }).click();
assert.deepEqual([await page.locator('h2').innerText(), await page.locator('nav').isHidden()], ['Жора', true]);
if (OUT) await shot('02c-person');
await page.click('[data-act=back]');
await main1();
await page.click('main > .tools [data-act=man]');
assert.deepEqual([await page.locator('h2').innerText(), await page.locator('.hint', { hasText: 'появится в этой поездке' }).count()], ['Новый человек', 1]);
await mf('name').fill('Зоя');
await sex('Ж');
await save.click();
await toast(/^«Зоя» — в поездке и в компании$/);
assert.deepEqual(await page.evaluate(() => [lastReq.action, lastReq.trip]), ['savePerson', '4']);
assert.deepEqual(await page.locator('.crowd .nm').allInnerTexts(), ['Ева', 'Жора', 'Глеб', 'Зоя'], 'новая — сразу в «Кто едет», последней');
await tab('expense');
assert.ok((await page.locator('[data-act=on]').allInnerTexts()).includes('Зоя'), 'и в участниках расхода');
await leave();
assert.deepEqual((await trips()).sort(), ['Вторая поездка', 'Горы', 'Тестовая поездка'], 'новая — на стартовом экране');
assert.deepEqual((await crew()).filter(n => n === 'Зоя'), ['Зоя'], 'Зоя — в компании, один раз');
assert.deepEqual((await crew()).filter(n => n === 'Жора'), ['Жора'], 'новый человек — в компании, один раз');
// карточка — экран поездки, без правки: даты, пояс, валюты, план на день, чат, кто едет. Карандаш — форма: правка без плана на день; включили — сразу 8:00.
// Чата нет — тот же «Привязать чат», что в «Плане»
const fresh = () => page.locator('body:not(.stale) .trip').first().waitFor(); // ✕ экрана поездки — стартовый экран со свежим списком
await page.click('[data-act=aboutTrip][data-v="4"]');
assert.equal(await page.locator('h2').innerText(), 'Горы');
assert.deepEqual(await page.evaluate(() => [lastReq.action, lastReq.trip]), ['load', '4'], 'тот же запрос, что при входе');
assert.match(await main(), /^‹\nГоры\nНачало\n[а-я]{2}, 10\.03\.2027\nКонец\n[а-я]{2}, 20\.03\.2027\nЧасовой пояс\n\S+\nВалюты\nRUB — основная\nПлан на день\nВыключен\nЧат\nНе привязан\nУчастники\n/);
assert.deepEqual([(await page.locator('.crowd .nm').allInnerTexts()).sort(), await page.locator('nav').isHidden(), await page.locator('[data-t]').count()], [['Глеб', 'Ева', 'Жора', 'Зоя'], true, 0]);
if (OUT) await shot('09d-trip');
await page.click('[data-act=editTrip]');
assert.equal(await page.locator('h2').innerText(), 'Поездка');
assert.equal(await tf('am').isChecked(), false);
assert.equal(await tf('morning').count(), 0);
await tf('am').check();
assert.equal(await tf('morning').inputValue(), '08:00');
assert.equal(await page.locator('a', { hasText: 'Выбрать группу' }).getAttribute('href'), 'https://t.me/example_trip_bot?startgroup=trip4', 'привязка чата — и в настройках поездки');
assert.deepEqual((await page.locator('.card', { hasText: 'Участники' }).locator('span.who .nm').allInnerTexts()).sort(), ['Глеб', 'Ева', 'Жора', 'Зоя'], 'кто не едет, того нет и здесь');
assert.equal(await page.locator('[data-act=bg]').count(), 0, 'не во Вьетнам — фон не сменить: кружки в ряд');
await btn('Отмена').click();
assert.deepEqual([await page.locator('h2').innerText(), await page.locator('[data-t]').count()], ['Горы', 0], '«Отмена» формы — экран поездки');
await page.click('[data-act=back]');
await fresh();
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'trips', '✕ — на «Поездки», а не в поездку');

/* ---------- вторая поездка: «Привязать чат», правка поездки ---------- */

await enter(2);
assert.match(flat([await page.locator('.days').innerText()])[0], /^\d+ (день|дня|дней) до поездки$/, 'до поездки — сколько осталось, без полосы');
assert.equal(await page.locator('[data-act=newEv]').count(), 0, 'до поездки «Сегодня» и ＋ на главной нет');
if (OUT) await shot('09b-before-trip');
assert.equal(await page.locator('main > .card:not(.conv, .crowd)').count(), 0, 'на сегодня пусто');
await tab('plan');
assert.match(await main(), /Вылет/);
assert.equal(await page.locator('[data-act=preview]').count(), 0, 'чата нет — отправлять некуда');
assert.match(await main(), /Привязать чат\s+Выбери группу поездки/);
assert.equal(await page.locator('a', { hasText: 'Выбрать группу' }).getAttribute('href'), 'https://t.me/example_trip_bot?startgroup=trip2');
// событие без чата: опрос не предложить
await btn('+ Событие').click();
assert.equal(await ev('poll').isDisabled(), true);
assert.match(await main(), /У поездки нет чата/);
await btn('Отмена').click();
if (OUT) await shot('10-bind');
await leave();
await page.click('[data-act=aboutTrip][data-v="2"]');
await page.click('[data-act=editTrip]');
assert.equal(await page.locator('h2').innerText(), 'Поездка');
assert.equal(await tf('name').inputValue(), 'Вторая поездка');
assert.equal(await tf('morning').inputValue(), '08:00');
assert.deepEqual(await page.locator('.card', { hasText: 'Участники' }).locator('span.who .nm').allInnerTexts(), ['Аня', 'Борис', 'Глеб'], 'текущие — без кнопок');
assert.deepEqual((await page.locator('[data-act=pick] .nm').allInnerTexts()).sort(), ['Вероника', 'Дина', 'Ева', 'Жора', 'Зоя'], 'из компании — кого в поездке нет');
assert.deepEqual(await page.locator('.chips span.chip').allInnerTexts(), ['VND', 'USD', 'RUB'], 'старые валюты не убрать');
await tf('cur').fill('eur');
await page.click('[data-act=curAdd]');
await who('Вероника').click();
await tf('name').fill('Море');
if (OUT) await shot('10-edit-trip');
await save.click();
await toast(/^Поездка сохранена$/);
assert.match(await main(), /^‹\nМоре\n[^]*Валюты\nVND — основная, USD, RUB, EUR\n/, 'после сохранения — экран поездки, уже новый');
await page.click('[data-act=back]');
await fresh();
assert.deepEqual(await trips(), ['Тестовая поездка', 'Море', 'Горы'], '✕ — стартовый экран, список свежий');
assert.equal(await page.evaluate(() => lastReq.action), 'home');
await enter(2);
await tab('expense');
assert.deepEqual(await page.locator('[data-act=on]').allInnerTexts(), ['Аня', 'Борис', 'Глеб', 'Вероника']);
assert.deepEqual(await page.locator('[data-k=cur]').allInnerTexts(), ['VND', 'USD', 'RUB', 'EUR']);

/* ---------- тёмная тема ---------- */

if (OUT) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await leave();
  await page.click('[data-act=aboutTrip][data-v="1"]');
  await page.locator('[data-act=editTrip]').waitFor(); // поездка грузится тем же load, что при входе
  await shot('11-dark-trip');
  await page.click('[data-act=editTrip]');
  await shot('11-dark-trip-form');
  await btn('Отмена').click();
  await page.click('[data-act=back]');
  await fresh();
  await enter(2);
  await shot('12-dark-overview');
  for (const t of ['plan', 'expense', 'balance']) { await tab(t); await shot('12-dark-' + t); }
  await tab('expense');
  await amount.fill('1000000');
  await pay('Борис');
  await page.click('[data-act=payParts][data-v="1"]');
  await page.fill('input[data-p="Аня"]', '300000');
  await page.click('[data-act=parts][data-v="1"]');
  await share('Аня').fill('100000');
  await shot('12-dark-expense-sums');
  await page.evaluate(() => document.activeElement.blur()); // пока печатают, меню спрятано
  await tab('plan');
  await btn('+ Событие').click();
  await shot('13-dark-event');
  await page.click('[data-act=back]'); // закрыло событие
  await row('Вылет').click();
  await shot('13-dark-card');
  await page.click('[data-act=back]'); // закрыло карточку
  await leave();
  await shot('14-dark-home');
  await page.emulateMedia({ colorScheme: 'light' });
}

/* ---------- главная: ＋ у «Сегодня» ---------- */

await page.goto(SITE + '/app/'); // со снимками и без них страница до этого стоит на разных экранах
await main1();
await leave();
await page.click('[data-act=aboutTrip][data-v="2"]');
await page.click('[data-act=editTrip]');
await tf('start').fill('2020-01-01'); // поездка уже идёт, на сегодня пусто
await save.click();
await toast(/^Поездка сохранена$/);
await page.click('[data-act=back]');
await fresh();
await enter(2);
assert.match(await main(), /Сегодня, \d\d\.\d\d\.\d{4}\s+＋\s+На сегодня планов нет/, 'пустой день: блок и ＋ на месте');
if (OUT) await shot('09c-today-empty');
const add = page.locator('.days ~ .tools [data-act=newEv]');
await add.click();
assert.equal(await ev('date').inputValue(), await page.evaluate(() => MockApi({ action: 'load', v: 12, trip: '2' }).then(r => r.result.today)), 'дата — сегодня');
await btn('Отмена').click();
await add.click(); // «Отмена» вернула на главную
await ev('what').fill('Прогулка');
await ev('where').fill('Набережная');
await save.click();
await toast(/^Событие записано$/);
await page.locator('.days').waitFor();
assert.deepEqual(flat(await page.locator('[data-act=ev]').allInnerTexts()), ['Прогулка Набережная'], 'сохранило — снова главная, событие на ней');

/* ---------- несколько плательщиков: суммы, ошибки, баланс ---------- */

const open = async q => { await page.goto(SITE + '/app/' + q); await page.locator('nav:not([hidden]), .card').first().waitFor(); };
await open('?empty&tgWebAppStartParam=1-expense');
await what.fill('Байк');
await amount.fill('1000000');
await pay('Борис');
assert.deepEqual(await page.locator('.chip.on[data-act=payParts]').allInnerTexts(), ['Поровну'], 'двое — по умолчанию поровну');
await page.click('[data-act=payParts][data-v="1"]');
assert.equal(await page.locator('.share .chip').count(), 0, 'у сумм плательщиков валюты нет: она выбрана выше');
const payIn = n => page.locator(`input[data-p="${n}"]`);
// вписал первому — у второго остаток, и наоборот
await payIn('Аня').fill('200000');
assert.equal(await payIn('Аня').inputValue(), '200 000');
assert.deepEqual([await payIn('Борис').inputValue(), await payIn('Борис').getAttribute('data-auto')], ['800 000', '']);
assert.equal(await save.isDisabled(), false, 'пустое поле Бориса — остаток');
await payIn('Аня').fill('');
await payIn('Борис').fill('300000');
assert.equal(await payIn('Аня').inputValue(), '700 000');
// остаток следует за суммой расхода
await amount.fill('1200000');
assert.equal(await payIn('Аня').inputValue(), '900 000');
await amount.fill('1000000');
// нажатие на поле с остатком выделяет его: набранное заменяет остаток
await payIn('Аня').click();
await page.keyboard.type('700000');
assert.deepEqual([await payIn('Аня').inputValue(), await payIn('Аня').getAttribute('data-auto')], ['700 000', null]);
await page.fill('input[data-p="Борис"]', '200000');
await wrong(/^Суммы плательщиков дают 900 000 из 1 000 000$/, 'суммы плательщиков не сходятся');
await page.fill('input[data-p="Борис"]', '400000');
await wrong(/^Суммы плательщиков больше расхода: 1 100 000 из 1 000 000$/, 'больше расхода');
await page.fill('input[data-p="Аня"]', '699999,5');
await wrong(/^Платил Аня: сумма в VND — без дробной части$/, 'точность суммы плательщика');
await page.fill('input[data-p="Аня"]', '700000');
await page.fill('input[data-p="Борис"]', '');
// плательщиков двое — каждый должен обоим пропорционально тому, кто сколько заплатил (70% и 30%); Борис должен Ане разницу
// встречных долгов: 140 000 − 60 000. Аня покрыла свою часть сама — зачёркнута
assert.equal(flat([await calc()])[0], 'Аня 200 000 VND Борис → Аня 80 000 VND Вера → Аня 140 000 VND Вера → Борис 60 000 VND Глеб → Аня 140 000 VND ' +
  'Глеб → Борис 60 000 VND Дина → Аня 140 000 VND Дина → Борис 60 000 VND');
if (OUT) await shot('15-payers');
await save.click();
await toast(/Расход #1 записан/);
await tab('balance');
const sums = await page.locator('[data-act=peer] .sum').allInnerTexts();
assert.deepEqual(sums, ['+500 000 VND', '+100 000 VND', '-200 000 VND', '-200 000 VND', '-200 000 VND'], 'плательщики в плюсе на свои суммы минус свою долю');
assert.equal(sums.reduce((a, s) => a + num(s), 0), 0, 'сумма балансов — 0');
await expHist();
assert.equal(await page.locator('[data-act=hist] ~ .card .pays .ava + .ava').count(), 1, 'платили двое — два кружка');
// поровну: оба без сумм, в истории — просто имена
await tab('expense');
await what.fill('Вода');
await amount.fill('30000');
await pay('Борис');
await save.click();
await toast(/Расход #2 записан/);
await expHist();
assert.equal(await item('Вода').locator('.pays .ava').count(), 2);

/* ---------- кто смотрит: ?as=, ?empty, ссылка startapp ---------- */

// Глеб тоже не вписал свою часть «Рыбного ресторана»: карточка — во вкладке «Расход», в форме — что ждут ещё Аню; в «Балансе» ни строки, ни карточки
if (OUT) await page.emulateMedia({ colorScheme: 'dark' });
await open('?as=4&tgWebAppStartParam=1-balance');
assert.doesNotMatch(await main(), /ждём сумму/);
assert.equal(await banner().count(), 0, 'в «Балансе» карточки нет');
await tab('expense');
assert.equal(flat([await banner().innerText()])[0], 'Рыбный ресторан 2 400 000 VND');
if (OUT) await shot('18-dark-banner-expense');
await page.click('[data-act=fill]');
assert.deepEqual(await fields(), [['Борис', '900 000', false], ['Аня', '', false], ['Глеб', '', false], ['Дина', '500 000', false], ['Осталось', '1 000 000', true]], 'у Глеба: Аня ещё не вписала — пусто');
if (OUT) await shot('19-dark-fill');
await expHist();
assert.equal(await item('Рыбный ресторан').locator('.pays i').getAttribute('aria-label'), 'Ждём суммы', 'экран траты закрылся; Глеб не вписал — карандаш, часов нет');
if (OUT) { await shot('20-dark-history'); await page.emulateMedia({ colorScheme: 'light' }); }

// t.me/<бот>?startapp=2-balance — вторая поездка, сразу баланс
await open('?tgWebAppStartParam=2-balance');
assert.equal(await page.locator('nav .on').getAttribute('data-v'), 'balance');
assert.equal(await page.locator('.head .title').innerText(), 'Вторая поездка');
// пустой start_param — идущая поездка
await open('?tgWebAppStartParam=');
assert.equal(await page.locator('.head .title').innerText(), 'Тестовая поездка');
await open('?as=2&tgWebAppStartParam=1-expense');
assert.deepEqual(await page.locator('.chip.on[data-act=pay]').allInnerTexts(), ['Борис'], '?as=2 — платил сразу Борис');
await tab('balance');
assert.doesNotMatch(await main(), / · я/);
assert.deepEqual([await gives(), await page.locator('h3:text-is("Отдать") + .card').innerText()], [[], 'Ты никому не должен'], 'Борису должны все, сам он никому');
await open('?as=3');
await leave();
assert.deepEqual(await trips(), ['Тестовая поездка'], 'у Веры одна поездка');
// Дина вписана заранее @ником без Telegram ID: открыла приложение — это она, а не новый участник
await open('?as=5&tgWebAppStartParam=1-expense');
assert.deepEqual(await page.locator('.chip.on[data-act=pay]').allInnerTexts(), ['Дина']);
assert.equal(await page.locator('[data-act=on]').count(), 5);
await tab('balance');
assert.ok(flat(await owe('Отдать')).includes('Аня -320 000 VND ✓'), 'должник видит долг и ✓');
// долг только в одну сторону: «Всего» повторило бы сумму строки
await pair('Дина→Аня').locator('.grow').click();
assert.deepEqual(await table('Дина→Аня'), ['За что | Дина | Аня', 'Ужин в порту | 320 000 minus | ']);
// чужой: поездок нет — понятный экран, а не ошибка; по чужой ссылке — нет доступа и путь к своим поездкам
await open('?as=9');
assert.match(await main(), /Поездок пока нет\. Попроси, чтобы тебя добавили в поездку/);
assert.equal(await page.locator('[data-act=newTrip]').count(), 0, 'создавать может только участник');
assert.equal(await page.locator('nav').isHidden(), true);
if (OUT) await shot('16-no-trips');
// самая первая поездка: ＋ можно не заметить — большая кнопка
await open('?as=1');
await page.evaluate(() => { const f = MockApi; window.MockApi = async q => { const r = await f(q); if (q.action === 'home') r.result.trips = []; return r; }; });
await tab('trips');
await btn('Создать поездку').waitFor();
assert.equal(await page.locator('.tool[data-act=newTrip]').count(), 0, 'кнопка одна');
if (OUT) await shot('16a-first-trip');
await open('?as=9&tgWebAppStartParam=1');
assert.match(await main(), /Нет доступа к поездке\s+Попроси, чтобы тебя добавили в поездку/);
assert.equal(await page.locator('nav').isHidden(), true);
await btn('Мои поездки').click();
await page.locator('text=Поездок пока нет').waitFor();
await open('?empty&tgWebAppStartParam=1');
assert.match(await main(), /4 день из 14/, 'ссылка без экрана — главная');
await tab('plan');
assert.match(await main(), /в плане пусто/);
await tab('expense');
assert.equal(await page.locator('[data-act=hist]').count(), 0, 'расходов нет — нет и «Истории расходов»');
await tab('balance');
assert.match(await main(), /Ты в расчёте со всеми/);

/* ---------- 🗑: поездка и человек компании — в «Корзину» и обратно, участник — из поездки (в расходах и балансе остаётся) ---------- */

await open('');
await leave();
// «Корзина» — под компанией, свёрнута; в ней завершённая поездка
const bin = page.locator('[data-act=bin]'), live = () => page.locator('.trip:not(.off) .title').allInnerTexts(), binned = () => page.locator('.trip.off .title').allInnerTexts();
const company = () => page.locator('.crowd:not(.gone) [data-act=one] .nm').allInnerTexts();
assert.deepEqual([await bin.innerText(), await binned()], ['Корзина', []]);
await bin.click();
assert.deepEqual([await bin.innerText(), await binned()], ['Скрыть корзину', ['Прошлая поездка']]);
// поездка: 🗑 на её экране — с вопросом; «Нет» — ничего, «Да» — «Поездки»: в списке её нет, она в корзине
await page.click('[data-act=aboutTrip][data-v="2"]');
await page.locator('[data-act=delTrip]').waitFor();
assert.deepEqual(await tools(), ['Изменить', 'Удалить']);
const asked0 = dialogs.length;
no = 1;
await page.click('[data-act=delTrip]');
assert.deepEqual([dialogs.slice(asked0), await page.locator('h2').innerText()], [['Удалить поездку?\nОна пропадёт у всех участников, её можно восстановить.'], 'Вторая поездка']);
await page.click('[data-act=delTrip]');
await page.locator('.trip.off', { hasText: 'Вторая поездка' }).waitFor();
assert.deepEqual([await live(), await binned(), await page.locator('nav .on').getAttribute('data-v')], [['Тестовая поездка'], ['Вторая поездка', 'Прошлая поездка'], 'trips']);
if (OUT) await shot('21-bin');
// из корзины — её экран: ↩ и карандаш; правка её не возвращает, ↩ — с вопросом, экран тот же, в шапке снова 🗑
await page.click('.trip.off[data-v="2"]');
await page.locator('[data-act=undelTrip]').waitFor();
assert.deepEqual(await tools(), ['Восстановить', 'Изменить']);
if (OUT) await shot('22-bin-trip');
await page.click('[data-act=editTrip]');
await save.click();
await toast(/^Поездка сохранена$/);
assert.deepEqual(await tools(), ['Восстановить', 'Изменить']);
await page.click('[data-act=undelTrip]');
await page.locator('[data-act=delTrip]').waitFor();
assert.deepEqual([dialogs.at(-1), await tools()], ['Восстановить поездку?\nОна снова появится у всех участников.', ['Изменить', 'Удалить']]);
await page.click('[data-act=back]');
await page.locator('.trip:not(.off)[data-v="2"]').waitFor();
assert.deepEqual([await live(), await binned()], [['Тестовая поездка', 'Вторая поездка'], ['Прошлая поездка']]);
// человек компании: 🗑 на его странице — в компании его нет, в корзине — бледный; там его страница с ↩ и карандашом. У себя 🗑 нет
await page.locator('[data-act=one]', { hasText: 'Аня' }).click();
assert.deepEqual(await tools(), ['Изменить']);
await page.click('[data-act=back]');
await page.locator('[data-act=one]', { hasText: 'Вера' }).click();
await page.click('[data-act=delMan]');
await page.locator('.gone [data-act=one]', { hasText: 'Вера' }).waitFor();
assert.deepEqual([dialogs.at(-1), await company()], ['Удалить из компании?\nВера останется в поездках, где уже есть. Восстановить можно в корзине.', ['Аня · я', 'Борис', 'Глеб', 'Дина', 'Ева']]);
if (OUT) await shot('23-bin-man');
await page.click('.gone [data-act=one]');
assert.deepEqual(await tools(), ['Восстановить', 'Изменить']);
if (OUT) await shot('24-bin-man-page');
await page.click('[data-act=undelMan]');
await page.locator('[data-act=delMan]').waitFor();
assert.deepEqual([dialogs.at(-1), await tools()], ['Вернуть в компанию?\nВера снова будет в компании.', ['Изменить', 'Удалить']]);
await page.click('[data-act=back]');
await page.locator('.crowd [data-act=one]', { hasText: 'Вера' }).waitFor();
assert.equal(await page.locator('.gone').count(), 0);

// участник: 🗑 на странице из «Кто едет» — его нет в «Кто едет» и в выборе для нового расхода; в «Балансе» он есть, суммы — те же
await tab('');
await main1();
await tab('balance');
const peers = () => page.locator('[data-act=peer]').allInnerTexts(), owed = await peers();
await tab('');
await page.locator('.crowd [data-act=who]', { hasText: 'Борис' }).click();
await page.click('[data-act=leave]');
await page.locator('.crowd [data-act=who]', { hasText: 'Борис' }).waitFor({ state: 'detached' });
assert.equal(dialogs.at(-1), 'Удалить из поездки?\nБорис останется в расходах и балансе. Вернуть можно в правке поездки.');
await tab('expense');
assert.deepEqual(await page.locator('[data-act=on]').allInnerTexts(), ['Аня', 'Вера', 'Глеб', 'Дина'], 'в новый расход его не выбрать');
await tab('balance');
assert.deepEqual(await peers(), owed.filter(x => !/Борис/.test(x)).concat(owed.filter(x => /Борис/.test(x))), 'убранный — последним');
// старый расход с ним правится: в форме он остаётся
await expHist();
await item('Отель, две ночи').click();
await page.click('[data-act=edit]');
assert.deepEqual([await page.locator('.chip.on[data-act=pay]').allInnerTexts(), await page.locator('.chip.on[data-act=on]').allInnerTexts()], [['Борис'], ['Аня', 'Вера', 'Глеб', 'Борис']]);
await save.click();
await toast(/^Расход #2 сохранён$/);
// вернуть — правкой поездки: он снова в «Из компании»
await leave();
await page.click('[data-act=aboutTrip][data-v="1"]');
await page.click('[data-act=editTrip]');
await page.locator('[data-act=pick]', { hasText: 'Борис' }).click();
await save.click();
await toast(/^Поездка сохранена$/);
assert.deepEqual((await page.locator('.crowd .nm').allInnerTexts()).sort(), ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина']);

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
assert.deepEqual(bodies().at(-1), { action: 'load', v: 12, trip: '', initData: '' }, 'без ссылки на поездку — поездку выберет сервер');

// busy: повтор через 1 и 2 секунды, пока не дождались очереди
await open('');
const LOAD = (await page.evaluate(() => MockApi({ action: 'load', v: 12, trip: '1' }))).result;
const HOME = (await page.evaluate(() => MockApi({ action: 'home', v: 12 }))).result;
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
  shares: ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина'].map(name => ({ name })), note: '' });
assert.deepEqual([bodies()[0].action, bodies()[0].kind, bodies()[0].trip], ['save', 'expense', '1']);
// запись при busy повторяется: сервер ничего не записал
seen.length = 0;
replies = [BUSY];
reply = { ok: true, result: Object.assign({ id: 42 }, LOAD) };
await p2.click('#save');
await toast(/Расход #42 записан/, p2);
assert.equal(posts(), 2);
reply = { ok: true, result: LOAD };
// своя сумма вместо «?» — отдельное действие fillShare: только ID расхода и сумма, остальные поля расхода не уходят
seen.length = 0;
await p2.click('[data-act=fill]');
await p2.fill('input[data-w="Аня"]', '400000');
await p2.click('#save');
await toast(/^Сумма записана$/, p2);
assert.deepEqual(bodies().map(b => [b.action, b.trip, b.id, b.amount]), [['fillShare', '1', 7, 400000]]);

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
await p2.reload();
await p2.evaluate(() => document.querySelector('nav [data-v=balance]').click());
const stale = await p2.locator('body.stale [data-act=paid]').evaluateAll(b => b.map(x => x.disabled));
assert.ok(stale.length && stale.every(Boolean), '✓ ждёт свежие данные');
await p2.locator('body:not(.stale)').waitFor();
await p2.evaluate(() => document.querySelector('nav [data-v=expense]').click());
wait = 0;

// опрос не ушёл: событие сохранено, предупреждение — красным
seen.length = 0;
reply = { ok: true, result: Object.assign({ id: 9, warning: 'Опрос не отправлен: Telegram его не принял, попробуй сохранить ещё раз' }, LOAD,
  { plan: [{ ...LOAD.plan[1], date: LOAD.today, tag: ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина'], going: ['Ева', 'Жора', 'Аня'], notGoing: ['Глеб'] }] }) };
await p2.evaluate(() => document.activeElement.blur()); // пока печатают, меню спрятано
await p2.click('nav [data-v=plan]');
await p2.click('[data-act=newEv]');
await p2.fill('[data-e=what]', 'Пикник');
await p2.check('[data-e=poll]');
await p2.click('[data-act=tagAll]');
await p2.click('#save');
await toast(/^Событие записано\. Опрос не отправлен: Telegram его не принял, попробуй сохранить ещё раз$/, p2);
assert.deepEqual([bodies()[0].action, bodies()[0].trip, bodies()[0].data], ['savePlan', '1',
  { date: LOAD.today, time: '', what: 'Пикник', where: '', link: '', tag: ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина'], poll: true, note: '' }], '«Все» — имена, сервер их понимает');
assert.equal(await p2.locator('#toast.err').count(), 1);
// «Участники» и «Идут» без повторов и без «Не идут»; больше пяти — четыре кружка и сколько ещё
assert.equal(await p2.locator('.item .faces').getAttribute('aria-label'), 'Аня, Борис, Вера, Дина, Ева, Жора');
assert.equal(flat([await p2.locator('.item .faces').innerText()])[0], 'В Д +2');
if (OUT) await shot('02b-plan-six', p2);
reply = { ok: true, result: LOAD };

// без ссылки: пока сервер выбирает поездку — на экране та, что была на «Главной» в прошлый раз
seen.length = 0;
wait = 2500;
await p2.goto(API);
assert.equal(await p2.locator('body.stale .days').count(), 1, 'поездка из памяти телефона — сразу');
await p2.locator('body:not(.stale)').waitFor();
assert.deepEqual(bodies().map(b => [b.action, b.trip]), [['load', '']]);
// «Поездки»: свежий список с сервера, в следующий раз — сразу из памяти телефона, пока идёт свежий
wait = 0;
reply = { ok: true, result: HOME };
await p2.click('nav [data-v=trips]');
await p2.locator('body:not(.stale) .trip').first().waitFor();
reply = { ok: true, result: LOAD };
await p2.reload();
await p2.locator('body:not(.stale) .days').waitFor();
reply = { ok: true, result: HOME };
wait = 2500;
await p2.click('nav [data-v=trips]');
assert.equal(await p2.locator('body.stale .trip').count(), 2, 'список поездок — сразу');
await p2.locator('body:not(.stale)').waitFor();
wait = 0;
// вход в поездку из памяти телефона и «назад» — снова список
// основная валюта — рубль: курс донга — сколько донгов за рубль, иначе вышло бы «1 VND = 0 RUB». Валюта одна — курсов нет
// в конвертере пара прежняя (VND → USD): она есть и здесь
for (const [curs, want] of [[['RUB', 'USD', 'VND'], ['1 USD = 25 000 VND']], [['RUB'], []]]) {
  reply = { ok: true, result: { ...LOAD, trip: { ...LOAD.trip, curs }, rates: { RUB: 1, USD: 78.125, VND: 0.003125 }, cbrDay: '2026-12-16', ownRates: ['USD'] } };
  await p2.click('nav [data-v=""]');
  await p2.locator('.days').waitFor();
  await p2.locator('body:not(.stale)').waitFor();
  assert.deepEqual(await p2.locator('.conv .rate').allInnerTexts(), want);
  assert.deepEqual([await p2.locator('h3:text-is("Курс ЦБ РФ на 16.12.2026 · свой: USD")').count(), await p2.locator('.conv').count()], want.length ? [1, 1] : [0, 0]);
  reply = { ok: true, result: HOME };
  await p2.click('nav [data-v=trips]');
  await p2.locator('body:not(.stale) .trip').first().waitFor();
}
reply = { ok: true, result: LOAD };
await p2.click('nav [data-v=""]');
await p2.locator('.days').waitFor();
reply = { ok: true, result: HOME };
await p2.click('nav [data-v=trips]');
await p2.locator('.trip').first().waitFor();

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
