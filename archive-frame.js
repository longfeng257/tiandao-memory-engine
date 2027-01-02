// 四个档案空页共用同一套页角和上下花饰。两条边线在 (160, 8)、(8, 134) 接入页角。
const foil = 'var(--sw-metal)',
    page = 'var(--empty-paper)';
const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const group = (body, attr = '') => '<g ' + attr + '>' + body + '</g>';
const at = (x, y, body, a = 0, z = 1) => group(body, 'transform="translate(' + x + ' ' + y + ') rotate(' + a + ') scale(' + z + ')"');
const reflect = (body) => body + group(body, 'transform="scale(-1 1)"');
const diagonal = (body) => body + group(body, 'transform="matrix(0 1 1 0 0 0)"');
const radial = (n, body) => seq(n, (i) => at(0, 0, body, (360 * i) / n));
const ink = (fill = 'none', line = 'none', w = 1, o = 1) => ' fill="' + fill + '" stroke="' + line + '" stroke-width="' + w + '" opacity="' + o + '"/>';
const path = (d, ...a) => '<path d="' + d + '"' + ink(...a);
const line = (d, c = foil, w = 1.2, o = 1) => path(d, 'none', c, w, o);
const dotted = (d, c = foil, w = 1.55, gap = 5) => group(line(d, c, w), 'stroke-dasharray=".1 ' + gap + '"');
const bead = (x, y, r, ...a) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '"' + ink(...a);
const spark = (x, y, s, c = foil, a = 0) => at(x, y, path('M0-10Q1-1 7 0Q1 1 0 10Q-1 1-7 0Q-1-1 0-10', c), a, s);
const lozenge = (x, y, s, c = foil, b = 'none') => at(x, y, path('M0-6 4 0 0 6-4 0Z', c, b, 1.4), 0, s);
const leaf = (x, y, a, z, c, h) =>
    at(x, y, path('M0 0Q-10-10 0-26Q10-12 0 0', c) + path('M0 0Q10-12 0-26Q-2-13 0 0', h) + line('M0 0V-18', page, 0.7, 0.62), a, z);
const paint = (name, cols) =>
    '<linearGradient id="' +
    name +
    '" x1="0" y1=".12" x2=".8" y2=".9">' +
    cols.map((v, i) => '<stop offset="' + i / (cols.length - 1) + '" stop-color="' + v + '"/>').join('') +
    '</linearGradient>';
const stone = (body, glint, shadow, trim) =>
    path('M0-18 13-2 0 18-13-2Z', shadow, trim, 2) +
    path('M0-15 10-2 0 14-10-2Z', body) +
    path('M0-15 10-2 2-7-10-2Z', glint) +
    path('M0 14 2-7 10-2Z', shadow) +
    path('M0-15 2-7-6-4Z', '#fffeea') +
    spark(-4, -4, 0.45, '#fff9d7');
const classic = (color = foil) => line('M8 134V31Q8 8 31 8H160', color, 1.4) + line('M14 96V43Q14 14 43 14H110', color, 0.95, 0.86);
const tails = (c = foil) =>
    bead(160, 8, 1.65, c) + bead(8, 134, 1.65, c) + diagonal(at(117, 8, lozenge(0, 0, 0.83, c) + bead(0, 10, 1.7, c) + bead(0, -10, 1.7, c), 90));
const crescent = (gold) =>
    path('M8-27A28 28 0 1 0 27 12C-2 25-23-9 8-27Z', '#fff3da', gold, 1.5) +
    line('M-4-21Q-32 4-4 24', gold, 1.3) +
    spark(0, 1, 0.95, '#c59157') +
    spark(13, -10, 0.56, '#d9ac72');

