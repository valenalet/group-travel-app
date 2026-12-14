// Webhook: /start, привязка чата, /here, голоса в опросах, автор сообщения → «Участники», ассистент DeepSeek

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
  if (update.poll_answer) return botPollAnswer_(update.poll_answer);
  if (!m || !m.from || m.from.is_bot) return;
  const text = m.text || '', priv = m.chat.type === 'private', bot = cleanNick_(prop_('BOT_USERNAME'));
  const reply = t => tg_('sendMessage', { chat_id: m.chat.id, text: t, reply_to_message_id: m.message_id });
  const cmd = /^\/(\w+)(?:@(\w+))?/.exec(text) || [];
  if (cmd[2] && cleanNick_(cmd[2]) !== bot) return; // команда другому боту в том же чате
  if (cmd[1] === 'start' && priv) return reply('Привет! Расходы, долги и план поездки — в приложении: открой его кнопкой рядом с полем ввода. А вопросы о поездке можно писать прямо сюда.');
  const bind = cmd[1] === 'start' && /^\S+\s+trip(\S+)/.exec(text); // так приходит ссылка startgroup=trip<ID> из приложения
  if (bind) return reply(botBindChat_(bind[1], m.chat.id, m.from));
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

// /start trip<ID> в группе → ID чата в «Поездки»; возвращает ответ в чат
function botBindChat_(id, chat, user) {
  const trip = tripById_(id), other = tripByChat_(chat);
  if (!trip || trip.done) return 'Не нашёл такую поездку, или она уже завершена.';
  if (!allowed_(trip, user)) return 'Привязать чат может только участник поездки.';
  if (other && other.id !== trip.id) return 'Этот чат уже привязан к поездке «' + other.name + '». Для новой поездки заведи отдельную группу или отметь ту поездку завершённой.';
  try { queue_(10000, write => { write(); saveTripRow_({ id: trip.id, chat: String(chat) }); }); }
  catch (err) { return 'Не получилось привязать чат (' + err.message + '), попробуй ещё раз.'; }
  return 'Чат привязан к поездке «' + trip.name + '»: сюда будут приходить план дня, напоминания и опросы';
}

// Голос в опросе «Пойду / Не пойду» (POLL_<опрос> = <поездка>:<событие>) → «Идут» / «Не идут»; пустой голос — отозван
function botPollAnswer_(a) {
  const [tripId, id] = (prop_('POLL_' + a.poll_id) || '').split(':'), trip = id && tripById_(tripId);
  if (!trip || trip.done || !a.user) return;
  // Ждём очередь: второй раз Telegram этот голос не пришлёт
  queue_(10000, write => {
    const name = access_(trip, a.user, write); // до write(): getChatMember для нового человека идёт вне очереди
    write();
    const e = readRows_('plan', 'id').find(r => String(r.id).trim() === id);
    if (!e) return;
    const others = v => String(v).split(',').map(s => s.trim()).filter(s => s && norm_(s) !== norm_(name));
    const going = others(e.going), notGoing = others(e.notGoing), vote = a.option_ids[0];
    if (vote === 0) going.push(name);
    if (vote === 1) notGoing.push(name);
    writeRow_('plan', { row: e.row, going: going.join(', '), notGoing: notGoing.join(', ') });
  });
}

// Свой кэш «автор известен»: иначе access_ читал бы таблицу на каждое сообщение чата
function knowAuthor_(trip, user) {
  const cache = CacheService.getScriptCache(), key = 'known' + trip.id + ':' + user.id;
  if (cache.get(key)) return;
  try {
    queue_(0, write => access_(trip, user, write)); // без ожидания: занятая очередь не задерживает ответ
    cache.put(key, '1', 21600);
  } catch (err) { console.warn('Поездка ' + trip.id + ': автор не вписан — ' + err.message); }
}

// Telegram ID сюда не попадают: DeepSeek — чужой сервис, ему хватит имён и @ников
function askContext_(trip, user) {
  at_(trip);
  const people = readRows_('people', 'name'), me = person_(people, user);
  let debts;
  // Курсы пишутся раз в день — тогда и нужна очередь, без ожидания
  try { debts = tripDebts_(trip, queue_(0, write => rates_(trip, write)), trip.curs[0], false); }
  catch (err) { debts = 'Долги сейчас не посчитать (' + err.message + ')'; }
  const plan = readRows_('plan', 'what').filter(p => norm_(p.status) !== 'отменено')
    // событие — одна строка: переносы в комментарии — пробелами
    .map(p => [isoOf_(p.date), hhmm_(p.time), p.what, p.where, p.link, p.tag, p.going, p.notGoing, String(p.note).replace(/\s*\n\s*/g, ' ')].join(' | '));
  return [ASSISTANT_PROMPT,
    'Поездка: ' + trip.name,
    'Сейчас: ' + stamp_(trip) + ' (' + trip.tz + ')',
    'Спрашивает: ' + (me ? me.name : user.first_name),
    'Участники: ' + going_(people).map(p => p.name + (p.nick ? ' @' + cleanNick_(p.nick) : '')).join(', '),
    'План (' + ['date', 'time', 'what', 'where', 'link', 'tag', 'going', 'notGoing', 'note'].map(k => SHEETS.plan.cols[k]).join(' | ') + '):\n' + (plan.join('\n') || 'пусто'),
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
