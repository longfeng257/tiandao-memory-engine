const palettes = {
    rose: ["#832941", "#cf5c76", "#ffa9a9", "#fff1dc", "#366965", "#9ab6a2", "#9c6448", "#efc488", "#fff1c8"],
    moonveil: ["#523b90", "#9677cc", "#c2b3ff", "#f4f2ff", "#63839a", "#a6d6d8", "#7c7ea5", "#c0c7e6", "#ffffff"],
    emerald: ["#053c36", "#10836f", "#4cd1ae", "#d3fae1", "#9b722a", "#ffdf83", "#a06e29", "#ffda80", "#fff7cb"],
    threadbook: ["#76291d", "#b84931", "#e5754d", "#fcdbaf", "#434e49", "#aa9b73", "#745036", "#c99450", "#f4dcaa"],
    starglass: ["#1d337b", "#4285d3", "#60cef6", "#eeedff", "#7956c8", "#c49eef", "#8680ce", "#bcdfff", "#fff5d4"],
    washipaper: ["#98482c", "#c47336", "#ffc967", "#fff2cc", "#275948", "#81a07b", "#817349", "#d7b260", "#fff5ce"],
    pudding: ["#ad5123", "#ed8f3c", "#ffcd6a", "#fff6dc", "#749267", "#bdd587", "#bd7b46", "#edb576", "#fff7d4"],
    grimoire: ["#36194b", "#7f3bb0", "#d087ed", "#fff3e8", "#8b3b6f", "#e088a9", "#996036", "#ecbc66", "#fff6be"],
};

// Only palette keys and fixed SVG data are used to render these decorations.
function themeKey(theme) {
    return typeof theme === "string" && Object.hasOwn(palettes, theme) ? theme : "rose";
}

// Each portrait needs its own gradient IDs, even when both views are in the DOM.
// Keep a single template per theme and scope the references on each insertion.
const templates = new Map();
const gradientPrefix = "sw-char-art-";
let portraitCount = 0;

export function renderCharacterArt(theme) {
    const key = themeKey(theme);
    if (!templates.has(key)) templates.set(key, buildCharacterArt(key));
    return templates.get(key).replaceAll(gradientPrefix, `${gradientPrefix}${++portraitCount}-`);
}

