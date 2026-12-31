import { renderArchiveTrim } from './character-empty.js';

// 势力空页的矢量插画。色彩跟随当前主题，图形只引用本页的定义。
const round = (n) => Math.round(n * 100) / 100;
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
const g = (body, attr = '') => '<g ' + attr + '>' + body + '</g>';
const group = (id, body) => g(body, 'id="sw-flag-' + id + '"');
const at = (x, y, child, r = 0, s = 1, alpha = 1) =>
    g(
        child,
        'transform="translate(' +
            round(x) +
            ' ' +
            round(y) +
            ') rotate(' +
            round(r) +
            ') scale(' +
            round(s) +
            ')"' +
            (alpha === 1 ? '' : ' opacity="' + alpha + '"'),
    );
const pair = (child) => child + g(child, 'transform="scale(-1 1)"');
const radial = (n, fn) => repeat(n, (i) => g(fn(i), 'transform="rotate(' + round((360 * i) / n) + ')"'));
const v = (k) => 'var(--wf-' + k + ')',
    ref = (id) => 'url(#sw-flag-' + id + ')';
const use = (id, x = 0, y = 0, s = 1, r = 0, a = 1) => at(x, y, '<use href="#sw-flag-' + id + '"/>', r, s, a);
const grad = (id, colors, dir = 'y') => {
    const tag = dir === 'o' ? 'radialGradient' : 'linearGradient';
    return (
        '<' +
        tag +
        ' id="sw-flag-' +
        id +
        '" ' +
        { x: 'x1="0" x2="1" y1="0" y2="0"', y: 'x1="0" x2="0" y1="0" y2="1"', d: 'x1=".1" x2=".88" y1=".08" y2=".95"', o: '' }[dir] +
        '>' +
        colors
            .map((c, i) => {
                const [col, op = '1'] = c.split('|');
                return '<stop offset="' + (i / (colors.length - 1)).toFixed(3) + '" stop-color="' + col + '" stop-opacity="' + op + '"/>';
            })
            .join('') +
        '</' +
        tag +
        '>'
    );
};
const shape = (name, geometry, f = 'none', stroke = 'none', w = 1, alpha = 1, attr = '') =>
    '<' +
    name +
    ' ' +
    geometry +
    ' fill="' +
    f +
    '" ' +
    (stroke === 'none' ? '' : 'stroke="' + stroke + '" stroke-width="' + w + '" ') +
    (alpha === 1 ? '' : 'opacity="' + alpha + '" ') +
    attr +
    '/>';
const path = (d, ...args) => shape('path', 'd="' + d + '"', ...args);
const line = (d, c, w = 1, a = 1, attr = '') => path(d, 'none', c, w, a, attr);
const dot = (x, y, r, ...args) => shape('circle', 'cx="' + round(x) + '" cy="' + round(y) + '" r="' + round(r) + '"', ...args);
const oval = (x, y, rx, ry, ...args) => shape('ellipse', 'cx="' + x + '" cy="' + y + '" rx="' + rx + '" ry="' + ry + '"', ...args);
const star = (x, y, s = 1, col = v('shine'), a = 1) => at(x, y, path('M0-13Q1.5-1.5 9 0Q1.5 1.5 0 13Q-1.5 1.5-9 0Q-1.5-1.5 0-13', col), 0, s, a);
const [hi, brass, ochre, ink, red, light, sage, laurel, cloud, distant, near, outline, moon] = [
    'shine',
    'metal',
    'edge',
    'ink',
    'cloth',
    'silk',
    'leaf',
    'sage',
    'cloud',
    'far',
    'near',
    'rule',
    'moon',
].map(v);
const gilt = ref('gold'),
    rod = ref('rod'),
    linen = ref('linen'),
    velvet = ref('silk'),
    parchment = ref('paper');
const thread = v('thread'),
    stitch = v('stitch'),
    trim = v('trim'),
    script = v('script'),
    fabric = v('linen');
const butterfly =
    grad('wing', ['#fff8f9', '#cfbef9', '#aa86d6', '#8466bd'], 'd') +
    grad('hind', ['#e8f8ff', '#b8bef2', '#9a77ca'], 'd') +
    group(
        'butterfly',
        pair(
            path('M-1-1C-9-18-30-25-37-22Q-37-15-34-12C-36-7-29-2-20 1Q-9 5-1 2Z', ref('wing'), '#745b9c', 1.25) +
                path('M-3 1Q-16-1-24 6Q-29 11-23 15Q-21 20-15 18Q-10 17-11 24Q-5 20-2 10Z', ref('hind'), '#745b9c', 1.25) +
                line('M-2 2Q-15-4-33-20M-6-1Q-17-9-19-16M-14-5Q-23-5-31-9M-2 4Q-9 6-18 15M-6 5Q-13 4-20 8', '#fbf6ff', 1.1, 0.86) +
                path('M-33-18Q-24-16-21-10Q-29-11-33-18M-25-4Q-21-5-16-2Q-21 0-25-4Z', '#fff4e2') +
                dot(-20, 11, 2, '#fff5db') +
                dot(-29, -13, 1.5, '#fafbff') +
                dot(-13, 13, 1.1, '#fafbff') +
                line('M-1-2Q-2-10-8-13', '#705683', 1.2) +
                dot(-8, -13, 1.15, '#af874d'),
        ) +
            oval(0, 4, 2, 9, '#735694') +
            dot(0, 0, 2.6, '#ffdca4', '#8d6b70', 0.7),
    );
