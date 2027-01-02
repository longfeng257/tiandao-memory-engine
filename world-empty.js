import { renderArchiveEmpty } from './archive-view-ui.js';
import { archiveTheme, renderArchiveFrameDefs } from './archive-frame.js';
import { renderArchiveMotif } from './character-empty.js';

// 「潮汐之间」灯塔与归帆各自成景，在流沙落下的地方交会。
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const R = (a) => Math.round(a * 100) / 100;
const g = (content, attrs = '') => '<g ' + attrs + '>' + content + '</g>';
const id = (key) => 'sw-hour-' + key;
const ref = (key) => 'url(#' + id(key) + ')';
const def = (key, svg) => g(svg, 'id="' + id(key) + '"');
const use = (key) => '<use href="#' + id(key) + '"/>';
const tr = (x, y, body, deg = 0, scale = 1, opacity = 1) =>
    g(body, 'transform="translate(' + R(x) + ' ' + R(y) + ') rotate(' + R(deg) + ') scale(' + scale + ')" opacity="' + opacity + '"');
const both = (svg) => svg + g(svg, 'transform="scale(-1 1)"');
const paint = (fill = 'none', stroke = 'none', weight = 1, opacity = 1) =>
    ' fill="' +
    fill +
    '"' +
    (stroke === 'none' ? '' : ' stroke="' + stroke + '" stroke-width="' + weight + '"') +
    (opacity === 1 ? '' : ' opacity="' + opacity + '"') +
    '/>';
const p = (d, ...color) => '<path d="' + d + '"' + paint(...color);
const l = (d, ...pen) => p(d, 'none', ...pen);
const e = (x, y, rx, ry, ...col) => '<ellipse cx="' + R(x) + '" cy="' + R(y) + '" rx="' + R(rx) + '" ry="' + R(ry) + '"' + paint(...col);
const c = (x, y, r, ...col) => '<circle cx="' + R(x) + '" cy="' + R(y) + '" r="' + r + '"' + paint(...col);
const grad = (key, cols, direction = 'v') => {
    const tag = direction === 'o' ? 'radialGradient' : 'linearGradient';
    const axes = { h: ' x2="1" y2="0"', v: ' x2="0" y2="1"', d: ' x1=".05" y1="0" x2=".93" y2="1"', o: '' };
    return (
        '<' +
        tag +
        ' id="' +
        id(key) +
        '"' +
        axes[direction] +
        '>' +
        cols
            .map((value, i) => {
                const [color, alpha = 1] = value.split('|');
                return '<stop offset="' + R(i / (cols.length - 1)) + '" stop-color="' + color + '" stop-opacity="' + alpha + '"/>';
            })
            .join('') +
        '</' +
        tag +
        '>'
    );
};
const [deep, light, brass, shadow, coat, silk, leaf, sage, horizon, mist, coast, ink, moon, sky, mid, sun, paper, thread] =
    'ink shine metal edge cloth silk leaf sage cloud far near rule moon sky middle thread stitch trim'.split(' ').map((t) => 'var(--wf-' + t + ')');
const gold = ref('gold'),
    wire = ref('wire'),
    trim = 'var(--empty-foil)',
    cream = 'var(--empty-page)',
    dust = '#fff5c2';
const star = (x, y, s, col = trim, angle = 0) => tr(x, y, p('M0-12Q1-1.8 8 0Q1 1.8 0 12Q-1 1.8-8 0Q-1-1.8 0-12', col), angle, s);
const sparkle = star(0, 0, 1.3, light) + star(0, 0, 0.7, sun, 45) + c(0, 0, 2, light);
const jewel =
    p('M0-17 12 0 0 17-12 0Z', deep, wire, 2) +
    p('M0-12 8 0 0 12-8 0Z', silk) +
    p('M0-12 4 0 0 12-4 0Z', coat) +
    p('M0-12-4 0-8 0Z', paper) +
    p('M0 12 8 0 4 0Z', deep) +
    star(-3, -5, 0.28, light);
