# group-travel-app — общие расходы в поездке (Telegram Mini App + Apps Script + Google Sheets)

Страница в Telegram и бот для поездки компанией: расходы и долги в нескольких валютах, план дня с напоминаниями, ассистент на DeepSeek. Несколько поездок, у каждой своя таблица. Что умеет и как развернуть — [README.md](README.md).

## Файлы (`apps-script/`, общая глобальная область видимости, без import)

| Файл | Что внутри | Ключевые функции |
|---|---|---|
| `Logic.js` | чистые функции без сервисов Google; **грузит и страница** | `own_`, `norm_` (сравнение без регистра и ё), `cap_`, `canon_`, `pad2_`, `round_`, `fmt_` («1 500 000,5»), `shiftIso_`, `dmy_`, `num_` (число, как пишут люди), `parseShares_`/`sharesText_` (и `Имя: ?`), `normWait_` (`?` без смысла → просто имя), `decimals_`/`roundCur_`, `splitExpense_` (в мелких единицах валюты, сумма частей ровно = расход), `balances_` → `{balances, paid, spent, problems}`, `transfers_`, `convert_`, `cbrXml_`/`cbrJson_`/`mainRates_`, `minutes_`/`hhmm_` (время из таблицы → минуты / «9:00»), `html_`, `cleanNick_`, `mention_`, `debtText_` |
| `Sheets.js` | таблица текущей поездки, очередь на запись | `SHEETS` (ключ поля → заголовок), `TRIPS`, `useTrip_`, `sheetIdOf_`, `tab_` (все вкладки одним `batchGet`), `colsOf_`, `readRows_(key, required)`, `readTab_(sheet, def, required)` (одна вкладка отдельным запросом, мимо кэша текущей поездки), `readTrips_`, `queue_(wait, fn)` + `BUSY` + `reread_`, `writeRow_`/`flushWrites_`, `isoOf_`, `ensureTabs_`, `setupTrip_` |
| `Trips.js` | поездки, время поездки, доступ, «Участники», переименование, долги | `trips_` (кэш 5 мин), `tripById_`, `tripByChat_`, `stamp_(trip, now?)`/`today_(trip, now?)` (в поясе поездки), `at_` (сделать таблицу поездки текущей), `person_`, `allowed_` (кэш «да» 6 ч), `access_(trip, user, write)` → имя, `register_`, `freeName_`, `rename_` (и «План»), `tripDebts_(trip, rates, cur, html)`, `myTrips_` (незавершённые), `companyOf_` (компания из всех поездок человека, в том числе завершённых, + `canCreate`), `saveTripRow_` (строка «Поездок»: правка или новая) |
| `Rates.js` | курсы | `cbr_` (ЦБ XML → зеркало JSON, кэш 1 ч; оба упали — пауза 1 ч), `rates_(trip, write)` → `{CUR: основной валюты за 1}` |
| `Api.js` | действия страницы | `API_VERSION`, `API` (`home`, `load`, `save`, `cancel`, `fillShare`, `saveTrip`, `savePlan`, `rename`, `sendDebts`), `apiPost_`, `apiRun_` (версия, действие, `queue_(25000, …)`), `checkInit_` (подпись `initData`), `reqTrip_`, `apiLoad_` (событиям без ID даёт ID), проверка формы: `form_` (доли и плательщики), `tripForm_`, `timeIn_`, `bad_`, `isoDate_`, `amount_`, `tabOf_`, `record_` |
| `Bot.js` | webhook | `ASSISTANT_PROMPT`, `onUpdate_` (повтор `update_id` пропускает, `/start`, `/start trip<ID>` в группе, `/here`, голос в опросе, автор → «Участники», ассистент), `botBindChat_` (чат → «Поездки»), `botPollAnswer_` (голос → «Идут» / «Не идут», `queue_(10000, …)`), `knowAuthor_` (`queue_(0, …)`), `askContext_`, `deepseek_` |
| `Tick.js` | триггер раз в 5 минут | `LEAD_MIN`, `tick_(now)` (утренний план, напоминания; отменённые события пропускает), `eventLine_`, `tagged_` («Кого тегнуть» и «Идут» без повторов) |
| `Telegram.js` | Bot API | `tg_` (сначала `flushWrites_`), `tgLater_`/`flushTg_`, `fetchTg_` (ошибку пишет в журнал, не бросает: результат `undefined`), `sendSafe_` (HTML, не принял — тот же текст именами) |
| `Main.js` | вход и настройка | `PAGE_URL`, `doPost` (с `?s=` — `telegramPost_`, без — `apiPost_`), `webhookSecret_`, `prop_`/`setProp_`, `onOpen`, `setup` («Бот → Настроить»), `checkWebhook`, `tick` |

