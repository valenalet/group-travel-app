// Курсы ЦБ → «Курсы», запасной источник, свой курс

// Рублей за 1 по ЦБ — одни на все поездки, в кэше на час. Сайт ЦБ бывает закрыт для зарубежных адресов (сервер у Google) —
// тогда зеркало с теми же курсами. → { rub, day } (day — на какой день курс, ISO). Не ответили оба — null, и следующая попытка не раньше чем через час
function cbr_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('cbr');
  if (hit) return JSON.parse(hit);
  if (cache.get('cbrFail')) return null;
  const sources = {
    'ЦБ': () => {
      const t = UrlFetchApp.fetch('https://www.cbr.ru/scripts/XML_daily.asp').getContentText('windows-1251'), d = /<ValCurs[^>]*\bDate="(\d\d)\.(\d\d)\.(\d{4})"/.exec(t);
      return { rub: cbrXml_(t), day: d ? d[3] + '-' + d[2] + '-' + d[1] : '' };
    },
    'зеркало ЦБ': () => {
      const o = JSON.parse(UrlFetchApp.fetch('https://www.cbr-xml-daily.ru/daily_json.js').getContentText());
      return { rub: cbrJson_(o), day: String(o.Date || '').slice(0, 10) };
    },
  };
  for (const name of Object.keys(sources)) {
    try {
      const got = sources[name]();
      if (Object.keys(got.rub).length) {
        console.log('Курсы: ' + name);
        cache.put('cbr', JSON.stringify(got), 3600);
        return got;
      }
      console.warn('Курсы: ' + name + ' — в ответе нет валют');
    } catch (err) { console.warn('Курсы: ' + name + ' — ' + err.message); }
  }
  console.error('Курсы: ЦБ и зеркало не ответили — беру прежние, следующая попытка через час');
  cache.put('cbrFail', '1', 3600);
  return null;
}

// Курсы поездки → {VND: 1, USD: 25000, RUB: 320}: основной валюты за 1, свой курс главнее ЦБ. Делает её таблицу текущей.
// Курсы ЦБ берутся раз в день: «Обновлено» ≠ сегодня в поясе поездки — свежие в «Курсы». write() — встать в очередь (queue_),
// только когда есть что записать. ЦБ не ответил — прежние значения. Валюта без курса — ошибка
function rates_(trip, write) {
  at_(trip);
  const today = today_(trip);
  const row = c => readRows_('rates', 'cur').find(r => String(r.cur).trim().toUpperCase() === c);
  const stale = () => trip.curs.some(c => !row(c) || isoOf_(row(c).updated) !== today);
  const got = stale() && cbr_();
  if (got) write();
  if (got && stale()) { // после очереди таблица перечитана: курсы мог уже записать соседний запрос
    const main = mainRates_(got.rub, trip.curs);
    // У валюты, которой нет у ЦБ, тоже ставим «Обновлено»: иначе каждый запрос вставал бы в очередь
    trip.curs.forEach(c => { const r = row(c); writeRow_('rates', Object.assign(r ? { row: r.row } : { cur: c }, { cbr: main[c], updated: today, day: main[c] ? got.day : null })); });
  }
  const out = {};
  trip.curs.forEach((c, i) => {
    const r = row(c) || {};
    out[c] = i === 0 ? 1 : num_(r.own) > 0 ? num_(r.own) : num_(r.cbr); // вписанное руками бывает текстом: «25 400,5»
    if (!(out[c] > 0)) throw new Error('Нет курса ' + c + ': впиши свой курс во вкладку «Курсы»');
  });
  return out;
}