function moonveil({ lilac, silver }) {
    const plum = '#7865a6',
        glow = '#fff9fe';
    const wing =
        path('M0 1C-8-21-27-31-38-30Q-42-18-34-11Q-36-4-24 0Q-10 5 0 1Z', lilac, plum, 1.35) +
        path('M-2 1C-20-4-33 5-24 15Q-24 20-16 18Q-12 18-12 26Q-4 22-2 1Z', silver, plum, 1.3) +
        line('M-2 0Q-25-8-36-27M-2-1Q-14-8-18-19M-16-7Q-27-7-32-12M-2 3Q-12 5-21 14M-4 5Q-10 10-12 19', glow, 1.35) +
        path('M-36-26Q-31-14-22-13Q-29-24-36-26M-28-5Q-24 0-16-2Q-22-6-28-5', glow) +
        bead(-19, 8, 2.6, glow, plum, 0.75) +
        bead(-28, -18, 1.8, '#fbe0a9') +
        line('M-1-3Q-2-15-9-16', plum, 1.6) +
        bead(-9, -16, 1.5, '#d89960');
    const butterfly = reflect(wing) + path('M0-6Q5 2 0 16Q-5 2 0-6', plum) + bead(0, -5, 2.7, '#ffe9ba', plum);
    const filigree =
        line('M8 134V65Q8 8 65 8H160') +
        diagonal(
            line('M8 8C16 3 25 17 41 14C59 11 64 38 89 30C109 24 118 10 142 8') +
                line('M68 21Q81 36 110 14M65 9C73 22 89 18 86 11C84 6 77 9 80 13', foil, 0.96) +
                dotted('M57 24C79 48 99 35 127 12', foil, 1.9, 5.3) +
                bead(8, 8, 2.8, glow, plum) +
                bead(91, 30, 2.3, glow, plum) +
                spark(108, 18, 0.86, '#ab7aac') +
                spark(74, 40, 0.44, plum) +
                at(121, 8, lozenge(0, 0, 0.91, silver, plum), 90),
        );
    const jewel =
        at(39, 37, crescent('#cc9968'), -19, 1.04) +
        at(46, 48, butterfly, -26, 0.79) +
        spark(39, 12, 0.5, plum) +
        spark(17, 58, 0.73, '#c18368') +
        spark(62, 61, 0.68, plum) +
        bead(64, 34, 1.4, plum);
    const flourish =
        reflect(
            line('M-84 0H-57Q-45 0-34 5T-11 4M-52 0Q-38-5-31 0', foil, 0.95) +
                dotted('M-50 5Q-32 13-19 8') +
                spark(-19, 2, 0.61, plum) +
                bead(-57, 0, 2.1, glow, plum),
        ) +
        at(0, 1, crescent('#ba8551'), -42, 0.35) +
        spark(0, 13, 0.34, plum);
    return [filigree + jewel, flourish];
}

function emerald({ gold, jade }) {
    const pale = '#ffecb3',
        light = '#73f9c5',
        mid = '#0fa37e',
        dark = '#003f39';
    const stonework = stone(mid, light, dark, gold);
    const stepped =
        line('M8 134V53H15V35H26V26H35V15H53V8H160', foil, 1.45) +
        line('M15 99V59H22V44H34V34H44V22H59V15H112', gold, 1.9) +
        line('M22 84V65H29V53H40V40H53V29H65V22H94', foil, 0.94) +
        diagonal(
            line('M63 8L78 22H84L98 8M68 8L80 19L92 8', foil, 1) +
                at(80, 11, lozenge(0, 0, 1.08, mid, pale), 0, 1) +
                at(123, 8, stonework, 90, 0.44) +
                bead(108, 8, 1.7, pale) +
                bead(139, 8, 1.7, pale) +
                lozenge(55, 22, 0.63, foil),
        );
    const plume =
        path('M0 15Q-20 1-14-19L0-35L14-19Q20 1 0 15Z', jade, foil, 1.5) +
        line('M0 15L-10-16L0-30L10-16Z', pale, 1) +
        line('M0-7V35', gold, 1.6) +
        at(0, -9, stonework, 0, 0.77) +
        spark(0, 25, 0.55, pale);
    const fan = at(
        34,
        34,
        reflect(
            at(0, 0, path('M0 4L-5-8L0-29L5-8Z', jade, foil, 1.25) + line('M0-23V-7', pale, 1), -41) +
                at(0, 0, path('M0 0L-4-13L0-23L4-13Z', mid, foil, 1.2), -70) +
                line('M-5 8L-20 9L-30-11M-11 13L-22 13L-29 2', foil, 1.2),
        ) +
            plume +
            lozenge(0, 36, 0.84, light, foil),
        -45,
    );
    const relief = diagonal(
        line('M51 36H76L87 25H105L117 13', foil, 1.12) + line('M59 31H73L79 25', foil, 0.9) + at(72, 36, lozenge(0, 0, 0.88, light, foil), 90),
    );
    const flourish =
        reflect(
            line('M-84 0H-59L-54 5H-33L-27 0H-12M-66 0L-56-5H-37L-32 0M-40 9H-21L-13 2', foil, 1.18) +
                path('M-57 0L-47-3L-36 0L-47 3Z', jade, foil) +
                at(-19, 1, lozenge(0, 0, 0.89, foil), 90),
        ) + at(0, 2, stonework, 0, 0.74);
    return [stepped + relief + fan, flourish];
}