Страница — `app/` (GitHub Pages раздаёт корень репозитория, поэтому она грузит `../apps-script/Logic.js`, второй копии нет):

| Файл | Что внутри |
|---|---|
| `app/index.html` | разметка и стили, цвета из темы Telegram (`--tg-theme-*`) с запасными для браузера |
| `app/app.js` | состояние `S` (`view`: `home`/`trip`), `api` (POST телом-строкой; чтение при обрыве повторяется, запись нет; `busy` — повтор через 1, 2, 4 с), кэш последних `home` и `load` в `localStorage` (`cached`/`keep`/`setHome`) и `S.stale` (запись неактивна, `STALE`), `nav` (ответ после следующего перехода экран не трогает), `goHome`/`enter`, проверки форм `check` (те же правила, что `form_`), `evCheck`, `tripCheck`, `fillCheck`, экраны `homeHtml`/`tripFormHtml`/`formHtml`/`balanceHtml`/`planHtml`/`cardHtml` (карточка события)/`evHtml`/`histHtml`, `mapUrl` (ссылка на Google Карты или поиск по «Где»), расход: `rest` (одно пустое поле суммы — остаток), `owesHtml` (кто кому за этот расход), «Впиши свою сумму» — `waitHtml` (карточка) и `fillHtml` (форма), кружки людей `ava`/`who`/`faces`, действия `ACT`, `refresh` (ввод без перерисовки), «назад» — `BackButton` Telegram или ‹ в шапке (`ACT.back`: сначала закрывает форму; форма события → её карточка → список), ссылки в Telegram — `openLink` (t.me — `openTelegramLink`), `start` (`start_param` → поездка и экран, без него — стартовый экран) |
| `app/mock.js` | тестовый режим без `?api=`: `apiRun_` настоящих `apps-script/*.js` (список `FILES`) на `tests/fakes.js`, выдуманные поездки (идущая с чатом, без чата, завершённая), расход, где ждут сумм от Ани и Глеба, события с комментарием и ссылкой на Google Карты, опрос с голосами через `onUpdate_`; `?as=<id>`, `?empty` |

Тесты — `tests/`: `fakes.js` (подделки Google, Telegram, ЦБ, DeepSeek; таблицы по ID в памяти; грузит и тестовый режим страницы), `logic.test.mjs`, `api.test.mjs` (хранение, доступ, курсы, действия), `bot.test.mjs`, `tick.test.mjs`, `page.e2e.mjs` (Chrome без окна). Каждый вызов `Fakes.load` — новый запуск скрипта: кэши уровня файла пустые, как в Apps Script.

Суффикс `_` = приватная функция Apps Script (не видна в меню «Выполнить»).

## Данные

