// 「初逢」只绘制当前主题。所有路径、颜色和 SVG 引用均来自固定图稿。
// 天色、薄雾、地平线、远山、近山、剪影、斗篷、湖水、光束、枝叶、嫩叶、花瓣。
const scenes = {
    rose: ['#7b264c', '#e27075', '#ffdeac', '#eea38b', '#b95265', '#461735', '#89294a', '#d97569', '#ffe8ae', '#235656', '#66927a', '#ff969c'],
    moonveil: ['#383478', '#9081d2', '#ffe5e9', '#c5abe5', '#8a73bf', '#28204c', '#57458c', '#9a9de8', '#fff9df', '#4d5191', '#87a9be', '#cdb8ff'],
    emerald: ['#032625', '#007065', '#e9d785', '#53a892', '#158775', '#021f28', '#005351', '#00877b', '#fff09d', '#00836c', '#58c898', '#f6cf72'],
    threadbook: ['#ae7651', '#e7c28f', '#fff2cc', '#cbad82', '#7a8062', '#312622', '#873425', '#af8b5e', '#ffe8ab', '#33453b', '#898a58', '#c1442b'],
    starglass: ['#0e134e', '#524ab1', '#f3bfec', '#8986dc', '#355cae', '#0b113b', '#153d85', '#3869b9', '#fff1c2', '#3457bc', '#72ceff', '#81eaff'],
    washipaper: ['#508378', '#9ebf8d', '#fff0bb', '#b4bb75', '#598676', '#183a37', '#b5612f', '#78a984', '#ffecae', '#2d6250', '#97ad6f', '#f29a4b'],
    pudding: ['#ec934c', '#ffcf7c', '#fff5c8', '#e8b162', '#d37c45', '#682f23', '#a8502d', '#eda85c', '#fff3bf', '#739456', '#b6cd6c', '#f38a55'],
    grimoire: ['#231541', '#75449b', '#ffd694', '#ae7696', '#633d7d', '#191129', '#491f64', '#845188', '#ffde84', '#6e418d', '#b574d0', '#f8b266'],
};

const many = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join('');
const pair = (body) => body + `<g transform="scale(-1 1)">${body}</g>`;
const turn = (count, draw) => many(count, (i) => `<g transform="rotate(${(i * 360) / count})">${draw(i)}</g>`);
const at = (x, y, scale, angle, body, opacity = 1) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})" opacity="${opacity}">${body}</g>`;
const fill = (d, color = 'none', stroke = 'none', width = 1, opacity = 1) =>
    `<path d="${d}" fill="${color}" stroke="${stroke}" stroke-width="${width}" opacity="${opacity}"/>`;
const rim = 'var(--empty-foil)';
const pen = (d, stroke = rim, width = 1, opacity = 1) => fill(d, 'none', stroke, width, opacity);
const dot = (x, y, radius, color, stroke = 'none', width = 1) =>
    `<circle cx="${x}" cy="${y}" r="${radius}" fill="${color}" stroke="${stroke}" stroke-width="${width}"/>`;
const pool = (x, y, rx, ry, color, opacity = 1) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${color}" opacity="${opacity}"/>`;
const star = (x, y, size, color = rim, opacity = 1) =>
    `<path transform="translate(${x} ${y}) scale(${size / 10})" opacity="${opacity}" d="M0 -12Q1 -1.5 8 0Q1 1.5 0 12Q-1 1.5 -8 0Q-1 -1.5 0 -12Z" fill="${color}"/>`;
const use = (id) => `<use href="#sw-meet-${id}"/>`;
const grad = (id, colors, attrs = 'x1="0" x2="0" y1="0" y2="1"', type = 'linear') => {
    const stops = colors
        .map((entry, i) => {
            const [color, opacity = 1] = entry.split('|');
            return `<stop offset="${i / (colors.length - 1)}" stop-color="${color}" stop-opacity="${opacity}"/>`;
        })
        .join('');
    return `<${type}Gradient id="sw-meet-${id}" ${attrs}>${stops}</${type}Gradient>`;
};

// 每款主题只定义一次花饰，书页两侧与四个页角共用。
const metal = 'url(#sw-meet-metal)',
    violet = 'url(#sw-meet-purpleR)';
const jewel = (x, y, z = 1, trim = metal) =>
    `<g transform="translate(${x} ${y}) scale(${z})"><path d="M0-16 11 0 0 16-11 0Z" fill="#33233e" stroke="${trim}" stroke-width="2"/>` +
    '<path d="M0-12 8 0 0 12-8 0Z" fill="#d9a0fc"/><path d="M0-12 4 0 0 12-4 0Z" fill="#8656bf"/><path d="M0 12 8 0 4 0Z" fill="#412166"/><path d="M0 -12-4 0-8 0Z" fill="#ffefd7"/>' +
    star(-3, -5, 3, '#fff8ed') +
    '</g>';