function rose({ rose, gold }) {
    const ink = '#93384e',
        olive = '#35706a',
        sage = '#96af8b';
    const flower =
        radial(5, path('M0 4C-30 0-23-20-12-20Q1-30 13-13Q10-5 0 4', rose, '#ffe0be', 1)) +
        radial(4, path('M-9 5C-14-7-6-21 9-12Q16-6 8 4Q0-4-9 5', rose, '#ffe9be', 0.9)) +
        path('M-9-2Q-6-11 3-9T8 5Q-4 12-9-2', ink, '#f6cd95', 1.15) +
        line('M-8-3C-3-10 8-6 4 1C0 6-6 3-4-2Q-2-5 1-1', '#ffe1ad', 1.55);
    const garden = diagonal(
        line('M29 38C64 12 88 49 124 8M42 29Q53 28 69 14', olive, 1.6) +
            line('M18 25C42 2 55 13 85 28Q110 40 113 23C115 10 99 18 106 23', foil, 1.1) +
            leaf(52, 30, 46, 0.94, olive, sage) +
            leaf(65, 29, 104, 0.86, olive, sage) +
            leaf(85, 29, 67, 0.58, olive, sage) +
            leaf(36, 30, -10, 0.95, olive, sage) +
            leaf(31, 30, -43, 0.94, olive, sage) +
            at(76, 20, flower, 13, 0.37) +
            spark(57, 46, 0.55, foil) +
            spark(94, 36, 0.41, foil) +
            bead(110, 14, 1.6, ink),
    );
    return [
        classic() + tails() + garden + at(36, 36, flower, 17, 1.03) + bead(9, 9, 2.6, gold, foil),
        reflect(
            line('M-84 0Q-59-1-41 4Q-19 11-9 1M-50 1Q-31-6-19 4') +
                leaf(-12, 3, -80, 0.62, olive, sage) +
                leaf(-20, 6, -119, 0.43, olive, sage) +
                bead(-48, 1, 2, foil) +
                spark(-64, 1, 0.45, foil),
        ) + at(0, 2, flower, 0, 0.45),
    ];
}

