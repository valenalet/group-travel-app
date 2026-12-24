// Подделки Google, Telegram, ЦБ и DeepSeek: гоняют настоящий apps-script/*.js в node (tests/*.test.mjs)
// и в браузере (тестовый режим страницы). Таблицы — в памяти по ID, Sheets API отдаёт даты числом дней, как настоящий.
(function (root) {
  'use strict';
  // Всё, что код только оформляет (жирный шрифт, окна, меню), принимает любые вызовы и ничего не делает
  const noop = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : noop()), apply: () => noop() });
  const isDate = v => Object.prototype.toString.call(v) === '[object Date]';
  const signed = b => (b > 127 ? b - 256 : b);
  const response = (code, text) => ({ getResponseCode: () => code, getContentText: () => text });

  // Образцы ЦБ, курсы выдуманные: рублей за Nominal единиц. В обоих 1 USD = 25 000 VND, а рубль разный (320 и 250 VND) — видно, какой сработал
  const CBR_XML = '<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="13.12.2026" name="Foreign Currency Market">' +
    '<Valute ID="R01235"><NumCode>840</NumCode><CharCode>USD</CharCode><Nominal>1</Nominal><Name>Доллар США</Name><Value>78,1250</Value><VunitRate>78,125</VunitRate></Valute>' +
    '<Valute ID="R01239"><NumCode>978</NumCode><CharCode>EUR</CharCode><Nominal>1</Nominal><Name>Евро</Name><Value>90,5000</Value><VunitRate>90,5</VunitRate></Valute>' +
    '<Valute ID="R01150"><NumCode>704</NumCode><CharCode>VND</CharCode><Nominal>10000</Nominal><Name>Вьетнамских донгов</Name><Value>31,2500</Value><VunitRate>0,003125</VunitRate></Valute>' +
    '</ValCurs>';
  const CBR_JSON = JSON.stringify({ Date: '2026-12-13T11:30:00+03:00', Valute: {
    USD: { CharCode: 'USD', Nominal: 1, Value: 100 },
    EUR: { CharCode: 'EUR', Nominal: 1, Value: 110 },
    VND: { CharCode: 'VND', Nominal: 10000, Value: 40 },
  } });

  // opts.crypto — node:crypto для HMAC и SHA-256 (в браузере не нужен: тестовый режим идёт мимо подписи).
  // opts.console — куда ещё писать журнал (он копится в logs всегда)
  function create(opts) {
    opts = opts || {};
    const books = {}, props = {}, cache = {}, sent = [], triggers = [], logs = [];
    // waitLock падает, tryLock даёт false, пока busy; taken — сколько раз вставали в очередь
    const lock = { busy: false, taken: 0 };
    // Telegram: members['<чат>:<user>'] — статус в чате (нет — 'left'); fail[метод] — текст ошибки или функция (payload) → текст или ничего
    // photos[user] — его фото в Telegram: JPEG в base64 (нет — фото нет или оно скрыто настройками)
    const members = {}, fail = {}, photos = {};
    // Сайты: что ответят (null — недоступен, fetch бросает); log — все запросы к ним, кроме Telegram
    const web = { cbr: CBR_XML, cbrJson: CBR_JSON, deepseek: 'Ответ ассистента', log: [] };

    function makeSheet(name) {
      const rows = [];
      const row = r => (rows[r - 1] = rows[r - 1] || []);
      return {
        name, rows,
        getName: () => name,
        getLastRow: () => rows.length,
        getRange: (r, c) => ({
          setValue: x => { row(r)[c - 1] = x; return noop(); },
          setValues: v => { v.forEach((vals, i) => vals.forEach((x, j) => { row(r + i)[c - 1 + j] = x; })); return noop(); },
        }),
        setFrozenRows: () => {},
      };
    }
    // Таблица на Диске по ID (создаёт, если нет). Новая таблица Google — с пустым «Лист1»
    function book(id) {
      if (books[id]) return books[id];
      const tabs = {};
      books[id] = {
        tabs,
        getId: () => id,
        getUrl: () => 'https://example.com/spreadsheets/d/' + id + '/edit',
        getSheetByName: n => tabs[n] || null,
        insertSheet: n => { if (tabs[n]) throw new Error('Лист «' + n + '» уже есть'); return (tabs[n] = makeSheet(n)); },
        deleteSheet: sh => { delete tabs[sh.getName()]; },
      };
      books[id].insertSheet('Лист1');
      return books[id];
    }
    book('main'); // главная таблица: к ней привязан скрипт

    // Sheets API: даты — числом дней с 30.12.1899, пустые хвосты строк и пустые строки в конце не отдаются
    const serial = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) / 864e5 + 25569;
    const apiValues = rows => {
      const out = rows.map(r => {
        const a = Array.from(r, v => (isDate(v) ? serial(v) : v == null ? '' : v));
        while (a.length && a[a.length - 1] === '') a.pop();
        return a;
      });
      while (out.length && !out[out.length - 1].length) out.pop();
      return out.length ? out : undefined;
    };
    const rowsAt = (id, name) => {
      if (!books[id]) throw new Error('Requested entity was not found: ' + id);
      if (!books[id].tabs[name]) throw new Error('Unable to parse range: ' + name);
      return books[id].tabs[name].rows;
    };
    const whole = range => {
      const m = /^'(.+)'$/.exec(range);
      if (!m) throw new Error('Подделка читает только вкладку целиком, а не ' + range);
      return m[1];
    };
    // Как ввод руками (USER_ENTERED): «2026-12-13» и «2026-12-13 08:05» — даты, «123» — число (длинное — с потерей цифр), ' впереди — текст без него.
    // Формул код не пишет: текст с = + - @ впереди без ' стал бы формулой — это ошибка в коде
    const entered = v => {
      if (isDate(v)) throw new Error('Date уйдёт в Sheets API строкой ISO: пиши дату текстом yyyy-MM-dd');
      if (typeof v !== 'string') return v;
      if (v[0] === "'") return v.slice(1);
      if (/^[=+\-@]/.test(v)) throw new Error('Стало бы формулой: ' + v);
      if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
      const m = v.match(/^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d)(?::(\d\d))?)?$/);
      return m ? new Date(m[1], m[2] - 1, m[3], m[4] || 0, m[5] || 0, m[6] || 0) : v;
    };
    // 'Вкладка'!R5C2:R5C16. append пишет в указанную строку и падает, если там уже есть данные — значит, номер строки посчитан неверно
    const apiWrite = (id, range, values, append) => {
      const [, name, row, col] = range.match(/^'(.+)'!R(\d+)C(\d+):/);
      const rows = rowsAt(id, name);
      values.forEach((vals, i) => {
        const r = Number(row) - 1 + i;
        if (append && (rows[r] || []).some(v => v !== '' && v != null)) throw new Error('append перезаписал бы строку ' + (r + 1));
        while (rows.length <= r) rows.push([]);
        vals.forEach((v, j) => { rows[r][Number(col) - 1 + j] = entered(v); });
      });
    };
    const Sheets = { Spreadsheets: { Values: {
      get: (id, range) => ({ values: apiValues(rowsAt(id, whole(range))) }),
      batchGet: (id, o) => ({ valueRanges: o.ranges.map(r => ({ values: apiValues(rowsAt(id, whole(r))) })) }),
      batchUpdate: (body, id) => body.data.forEach(d => apiWrite(id, d.range, d.values, false)),
      append: (body, id, range) => apiWrite(id, range, body.values, true),
    } } };

    let msgSeq = 100, pollSeq = 0, sheetSeq = 0;
    function telegram(method, p) {
      sent.push(Object.assign({ method }, p));
      const why = typeof fail[method] === 'function' ? fail[method](p) : fail[method];
      if (why) return response(400, JSON.stringify({ ok: false, error_code: 400, description: why }));
      // ID опроса у Telegram — строка из 19 цифр: числом в таблице она потеряла бы последние
      const result = method === 'sendMessage' ? { message_id: ++msgSeq }
        : method === 'sendPoll' ? { message_id: ++msgSeq, poll: { id: '5' + String(++pollSeq).padStart(18, '0') } }
        : method === 'getMe' ? { id: 999, is_bot: true, username: 'test_trip_bot' }
        : method === 'getChatMember' ? { status: members[p.chat_id + ':' + p.user_id] || 'left', user: { id: p.user_id } }
        // размеры фото — от меньшего к большему, как у Telegram
        : method === 'getUserProfilePhotos' ? { total_count: photos[p.user_id] ? 1 : 0,
          photos: photos[p.user_id] ? [[{ file_id: 's' + p.user_id, width: 160, height: 160 }, { file_id: 'b' + p.user_id, width: 640, height: 640 }]] : [] }
        : method === 'getFile' ? { file_id: p.file_id, file_path: 'photos/' + p.file_id + '.jpg' }
        : true;
      return response(200, JSON.stringify({ ok: true, result }));
    }
    function fetch(url, o) {
      o = o || {};
      const payload = /json/.test(o.contentType || '') ? JSON.parse(o.payload) : o.payload;
      const host = url.split('/')[2].replace(/^www\./, '');
      if (host === 'api.telegram.org' && url.includes('/file/')) { // файл из getFile: photos/s1.jpg
        const b64 = photos[url.match(/(\d+)\.jpg$/)[1]];
        return { getResponseCode: () => 200, getBlob: () => ({ getBytes: () => Array.from(atob(b64), c => signed(c.charCodeAt(0))) }) };
      }
      if (host === 'api.telegram.org') return telegram(url.split('/').pop(), payload);
      web.log.push({ url, payload });
      const text = {
        'cbr.ru': web.cbr,
        'cbr-xml-daily.ru': web.cbrJson,
        'api.deepseek.com': web.deepseek == null ? null : JSON.stringify({ choices: [{ message: { role: 'assistant', content: web.deepseek } }] }),
      }[host];
      if (text === undefined) throw new Error('Нет подделки для ' + url);
      if (text === null) throw new Error('Address unavailable: ' + url);
      return response(200, text);
    }

    const needCrypto = () => { if (!opts.crypto) throw new Error('Подпись в тестовом режиме страницы не проверяется'); return opts.crypto; };
    const bytes = x => (typeof x === 'string' ? new TextEncoder().encode(x) : Uint8Array.from(x, b => b & 255));
    const out = opts.console || console, con = {};
    ['log', 'warn', 'error'].forEach(k => { con[k] = (...a) => { logs.push(a.join(' ')); out[k](...a); }; });
    const PARTS = { yyyy: 'year', MM: 'month', dd: 'day', HH: 'hour', mm: 'minute', ss: 'second' };

    const globals = {
      console: con,
      PropertiesService: { getScriptProperties: () => ({
        getProperties: () => Object.assign({}, props),
        getProperty: k => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
        deleteProperty: k => { delete props[k]; },
      }) },
      // Срок жизни не считается: «прошло время» в тесте — удалить ключ из cache
      CacheService: { getScriptCache: () => ({
        get: k => (k in cache ? cache[k] : null),
        put: (k, v) => { cache[k] = String(v); },
        remove: k => { delete cache[k]; },
      }) },
      LockService: { getScriptLock: () => ({
        waitLock: () => { if (lock.busy) throw new Error('Lock timeout'); lock.taken++; },
        tryLock: () => (lock.busy ? false : (lock.taken++, true)),
        releaseLock: () => {},
      }) },
      Utilities: {
        DigestAlgorithm: { SHA_256: 'sha256' },
        // Как в Apps Script: дата и часы в поясе tz
        formatDate: (d, tz, p) => {
          const t = {};
          new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).forEach(x => { t[x.type] = x.value; });
          return p.replace(/yyyy|MM|dd|HH|mm|ss/g, k => t[PARTS[k]]);
        },
        newBlob: s => ({ getBytes: () => Array.from(bytes(s), signed) }),
        base64Encode: b => btoa(Array.from(b, x => String.fromCharCode(x & 255)).join('')),
        computeDigest: (alg, s) => Array.from(needCrypto().createHash(alg).update(bytes(s)).digest(), signed),
        computeHmacSha256Signature: (value, key) => Array.from(needCrypto().createHmac('sha256', bytes(key)).update(bytes(value)).digest(), signed),
      },
      UrlFetchApp: { fetch, fetchAll: reqs => reqs.map(r => fetch(r.url, r)) },
      SpreadsheetApp: {
        openById: id => { if (!books[id]) throw new Error('Нет доступа к таблице ' + id); return books[id]; },
        // Новая таблица на Диске: с пустым «Лист1», title — её название
        create: title => { let id; do id = 'sheet-' + ++sheetSeq; while (books[id]); return Object.assign(book(id), { title }); },
        getActive: () => books.main,
        flush: () => {},
        getUi: noop,
      },
      Sheets,
      // Триггеры по времени; everyMinutes, как настоящий, принимает только 1, 5, 10, 15 и 30
      ScriptApp: {
        getProjectTriggers: () => triggers.slice(),
        deleteTrigger: t => triggers.splice(triggers.indexOf(t), 1),
        newTrigger: fn => ({ timeBased: () => ({ everyMinutes: n => ({ create: () => {
          if (![1, 5, 10, 15, 30].includes(n)) throw new Error('everyMinutes: ' + n);
          const t = { fn, minutes: n, getHandlerFunction: () => fn };
          triggers.push(t);
          return t;
        } }) }) }),
      },
      ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => { const res = { text, setMimeType: () => res }; return res; } },
      HtmlService: { createHtmlOutput: s => s },
    };

    // Строки вкладки как в Sheets (первая — заголовки); нет таблицы или вкладки — undefined
    const tab = (id, name) => books[id] && books[id].tabs[name] && books[id].tabs[name].rows;
    // Строка по заголовкам, как вписал бы человек: addRow('trip-1', 'Участники', { Имя: 'Аня', 'Telegram ID': 1 })
    const addRow = (id, name, o) => {
      const rows = tab(id, name);
      Object.keys(o).forEach(h => { if (!rows[0].includes(h)) throw new Error('Нет колонки «' + h + '» во вкладке «' + name + '»'); });
      rows.push(rows[0].map(h => (h in o ? o[h] : '')));
    };
    // Строки данных объектами { заголовок: значение }
    const rowsOf = (id, name) => { const rows = tab(id, name); return rows.slice(1).map(r => Object.fromEntries(rows[0].map((h, i) => [h, r[i] == null ? '' : r[i]]))); };

    return { globals, props, cache, lock, sent, members, fail, photos, web, triggers, logs, books, book, tab, addRow, rowsOf };
  }

  // Новый запуск скрипта, как каждый запрос в Apps Script: кэши уровня файла пустые, данные — в подделках.
  // sources — тексты apps-script/*.js в любом порядке. Возвращает все функции и константы верхнего уровня
  function load(sources, globals) {
    const names = Object.keys(globals), code = sources.join('\n;\n');
    const own = new Set(Array.from(code.matchAll(/^(?:function|const)\s+([\w$]+)/gm), m => m[1]));
    return new Function(...names, code + '\nreturn { ' + Array.from(own).join(', ') + ' };')(...names.map(n => globals[n]));
  }

  const Fakes = { create, load };
  if (typeof module !== 'undefined' && module.exports) module.exports = Fakes;
  else root.Fakes = Fakes;
})(this);
