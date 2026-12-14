// Триггер раз в 5 минут: утренний план и напоминания

// За сколько минут до события напоминать; пока — в момент события
const LEAD_MIN = 0;

// now — время запуска: тесты подставляют своё. Поездка читает только «План»; «Участников» — когда есть кого упомянуть
function tick_(now) {
  const t = now.getTime();
  trips_().filter(trip => !trip.done && trip.chat).forEach(trip => {
    try {
      const [day, hm] = stamp_(trip, now).split(' '), min = minutes_(hm);
      if (trip.start && day < trip.start || trip.end && day > trip.end) return;
      // Без времени — в начале: это дела на весь день
      const plan = readTab_(trip.sheet, SHEETS.plan, 'date').filter(e => isoOf_(e.date) === day && norm_(e.status) !== 'отменено')
        .map(e => Object.assign(e, { min: minutes_(e.time) })).sort((a, b) => (a.min == null ? -1 : a.min) - (b.min == null ? -1 : b.min));
      if (trip.morning != null && min >= trip.morning && prop_('PLAN_DAY_' + trip.id) !== day) {
        if (plan.length) tg_('sendMessage', { chat_id: trip.chat, text: 'План на ' + dmy_(day) + ':\n' + plan.map(e => eventLine_(e, false)).join('\n') });
        setProp_('PLAN_DAY_' + trip.id, day);
      }
      // shortcut: полночь — по часам поездки без перевода часов, и смотрим только события сегодня: событие в последние минуты
      // дня (с LEAD_MIN — в первые минуты завтра) не напомнится; понадобится — брать и соседний день
      const midnight = t - t % 6e4 - min * 6e4, at = e => midnight + e.min * 6e4, key = 'TICK_' + trip.id;
      // Окно прошлого запуска кончилось на TICK + LEAD_MIN. Не раньше 15 минут назад: первый запуск и запуск после простоя
      // не шлют пачкой прошедшее
      const from = Math.max((Number(prop_(key)) || 0) + LEAD_MIN * 6e4, t - 15 * 6e4);
      const due = plan.filter(e => e.min != null && from < at(e) && at(e) <= t + LEAD_MIN * 6e4);
      const people = due.some(e => String(e.tag + e.going).trim()) ? readTab_(trip.sheet, SHEETS.people, 'name') : [];
      due.forEach(e => {
        const who = tagged_(e.tag + ',' + e.going, people);
        const text = (html, name) => 'Напоминание: ' + eventLine_(e, html) + (who.length ? '\n' + who.map(name).join(', ') : '');
        sendSafe_({ chat_id: trip.chat, text: text(true, mention_) }, text(false, p => p.name));
      });
      setProp_(key, String(t));
    } catch (err) { console.error('Поездка ' + trip.id + ': ' + (err && err.stack || err)); }
  });
}

// «14:00 — Выезд, Аэропорт, ссылка»; без времени (e.min — null) — только текст. html — текст экранирован для parse_mode HTML
function eventLine_(e, html) {
  const text = [e.what, e.where, e.link].map(v => String(v).trim()).filter(Boolean).map(html ? html_ : String).join(', ');
  return e.min == null ? text : hhmm_(e.time) + ' — ' + text;
}

// «Кого тегнуть» и «Идут»: имена или @ники через запятую → люди из «Участников» без повторов; незнакомый — {name} как написан
function tagged_(tag, people) {
  return String(tag).split(',').map(s => s.trim()).filter(Boolean).map(s =>
    people.find(p => norm_(p.name) === norm_(s) || p.nick && cleanNick_(p.nick) === cleanNick_(s)) || { name: s })
    .filter((p, i, all) => all.findIndex(x => norm_(x.name) === norm_(p.name)) === i);
}