function buildCharacterArt(theme) {
    const [deep, mid, pale, milk, foliage, sage, bronze, gold, glow] = palettes[theme];
    const ink = k => `url(#${gradientPrefix}${k})`;
    const join = (n, run) => Array.from({ length: n }, (_, i) => run(i)).join("");
    const paint = (id, colors, x2 = "70%", y2 = "100%", radial = false) => {
        const tag = radial ? "radialGradient" : "linearGradient";
        return `<${tag} id="${gradientPrefix + id}" ${radial ? 'cx="31%" cy="24%" r="80%"' : `x1="0" y1="0" x2="${x2}" y2="${y2}"`}>${colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join("")}</${tag}>`;
    };
    const defs =
        paint("gold", [bronze, gold, glow, gold, bronze, gold, glow], "91%", "60%") +
        paint("petal", [milk, pale, mid, deep], "26%") +
        paint("back", [deep, mid, pale, milk], "95%") +
        paint("fade", [pale, milk, "#fff"]) +
        paint("leaf", [sage, foliage, foliage]) +
        paint("berry", [milk, pale, mid, deep], 0, 0, true) +
        paint("pearl", ["#fff", "#fffef4", milk, gold, bronze], 0, 0, true) +
        paint("stone", [milk, pale, mid, deep, mid], "90%", "90%") +
        paint("silver", [glow, gold, bronze]) +
        paint("porcelain", ["#fffefb", milk, "#f8dab5", "#dca872"]);
    const foil = ink("gold"),
        gem = ink("berry");
    const group = (x, y, r, s, art, op = 1) =>
        `<g opacity="${op}" transform="translate(${x} ${y}) rotate(${r}) scale(${s})">${art}</g>`;
    const path = (d, f = "none", s = "none", w = 1, o = 1) =>
        `<path d="${d}" fill="${f}" stroke="${s}" stroke-width="${w}" opacity="${o}"/>`;
    const pen = (d, s = bronze, w = 1.3, o = 1) => path(d, "none", s, w, o);
    const dot = (x, y, r, f, s = "none", w = 1, o = 1) =>
        `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" stroke="${s}" stroke-width="${w}" opacity="${o}"/>`;
    const oval = (x, y, a, b, f, s = "none", w = 1, o = 1) =>
        `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="${f}" stroke="${s}" stroke-width="${w}" opacity="${o}"/>`;
    const pearl = (x, y, r = 3) =>
        dot(x, y, r, ink("pearl"), bronze, 0.65) + dot(x - r * 0.22, y - r * 0.29, r * 0.24, "#fff");
    const star = (x, y, r, c = gold) =>
        group(x, y, 0, r / 10, path("M0-12Q1-1 8 0Q1 1 0 12Q-1 1-8 0Q-1-1 0-12Z", c) + dot(0, 0, 1.75, glow));
    const giltStroke = (d, w = 1) => pen(d, bronze, w + 1, 0.75) + pen(d, foil, w);
    const leaf = (x, y, rot, scale, type = 0) =>
        group(
            x,
            y,
            rot,
            scale,
            path(
                "M0 0C-7-20 11-36 45-37C32-31 37-9 0 0Z",
                type === 2 ? "none" : type ? ink("silver") : ink("leaf"),
                type ? bronze : foliage,
                0.95
            ) +
                path("M0 0Q12-21 45-37Q33-36 0 0", type ? glow : sage, "none", 0, 0.7) +
                pen("M-1 1Q12-19 44-37M7-8Q16-10 22-15M14-16L17-25M23-22L30-23", type ? bronze : glow, 0.85, 0.85)
        );
    const spray = (x, y, a, s, k = 0) =>
        group(
            x,
            y,
            a,
            s,
            giltStroke("M1 1Q54-7 92-59", 0.95) +
                join(4, i => leaf(8 + i * 18, -1 - i * (4 + i * 1.65), -26 + i * 5, 0.58 - i * 0.08, k)) +
                join(3, i => leaf(19 + 19 * i, -4 - i * (9 + i * 2.7), 45 - 5 * i, 0.56 - i * 0.07, k)) +
                leaf(76, -40, -15, 0.47, k)
        );
    const rope = (a, b, c, d, e, f, n = 12, r = 1.9) =>
        pen(`M${a} ${b}Q${c} ${d} ${e} ${f}`, bronze, 0.92, 0.85) +
        join(n + 1, i => {
            const t = i / n,
                z = 1 - t;
            const x = a * z * z + 2 * c * t * z + e * t * t,
                y = b * z * z + 2 * d * t * z + f * t * t;
            return i % 3 === 0 ? pearl(x, y, r * 1.2) : dot(x, y, r * 0.66, gold, bronze, 0.45);
        });
    const drop = (x, y, z = 1, col = gem) =>
        group(
            x,
            y,
            0,
            z,
            dot(0, 0, 3.1, "none", bronze, 1.3) +
                path("M0 3C-3 10-11 16-9 23C-7 34 7 34 9 23C11 16 3 10 0 3Z", col, foil, 2.5) +
                pen("M0 8C-1 12-8 18-6 23", milk, 1.8, 0.78) +
                dot(3, 25, 1.8, glow, "none", 0, 0.72) +
                pearl(0, 34, 2.3)
        );
    const tassel = (x, y, len, s = 1, col) =>
        giltStroke(`M${x} ${y}v${len}`, 0.75) + pearl(x, y + len * 0.66, 2.4 * s) + drop(x, y + len, s, col);
    const flake = (x, y, s = 1, ct = 5) =>
        group(
            x,
            y,
            -23,
            s,
            join(ct, i =>
                group(
                    0,
                    0,
                    (i * 360) / ct,
                    1,
                    path("M0 1C-19-14-10-27 0-24C10-27 19-14 0 1Z", ink("petal"), bronze, 0.7) +
                        pen("M0-3L-3-17M0-4L3-14", milk, 0.94, 0.6)
                )
            ) +
                dot(0, 0, 6, gold, bronze, 0.9) +
                pearl(0, 0, 4)
        );
    const front = theme === "emerald" || theme === "starglass" || theme === "grimoire";
    let base = "",
        art = "",
        glints = "";
    if (theme === "rose") {
        base =
            giltStroke("M29 2C82 17 70 62 135 54S188 5 234 23S273 109 343 84", 1.55) +
            giltStroke("M54 -6C103 25 124 16 144 4M343 76C293 75 304 126 338 144M332 80Q312 63 304 41", 0.8) +
            rope(74, 0, 129, 113, 213, 48, 20) +
            rope(125, 0, 146, 68, 226, 45, 13, 1.45) +
            rope(264, 49, 325, 75, 346, 8, 12) +
            tassel(289, 76, 27, 0.98) +
            tassel(316, 84, 10, 0.57, ink("pearl")) +
            pearl(127, 55, 5) +
            drop(127, 61, 0.5);
        art =
            spray(226, 39, 192, 1.08, 0) +
            spray(249, 45, 4, 0.93, 1) +
            leaf(242, 55, 85, 1.12) +
            leaf(232, 40, 143, 0.91, 1) +
            leaf(234, 43, -67, 0.83, 0) +
            leaf(197, 55, 202, 0.69, 1) +
            giltStroke(
                "M231 28C209-1 155 4 164 34C171 49 191 38 185 28C181 20 171 29 179 32M251 51C281 42 283 110 253 98C240 92 251 79 257 89",
                1.8
            ) +
            flake(168, 48, 0.54) +
            flake(290, 21, 0.48);
        const petal =
            path("M0 4C-12-5-23-26-13-39Q-9-44-3-44L0-48L4-44Q16-44 17-31C20-14 7-8 0 4Z", ink("petal"), foil, 1.85) +
            path("M0 1Q-11-22-4-40Q-1-21 0 1Z", milk, "none", 0, 0.41) +
            pen("M0-4C1-17 9-23 7-35M-8-12C-14-24-12-30-10-33", glow, 1, 0.63);
        art += group(
            225,
            46,
            15,
            1,
            join(8, i => group(0, 0, i * 45, 0.98, petal)) +
                join(7, i => group(0, 0, 22 + (i * 360) / 7, 0.64, petal)) +
                join(12, i => group(0, 0, i * 30, 1, dot(0, -14, 2.3, glow, bronze, 0.75))) +
                dot(0, 0, 10.4, ink("silver"), bronze, 1.1) +
                pearl(0, 0, 7.3)
        );
        glints = star(103, 28, 7, bronze) + star(195, 88, 6) + star(273, 10, 5) + star(315, 123, 6, bronze);
    } else if (theme === "moonveil") {
        base =
            rope(34, -5, 124, 95, 221, 7, 22) +
            rope(135, -3, 242, 129, 347, 2, 24, 1.9) +
            giltStroke("M43 0C124 24 191-6 226 25S308 37 344 12", 1.4) +
            tassel(138, 42, 22, 0.65, ink("pearl")) +
            tassel(317, 34, 62, 0.74);
        const bud =
            path("M0 0C-16-2-21 12-9 17C-8 23-2 28 2 27C17 20 19 1 0 0Z", ink("petal"), bronze, 0.9) +
            path("M-12 6Q-6-5 5 4Q9 11-1 18Q-3 10-12 6", milk, "none", 0, 0.7) +
            pen("M1 3Q9 10 3 19", pale, 1.3);
        const stem = (x, y, n, s) =>
            group(
                x,
                y,
                0,
                s,
                pen(`M0 0Q-9 24 2 ${n * 13 + 8}`, foliage, 1.5) +
                    join(n, i =>
                        group(
                            (i % 2 ? 1 : -1) * (11 - i * 1.15),
                            i * 13,
                            (i % 2 ? -36 : 48) + i * 1.6,
                            1.08 - i * 0.085,
                            bud
                        )
                    ) +
                    group(2, n * 13, 0, 0.49, bud)
            );
        art =
            spray(310, 8, 177, 1, 0) +
            spray(242, 16, 197, 1.16, 0) +
            spray(161, 16, 189, 0.84, 2) +
            stem(177, 19, 4, 0.77) +
            stem(213, 14, 6, 0.94) +
            stem(241, 29, 4, 0.85) +
            stem(276, 11, 9, 1.06) +
            stem(305, 8, 4, 0.77) +
            leaf(294, 4, 117, 1.06) +
            leaf(256, 9, 139, 0.86) +
            leaf(220, 2, 183, 0.95) +
            flake(245, 19, 0.52, 6) +
            pearl(261, 57, 4.7) +
            star(253, 115, 7, bronze) +
            star(116, 33, 7) +
            star(320, 79, 5, bronze);
    } else if (theme === "emerald") {
        base =
            rope(34, -5, 168, 122, 292, 6, 26) +
            rope(172, -7, 239, 140, 337, 52, 21, 1.5) +
            giltStroke("M340 47C292 53 288 130 330 135C349 134 345 105 323 111C312 117 323 126 327 119", 1.6) +
            tassel(265, 80, 24, 0.9) +
            tassel(131, 50, 8, 0.56, ink("pearl"));
        const fan = (x, y, r, s, k) =>
            group(
                x,
                y,
                r,
                s,
                path(
                    "M0 0C-9-20-40-24-51-51Q-47-65-34-68Q-22-82-7-77L0-62L3-79Q17-86 27-76Q48-74 54-51C42-30 12-20 0 0Z",
                    k ? ink("stone") : ink("silver"),
                    foil,
                    1.75
                ) +
                    join(13, i => {
                        const t = (i - 6) / 6;
                        return pen(`M0 0Q${t * 9} -20 ${t * 47} ${-75 + 21 * t * t}`, k ? gold : bronze, 0.8, 0.8);
                    }) +
                    pen("M0 1Q-7 17-23 32", foil, 2.1)
            );
        art =
            giltStroke("M324-7Q217 115 70 7M216 53Q322 94 344 27M211 52C160 26 134 76 167 84C189 86 182 64 169 74", 2.4) +
            fan(151, 36, -63, 0.76, true) +
            fan(222, 56, -42, 0.94, false) +
            fan(252, 73, 15, 0.95, true) +
            fan(260, 73, 68, 0.76, false) +
            fan(216, 51, 191, 0.58, true) +
            dot(250, 66, 12, gem, gold, 2.4) +
            pearl(265, 71, 4) +
            pearl(231, 57, 3.5) +
            star(112, 44, 6) +
            star(200, 16, 7, glow) +
            star(302, 106, 8);
    } else if (theme === "threadbook") {
        base =
            dot(204, 43, 40, "#be6941", "none", 0, 0.11) +
            dot(204, 43, 37, "none", bronze, 0.8, 0.5) +
            pen("M88 50H230M146 56H251M170 62H285M300 119h34", gold, 1.1, 0.55);
        art =
            path(
                "M345-5Q326 10 301 13L280 26L244 27L220 36L177 34L133 21L80 23L138 24L172 38L208 40L243 33L277 33L310 18L350 8Z",
                "#58392b"
            ) +
            pen("M344 1L305 16L283 28L241 30L218 37L171 36", gold, 1.1) +
            pen(
                "M309 15Q270 36 277 69L265 95L250 111M279 49L309 68L315 92M274 71L240 79L212 75M193 38L156 55L121 61M240 31L214 5L184 2M152 30L129 8L104 6M264 98L288 121",
                foliage,
                2.4
            ) +
            pen(
                "M303 64L314 50M210 75L190 90M122 60L103 52M158 54L153 77M212 6L194 18M246 31L237 15M285 118L310 121",
                foliage,
                1.2
            );
        for (const [x, y, r, s] of [
            [317, 3, 17, 0.48],
            [291, 27, 2, 0.91],
            [317, 56, 19, 0.55],
            [271, 76, 21, 0.82],
            [245, 81, 37, 0.46],
            [222, 32, 13, 0.84],
            [183, 38, 31, 0.49],
            [146, 23, 22, 0.65],
            [128, 59, 4, 0.37],
            [202, 13, 7, 0.48],
            [283, 118, -23, 0.45],
        ])
            art += group(
                x,
                y,
                r,
                s,
                join(5, i =>
                    group(
                        0,
                        0,
                        72 * i,
                        1,
                        path("M0 0C-18-4-16-26-4-23L0-21L4-24C18-25 15-3 0 0Z", ink("petal"), deep, 0.7)
                    )
                ) +
                    join(9, i => group(0, 0, i * 40, 1, pen("M0 0V-10", gold, 1.15) + dot(0, -10, 1.8, glow))) +
                    dot(0, 0, 4.5, bronze)
            );
        art += join(11, i =>
            group(
                88 + i * 21,
                18 + ((i * 31) % 69),
                i * 59,
                0.7 + (i % 3) * 0.19,
                oval(0, 0, 2.5, 5, i % 2 ? mid : bronze, "none", 0, 0.75)
            )
        );
    } else if (theme === "starglass") {
        base =
            join(41, i =>
                dot(
                    51 + ((i * 171) % 276),
                    7 + ((i * i * 19) % 91),
                    0.58 + (i % 5) * 0.28,
                    i % 3 ? pale : glow,
                    "none",
                    0,
                    0.35 + (i % 4) * 0.16
                )
            ) +
            rope(29, -21, 142, 88, 210, 14, 19, 1.15) +
            rope(251, 6, 285, 110, 351, 55, 14, 1.2);
        base +=
            dot(237, 68, 59, pale, "none", 0, 0.055) +
            dot(237, 68, 52, "none", gold, 0.96, 0.5) +
            path("M95 46Q119 97 199 81T347 24Q317 83 259 84Q124 108 95 46", ink("leaf"), "none", 0, 0.55) +
            pen("M84 39Q139 110 258 74Q316 57 355 17M145 80Q223 122 350 42", gold, 1, 0.72);
        const ship =
            giltStroke("M0 -66V15M-40 -33V11M-61 8Q-47 -36 0 -63Q25 -16 77 -1", 1.1) +
            path("M0 -65Q-21 -57-37 -69Q-32 -60-40 -54Q-23 -46 0 -65Z", ink("leaf"), pale, 1) +
            path("M-3 -54Q-48 -37 -33 5L-2 -3Q-16 -20 -3 -54Z", ink("stone"), gold, 1.5) +
            path("M-3 -54Q-27 -34 -28 -5L-10 -11Q-18 -24 -3 -54", pale, "none", 0, 0.68) +
            path("M-43 -29Q-67 -14-60 3L-43 -1Q-51 -9 -43 -29Z", ink("back"), gold, 1.3) +
            path("M4 -54Q36 -30 49 0Q27 -9 5 2Q22 -30 4 -54Z", ink("petal"), glow, 1.5) +
            path("M4 -54Q24 -21 15 -7Q29 -13 43 -7Q31 -32 4 -54Z", milk, "none", 0, 0.55) +
            pen("M-35 -24Q-22 -34-10 -32M-35 -8Q-20 -17-7 -14M14 -24Q25 -27 37 -20", glow, 1.25) +
            path("M-78 -2Q-17 22 77 -4Q72 2 63 4Q21 61 -63 22Q-59 12-78 -2Z", ink("leaf"), foil, 2) +
            path("M-72 1Q-15 28 70 0L58 8Q3 31-63 10Z", foil) +
            path("M-56 18Q-1 42 59 8Q15 51-56 18Z", deep, gold, 1.15) +
            join(8, i => pearl(-47 + i * 12, 20 - ((i - 3) / 4) ** 2 * 6.5, 1.95)) +
            star(0, -66, 11, glow) +
            star(-20, -22, 6, glow) +
            star(75, -4, 6, glow);
        art =
            group(233, 76, -8, 1, ship) +
            giltStroke("M121 81Q173 70 228 107T349 69M172 91Q201 91 249 111Q306 133 344 85", 1.2) +
            tassel(283, 114, 11, 0.68, ink("stone")) +
            tassel(316, 95, 9, 0.41, ink("pearl")) +
            star(118, 50, 7) +
            star(155, 22, 10, glow) +
            star(286, 14, 6) +
            star(315, 34, 8, glow) +
            star(80, 12, 5);
    } else if (theme === "washipaper") {
        base =
            dot(251, 45, 38, mid, "none", 0, 0.31) +
            dot(251, 45, 44, "none", bronze, 1, 0.68) +
            pen("M51 21h135m-90 5h112m15 56h108m-61 7h77M120 39H66", gold, 1.1, 0.68);
        const crane = (x, y, r, s) =>
            group(
                x,
                y,
                r,
                s,
                path("M-68 43L-61 22L-13 0L-54-51L5-10L80-30L37 3L61 46L9 13L-12 8L-56 25Z", milk, bronze, 1.4) +
                    path("M-54-51L5-10L37 3L-13 0Z", foliage) +
                    path("M-54-51L5-10L23 1L-8-5Z", sage) +
                    path("M80-30L9 13L36 3Z", sage) +
                    path("M-12 8L37 3L61 46L9 13Z", foliage) +
                    path("M-61 22L-12 8L-56 25L-68 43Z", mid) +
                    path("M61 46L9 13L17 8Z", sage) +
                    pen("M-54-51L23 1L80-30M-13 0L37 3L61 46M-12 8L23 1L9 13", glow, 0.95)
            );
        art =
            spray(350, 6, 152, 1.02, 0) +
            spray(320, 65, 144, 0.7, 1) +
            crane(122, 25, -15, 0.43) +
            crane(223, 49, -9, 0.95) +
            giltStroke("M265 123q19-18 37 0q-20-11-30 0M273 132q30-18 60 0", 0.7) +
            join(8, i => group(86 + i * 30, 12 + ((i * 37) % 76), i * 43, 0.77, oval(0, 0, 2, 6, i % 2 ? gold : mid)));
    } else if (theme === "pudding") {
        base =
            rope(62, -5, 145, 86, 231, 9, 19, 2.2) +
            rope(264, 7, 306, 119, 345, 86, 17, 1.9) +
            tassel(313, 84, 15, 0.72, ink("pearl"));
        const bell = (x, y, r, s) =>
            group(
                x,
                y,
                r,
                s,
                dot(0, 22, 4.7, ink("silver"), bronze, 0.75) +
                    path(
                        "M-19 16C-10 9-16-10-1-11C17-12 9 12 20 16Q15 23 9 18Q4 29-2 20Q-8 25-11 18Q-17 23-19 16Z",
                        ink("porcelain"),
                        bronze,
                        1.35
                    ) +
                    pen("M0-9Q-7 3-2 20M2-8Q0 6 9 18", gold, 1.1) +
                    path("M-7-9L-8-15L-1-11L4-17L7-9L1-6Z", foliage)
            );
        art =
            giltStroke("M346-2Q255 26 216 23Q180 20 137 35M248 24Q275 35 272 90M213 24Q219 28 218 57", 1.8) +
            spray(225, 20, 199, 1.07, 0) +
            leaf(256, 16, 96, 1.07, 0) +
            leaf(227, 17, 123, 0.92, 0) +
            leaf(277, 22, 26, 0.8, 0) +
            bell(147, 43, 29, 0.74) +
            bell(183, 40, 16, 0.98) +
            bell(221, 60, -17, 1.12) +
            bell(288, 58, -31, 0.94) +
            bell(270, 102, 17, 1.02) +
            group(
                243,
                21,
                5,
                1,
                path("M-1 1Q-31-27-40-11C-51 17-24 17-1 1Q36 28 39-6Q33-24-1 1Z", ink("petal"), bronze, 1.55) +
                    path(
                        "M0 0C-20 27-3 43-24 68L-13 63L-8 72Q1 64 3 6Q18 41 44 47L39 38L51 36Q21 34 0 0Z",
                        ink("back"),
                        bronze,
                        0.85
                    ) +
                    pen("M-32-6Q-26 3-3 1M30-4Q21 5 3 1", milk, 2) +
                    pearl(0, 0, 7.2)
            ) +
            star(109, 44, 7) +
            star(322, 40, 9) +
            star(249, 87, 6);
    } else {
        base =
            rope(14, -13, 132, 86, 235, 0, 24, 1.7) +
            rope(97, -10, 191, 126, 289, -10, 23, 1.6) +
            rope(251, 4, 309, 111, 354, 37, 15, 2) +
            tassel(136, 37, 11, 0.69) +
            tassel(306, 61, 29, 0.9);
        const filigree =
            path("M-2-55L-16-31L-40-17L-54 0L-37 13L-19 23L-5 51Q-13 7-2-55Z", deep, foil, 2) +
            giltStroke(
                "M-2-48C-32-44-11-14-40-11C-61-9-51-37-36-29C-30-26-32-19-37-20M-51 0C-25-7-11 11-23 18C-36 26-37 3-27 9M-19 25C-23 48-52 27-39 20M-11 45L-23 43L-14 31",
                2
            ) +
            pearl(-53, 0, 4.5) +
            dot(-32, -4, 5, gem, gold, 1.4);
        art =
            group(
                232,
                59,
                0,
                1,
                dot(0, 0, 48, "none", gold, 0.85) +
                    dot(0, 0, 44, "none", bronze, 0.75) +
                    filigree +
                    `<g transform="scale(-1 1)">${filigree}</g>` +
                    path("M0-43L24 0L0 45L-24 0Z", ink("stone"), foil, 3) +
                    path("M0-38L-9 1L0 40L-20 0Z", pale) +
                    path("M0-38L9 1L0 40L20 0Z", deep) +
                    path("M0-37L9 0L0 13L-9 0Z", ink("petal")) +
                    pen("M-22 0H22M0-40L-9 0L0 40L9 0Z", milk, 0.99, 0.7) +
                    star(-8, -12, 6, glow) +
                    pearl(0, 49, 5.5)
            ) +
            tassel(232, 113, 10, 0.91) +
            star(91, 26, 7) +
            star(173, 13, 8, glow) +
            star(283, 102, 8, gold) +
            star(321, 19, 6);
    }
    if (theme !== "washipaper" && theme !== "threadbook")
        glints += join(15, i => {
            const x = 58 + ((i * 163) % 271),
                y = 6 + ((i * i * 19) % (x < 142 ? 39 : 87));
            return i % 6 === 0
                ? star(x, y, 4.8, front ? glow : bronze)
                : dot(x, y, i % 3 === 0 ? 1.8 : 1.22, front ? gold : bronze, "none", 0, 0.7);
        });
    const sprig = giltStroke("M-8 83C25 47 42 84 54 41S103 53 144-5", 0.95) + rope(-5, 65, 48, 118, 94, -4, 19, 1.8);
    let echo = "";
    if (theme === "threadbook") {
        echo =
            pen("M-3 54H93M23 61H158M53 66H95", bronze, 1.3, 0.53) +
            dot(45, 39, 28, "none", bronze, 1.2, 0.33) +
            pen("M-4 53Q9 27 22 47Q27 36 35 48Q58 13 82 47Q96 33 108 51H42", bronze, 1.5, 0.7) +
            pen("M-6 55Q12 21 32 53M48 44Q62 27 73 43M89 47Q97 41 101 47M2 73H52M8 79H32", gold, 1.75) +
            join(6, i =>
                group(
                    17 + i * 21,
                    10 + ((i * 41) % 86),
                    51 * i,
                    0.78,
                    oval(0, 0, 3, 6, i % 3 ? mid : gold, "none", 0, 0.79)
                )
            );
    } else if (theme === "washipaper") {
        echo =
            pen("M-5 39H90M8 44H135M-8 87H71M25 92H58", bronze, 1.3, 0.5) +
            group(13, 1, 88, 0.86, spray(0, 0, 0, 1)) +
            group(18, 4, 19, 0.79, spray(0, 0, 0, 1, 1)) +
            leaf(23, 32, 106, 0.84) +
            join(4, i =>
                group(24 + i * 24, 24 + ((i * 35) % 80), 40 * i + 50, 0.75, oval(0, 0, 3, 6, i % 2 ? gold : mid))
            );
    } else if (theme === "starglass") {
        echo =
            rope(2, 87, 63, 110, 107, -10, 18, 1.42) +
            pen("M-8 33Q68 81 112 11Q139 49 208 -6", gold, 1.3, 0.72) +
            star(112, 11, 10, glow) +
            star(75, 85, 10) +
            star(33, 27, 8, pale) +
            star(121, 53, 6) +
            star(16, 104, 5) +
            star(151, 24, 4) +
            dot(15, 45, 3, glow) +
            tassel(46, 51, 40, 0.77, ink("stone")) +
            join(18, i => dot(12 + ((i * 13) % 106), 7 + ((i * i * 29) % 98), 1.2 + (i % 2), gold));
    } else if (theme === "grimoire") {
        echo =
            rope(-12, 91, 60, 113, 111, -10, 19, 1.7) +
            rope(29, -6, 77, 71, 171, 0, 18, 1.6) +
            giltStroke("M-5 29Q50 65 88 26T164 -8M0 92Q58 112 98 15", 1.1) +
            tassel(32, 44, 34, 0.99, ink("stone")) +
            tassel(56, 45, 14, 0.5, ink("pearl")) +
            star(118, 35, 8) +
            star(72, 93, 7, glow) +
            star(13, 29, 10) +
            pearl(98, 19, 4);
    } else if (theme === "emerald") {
        echo =
            sprig +
            giltStroke("M-6 17L33 58H68L94 35M-3 30L29 67H63L112 13M-7 55L28 91L40 78", 1.65) +
            path("M16 59L30 43L45 59L30 78Z", ink("stone"), foil, 2) +
            pearl(29, 39, 3.6) +
            tassel(30, 92, 12, 0.64) +
            star(116, 24, 6) +
            star(76, 66, 7, glow);
    } else {
        echo =
            sprig +
            giltStroke("M-9 3Q79 68 186-2M-9 101C25 93 28 67 16 62C-5 56 3 84 11 72", 1.25) +
            tassel(38, 74, 11, 0.8, theme === "pudding" ? ink("pearl") : gem) +
            star(68, 80, 7, bronze) +
            star(120, 28, 7, bronze) +
            star(90, 53, 4) +
            pearl(94, 31, 3.8);
        if (theme === "rose")
            echo += spray(-11, 18, 48, 0.81, 0) + flake(39, 33, 0.57) + flake(18, 24, 0.38) + pearl(56, 27, 4);
        if (theme === "moonveil")
            echo +=
                spray(-8, -2, 63, 0.76, 0) +
                flake(35, 24, 0.42) +
                tassel(58, 37, 16, 0.72, ink("pearl")) +
                tassel(15, 68, 25, 0.99);
        if (theme === "pudding")
            echo += spray(-5, 7, 43, 0.84) + pearl(40, 27, 7.5) + pearl(54, 25, 5.75) + pearl(69, 23, 3.8);
    }
    const line = 'aria-hidden="true" focusable="false" fill="none" stroke-linecap="round" stroke-linejoin="round"';
    return `<span class="embroidery" aria-hidden="true"><svg class="botanical" ${line} viewBox="0 0 340 164"><defs>${defs}</defs>${base}${art}${glints}</svg><svg class="counter" ${line} viewBox="0 0 200 140">${echo}</svg></span>`;
}