const gradients =
    grad('gold', [shadow, brass, light, sun, brass, shadow, sun, light, brass, shadow], 'h') +
    grad('wire', [shadow, brass, light, brass, shadow, brass, light, brass], 'd') +
    grad('gilt', [paper, brass, shadow, brass]) +
    grad('velvet', [deep, coat, silk, coat, deep], 'h') +
    grad('lilac', ['#f9f4ff', '#b999e5', '#8463c6', '#b0c3ff'], 'd') +
    grad('glow', [dust, moon + '|.55', moon + '|0'], 'o') +
    grad('mist', [horizon + '|.7', mid + '|.24', mid + '|0'], 'o') +
    grad('cloud', [sky, mid, horizon, moon]) +
    grad('bay', [horizon, mid, coast, deep]) +
    grad('hill', [coast, deep]) +
    grad('shade', [deep + '|.44', deep + '|.18', deep + '|0'], 'o') +
    grad('sea', [mid, coat, deep], 'd') +
    grad('glass', [sun + '|.72', light + '|.25', light + '|0', deep + '|0', deep + '|.25', light + '|.55', sun + '|.19'], 'h') +
    grad('sand', ['#fffdee', '#ffe193', '#ffb14f', '#eb8542', coat]) +
    grad('inside', [deep, coat, mid, moon, horizon]) +
    grad('down', [moon, mid, coat, deep]) +
    grad('vellum', [light, cream, 'var(--empty-shade)', brass], 'd');

// 两道圆窗共用同一条地平线。
const windowShape = 'M0 315C-113 348-223 319-248 242A99 99 0 0 1-132 114A142 142 0 0 1 132 114A99 99 0 0 1 248 242C223 319 113 348 0 315Z';
const lantern =
    p('M-203 253-181 170H-163L-148 256Z', cream, deep, 1.6) +
    p('M-174 172-176 244-150 249-163 172Z', mist) +
    p('M-164 174-156 243-150 249Z', coast) +
    p('M-187 193Q-172 190-159 193L-157 207Q-174 204-190 207ZM-195 227Q-174 222-154 226L-151 239-198 240Z', coat) +
    l('M-181 172-195 236', light, 2.6) +
    p('M-180 183v-5q2-4 4 0v5ZM-184 218v-6q2-5 4 0v6Z', deep) +
    p('M-186 166V146H-158V166Z', deep) +
    p('M-183 165V148H-161V165Z', dust) +
    l('M-172 148V166M-181 149V166M-163 149V166', coat, 1.5) +
    p('M-193 146Q-176 139-172 131Q-167 139-151 146Z', coat, deep, 1.5) +
    p('M-188 144-172 132-177 144Z', silk) +
    l('M-172 132V120M-192 166H-152M-190 161H-154M-190 161V167M-154 161V167', deep, 1.7) +
    p('M-192 167H-152L-161 173H-183Z', deep, shadow) +
    c(-172, 124, 2.6, brass) +
    p('M-177 155-70 119V148L-177 158ZM-178 154-253 140V165L-178 158Z', dust, 'none', 1, 0.48) +
    c(-177, 156, 34, ref('glow')) +
    star(-177, 156, 0.72, light);
const pine = p('M0-35-7-15-3-17-11-6-7-8-15 4H13L7-8 10-6 4-17 6-15Z', deep) + p('M0-34-7-15-3-17-11-6-7-8-15 4-4 0-2-10Z', coast);
const cliff =
    p('M-270 255-230 231-207 239-191 229-173 235-161 230-146 238-131 237-107 263-82 280-273 285Z', ref('hill')) +
    l('M-209 238-193 233-200 250-195 249-204 263M-170 239-159 235-145 241-157 257M-139 241-115 264', mist, 1.25, 0.75) +
    tr(-220, 237, pine, 0, 0.96) +
    tr(-207, 239, pine, 0, 0.6) +
    tr(-137, 239, pine, 0, 0.78) +
    tr(-122, 251, pine, 0, 1.12) +
    tr(-110, 256, pine, 0, 0.62);