const leaf = (x, y, a, f) => '<path transform="translate(' + x + ' ' + y + ') rotate(' + a + ')" d="M0 0Q-4 -6 0 -14Q4 -7 0 0" fill="' + f + '"/>';
const sprig =
    pen('M-10 15Q0 -5 10 -12', 'var(--empty-leaf)', 2) +
    fill('M-2 1Q-23 0 -26 -18Q-5 -16 -2 1M1 3Q20 -7 29 4Q9 15 1 3', 'var(--empty-leaf)') +
    pen('M-19 -13L-3 0M1 4L19 3', 'var(--empty-sage)', 1.2);
const rosebud =
    turn(6, (i) => fill('M0 4Q-13 2 -12 -11Q-7 -24 9 -15Q17 -8 3 4', i % 2 ? '#d1506b' : '#ac3452', '#fdcaaf', 0.9)) +
    turn(4, (i) => fill('M-4 3Q-17 -7 -7 -12Q-1 -13 8 -7L2 4', i % 2 ? '#c13b5d' : '#eb8490', '#f8c48b', 1)) +
    dot(0, 0, 6, '#8b2d48') +
    pen('M-9 -3C3 -12 12 3 0 6C-9 7 -5 -5 1 -3Q5 -1 2 2', '#ffceaa', 1.6);
const butterfly =
    pair(
        fill('M0 2C-37 -11 -33 -33 -27 -31Q-9 -27 0 -3C-1 -2 0 -2 0 2Q-17 0 -17 11C-13 27 -10 16 -7 13Q-4 13 0 2', violet, '#74639b', 1.25) +
            pen('M0 0Q-13 -4 -26 -27M-5 -5Q-12 -15 -15 -23M0 0Q-12 -3 -21 -8M0 2Q-9 5 -13 14', '#fff6ee', 1.1) +
            dot(-21, -19, 2.2, '#faf4ff') +
            pen('M-1 -6Q-1 -14 -6 -16', '#645288', 1.2),
    ) + pen('M0 -6V9', '#584682', 2.5);
const peacock = (trim) =>
    fill('M0 12C-6 2 -17 -2 -14 -14Q-10 -25 0 -31Q19 -15 12 -7Q7 4 0 12', '#086651', trim, 1.3) +
    fill('M0 9L-10 -12L0 -24L10 -12Z', '#21aa8c', '#9deebc') +
    fill('M0 3L-7 -11L0 -19L7 -11Z', '#0c453c', trim, 2) +
    pen('M0 12V38', rim, 1.6) +
    star(0, -9, 4, '#fffdd9');
const bamboo =
    pen('M-5 32L3 -9L17 -35M0 3L-16 -9M3 -8L24 -12', '#445944', 2) +
    fill(
        'M-16 -9Q-28 -10 -33 -35Q-17 -21 -16 -9M-14 -9Q-29 -2 -43 -14Q-22 -14 -14 -9M-10 -6Q-19 -2 -23 21Q-14 17 -10 -6M18 -11Q30 -32 44 -24ZM11 -10Q34 -12 38 18Q21 -2 11 -10M16 -34Q29 -40 26 -54Z',
        '#485d4b',
    ) +
    fill('M3 -8Q-7 -19 -6 -38Q7 -25 3 -8M18 -11Q40 -18 50 -4Q33 -10 18 -11M15 -28Q28 -26 35 -36Z', '#85865a');
const compass =
    turn(8, (i) =>
        at(
            0,
            0,
            i % 2 ? 0.62 : 1,
            0,
            fill('M0 0L-6 -5L0 -32L6 -5Z', i % 2 ? '#8eacf5' : '#f4d590', '#ffefc7', 0.8) + fill('M0 0L0 -32L6 -5Z', i % 2 ? '#57529b' : '#bf7f3a'),
        ),
    ) +
    dot(0, 0, 5, '#263b75', '#f8d590', 2) +
    dot(0, 0, 2, '#bcfcff');
const daisy =
    turn(8, (i) => fill('M0 2Q-13 -18 0 -22Q13 -19 0 2', i % 2 ? '#f7ecbd' : '#fffef1', '#d09c5a', 0.9)) +
    dot(0, 0, 8, '#ef9f44', '#be6728', 1.5) +
    dot(-2, -3, 2, '#ffed9d');
const pudding =
    fill('M-24 13L-18 -11Q-17 -17 0 -17Q17 -17 18 -11L24 13Q24 25 0 25Q-24 25 -24 13', '#ffe18d', '#a55b28', 2.2) +
    fill('M-21 15Q2 24 17 12L13 -8L17 -8L22 14Q19 24 -7 23Q-21 20 -21 15', '#f6b54e') +
    fill('M-19 -8Q-19 -18 0 -18Q18 -18 19 -9L20 -6Q18 -1 14 -3Q9 -8 5 -1Q1 5 -3 -3Q-7 -8 -11 -3Q-16 1 -19 -4Z', '#c76b29', '#a65320', 1.6) +
    pen('M-13 -10Q-5 -16 7 -13', '#ffe7a1', 2) +
    fill('M0 -17Q-12 -29 -18 -23Q-16 -16 0 -17M0 -17Q9 -34 16 -24Q16 -16 0 -17', '#80aa77', '#4c7348', 1.15) +
    dot(-9, 8, 1.9, '#6c3c20') +
    dot(9, 8, 1.9, '#6c3c20') +
    pen('M-3 10Q0 14 3 10', '#6c3c20', 1.7);