const gradients =
    grad('gold', [brass, hi, brass, ochre, brass], 'd') +
    grad('rod', [ochre, brass, hi, brass, ochre]) +
    grad('silk', [ink, red, light, red, ink], 'd') +
    grad('satin', [red, light, red, ink], 'd') +
    grad('linen', [fabric, cloud, hi, cloud, fabric], 'd') +
    grad('sky', [v('sky'), v('middle'), distant, moon, cloud]) +
    grad('paper', [fabric, cloud, hi, cloud, fabric]) +
    grad('sun', [hi + '|1', moon + '|.85', moon + '|0'], 'o') +
    grad('fog', [cloud + '|0', hi + '|.9', cloud + '|0'], 'x') +
    grad('gem', [hi, light, red, ink], 'd') +
    grad('shade', [ink + '|.15', ink + '|.07', ink + '|0'], 'o') +
    grad('brocade', [brass + '|.9', hi, brass, ochre], 'd');
const medallion = group(
    'jewel',
    path('M0-14 10 0 0 14-10 0Z', ink, gilt, 1.9) +
        path('M0-10 6.8 0 0 10-6.8 0Z', ref('gem')) +
        path('M0-10-6.8 0 0-2 6.8 0Z', hi, 'none', 1, 0.65) +
        path('M0 10-6.8 0 0-2Z', light, 'none', 1, 0.6) +
        star(-2, -4, 0.26, hi),
);
const tip = group(
    'tip',
    path('M0 1C-9-4-13-14 0-31C13-14 9-4 0 1', gilt, ochre, 1.3) +
        path('M0-28 0-4Q-10-11 0-28', hi) +
        path('M1-23Q9-12 1-6Z', ochre) +
        path('M-7-3H7V3H-7Z', rod, ochre, 0.8) +
        dot(0, -8, 3, red, hi, 0.8),
);
const tassel = group(
    'tassel',
    line('M0 0V20', ochre, 3) +
        line('M0 0V20', hi, 1.1) +
        path('M0 19Q-6 23-5 29L-10 64Q0 69 10 64L5 29Q6 23 0 19', gilt, ochre, 1) +
        pair(line('M-2 32-6 63M0 32-2 65', ochre, 0.8, 0.78)) +
        dot(0, 19, 4, red, brass, 2) +
        path('M-6 29H6V34H-6Z', ink, brass, 1.4) +
        dot(-1, 18, 1.6, hi),
);
const leaf = group(
    'sprout',
    path('M0 0Q-18-23-4-46Q12-26 0 0', sage, ochre, 0.6) + path('M0 0Q3-24-4-46Q12-26 0 0', laurel) + line('M0 1Q-3-23-4-38', brass, 0.85),
);
const sprig = group(
    'fern',
    line('M0 0Q-26-39-17-98', ochre, 2) +
        [
            [-6, -11, -62, 1],
            [-8, -17, 37, 0.95],
            [-15, -36, -53, 0.92],
            [-16, -41, 30, 0.88],
            [-19, -65, -38, 0.8],
            [-19, -73, 37, 0.73],
            [-17, -89, 9, 0.74],
        ]
            .map(([x, y, r, s]) => use('sprout', x, y, s, r))
            .join(''),
);
const laurels = group(
    'laurel',
    line('M0 0Q-35-17-31-57', brass, 1.45) +
        repeat(5, (i) =>
            at(
                -11 - i * 8 + i * i * 0.74,
                -7 - i * 6 - i * i * 1.1,
                path('M0 0Q-15 0-19-12Q-5-10 0 0M0 0Q4-4 3-17Q-5-13 0 0', gilt),
                i * 10 - 13,
                0.91 - i * 0.052,
            ),
        ) +
        path('M-31-55q-6-8 3-17 3 8-3 17', brass),
);
const castle = group(
    'tower',
    path('M-14 0V-61L-17-66V-75H-12V-70H-7V-75H-2V-70H3V-75H8V-70H13V-75H17V-65L14-61V0Z', 'currentColor') +
        path('M-13-75V-90L-16-92Q-2-107 0-127Q2-107 16-92L13-90V-75', 'currentColor') +
        line('M0-125V-145', 'currentColor', 1.4) +
        path('M0-145Q-11-151-24-143L-15-142-20-136Q-10-141 0-136Z', 'currentColor') +
        line('M-12-64H14M0-115L12-93H-10M1-89V-75', moon, 1.3, 0.52) +
        repeat(3, (i) => path('M-3-8V-16Q0-23 3-16V-8Z', i === 1 ? moon : cloud, 'none', 1, 0.82, 'transform="translate(0 ' + -i * 19 + ')"')),
);
function town() {
    const buildings = repeat(11, (i) => {
        const w = 15 + ((i * 3) % 9),
            h = 12 + ((i * 17) % 31);
        return at(
            -245 + i * 14,
            251,
            path('M0 0V-' + h + 'l' + w / 2 + ' -10 ' + w / 2 + ' 10V0Z', 'currentColor') + line('M4 -8v-4m5 4v-4m5 4v-4', moon, 1, 0.9),
        );
    });
    return (
        g(use('tower', -246, 263, 0.52) + use('tower', -182, 246, 0.86) + use('tower', -198, 251, 0.61) + buildings, 'color="' + distant + '"') +
        g(
            use('tower', -222, 274, 0.82) + use('tower', -201, 282, 0.56) + use('tower', -242, 279, 0.36) + at(-9, 27, buildings, 0, 0.97),
            'color="' + near + '"',
        ) +
        path('M-254 274Q-192 235-100 262L-90 310-242 298Z', near)
    );
}
const sky =
    dot(0, 192, 153, ref('sky'), 'none', 1, 0.56) +
    g(
        dot(0, 174, 143, 'none', hi, 1, 0.55) +
            at(
                0,
                172,
                radial(54, (i) => line('M0-48V-' + (i % 3 === 0 ? 131 : 115), hi, i % 3 === 0 ? 1 : 0.55, 0.51)),
            ) +
            dot(0, 180, 142, ref('sun')) +
            pair(
                path('M-165 170Q-115 157-55 166C-103 155-117 155-102 151Q-76 145-56 148Q-84 141-147 150Z', ref('fog'), 'none', 1, 0.66) +
                    line('M-143 177H-82M-140 183H-108M-117 118H-62', hi, 1, 0.72),
            ) +
            repeat(27, (i) => {
                const x = ((i * 53) % 279) - 137,
                    y = 38 + ((i * 31) % 130);
                return i % 8 === 0 ? star(x, y, 0.31, hi) : dot(x, y, 0.5 + (i % 4) * 0.24, hi, 'none', 1, 0.76);
            }),
        'clip-path="' + ref('skyclip') + '"',
    );