const ship =
    l('M-6 7V-95M24 6V-64M-33 5V-54M-6-79-56-3M-6-79 47-4', deep, 1.8) +
    p('M-5-94Q-14-101-34-91L-22-90-29-84Q-18-91-5-87Z', coat, deep, 0.9) +
    p('M-10-77Q-26-41-45-20Q-27-22-10-12Q-22-40-10-77Z', cream, deep, 1.1) +
    p('M-3-82Q34-48 17-14Q14-17-5-11Q6-37-3-82Z', ref('vellum'), deep, 1.2) +
    p('M-2-79Q18-45 9-15L17-15Q32-45-2-79Z', mist, 'none', 1, 0.76) +
    p('M26-61Q48-37 44-13Q36-17 21-11Q32-27 26-61Z', cream, deep) +
    p('M-35-50Q-43-41-55-13L-43-14Z', moon, deep) +
    p('M-58-7Q-21 3 18-2L45-6 54-13 44 8 25 14H-30Z', deep, deep, 1.6) +
    l('M-48-3Q0 8 47-5M-30 9H30', brass, 1.5) +
    times(6, (i) => c(-20 + 9 * i, 5, 1.4, light)) +
    l('M-67 14H32M17 17H58M-56 18H-13M-21 22H12', light, 1.3, 0.86);
const scenery =
    p('M-270 20H270V244H-270Z', ref('cloud')) +
    c(177, 161, 68, ref('glow')) +
    c(177, 161, 30, dust) +
    c(177, 161, 35, 'none', light, 0.9, 0.65) +
    p('M-268 212-241 193-223 206-171 182-112 200 26 216 146 209 179 184 191 192 229 164 273 193V236H-268Z', mist) +
    p('M-270 188-222 218-192 200-134 216-100 184-31 220 121 220 159 211 192 213 224 191 235 195 267 178V243H-270Z', coast, 'none', 1, 0.8) +
    p('M-260 225H260V333H-260Z', ref('bay')) +
    times(29, (i) =>
        l('M' + (112 + ((i * 31) % 110)) + ' ' + (226 + ((i * 13) % 49)) + 'h' + (7 + ((i * 43) % 30)), light, 0.65 + (i % 3) * 0.36, 0.77),
    ) +
    tr(163, 243, ship, 0, 0.98) +
    lantern +
    cliff +
    l('M-151 162q6-4 12 2 3-9 12-8M-142 175q4-2 8 2 2-5 7-5M113 144q6-4 10 2 4-8 11-7M127 134q4-3 8 1 2-5 7-6', deep, 1.8) +
    l('M-254 183h30m-8 4h32M192 146h35m-45 4h22M-229 171h9M122 165h17', light, 1.6, 0.87);
// 沙漏分层绘制，保留深色主题中的流沙高光。
const bowl = 'M-64 88C-66 160-10 157-7 194C-10 226-72 235-63 300Q0 321 63 300C72 235 10 226 7 194C10 157 66 160 64 88Q0 79-64 88Z';
const flecks = times(47, (i) => c(((i * 41) % 114) - 57, 90 + ((i * 17) % 201), i % 3 === 0 ? 1.1 : 0.65, i % 4 ? light : sun));
const timeGlass =
    p('M-70 70H70V194H-70Z', ref('inside')) +
    p('M-70 194H70V324H-70Z', ref('down')) +
    flecks +
    star(16, 116, 0.69, light) +
    star(38, 137, 0.37, dust) +
    star(-30, 125, 0.49, paper) +
    star(31, 252, 0.71, light) +
    star(-17, 237, 0.39, light) +
    p('M-62 134C-26 145-7 131 16 135Q40 141 58 136L24 172 2 192-2 192-34 167Z', ref('sand')) +
    p('M-58 134C-29 144-9 131 15 134Q48 141 57 134C12 156-29 147-58 134', dust) +
    p('M-27 154Q-6 161 25 147Q11 155 0 181Q-4 166-27 154Z', dust, 'none', 1, 0.65) +
    p('M-68 281C-37 302-12 257 1 261C15 260 28 286 69 274V315H-68Z', ref('sand')) +
    p('M-61 286Q-33 281-18 273L0 260Q-7 278-30 285ZM7 264Q27 276 55 279L34 280Z', dust) +
    l('M-59 291Q-20 291 3 266M10 268Q31 287 56 284', light, 1.3, 0.7) +
    c(0, 194, 36, ref('glow')) +
    c(0, 261, 39, ref('glow')) +
    l('M0 179V235M0 240V248M0 252V261', dust, 2.65) +
    times(25, (i) => c(((((i * 39) % 17) - 8) * ((i % 5) + 1)) / 7, 205 + ((i * 19) % 59), i % 3 === 0 ? 1.4 : 0.75, light)) +
    p(bowl, ref('glass')) +
    p('M-53 102Q-58 132-25 154Q-48 127-47 102ZM-52 282Q-54 254-24 232Q-63 253-57 285Z', light, 'none', 1, 0.74) +
    l('M49 111Q51 131 28 152M52 259Q42 241 24 229M-46 253L-50 261', light, 2.3, 0.79) +
    star(0, 194, 0.85, light) +
    star(0, 261, 0.72, light);
