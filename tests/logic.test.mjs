// node tests/logic.test.mjs — доли, баланс, долги по парам, курсы, время и тексты из apps-script/Logic.js
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const L = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../apps-script/Logic.js', import.meta.url), 'utf8'), L);
// объекты из vm — с чужим Object.prototype, deepEqual сравнивает их только после копии
const J = o => JSON.parse(JSON.stringify(o));
const NAMES = ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина'];
const CURS = ['VND', 'USD', 'RUB'];
const RATES = { VND: 1, USD: 25400, RUB: 310.5 };
// сумма частей в мелких единицах валюты — должна ровно совпасть с расходом
const units = (parts, cur) => Object.values(parts).reduce((s, p) => s + Math.round(p * 10 ** L.decimals_(cur)), 0);
const split = (amount, text, cur) => J(L.splitExpense_(amount, L.parseShares_(text), cur));
const exp = (row, amount, cur, payer, shares, status = 'Активна') => ({ id: row - 1, row, amount, cur, rate: RATES[cur], payer, shares, status });
const ret = (row, from, to, amount, cur) => ({ id: row - 1, row, from, to, amount, cur, rate: RATES[cur], status: 'Активна' });

// доли: разбор и обратно
const S = 'Аня: 500 000; Борис: 20%; Вера';
assert.deepEqual(J(L.parseShares_(S)), [{ name: 'Аня', amount: 500000 }, { name: 'Борис', pct: 20 }, { name: 'Вера' }]);
for (const s of [S, 'Глеб: 12,5; Дина: 33,33%; Аня', 'Аня; Борис; Вера; Глеб; Дина']) assert.equal(L.sharesText_(L.parseShares_(s)), s);
assert.deepEqual(J(L.parseShares_(' аня :500 000;Борис: 20 % ;')), [{ name: 'аня', amount: 500000 }, { name: 'Борис', pct: 20 }], 'пробелы и лишняя «;» не мешают');
assert.deepEqual(J(L.parseShares_('Аня: 1 500')), [{ name: 'Аня', amount: 1500 }], 'неразрывный пробел из таблицы');
for (const bad of ['Аня: много', 'Аня: 1: 2', ': 500']) assert.equal(L.parseShares_(bad), null, bad);

// три способа деления; остаток не теряется и не появляется
const all = split(1000001, 'Аня; Борис; Вера; Глеб; Дина', 'VND');
assert.deepEqual(all, { parts: { Аня: 200001, Борис: 200000, Вера: 200000, Глеб: 200000, Дина: 200000 } }, 'поровну на всех, лишний донг — первому');
assert.equal(units(all.parts, 'VND'), 1000001);
const some = split(100, 'Аня; Борис; Вера', 'USD');
assert.deepEqual(some, { parts: { Аня: 33.34, Борис: 33.33, Вера: 33.33 } }, 'поровну на некоторых, центы');
assert.equal(units(some.parts, 'USD'), 10000);
const own = split(1000000, 'Аня: 500 000; Борис: 10%; Вера; Глеб; Дина', 'VND');
assert.deepEqual(own, { parts: { Аня: 500000, Борис: 100000, Вера: 133334, Глеб: 133333, Дина: 133333 } }, 'сумма, процент и остаток поровну');
assert.equal(units(own.parts, 'VND'), 1000000);
assert.deepEqual(split(101, 'Аня: 50%; Борис: 50%', 'VND'), { parts: { Аня: 51, Борис: 50 } }, 'проценты на нечётную сумму');
assert.deepEqual(split(10, 'Аня: 33,3%; Борис: 33,3%; Вера: 33,4%', 'USD'), { parts: { Аня: 3.33, Борис: 3.33, Вера: 3.34 } });
assert.deepEqual(split(1000000, 'Аня: 600 000; Борис: 400 000', 'VND'), { parts: { Аня: 600000, Борис: 400000 } }, 'свои доли у всех дают весь расход');
assert.deepEqual(split(100, 'Аня: 100%; Борис', 'USD'), { parts: { Аня: 100, Борис: 0 } }, 'доли ровно равны расходу — остальным 0');
for (let a = 10; a <= 3000; a += 37) for (const cur of ['VND', 'USD']) {
  const r = split(a + 0.37, 'Аня: 1; Борис: 7%; Вера; Глеб; Дина', cur);
  assert.equal(units(r.parts, cur), Math.round((a + 0.37) * 10 ** L.decimals_(cur)), a + ' ' + cur);
}