- **Чтение.** `tab_` — все вкладки текущей поездки одним `Values.batchGet` и до конца запуска. `readTab_` — одна вкладка отдельным `Values.get`: «Поездки», «Участники» для `allowed_`, «План» и «Участники» для триггера (ему остальное не нужно). Даты приходят числом дней (`SERIAL_NUMBER`) → `isoOf_`.
- **Текущая поездка.** У каждой поездки своя таблица; `useTrip_`/`at_` переключают `sheetId_` и сбрасывают кэши. В одном запуске бывает несколько поездок (`setup`, триггер, список поездок из лички).
- **Запись.** `writeRow_` копит изменения в `pending_` и сразу правит кэш `tab_`. `flushWrites_` отправляет их перед любым `tg_`, при смене поездки и в конце запроса: изменения — одним `batchUpdate`, новые строки — одним `append` на вкладку. `USER_ENTERED`. Пишутся только поля из объекта: чужие колонки и формулы не трогаются.
- **Колонки** — по заголовку (`colsOf_`); пропавший дописывается справа. Новая колонка — ключ и заголовок в `SHEETS.<вкладка>.cols`, в таблице появится сама.
- **Script Properties:** `TELEGRAM_TOKEN`, `WEBAPP_URL`, `DEEPSEEK_KEY` — вписывает владелец; `MAIN_SHEET_ID`, `BOT_USERNAME` — пишет `setup`; `PLAN_DAY_<поездка>`, `TICK_<поездка>` — пишет триггер; `POLL_<опрос>` = `<поездка>:<событие>` — пишет `savePlan`, по нему голос находит событие.
- **CacheService:** `trips` (5 мин), `in<поездка>:<user>` (доступ, 6 ч), `known<поездка>:<user>` (автор в чате вписан, 6 ч), `update<id>` (повтор webhook, 6 ч), `cbr`, `cbrFail` (1 ч). Кэши одного запуска: `sheetId_`, `tabs_`, `cols_`, `sheets_`, `pending_`, `props_`, `later_`. Новый кэш таблицы — сбрасывать в `reread_`.

## Инварианты — не ломать

- **Деньги — в основной валюте.** Сумма хранится в валюте платежа; значение строки = Сумма × Курс строки, в основной валюте (первой в «Валютах»). `balances_` и `transfers_` считают только в ней, `convert_` — только для показа. Долг меньше 0,005 самой дорогой валюты поездки не показывается.
- **Курс фиксируется в строке** при записи (`save`). При правке курс прежний, если валюта та же. Правка «Курсов» меняет только новые записи и пересчёт показа.
- **Строки не удаляются.** Отмена — статус «Отменена», у события «Плана» — «Отменено» (читается без регистра, `canon_`); отменённое событие не видно нигде. ID = наибольший + 1 под очередью: номера не повторяются.
- **Имена — ключ.** Платил, Доли, Кто, Кому, Записал, Изменил, Кого тегнуть, Идут, Не идут хранят имя из «Участников». «Платил» — в формате долей: `Аня; Борис` (поровну) или `Аня: 300 000; Борис`. Имена уникальны без учёта регистра (`norm_`), без `: ; ,`, до 30 знаков. Переименование — только `rename_`: переписывает все записи поездки.
- **`Имя: ?` в «Долях»** — человек впишет свою сумму сам (`fillShare`); пока его часть — как у имени без числа, поровну из остатка. Один `?` без других пустых или остатка нет — просто имя (`normWait_`). В «Платил» `?` нет.
- **Очередь только на запись.** Чтение идёт без `LockService`. Всё, что пишет, сначала зовёт `write()` из `queue_`: первый вызов встаёт в очередь и перечитывает таблицу (`reread_`), следующие ничего не делают. Страница ждёт до 25 с, бот — нисколько; не дождались — `BUSY` (страница получает `busy` и повторяет). `load` встаёт в очередь, только если надо записать: новый человек или первые курсы за день. DeepSeek и Telegram — вне очереди; исключение — `sendPoll` в `savePlan`: иначе два сохранения разом прислали бы два опроса.
- **Общая глобальная область Apps Script.** Все файлы `apps-script/` — одна область: одинаковые имена функций и констант молча затирают друг друга. На верхнем уровне файлы не зовут функции других файлов — порядок загрузки не важен. `Logic.js` грузит страница: в нём только чистые функции без сервисов Google.
- **`'` перед `= + - @`.** `flushWrites_` ставит `'` перед текстом, который начинается с `= + - @ '`: текст людей не станет формулой; и перед строкой из 16+ цифр (ID опроса), иначе таблица округлит число.
- **Даты текстом.** Пишем `yyyy-MM-dd` (Изменено — `yyyy-MM-dd HH:mm`, `stamp_`), читаем числом и переводим `isoOf_` в UTC. «Сегодня» — всегда в поясе поездки (`today_`). Пояс скрипта и таблицы не важен. `Date` в `writeRow_` не передавать.
- **Время** («Утренний план», «Время» в «Плане») — доля суток или текст `8:00`: читает `minutes_`, показывает `hhmm_` («9:00»).
- Webhook ничего не возвращает (ответ ContentService — редирект 302, Telegram ждёт 200). Страница получает JSON `{ok, result}` или `{ok: false, error, busy?}`.
- Сервер не верит странице: всё из формы проверяет `form_`. Telegram ID в DeepSeek не уходят.

