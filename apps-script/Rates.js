// Курсы ЦБ → «Курсы», запасной источник, свой курс

// Рублей за 1 по ЦБ — одни на все поездки, в кэше на час. Сайт ЦБ бывает закрыт для зарубежных адресов (сервер у Google) —
// тогда зеркало с теми же курсами. Не ответили оба — null, и следующая попытка не раньше чем через час
function cbr_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('cbr');
  if (hit) return JSON.parse(hit);
  if (cache.get('cbrFail')) return null;
  const sources = {
    'ЦБ': () => cbrXml_(UrlFetchApp.fetch('https://www.cbr.ru/scripts/XML_daily.asp').getContentText('windows-1251')),
    'зеркало ЦБ': () => cbrJson_(JSON.parse(UrlFetchApp.fetch('https://www.cbr-xml-daily.ru/daily_json.js').getContentText())),
  };
  for (const name of Object.keys(sources)) {
    try {
      const rub = sources[name]();
      if (Object.keys(rub).length) {
        console.log('Курсы: ' + name);
        cache.put('cbr', JSON.stringify(rub), 3600);
        return rub;
      }
      console.warn('Курсы: ' + name + ' — в ответе нет валют');
    } catch (err) { console.warn('Курсы: ' + name + ' — ' + err.message); }
  }
  console.error('Курсы: ЦБ и зеркало не ответили — беру прежние, следующая попытка через час');
  cache.put('cbrFail', '1', 3600);
  return null;
}

// Курсы поездки → {VND: 1, USD: 25000, RUB: 320}: основной валюты за 1, свой курс главнее ЦБ. Делает её таблицу текущей.
// Курсы ЦБ берутся раз в день: «Обновлено» ≠ сегодня в поясе поездки — свежие в «Курсы». write() — встать в очередь (Api.js),
// только когда есть что записать. ЦБ не ответил — прежние значения. Валюта без курса — ошибка
function rates_(trip, write) {
  at_(trip);
  const today = today_(trip);
  const row = c => readRows_('rates', 'cur').find(r => String(r.cur).trim().toUpperCase() === c);
  const stale = () => trip.curs.some(c => !row(c) || isoOf_(row(c).updated) !== today);
  const rub = stale() && cbr_();
  if (rub) write();
  if (rub && stale()) { // после очереди таблица перечитана: курсы мог уже записать соседний запрос
    const main = mainRates_(rub, trip.curs);
    // У валюты, которой нет у ЦБ, тоже ставим «Обновлено»: иначе каждый запрос вставал бы в очередь
    trip.curs.forEach(c => { const r = row(c); writeRow_('rates', Object.assign(r ? { row: r.row } : { cur: c }, { cbr: main[c], updated: today })); });
  }
  // Вписанное руками бывает текстом: «25 400,5»
  const num = v => Number(String(v).replace(/\s/g, '').replace(',', '.'));
  const out = {};
  trip.curs.forEach((c, i) => {
    const r = row(c) || {};
    out[c] = i === 0 ? 1 : num(r.own) > 0 ? num(r.own) : num(r.cbr);
    if (!(out[c] > 0)) throw new Error('Нет курса ' + c + ': впиши свой курс во вкладку «Курсы»');
  });
  return out;
}