// каждая ошибка формы
const err = (amount, text, cur = 'VND') => split(amount, text, cur).error;
assert.equal(J(L.splitExpense_(100, [], 'VND')).error, 'Отметь хотя бы одного участника');
assert.equal(err(0, 'Аня'), 'Сумма должна быть больше нуля');
assert.equal(err(100, 'Аня: 0; Борис'), 'Аня: сумма должна быть больше нуля');
assert.equal(err(100, 'Аня: -5; Борис'), 'Аня: сумма должна быть больше нуля');
assert.equal(err(100, 'Аня: 0%; Борис'), 'Аня: процент — больше 0 и не больше 100');
assert.equal(err(100, 'Аня: 150%; Борис'), 'Аня: процент — больше 0 и не больше 100');
assert.equal(err(1000000, 'Аня: 600 000; Борис: 50%; Вера'), 'Доли больше расхода: 1 100 000 из 1 000 000');
assert.equal(err(1000000, 'Аня: 600 000; Борис: 300 000'), 'Доли дают 900 000 из 1 000 000');
assert.equal(err(100, 'Аня; аня'), 'аня указан дважды');

// баланс: основная валюта по курсу строки, отменённые не считаются, непонятные — в problems
const expenses = [
  exp(2, 900000, 'VND', 'Аня', 'Аня; Борис; Вера'),
  exp(3, 30, 'USD', 'борис', 'Борис: 10; Глеб: 50%; Дина'),
  exp(4, 'мусор', 'VND', 'Ева', 'что-то', 'отменена'),
  exp(5, 100000, 'VND', 'Аня', 'Аня; Ева'),
  exp(6, 100000, 'VND', 'Аня', 'Аня: много'),
  exp(7, 100000, 'XYZ', 'Аня', 'Аня'),
  exp(8, 100000, 'VND', 'Аня', 'Аня', 'удалена'),
];
const b = J(L.balances_(expenses, [], NAMES));
assert.deepEqual(b.balances, { Аня: 600000, Борис: 208000, Вера: -300000, Глеб: -381000, Дина: -127000 });
assert.deepEqual(b.paid, { Аня: 900000, Борис: 762000, Вера: 0, Глеб: 0, Дина: 0 });
assert.deepEqual(b.spent, { Аня: 300000, Борис: 554000, Вера: 300000, Глеб: 381000, Дина: 127000 });
assert.deepEqual(b.problems, [
  'Расходы, строка 5: «Ева» нет в «Участниках»',
  'Расходы, строка 6: не понял доли «Аня: много»',
  'Расходы, строка 7: нет курса',
  'Расходы, строка 8: статус не «Активна» и не «Отменена»',
]);
assert.deepEqual(J(L.balances_([], [ret(2, 'Ева', 'Аня', 1, 'VND')], NAMES)).problems, ['Возвраты, строка 2: «Ева» нет в «Участниках»']);

// сумма балансов 0; долги по парам дают те же итоги, что balances_
const sum = o => Object.values(o).reduce((s, x) => s + x, 0);
const pd = (e, r = []) => L.pairDebts_(e, r, NAMES, RATES, CURS);
const settles = (e, r) => {
  const b = J(L.balances_(e, r, NAMES)).balances, pairs = pd(e, r);
  assert.ok(pairs.some(t => t.amount), 'есть долги');
  for (const t of pairs) { b[t.from] += t.amount; b[t.to] -= t.amount; }
  for (const n of NAMES) assert.ok(Math.abs(b[n]) < 0.005 * 25400, n + ' остался должен');
};
const many = [
  exp(2, 1234567, 'VND', 'Аня', 'Аня; Борис; Вера; Глеб; Дина'),
  exp(3, 87.65, 'USD', 'Вера', 'Аня: 10; Борис: 25%; Глеб; Дина'),
  exp(4, 4321.5, 'RUB', 'Глеб', 'Вера; Глеб; Дина'),
  exp(5, 333333, 'VND', 'Дина', 'Аня; Борис'),
];
const mb = J(L.balances_(many, [ret(6, 'Борис', 'Аня', 20, 'USD')], NAMES));
assert.deepEqual(mb.problems, []);
assert.ok(Math.abs(sum(mb.balances)) < 1e-6, 'сумма балансов 0');
settles(many, [ret(6, 'Борис', 'Аня', 20, 'USD')]);