const outlineArt =
    line('M-161 192A161 161 0 0 1 161 192', outline, 1.15, 0.66) +
    line('M-166 192A166 166 0 0 1 166 192', outline, 0.9, 0.44, 'stroke-dasharray="1 6"') +
    at(
        0,
        192,
        repeat(13, (i) =>
            g(
                i % 2 === 0 ? path('M0-155-3-162 0-174 3-162Z', gilt, outline, 0.85) + dot(0, -180, 1.9, outline) : line('M0 -157V-169', outline, 1, 0.8),
                'transform="rotate(' + (i * 15 - 90) + ')"',
            ),
        ),
    ) +
    pair(
        line('M-110 74Q-148 112-201 103T-262 118', outline, 1.25, 0.78) +
            line('M-211 102V126', outline, 1, 0.8) +
            dot(-211, 115, 2.2, brass) +
            star(-211, 131, 0.45, brass) +
            star(-264, 121, 0.59, outline) +
            star(-184, 67, 0.78, brass) +
            star(-160, 52, 0.4, outline),
    );
const mist =
    '<linearGradient id="sw-flag-dissolve" x2="0" y2="1"><stop stop-color="white"/><stop offset=".63" stop-color="white"/><stop offset=".94" stop-color="white" stop-opacity="0"/></linearGradient><mask id="sw-flag-town-mist" maskUnits="userSpaceOnUse" x="-300" y="0" width="600" height="314"><rect x="-300" y="0" width="600" height="314" fill="url(#sw-flag-dissolve)"/></mask>';
const skyDust = pair(
    repeat(25, (i) => {
        const x = -(51 + ((i * 67) % 237)),
            y = 16 + ((i * 91) % 294);
        return i % 11
            ? dot(x, y, 0.4 + (i % 5) * 0.29, i % 4 ? outline : brass, 'none', 1, 0.28 + (i % 4) * 0.12)
            : star(x, y, 0.22 + (i % 3) * 0.25, brass);
    }),
);
const stream =
    path('M-123 122C-158 87-208 145-263 131L-235 146-261 169C-202 160-179 117-131 149Z', ref('satin'), ochre, 1.25) +
    line('M-136 129Q-172 116-205 134T-251 136M-149 139Q-176 126-211 151L-251 165', gilt, 1.55) +
    path('M-127 137Q-162 145-158 165Q-146 154-110 165Z', ink, gilt, 1);
const side = group(
    'side',
    use('tip', 0, -3, 0.76) +
        path('M-52-2H52V2H-52Z', rod, ochre, 0.95) +
        pair(dot(51, 0, 3.5, brass, ochre, 0.9) + use('tassel', 49, 4, 0.56, -5)) +
        path('M-42 1H42Q38 58 43 131L0 178-43 131Q-39 54-42 1Z', linen, ochre, 1.5) +
        path('M-36 3H36Q32 60 37 129L0 168-37 129Q-32 62-36 3Z', 'none', trim, 2.1) +
        pair(
            line('M-31 15V126L-9 149M-30 56Q-29 34-8 31M-30 109Q-22 123-6 124', script, 1.15, 0.84) +
                path('M-25 37Q-29 22-15 21Q-16 33-25 37', trim) +
                dot(-23, 128, 1.6, script),
        ) +
        dot(0, 77, 24, 'none', script, 1.1, 0.77) +
        dot(0, 77, 20.4, trim, thread, 1.15) +
        path('M0 29-3 41 0 48 3 41ZM0 106-3 111 0 124 3 111Z', thread, script, 0.8) +
        star(0, 144, 0.44, script) +
        repeat(5, (i) => at(-34 + i * 17, 0, path('M-5 8V-3Q0-7 5-3V8Z', linen, ochre, 0.9))),
);
const sun = radial(8, (i) => path(i % 2 ? 'M0-16-1-10 1-10Z' : 'M0-18-2.5-10 2.5-10Z', hi)) + dot(0, 0, 6.8, hi);
const moonSigil = path('M8-12A14 14 0 1 0 8 12A13 13 0 0 1 8-12', hi) + star(6, 0, 0.62, hi);
const sideFlags = pair(use('side', -140, 118, 0.93, -12)) + at(-140, 118, at(0, 77, sun), -12, 0.93) + at(140, 118, at(0, 77, moonSigil), 12, 0.93);
const frontCloth =
    path('M-75 69H75L75 232Q42 246 0 291Q-42 246-75 232Z', velvet, ochre, 2.5) +
    path('M-75 71H75L75 229Q42 243 0 289Q-42 243-75 229Z', 'none', gilt, 2.35) +
    pair(
        path('M-72 71Q-57 115-69 225L-53 237Q-69 147-49 71ZM-33 74Q-12 132-29 263L-40 251Q-25 183-33 74Z', ink, 'none', 1, 0.18) +
            path('M-70 84Q-49 165-58 229Q-55 127-39 79ZM-14 78Q-5 146-19 267Q-10 262-7 272Q-3 164-14 78', hi, 'none', 1, 0.1) +
            line('M-65 75V223Q-32 241 0 278M-60 81V219L-36 237', gilt, 1.65) +
            line('M-55 111Q-44 95-18 91L0 83M-62 119Q-49 102-23 96L0 87M-55 204Q-53 227-23 229Q-19 247 0 252', gilt, 1.1) +
            path('M-54 103V84H-30Q-48 89-54 103M-56 212V222L-43 229Q-53 220-56 212', brass) +
            use('laurel', -11, 239, 0.83, -12) +
            star(-43, 120, 0.4, hi),
    ) +
    use('jewel', 0, 262, 0.48) +
    star(0, 103, 0.55, hi) +
    use('crest', 0, 163);
