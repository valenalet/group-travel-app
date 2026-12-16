// Вход: webhook Telegram и запросы страницы (Api.js), Script Properties, меню «Бот → Настроить», триггер.
// Script Properties: TELEGRAM_TOKEN, WEBAPP_URL, DEEPSEEK_KEY вписывает владелец; MAIN_SHEET_ID и BOT_USERNAME пишет setup.

// Страница приложения (GitHub Pages); адрес сервера она получает в ?api=
const PAGE_URL = 'https://valenalet.github.io/group-travel-app/app/';

// Один адрес публикации на двоих: webhook Telegram приходит с ?s=<секрет>, страница — без него
function doPost(e) {
  if (!e || !e.parameter || e.parameter.s === undefined) return apiPost_(e);
  telegramPost_(e);
}

// Telegram ничего не возвращаем: ответ ContentService уходит редиректом 302, а Telegram ждёт 200
function telegramPost_(e) {
  try {
    if (!prop_('TELEGRAM_TOKEN') || !e.postData || e.parameter.s !== webhookSecret_()) {
      console.warn('Отклонён запрос без верного секрета');
      return;
    }
    try { onUpdate_(JSON.parse(e.postData.contents)); } finally { flushWrites_(); flushTg_(); } // что обработчик не отправил сам
  } catch (err) {
    console.error(err && err.stack || err);
  }
}

function doGet() { return HtmlService.createHtmlOutput('ok'); }

// Секрет в адресе webhook, чтобы чужой не прислал поддельное сообщение. Выводится из токена: sha256(token), первые 32 hex-символа
function webhookSecret_() {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, prop_('TELEGRAM_TOKEN'))
    .map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// Script Properties читаются одним вызовом за запуск
let props_;
function prop_(key) { return (props_ = props_ || PropertiesService.getScriptProperties().getProperties())[key] || null; }
function setProp_(key, value) { PropertiesService.getScriptProperties().setProperty(key, value); if (props_) props_[key] = value; }

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Бот')
    .addItem('Настроить', 'setup')
    .addItem('Проверить webhook', 'checkWebhook')
    .addToUi();
}

// Вкладки главной таблицы и поездок, триггер, webhook, кнопка меню, имя бота. Повторный запуск безопасен.
// Telegram не принял токен — пишет это в журнал и доделывает остальное
function setup() {
  const main = SpreadsheetApp.getActive(), notes = [];
  setProp_('MAIN_SHEET_ID', main.getId());
  ensureTabs_(main, [TRIPS, COMPANY]);
  SpreadsheetApp.flush(); // readTrips_ читает через Sheets API — вкладка должна уже быть в таблице
  // Завершённую поездку бот больше не читает: её таблица — архив
  readTrips_().filter(t => t.sheet && !t.done).forEach(t => {
    try { setupTrip_(sheetIdOf_(t.sheet)); } catch (err) { notes.push('Поездка ' + t.id + ': нет доступа к таблице — ' + err.message); }
  });
  // Пересоздаём, а не добавляем: два триггера слали бы план и напоминания дважды
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'tick').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(5).create();
  const api = prop_('WEBAPP_URL');
  if (!prop_('TELEGRAM_TOKEN') || !api) notes.push('Telegram не подключён: впиши TELEGRAM_TOKEN и WEBAPP_URL в Script Properties и запусти ещё раз');
  else {
    const page = PAGE_URL + '?api=' + encodeURIComponent(api);
    const hooked = tg_('setWebhook', { url: api + '?s=' + webhookSecret_(), allowed_updates: ['message', 'poll_answer'] });
    const menu = tg_('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Поездка', web_app: { url: page } } });
    const me = tg_('getMe', {});
    if (me) setProp_('BOT_USERNAME', me.username);
    notes.push(hooked && menu && me ? 'Бот @' + me.username + ' подключён. Адрес для BotFather (Main Mini App): ' + page
      : 'Telegram не принял токен или адрес, ошибки — выше в журнале. Проверь TELEGRAM_TOKEN и WEBAPP_URL и запусти ещё раз');
  }
  const text = ['Вкладки на месте, триггер — раз в 5 минут.'].concat(notes).join('\n');
  console.log(text);
  try { SpreadsheetApp.getUi().alert(text); } catch (err) { /* запуск из редактора: окна нет, текст — в журнале */ }
}

function checkWebhook() {
  SpreadsheetApp.getUi().alert(JSON.stringify(tg_('getWebhookInfo', {}), null, 2));
}

// Триггер раз в 5 минут, его ставит setup
function tick() { tick_(new Date()); }