// знак возврата: после возврата на весь долг баланс 0
const dinner = [exp(2, 900000, 'VND', 'Аня', 'Аня; Борис; Вера')];
const back = J(L.balances_(dinner, [ret(2, 'Борис', 'Аня', 300000, 'VND')], NAMES)).balances;
assert.deepEqual(back, { Аня: 300000, Борис: 0, Вера: -300000, Глеб: 0, Дина: 0 });
assert.deepEqual(J(pd(dinner, [ret(2, 'Борис', 'Аня', 300000, 'VND')]).map(t => [t.from, t.to, t.amount])), [['Вера', 'Аня', 300000], ['Аня', 'Борис', 0]]);

// возврат рублями по подставленной сумме закрывает долг в донгах
const rub = L.convert_(300000, 'RUB', RATES);
assert.equal(rub, 966.18);
const closed = J(L.balances_(dinner, [ret(2, 'Борис', 'Аня', 300000, 'VND'), ret(3, 'Вера', 'Аня', rub, 'RUB')], NAMES)).balances;
assert.ok(Math.abs(closed.Вера) < 2, 'остаток — меньше рубля в донгах: ' + closed.Вера);
assert.deepEqual(J(pd(dinner, [ret(2, 'Борис', 'Аня', 300000, 'VND'), ret(3, 'Вера', 'Аня', rub, 'RUB')]).map(t => t.amount)), [0, 0], 'меньше eps — в расчёте');
assert.equal(L.convert_(300000, 'USD', RATES), 11.81);
assert.equal(L.convert_(300000, 'VND', RATES), 300000);
assert.equal(L.roundCur_(1234.5, 'VND'), 1235);
assert.equal(L.roundCur_(12.3456, 'USD'), 12.35);

// курсы ЦБ: XML (донг за 10 000, запятая) и JSON зеркала; рубль — 1
const XML = `<?xml version="1.0" encoding="windows-1251"?>
<ValCurs Date="12.12.2026" name="Foreign Currency Market">
<Valute ID="R01235"><NumCode>840</NumCode><CharCode>USD</CharCode><Nominal>1</Nominal><Name>Доллар США</Name><Value>80,0000</Value><VunitRate>80</VunitRate></Valute>
<Valute ID="R01150"><NumCode>704</NumCode><CharCode>VND</CharCode><Nominal>10000</Nominal><Name>Донгов</Name><Value>31,5000</Value><VunitRate>0,00315</VunitRate></Valute>
</ValCurs>`;
assert.deepEqual(J(L.cbrXml_(XML)), { USD: 80, VND: 0.00315 });
assert.deepEqual(J(L.cbrXml_('<html>Access denied</html>')), {});
const JSON_ = { Date: '2026-12-12T11:30:00+03:00', Valute: { USD: { CharCode: 'USD', Nominal: 1, Value: 80.1 }, VND: { CharCode: 'VND', Nominal: 10000, Value: 31.6 } } };
assert.deepEqual(J(L.cbrJson_(JSON_)), { USD: 80.1, VND: 0.00316 });
const main = J(L.mainRates_(L.cbrXml_(XML), CURS));
assert.deepEqual(Object.keys(main), CURS);
assert.equal(main.VND, 1);
assert.equal(L.round_(main.USD, 2), 25396.83);
assert.equal(L.round_(main.RUB, 2), 317.46);
assert.deepEqual(J(L.mainRates_({ USD: 80 }, ['RUB', 'USD', 'THB'])), { RUB: 1, USD: 80 }, 'без курса ЦБ валюты нет');

// время из таблицы
for (const [v, m] of [[0.333, 480], ['8:00', 480], ['08:30', 510], [' 14.05 ', 845], [0.75, 1080], [46003.5, 720]]) assert.equal(L.minutes_(v), m, String(v));
for (const v of ['25:00', '8:60', '', null, 'утром']) assert.equal(L.minutes_(v), null, String(v));
for (const [v, s] of [[0.375, '9:00'], ['08:05', '8:05'], [0.75, '18:00'], [0, '0:00'], ['', ''], ['утром', 'утром']]) assert.equal(L.hhmm_(v), s, String(v));