const pole =
    path('M-5 36H5V242H-5Z', gilt, ochre, 1.3) +
    use('tip', 0, 46, 1.03) +
    use('jewel', 0, 33, 0.61) +
    path('M-6 47H6V53H-6Z', rod, ochre, 1) +
    pair(line('M0 49Q-53 103-96 68', ochre, 3) + line('M0 48Q-53 101-96 67', hi, 1.4)) +
    path('M-99 64H99V71H-99Z', rod, ochre, 1) +
    pair(
        path('M91 61H98L108 67 98 74H91Z', gilt, ochre, 1.2) +
            dot(87, 67, 6, brass, ochre, 1.25) +
            dot(85, 65, 2, hi) +
            use('tassel', 87, 72, 1.1, -3) +
            line('M77 70Q75 106 85 121', brass, 1.5),
    );
const loops = repeat(5, (i) =>
    at(-62 + i * 31, 65, path('M-7 16V-3Q0-9 7-3V16Z', velvet, ochre, 1) + line('M-7 14H7M-7 11H7', gilt, 1) + dot(0, 5, 1.6, hi)),
);
const trailing = pair(
    line('M-150 318C-232 304-263 297-269 244Q-272 228-282 225M-175 316Q-267 331-293 285', outline, 1.35, 0.83) +
        use('fern', -177, 318, 0.83, -54, 0.88) +
        use('fern', -183, 312, 0.7, -25, 0.86) +
        star(-286, 255, 0.54, outline) +
        dot(-269, 245, 2.4, thread) +
        dot(-293, 285, 2.7, brass) +
        dot(-282, 225, 2.4, brass),
);
const vines = trailing + use('flank');

// 各主题共用旗面与卷轴，分别绘制主徽和两侧装饰。
const variants = (centre, details) => group('crest', centre) + group('flank', details);
const glints = (list, c = stitch) => list.map(([x, y, s]) => star(x, y, s, c)).join('');
const halo = (r, c, a = 0.75) => dot(0, 0, r, 'none', c, 1.2, a, 'stroke-dasharray="1 5"');
const twine = (d, c = outline, a = 0.8) => line(d, c, 1.35, a, 'stroke-dasharray="2 5"');
const petal = group(
    'petal',
    path('M-12-4Q-5-16 2-10Q14-11 11 0Q8 8-9 9Q-5 2-12-4Z', ref('coral'), '#c35663', 0.9) + line('M-9-4Q-3-10 3-8M-8 7Q0 4 3-1', '#fff3df', 1.2, 0.82),
);
const roses =
    grad('coral', ['#fff6da', '#ffb4ab', '#b33051'], 'd') +
    petal +
    group(
        'rose-lite',
        radial(5, (i) => path('M-4 3Q-19-7-9-20Q3-29 13-20Q21-12 3 4Z', i % 2 ? '#d05063' : '#e9858b', '#ffe9c9', 1.35)) +
            at(
                0,
                0,
                radial(4, (i) => path('M0 4C-18 1-19-16-4-17Q14-17 10-5L0 5', i % 2 ? '#b32d4d' : '#de586e', '#ffd7b7', 1.35)),
                23,
            ) +
            path('M-7-5Q0-12 8-4Q13 5 2 9Q-10 12-10 1Q-9-5 1-4Q9-1 3 4Q-2 7-4 1', '#942441', '#ffd7bc', 1.85),
    ) +
    variants(
        halo(47, thread) +
            dot(0, 0, 42, ink, thread, 1.35, 0.66) +
            radial(
                8,
                (i) =>
                    path('M0-18C-13-25-14-34 0-44C14-34 13-25 0-18Z', i % 2 ? '#c86475' : '#f3a3a4', stitch, 1.5) +
                    path('M0-39-4-31 0-28 4-31Z', i % 2 ? '#ffd2ae' : '#fff2ce') +
                    dot(0, -44, 1.9, stitch),
            ) +
            dot(0, 0, 28, ink, stitch, 1.6) +
            use('rose-lite', 0, 0, 1, 9) +
            glints([
                [-39, -30, 0.38],
                [38, 28, 0.43],
                [0, 56, 0.58],
            ]),
        line('M-219 300Q-248 288-262 256Q-273 236-287 223M182 308Q241 302 267 254', sage, 1.8, 0.9) +
            use('mark-rose', -222, 287, 0.88, 12) +
            use('mark-rose', 219, 291, 0.68, -11) +
            use('petal', -281, 194, 1.06, -34) +
            use('petal', -301, 213, 0.46, 24) +
            use('petal', -264, 222, 0.52, 73) +
            use('petal', 233, 62, 0.95, 18) +
            use('petal', 255, 83, 0.61, -44) +
            use('petal', 280, 233, 0.7, 15) +
            glints(
                [
                    [-299, 184, 0.36],
                    [252, 52, 0.45],
                    [292, 244, 0.38],
                ],
                outline,
            ),
    );