const seal = fill('M-15 -16H15V16H-15Z', '#b44830', '#a03e24', 2) + pen('M-13 -14H13V14H-13ZM-8 -9H8M-6 -5H6V3H-6ZM0 -9V8M-8 4V9H8V5M-5 -1H6', '#fff3ce', 1.65);
const accents = {
    rose: at(-14, -1, 1, -25, sprig) + at(14, 9, 0.78, 145, sprig) + rosebud,
    moonveil: butterfly,
    threadbook: bamboo,
    starglass: compass,
    washipaper: at(-11, 5, 1.1, 7, sprig) + at(12, 8, 0.85, 160, sprig) + daisy,
    pudding,
    grimoire: '',
};
const tape =
    fill('M-42 -10H42L39 -5L42 0L39 5L42 10H-42L-39 5L-42 0L-39 -5Z', '#91ac75', '#668650', 0.75, 0.86) +
    many(7, (i) => at(i * 11 - 33, 0, 0.34, 32, leaf(0, 5, 0, '#fffdef')));
const corner =
    '<g fill="none" stroke="var(--empty-foil)" stroke-width="1"><path d="M4 92V4H134M12 61V12H72M4 55Q4 27 27 27Q27 4 64 4M18 40Q41 27 58 34T112 14"/><path d="M4 10L10 4 16 10 10 16Z" fill="var(--empty-paper)"/><circle cx="4" cy="96" r="1.5"/><circle cx="128" cy="4" r="2"/></g>' +
    star(27, 27, 6) +
    star(69, 29, 3) +
    star(52, 47, 2);
// 人物与势力共用页角图案。各插画传入自己的 SVG 引用，切换档案时互不依赖。
export function renderArchiveTrim(k, { mark = use('motif'), trim = metal, inset = false } = {}) {
    return { motif: k === 'emerald' ? peacock(trim) : accents[k], edge: edging(k, mark, trim, inset) };
}

function edging(k, mark, trim, inset) {
    if (k === 'grimoire') return corner;
    let tracer = pen('M5 95V5H133M14 52V14H78M5 55Q34 55 36 35Q39 7 88 5', rim, 1) + dot(5, 96, 1.8, rim) + dot(133, 5, 1.8, rim);
    let detail = (inset ? at(30, 31, 0.68, -18, mark) : at(27, 27, 0.82, -24, mark)) + star(57, 27, 5) + star(32, 55, 3.5);
    if (k === 'emerald') {
        tracer = pen('M4 103V30H17V17H30V4H133M11 92V38H24V24H38V11H91M17 70V47H33V33H47V17H72', rim, 1.5);
        detail = at(26, 26, 0.82, -45, mark) + jewel(59, 15, 0.46, trim);
    }
    if (k === 'threadbook') {
        tracer = pen('M5 103V5H133M9 80V9H100', '#a43c2b', 1.25) + pen('M12 31H1M12 56H1M12 81H1', '#69543c', 2.8);
        detail = at(46, 49, 0.79, 114, mark) + at(84, 25, 0.51, -3, seal);
    }
    if (k === 'starglass') {
        tracer = pen('M4 99L21 20L86 4L111 13L129 4M9 69L43 50L21 20L62 12L81 31L111 13', '#98cafa') + dot(43, 50, 2, '#d0f3ff') + star(81, 31, 6, '#fff7d3');
        detail = at(21, 20, 0.74, 0, mark);
    }
    if (k === 'washipaper') {
        tracer = '<g stroke-dasharray="5 4">' + pen('M6 92V6H116', rim, 1.6) + '</g>';
        detail = at(47, 24, 1.1, -21, tape) + at(22, 28, 0.63, -10, mark);
    }
    if (k === 'pudding') {
        tracer = pen('M6 86V31Q6 6 31 6H124', '#c9853a', 2) + '<g stroke-dasharray="2 5">' + pen('M14 83V30Q14 14 30 14H125', rim, 1.3) + '</g>';
        detail = at(29, 29, 0.78, -10, daisy) + star(52, 25, 5) + star(32, 53, 4);
    }
    return tracer + detail;
}