// упоминания и текст долгов
assert.equal(L.mention_({ name: 'Аня <&>', id: 1 }), '<a href="tg://user?id=1">Аня &lt;&amp;&gt;</a>');
assert.equal(L.mention_({ name: 'Борис', id: 2, nick: '@Boris_B' }), '@boris_b');
assert.equal(L.mention_({ name: 'Вера & Ко' }), 'Вера &amp; Ко');
const people = [{ name: 'Аня', id: 1 }, { name: 'Борис', id: 2, nick: 'boris' }, { name: 'Вера', id: 3 }];
const tr = [{ from: 'Борис', to: 'Аня', amount: 300000 }, { from: 'Вера', to: 'Аня', amount: 150000 }];
assert.equal(L.debtText_(tr, people, 'VND', RATES, true),
  'Кто кому переводит:\n\n@boris → Аня: 300 000 VND\n\n<a href="tg://user?id=3">Вера</a> → Аня: 150 000 VND');
assert.equal(L.debtText_(tr, people, 'USD', RATES, false), 'Кто кому переводит:\n\nБорис → Аня: 11,81 USD\n\nВера → Аня: 5,91 USD');
// строки одного должника — блоком, блоки — через пустую строку, по первому появлению должника
assert.equal(L.debtText_([{ from: 'Борис', to: 'Аня', amount: 3 }, { from: 'Вера', to: 'Аня', amount: 2 }, { from: 'Борис', to: 'Вера', amount: 1 }], people, 'VND', RATES, false),
  'Кто кому переводит:\n\nБорис → Аня: 3 VND\nБорис → Вера: 1 VND\n\nВера → Аня: 2 VND');
assert.equal(L.debtText_([], people, 'VND', RATES, true), 'Все в расчёте');
assert.equal(L.planText_([{ what: 'Сим-карта', where: ' ', link: '', time: '' }, { what: 'Обед', where: 'Кафе <А>', link: 'https://example.com', time: 0.5 }], '2026-12-20'),
  'План на 20.12.2026:\nСим-карта\n12:00 — Обед, Кафе <А>, https://example.com');

// несколько плательщиков: «Платил» — как «Доли»; поровну, суммами, процентом, имя без учёта регистра
{
  const pb = J(L.balances_([
    exp(2, 900000, 'VND', 'Аня; борис', 'Аня; Борис; Вера'),
    exp(3, 30, 'USD', 'Вера: 20; Глеб', 'Глеб; Дина'),
    exp(4, 100001, 'VND', 'Дина; Аня', 'Вера'),
  ], [], NAMES));
  assert.deepEqual(pb.problems, []);
  assert.deepEqual(pb.paid, { Аня: 450000 + 50000, Борис: 450000, Вера: 508000, Глеб: 254000, Дина: 50001 }, 'лишний донг — первому плательщику');
  assert.deepEqual(pb.spent, { Аня: 300000, Борис: 300000, Вера: 300000 + 100001, Глеб: 381000, Дина: 381000 });
  assert.ok(Math.abs(sum(pb.balances)) < 1e-6, 'сумма балансов 0');
  settles([exp(2, 900000, 'VND', 'Аня; борис', 'Аня; Борис; Вера'), exp(3, 30, 'USD', 'Вера: 20; Глеб', 'Глеб; Дина'), exp(4, 100001, 'VND', 'Дина; Аня', 'Вера')], []);
  // непонятный «Платил» — в problems, строка не считается
  assert.deepEqual(J(L.balances_([
    exp(2, 900000, 'VND', 'Аня: 600 000; Борис: 200 000', 'Аня'),
    exp(3, 900000, 'VND', 'Аня: 1 000 000; Борис', 'Аня'),
    exp(4, 900000, 'VND', 'Аня; Ева', 'Аня'),
    exp(5, 900000, 'VND', 'Аня: много', 'Аня'),
    exp(6, 900000, 'VND', '', 'Аня'),
  ], [], NAMES)), { balances: { Аня: 0, Борис: 0, Вера: 0, Глеб: 0, Дина: 0 }, paid: { Аня: 0, Борис: 0, Вера: 0, Глеб: 0, Дина: 0 },
    spent: { Аня: 0, Борис: 0, Вера: 0, Глеб: 0, Дина: 0 }, problems: [
      'Расходы, строка 2: Суммы плательщиков дают 800 000 из 900 000',
      'Расходы, строка 3: Суммы плательщиков больше расхода: 1 000 000 из 900 000',
      'Расходы, строка 4: «Ева» нет в «Участниках»',
      'Расходы, строка 5: не понял «Платил» «Аня: много»',
      'Расходы, строка 6: не понял «Платил» «»',
    ] });
  assert.equal(J(L.splitExpense_(100, [{ name: 'Аня', amount: 50 }], 'USD')).error, 'Доли дают 50 из 100', 'без what — как раньше');
}