const stones =
    grad('jade', ['#cdffde', '#63edbb', '#10b386', '#006954', '#003d38'], 'd') +
    group(
        'cut-jade',
        path('M0-31 19-18 19 14 0 31-19 14-19-18Z', ref('jade'), '#ffe6a6', 2.3) +
            path('M0-29V-16L-10-10-17-17Z', '#e1fff2') +
            path('M17-16 9-10 0-16 0-29Z', '#78d6ae') +
            path('M17-16 9-10 9 10 17 14Z', '#0c765c') +
            path('M-17 14-10 10 0 17 0 29Z', '#0aa682') +
            path('M0 17 9 10 17 14 0 29Z', '#74d8a2') +
            path('M0-16 9-10 9 10 0 17-10 10-10-10Z', '#08594f', '#8df8c9', 1.4) +
            path('M-9-9 0-15 8-9-9 7Z', '#00a582') +
            star(-5, -8, 0.68, '#effff5'),
    ) +
    variants(
        pair(
            line('M0-48-29-24V17L0 48M-29-16H-36V12L-14 33M-36-9H-44L-40 8-17 32', stitch, 1.8) +
                path('M-30-25-40-29-31-11Z M-29 17-26 33-6 43Z', gilt) +
                dot(-38, -34, 2, stitch),
        ) +
            path('M0-43 25-21V18L0 42-25 18V-21Z', ink, thread, 2.2) +
            use('cut-jade', 0, 0, 1.07) +
            glints([
                [0, 52, 0.66],
                [35, -24, 0.48],
                [-30, 11, 0.44],
            ]),
        pair(
            line('M-186 131Q-224 171-271 147V181M-251 156V174', brass, 1.5) +
                dot(-271, 170, 2.8, thread) +
                star(-251, 179, 0.5, thread) +
                use('cut-jade', -271, 197, 0.48) +
                line('M-271 213V222', thread, 1.3) +
                star(-271, 224, 0.35, hi) +
                star(-284, 190, 0.56, thread),
        ) +
            use('mark-emerald', -231, 278, 0.66, -38) +
            use('mark-emerald', 228, 280, 0.63, 37) +
            star(239, 64, 0.66, thread) +
            star(-302, 237, 0.42, brass),
    );
const bambooLeaf = group('bamboo-leaf', path('M0 0Q-3-22 12-37Q9-14 0 0', sage) + line('M1-3 9-29', laurel, 0.8, 0.8));
const bamboo =
    bambooLeaf +
    group(
        'branch',
        line('M-1 11Q5-25 31-53M11-20 2-34M15-25 38-23M29-51 19-62', sage, 2.3) +
            [
                [2, -33, -59, 0.91],
                [3, -32, -89, 0.78],
                [4, -29, -153, 0.84],
                [27, -25, 64, 0.76],
                [31, -24, 109, 1],
                [31, -50, -8, 0.65],
                [24, -42, 32, 0.85],
                [17, -61, -43, 0.72],
            ]
                .map(([x, y, r, s]) => use('bamboo-leaf', x, y, s, r))
                .join(''),
    ) +
    variants(
        dot(0, 0, 41, parchment, thread, 1.7) +
            line('M-39 10A40 40 0 0 1 30-26M38-16A42 42 0 0 1-21 37', stitch, 2.3, 0.94) +
            dot(13, -14, 13, '#d3583f') +
            path('M-38 11-24 2-17 5-5-4 6 10 18 4 29 12 39 10Q29 38 0 40Q-24 41-38 11Z', '#cbb68d') +
            path('M-33 21-19 12-3 17 18 9 31 13 38 12Q29 39 0 39Q-20 39-33 21Z', '#8c9771') +
            line('M-13 20H28M-8 26H10M20 1H35M-34 18H-19', hi, 1.75) +
            use('branch', -22, 28, 0.72, -14) +
            at(24, 25, path('M-8-10H8V10H-8Z', '#a73324', hi, 1.2) + line('M-4-6V6H4V2H0V-6H4V-2', hi, 1.4), 6) +
            star(0, 53, 0.56, hi),
        use('branch', -259, 267, 0.92, -46, 0.86) +
            use('branch', 222, 276, 0.9, 18, 0.84) +
            use('bamboo-leaf', 218, 81, 0.72, 38) +
            use('bamboo-leaf', 239, 86, 0.49, 69) +
            use('bamboo-leaf', -287, 174, 0.54, 172) +
            line('M-302 215H-263M-293 223H-266M256 196H301M280 189H291', ochre, 1.1, 0.65),
    );

const constellation = (d, nodes) =>
    line(d, '#acc8ff', 1.22, 0.82) + nodes.map(([x, y, r]) => dot(x, y, r * 2, '#95ccff', 'none', 1, 0.13) + dot(x, y, r, '#fff3ca')).join('');