## Протокол: страница ↔ сервер

Страница шлёт `POST` на `WEBAPP_URL` телом-строкой без заголовков (так нет предварительного `OPTIONS`): `{action, v, initData, trip, ...}`. `apiPost_` проверяет подпись (`checkInit_`), затем `apiRun_(req, user)` проверяет версию. Тестовый режим зовёт `apiRun_` сам, с выдуманным `user`.

| action | Вход | Выход | Очередь |
|---|---|---|---|
| `home` | — | `{trips: [{id, name, start, end, curs, chat: bool, people: [{name, nick}]}], company: [{key, name, nick}], canCreate}` | нет |
| `load` | `trip?` | `Load` | только если надо записать: новый человек, первые курсы за день, событие без ID |
| `save` | `trip, kind: 'expense' \| 'return', id?, data` | `{id}` + `Load` | да |
| `cancel` | `trip, kind: 'expense' \| 'return' \| 'plan', id` | `Load` | да |
| `fillShare` | `trip, id, amount` | `Load` | да; пишет только «Доли»: свой `?` → сумма |
| `saveTrip` | `trip?, data` | `{id}` + `Load` | да |
| `savePlan` | `trip, id?, data` | `{id, warning?}` + `Load` | да, `sendPoll` тоже |
| `rename` | `trip, old, name` | `Load` | да |
| `sendDebts` | `trip, cur` | `{}` | как у `load`; само сообщение уходит только в Telegram |

- `data` расхода: `{date, what, amount, cur, note, payers: [{name}, {name, amount}], shares: [{name}, {name, amount}, {name, wait: true}, {name, pct}]}`. `note` — до 500 знаков, переводы строк остаются. `pct` страница не шлёт (процент из таблицы открывает суммой), сервер принимает. Возврата: `{date, from, to, amount, cur}`. Курс сервер берёт сам.
- `data` поездки: `{name, start, end, tz, curs: [...], morning: 'H:mm' | '', people: [{key} | {name, nick}]}`, `morning: ''` — без утреннего плана. Без `trip` — новая поездка: таблица в корне Диска владельца. При правке поля переписываются целиком, `curs` — полный список (старые не меняются, если есть записи), `people` — только новые. `key` — человек из `company` (поездка:строка, Telegram ID странице не уходит).
- `data` события: `{date, time, what, where, link, tag: [имена], poll: bool, note}`, `note` — комментарий до 500 знаков, переносы строк остаются. `poll` — опрос «Пойду / Не пойду» в чат, один раз на событие; не ушёл — событие сохранено, в ответе `warning`.
- `trip` нет — первая из доступных: идущая, иначе ближайшая.