function ornaments(k, beam) {
    const item = use('motif');
    switch (k) {
        case 'rose':
            return (
                at(-169, 19, 1.86, -16, item) +
                at(-217, 46, 1.03, 38, item) +
                at(-166, -33, 0.86, -14, item) +
                at(181, 13, 1.49, 24, item) +
                at(158, 48, 1, -19, item) +
                at(216, -37, 0.73, 10, item)
            );
        case 'moonveil':
            return (
                at(-193, -32, 1.24, 24, item) +
                at(-139, 20, 0.67, -22, item) +
                at(-73, -142, 0.53, -32, item) +
                at(179, 9, 1.36, -34, item) +
                at(224, -76, 0.58, -30, item) +
                at(85, -97, 0.42, -19, item)
            );
        case 'emerald':
            return (
                pair(at(162, -17, 1.64, 8, item) + at(200, 6, 1.31, 34, item) + at(215, 32, 0.97, 67, item) + at(150, 22, 0.91, -37, item)) +
                at(0, -180, 0.58, 0, item)
            );
        case 'threadbook':
            return (
                at(-179, -25, 1.4, -29, item) +
                at(-214, 17, 1, 70, item) +
                at(167, -11, 1.34, 14, item) +
                at(200, 19, 0.78, 10, item) +
                at(250, 47, 0.83, 0, seal)
            );
        case 'starglass':
            return (
                at(-177, 3, 1.31, 9, item) +
                at(-235, 17, 0.49, 9, item) +
                at(169, 2, 0.92, -18, item) +
                at(221, -45, 0.58, 6, item) +
                at(0, -182, 0.71, 0, item) +
                pair(pen('M151 37L205 8L236 23L265 -18', beam, 1, 0.95) + dot(205, 8, 3, beam) + dot(236, 23, 4, beam))
            );
        case 'washipaper':
            return (
                at(-172, 9, 1.52, 30, item) +
                at(-213, 36, 1, 0, item) +
                at(-165, -44, 0.68, -25, item) +
                at(155, 37, 1.18, 35, item) +
                at(204, -4, 1.14, 0, item) +
                at(222, 25, 0.67, -8, item)
            );
        case 'pudding':
            return (
                at(171, 3, 1.21, 10, item) +
                at(-163, 10, 1.24, -11, daisy) +
                at(-203, -13, 0.94, 16, item) +
                at(-224, 31, 0.85, 35, daisy) +
                at(228, 29, 0.88, 6, daisy)
            );
        default:
            return (
                pair(
                    jewel(159, -18, 1.16) +
                        jewel(204, 0, 0.95) +
                        jewel(236, 29, 0.52) +
                        jewel(153, 21, 0.78) +
                        pen('M159 -34V-79M204 -15V-45Q176 23 159 -30', rim, 1.2) +
                        star(159, -77, 6, beam),
                ) + jewel(0, -180, 0.94)
            );
    }
}