export function renderCharacterHalo(theme) {
    const key = themeKey(theme);
    const ink = {
        rose: "#a3754e",
        moonveil: "#8581b3",
        emerald: "#e5c67c",
        threadbook: "#a06943",
        starglass: "#acbde4",
        washipaper: "#8d865b",
        pudding: "#c78a39",
        grimoire: "#e1b872",
    }[key];
    const path = (d, weight = 1, opacity = 1, solid = false) =>
        '<path d="' +
        d +
        '" stroke-width="' +
        weight +
        '" opacity="' +
        opacity +
        '" fill="' +
        (solid ? ink : "none") +
        '"/>';
    const dot = (x, y, r) =>
        '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + ink + '" stroke="none"/>';
    const place = (angle, art) => '<g transform="rotate(' + angle + ')">' + art + "</g>";
    const formal = ["starglass", "grimoire", "emerald"].includes(key);
    const diamond = path("M0 -46L-2.7 -50L0 -55L2.7 -50Z", 1.1) + path("M0 -46L0 -55L2.7 -50Z", 0.2, 0.8, true);
    const top = diamond + dot(-6.7, -49.6, 1.15) + dot(6.7, -49.6, 1.15);
    const arc = path("M-10 -49A50 50 0 0 0 -39 -31M-21 45A50 50 0 0 0 -10 49", 0.95, 0.8);
    const twig =
        path("M-24 44Q-52 29 -50 -10", 1.1, 0.92) +
        [0, 16, 32, 48]
            .map((a, i) =>
                place(
                    -a,
                    path("M-50 0Q-53 -3 -56 -11Q-50 -8 -50 0Z", 0.65, 0.88, true) +
                        (i === 3 ? "" : path("M-49.6 4Q-49 -3 -45 -6Q-44 -1 -49.6 4Z", 0.65, 0.88))
                )
            )
            .join("") +
        path("M-50 -9Q-51 -16 -46 -23Q-45 -15 -50 -9Z", 0.7, 0.92, true) +
        dot(-42.8, -26.5, 1.25);
    const filigree =
        path("M-42 -27A50 50 0 0 0 -24 44M-48 -24L-54 -9V9L-48 24", 1.05, 0.88) +
        path("M-45 0L-50 -5L-58 0L-50 5Z", 1.1) +
        dot(-50, 0, 1.95) +
        dot(-48, 24, 1.3) +
        dot(-48, -24, 1.3) +
        path("M-41 -19A45 45 0 0 0 -44 -9M-44 9A45 45 0 0 0 -41 19", 0.95);
    const side = arc + (formal ? filigree : twig);
    return (
        '<svg class="halo" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><g transform="translate(60 60)" fill="none" stroke="' +
        ink +
        '" stroke-linecap="round" stroke-linejoin="round"><circle r="42.5" stroke-width=".9" opacity=".65"/>' +
        side +
        '<g transform="scale(-1 1)">' +
        side +
        "</g>" +
        top +
        place(180, top) +
        "</g></svg>"
    );
}
