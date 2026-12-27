// Картинки «Кто едет»: люди поездки — кружками на рисунке, рисунок меняется каждый день. Сейчас набор один — Вьетнам (Scenes.vn).
// Scenes.vn — [сцена, название на экране «Фон»]. Сцена — (люди, ширина) → [высота, HTML]. Человек — { ava: кружок, nm: имя (HTML), act: атрибуты кнопки или '' }: с act кружок — кнопка
// (страница человека), без — просто кружок. Рисует всё SVG, картинок-файлов нет. Места у каждой сцены свои, дальние люди меньше.
// Слои по порядку: фон, что за человеком, кружок, что перед ним; подписи — поверх всего (.scene .nm)
(function () {
  'use strict';
  const COLORS = ['#e63946', '#2a9d8f', '#f4a261', '#457b9d', '#d1495b', '#8a5cf6', '#e9a23b', '#1d7874'];
  const LIGHT = '0 0 2px #fff, 0 0 3px #fff', DARK = '0 1px 2px rgba(0,0,0,.5)';
  const svg = (W, H, body) => `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${body}</svg>`;
  // кружок с центром (x, y) и размером s в рамке ring; подпись — серединой верха в (lx, ly)
  const seat = (p, x, y, s, ring, rw, lx, ly, color, shadow) => {
    s = Math.round(s);
    const L = Math.round(x - s / 2), T = Math.round(y - s / 2), tag = p.act ? 'button' : 'span';
    return `<${tag} class="who" ${p.act} style="left:${L}px;top:${T}px;width:${s}px;height:${s}px;font-size:${Math.round(s * 0.45)}px;box-shadow:0 0 0 ${rw}px ${ring},0 1px 3px rgba(0,0,0,.3)">` +
      `${p.ava}<span class="nm" style="left:${Math.round(lx) - L}px;top:${Math.round(ly) - T}px;color:${color};text-shadow:${shadow}">${p.nm}</span></${tag}>`;
  };
  // места [доля ширины, y, …] → люди по порядку, отсортированные сверху вниз: ближние рисуются поверх
  const place = (ps, SPOTS) => ps.map((p, i) => ({ p, i, s: SPOTS[i % SPOTS.length] })).sort((a, b) => a.s[1] - b.s[1]);
  const cloud = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})" fill="#fff"><circle r="7"/><circle cx="9" cy="-3" r="9"/><circle cx="19" cy="1" r="6"/><rect x="-7" width="32" height="7" rx="3.5"/></g>`;
  const bird = (x, y, k = 1, c = '#5b6b78') => `<path d="M${x - 4 * k} ${y - 1.5 * k} q ${2 * k} ${-2 * k} ${4 * k} ${1.5 * k} q ${2 * k} ${-3.5 * k} ${4 * k} ${-1.5 * k}" stroke="${c}" stroke-width="1.2" fill="none" stroke-linecap="round"/>`;
  const palm = (x, y, k = 1) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M0 0 Q 1 -11 5 -20" stroke="#8a6a3c" stroke-width="2.4" fill="none" stroke-linecap="round"/>` +
    [[-13, 5], [-10, -4], [2, -9], [12, -4], [14, 5]].map(([dx, dy]) => `<path d="M5 -20 q ${dx * 0.5} ${Math.min(dy, 0) - 6} ${dx} ${dy}" stroke="#3f9a52" stroke-width="2.6" fill="none" stroke-linecap="round"/>`).join('') + '</g>';
  const ripple = (x, y, c = '#fff', o = 0.55) => `<path d="M${x - 7} ${y} q3.5 -3 7 0 q3.5 3 7 0" stroke="${c}" stroke-opacity="${o}" stroke-width="1.2" fill="none"/>`;

  // Серпантин в рисовых террасах: у каждого на багажнике своё (чемодан, цветы, шарики, фрукты, коробки), в поле буйвол и крестьянин
  function moto(ps, W) {
    const H = 118, road = `M-20 101 C ${W * 0.45} 104 ${W - 8} 102 ${W - 14} 79 C ${W - 20} 58 ${W * 0.78} 54 ${W * 0.5} 54 S 30 50 -20 48`;
    const buffalo = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-7 0 v5 M-3 0 v5 M5 0 v5 M8 0 v5" stroke="#4a4744" stroke-width="2"/><ellipse cx="0" cy="-2" rx="10" ry="5.5" fill="#5d5a57"/>
      <ellipse cx="-11" cy="-4" rx="4" ry="3.2" fill="#5d5a57"/><path d="M-14 -6 q -5 -2 -3 -6 M-9 -6 q 4 -2 2 -6" stroke="#4a4744" stroke-width="1.6" fill="none" stroke-linecap="round"/>
      <path d="M9 -4 q 4 1 3 5" stroke="#4a4744" fill="none"/><g transform="translate(3 -8)"><ellipse rx="3.2" ry="2.2" fill="#fff"/><circle cx="-2.6" cy="-1.8" r="1.4" fill="#fff"/><path d="M-3.8 -1.8 l -2 0.4" stroke="#f0b33b"/></g></g>`;
    const farmer = (x, y) => `<g transform="translate(${x} ${y})"><path d="M0 0 L -2 -7 M3 0 L 2 -7" stroke="#3b4a6b" stroke-width="1.6"/><path d="M-3 -7 Q 0 -13 7 -12 L 6 -7 Z" fill="#4f7fbf"/>
      <circle cx="8" cy="-11" r="2.2" fill="#d9a77a"/><path d="M2 -12 L 8 -18 L 14 -12 Z" fill="#f3d27a" stroke="#d6aa45" stroke-width=".8" stroke-linejoin="round"/><path d="M7 -8 L 10 -2" stroke="#d9a77a" stroke-width="1.2"/>
      <path d="M9 -1 q 1 -3 2 0 M12 -1 q 1 -3 2 0 M-6 -1 q 1 -3 2 0" stroke="#5fae3c" fill="none"/></g>`;
    const house = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-6 0 v5 M6 0 v5" stroke="#7a5a3a"/><rect x="-8" y="-6" width="16" height="7" fill="#b98a56"/><path d="M-11 -5 L 0 -12 L 11 -5 Z" fill="#6b4a2e"/></g>`;
    // что везут на багажнике, в координатах байка (зад — слева)
    const CARGO = ['', 'bag', 'flowers', 'balloons', 'fruit', 'boxes', 'bag', 'flowers'];
    const cargo = (t, c) => ({
      bag: `<rect x="-46" y="-48" width="17" height="19" rx="3" fill="${c}"/><path d="M-42 -48 v-5 h9 v5" stroke="#333" stroke-width="2" fill="none"/><path d="M-46 -39 h17" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>`,
      flowers: '<path d="M-34 -30 L -42 -52 M-34 -30 L -34 -56 M-34 -30 L -50 -46" stroke="#4f9a3c" stroke-width="2.4"/>' +
        [[-42, -54, '#ff6fa3'], [-34, -59, '#ffd23f'], [-50, -48, '#ff8c42'], [-44, -44, '#fff']].map(([x, y, f]) => `<circle cx="${x}" cy="${y}" r="5.5" fill="${f}" stroke="#e05585" stroke-width="1"/>`).join(''),
      balloons: '<path d="M-30 -30 L -44 -82 M-30 -30 L -32 -90 M-30 -30 L -56 -74" stroke="#666" stroke-width="1.2"/>' +
        [[-44, -88, '#ff5c5c'], [-32, -96, '#ffd23f'], [-56, -80, '#4dabf7']].map(([x, y, f]) => `<ellipse cx="${x}" cy="${y}" rx="7.5" ry="9" fill="${f}"/><ellipse cx="${x - 2.5}" cy="${y - 3}" rx="2" ry="3" fill="#fff" opacity=".5"/>`).join(''),
      fruit: '<path d="M-50 -34 h24 l -3 8 h-18 Z" fill="#b07b3e"/>' + [[-46, -37, '#ffa630'], [-38, -38, '#f9d423'], [-30, -37, '#ff7b29'], [-42, -44, '#ff7b29'], [-34, -45, '#9ccc3c']].map(([x, y, f]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="${f}"/>`).join(''),
      boxes: '<rect x="-50" y="-45" width="23" height="16" fill="#c9a06a" stroke="#a37a45"/><rect x="-47" y="-60" width="18" height="15" fill="#d6b07a" stroke="#a37a45"/><path d="M-38.5 -45 v16 M-38 -60 v15" stroke="#a37a45"/>',
    }[t] || '');
    let out = svg(W, H, `<rect width="${W}" height="${H}" fill="#fdebc8"/><circle cx="${W * 0.47}" cy="10" r="7" fill="#ffcf5c"/>
      <path d="M0 22 L ${W * 0.08} 12 L ${W * 0.16} 19 L ${W * 0.3} 6 L ${W * 0.42} 17 L ${W * 0.58} 9 L ${W * 0.72} 18 L ${W * 0.85} 7 L ${W} 15 V 30 H 0 Z" fill="#d3e3c8" stroke="#d3e3c8" stroke-width="4" stroke-linejoin="round"/>
      <path d="M0 24 C ${W * 0.15} 12 ${W * 0.3} 18 ${W * 0.45} 14 S ${W * 0.8} 8 ${W} 20 V 36 H 0 Z" fill="#b7d9a0"/><rect y="26" width="${W}" height="${H - 26}" fill="#a8db7c"/>
      ${palm(W * 0.4, 28, 0.55)}${palm(W * 0.67, 27, 0.6)}${house(W * 0.93, 24)}` +
      [33, 41, 70, 80, 90, 113].map((y, i) => `<path d="M0 ${y} C ${W * 0.3} ${y - 4 - i / 2} ${W * 0.6} ${y + 4} ${W} ${y - 3}" stroke="${i % 2 ? '#c3e89c' : '#92cc63'}" stroke-width="${1.5 + (i % 3) * 0.8}" fill="none"/>`).join('') +
      `${buffalo(W * 0.6, 86)}${farmer(W * 0.26, 90)}
      <path d="${road}" stroke="#d9cfbb" stroke-width="13" fill="none"/><path d="${road}" stroke="#fff" stroke-width="1.2" stroke-dasharray="6 6" fill="none"/>`);
    // [x, земля, масштаб, едет влево]: по очереди низ/верх, восьмой и седьмой — на развороте и с краю
    const SPOTS = [[0.42, 105, 0.58, 0], [0.53, 57, 0.47, 1], [0.13, 105, 0.58, 0], [0.27, 55, 0.47, 1], [0.71, 105, 0.58, 0], [0.8, 58, 0.47, 1], [1, 84, 0.52, 0], [0.06, 52, 0.45, 1]];
    place(ps, SPOTS).forEach(({ p, i, s: [fx, y, k, left] }) => {
      const x = Math.min(fx * W, W - 17), c = COLORS[i % COLORS.length], g = `transform="translate(${x} ${y}) scale(${left ? -k : k} ${k})"`;
      out += svg(W, H, `<g ${g}><ellipse cx="2" cy="1" rx="30" ry="4" fill="#000" opacity=".12"/><circle cx="-36" cy="-8" r="4" fill="#fff" opacity=".7"/><circle cx="-44" cy="-12" r="3" fill="#fff" opacity=".5"/>
        ${cargo(CARGO[i % CARGO.length], COLORS[(i + 3) % COLORS.length])}
        <circle cx="-16" cy="-8.5" r="8.5" fill="#2b2b2b"/><circle cx="-16" cy="-8.5" r="3" fill="#bbb"/><circle cx="19" cy="-8.5" r="8.5" fill="#2b2b2b"/><circle cx="19" cy="-8.5" r="3" fill="#bbb"/>
        <path d="M-28 -12 C -28 -26 -18 -29 -6 -27 L 6 -17 L 14 -17 L 22 -12 Z" fill="${c}"/><path d="M19 -8 L 12 -40" stroke="${c}" stroke-width="5" stroke-linecap="round"/>
        <path d="M7 -41 L 18 -43" stroke="#2b2b2b" stroke-width="3" stroke-linecap="round"/><circle cx="16" cy="-32" r="2.6" fill="#ffe08a"/>
        <rect x="-24" y="-33" width="20" height="5" rx="2.5" fill="#2b2b2b"/></g>`);
      out += seat(p, x + (left ? 12 : -12) * k, y - 51 * k, 40 * k, '#fff', 2, x, y + 1, '#5b4a2e', '0 0 3px #d9cfbb');
      out += svg(W, H, `<g ${g}><path d="M-41 -73 L 17 -73 L -12 -94 Z" fill="#f3d27a" stroke="#d6aa45" stroke-width="1.5" stroke-linejoin="round"/></g>`); // нон ла
    });
    return [H, out];
  }

  // Хойан ночью: фонарики на гирлянде над крышами старого города, внизу река с отражениями и плавучими свечками
  function lanterns(ps, W) {
    const n = ps.length, s = n > 5 ? 22 : 24, H = 118, str = x => 6 + 48 * (x / W) * (1 - x / W), base = H - 14;
    let defs = '<defs>', back = '', front = '', people = '', refl = '';
    ps.forEach((p, i) => {
      const x = ((i + 0.5) / n) * W, c = COLORS[i % COLORS.length], sy = str(x), y0 = sy + (i % 2 ? 28 : 4), rx = s * 0.8, ry = s * 0.86, cy = y0 + 4 + ry;
      defs += `<radialGradient id="lg${i}"><stop offset="0" stop-color="${c}" stop-opacity=".5"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
      back += `<circle cx="${x}" cy="${cy}" r="${s * 1.5}" fill="url(#lg${i})"/><path d="M${x} ${sy} V ${y0}" stroke="#c9a66b"/><ellipse cx="${x}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c}"/>
        <ellipse cx="${x}" cy="${cy}" rx="${rx * 0.72}" ry="${ry}" fill="none" stroke="#000" stroke-opacity=".18"/>`;
      front += `<rect x="${x - s * 0.33}" y="${y0}" width="${s * 0.66}" height="4" rx="1.5" fill="#c9a66b"/><rect x="${x - s * 0.28}" y="${cy + ry - 2}" width="${s * 0.56}" height="4" rx="1.5" fill="#c9a66b"/>
        <path d="M${x} ${cy + ry + 2} v4" stroke="#c9a66b"/><path d="M${x - 1.6} ${cy + ry + 5} h3.2 l .8 4 h-4.8 Z" fill="${c}"/>`;
      people += seat(p, x, cy, s, 'rgba(255,255,255,.55)', 2, x, cy + ry + 10, '#fff', DARK);
      refl += [0, 4, 8].map((d, j) => `<path d="M${x - 7 + j * 2} ${base + 4 + d} h${14 - j * 4}" stroke="${c}" stroke-opacity="${0.55 - j * 0.15}" stroke-width="2" stroke-linecap="round"/>`).join('');
    });
    // крыши старого города: домики разной высоты, тёплые окна
    let roofs = '';
    for (let x = -6, j = 0; x < W; x += 34 + (j % 3) * 6, j++) {
      const w = 30 + (j % 3) * 6, hh = 10 + ((j * 7) % 4) * 3;
      roofs += `<rect x="${x}" y="${base - hh}" width="${w}" height="${hh}" fill="#151c38"/><path d="M${x - 4} ${base - hh + 1} L ${x + 4} ${base - hh - 6} H ${x + w - 4} L ${x + w + 4} ${base - hh + 1} Z" fill="#1b2347"/>` +
        `<rect x="${x + 6}" y="${base - hh + 4}" width="5" height="5" fill="#ffcc66" opacity=".8"/>` + (j % 2 ? `<rect x="${x + w - 12}" y="${base - hh + 4}" width="5" height="5" fill="#ffcc66" opacity=".6"/>` : '');
    }
    const candles = [[W * 0.18, H - 7], [W * 0.62, H - 9], [W * 0.88, H - 7]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5" fill="#ffcf70" opacity=".25"/><path d="M${x - 4} ${y} q 4 -5 8 0 Z" fill="#ffb4c8"/><circle cx="${x}" cy="${y - 3}" r="1.2" fill="#fff3b0"/>`).join('');
    const stars = [[20, 60], [W * 0.3, 12], [W * 0.56, 70], [W * 0.82, 50], [W - 14, 80], [W * 0.12, 84], [W * 0.68, 84]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1" fill="#fff" opacity=".6"/>`).join('');
    const mx = W / n; // луна — между первым и вторым фонариком
    return [H, svg(W, H, defs + `</defs><rect width="${W}" height="${H}" fill="#202b4e"/>${stars}
      <circle cx="${mx}" cy="30" r="8" fill="#fff4c9"/><circle cx="${mx + 4}" cy="27" r="7" fill="#202b4e"/>
      ${roofs}<rect y="${base}" width="${W}" height="${H - base}" fill="#18244a"/>${refl}${candles}
      <path d="M0 6 Q ${W / 2} 30 ${W} 6" stroke="#c9a66b" stroke-width="1.2" fill="none"/>` + back) + people + svg(W, H, front)];
  }

  // Бухта Халонга: лодки-корзинки, у каждого в руках своё; сзади скалы, джонка с парусами-веерами, чайки
  function boats(ps, W) {
    const H = 120, k = (x, w, h, f, top) => `<path d="M${x - w / 2} 42 C ${x - w / 2 + 1} ${42 - h * 0.75} ${x - w * 0.25} ${42 - h} ${x} ${42 - h} C ${x + w * 0.3} ${42 - h} ${x + w * 0.42} ${42 - h * 0.6} ${x + w / 2} 42 Z" fill="${f}"/>` +
      (top ? `<path d="M${x - w * 0.22} ${42 - h * 0.9} Q ${x} ${42 - h - 2.5} ${x + w * 0.24} ${42 - h * 0.92}" stroke="${top}" stroke-width="4" fill="none" stroke-linecap="round"/>` : '');
    const junk = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-13 -1 L 13 -1 L 9 4 L -9 4 Z" fill="#6b3f22"/>` +
      [[-7, 13, '#e8743b'], [1, 18, '#d9532b'], [9, 12, '#e8743b']].map(([dx, hh, f]) => `<path d="M${dx} 0 V ${-hh - 2}" stroke="#4a2a14" stroke-width=".8"/><path d="M${dx - 4} -2 L ${dx - 5} ${-hh * 0.55} Q ${dx - 5} ${-hh} ${dx + 1} ${-hh} Q ${dx + 6} ${-hh * 0.8} ${dx + 5} -2 Z" fill="${f}"/>` +
        `<path d="M${dx - 4.5} ${-hh * 0.35} Q ${dx} ${-hh * 0.45} ${dx + 5} ${-hh * 0.3} M${dx - 5} ${-hh * 0.65} Q ${dx} ${-hh * 0.78} ${dx + 5.5} ${-hh * 0.6}" stroke="#9c3517" stroke-width=".7" fill="none"/>`).join('') + '</g>';
    const fish = (x, y) => `<path d="M${x - 9} ${y + 3} Q ${x} ${y - 12} ${x + 9} ${y + 1}" stroke="#fff" stroke-opacity=".5" stroke-dasharray="2 2" fill="none"/><g transform="translate(${x + 3} ${y - 5}) rotate(30)"><ellipse rx="5" ry="2.4" fill="#f4a261"/><path d="M4 0 l 4 -3 v 6 Z" fill="#f4a261"/></g>`;
    let out = svg(W, H, `<defs><linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd0e6"/><stop offset="1" stop-color="#3f9cc4"/></linearGradient></defs>
      <rect width="${W}" height="${H}" fill="#eaf6f9"/><circle cx="${W * 0.8}" cy="14" r="8" fill="#ffe3a3"/>${cloud(W * 0.3, 10, 0.5)}${bird(W * 0.6, 12)}${bird(W * 0.65, 17, 0.8)}` +
      k(W * 0.38, 26, 20, '#c3dcd4') + k(W * 0.72, 30, 24, '#c3dcd4') + k(14, 34, 30, '#a9cfc4', '#7fb78f') + k(46, 26, 18, '#a9cfc4', '#7fb78f') + k(W * 0.5, 30, 26, '#a9cfc4', '#7fb78f') +
      k(W * 0.27, 20, 14, '#86b9ab', '#5f9f73') + k(W - 58, 30, 22, '#86b9ab', '#5f9f73') + k(W - 22, 34, 28, '#a9cfc4', '#7fb78f') +
      `<rect y="40" width="${W}" height="${H - 40}" fill="url(#sea)"/>${junk(W * 0.86, 43)}${fish(W * 0.3, 100)}` +
      [[30, 48], [W * 0.5, 46], [W - 40, 52], [W * 0.15, 112], [W * 0.88, 114], [W * 0.66, 108]].map(([x, y]) => ripple(x, y)).join(''));
    // в руках у места: сачок, удочка, кокос, селфи-палка, зонтик, весло справа и слева, пойманная рыба; у крайних — к середине, чтобы не срезало
    const ITEMS = ['net', 'rod', 'coco', 'selfie', 'parasol', 'oar', 'oarL', 'fish'];
    const item = (t, x, y, fy, s, R) => ({
      oar: `<path d="M${x + s * 0.4} ${fy + s * 0.25} L ${x + R + 7} ${y + R * 0.4}" stroke="#6b4423" stroke-width="2" stroke-linecap="round"/><ellipse cx="${x + R + 8}" cy="${y + R * 0.45}" rx="2.2" ry="4.5" transform="rotate(-35 ${x + R + 8} ${y + R * 0.45})" fill="#8a5a2b"/>`,
      oarL: `<path d="M${x - s * 0.4} ${fy + s * 0.25} L ${x - R - 7} ${y + R * 0.4}" stroke="#6b4423" stroke-width="2" stroke-linecap="round"/><ellipse cx="${x - R - 8}" cy="${y + R * 0.45}" rx="2.2" ry="4.5" transform="rotate(35 ${x - R - 8} ${y + R * 0.45})" fill="#8a5a2b"/>`,
      rod: `<path d="M${x + s * 0.4} ${fy + s * 0.3} Q ${x + R + 4} ${fy - s * 0.7} ${x + R + 15} ${fy - s * 0.55}" stroke="#7a5230" stroke-width="1.4" fill="none"/><path d="M${x + R + 15} ${fy - s * 0.55} V ${y + 3}" stroke="#555" stroke-width=".6"/><circle cx="${x + R + 15}" cy="${y + 3}" r="1.8" fill="#e63946"/>`,
      coco: `<path d="M${x - s * 0.58} ${fy + s * 0.05} l -2 ${-s * 0.42}" stroke="#ff6fa3" stroke-width="1.4" stroke-linecap="round"/><circle cx="${x - s * 0.62}" cy="${fy + s * 0.25}" r="${s * 0.24}" fill="#7cb342"/><ellipse cx="${x - s * 0.62}" cy="${fy + s * 0.1}" rx="${s * 0.15}" ry="${s * 0.06}" fill="#f1f8e9"/>`,
      selfie: `<path d="M${x + s * 0.4} ${fy + s * 0.25} L ${x + s * 0.85} ${fy - s * 0.8}" stroke="#555" stroke-width="1"/><g transform="rotate(20 ${x + s * 0.85} ${fy - s * 0.8})"><rect x="${x + s * 0.85 - 2.5}" y="${fy - s * 0.8 - 7}" width="5" height="8" rx="1.2" fill="#222"/><rect x="${x + s * 0.85 - 1.5}" y="${fy - s * 0.8 - 6}" width="3" height="5" fill="#6fc3ff"/></g>`,
      parasol: (() => {
        const cx = x - s * 0.62, cy = fy - s * 0.72, r = s * 0.56;
        return `<path d="M${cx} ${cy} L ${x - s * 0.32} ${fy + s * 0.35}" stroke="#6b4423" stroke-width="1.2"/><g transform="rotate(-20 ${cx} ${cy})"><path d="M${cx - r} ${cy} A ${r} ${r * 0.72} 0 0 1 ${cx + r} ${cy} Q ${cx} ${cy - r * 0.18} ${cx - r} ${cy} Z" fill="#e63946"/>
          <path d="M${cx} ${cy - r * 0.08} L ${cx} ${cy - r * 0.7} M${cx} ${cy - r * 0.08} L ${cx - r * 0.62} ${cy - r * 0.5} M${cx} ${cy - r * 0.08} L ${cx + r * 0.62} ${cy - r * 0.5}" stroke="#ffb3b8" stroke-width=".7"/></g>`;
      })(),
      net: `<path d="M${x + s * 0.4} ${fy + s * 0.3} L ${x + R + 6} ${fy - s * 0.15}" stroke="#7a5230" stroke-width="1.3"/><path d="M${x + R + 5} ${fy - s * 0.2} q 6 12 12 0" fill="#fff" fill-opacity=".35" stroke="#7a5230" stroke-width=".8"/><ellipse cx="${x + R + 11}" cy="${fy - s * 0.2}" rx="6" ry="2.6" fill="none" stroke="#7a5230" stroke-width="1.1"/>`,
      fish: `<g transform="translate(${x + s * 0.78} ${fy - s * 0.15}) rotate(-60)"><ellipse rx="${s * 0.34}" ry="${s * 0.14}" fill="#f4a261"/><path d="M${s * 0.3} 0 l ${s * 0.18} ${-s * 0.13} v ${s * 0.26} Z" fill="#e07b39"/><circle cx="${-s * 0.2}" cy="-1" r="1" fill="#123"/></g>`,
    }[t]);
    // [доля ширины, линия воды, размер кружка]
    const SPOTS = [[0.5, 94, 24], [0.2, 74, 22], [0.8, 76, 22], [0.36, 56, 19], [0.64, 57, 19], [0.07, 95, 23], [0.93, 95, 23], [0.5, 50, 18]];
    place(ps, SPOTS).forEach(({ p, i, s: [fx, y, s] }) => {
      const x = fx * W, R = s * 0.78, fy = y - s / 2 + 3, blue = i % 3 === 1; // часть лодок — синие, как крашеные в Хойане
      out += svg(W, H, `<ellipse cx="${x}" cy="${y + 1}" rx="${R + 7}" ry="${R * 0.18}" fill="#fff" opacity=".25"/>${ripple(x - R - 9, y + 4)}`);
      out += seat(p, x - 1, fy, s, '#fff', 2, x, y + R * 0.62, '#fff', DARK);
      out += svg(W, H, `<path d="M${x - R} ${y} A ${R} ${R * 0.62} 0 0 0 ${x + R} ${y} Z" fill="${blue ? '#3d7ab0' : '#b07b3e'}"/>
        <path d="M${x - R * 0.55} ${y + 1} Q ${x - R * 0.5} ${y + R * 0.4} ${x - R * 0.3} ${y + R * 0.52} M${x} ${y + 1} V ${y + R * 0.6} M${x + R * 0.55} ${y + 1} Q ${x + R * 0.5} ${y + R * 0.4} ${x + R * 0.3} ${y + R * 0.52}" stroke="${blue ? '#7fb2dc' : '#d6a15e'}" fill="none" opacity=".8"/>
        <ellipse cx="${x}" cy="${y}" rx="${R}" ry="${R * 0.12}" fill="${blue ? '#2b5a85' : '#8a5a26'}"/>${item(ITEMS[i % ITEMS.length], x - 1, y, fy, s, R)}`);
    });
    return [H, out];
  }

  // Ханой: жёлтая стена со ставнями и цветами, кондиционер, клетка с птичкой, пластиковые табуретки; все — птички на проводах
  function wires(ps, W) {
    const H = 102, P = 18, wy = (k, x) => { const t = (x - P) / (W + 10 - P), [a, c, b] = k ? [66, 92, 62] : [24, 46, 20]; return (1 - t) ** 2 * a + 2 * (1 - t) * t * c + t * t * b; };
    const wire = (a, c, b, w = 1.4) => `<path d="M${P} ${a} Q ${(P + W + 10) / 2} ${c} ${W + 10} ${b}" stroke="#2f2f2f" stroke-width="${w}" fill="none"/>`;
    const shutter = x => `<rect x="${x}" y="10" width="40" height="66" fill="#f8e7b2"/>` + [0, 21].map(d => `<rect x="${x + 2 + d}" y="12" width="17" height="62" fill="#8cbf98"/>` + [18, 26, 34, 42, 50, 58].map(y => `<path d="M${x + 3 + d} ${y} h15" stroke="#6fa47c"/>`).join('')).join('') +
      `<rect x="${x - 3}" y="75" width="46" height="5" fill="#9c6b3c"/>` + [3, 10, 17, 25, 32, 39].map((d, j) => `<circle cx="${x + d}" cy="${73 - (j % 2)}" r="2.8" fill="${j % 2 ? '#e63946' : '#ff7aa8'}"/>`).join('');
    const ac = (x, y) => `<rect x="${x}" y="${y}" width="24" height="14" rx="1.5" fill="#f4f4f0" stroke="#c9c6b8"/><circle cx="${x + 8}" cy="${y + 7}" r="4.5" fill="none" stroke="#b8b5a8"/><path d="M${x + 15} ${y + 4} h6 M${x + 15} ${y + 7} h6 M${x + 15} ${y + 10} h6" stroke="#b8b5a8"/>`;
    const cage = (x, y) => `<path d="M${x} 0 V ${y}" stroke="#6b5a3a"/><path d="M${x - 6} ${y + 16} V ${y + 6} Q ${x} ${y - 1} ${x + 6} ${y + 6} V ${y + 16} Z" fill="#fff8e1" fill-opacity=".35" stroke="#8a6a3c" stroke-width=".9"/>
      <path d="M${x - 3} ${y + 3} V ${y + 16} M${x} ${y + 1} V ${y + 16} M${x + 3} ${y + 3} V ${y + 16}" stroke="#8a6a3c" stroke-width=".6"/><rect x="${x - 7}" y="${y + 15}" width="14" height="2.2" rx="1" fill="#8a6a3c"/><circle cx="${x + 1}" cy="${y + 10}" r="2.3" fill="#e9a23b"/>`;
    const stool = (x, c) => `<g transform="translate(${x} ${H - 3})"><rect x="-5" y="-9" width="10" height="2.6" rx="1" fill="${c}"/><path d="M-4 -7 L -5 0 M4 -7 L 5 0" stroke="${c}" stroke-width="1.8"/></g>`;
    let out = svg(W, H, `<rect width="${W}" height="${H}" fill="#f5d36f"/>${shutter(W * 0.3)}${shutter(W * 0.66)}
      <rect y="${H - 14}" width="${W}" height="14" fill="#e6bf55"/>${stool(W * 0.4, '#e63946')}${stool(W * 0.45, '#3d7ab0')}${ac(W * 0.5 - 12, 4)}${cage(W * 0.3 + 47, 6)}
      ${[[W - 18, 6, 9], [W - 6, 14, 8], [W - 28, 2, 6], [W - 12, 26, 6]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#e8559a"/>`).join('')}
      <rect x="${P - 5}" y="0" width="9" height="${H}" fill="#a8a49a"/><rect x="${P - 8}" y="34" width="15" height="12" rx="2" fill="#7d7a72"/>
      ${wire(24, 46, 20)}${wire(66, 92, 62)}${wire(30, 74, 38, 1)}${wire(36, 58, 30, 1)}
      ${[[P + 12, 26, 10, 5, 20], [P + 8, 30, 7, 4, -30], [P + 14, 66, 11, 5, 15], [P + 9, 72, 8, 6, -20]].map(([x, y, rx, ry, r]) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${r} ${x} ${y})" stroke="#2f2f2f" fill="none"/>`).join('')}
      <path d="M${P + 4} 46 C ${P + 14} 60 ${P + 2} 70 ${P + 10} 84" stroke="#2f2f2f" fill="none"/>`);
    // [доля ширины, провод (0 верхний), размер, смотрит вправо]
    const SPOTS = [[0.5, 1, 25, 1], [0.3, 0, 22, 0], [0.76, 0, 22, 1], [0.2, 1, 23, 0], [0.8, 1, 23, 1], [0.52, 0, 20, 0], [0.95, 0, 20, 1], [0.96, 1, 22, 0]];
    place(ps, SPOTS.map(([fx, k, s, d]) => [fx, wy(k, fx * W), s, d])).forEach(({ p, s: [fx, y, s, d] }) => {
      const x = Math.min(fx * W, W - 16), cy = y - s / 2 - 3, e = d ? 1 : -1, r = s / 2;
      out += svg(W, H, `<path d="M${x - e * (r - 3)} ${cy + 2} L ${x - e * (r + 8)} ${cy + s * 0.32} L ${x - e * (r + 5)} ${cy - 1} Z" fill="#3b3b3b"/>
        <path d="M${x - 3} ${cy + r - 1} L ${x - 4} ${y} M${x + 3} ${cy + r - 1} L ${x + 2} ${y}" stroke="#e07b12" stroke-width="1.5"/>`);
      out += seat(p, x, cy, s, '#fff', 2, x, y + 2, '#5b3a12', '0 0 2px #f5d36f, 0 0 3px #f5d36f');
      out += svg(W, H, `<path d="M${x + e * (r - 1)} ${cy - 3} L ${x + e * (r + 6)} ${cy} L ${x + e * (r - 1)} ${cy + 3} Z" fill="#f4a261"/>`); // клюв
    });
    return [H, out];
  }

  // Мост Дракона в Дананге на закате: все сидят на горбах, кто-то — на голове; фонари на мосту, лодка, отражения в реке
  function dragon(ps, W) {
    const H = 112, deck = 88, x0 = 18, xh = W - 40, xa = x0 + (xh - x0) * 0.34, xb = x0 + (xh - x0) * 0.74;
    const f = x => deck - (x < xa ? 26 * Math.sin(Math.PI * (x - x0) / (xa - x0)) : x < xb ? 36 * Math.sin(Math.PI * (x - xa) / (xb - xa)) : 46 * Math.sin(Math.PI / 2 * (x - xb) / (xh - xb)));
    const body = 'M' + Array.from({ length: Math.ceil((xh - x0) / 3) + 1 }, (_, j) => { const x = Math.min(x0 + j * 3, xh); return x.toFixed(1) + ' ' + f(x).toFixed(1); }).join(' L ');
    const city = [[W * 0.06, 14, 10], [W * 0.14, 20, 7], [W * 0.42, 12, 11], [W * 0.5, 22, 8], [W * 0.62, 16, 9], [W * 0.72, 10, 10], [W * 0.9, 18, 7]]
      .map(([x, h, w]) => `<rect x="${x}" y="${deck - h}" width="${w}" height="${h}" fill="#e2b3c2"/>` + (h > 13 ? `<rect x="${x + 2}" y="${deck - h + 3}" width="2" height="2" fill="#fff3c4"/><rect x="${x + w - 4}" y="${deck - h + 8}" width="2" height="2" fill="#fff3c4"/>` : '')).join('');
    const lamps = [0.1, 0.36, 0.6, 0.84].map(t => { const x = W * t; return `<path d="M${x} ${deck} V ${deck - 12}" stroke="#6b6f7a" stroke-width="1.2"/><circle cx="${x}" cy="${deck - 13}" r="5" fill="#fff3b0" opacity=".35"/><circle cx="${x}" cy="${deck - 13}" r="2.2" fill="#fff3b0"/>`; }).join('');
    const boat = `<g transform="translate(${x0 + (xh - x0) * 0.6} 104)"><path d="M-11 0 h22 l -4 4 h-14 Z" fill="#3a2a1a"/><rect x="-4" y="-5" width="9" height="5" rx="1" fill="#7a4a2a"/><circle cx="-8" cy="-4" r="1.8" fill="#ff5c5c"/><path d="M-9 6 h18" stroke="#ffd27a" stroke-opacity=".4"/></g>`;
    let out = svg(W, H, `<defs><linearGradient id="dk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe9c9"/><stop offset="1" stop-color="#ffc6a6"/></linearGradient>
      <linearGradient id="rv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b8fc4"/><stop offset="1" stop-color="#3c6ea3"/></linearGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#dk)"/><circle cx="${W * 0.32}" cy="48" r="17" fill="#ffd29a"/>${city}${bird(W * 0.2, 14, 1, '#b07a6a')}${bird(W * 0.26, 20, 0.8, '#b07a6a')}
      <rect y="${deck + 5}" width="${W}" height="${H - deck}" fill="url(#rv)"/>
      ${[W * 0.2, W * 0.45, W * 0.75].map(x => `<rect x="${x}" y="${deck + 5}" width="5" height="${H - deck}" fill="#3a5f87"/>`).join('')}
      ${[[W * 0.3, 98, 26], [W * 0.34, 102, 16], [W * 0.62, 97, 20], [W * 0.85, 101, 18]].map(([x, y, w]) => `<path d="M${x - w / 2} ${y} h${w}" stroke="#ffd27a" stroke-opacity=".45" stroke-width="1.6" stroke-linecap="round"/>`).join('')}
      ${ripple(30, 106, '#fff', 0.5)}${ripple(W - 30, 108, '#fff', 0.5)}${boat}
      ${lamps}<rect y="${deck}" width="${W}" height="5" fill="#7d8592"/>
      <path d="${body}" stroke="#d18a12" stroke-width="8" fill="none" transform="translate(0 2)" stroke-linecap="round"/>
      <path d="${body}" stroke="#f2b51f" stroke-width="8" fill="none" stroke-linecap="round"/>
      <path d="${body}" stroke="#d99a16" stroke-width="1.6" fill="none" stroke-dasharray="1.5 3.5" transform="translate(0 1)"/>
      <path d="${body}" stroke="#e07b12" stroke-width="3" fill="none" stroke-dasharray="3 4" transform="translate(0 -5)"/>
      <path d="M${x0} ${deck} q -10 3 -10 -5 q 0 -7 7 -5" stroke="#f2b51f" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M${x0 - 3} ${deck - 9} l -5 -4 l 1 6 Z" fill="#e07b12"/>
      <g transform="translate(${xh} ${f(xh)})"><path d="M-2 -6 q -6 -8 -13 -8 M2 -8 q -2 -8 -8 -12" stroke="#d18a12" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        <ellipse cx="5" cy="-2" rx="12" ry="8" fill="#f2b51f"/><ellipse cx="15" cy="1" rx="7" ry="5" fill="#f2b51f"/><path d="M12 4 L 22 3" stroke="#b5700d" stroke-width="1.2"/>
        <path d="M14 5 q 6 8 -2 12 M18 4 q 9 6 4 12" stroke="#d18a12" stroke-width="1" fill="none"/>
        <circle cx="4" cy="-5" r="2.4" fill="#fff"/><circle cx="4.6" cy="-5" r="1.2" fill="#222"/>
        <ellipse cx="28" cy="-2" rx="7" ry="4" transform="rotate(-35 28 -2)" fill="#ff7b29"/><ellipse cx="33" cy="-9" rx="5.5" ry="3.2" transform="rotate(-50 33 -9)" fill="#ffb627"/><ellipse cx="35" cy="-16" rx="3.5" ry="2.2" fill="#ffd85a"/>
        <circle cx="38" cy="-4" r="1.2" fill="#ffb627"/><circle cx="31" cy="-20" r="1" fill="#ffd85a"/></g>`);
    // [доля пути от хвоста до головы, размер]; на голове сидит восьмой
    const SPOTS = [[0.54, 24], [0.17, 22], [0.87, 22], [0.04, 20], [0.67, 22], [0.44, 22], [0.31, 20], [1, 20]];
    ps.forEach((p, i) => {
      const [t, s] = SPOTS[i % SPOTS.length], x = x0 + (xh - x0) * t, top = t === 1;
      out += seat(p, x + (top ? 4 : 0), f(x) - (top ? 6 : 0) - s / 2 - 3, s, '#fff', 2, x, f(x) + (top ? 8 : 5), '#5a3414', LIGHT);
    });
    return [H, out];
  }

  // Золотой мост на Бана Хиллз: каменные руки держат мост, вдоль перил цветы, внизу туман, в горах канатка
  function golden(ps, W) {
    const H = 112, n = ps.length, yd = x => 84 - 18 * (x / W) - 8 * Math.sin(Math.PI * x / W);
    const edge = dy => Array.from({ length: 41 }, (_, j) => { const x = -4 + (W + 8) * j / 40; return x.toFixed(1) + ' ' + (yd(x) + dy).toFixed(1); });
    const hf = n > 2 ? Math.round(0.3 * n) / n : 0.25; // руки — на стыках между людьми, чтобы пальцы не лезли под подписи
    const hand = hx => {
      const y = yd(hx);
      return `<path d="M${hx - 16} ${H} L ${hx - 19} ${y + 14} Q ${hx - 19} ${y + 5} ${hx - 10} ${y + 5} L ${hx + 12} ${y + 5} Q ${hx + 21} ${y + 5} ${hx + 21} ${y + 14} L ${hx + 17} ${H} Z" fill="#9e9b90"/>
        <path d="M${hx - 12} ${y + 22} q 6 4 14 0 M${hx - 8} ${y + 34} q 8 3 16 -1" stroke="#86837a" fill="none"/>` +
        [[-15, -1], [-7, -4], [1, -4], [9, -1]].map(([dx, dy]) => `<rect x="${hx + dx}" y="${y + dy}" width="7.5" height="${18 - dy}" rx="3.7" fill="#b2afa4" stroke="#8b887f" stroke-width=".8"/><path d="M${hx + dx + 1.5} ${y + dy + 7} h4.5" stroke="#8b887f" stroke-width=".7"/>`).join('') +
        `<rect x="${hx + 16}" y="${y + 2}" width="7.5" height="15" rx="3.7" transform="rotate(25 ${hx + 19} ${y + 10})" fill="#b2afa4" stroke="#8b887f" stroke-width=".8"/>
        <ellipse cx="${hx - 6}" cy="${y + 28}" rx="6" ry="3.5" fill="#7f9b6a" opacity=".75"/><ellipse cx="${hx + 9}" cy="${y + 40}" rx="5" ry="3" fill="#7f9b6a" opacity=".75"/><ellipse cx="${hx - 11}" cy="${y + 12}" rx="3" ry="2" fill="#7f9b6a" opacity=".6"/>`;
    };
    const trees = (y0, c) => Array.from({ length: 16 }, (_, j) => `<circle cx="${(j + 0.3) * W / 15}" cy="${y0 + 6 * Math.sin(j * 1.7)}" r="${5 + (j % 3)}" fill="${c}"/>`).join('');
    const flowers = Array.from({ length: Math.floor(W / 9) }, (_, j) => { const x = 4 + j * 9, y = yd(x) - 7;
      return `<ellipse cx="${x}" cy="${y + 1}" rx="4" ry="2.6" fill="#6c9a5b"/><circle cx="${x - 1.5}" cy="${y - 0.5}" r="1.8" fill="${['#b05cc4', '#e86aa6', '#f2c94c'][j % 3]}"/>`; }).join('');
    const car = t => { const x = W * (0.45 + 0.55 * t), y = 34 * t; return `<path d="M${x} ${y} V ${y + 4}" stroke="#666"/><rect x="${x - 5}" y="${y + 4}" width="10" height="8" rx="2" fill="#d9534f"/><rect x="${x - 3}" y="${y + 6}" width="6" height="3" fill="#fde2e1"/>`; };
    let out = svg(W, H, `<rect width="${W}" height="${H}" fill="#eef4f1"/>${bird(W * 0.16, 12)}${bird(W * 0.21, 17, 0.8)}
      <path d="M0 44 C ${W * 0.12} 26 ${W * 0.22} 30 ${W * 0.34} 40 S ${W * 0.6} 18 ${W * 0.78} 32 S ${W * 0.95} 22 ${W} 30 V ${H} H 0 Z" fill="#c6dcd1"/>${trees(46, '#b3d0c0')}
      <path d="M0 70 C ${W * 0.15} 54 ${W * 0.3} 60 ${W * 0.45} 66 S ${W * 0.75} 50 ${W} 62 V ${H} H 0 Z" fill="#a3c7b3"/>${trees(66, '#94bda6')}
      <path d="M${W * 0.45} 0 L ${W} 34" stroke="#666" stroke-width=".8"/>${car(0.3)}${car(0.75)}
      ${flowers}<path d="M${edge(-9).join(' L ')}" stroke="#c99a2b" fill="none"/>
      <path d="M${edge(-3).join(' L ')} L ${edge(4).reverse().join(' L ')} Z" fill="#e2b13c"/><path d="M${edge(4).join(' L ')}" stroke="#b8861f" stroke-width="1.5" fill="none"/>
      ${hand(W * hf)}${hand(W * (1 - hf))}
      ${[[W * hf, H - 2, 30], [W * (1 - hf), H - 2, 30], [W * 0.5, H + 2, 26], [W * 0.08, H, 22], [W * 0.92, H, 22], [W * 0.3, H + 6, 20], [W * 0.7, H + 6, 20]].map(([x, y, r]) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="10" fill="#fff" opacity=".9"/>`).join('')}`);
    ps.forEach((p, i) => {
      const x = ((i + 0.5) / n) * W, s = (n > 5 ? 21 : 24) * (1 - 0.1 * x / W), y = yd(x) - 2;
      out += svg(W, H, `<ellipse cx="${x}" cy="${y}" rx="${s * 0.42}" ry="2" fill="#000" opacity=".15"/>`) + seat(p, x, y - s / 2 - 2, s, '#fff', 2, x, y + 1, '#3d3a2a', LIGHT);
    });
    return [H, out];
  }

  // Пруд с лотосами: каждый на своём листе кувшинки, между ними цветы, лягушка, стрекоза и карпы; справа — пагода на одном столбе
  function lotus(ps, W) {
    const H = 108, pad = (x, y, rx) => `<path d="M${x} ${y} L ${x + rx * 0.5} ${y - rx * 0.16} A ${rx} ${rx * 0.32} 0 1 1 ${x + rx * 0.7} ${y + rx * 0.06} Z" fill="#5fae6b"/>`;
    const koi = (x, y, r, c) => `<g transform="translate(${x} ${y}) rotate(${r})" opacity=".85"><ellipse rx="7" ry="2.8" fill="${c}"/><path d="M6 0 l 5 -3 v 6 Z" fill="${c}"/><ellipse cx="-1" cy="-.4" rx="2.5" ry="1.4" fill="#fff" opacity=".8"/></g>`;
    const frog = (x, y) => pad(x - 9, y + 4, 13) + `<ellipse cx="${x}" cy="${y}" rx="6" ry="4.5" fill="#7cc35a"/><circle cx="${x - 3}" cy="${y - 4}" r="2.4" fill="#7cc35a"/><circle cx="${x + 3}" cy="${y - 4}" r="2.4" fill="#7cc35a"/>
      <circle cx="${x - 3}" cy="${y - 4.3}" r="1" fill="#222"/><circle cx="${x + 3}" cy="${y - 4.3}" r="1" fill="#222"/><path d="M${x - 2.5} ${y + 0.5} q 2.5 1.8 5 0" stroke="#2f6b2a" fill="none" stroke-width=".8"/>`;
    const fly = (x, y) => `<ellipse cx="${x + 3}" cy="${y - 3}" rx="5" ry="1.8" transform="rotate(-25 ${x + 3} ${y - 3})" fill="#d8efff" opacity=".9"/><ellipse cx="${x + 3}" cy="${y + 2}" rx="5" ry="1.8" transform="rotate(25 ${x + 3} ${y + 2})" fill="#d8efff" opacity=".9"/>
      <path d="M${x - 4} ${y - 0.5} L ${x + 9} ${y + 0.5}" stroke="#2a6f97" stroke-width="1.6" stroke-linecap="round"/><circle cx="${x - 5}" cy="${y - 0.6}" r="1.6" fill="#2a6f97"/>`;
    const rings = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="9" ry="2.5" fill="none" stroke="#fff" stroke-opacity=".5"/><ellipse cx="${x}" cy="${y}" rx="15" ry="4" fill="none" stroke="#fff" stroke-opacity=".3"/>`;
    const flower = (x, y, k) => [-90, -50, -130, -15, -165].map(a => { const q = a * Math.PI / 180, px = x + 5 * k * Math.cos(q), py = y + 5 * k * Math.sin(q);
      return `<ellipse cx="${px}" cy="${py}" rx="${2.6 * k}" ry="${5 * k}" transform="rotate(${a + 90} ${px} ${py})" fill="#f6a5c0" stroke="#e57aa0" stroke-width=".6"/>`; }).join('') + `<circle cx="${x}" cy="${y}" r="${1.8 * k}" fill="#ffd166"/>`;
    let out = svg(W, H, `<defs><linearGradient id="pd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bfe3d6"/><stop offset="1" stop-color="#86c4b1"/></linearGradient></defs>
      <rect width="${W}" height="${H}" fill="url(#pd)"/>${koi(W * 0.1, 34, -10, '#ff8c42')}${koi(W * 0.82, 104, 170, '#ffffff')}${koi(W * 0.45, 70, 200, '#ff8c42')}${rings(W * 0.58, 98)}${rings(W * 0.26, 32)}
      <path d="M0 0 H ${W} V 18 C ${W * 0.85} 26 ${W * 0.7} 14 ${W * 0.55} 22 S ${W * 0.2} 14 0 24 Z" fill="#7fae7a"/>
      <g transform="translate(${W - 34} 0)"><rect x="-2" y="22" width="4" height="26" fill="#8a6a4a"/><ellipse cx="0" cy="48" rx="9" ry="2" fill="#6fa58f"/>
        <rect x="-9" y="13" width="18" height="10" fill="#c9533f"/><path d="M-16 14 Q -8 10 0 4 Q 8 10 16 14 Q 8 12 0 10 Q -8 12 -16 14 Z" fill="#7a2e24"/><rect x="-11" y="22" width="22" height="2" fill="#7a2e24"/></g>
      ${pad(W * 0.47, 70, 14)}${pad(W * 0.12, 54, 10)}${pad(W * 0.74, 100, 12)}${pad(W * 0.3, 102, 10)}${frog(W * 0.38, 96)}${fly(W * 0.57, 30)}` +
      [[0.27, 100, 1.2], [0.72, 102, 1.1], [0.16, 44, 1], [0.79, 46, 0.9]].map(([fx, y, k]) => pad(fx * W - 6 * k, y + 6 * k, 10 * k) + flower(fx * W, y, k)).join(''));
    const SPOTS = [[0.5, 88, 24], [0.2, 70, 22], [0.8, 72, 22], [0.36, 52, 19], [0.64, 53, 19], [0.07, 89, 23], [0.93, 89, 23], [0.5, 45, 18]];
    place(ps, SPOTS).forEach(({ p, s: [fx, y, s] }) => {
      const x = fx * W;
      out += svg(W, H, pad(x - s * 0.15, y + 1, s * 0.85)) + seat(p, x, y - s * 0.38, s, '#fff', 2, x, y + s * 0.2, '#2f5a40', '0 0 2px #cdeadf, 0 0 3px #cdeadf');
    });
    return [H, out];
  }

  window.Scenes = { vn: [[moto, 'Мотобайки'], [lanterns, 'Фонарики'], [boats, 'Лодки'], [wires, 'Ханой'], [dragon, 'Мост Дракона'],
    [golden, 'Золотой мост'], [lotus, 'Лотосы']] };
})();
