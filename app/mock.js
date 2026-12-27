// Тестовый режим: страница без ?api= гоняет настоящий apps-script/*.js на подделках из tests/fakes.js (его app.js грузит раньше).
// Таблицы живут в памяти вкладки браузера и пропадают при перезагрузке.
// ?as=<id> — глазами участника с этим Telegram ID: 1–5 (по умолчанию 1, Аня), другой — чужой, у него нет поездок.
// ?empty — поездки и участники без расходов, возвратов и плана. ?day=<N> — «Тестовая поездка» на N-м дне (по умолчанию 4): картинка «Кто едет» меняется по дням.
// Без ?tgWebAppStartParam= — стартовый экран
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
    const sources = await Promise.all(FILES.map(f => fetch('../apps-script/' + f + '.js', { cache: 'no-store' }).then(r => r.text())));
    // журнал сервера («Курсы: ЦБ», «Telegram не подключён») в консоль не пускаем, ошибки — пускаем
    const fake = window.Fakes.create({ console: { log() {}, warn() {}, error: (...a) => console.error(...a) } });
    // Фото в Telegram — у Ани, Бориса и Глеба (рисунок-заглушка): бот возьмёт его, когда человек впервые что-то сделает в поездке.
    // У Веры фото скрыто, Дина ещё не заходила — кружки с буквой
    const face = hue => {
      const c = Object.assign(document.createElement('canvas'), { width: 160, height: 160 }), g = c.getContext('2d');
      g.fillStyle = `hsl(${hue} 55% 78%)`; g.fillRect(0, 0, 160, 160);
      g.fillStyle = `hsl(${hue} 40% 38%)`; g.beginPath(); g.arc(80, 66, 30, 0, 7); g.fill(); g.beginPath(); g.ellipse(80, 162, 58, 52, 0, 0, 7); g.fill();
      return c.toDataURL('image/jpeg', 0.8).split(',')[1];
    };
    Object.assign(fake.photos, { 1: face(30), 2: face(200), 4: face(140) });
    // каждый вызов — новый запуск скрипта, как запрос в Apps Script
    const load = () => window.Fakes.load(sources, fake.globals), version = load().API_VERSION;
    const run = (req, who) => load().apiRun_(Object.assign({ v: version }, req), who || WHO); // v страницы, если есть, перекроет

    // Как заводит владелец: «Настроить», строки в «Поездках», ещё раз «Настроить» — вкладки поездок, затем «Участники».
    // Первая поездка идёт сейчас и лежит в главной таблице, вторая — через месяц, своей таблицей и без чата (видна «Привязать чат»),
    // третья завершена: её поездки на стартовом экране нет, а люди — в компании
    const today = fake.globals.Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    const at = n => new Date(shiftIso_(today, n) + 'T00:00'); // дата, как её вписали бы в таблицу
    load().setup();
    fake.props.BOT_USERNAME = 'example_trip_bot'; // setup пишет его из getMe, а токена в тестовом режиме нет
    fake.book('trip-2');
    fake.book('trip-3');
    const trip = (id, name, sheet, chat, from, to, done) => fake.addRow('main', 'Поездки', { ID: id, Название: name, Таблица: sheet, Чат: chat,
      Начало: at(from), Конец: at(to), 'Часовой пояс': TZ, Валюты: 'VND, USD, RUB', 'Утренний план': '8:00', Завершена: done || '' });
    const day = Number(q.get('day')) || 4;
    trip(1, 'Тестовая поездка', 'main', -101, 1 - day, 14 - day);
    trip(2, 'Вторая поездка', 'trip-2', '', 30, 40);
    trip(3, 'Прошлая поездка', 'trip-3', -103, -60, -50, 'да');
    load().setup();
    load().setupTrip_('trip-3'); // setup завершённую не открывает
    const SEX = { Аня: 'Ж', Борис: 'М', Вера: 'Ж', Глеб: 'М', Дина: 'Ж' }; // у Евы не указан: «отдал(а)»
    // куда переводить — номера выдуманные
    const WAYS = { Аня: 'VND; Techcombank; 1903 0000 0000 00', Борис: 'RUB; Т-Банк; +7 900 000-12-34\nVND; Vietcombank; 9704 0000 0000 0000' };
    const person = (sheet, name, id, nick) => fake.addRow(sheet, 'Участники', { Имя: name, 'Telegram ID': id, Ник: nick || '', Пол: SEX[name] || '', 'Куда переводить': WAYS[name] || '' });
    person('main', 'Аня', 1); person('main', 'Борис', 2, 'boris'); person('main', 'Вера', 3); person('main', 'Глеб', 4); person('main', 'Дина', '', '@dina');
    person('trip-2', 'Аня', 1); person('trip-2', 'Борис', 2, 'boris'); person('trip-2', 'Глеб', 4);
    person('trip-3', 'Аня', 1); person('trip-3', 'Борис', 2, 'boris'); person('trip-3', 'Ева', '', 'eva_trip');
    const bday = (name, id, date) => fake.addRow('main', 'Компания', { Имя: name, 'Telegram ID': id, Пол: SEX[name], 'День рождения': new Date(date + 'T00:00'), Добавил: 1, 'Куда переводить': WAYS[name] });
    bday('Аня', 1, '1994-05-03'); bday('Борис', 2, '1991-11-28');
    if (!q.has('empty')) demo(fake, run, load, at, today);
    return { fake, run };
  })();

  // Расходы трёх видов деления в трёх валютах, два плательщика разными суммами, правка, возвраты (подтверждённый и ждущий), отменённая запись,
  // строка, испорченная руками, расход с комментарием, где ждут сумм от Ани и Глеба; план, вписанный руками (с комментарием,
  // со ссылкой на Google Карты и только с «Где»), и событие с опросом и голосами
  function demo(fake, run, load, at, today) {
    // события руками, без ID: ID им даст первый же load
    const plan = (sheet, n, time, what, where, link, tag, note) => fake.addRow(sheet, 'План', { Дата: at(n), Время: time, Что: what, Где: where || '', Ссылка: link || '',
      'Кого тегнуть': tag || '', Комментарий: note || '' });
    plan('main', -1, '10:00', 'Прогулка по старому городу'); // вчера — среди прошедших дней
    plan('main', 0, 0.375, 'Завтрак', 'Отель'); // время долей суток, как его отдаёт таблица
    plan('main', 0, '14:00', 'Выезд на пляж', 'Холл отеля', 'https://maps.google.com/?q=beach', 'Аня, Борис');
    plan('main', 1, '10:30', 'Экскурсия на острова', 'Пристань', 'https://maps.google.com/?q=islands', 'Аня, Борис, Вера, Глеб, Дина', 'Взять купальники и наличные');
    plan('main', 3, '19:00', 'Прощальный ужин', 'Ресторан на набережной', 'https://maps.google.com/?q=seafood+restaurant');
    plan('trip-2', 30, '07:00', 'Вылет', 'Аэропорт');

    const save = (who, kind, data, trip, id) => run({ action: 'save', trip: trip || '1', kind, id, data: Object.assign({ date: today }, data) }, as(who)).id;
    const day = n => shiftIso_(today, n), all = ['Аня', 'Борис', 'Вера', 'Глеб', 'Дина'].map(name => ({ name })), by = name => [{ name }];
    const dinner = { date: day(-2), what: 'Ужин в порту', amount: 1500000, cur: 'VND', payers: by('Аня'), shares: all };
    save(1, 'expense', dinner);
    save(2, 'expense', { date: day(-2), what: 'Отель, две ночи', amount: 240, cur: 'USD', payers: by('Борис'), shares: all.slice(0, 4) });
    save(3, 'expense', { date: day(-1), what: 'Экскурсия', amount: 9000, cur: 'RUB', payers: by('Вера'),
      shares: [{ name: 'Аня', amount: 2000 }, { name: 'Борис' }, { name: 'Вера' }, { name: 'Глеб', pct: 25 }] });
    save(3, 'expense', Object.assign({}, dinner, { amount: 1600000 }), '1', 1); // Вера поправила сумму в чужой записи
    const coffee = save(4, 'expense', { what: 'Кофе', amount: 120000, cur: 'VND', payers: by('Глеб'), shares: [{ name: 'Глеб' }, { name: 'Вера' }] });
    run({ action: 'cancel', trip: '1', kind: 'expense', id: coffee }, as(3));
    // возврат записал Глеб — в долгах сразу
    save(4, 'return', { date: day(-1), from: 'Глеб', to: 'Аня', amount: 20, cur: 'USD' });
    // Аня платила за себя: долгов нет — в «Истории» без значка
    save(1, 'expense', { what: 'Сим-карта', amount: 200000, cur: 'VND', payers: by('Аня'), shares: [{ name: 'Аня' }] });
    save(2, 'expense', { date: day(-1), what: 'Аренда байков', amount: 1000000, cur: 'VND', payers: [{ name: 'Борис', amount: 600000 }, { name: 'Вера' }],
      shares: [{ name: 'Борис' }, { name: 'Вера' }, { name: 'Глеб' }, { name: 'Дина' }] });
    save(2, 'expense', { date: day(-1), what: 'Рыбный ресторан', amount: 2400000, cur: 'VND', payers: by('Борис'), note: 'Каждый впишет, сколько заказал',
      shares: [{ name: 'Борис', amount: 900000 }, { name: 'Аня', wait: true }, { name: 'Глеб', wait: true }, { name: 'Дина', amount: 500000 }] });
    save(1, 'expense', { what: 'Билеты на поезд', amount: 90, cur: 'USD', payers: by('Аня'), shares: [{ name: 'Аня' }, { name: 'Борис' }, { name: 'Глеб' }] }, '2');

    // опрос уходит в чат подделки; голоса приходят, как от Telegram (poll_answer)
    const karaoke = run({ action: 'savePlan', trip: '1', data: { date: day(2), time: '20:00', what: 'Караоке', where: 'Бар у моря', poll: true } }, as(1)).id;
    const poll = Object.keys(fake.props).find(k => fake.props[k] === '1:' + karaoke).slice(5);
    [[2, 0], [3, 0], [4, 1]].forEach(([who, vote], i) => load().onUpdate_({ update_id: i + 1, poll_answer: { poll_id: poll, user: as(who), option_ids: [vote] } }));
  }

  // Страница шлёт тот же запрос, что серверу, только без подписи: apiRun_ идёт мимо checkInit_. Ответ — как у apiPost_
  window.MockApi = async req => {
    await new Promise(ok => setTimeout(ok, 300)); // как сеть: видно, что нажатая кнопка бледнеет на время запроса
    try {
      const { fake, run } = await ready, result = run(req);
      if (/^send/.test(req.action)) console.info('[тест] в чат поездки ушло:\n' + fake.sent.filter(m => m.method === 'sendMessage').pop().text);
      return JSON.parse(JSON.stringify({ ok: true, result }));
    } catch (e) {
      return e.message === 'очередь на запись занята' ? { ok: false, error: 'Сервер занят, попробуй ещё раз', busy: true } : { ok: false, error: e.message || String(e) };
    }
  };
})();
