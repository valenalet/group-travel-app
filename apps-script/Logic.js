// Чистые функции без сервисов Google: доли, баланс, переводы, курсы, время, тексты.
// Грузят и сервер, и страница. Проверка: node tests/logic.test.mjs

function own_(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }
function norm_(s) { return String(s).toLowerCase().replace(/ё/g, 'е').trim(); }
function cap_(s) { s = String(s == null ? '' : s); return s.charAt(0).toUpperCase() + s.slice(1); }
// Значение из таблицы → вариант из списка без учёта регистра («отменена» → «Отменена»); не из списка — как есть
function canon_(value, list) { return list.find(x => norm_(x) === norm_(value)) || value; }
function pad2_(n) { return String(n).padStart(2, '0'); }
function round_(n, digits) { const k = Math.pow(10, digits); return Math.round(n * k) / k; }

function fmt_(n) {
  const r = round_(Number(n), 2);
  const [i, f] = String(Math.abs(r)).split('.');
  return (r < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (f ? ',' + f : '');
}

function shiftIso_(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dmy_(iso) { return iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4); }
// Число, как его пишут люди: «25 400,5» → 25400.5; пусто → 0; не число → NaN
function num_(v) { return Number(String(v == null ? '' : v).replace(/\s/g, '').replace(',', '.')); }

// Доли из таблицы: «Аня: 500 000; Борис: 20%; Вера; Глеб: ?» → [{name, amount}, {name, pct}, {name}, {name, wait}]; непонятный текст → null.
// «Имя: ?» — человек впишет свою сумму сам, пока его часть — как у имени без числа
function parseShares_(text) {
  const out = [];
  for (const piece of String(text == null ? '' : text).split(';')) {
    const [name, value, extra] = piece.split(':').map(s => s.trim());
    if (!name && !value) continue;
    if (!name || extra !== undefined) return null;
    if (!value) { out.push({ name }); continue; }
    if (value === '?') { out.push({ name, wait: true }); continue; }
    const n = num_(value.replace('%', ''));
    if (!isFinite(n)) return null;
    out.push(value.endsWith('%') ? { name, pct: n } : { name, amount: n });
  }
  return out;
}

function sharesText_(list) {
  return list.map(s => s.name + (s.wait ? ': ?' : s.pct ? ': ' + fmt_(s.pct) + '%' : s.amount ? ': ' + fmt_(s.amount) : '')).join('; ');
}

// Ждать суммы («Имя: ?») есть смысл, только если без суммы больше одного и остаток не 0: иначе его часть и так известна — просто имя
function normWait_(list, amount, cur) {
  const free = list.filter(s => s.amount == null && s.pct == null), parts = splitExpense_(amount, list, cur).parts;
  const keep = free.length > 1 && !(parts && free.every(s => !parts[s.name]));
  return list.map(s => (s.wait && !keep ? { name: s.name } : s));
}

function decimals_(cur) { return cur === 'VND' ? 0 : 2; }
function roundCur_(n, cur) { return round_(n, decimals_(cur)); }

// Расход по людям: своя сумма, процент, остальным (и «Имя: ?») поровну из остатка → {parts: {имя: сумма}} или {error}.
// Считаем в мелких единицах валюты (копейки, донги): сумма частей ровно равна расходу. what — кто в ошибке: доли или плательщики
function splitExpense_(amount, shares, cur, what = 'Доли') {
  const k = Math.pow(10, decimals_(cur)), total = Math.round(Number(amount) * k);
  if (!(total > 0)) return { error: 'Сумма должна быть больше нуля' };
  if (!shares.length) return { error: 'Отметь хотя бы одного участника' };
  const seen = {};
  for (const s of shares) {
    if (own_(seen, norm_(s.name))) return { error: s.name + ' указан дважды' };
    seen[norm_(s.name)] = true;
    if (s.amount != null && !(s.amount > 0)) return { error: s.name + ': сумма должна быть больше нуля' };
    if (s.pct != null && !(s.pct > 0 && s.pct <= 100)) return { error: s.name + ': процент — больше 0 и не больше 100' };
  }
  const exact = shares.map(s => s.amount != null ? Math.round(Number(s.amount) * k) : s.pct != null ? total * s.pct / 100 : null);
  const fixed = exact.reduce((a, x) => a + (x || 0), 0), free = exact.filter(x => x === null).length;
  const of = ' из ' + fmt_(total / k);
  // 1e-6 единицы — шум дробей у процентов, не деньги
  if (fixed > total + 1e-6) return { error: what + ' больше расхода: ' + fmt_(fixed / k) + of };
  if (!free && Math.abs(fixed - total) > 1e-6) return { error: what + ' дают ' + fmt_(fixed / k) + of };
  const units = exact.map(x => x === null ? (total - fixed) / free : x);
  // Всем вниз до целых единиц, недостающие единицы — по одной тем, у кого отброшено больше (поровну — первым в списке)
  const parts = units.map(Math.floor);
  const left = total - parts.reduce((a, x) => a + x, 0);
  units.map((x, i) => i).sort((a, b) => (units[b] - parts[b]) - (units[a] - parts[a])).slice(0, left).forEach(i => parts[i]++);
  const out = {};
  shares.forEach((s, i) => { out[s.name] = parts[i] / k; });
  return { parts: out };
}

// Итог каждого в основной валюте (Сумма × Курс строки): заплатил − потратил + вернул − получил. Плюс — ему должны.
// «Платил» — как «Доли»: «Аня; Борис» платили поровну. paid и spent — для экрана «Баланс».
// Строку, которую не поняли после правки руками, не считаем, а пишем в problems
function balances_(expenses, returns, names) {
  const zero = () => Object.fromEntries(names.map(n => [n, 0]));
  const balances = zero(), paid = zero(), spent = zero(), problems = [];
  const known = s => names.find(n => norm_(n) === norm_(s == null ? '' : s));
  const unknown = s => '«' + s + '» нет в «Участниках»';
  const each = (rows, tab, fn) => rows.forEach(r => {
    const st = norm_(r.status == null ? '' : r.status);
    if (st === 'отменена') return;
    const err = st !== 'активна' ? 'статус не «Активна» и не «Отменена»'
      : !(Number(r.amount) > 0) ? 'нет суммы'
      : !(Number(r.rate) > 0) ? 'нет курса'
      : fn(r, Number(r.amount) * Number(r.rate));
    if (err) problems.push(tab + ', строка ' + r.row + ': ' + err);
  });
  each(expenses, 'Расходы', e => {
    const split = (text, label, what) => {
      const list = parseShares_(text);
      if (!list || !list.length) return { error: 'не понял ' + label + ' «' + text + '»' };
      const stranger = list.find(s => !known(s.name));
      return stranger ? { error: unknown(stranger.name) }
        : splitExpense_(e.amount, list.map(s => Object.assign({}, s, { name: known(s.name) })), e.cur, what);
    };
    const pay = split(e.payer, '«Платил»', 'Суммы плательщиков'), use = split(e.shares, 'доли');
    if (pay.error || use.error) return pay.error || use.error;
    const add = (parts, sign, sum) => Object.keys(parts).forEach(n => { const v = parts[n] * Number(e.rate); sum[n] += v; balances[n] += sign * v; });
    add(pay.parts, 1, paid);
    add(use.parts, -1, spent);
  });
  each(returns, 'Возвраты', (r, main) => {
    const from = known(r.from), to = known(r.to);
    if (!from || !to) return unknown(from ? r.to : r.from);
    balances[from] += main;
    balances[to] -= main;
  });
  return { balances, paid, spent, problems };
}

// Кто кому переводит, в основной валюте: самый большой должник — самому большому кредитору.
// Каждый перевод обнуляет хотя бы одного, поэтому переводов не больше n − 1.
// Долг меньше 0,005 самой дорогой валюты поездки — шум округления, его не показываем
function transfers_(balances, rates, curs) {
  const eps = 0.005 * Math.max(...curs.map(c => Number(rates[c]) || 0));
  const b = Object.assign({}, balances), out = [];
  for (;;) {
    const order = Object.keys(b).sort((x, y) => b[x] - b[y]);
    const from = order[0], to = order[order.length - 1];
    if (!(b[to] >= eps && -b[from] >= eps)) return out;
    const amount = Math.min(b[to], -b[from]);
    b[to] -= amount;
    b[from] += amount;
    out.push({ from, to, amount });
  }
}

function convert_(amountMain, cur, rates) { return roundCur_(amountMain / rates[cur], cur); }

// Курсы ЦБ → {CUR: рублей за 1}. Value — за Nominal единиц (донг за 10 000), в XML дробь с запятой
function cbrXml_(text) {
  const out = {};
  for (const [v] of String(text).matchAll(/<Valute\b[\s\S]*?<\/Valute>/g)) {
    const tag = t => new RegExp('<' + t + '>([^<]*)</' + t + '>').exec(v)[1];
    out[tag('CharCode')] = Number(tag('Value').replace(',', '.')) / Number(tag('Nominal'));
  }
  return out;
}

function cbrJson_(obj) {
  const out = {};
  Object.keys(obj.Valute).forEach(c => { out[c] = obj.Valute[c].Value / obj.Valute[c].Nominal; });
  return out;
}

// Рублей за 1 → основной валюты (первой в curs) за 1. Рубля в списке ЦБ нет, он 1. Валюты без курса ЦБ в ответе нет
function mainRates_(rub, curs) {
  const r = c => c === 'RUB' ? 1 : rub[c], out = {};
  out[curs[0]] = 1;
  curs.forEach(c => { if (r(c) > 0 && r(curs[0]) > 0) out[c] = r(c) / r(curs[0]); });
  return out;
}

// Время из таблицы: доля суток (0,333 = 8:00) или текст «8:00» → минуты от полуночи; непонятное → null
function minutes_(v) {
  if (typeof v === 'number') return Math.round(v % 1 * 1440) % 1440;
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(v == null ? '' : v).trim());
  return m && m[1] < 24 && m[2] < 60 ? m[1] * 60 + Number(m[2]) : null;
}
// Время из таблицы → «9:00»: странице, ассистенту и в чат; непонятное — как вписано
function hhmm_(v) { const m = minutes_(v); return m === null ? String(v) : Math.floor(m / 60) + ':' + pad2_(m % 60); }

function html_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
// «@Anya», «t.me/anya» → «anya»
function cleanNick_(s) { return String(s || '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '').toLowerCase(); }

// Человек {name, id, nick} для HTML-сообщения: @ник уведомляет точно; без ника — ссылка по Telegram ID; без Telegram — имя
function mention_(p) {
  return p.nick ? '@' + html_(cleanNick_(p.nick))
    : p.id ? '<a href="tg://user?id=' + html_(p.id) + '">' + html_(p.name) + '</a>'
    : html_(p.name);
}

// «Кто кому переводит» в валюте cur. html — разметка Telegram с упоминанием должника, иначе просто имена
function debtText_(transfers, people, cur, rates, html) {
  if (!transfers.length) return 'Все в расчёте';
  const debtor = name => { const p = people.find(x => x.name === name) || { name }; return html ? mention_(p) : name; };
  return 'Кто кому переводит:\n' + transfers.map(t =>
    debtor(t.from) + ' → ' + (html ? html_(t.to) : t.to) + ': ' + fmt_(convert_(t.amount, cur, rates)) + ' ' + cur).join('\n');
}