function threadbook() {
    const ink = '#4b5b48',
        red = '#a23d2e',
        silk = '#b7814a';
    const cord = diagonal(
        seq(4, (i) => at(30 + i * 25, 9, bead(0, 5, 2.7, '#734338') + line('M0 5V-6', '#704739', 3.1) + line('M-1 4V-6', '#e5cb96', 1.05))),
    );
    const bamboo =
        line('M10 91Q22 66 49 44L71 20M27 64Q32 44 23 27M44 48Q65 33 96 43M59 31L90 21', ink, 1.7) +
        path(
            'M38 54Q47 56 49 78Q39 71 38 54M33 57Q36 67 28 84Q22 74 33 57M27 45Q15 37 21 19Q29 32 27 45M28 47Q32 24 49 21Q45 35 28 47M52 41Q62 30 69 19Q69 32 52 41M62 40Q81 26 104 39Q83 44 62 40M71 39Q97 40 103 64Q87 58 71 39',
            ink,
        ) +
        path('M37 54Q55 46 69 64Q50 60 37 54M27 61Q12 64 12 87Q21 76 27 61M59 33Q82 20 99 23Q78 15 59 33M77 40Q107 37 119 50Q98 50 77 40', '#89925e') +
        line('M18 72L25 77M35 53L40 58M53 34L58 39', ink, 2.2);
    const seal = path('M-11-12L11-11L12 11L-10 12Z', red) + line('M-8-9H8V8H-8ZM-5-6H5M-4-3H4V1H-4ZM0-6V6M-5 3V6H5V4', '#fff0bd', 1.32);
    const bind = line('M8 134V8H160', red, 1.6) + line('M13 110V13H127', silk, 0.93) + cord + line('M8 31V8H31', '#5f4332', 2.6);
    return [
        bind + bamboo + at(25, 105, seal, -5, 0.72) + line('M123 8H138M8 112V126', ink, 2.6),
        reflect(line('M-84 0H-11M-59 4H-19', red) + bead(-51, 0, 2, ink) + line('M-50 0L-41 5M-43 0L-34 5', ink, 1.8)) + at(0, 1, seal, 2, 0.93),
    ];
}

function starglass({ silver, gold }) {
    const honey = '#ffe4a1',
        ice = '#c0f8ff',
        blue = '#658deb';
    const compass =
        bead(0, 0, 24, 'none', foil, 1) +
        bead(0, 0, 18, '#1a2b53', honey, 1) +
        radial(16, line('M0-28V-23', foil, 1.15)) +
        radial(4, at(0, 0, path('M-4 0 0-21 4 0Z', blue, ice, 0.87), 45)) +
        radial(4, path('M-6 0 0-34 6 0Z', gold, honey, 1) + path('M0-33L6 0H0Z', '#b07c46')) +
        bead(0, 0, 6, '#213973', honey, 2) +
        bead(0, 0, 2.6, ice);
    const orbit =
        line('M8 134L8 87L18 52L39 39L54 20L89 8H160', foil, 1.18) +
        diagonal(
            line('M9 9L61 11L81 34L107 17L138 21L160 8', foil, 1.16) +
                line('M41 39L71 42L81 34L93 12', blue) +
                dotted('M28 59Q66 55 98 24', foil, 1.9) +
                bead(61, 11, 2, ice) +
                bead(107, 17, 2.5, ice) +
                spark(81, 34, 0.91, honey) +
                spark(91, 23, 0.42, ice) +
                spark(133, 20, 0.64, foil),
        ) +
        at(37, 37, compass, 11) +
        spark(9, 9, 0.67, ice) +
        line('M17 65C-17 62 60-4 71 16Q77 28 52 48Q34 65 17 65', ice, 1.2, 0.9) +
        bead(64, 15, 2.6, honey) +
        spark(54, 55, 0.52, ice);
    return [
        orbit,
        reflect(line('M-84 0L-57-1L-35 6L-12-2', foil, 1.2) + bead(-57, -1, 2, ice) + spark(-35, 6, 0.56, honey) + dotted('M-48 6L-25 8L-14 4')) +
            at(0, 1, compass, 0, 0.4),
    ];
}