const neck = both(l('M-46 93C-46 151-9 155-7 184M-8 203C-15 225-51 241-51 286', paper, 0.78, 0.42));
const drum =
    p('M-90 60Q0 76 90 60L90 76Q0 97-90 76Z', ref('velvet'), deep, 2) +
    p('M-82 77Q0 94 82 77L77 86Q0 106-77 86Z', gold, shadow, 1.5) +
    e(0, 58, 94, 13, ref('gilt'), shadow, 2) +
    e(0, 56, 88, 11, ref('velvet'), wire, 2) +
    e(0, 55, 66, 7, gold, deep, 1.2) +
    p('M-96 58C-75 74 61 74 96 58V64C78 80-75 81-96 65Z', gold, shadow, 1.45) +
    l('M-84 76Q0 94 84 76', sun, 1.6) +
    both(times(10, (i) => c(-14 - 7.2 * i, 80 - i * i * 0.068, 1.26, paper))) +
    both(p('M-65 54Q-23 49-12 36Q-20 52-44 54ZM-18 52-39 54Q-18 47-12 43Z', gold, shadow, 1.1)) +
    p('M-29 56Q-9 42 0 17Q9 42 29 56L0 63Z', coat, wire, 2.5) +
    tr(0, 43, jewel, 0, 0.92) +
    star(0, 17, 0.87, sun);
const pillar =
    p('M-82 86Q-79 141-88 179L-88 207Q-76 263-82 304H-69Q-66 250-77 204L-77 181Q-69 141-69 86Z', ref('velvet'), shadow, 1.6) +
    l('M-78 92Q-74 134-84 181M-83 208Q-74 245-78 296', brass, 2.7) +
    l('M-70 96Q-67 144-78 183M-77 210Q-66 248-70 289', paper, 1.45) +
    p('M-91 82L-65 86V93L-72 103H-82L-87 94Z', gold, shadow, 1.5) +
    p('M-87 287H-66L-62 307-92 311Z', gold, shadow, 1.3) +
    times(3, (i) => e(-76, 285 + i * 6, 10 + i * 2, 3.3, gold, shadow, 1)) +
    e(-77, 103, 9, 3.4, gold, shadow) +
    e(-77, 111, 8, 3, gold, shadow) +
    p('M-83 160Q-94 188-104 194Q-92 201-83 228Q-75 202-63 194Q-75 187-83 160Z', gold, shadow, 1.3) +
    tr(-83, 194, jewel, 0, 1.1) +
    star(-92, 191, 0.37, light) +
    l('M-93 66C-118 104-98 147-102 180M-91 73Q-124 120-102 167', wire, 1.25) +
    times(5, (i) => c(-102 - (i % 2), 164 + 5 * i, i === 3 ? 2.8 : 1.7, brass, shadow, 0.5)) +
    tr(-102, 188, jewel, 0, 0.43);
