// Тестовый режим: страница без ?api= гоняет настоящий apps-script/*.js на подделках из tests/fakes.js.
// Таблицы живут в памяти вкладки браузера и пропадают при перезагрузке.
// ?as=<id> — глазами участника с этим Telegram ID: 1–5 (по умолчанию 1, Аня), другой — чужой, у него нет поездок.
// ?empty — поездки и участники без расходов, возвратов и плана
(function () {
  'use strict';
  const FILES = ['Logic', 'Sheets', 'Trips', 'Rates', 'Api', 'Bot', 'Tick', 'Telegram', 'Main']; // все файлы apps-script/: в браузере папку не прочитать
  const TZ = 'Asia/Ho_Chi_Minh';
  const q = new URLSearchParams(location.search);
  // Дина вписана в «Участники» заранее только @ником, без Telegram ID: бот привяжет её, когда она откроет приложение (?as=5)
  const USERS = { 1: { first_name: 'Аня' }, 2: { first_name: 'Борис', username: 'boris' }, 3: { first_name: 'Вера' }, 4: { first_name: 'Глеб' }, 5: { first_name: 'Дина', username: 'dina' } };
  const as = id => Object.assign({ id }, USERS[id] || { first_name: 'Гость' });
  const WHO = as(Number(q.get('as')) || 1);

  const ready = (async () => {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = '../tests/fakes.js';
      s.onload = ok;
      s.onerror = () => fail(new Error('Нет tests/fakes.js'));
      document.head.append(s);
    });
    const sources = await Promise.all(FILES.map(f => fetch('../apps-script/' + f + '.js', { cache: 'no-store' }).then(r => r.text())));
    // журнал сервера («Курсы: ЦБ», «Telegram не подключён») в консоль не пускаем, ошибки — пускаем
    const fake = window.Fakes.create({ console: { log() {}, warn() {}, error: (...a) => console.error(...a) } });
    // каждый вызов — новый запуск скрипта, как запрос в Apps Script
    const load = () => window.Fakes.load(sources, fake.globals), version = load().API_VERSION;
    const run = (req, who) => load().apiRun_(Object.assign({ v: version }, req), who || WHO); // v страницы, если есть, перекроет

    // Как заводит владелец: «Настроить», строки в «Поездках», ещё раз «Настроить» — вкладки поездок, затем «Участники».
    // Первая поездка идёт сейчас и лежит в главной таблице, вторая — через месяц, своей таблицей
    const today = fake.globals.Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    const at = n => new Date(shiftIso_(today, n) + 'T00:00'); // дата, как её вписали бы в таблицу
    load().setup();
    fake.book('trip-2');
    const trip = (id, name, sheet, chat, from, to) => fake.addRow('main', 'Поездки', { ID: id, Название: name, Таблица: sheet, Чат: chat,
      Начало: at(from), Конец: at(to), 'Часовой пояс': TZ, Валюты: 'VND, USD, RUB', 'Утренний план': '8:00' });
    trip(1, 'Тестовая поездка', 'main', -101, -3, 10);
    trip(2, 'Вторая поездка', 'trip-2', -102, 30, 40);
    load().setup();
    const person = (sheet, name, id, nick) => fake.addRow(sheet, 'Участники', { Имя: name, 'Telegram ID': id, Ник: nick || '' });
    person('main', 'Аня', 1); person('main', 'Борис', 2, 'boris'); person('main', 'Вера', 3); person('main', 'Глеб', 4); person('main', 'Дина', '', '@dina');
    person('trip-2', 'Аня', 1); person('trip-2', 'Борис', 2, 'boris'); person('trip-2', 'Глеб', 4);
    if (!q.has('empty')) demo(fake, run, at, today);
    return { fake, run };
  })();

  // Расходы трёх видов деления в трёх валютах, правка, возврат, отменённая запись, строка, испорченная руками, и план
  function demo(fake, run, at, today) {
    const save = (who, kind, data, trip, id) => run({ action: 'save', trip: trip || '1', kind, id, data: Object.assign({ date: today }, data) }, as(who)).id;
    const day = n => shiftIso_(today, n), all = ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина'].map(name => ({ name }));
    const dinner = { date: day(-2), what: 'Ужин в порту', amount: 1500000, cur: 'VND', payer: 'Аня', shares: all };
    save(1, 'expense', dinner);
    save(2, 'expense', { date: day(-2), what: 'Отель, две ночи', amount: 240, cur: 'USD', payer: 'Борис', shares: all.slice(0, 4) });
    save(3, 'expense', { date: day(-1), what: 'Экскурсия', amount: 9000, cur: 'RUB', payer: 'Вера',
      shares: [{ name: 'Аня', amount: 2000 }, { name: 'Борис' }, { name: 'Вера' }, { name: 'Глеб', pct: 25 }] });
    save(3, 'expense', Object.assign({}, dinner, { amount: 1600000 }), '1', 1); // Вера поправила сумму в чужой записи
    const coffee = save(4, 'expense', { what: 'Кофе', amount: 120000, cur: 'VND', payer: 'Глеб', shares: [{ name: 'Глеб' }, { name: 'Вера' }] });
    run({ action: 'cancel', trip: '1', kind: 'expense', id: coffee }, as(3));
    save(4, 'return', { date: day(-1), from: 'Глеб', to: 'Аня', amount: 20, cur: 'USD' });
    // кто-то поправил «Доли» руками и ошибся в имени: строку не считают, она в «Не посчитано»
    const sim = save(1, 'expense', { what: 'Сим-карты', amount: 200000, cur: 'VND', payer: 'Аня', shares: [{ name: 'Аня' }, { name: 'Борис' }] });
    const rows = fake.tab('main', 'Расходы'), col = h => rows[0].indexOf(h);
    rows.find(r => r[col('ID')] === sim)[col('Доли')] = 'Аня; Петя';
    save(1, 'expense', { what: 'Билеты на поезд', amount: 90, cur: 'USD', payer: 'Аня', shares: [{ name: 'Аня' }, { name: 'Борис' }, { name: 'Глеб' }] }, '2');

    const plan = (sheet, n, time, what, where, link, tag) => fake.addRow(sheet, 'План', { Дата: at(n), Время: time, Что: what, Где: where || '', Ссылка: link || '', 'Кого тегнуть': tag || '' });
    plan('main', -1, '10:00', 'Прогулка по старому городу'); // вчера — в приложении не видно
    plan('main', 0, 0.375, 'Завтрак', 'Отель'); // время долей суток, как его отдаёт таблица
    plan('main', 0, '14:00', 'Выезд на пляж', 'Холл отеля', 'https://example.com/beach', 'Аня, Борис');
    plan('main', 1, '10:30', 'Экскурсия на острова', 'Пристань', 'https://example.com/islands', 'Все');
    plan('main', 3, '19:00', 'Прощальный ужин', 'Ресторан на набережной');
    plan('trip-2', 30, '07:00', 'Вылет', 'Аэропорт');
  }

  // Страница шлёт тот же запрос, что серверу, только без подписи: apiRun_ идёт мимо checkInit_. Ответ — как у apiPost_
  window.MockApi = async req => {
    await new Promise(ok => setTimeout(ok, 300)); // как сеть: видно, что кнопки гаснут на время запроса
    try {
      const { fake, run } = await ready, result = run(req);
      if (req.action === 'sendDebts') console.info('[тест] в чат поездки ушло:\n' + fake.sent.filter(m => m.method === 'sendMessage').pop().text);
      return JSON.parse(JSON.stringify({ ok: true, result }));
    } catch (e) {
      return e.message === 'busy' ? { ok: false, error: 'Сервер занят, попробуй ещё раз', busy: true } : { ok: false, error: e.message || String(e) };
    }
  };
})();