function washipaper() {
    const fern = '#557855',
        leaf2 = '#86a272',
        cream = '#fffdf1';
    const petal = path('M0 2Q-11-9-8-15L-3-21L0-17L5-20Q12-9 0 2Z', cream, '#af8b49', 1) + line('M0 1L-3-13M0 1L3-11', '#e7cc84', 0.98);
    const blossom = radial(5, petal) + bead(0, 0, 6.8, '#dfa640', '#af7327') + radial(7, bead(0, -5, 1.12, '#fff7c1')) + bead(0, 0, 2, '#fff7c1');
    const tape =
        path('M-51-11H51L47-6L51-1L48 4L51 11H-51L-47 6L-51 1L-48-6Z', '#9db774', fern, 0.9) +
        seq(6, (i) => at(-40 + i * 16, -1, line('M-7 8Q3 4 5-8', '#f8f5cd', 1) + path('M-3 6Q-10-2-5-7Q1-1-3 6M1 3Q6-4 10-2Q5 3 1 3', '#fffde1')));
    const sprigs = diagonal(
        line('M19 78Q31 51 27 33Q53 26 79 13', fern, 1.5) +
            leaf(26, 53, 41, 0.87, fern, leaf2) +
            leaf(27, 54, -30, 0.63, fern, leaf2) +
            leaf(20, 74, 28, 0.62, leaf2, fern) +
            at(21, 84, blossom, -5, 0.38) +
            bead(35, 70, 1.9, fern),
    );
    return [
        group(line('M8 134V8H160', fern, 1.48), 'stroke-dasharray="5 4"') +
            path('M8 8H62L8 62Z', '#ede3bb', fern, 0.75) +
            line('M17 9V53L61 9', fern, 0.85) +
            at(44, 26, tape, -23, 0.91) +
            sprigs +
            at(33, 39, blossom, -20, 1.17) +
            at(60, 26, blossom, 26, 0.58) +
            diagonal(lozenge(110, 8, 0.65, leaf2) + bead(122, 8, 1.76, fern)),
        reflect(
            dotted('M-84 0H-18', fern, 1.65, 4) +
                leaf(-14, 2, -71, 0.63, fern, leaf2) +
                leaf(-21, 2, -116, 0.43, leaf2, fern) +
                bead(-44, 0, 2.46, '#ce9959'),
        ) + at(0, 1, blossom, 2, 0.53),
    ];
}

function pudding({ honey }) {
    const caramel = '#bb6c28',
        milk = '#fffdf3',
        sun = '#f6b935';
    const cookie =
        radial(8, path('M0 3C-15-13-5-22 0-22C12-20 5-1 0 3Z', milk, '#d0984e', 1.15)) +
        bead(0, 0, 9.4, honey, caramel, 1.35) +
        bead(-3.4, -3.2, 2.45, milk) +
        bead(1, -5, 1.15, milk);
    const bow =
        reflect(
            path('M-1 0Q-11 9-14 22L-7 18L-3 22L0 2', sun, caramel, 1.25) +
                path('M0 0C-13-13-26-13-22 4C-21 15-7 9 0 2Z', honey, caramel, 1.4) +
                line('M0 1Q-8-1-13 2', caramel, 1.25) +
                line('M-18-5Q-12-7-8-3', milk, 1.95),
        ) + bead(0, 1, 5.4, honey, caramel, 1.26);
    const frosting = diagonal(
        line('M40 8H62Q69 22 76 8Q83 21 90 8Q97 20 104 8H133', foil, 1.7) +
            dotted('M58 20Q86 24 113 17H130', caramel, 1.82, 5.3) +
            bead(92, 28, 2.3, sun, foil) +
            spark(75, 34, 0.77, foil) +
            spark(53, 57, 0.54, caramel) +
            at(116, 8, cookie, 3, 0.34),
    );
    return [
        line('M8 42Q8 8 42 8M8 133V134M131 8H160', foil, 2.3) +
            frosting +
            at(37, 39, cookie, -8, 1.18) +
            at(52, 24, bow, 18, 0.78) +
            bead(18, 15, 3.8, milk, caramel, 1.3) +
            spark(12, 58, 0.77, '#da7629') +
            at(22, 60, cookie, -22, 0.42),
        reflect(dotted('M-84 0H-26', caramel, 2, 5.4) + spark(-25, 1, 0.58, foil) + bead(-43, 0, 3.2, milk, caramel, 1.1)) + at(0, -1, bow, 0, 0.68),
    ];
}