const stars = variants(
    halo(44, stitch) +
        dot(0, 0, 34, ink, thread, 1.3, 0.7) +
        dot(0, 0, 28, 'none', stitch, 1, 0.6) +
        at(0, 0, oval(0, 0, 53, 17, 'none', '#ffddaa', 1.9), -28) +
        radial(4, (i) => at(0, 0, star(0, -37, 0.43, hi), 45)) +
        use('mark-starglass', 0, 0, 1.42) +
        star(-43, 14, 0.62, hi) +
        dot(46, -18, 3.1, '#ffebb4') +
        star(0, 55, 0.48, hi),
    constellation('M-265 82-238 52-213 70-174 41M-238 52-200 29', [
        [-265, 82, 2.3],
        [-238, 52, 3.2],
        [-213, 70, 2.8],
        [-174, 41, 1.8],
        [-200, 29, 1.9],
    ]) +
        constellation('M242 197 282 180 304 213 280 240 299 267M242 197 280 240', [
            [242, 197, 2.2],
            [282, 180, 3.4],
            [304, 213, 2],
            [280, 240, 2.8],
            [299, 267, 1.8],
        ]) +
        use('mark-starglass', -238, 52, 0.56, 9) +
        use('mark-starglass', 281, 180, 0.55, -12) +
        line('M-299 216Q-271 182-247 179M-294 222Q-284 206-271 201M174 93Q205 71 247 68', '#9cc9f9', 1.25, 0.91) +
        glints(
            [
                [-298, 215, 0.79],
                [184, 86, 0.64],
                [253, 52, 0.46],
                [-263, 247, 0.49],
                [280, 239, 0.42],
            ],
            '#ffeabc',
        ),
);
const folded = group(
    'crane',
    path('M-13 4-4-37 18 5 3 20Z', '#f8deb1', '#796940', 1.3) +
        path('M-16 4-31-11-47-7-30-21-23-17-6 3 50-10 13 16-7 22Z', '#fffcef', '#796940', 1.1) +
        path('M-30-21-47-7-33-10Z', '#eca56e') +
        path('M-29-18-17 4-7 20-21-6Z', '#c4b58c') +
        path('M-13 5 40-32 20 8-6 21Z', '#fffdf2', '#a38d5d', 1.25) +
        path('M-5 20 40-32 20 8Z', '#efcd8d') +
        path('M11 12 40-32 17 8Z', '#f9e9b9') +
        line('M-6 21 40-32M-17 3-12 6', ochre, 1.1, 0.79),
);
const washi =
    folded +
    variants(
        dot(0, 0, 38, 'none', thread, 1.4) +
            dot(0, -9, 27, '#f4b258', stitch, 1.3) +
            line('M-40-17H-20M-31-21H0M15-11H42M-24 26H33M-16 32H9', hi, 1.4, 0.88) +
            use('crane', 0, 3, 1.02, -4) +
            glints(
                [
                    [0, 50, 0.67],
                    [-26, -35, 0.47],
                    [36, 20, 0.36],
                ],
                stitch,
            ),
        use('mark-washipaper', -217, 287, 0.86, 17) +
            use('mark-washipaper', 229, 274, 0.66, -27) +
            use('mark-washipaper', -286, 197, 0.54, 17) +
            use('mark-washipaper', 236, 68, 0.65, -26) +
            twine('M-302 187Q-304 230-260 216M198 70Q245 42 269 83') +
            path('M276 204Q287 197 292 207Q295 219 276 204M-247 67Q-250 51-232 54Q-231 66-247 67', parchment, ochre, 0.9) +
            glints(
                [
                    [-297, 176, 0.44],
                    [213, 88, 0.43],
                    [284, 227, 0.42],
                ],
                outline,
            ),
    );
const sweet =
    group(
        'candy',
        pair(path('M-6-3Q-20-14-18-5L-16 0Q-22 13-6 5Z', '#ffb480', '#be6739', 1.4)) +
            dot(0, 0, 10, hi, '#b66a36', 1.3) +
            path('M-9 2Q-5-6 1-10Q6-9 7-6Q-3-1-5 8Q-9 5-9 2M2 9Q4 4 10 0Q10 8 2 9', '#e99174'),
    ) +
    variants(
        radial(12, (i) => dot(0, -34, 11, hi, thread, 1.3)) +
            dot(0, 0, 37, hi) +
            dot(0, 0, 37, 'none', '#db9858', 1.6, 0.92, 'stroke-dasharray="3 5"') +
            oval(0, 23, 28, 7, '#ecb26e', 'none', 1, 0.56) +
            use('mark-pudding', 0, -2, 1.19) +
            pair(oval(-17, 11, 4, 2.3, '#ef9073')) +
            glints([
                [0, 53, 0.68],
                [-37, -27, 0.53],
                [41, -18, 0.36],
            ]),
        use('candy', -282, 194, 1.05, -26) +
            use('candy', 234, 68, 0.86, 28) +
            glints(
                [
                    [-260, 206, 0.43],
                    [210, 61, 0.4],
                    [262, 87, 0.52],
                    [271, 224, 0.68],
                ],
                outline,
            ) +
            [
                [-235, 263, 8],
                [213, 285, 11],
                [278, 200, 7],
                [-297, 219, 5],
                [-245, 56, 6],
            ]
                .map(([x, y, r], i) => dot(x, y, r, i % 2 ? '#ffcc76' : '#fff4c7', '#c2713f', 1.3) + dot(x - r * 0.28, y - r * 0.31, r * 0.32, hi))
                .join('') +
            pair(path('M-230 288q-7-9-14-4q-6 5-3 10l16 10 12-12q4-6-2-10q-6-3-9 6', '#ed9883', '#bb754a', 1.3)),
    );