const pedestal =
    e(0, 308, 86, 14, gold, shadow, 1.5) +
    e(0, 303, 67, 8, ref('velvet'), brass, 1.8) +
    p('M-92 303Q0 325 92 303V328Q0 352-92 328Z', ref('velvet'), shadow, 2) +
    p('M-91 301Q0 321 91 301L90 310Q0 332-90 310Z', gold, shadow, 1.3) +
    p('M-90 325Q0 348 90 325L105 336Q0 371-105 336Z', gold, shadow, 1.6) +
    p('M-106 336Q0 367 106 336V343Q0 376-106 343Z', ref('velvet'), wire, 2) +
    l('M-104 341Q0 369 104 341M-92 306Q0 326 92 306', light, 1.4) +
    both(
        l('M-10 338Q-34 315-68 320Q-85 326-71 331Q-60 329-69 325M-23 338Q-43 325-58 327', brass, 1.6) +
            p('M-19 338Q-41 319-47 335Q-32 337-19 338M-15 332Q-31 315-36 322Z', wire) +
            tr(-79, 322, jewel, 0, 0.49),
    ) +
    p('M0 301C10 319 23 325 36 332C14 348 11 351 0 372C-11 351-14 348-36 332Q-7 317 0 301Z', ref('velvet'), gold, 3) +
    tr(0, 334, jewel, 0, 1.45) +
    star(0, 370, 0.68, paper);
const body =
    p(bowl, deep, shadow, 5) +
    g(timeGlass, 'clip-path="url(#sw-hour-bowl)"') +
    neck +
    p(bowl, 'none', wire, 2.7) +
    both(pillar) +
    drum +
    pedestal +
    tr(55, 112, sparkle, 0, 0.63) +
    tr(-67, 294, sparkle, 0, 0.7) +
    tr(-48, 69, sparkle, 0, 0.83) +
    tr(63, 346, sparkle, 0, 0.61);

// 星轨环绕两侧的海景，信笺与羽毛笔置于前景。
const orbit = both(
    l('M-23 75C-178 16-284 101-278 188C-272 267-189 320-81 293', trim, 1.15, 0.72) +
        l('M-43 60C-117 38-200 57-224 96', trim, 0.95, 0.79) +
        c(-150, 64, 5, brass, trim, 1) +
        c(-150, 64, 10, 'none', trim, 0.85) +
        star(-246, 110, 0.76) +
        star(-276, 171, 0.53) +
        c(-224, 96, 2.5, trim),
);
const currents =
    p('M-297 239Q-236 300-142 261T63 268Q219 319 295 238C207 393-169 405-297 239Z', ref('sea'), wire, 2) +
    both(
        p('M-305 259C-218 276-173 341-33 274C-76 331-237 350-305 259Z', ref('velvet'), wire, 2) +
            p('M-267 256Q-199 306-68 256Q-211 329-267 256Z', wire) +
            l('M-306 249C-197 278-215 360-58 301M-261 286Q-174 348-68 313M-279 310C-208 374-110 330-85 305', wire, 1.5) +
            l('M-285 272Q-178 344-78 284', sun, 1.4) +
            star(-252, 270, 0.66, light),
    );
const letter =
    p('M-77-41H77V41H-77Z', ref('vellum'), shadow, 2.5) +
    p('M-76 41-5-16Q0-21 6-16L76 41Z', cream, brass, 1.5) +
    p('M-76-40-7 15Q0 20 8 14L76-40Z', ref('vellum'), shadow, 1.7) +
    p('M-69-36-8 9Q0 14 7 9L69-36Z', cream, brass, 1.2) +
    l('M-68 34-35 9M35 9 68 34M-65 35H64', brass, 1.2) +
    both(l('M-25-27H-44L-25-14', shadow, 0.93) + star(-25, -27, 0.41, brass)) +
    p('M-13 14-24 48-10 43-3 52 2 16M6 15 11 43 17 38 29 44 15 14', coat, deep, 1.2) +
    p('M0-13C8-18 19-9 18-3Q26 9 16 16Q11 27 0 23Q-10 27-15 17Q-25 11-18 0Q-18-14 0-13', ref('velvet'), deep, 1.6) +
    c(0, 5, 15, coat, wire, 1.7) +
    tr(0, 5, jewel, 0, 0.63) +
    star(-10, -4, 0.47, light);