export function renderEncounterArt(theme) {
    const key = Object.hasOwn(scenes, theme) ? theme : 'rose';
    const { motif, edge } = renderArchiveTrim(key);
    const [zenith, mist, horizon, far, near, ink, cloak, water, beam, ivy, sproutInk, petal] = scenes[key];
    const gold = 'url(#sw-meet-lightMetal)',
        milk = '#fffbe5',
        night = 'url(#sw-meet-nightCoat)';
    const xgrad = 'x1="0" x2="1" y1="0" y2="0"';
    // 固定星点、花瓣与倒影的位置，切换主题和重绘时保持构图稳定。
    let seed = 1806483985;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const defs =
        '<defs>' +
        grad('evening', [zenith, mist, horizon, horizon]) +
        grad('stillLake', [water, horizon, mist]) +
        grad('softSun', [milk + '|.97', beam + '|.36', beam + '|0'], '', 'radial') +
        grad('goldSun', [milk, '#fff7c3', '#ffe299']) +
        grad('silverMoon', ['#fff', '#f4f6ff', '#b7d4ff']) +
        grad('lightMetal', ['var(--empty-foil)', beam, 'var(--empty-foil)', beam, 'var(--empty-foil)'], 'x1=".15" x2="1" y1=".15" y2=".65"') +
        grad('nightCoat', [ink, ink, cloak, ink], 'x1=".2" x2=".77" y1=".14" y2=".95"') +
        grad('mantle', [cloak, ink, cloak, ink], xgrad) +
        grad('bookLight', ['var(--empty-edge)', 'var(--empty-shade)', 'var(--empty-page)', 'var(--empty-page)', 'var(--empty-shade)', 'var(--empty-edge)'], xgrad) +
        grad('leather', [ink, cloak, ink]) +
        grad('paperLight', ['var(--empty-shade)', 'var(--empty-page)', 'var(--empty-page)', 'var(--empty-shade)']) +
        grad('paperShade', ['#7d472f', '#ffe199', '#ae713d', '#f3c67d', '#a35f3b']) +
        grad('fringe', [ink + '|0', ink + '|.85', ink + '|0'], xgrad) +
        grad('metal', ['#a06e29', '#fff7cb', '#ffda80', '#fff7cb', '#a06e29'], 'x1="0" x2="1" y1=".2" y2=".8"') +
        grad('purpleR', ['#f4f2ff', '#c2b3ff', '#9677cc', '#634698', '#523b90'], 'x1=".9" x2=".05" y1="0" y2="1"') +
        `<clipPath id="sw-meet-orb"><circle r="142" cy="-32"/></clipPath>
   <g id="sw-meet-motif">${motif}</g>
   <g id="sw-meet-corner" stroke-linecap="round" stroke-linejoin="round">${edge}</g></defs>`;

    // 远景、湖面与拱桥
    function celestialBody(k) {
        let body = dot(0, -53, 54, ['starglass', 'moonveil'].includes(k) ? 'url(#sw-meet-silverMoon)' : 'url(#sw-meet-goldSun)');
        if (k === 'threadbook') body = dot(0, -61, 44, '#da5835') + dot(0, -61, 41, 'none', '#fed7a5', 0.8);
        if (k === 'grimoire')
            body = dot(0, -53, 53, 'url(#sw-meet-goldSun)') + dot(0, -67, 41, zenith) + star(0, -67, 14, beam) + star(14, -79, 4, milk) + star(-11, -50, 4, milk);
        if (k === 'emerald') body += pair(pen('M0 -112L-42 -69 -33 -40 0 -20', beam, 1.5) + pen('M0 -112L-23 -70 0 -20', beam, 0.7));
        if (k === 'moonveil') body += at(0, -53, 1, 0, pool(13, -27, 11, 7, '#b8b5ed', 0.16) + dot(28, -12, 6, '#d4cbff') + pool(-15, 23, 22, 8, '#bec7ed', 0.24));
        if (k === 'rose')
            body += at(
                0,
                -53,
                1,
                0,
                turn(12, (i) => fill('M0 -16Q-21 -34 0 -53Q21 -34 0 -16', i % 2 ? '#fb9772' : milk, '#dc754e', 0.6, 0.22)) + dot(0, 0, 25, '#fff6cc'),
            );
        if (k === 'starglass') body += at(0, -53, 1, -20, '<ellipse rx="91" ry="13" fill="none" stroke="#f9eeda" stroke-width="2"/>' + dot(76, -7, 5, beam));
        return body;
    }
    const solar =
        pool(0, -52, 136, 132, 'url(#sw-meet-softSun)', 0.86) +
        at(
            0,
            -53,
            1,
            0,
            turn(72, (i) => pen(`M0 -57 V${-60 - (i % 6 === 0 ? 36 : i % 3 === 0 ? 15 : random() * 6).toFixed(1)}`, beam, i % 3 === 0 ? 1 : 0.7, 0.52)),
        ) +
        dot(0, -53, 59, 'none', milk, 0.9) +
        celestialBody(key);
    const skyStars = many(74, (i) => {
        const x = Math.round(random() * 260) - 130,
            y = Math.round(random() * 126) - 174;
        return i % 9 === 0 ? star(x, y, 2 + random() * 2, milk, 0.93) : dot(x, y, i % 4 ? 0.66 : 1.25, milk);
    });
    const clouds =
        fill(
            'M-158 -74Q-115 -79 -86 -69L-62 -68L-87 -66Q-60 -64 -43 -62L-74 -61L-59 -57L-163 -59ZM38 -93Q74 -96 82 -99L109 -102L94 -105L153 -106V-92ZM56 -22L87 -27L71 -29L98 -30Q103 -37 129 -37L152 -38V-21Z',
            milk,
            'none',
            1,
            0.42,
        ) + pen('M-139 -64h52m5 0h18m89 -26h71M28 -85h28m-134 41h28m96 27h58', milk, 1.3, 0.68);
    const mountain =
        fill('M-160 3L-110 -55 -97 -40 -83 -49 -69 -41 -41 -23 -23 -27 5 -6 15 -14 29 -12 46 -30 57 -25 91 -61 118 -46 156 -78V78H-160Z', far) +
        fill('M46 -30L52 -13L47 -22 27 -7ZM91 -61L74 -29L78 -45 62 -24 55 -22ZM-83 -49L-66 -27L-77 -36L-83 -28Z', horizon, 'none', 1, 0.52) +
        fill('M-146 -60Q-111 -15 -71 -14T-12 8Q26 17 61 -12T145 -52V53H-148Z', near, 'none', 1, 0.72);
    const spire = (east = false) => {
        const roof = east ? 'M-16 -13Q-10 -11 -1 -21Q10 -11 16 -13Q10 -8 6 -8L0 -9 -6 -8Q-12 -8 -16 -13' : 'M-8 -8Q-2 -20 0 -29Q2 -22 8 -8Z';
        const floor = fill('M-6 3V-9H6V3Z', cloak) + fill(roof, ink) + pen('M0 -19v-14', ink, 1.2) + pen('M-3 -6v4m3 -4v4m3 -4v4', beam, 1.25, 0.9);
        return (east ? at(0, -10, 0.85, 0, floor) : '') + floor + fill('M-8 1H8V55H-8Z', cloak) + pen('M-3 6v6m6 -4v3M-3 20v5m6 -5v5', beam, 1.3);
    };
    const pine = fill('M0 -36L-6 -21L-3 -22L-9 -12L-5 -13L-12 0H12L5 -13L9 -12L3 -22L6 -21Z', cloak) + pen('M0 -9V13', cloak, 3);
    function skyline(k) {
        if (k === 'washipaper' || k === 'pudding') return '';
        if (k === 'starglass')
            return at(-78, -77, 1, -26, pen('M0 0H85', beam, 1.6) + star(0, 0, 5, milk)) + at(80, -67, 0.7, -26, pen('M0 0H104', milk, 2) + star(0, 0, 6, milk));
        const east = k === 'threadbook';
        return at(-93, -10, 1.35, 0, spire(east)) + at(92, -22, 1.18, 0, spire(east)) + at(70, 0, 0.87, 0, spire(east)) + at(-65, 4, 0.68, 0, spire(east));
    }
    const bank =
        pair(
            fill('M-156 -37L-132 -44L-108 -7L-95 -12L-81 3Q-74 -5 -62 7L-31 15H-153Z', cloak) +
                many(8, (i) => at(-128 + i * 9, -11 + i * 3, 0.48 + random() * 0.78, 0, pine)),
        ) +
        fill('M-154 15H154V132H-154Z', 'url(#sw-meet-stillLake)') +
        pool(0, 27, 55, 119, 'url(#sw-meet-softSun)') +
        many(58, (i) => {
            const y = 16 + Math.floor(random() * 80),
                x = Math.round((random() - 0.5) * 210),
                length = 3 + Math.round(random() * 20);
            return pen(`M${x} ${y}h${length}`, i % 3 === 0 ? water : milk, i % 4 === 0 ? 1.5 : 0.8, 0.67);
        }) +
        many(14, (i) => pen(`M${Math.floor(-random() * 19 - 6)} ${20 + i * 5}h${Math.round(random() * 20 + 20)}`, milk, 1 + random() * 2, 0.9));
    const bridge =
        fill('M-148 68 Q0 -11 148 68 L148 95H68 Q0 -2 -68 95 H-148Z', night, beam, 1.4) +
        pen('M-142 71 Q0 -3 142 71 M-74 95Q0 -12 74 95', beam, 1.5, 0.85) +
        pair(
            many(9, (i) => {
                const x = 21 + 13 * i,
                    y = 28.5 + x * x * 0.00179;
                return at(x, y, 1, 0, pen('M0 0v-11', ink, 2.1) + dot(0, -12, 1.65, ink) + pen('M1 1v-11', beam, 0.75));
            }) +
                pen('M26 18Q83 22 146 56', ink, 2.4) +
                pen('M26 17Q83 21 146 55', beam, 0.9) +
                many(6, (i) => at(46 + i * 11, 42 + i * 2.3, 0.7, 0, fill('M-2 4V-3L0 -6L2 -3V4Z', beam))),
        ) +
        pair(
            at(
                87,
                41,
                0.84,
                0,
                pen('M0 9V-45M-4 7H4M-3 -44H3', ink, 4) +
                    pen('M1 7V-43', beam, 0.9) +
                    fill('M-6 -62H6L4 -44H-4Z', beam, ink, 2.2) +
                    fill('M-10 -62Q0 -66 0 -72Q1 -66 10 -62Z', ink) +
                    pool(0, -53, 28, 28, 'url(#sw-meet-softSun)') +
                    star(0, -53, 6, milk),
            ),
        );
    const land =
        '<g clip-path="url(#sw-meet-orb)">' +
        fill('M-150 -179H150V120H-150Z', 'url(#sw-meet-evening)') +
        skyStars +
        solar +
        clouds +
        mountain +
        skyline(key) +
        bank +
        bridge +
        '</g>';

    // 桥上的两位旅人
    const fabric = (path, ink = night, width = 0.8) => fill(path, ink, beam, width);
    const trim = (path, width = 0.75, o = 0.85) => pen(path, beam, width, o);
    const left =
        fabric('M-34 -35C-48 -35 -56 -24 -68 -32C-60 -23 -47 -24 -39 -29Q-58 -21 -65 -6Q-60 -13 -42 -16Z', cloak) +
        fill('M-42 -9L-28 -6L-25 27L-18 30L-18 32H-31L-36 10L-42 29L-37 32L-38 34H-50L-46 16Z', ink) +
        fabric('M-42 -43L-33 -42L-32 -37L-26 -34L-23 -22L-24 -9L-17 9L-30 12L-35 1L-38 14L-55 11L-47 -12L-50 -26Z') +
        fabric('M-42 -38C-59 -35 -50 -9 -75 13Q-56 17 -47 23Q-35 -11 -38 -35Z', 'url(#sw-meet-mantle)') +
        trim('M-48 -25Q-49 0 -68 14M-41 -29Q-41 -6 -48 11M-48 19Q-52 14 -71 13') +
        fabric(
            'M-44 -44L-46 -51L-50 -53L-47 -56L-52 -56L-48 -60Q-40 -70 -32 -65L-28 -66L-29 -64L-24 -60L-27 -59L-26 -55L-28 -54L-26 -51L-28 -49L-29 -45L-34 -45L-35 -39L-42 -39Z',
            ink,
            0.65,
        ) +
        fill('M-46 -58Q-39 -65 -31 -62L-28 -59L-35 -60L-32 -57Q-39 -61 -46 -58', cloak) +
        fabric('M-46 -39L-44 -46Q-38 -41 -28 -41L-30 -35L-37 -32Z', cloak) +
        trim('M-47 -36Q-37 -22 -26 -33M-46 -33Q-38 -19 -26 -30M-24 -9L-35 -8') +
        fabric('M-40 -30L-36 -11L-33 -4L-28 -5L-27 -12L-31 -30', night) +
        fill('M-33 -4V2L-30 5L-28 3L-28 -4Z', ink) +
        trim('M-34 -10L-27 -12M-34 -8L-27 -10') +
        star(-32, -33, 3, milk);
    const right =
        fabric('M36 -51Q48 -51 55 -39Q67 -20 81 -25Q75 -17 65 -21Q74 -15 72 -9C68 -21 54 -7 42 -19L37 -34Z', 'url(#sw-meet-mantle)') +
        trim('M42 -44C56 -39 51 -17 69 -19M42 -42C54 -38 54 -16 64 -15') +
        fill('M28 19L24 28L19 31H29L33 22L37 31L45 32V20Z', ink) +
        fabric('M31 -36L43 -37Q53 -26 47 -17L44 -8Q53 4 69 19Q56 18 49 29L37 27L30 30L16 24Q23 11 25 -5L26 -17L22 -21L27 -32Z', 'url(#sw-meet-mantle)') +
        trim('M25 -4L44 -8M25 -1L44 -6M31 0Q29 15 22 22M35 -2Q41 18 59 20M34 0Q36 13 44 21M18 22Q44 30 52 22L65 18') +
        fabric('M27 -31Q25 -23 20 -19L13 -26L10 -24L17 -12Q21 -10 32 -20', ink) +
        fill('M13 -24L11 -30L7 -31L9 -26L11 -23Z', ink) +
        fabric('M37 -34L33 -39L27 -40L26 -45L24 -46L26 -50Q26 -61 37 -60Q49 -59 48 -46L42 -37Z', ink, 0.65) +
        fabric('M43 -57Q40 -62 46 -64Q52 -65 53 -59L49 -54C54 -42 52 -36 61 -33C52 -33 53 -25 61 -22C40 -24 41 -37 38 -41L35 -51L26 -50Q28 -64 43 -57Z', night) +
        trim('M43 -55Q45 -39 58 -34M40 -52Q41 -34 50 -28M30 -54L38 -49L50 -56') +
        dot(39, -47, 1.4, beam) +
        trim('M38 -47V-41M29 -33L40 -28M40 -31Q40 -10 60 4Q45 1 39 -5') +
        star(47, -56, 3.6, beam) +
        star(38, -40, 2.2, milk);
    const people = at(0, 1, 1, 0, left + right) + pool(1, -34, 21, 21, 'url(#sw-meet-softSun)') + star(1, -34, 7, milk) + star(-7, -28, 2, beam);
    // 环饰和枝叶
    const petals = pair(
        many(11, () => {
            const x = 173 + Math.round(random() * 108),
                y = -145 + Math.round(random() * 184);
            return at(x, y, 0.3 + random() * 0.65, -23 + random() * 95, fill('M-6 -4Q2 -9 7 -1Q3 6 -6 -4', petal), 0.3 + random() * 0.6);
        }),
    );
    const outline =
        dot(0, -32, 143, 'none', gold, 3.4) +
        dot(0, -32, 148, 'none', rim, 1.2) +
        pen('M-152 -32A152 152 0 0 1 152 -32', rim, 0.85) +
        pair(
            many(29, (i) => at(0, -32, 1, i * 3, pen('M0 -153V-' + (i % 5 === 0 ? 163 : 156), rim, i % 5 === 0 ? 1.35 : 0.82, 0.8))) +
                at(0, -32, 1, 34, dot(0, -151, 3, beam, rim, 1) + star(0, -164, 5, rim)) +
                pen('M10 -182Q56 -195 89 -160C143 -104 186 -127 170 -142Q158 -153 155 -136', rim, 1.1, 0.8) +
                pen('M112 -124C130 -117 164 -91 193 -106Q202 -111 193 -115Q181 -116 184 -103L184 -79', rim, 1.1, 0.73) +
                star(184, -75, 7, rim) +
                dot(184, -89, 2.5, rim) +
                star(104, -170, 5, rim) +
                star(138, -146, 2.8, rim),
        ) +
        at(0, -183, 0.86, 0, fill('M0 -22Q3 -3 24 0Q3 3 0 22Q-3 3 -24 0Q-3 -3 0 -22', rim) + star(0, 0, 11, beam) + dot(0, 0, 3, cloak));
    const dust = pair(
        many(68, (i) => {
            const a = random() * Math.PI * 0.68,
                dx = 164 + random() * 145,
                dy = 155 + random() * 46;
            return at(
                Math.round(Math.sin(a) * dx),
                Math.round(-19 - Math.cos(a) * dy),
                0.42 + random() * 0.7,
                0,
                i % 9 === 0 ? star(0, 0, 4.3, rim) : dot(0, 0, 0.5 + random(), rim),
                0.25 + random() * 0.75,
            );
        }) +
            star(241, -76, 8, rim) +
            star(273, -24, 5, rim) +
            star(218, -94, 3, rim) +
            star(286, 32, 3, rim),
    );
    const sprout = (x, y, sc, rot, col) => at(x, y, sc, rot, fill('M0 0Q-15 -24 0 -50Q16 -22 0 0Z', col, rim, 0.57) + pen('M0 -2Q-2 -25 0 -43', beam, 0.9, 0.81));
    const branch =
        pen('M124 87C149 52 192 48 201 -34M140 72Q198 60 245 14M150 63C135 24 165 10 158 -42', rim, 2) +
        [
            [153, 61, 0.9, -31],
            [169, 43, 0.84, -15],
            [179, 28, 0.76, 48],
            [190, 7, 0.8, -12],
            [198, -14, 0.7, 40],
            [201, -29, 0.61, 7],
            [213, 40, 0.74, 74],
            [226, 29, 0.54, 34],
            [224, 31, 0.84, 97],
            [172, 60, 0.71, 95],
            [153, 11, 0.67, -20],
            [158, -21, 0.56, 23],
        ]
            .map(([x, y, t, a], i) => sprout(x, y, t, a, i % 3 === 0 ? ivy : sproutInk))
            .join('') +
        at(204, -39, 0.7, 5, pen('M0 0Q17 -45 8 -69M13 -46L31 -65', rim, 1.6) + dot(8, -69, 3, rim) + dot(31, -65, 4, rim) + dot(15, -55, 2.3, rim));
    const bough = pair(branch);
    // 书页、封皮与书签
    const half =
        fill('M0 135Q74 108 218 114L169 64Q83 55 0 111Z', 'url(#sw-meet-leather)', ink, 5) +
        fill('M0 133Q76 105 218 114L169 64Q83 55 0 111Z', 'url(#sw-meet-leather)', gold, 2.3) +
        fill('M0 123Q67 99 203 103L176 80L143 60Q68 59 0 112Z', 'url(#sw-meet-paperShade)', '#b47741', 1.6) +
        many(6, (i) => pen(`M2 ${121 - i * 3}Q66 ${96 - i * 3} ${201 - i * 5} ${101 - i * 3}`, i % 2 === 0 ? 'var(--empty-page)' : 'var(--empty-edge)', 1)) +
        fill('M0 115Q65 81 204 92L169 62Q124 46 0 101Z', 'url(#sw-meet-bookLight)', '#ac7049') +
        fill('M0 113C56 67 123 87 206 79L166 56Q91 34 0 101Z', 'url(#sw-meet-paperLight)', '#dba462', 1.3) +
        fill('M0 113C41 62 122 81 193 64L155 49C108 51 51 45 0 101Z', 'url(#sw-meet-bookLight)', '#ca8950') +
        fill('M0 112C46 55 138 81 176 52L143 28C106 57 49 33 0 100Z', 'url(#sw-meet-paperLight)', '#d49956', 1.3) +
        fill('M0 109C36 53 127 68 152 45L134 26C92 48 53 36 0 100Z', 'url(#sw-meet-bookLight)', '#c08451', 1.25) +
        pen('M7 97Q32 56 127 38L141 45C103 60 50 48 7 97Z', 'var(--empty-edge)', 1) +
        many(
            4,
            (i) =>
                `<path d="M${20 + i * 9} ${87 - i * 9}Q${47 + i * 5} ${60 - i * 2} ${130 - i * 3} ${45 - i * 1.2}" fill="none" stroke="#965530" stroke-dasharray="7 2 3 2 5 2" stroke-width=".9" opacity=".59"/>`,
        ) +
        fill('M160 111H213L200 100L202 108L188 108Z', gold) +
        trim('M23 119Q104 100 185 108', 1.4) +
        star(171, 109, 3, beam);
    const ribbon =
        fill('M84 78Q107 82 108 91Q107 118 139 146L119 144L116 157Q89 132 90 98Q89 84 84 78Z', cloak, beam, 1.65) +
        trim('M91 81Q96 85 95 105T117 151M104 87Q103 122 131 143', 1.25) +
        at(109, 126, 1, -29, star(0, 0, 7, beam));
    const book =
        pool(0, 133, 225, 13, 'url(#sw-meet-fringe)', 0.21) +
        pair(half) +
        ribbon +
        fill('M-38 123Q0 120 38 123Q16 133 9 141H-9Q-16 133 -38 123', ink, gold, 2) +
        at(0, 128, 1, 0, fill('M0 -19L14 0L0 19L-14 0Z', cloak, gold, 2.2) + star(0, 0, 10, beam) + dot(0, 0, 2, milk)) +
        pool(0, 93, 75, 36, 'url(#sw-meet-softSun)', 0.73) +
        star(0, 97, 8, milk) +
        star(-50, 64, 4, milk);
    const art = `<svg aria-hidden="true" focusable="false" class="sw-character-empty-art" viewBox="-320 -222 640 390" xmlns="http://www.w3.org/2000/svg">
${defs}<g stroke-linejoin="round" stroke-linecap="round">${dust}${land}${outline}${people}${bough}${ornaments(key, beam)}${book}
<g class="sw-meet-petals">${petals}</g><g class="sw-meet-glint">${star(116, -98, 7, milk)}${star(-96, -143, 7, milk)}${star(-169, 42, 6, milk)}${star(125, 58, 6, milk)}</g></g></svg>`;
    const corners = ['tl', 'tr', 'bl', 'br']
        .map((pos) => `<svg aria-hidden="true" focusable="false" class="sw-meet-corner sw-meet-${pos}" viewBox="0 0 140 120">${use('corner')}</svg>`)
        .join('');
    return art + corners;
}
