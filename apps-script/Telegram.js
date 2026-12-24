// Вызовы Telegram Bot API, отправка с запасным текстом без упоминаний.
// Ошибку Telegram пишет в журнал и не бросает: результат такого вызова — undefined.

function req_(method, payload) {
  return { url: 'https://api.telegram.org/bot' + prop_('TELEGRAM_TOKEN') + '/' + method, method: 'post', contentType: 'application/json',
    payload: JSON.stringify(payload), muteHttpExceptions: true };
}
// Вызовы, результат которых не нужен, уходят одним пакетом со следующим: одно ожидание сети вместо двух
const later_ = [];
function tgLater_(method, payload) { later_.push(req_(method, payload)); }
function flushTg_() { if (later_.length) fetchTg_(later_.splice(0)); }
// Сначала — накопленные записи в таблицу: бот не скажет «Записано», пока запись не прошла
function tg_(method, payload) { flushWrites_(); return fetchTg_(later_.splice(0).concat([req_(method, payload)])).pop(); }
// Запросы уходят параллельно; ошибки Telegram — в журнал. Возвращает result каждого ответа
function fetchTg_(reqs) {
  return UrlFetchApp.fetchAll(reqs).map((res, i) => {
    const body = JSON.parse(res.getContentText());
    if (!body.ok) console.error('Telegram ' + reqs[i].url.split('/').pop() + ': ' + res.getContentText());
    return body.result;
  });
}

// Фото человека для кружка на странице → строка data: с JPEG 160 px: несколько КБ, влезает в ячейку, странице не нужен токен бота.
// Нет фото, скрыто настройками приватности или Telegram не ответил — '', и снова спросим не раньше чем через 6 часов.
// shortcut: сменённое потом фото не подтянется — стереть ячейку «Фото»; станет мешать — обновлять, скажем, раз в неделю
function photo_(user) {
  const cache = CacheService.getScriptCache(), key = 'ph' + user.id;
  if (cache.get(key)) return '';
  let url = '';
  try {
    const sizes = ((tg_('getUserProfilePhotos', { user_id: Number(user.id), limit: 1 }) || {}).photos || [])[0];
    const file = sizes && tg_('getFile', { file_id: (sizes.find(s => s.width >= 150) || sizes[sizes.length - 1]).file_id });
    const res = file && UrlFetchApp.fetch('https://api.telegram.org/file/bot' + prop_('TELEGRAM_TOKEN') + '/' + file.file_path, { muteHttpExceptions: true });
    if (res && res.getResponseCode() === 200) url = 'data:image/jpeg;base64,' + Utilities.base64Encode(res.getBlob().getBytes());
  } catch (err) { console.error('Фото ' + user.id + ': ' + err); }
  if (url.length >= 50000) url = ''; // в ячейке — не больше 50 000 знаков
  if (!url) cache.put(key, '1', 21600);
  return url;
}

// payload.text — HTML с упоминаниями. Ссылку на человека по ID Telegram может не принять — тогда plain: те же люди именами, без разметки
function sendSafe_(payload, plain) {
  return tg_('sendMessage', Object.assign({ parse_mode: 'HTML' }, payload))
    || tg_('sendMessage', Object.assign({}, payload, { text: plain, parse_mode: undefined }));
}