const quill =
    p('M1 16Q-18-10-22-50L-15-43-23-61Q-26-109 0-167Q22-136 23-100L15-86 24-92Q26-59 14-42L21-48Q20-9 1 16Z', ref('vellum'), shadow, 1.4) +
    p('M0-161Q6-99 1 12Q-17-28-17-51L-9-44-19-66Q-23-98 0-161', silk, 'none', 1, 0.75) +
    times(7, (i) =>
        l('M0 ' + (-5 - i * 16) + 'q11-12 ' + (i < 5 ? 17 : 11) + ' -29M0 ' + (-8 - i * 15) + 'l' + (i < 5 ? -16 : -10) + ' -25', shadow, 1, 0.82),
    ) +
    l('M0 38Q5-67 0-160', shadow, 4) +
    l('M0 37Q6-66 0-159', light, 1.9);
const twig =
    l('M0 0Q-48 13-85-58', leaf, 2) +
    times(6, (i) =>
        tr(
            -17 - i * 11,
            -1 - i * i * 1.6,
            p('M0 0Q-26 9-37-6Q-19-17 0 0', i % 2 ? leaf : sage, leaf, 1) +
                p('M0 0Q-23-14-15-36Q2-23 0 0', i % 2 ? sage : leaf, leaf, 0.7) +
                l('M-3-2-14-29M-4-2-27-5', paper, 0.85, 0.75),
            i * 9 - 16,
            1 - i * 0.066,
        ),
    );
const gem =
    p('M-17-17 0-48 16-17 9 21 0 31-10 19Z', deep, wire, 1.6) +
    p('M0-45 8-12 0 28-8-12Z', silk) +
    p('M0-45-8-12-15-17Z', paper) +
    p('M0-45 8-12 15-17Z', coat) +
    l('M-16-16 0-7 16-16M0-46 0 29', brass, 1.2) +
    star(-4, -12, 0.62, light);
function accents(key) {
    const mark = (x, y, s, angle) => tr(x, y, use('motif'), angle, s);
    const side = {
        rose: mark(-232, 293, 1.72, 25) + mark(-264, 265, 1.05, -13) + mark(-202, 278, 0.81, 21) + mark(-246, 189, 0.55, 12),
        moonveil: mark(-237, 269, 1.18, -21) + mark(-267, 204, 0.58, 7) + mark(-132, 80, 0.53, -10),
        emerald: mark(-223, 283, 1.44, -39) + mark(-250, 287, 1.02, -60) + mark(-198, 281, 1.17, 5),
        threadbook: mark(-235, 266, 1.32, -16) + mark(-190, 298, 0.76, 33),
        starglass: mark(-240, 278, 1.16, 13) + mark(-274, 207, 0.47, 4) + mark(-129, 89, 0.54, 5),
        washipaper: mark(-243, 277, 1.15, 2) + mark(-209, 299, 0.9, 20) + mark(-267, 237, 0.7, 31),
        pudding: mark(-221, 276, 1.52, 8) + mark(-273, 210, 0.61, -11),
        grimoire: mark(-245, 274, 1.05, -24) + mark(-214, 284, 0.94, 2) + mark(-269, 288, 0.72, -49) + mark(-273, 167, 0.55, 9),
    }[key];
    return both(side) + (key === 'moonveil' ? mark(97, 46, 0.68, 26) : '');
}
const glints = [
    [108, 45, 0.59],
    [60, 28, 0.3],
    [161, 81, 0.28],
    [277, 122, 0.43],
    [307, 193, 0.72],
    [301, 226, 0.31],
    [213, 74, 0.44],
    [250, 322, 0.53],
    [112, 359, 0.45],
    [287, 296, 0.33],
];
const outerSky = both(
    e(-107, 177, 215, 157, ref('mist')) +
        glints.map(([x, y, k]) => star(x, y, k)).join('') +
        times(35, (i) => c(30 + ((i * 97) % 272), 28 + ((i * 163) % 287), 0.86 + (i % 3) * 0.46, i % 3 ? brass : trim)),
);
const foundation =
    e(0, 357, 259, 24, ref('shade')) +
    l('M-199 358H192M-133 366H-43M53 366H141M-68 378H68', trim, 1.2, 0.65) +
    star(0, 380, 0.69) +
    both(c(-80, 378, 2.1, trim));