const sorcery =
    grad('amethyst', ['#f8efff', '#c28fe7', '#9360cf', '#421456'], 'd') +
    group(
        'crystal',
        path('M0-22 13-5 9 9 0 20-9 9-13-5Z', ref('amethyst'), '#ffdfa8', 1.6) +
            path('M-11-5 0-21-4-4 0 17Z', '#edbcff') +
            path('M1-18 12-5 5-3Z', '#b689da') +
            path('M0 19 13-5 5-3Z', '#693993') +
            line('M-11-5-4-4 5-3 12-5 M1-18 5-3 0 19', '#ffebff', 1) +
            star(0, -6, 0.48, hi),
    ) +
    group(
        'tome',
        pair(
            path('M0 2Q-17-12-38-7L-45 20Q-23 16-4 27H0Z', '#482045', thread, 2.2) +
                path('M0 0Q-14-14-35-11L-41 15Q-26 12 0 23Z', parchment, ochre, 1.35) +
                path('M0 0Q-20-14-33-13L-36 10Q-14 11 0 22Z', hi, brass, 1.5) +
                line('M-28-6Q-16-5-6 1M-29 0Q-14 1-7 7M-29 5Q-14 6-8 12', ochre, 1.25, 0.86),
        ) +
            path('M-18 15-11 17-9 32-15 28-19 29Z', red, thread, 1) +
            dot(0, 22, 3.6, brass),
    ) +
    variants(
        at(
            0,
            -4,
            halo(45, brass) +
                dot(0, 0, 38, ink, thread, 1.7, 0.6) +
                dot(0, 0, 33, 'none', thread, 1, 0.85) +
                line('M0-38 34 15-34 15ZM0 38 34-15-34-15Z', thread, 1.16, 0.78) +
                radial(6, (i) => dot(0, -38, 2.8, thread)),
        ) +
            use('crystal', 0, -15, 0.92) +
            use('tome', 0, 16, 1) +
            glints(
                [
                    [-27, -26, 0.53],
                    [30, -21, 0.37],
                    [0, 54, 0.62],
                ],
                hi,
            ),
        use('crystal', -278, 201, 0.94, -18) +
            use('crystal', 243, 64, 0.78, 22) +
            use('crystal', 275, 227, 0.56, 15) +
            at(-278, 201, oval(0, 0, 25, 8, 'none', thread, 1.26), -23) +
            at(243, 64, oval(0, 0, 21, 7, 'none', brass, 1.36), 28) +
            twine('M-300 177Q-264 151-244 194M225 81Q269 104 273 59M258 226Q298 203 291 249', brass) +
            glints(
                [
                    [-297, 178, 0.6],
                    [-263, 221, 0.39],
                    [270, 51, 0.45],
                    [292, 247, 0.6],
                    [-206, 282, 0.66],
                    [222, 273, 0.56],
                ],
                '#ffdf9e',
            ),
    );
const moonveil = variants(
    at(
        0,
        -163,
        g(
            dot(0, 164, 47, 'none', stitch, 1, 0.45, 'stroke-dasharray="1 5"') +
                path('M-9 121A44 44 0 1 0 43 165C34 189 4 197-16 179C-34 162-30 136-9 121Z', stitch) +
                path('M-22 133Q-47 162-23 189Q0 209 29 189', 'none', thread, 1.25) +
                star(17, 125, 0.43, stitch) +
                star(29, 173, 0.42, stitch) +
                star(-8, 134, 0.31, stitch) +
                star(0, 219, 0.55, stitch),
        ) + at(0, 163, use('butterfly', 7, -8, 0.76, -13), 0, 1.14),
    ),
    g(
        use('butterfly', -284, 189, 0.6, -24) +
            use('butterfly', 236, 65, 0.55, 23) +
            line(
                'M-280 201C-256 207-292 234-304 220Q-311 205-294 211M233 77C224 89 258 96 257 80Q256 73 249 77Q238 86 277 104',
                outline,
                1.2,
                0.72,
                'stroke-dasharray="2 5"',
            ),
    ),
);
const charter =
    oval(0, 352, 263, 26, ref('shade')) +
    pair(
        path('M-89 326Q-168 330-218 315L-204 330-236 342Q-204 350-112 345Z', ref('satin'), ochre, 1.15) +
            line('M-98 333Q-179 335-212 319M-229 342Q-203 347-145 345', gilt, 1.8),
    ) +
    path('M-160 301Q-36 284 154 300L175 336Q0 344-172 336Z', parchment, ochre, 1.5) +
    path('M-166 301Q-115 286 0 294Q115 286 166 301L174 325Q140 345 0 341Q-140 345-174 325Z', parchment, ochre, 1.6) +
    pair(
        at(
            -156,
            317,
            path('M0-20H103V21H0Z', parchment, ochre, 1.4) +
                oval(0, 0, 20, 21, rod, ochre, 1.6) +
                path('M8 14C-2 23-18 9-14-5S11-22 14-5S-6 14-7 1S9-8 6 1Q2 7 0 1', cloud, ochre, 2) +
                line('M25-19V20M30-19V20', ochre, 1.5) +
                repeat(3, (i) => line('M43 ' + (i * 6 - 6) + 'h' + (28 + ((i * 13) % 17)), ochre, 1.45, 0.72)),
            -4,
        ),
    ) +
    path('M-47 293Q0 299 47 293L49 339Q0 348-49 339Z', parchment, ochre, 1.5) +
    pair(path('M-39 293H-27V342H-39Z', rod, ochre, 1.1) + line('M-42 298Q-30 325 0 326', gilt, 3)) +
    pair(path('M0 323Q-16 355-29 377L-14 371-7 385 4 341Z', red, ochre, 1.4) + line('M-23 371-5 343', gilt, 1.3)) +
    at(
        0,
        331,
        path('M-21-5Q-24-16-10-19Q-1-27 11-20Q22-20 21-7Q28 5 20 13Q18 26 4 23Q-9 29-17 19Q-29 12-21-5', ref('satin'), ochre, 1.7) +
            dot(0, 0, 18, ink, gilt, 2) +
            dot(0, 0, 14, red, brass, 1.25) +
            use('jewel', 0, 0, 0.84) +
            pair(star(-10, 0, 0.24, hi)),
    ) +
    star(-125, 304, 0.68, hi) +
    star(94, 329, 0.49, hi);