// «Имя: ?» — впишет сам: пока его часть — поровну из остатка, как у имени без числа; старые доли читаются как раньше
{
  const W = 'Аня: 300 000; Борис: ?; Вера: ?';
  assert.deepEqual(J(L.parseShares_(W)), [{ name: 'Аня', amount: 300000 }, { name: 'Борис', wait: true }, { name: 'Вера', wait: true }]);
  assert.equal(L.sharesText_(L.parseShares_(W)), W);
  assert.deepEqual(J(L.parseShares_('Аня:?')), [{ name: 'Аня', wait: true }]);
  assert.equal(L.parseShares_('Аня: ??'), null);
  assert.deepEqual(split(1000001, W, 'VND'), split(1000001, 'Аня: 300 000; Борис; Вера', 'VND'));
  assert.deepEqual(J(L.balances_([exp(2, 900000, 'VND', 'Аня', W)], [], NAMES)).spent, { Аня: 300000, Борис: 300000, Вера: 300000, Глеб: 0, Дина: 0 });
  // ждать нечего: один без суммы (его часть — весь остаток) или остатка нет — просто имя
  const nw = (amount, text) => L.sharesText_(L.normWait_(L.parseShares_(text), amount, 'VND'));
  assert.equal(nw(900000, W), W);
  assert.equal(nw(900000, 'Аня: 300 000; Борис: ?'), 'Аня: 300 000; Борис');
  assert.equal(nw(900000, 'Аня; Борис: ?'), 'Аня; Борис: ?', 'с ним делит остаток ещё кто-то — ждём');
  assert.equal(nw(300000, W), 'Аня: 300 000; Борис; Вера', 'остаток 0');
  assert.equal(nw(200000, W), W, 'доли больше расхода — ошибку покажет splitExpense_');
}