const art =
    outerSky +
    orbit +
    p(windowShape, sky, wire, 3.8) +
    g(scenery, 'clip-path="url(#sw-hour-bay-window)"') +
    p(windowShape, 'none', paper, 1, 0.88) +
    currents +
    foundation +
    both(tr(-142, 322, twig, -3, 1.2) + tr(-204, 280, twig, 18, 0.84));

export function renderHourglass(theme) {
    const key = archiveTheme(theme);
    const motif = renderArchiveMotif(key, gold, ref('lilac')) || gem;
    const defs =
        gradients +
        def('motif', motif) +
        renderArchiveFrameDefs(key, 'sw-hour') +
        '<clipPath id="sw-hour-bay-window">' +
        p(windowShape, light) +
        '</clipPath><clipPath id="sw-hour-bowl">' +
        p(bowl, light) +
        '</clipPath>';
    const front =
        tr(-153, 315, letter, 12, 0.91) +
        tr(155, 336, quill, 46, 0.79) +
        l('M96 344C140 336 186 354 218 331C237 315 198 308 198 327Q209 347 239 323', trim, 1.35) +
        tr(-212, 302, sparkle, 0, 0.71) +
        tr(194, 312, sparkle, 0, 0.6);
    return (
        '<svg class="sw-hour-art" xmlns="http://www.w3.org/2000/svg" viewBox="-328 -2 656 408" aria-hidden="true" focusable="false"><defs>' +
        defs +
        '</defs>' +
        g(art + accents(key) + body + front, 'stroke-linejoin="round" stroke-linecap="round"') +
        '</svg>'
    );
}

const fork =
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 7v10m0-5h5q7 0 7-6"/><circle cx="6" cy="4.5" r="2.4"/><circle cx="6" cy="19.5" r="2.4"/><circle cx="18" cy="4.5" r="2.4"/></svg>';
const guide = `<dialog id="sw-world-guide" class="sw-flag-dialog sw-world-empty-dialog" aria-labelledby="sw-world-guide-title">
    <header><span aria-hidden="true">${fork}</span><h4 id="sw-world-guide-title">支线如何收录</h4>
    <button type="button" aria-label="关闭说明" autofocus><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M6 18 18 6"/></svg></button></header>
    <p>在支线页开启<strong>剧情推进</strong>后，溯微会从下次归档开始追踪你不在场、也未参与的事件。</p>
    <h5>哪些事会记在这里？</h5>
    <p>比如，你还在城里查案，同行的船匠已回到外港。他在外港修船的进展，就会记在这条支线里。</p>
    <h5>哪些进展需要你审阅？</h5>
    <p>「日常自动推进」只把推演中的重大转折留给你审阅。「全面自动推进」会自动采用推演结果。「先审阅再采用」则由你逐条决定。</p>
    <p>支线结束后，可在筛选中选择「已完成」回看。</p>
</dialog>`;

// 推进方式沿用原控件，选项和设置监听均由看板管理。
const action = `<span class="sw-world-mode" data-world-mode-slot>
    ${fork}<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
</span>`;

export function renderWorldEmpty(theme) {
    return renderArchiveEmpty({
        subject: '支线',
        className: 'sw-world-empty',
        frame: 'sw-hour',
        art: renderHourglass(theme),
        intro: '<span class="when-off">开启剧情推进后，这里会记录</span><span class="when-on">随着剧情推进，这里会记录</span>',
        description: '你未参与的场外事件',
        action,
        helpId: 'sw-world-guide',
        dialog: guide,
    });
}