const art =
    skyDust +
    outlineArt +
    g(sky, 'mask="url(#sw-flag-town-mist)" opacity=".64"') +
    g(pair(town()), 'mask="url(#sw-flag-town-mist)" opacity=".65"') +
    g(pair(stream), 'opacity=".84"') +
    sideFlags +
    at(0, -6, pole + frontCloth + loops) +
    vines +
    charter +
    star(-87, 64, 0.85, hi) +
    star(149, 115, 0.8, hi) +
    star(2, 18, 0.51, hi);

const themes = {
    rose: roses,
    moonveil: butterfly + moonveil,
    emerald: stones,
    threadbook: bamboo,
    starglass: stars,
    washipaper: washi,
    pudding: sweet,
    grimoire: sorcery,
};

function renderFactionArt(key) {
    const mark = key === 'moonveil' ? 'butterfly' : 'mark-' + key;
    const { motif, edge } = renderArchiveTrim(key, {
        mark: '<use href="#sw-flag-' + mark + '"/>',
        trim: gilt,
        inset: key === 'moonveil',
    });
    const defs = (key === 'moonveil' ? '' : group(mark, motif)) + group('edge', g(edge, 'stroke-linecap="round" stroke-linejoin="round"')) + themes[key];
    return (
        '<svg class="sw-flag-art" xmlns="http://www.w3.org/2000/svg" viewBox="-328 -2 656 408" aria-hidden="true" focusable="false"><defs><clipPath id="sw-flag-skyclip"><circle cy="192" r="152"/></clipPath>' +
        gradients +
        mist +
        medallion +
        tip +
        tassel +
        leaf +
        sprig +
        laurels +
        castle +
        side +
        defs +
        '</defs>' +
        g(art, 'stroke-linejoin="round" stroke-linecap="round"') +
        '</svg>'
    );
}

// 看板会随会话刷新，只复用最近一次的静态空页，不保存档案数据。
let cached;
export function renderFactionEmpty(theme, enabled) {
    const key = Object.hasOwn(themes, theme) ? theme : 'rose';
    if (cached?.key === key && cached.enabled === enabled) return cached.html;
    const html = `<section class="sw-flag-empty" aria-labelledby="sw-flag-title">
        ${renderFactionArt(key)}
        <div class="sw-flag-copy">
            <h2 id="sw-flag-title">
                <svg aria-hidden="true" viewBox="0 0 115 24"><g id="sw-flag-ornament"><path d="M6 12H92M58 12Q74 12 84 6M64 12Q78 12 89 18" stroke="currentColor" fill="none"/><path d="M0 12l6-2 6 2-6 2Zm72-2Q78 2 91 4Q84 10 72 10m5 4q9 8 18 5-7-5-18-5m19-2 9-3 3-7 2 7 5 3-5 3-2 7-3-7Z"/></g></svg>
                <span>暂无势力记录</span>
                <svg aria-hidden="true" viewBox="0 0 115 24"><use href="#sw-flag-ornament"/></svg>
            </h2>
            <p aria-live="polite">${enabled ? '有新进展时会显示在这里。' : '开启脉络记录后，从新归档开始收录。'}</p>
            <button class="sw-flag-help" type="button" aria-haspopup="dialog" aria-controls="sw-flag-guide">
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20"/></svg>
                <span>势力如何收录</span>
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>
            </button>
        </div>
        <dialog id="sw-flag-guide" class="sw-flag-dialog" aria-labelledby="sw-flag-guide-title">
            <header>
                <span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 22V3m0 1c4-4 10 4 16 0v11c-6 4-12-4-16 0M3 22h4"/><path d="m13 8 1 2 2 1-2 1-1 2-1-2-2-1 2-1Z" fill="currentColor" stroke="none"/></svg></span>
                <h4 id="sw-flag-guide-title">势力如何收录</h4>
                <button type="button" aria-label="关闭说明" autofocus><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
            </header>
            <p>开启<strong>「剧情脉络」</strong>后，溯微会从下次归档开始记录各方动向。</p>
            <h5>哪些变化会记下来？</h5>
            <p>成员加入或退出、驻地迁移、结盟或决裂都会分开记录。</p>
            <p>比如，青山盟向云川阁提出结盟。云川阁表态前，档案里只会记下青山盟的提议。</p>
            <h5>为什么这里还是空的？</h5>
            <p>${enabled ? '如果剧情里只提到了势力的名字，还没有明确的变化，这里就会暂时留空。' : '「剧情脉络」已关闭。可以在「设置 → 运行」中开启。'}</p>
        </dialog>
        <svg class="sw-page-corner corner-tl" viewBox="0 0 140 120" aria-hidden="true"><use href="#sw-flag-edge"/></svg>
        <svg class="sw-page-corner corner-tr" viewBox="0 0 140 120" aria-hidden="true"><use href="#sw-flag-edge"/></svg>
        <svg class="sw-page-corner corner-bl" viewBox="0 0 140 120" aria-hidden="true"><use href="#sw-flag-edge"/></svg>
        <svg class="sw-page-corner corner-br" viewBox="0 0 140 120" aria-hidden="true"><use href="#sw-flag-edge"/></svg>
    </section>`;
    cached = { key, enabled, html };
    return html;
}