// долги по парам: в расходе p должен плательщику q часть_p × заплатил_q / сумма; пункты пары по дате с текущим итогом —
// до последнего нуля закрыты (open), сменился знак — закрыты и прежние; пункты после последнего нуля (fresh) дают итог пары
{
  const day = (date, o) => Object.assign(o, { date });
  const pairs = (e, r) => J(pd(e, r).filter(t => t.amount).map(t => t.from + ' → ' + t.to + ' ' + Math.round(t.amount)));
  const opened = (e, r, i = 0) => J(pd(e, r)[i].items.filter(x => x.open).map(x => x.kind[0] + x.row.id));
  const fresh = (e, r) => J(pd(e, r)[0].fresh.map(x => x.kind[0] + x.row.id + ' ' + Math.round(x.amount)));
  // один плательщик: доля каждого — долг ему, своя часть — не долг; в основной валюте по курсу строки
  const one = [day('2026-12-12', exp(2, 900000, 'VND', 'Аня', 'Аня; Борис; Вера')), day('2026-12-12', exp(3, 30, 'USD', 'Борис', 'Борис; Глеб'))];
  assert.deepEqual(pairs(one, []), ['Глеб → Борис 381000', 'Борис → Аня 300000', 'Вера → Аня 300000'], 'большие долги первыми, равные — по порядку');
  assert.deepEqual(J(pd(one, [])[1].items.map(x => [x.kind, x.from, x.to, x.amount, x.open])), [['expense', 'Борис', 'Аня', 300000, true]]);
  // два плательщика: долг каждому — пропорционально тому, сколько он заплатил; встречные долги двоих в одном расходе — разностью
  assert.deepEqual(J(L.owes_({ Аня: 700000, Борис: 300000 }, { Аня: 200000, Борис: 200000, Вера: 200000, Глеб: 200000, Дина: 200000 })), [
    { from: 'Борис', to: 'Аня', amount: 80000 }, { from: 'Вера', to: 'Аня', amount: 140000 }, { from: 'Вера', to: 'Борис', amount: 60000 },
    { from: 'Глеб', to: 'Аня', amount: 140000 }, { from: 'Глеб', to: 'Борис', amount: 60000 }, { from: 'Дина', to: 'Аня', amount: 140000 },
    { from: 'Дина', to: 'Борис', amount: 60000 }]);
  assert.deepEqual(J(L.owes_({ Аня: 500, Борис: 500 }, { Аня: 500, Борис: 500 })), [], 'заплатили поровну за себя — никто никому');
  assert.deepEqual(pairs([exp(2, 1000000, 'VND', 'Аня: 700 000; Борис', 'Аня; Борис; Вера; Глеб; Дина')], []),
    ['Вера → Аня 140000', 'Глеб → Аня 140000', 'Дина → Аня 140000', 'Борис → Аня 80000', 'Вера → Борис 60000', 'Глеб → Борис 60000', 'Дина → Борис 60000']);
  // долги в обе стороны гасят друг друга; сошлись в ноль — пара в расчёте, оба пункта закрыты
  const dinner = day('2026-12-12', exp(2, 600000, 'VND', 'Аня', 'Аня; Борис')), taxi = n => day('2026-12-13', exp(3, n, 'VND', 'Борис', 'Аня; Борис'));
  assert.deepEqual(pairs([dinner, taxi(200000)], []), ['Борис → Аня 200000']);
  assert.deepEqual(opened([dinner, taxi(200000)], []), ['e1', 'e2'], 'итог не был нулём — открыто всё');
  assert.deepEqual([pairs([dinner, taxi(600000)], []), opened([dinner, taxi(600000)], []), fresh([dinner, taxi(600000)], [])], [[], [], []]);
  // подтверждённый возврат закрывает пару: закрыты и долг Бориса, и встречный долг Ани
  const r = (row, date, amount, status) => day(date, Object.assign(ret(row, 'Борис', 'Аня', amount, 'VND'), status ? { status } : {}));
  assert.deepEqual([pairs([dinner, taxi(200000)], [r(2, '2026-12-14', 200000)]), opened([dinner, taxi(200000)], [r(2, '2026-12-14', 200000)])], [[], []]);
  // часть долга — пункты открыты, итог — остаток
  assert.deepEqual([pairs([dinner], [r(2, '2026-12-14', 100000)]), opened([dinner], [r(2, '2026-12-14', 100000)])], [['Борис → Аня 200000'], ['e1', 'r1']]);
  // отдал больше долга — знак сменился: долг закрыт, но «в расчёте» не были — итог объясняют оба пункта целиком
  const over = pd([dinner], [r(2, '2026-12-14', 400000)]);
  assert.deepEqual(J([over[0].from, over[0].to, over[0].amount, over[0].items.map(x => [x.kind, x.from, x.to, x.amount, x.open])]),
    ['Аня', 'Борис', 100000, [['expense', 'Борис', 'Аня', 300000, false], ['return', 'Аня', 'Борис', 400000, true]]]);
  assert.deepEqual(fresh([dinner], [r(2, '2026-12-14', 400000)]), ['e1 300000', 'r1 400000']);
  // в один день сначала возвраты: возврат закрыл вчерашний ужин, обед того же дня — новый долг
  const lunch = day('2026-12-14', exp(4, 200000, 'VND', 'Аня', 'Аня; Борис'));
  assert.deepEqual([opened([lunch, dinner], [r(2, '2026-12-14', 300000)]), fresh([lunch, dinner], [r(2, '2026-12-14', 300000)])], [['e3'], ['e3 100000']]);
  // отменённые расход и возврат (как ни написано) не считаются и не ошибка
  for (const status of ['Отменена', 'отменена']) {
    const b = J(L.balances_([dinner], [r(2, '2026-12-14', 300000, status)], NAMES));
    assert.deepEqual([b.problems, b.balances.Борис, pairs([dinner], [r(2, '2026-12-14', 300000, status)])], [[], -300000, ['Борис → Аня 300000']], status);
  }
  // возврат в долгах сразу, подтверждать его не нужно: прежний статус «Ждёт подтверждения» — в «Не посчитано», как любой незнакомый
  assert.deepEqual(J(L.balances_([dinner], [r(2, '2026-12-14', 300000, 'Ждёт подтверждения')], NAMES)).problems, ['Возвраты, строка 2: статус не «Активна» и не «Отменена»']);
  assert.deepEqual(pairs([dinner, Object.assign(taxi(600000), { status: 'Отменена' })], []), ['Борис → Аня 300000']);
  assert.deepEqual(J(L.balances_([Object.assign(taxi(1), { status: 'Ждёт подтверждения' })], [], NAMES)).problems, ['Расходы, строка 3: статус не «Активна» и не «Отменена»'],
    'у расхода такого статуса нет');
}

console.log('logic: all tests passed');