function grimoire({ gold, lilac }) {
    const amber = '#ffdfa7',
        violet = '#cb94ff',
        night = '#2d163d';
    const shard = stone('#9862c6', '#f0cbff', '#523073', gold);
    const ring =
        bead(0, 0, 28, 'none', foil) +
        bead(0, 0, 23, night, foil, 1.44) +
        radial(16, line('M0-23V-28', foil, 1.1)) +
        radial(4, path('M0-39L-6-24L0-18L6-24Z', night, foil, 1.23) + lozenge(0, -29, 0.74, lilac)) +
        radial(4, at(0, 0, spark(0, -24, 0.81, amber), 45)) +
        line('M0-23L19 12H-19ZM0 23L19-12H-19Z', violet, 1, 0.87) +
        at(0, 0, shard, 0, 0.91) +
        spark(-5, -8, 0.44, amber);
    const rune = diagonal(
        line('M8 8H160M14 14H71L85 28H118L130 16H145', foil, 1.3) +
            line('M31 24H68L85 41L96 33H118', foil, 0.93) +
            dotted('M77 15H118', amber, 1.75, 4) +
            path('M83 17L92 23L101 17L110 23L119 17', night, foil, 1.1) +
            at(119, 22, shard, 66, 0.53) +
            bead(77, 14, 1.8, amber) +
            spark(84, 40, 0.55, violet) +
            line('M45 43C67 62 89 39 71 37C64 37 66 46 71 43', foil, 1.2),
    );
    return [
        rune + at(40, 40, ring, -45) + spark(68, 68, 0.88, amber) + lozenge(8, 8, 1.09, lilac, foil),
        reflect(line('M-84 0H-48L-40-5L-24 7L-13-2M-66 3H-50L-43 8H-34', foil) + spark(-54, 0, 0.61, amber) + lozenge(-26, 0, 0.8, lilac, foil)) +
            at(0, 1, ring, 0, 0.38),
    ];
}

const themes = { rose, moonveil, emerald, threadbook, starglass, washipaper, pudding, grimoire };
const colors = {
    gold: ['#a96430', '#ffedac', '#db9744', '#fff1be', '#b3782d'],
    silver: ['#fbf8ff', '#dad7ff', '#adb9f3', '#946acb'],
    lilac: ['#f6f0ff', '#bca8f4', '#926acf', '#654193'],
    jade: ['#063e3c', '#28bd90', '#0a7661', '#024639'],
    rose: ['#ffbeb1', '#eb7883', '#b83258', '#81223d'],
    honey: ['#fff1b0', '#ffcd60', '#efa334', '#d98432'],
};

export function archiveTheme(theme) {
    return Object.hasOwn(themes, theme) ? theme : 'rose';
}

// 页框定义随插画刷新。隐藏的分卷仍留在 DOM 中，各自使用独立的 SVG 引用。
export function renderArchiveFrameDefs(theme, prefix) {
    const key = prefix + '-frame-';
    const palette = Object.fromEntries(Object.keys(colors).map((name) => [name, 'url(#' + key + name + ')']));
    const [edge, crest] = themes[archiveTheme(theme)](palette);
    const gradients = Object.keys(colors)
        .filter((name) => (edge + crest).includes(palette[name]))
        .map((name) => paint(key + name, colors[name]))
        .join('');
    const def = (name, body) => group(body, 'id="' + key + name + '" stroke-linecap="round" stroke-linejoin="round"');
    return gradients + def('edge', edge) + def('crest', crest);
}

export function renderArchiveFrame(prefix) {
    const corners = ['tl', 'tr', 'bl', 'br']
        .map(
            (pos) =>
                `<svg class="sw-empty-corner corner-${pos}" aria-hidden="true" focusable="false" viewBox="0 0 168 142"><use href="#${prefix}-frame-edge"/></svg>`,
        )
        .join('');
    const bar = (side) =>
        `<div class="sw-trim-bar sw-bar-${side}"><svg viewBox="-84 -16 168 32" focusable="false"><use href="#${prefix}-frame-crest"/></svg></div>`;
    return `${corners}<div class="sw-fine-frame" aria-hidden="true">
        <i class="sw-trim-side sw-side-l"></i><i class="sw-trim-side sw-side-r"></i>${bar('t')}${bar('b')}
    </div>`;
}