```
Load = {
  today: '2026-12-13', me: 'Аня', bot: 'имя бота' | '',
  trip: { id, name, curs: ['VND', 'USD', 'RUB'], start, end, tz, morning: '8:00' | '', chat: bool },
  people: [{ name, nick }],
  rates: { VND: 1, USD: 25400, RUB: 310 },
  expenses: [{ id, row, date, what, amount, cur, rate, payer, shares, status, by, editedBy, edited, note }],
  returns:  [{ id, row, date, from, to, amount, cur, rate, status, by, editedBy, edited }],
  plan: [{ id, row, date, time: '9:00', what, where, link, tag: [], going: [], notGoing: [], poll: bool, status, by, editedBy, edited, note }],
  problems: ['Расходы, строка 7: «Петя» нет в «Участниках»'],
}
```

Баланс страница считает сама функциями `Logic.js` из `expenses`, `returns`, `rates` — теми же, что сервер для `sendDebts` и ассистента (`tripDebts_`).

Ссылка `startapp`: `<ID поездки>` или `<ID>-<экран>` (`expense`, `balance`, `plan`, `history`); без неё — стартовый экран. Привязка чата: `https://t.me/<бот>?startgroup=trip<ID>` → бот получает в группе `/start trip<ID>`.

## Команды (из этой папки)

```sh
node tests/logic.test.mjs && node tests/api.test.mjs && node tests/bot.test.mjs && node tests/tick.test.mjs && node tests/page.e2e.mjs
for t in api bot tick; do TZ=America/Los_Angeles node tests/$t.test.mjs; done   # от пояса машины не зависит
grep -hoE '^(function|const|let|var) [A-Za-z_0-9]+' apps-script/*.js | awk '{print $2}' | sort | uniq -d   # пусто: имена не повторяются
git grep -nE 'docs\.google\.com/spreadsheets/d/|script\.google\.com/macros/s/|[0-9]{9,}'   # пусто: ID не попали в репозиторий
python3 -m http.server   # в корне; http://localhost:8000/app/ — тестовый режим (?as=<id>, ?empty, ?tgWebAppStartParam=2-balance)
npx @google/clasp push   # rootDir: apps-script в .clasp.json
```

- `page.e2e.mjs`: один раз `npm install` (playwright-core); Chrome из `/Applications` или путь в `CHROME`; `SHOTS=<папка>` — снимки экранов.
- Тесты зовут функции сервера по имени (`run(fake).access_(…)`): переименовал или перенёс — `grep` по `apps-script`, `app`, `tests`.
- Новый `.js` в `apps-script/` — добавить в `FILES` в `app/mock.js`; тесты берут все файлы папки сами.
- Поменял `app/` или `Logic.js` — увеличь `?v=` у скриптов в `app/index.html`, иначе Telegram покажет старое из кэша.
- Поменял формат запроса или ответа — увеличь `API_VERSION` в `Api.js` и `V` в `app/app.js`.
- Обновлять публикацию, а не создавать новую: новая даст новый адрес (тогда `WEBAPP_URL` и снова «Настроить»).

## Заморожено и чего не делать

- Заголовки колонок и названия вкладок (`SHEETS`, `TRIPS`) — по ним код находит данные в живых таблицах: переименование заведёт пустую колонку. Статусы `Активна`/`Отменена` и `Активно`/`Отменено` (план), формат долей и «Платил» (`Имя: ?` — только добавление: старые строки читаются как раньше), формат `startapp` (ссылки уже лежат в чатах), ключи Script Properties и вывод секрета webhook из токена — менять только вместе с данными.
- Не удалять строки, не писать в таблицу мимо `writeRow_`, не звать DeepSeek и Telegram под очередью.
- Не печатать секреты: `.env`, токены, Script Properties.
- **Репозиторий публичный.** Ничего личного: имён ботов, Telegram ID, ID и ссылок на таблицы, скрипты и публикации, личных данных, планов. Всё это — в `.env` и `.clasp.json` (они в `.gitignore`). Данные в тестах, примерах и тестовом режиме — только выдуманные: «Тестовая поездка», Аня, Борис, Вера, Глеб, Дина, Telegram ID 1–5.
- Комментарии в коде — по-русски, в одну строку, только «почему».
