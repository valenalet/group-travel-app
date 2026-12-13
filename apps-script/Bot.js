// Webhook: /start, /here, автор сообщения → «Участники», ассистент DeepSeek

const ASSISTANT_PROMPT = 'Ты — помощник компании друзей в общей поездке, отвечаешь в их чате в Telegram или в личке. ' +
  'Отвечай по-русски, коротко и по делу, живо и с юмором; можно беззлобно подколоть кого-нибудь, упомянув его @ником, если ник есть. ' +
  'Опирайся только на данные ниже: план, справку «Инфо» и долги. Чего там нет — так и скажи, не выдумывай адреса, время, номера и суммы. ' +
  'Долги называй ровно как в разделе «Кто кому переводит». Записать расход или возврат можно только в приложении: в личке с ботом — кнопка рядом с полем ввода. ' +
  'Пиши обычным текстом, без Markdown и HTML.';

// Каждое сообщение Telegram, пришедшее с верным секретом (doPost)
function onUpdate_(update) {
  const cache = CacheService.getScriptCache(), seen = 'update' + update.update_id, m = update.message;
  if (cache.get(seen)) return; // Telegram прислал ещё раз: прошлый запуск не успел ему ответить
  cache.put(seen, '1', 21600);
  if (!m || !m.from || m.from.is_bot) return;
  const text = m.text || '', priv = m.chat.type === 'private', bot = cleanNick_(prop_('BOT_USERNAME'));
  const reply = t => tg_('sendMessage', { chat_id: m.chat.id, text: t, reply_to_message_id: m.message_id });
  const cmd = /^\/(\w+)(?:@(\w+))?/.exec(text) || [];
  if (cmd[2] && cleanNick_(cmd[2]) !== bot) return; // команда другому боту в том же чате
  if (cmd[1] === 'start' && priv) return reply('Привет! Расходы, долги и план поездки — в приложении: открой его кнопкой рядом с полем ввода. А вопросы о поездке можно писать прямо сюда.');
  if (cmd[1] === 'here' && !priv) return reply('ID этого чата: ' + m.chat.id + '\nВпиши его в колонку «Чат» своей поездки во вкладке «Поездки».');
  const trip = priv ? null : tripByChat_(m.chat.id), to = m.reply_to_message || {};
  if (trip) knowAuthor_(trip, m.from);
  const called = !!bot && (new RegExp('@' + bot + '\\b', 'i').test(text) || cleanNick_((to.from || {}).username) === bot);
  if (cmd[0] || !text || !(priv || called)) return;
  const where = trip || priv && myTrips_(m.from)[0];
  if (!where) return reply(priv ? 'Не нашёл поездку, где ты участник: попроси добавить тебя в её чат.' : 'Этот чат не привязан к поездке: /here покажет его ID.');
  let answer;
  try { answer = deepseek_(askContext_(where, m.from), (to.text ? 'В ответ на сообщение:\n' + to.text + '\n\n' : '') + text); }
  catch (err) { console.error('Ассистент: ' + (err && err.stack || err)); answer = 'Не получилось ответить, спроси ещё раз чуть позже.'; }
  reply(answer.slice(0, 4096));
}

// Очередь без ожидания: занятая не задерживает ответ, а записать можно и со следующим сообщением
function tryQueue_(fn) {
  const lock = LockService.getScriptLock();
  let locked = false;
  try { return fn(() => { if (locked) return; if (!lock.tryLock(0)) throw new Error('очередь на запись занята'); locked = true; reread_(); }); }
  finally { flushWrites_(); if (locked) lock.releaseLock(); }
}

// Свой кэш «автор известен»: иначе access_ читал бы таблицу на каждое сообщение чата
function knowAuthor_(trip, user) {
  const cache = CacheService.getScriptCache(), key = 'known' + trip.id + ':' + user.id;
  if (cache.get(key)) return;
  try {
    tryQueue_(write => access_(trip, user, write));
    cache.put(key, '1', 21600);
  } catch (err) { console.warn('Поездка ' + trip.id + ': автор не вписан — ' + err.message); }
}

// Telegram ID сюда не попадают: DeepSeek — чужой сервис, ему хватит имён и @ников
function askContext_(trip, user) {
  at_(trip);
  const people = readRows_('people', 'name'), me = person_(people, user);
  let debts;
  try {
    const rates = tryQueue_(write => rates_(trip, write)); // курсы пишутся раз в день — тогда и нужна очередь
    const b = balances_(readRows_('expenses', 'id'), readRows_('returns', 'id'), people.map(p => p.name));
    debts = debtText_(transfers_(b.balances, rates, trip.curs), people, trip.curs[0], rates, false);
  } catch (err) { debts = 'Долги сейчас не посчитать (' + err.message + ')'; }
  const time = v => { const n = minutes_(v); return n == null ? String(v) : Math.floor(n / 60) + ':' + pad2_(n % 60); };
  const plan = readRows_('plan', 'what').map(p => [isoOf_(p.date), time(p.time), p.what, p.where, p.link, p.tag].join(' | '));
  return [ASSISTANT_PROMPT,
    'Поездка: ' + trip.name,
    'Сейчас: ' + Utilities.formatDate(new Date(), trip.tz, 'yyyy-MM-dd HH:mm') + ' (' + trip.tz + ')',
    'Спрашивает: ' + (me ? me.name : user.first_name),
    'Участники: ' + people.map(p => p.name + (p.nick ? ' @' + cleanNick_(p.nick) : '')).join(', '),
    'План (' + Object.values(SHEETS.plan.cols).join(' | ') + '):\n' + (plan.join('\n') || 'пусто'),
    // shortcut: даты в «Инфо» уходят числом дней, как их отдаёт Sheets API; станет мешать — читать «Инфо» с FORMATTED_VALUE
    'Инфо:\n' + (tab_('info').map(r => r.join(' | ')).join('\n') || 'пусто'),
    debts].join('\n\n');
}

// HTTP-ошибка или пустой ответ — исключение: в чат уйдёт короткое «не получилось»
function deepseek_(system, question) {
  const res = UrlFetchApp.fetch('https://api.deepseek.com/chat/completions', {
    method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + prop_('DEEPSEEK_KEY') },
    payload: JSON.stringify({ model: 'deepseek-flash', messages: [{ role: 'system', content: system }, { role: 'user', content: question }] }),
  });
  const text = JSON.parse(res.getContentText()).choices[0].message.content.trim();
  if (!text) throw new Error('DeepSeek прислал пустой ответ');
  return text;
}
