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

// payload.text — HTML с упоминаниями. Ссылку на человека по ID Telegram может не принять — тогда plain: те же люди именами, без разметки
function sendSafe_(payload, plain) {
  return tg_('sendMessage', Object.assign({ parse_mode: 'HTML' }, payload))
    || tg_('sendMessage', Object.assign({}, payload, { text: plain, parse_mode: undefined }));
}
