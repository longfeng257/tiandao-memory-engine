import { renderArchiveTrim } from './character-empty.js';

const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');

function cornerDefs(theme) {
    const { edge, motif } = renderArchiveTrim(theme, {
        mark: '<use href="#sw-at-mark"/>',
        trim: 'url(#sw-at-gold)',
        inset: theme === 'moonveil',
    });
    return (`<g id="sw-at-mark">${motif}</g><g id="sw-at-edge" stroke-linecap="round" stroke-linejoin="round">${edge}</g>`)
        .replaceAll('sw-meet-metal', 'sw-at-gold').replaceAll('sw-meet-purpleR', 'sw-at-lilac');
}

const flare = '<svg aria-hidden="true" viewBox="0 0 106 20"><path d="M4 10H82M55 10L70 6M60 10L75 14" stroke="currentColor" fill="none"/><path d="M1 10 5 8 9 10 5 12ZM76 10 82 7 88 10 82 13ZM95 1Q96 9 105 10 96 11 95 19 94 11 85 10 94 9 95 1Z" fill="currentColor"/></svg>';
const corners = ['tl', 'tr', 'bl', 'br'].map(pos =>
    `<svg aria-hidden="true" focusable="false" class="sw-at-corner at-${pos}" viewBox="0 0 140 120"><use href="#sw-at-edge"/></svg>`).join('');

export function renderPlaceEmpty(enabled, progress, art, help) {
    const title = enabled ? '还没有地点记录' : '地点档案尚未开启';
    const copy = enabled
        ? '<span>公开正文里有据可查的场所变化、重要事件、</span><span>人生里程碑和重要约定，会归到发生地点。</span><span>日常进出不会生成档案。</span>'
        : '<span>在<strong>「设置 → 运行」</strong>里打开</span><span><strong>「启用世界档案 · 地点」</strong>，</span><span>从下一次归档开始记录。</span>';
    const status = enabled ? `<small role="status"><span>${progress.replaceAll('（', '</span><span>（')}</span></small>` : '';
    return `<div class="sw-place-blankwrap"><section class="sw-place-blank">
        <div class="sw-place-art sw-place-emptyart" aria-hidden="true">${art}</div>
        <div class="sw-at-copy">
            <h2>${flare}<span>${title}</span>${flare}</h2>
            <p>${copy}</p>${status}
            <div>${help}</div>
        </div>${corners}
    </section></div>`;
}

// Only the theme changes the map. Reuse its markup across progress updates.
let cached;
export function renderPlaceMap(theme, src) {
    if (cached?.theme !== theme) cached = { theme, svg: drawMap(theme, src) };
    return cached.svg;
}

function drawMap(theme, src) {
    const pinwheel = repeat(4, i => '<g transform="rotate('+i*90+')"><path d="M-5 -5 0 -44 5 -5 0 0Z" fill="url(#sw-at-gold)" stroke="#905f2d" stroke-width=".5"/><path d="M0 -44 0 0 -5 -5Z" fill="var(--at-ink)"/><path d="M-6 -7 -21 -21 -7 -6 0 0Z" fill="var(--at-flag)" stroke="#8c592c" stroke-width=".4"/></g>');
    const ticks = repeat(72, i => '<path transform="rotate('+i*5+')" d="M0 -38v'+(i%3?2.5:5)+'" stroke-width="'+(i%3?1:1.7)+'"/>');
    const wood = (x, y, s=1) => '<use href="#sw-at-tree" transform="translate('+x+' '+y+') scale('+s+')"/>';
    const range = (x, y, s) => '<use href="#sw-at-peak" transform="translate('+x+' '+y+') scale('+s+')"/>';
    const tower = (x, y, s) => '<use href="#sw-at-tower" transform="translate('+x+' '+y+') scale('+s+')"/>';
    const stars = [[129,92,4],[535,68,5],[471,29,3],[244,52,6],[166,66,3],[94,143,3],[544,119,3],[110,233,5],[418,36,5],[209,83,3],[330,13,5],[575,196,5],[527,252,4],[69,211,3]];
    const trace = 'M184 242C174 209 237 226 261 236S297 230 271 212S238 187 296 181S370 208 405 184Q432 167 460 164';
    return `<svg class="sw-at-print" viewBox="0 0 660 366" xmlns="http://www.w3.org/2000/svg" fill="none" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">
    <defs>
        <linearGradient id="sw-at-gold" x1=".2" y1=".12" x2=".8" y2=".86"><stop stop-color="#94612f"/><stop offset=".24" stop-color="#fff1b4"/><stop offset=".42" stop-color="#dc953f"/><stop offset=".64" stop-color="#ffedac"/><stop offset="1" stop-color="#ad692d"/></linearGradient>
        <linearGradient id="sw-at-lilac" x2=".67" y2=".96"><stop stop-color="#f3e6ff"/><stop offset="1" stop-color="#9284db"/></linearGradient>
        <linearGradient id="sw-at-dawn" x2="0" y2="1"><stop stop-color="var(--at-sky)"/><stop offset=".75" stop-color="var(--at-sun)"/><stop offset="1" stop-color="#ffe6a7"/></linearGradient>
        <linearGradient id="sw-at-map" x2="0" y2="1"><stop stop-color="var(--at-paper)"/><stop offset=".63" stop-color="var(--at-shade)"/><stop offset="1" stop-color="var(--at-paper)"/></linearGradient>
        <linearGradient id="sw-at-fold"><stop stop-color="#653527" stop-opacity=".02"/><stop offset=".32" stop-color="#683524" stop-opacity=".18"/><stop offset=".34" stop-color="#fffced" stop-opacity=".55"/><stop offset=".5" stop-color="#fffced" stop-opacity=".02"/><stop offset=".66" stop-color="#fff9d9" stop-opacity=".5"/><stop offset=".67" stop-color="#91522b" stop-opacity=".18"/><stop offset="1" stop-color="#91522b" stop-opacity="0"/></linearGradient>
        <radialGradient id="sw-at-glow"><stop stop-color="#fff9d5" stop-opacity=".93"/><stop offset="1" stop-color="#fff2bc" stop-opacity="0"/></radialGradient>
        <radialGradient id="sw-at-shadow"><stop stop-color="var(--at-ink)" stop-opacity=".34"/><stop offset="1" stop-color="var(--at-ink)" stop-opacity="0"/></radialGradient>
        <pattern id="sw-at-grid" width="23" height="19" patternUnits="userSpaceOnUse" patternTransform="skewX(-13)"><path d="M0 19V0H23" stroke="var(--at-ink)" stroke-width=".8" opacity=".32"/></pattern>
        <clipPath id="sw-at-disk"><circle cx="330" cy="169" r="133"/></clipPath>
        <path id="sw-at-sheet" d="M154 136 278 103 393 131 505 110 566 272 419 314 252 280 91 310Z"/>
        <clipPath id="sw-at-cut"><use href="#sw-at-sheet"/></clipPath>
        <g id="sw-at-tree"><path d="M0 0V-21" stroke="var(--at-ink)" stroke-width="2.5"/>
            <path d="M0 -54 -8 -32 -4 -34 -12 -20 -6 -23 -15 -7 0 -12 15 -7 6 -23 12 -20 4 -34 8 -32Z" fill="var(--at-tree)"/>
            <path d="M0 -54 0 -12 -15 -7 -6 -23 -12 -20 -4 -34 -8 -32Z" fill="var(--at-ink)" opacity=".8"/>
            <path d="M1 -42 5 -34M1 -31 8 -23M1 -21 10 -13" stroke="#fff8c5" opacity=".5" stroke-width="1.25"/>
        </g>
        <g id="sw-at-peak"><path d="M-59 0 -29 -26 -17 -29 0 -57 7 -52 16 -39 29 -35 56 0Z" fill="var(--at-mountain)"/>
            <path d="M0 -57 -8 -26 1 -31 -16 -3 17 -10 16 -22 36 -11 0 -57" fill="var(--at-tree)" opacity=".74"/>
            <path d="M-20 -28 0 -57 7 -52 17 -36 6 -42 5 -36 -2 -44 -8 -33 -9 -38Z" fill="#fff9e7"/>
            <path d="M-15 -24 -30 -10M-13 -19 -18 -13M6 -30 17 -14" stroke="var(--at-ink)" stroke-width="1.3" opacity=".35"/>
        </g>
        <g id="sw-at-tower">
            <path d="M-11 0v-52l11-4 11 4V0Z" fill="#fff2cc" stroke="#8c5739" stroke-width="1.1"/><path d="M1 -55 11 -52V0H1Z" fill="#d19160"/>
            <path d="M-11 -36H11M-11 -32H11M-11 -5H11" stroke="#a16742" stroke-width="1.3"/>
            <path d="M-6 -40v-6q2-4 4 0v6Zm9 0v-6q2-4 4 0v6Zm-8 22v-7q2-4 4 0v7Zm9 0v-7q2-4 4 0v7Z" fill="var(--at-ink)"/>
            <path d="M-15 -52Q-6 -61 0 -88Q6 -61 15 -52Z" fill="var(--at-flag)" stroke="var(--at-ink)" stroke-width="1"/>
            <path d="M0 -86 2 -52H15Q6 -61 0 -86" fill="var(--at-ink)" opacity=".6"/>
            <path d="M-13 -52H13M-8 -60H8M-5 -68H5M0 -88v-13" stroke="#f1bc67" stroke-width="1.6"/>
            <path d="M0 -101q7-6 18-1l-6 2 6 4q-9-4-18 1Z" fill="var(--at-flag)"/><circle cy="-100" r="1.8" fill="#e7ab4a"/>
        </g>
        <path id="sw-at-star" d="M0-1.5Q.17-.15 1 0 .17.15 0 1.5-.17.15-1 0-.17-.15 0-1.5" fill="var(--empty-foil)"/>
        <path id="sw-at-haze" d="M0 0Q6 -8 17 -7Q25 -30 44 -13Q63 -20 72 -5L112 0Z" fill="#fff6d5"/>
        <radialGradient id="sw-at-fade">
            <stop offset=".62" stop-color="white"/><stop offset=".85" stop-color="white" stop-opacity=".74"/>
            <stop offset="1" stop-color="white" stop-opacity="0"/>
        </radialGradient>
        <mask id="sw-at-image-mask" maskUnits="userSpaceOnUse" x="10" y="150" width="218" height="173">
            <ellipse fill="url(#sw-at-fade)" cx="130" cy="249" rx="96" ry="72"/>
        </mask>
        <mask id="sw-at-image-waves" maskUnits="userSpaceOnUse" x="10" y="150" width="218" height="173">
            <ellipse fill="url(#sw-at-fade)" cx="138" cy="246" rx="87" ry="52"/>
        </mask>
        ${cornerDefs(theme)}
    </defs>
    <ellipse cx="330" cy="307" rx="277" ry="39" fill="url(#sw-at-shadow)"/>
    <g stroke="var(--empty-foil)" stroke-width="1">
        <circle cx="330" cy="169" r="147" stroke-dasharray="1 6" opacity=".62"/>
        <circle cx="330" cy="169" r="139"/>
        <path d="M168 107C-17 274 586 254 574 114M111 123C47 148 87 209 210 188M548 91Q624 149 504 209" opacity=".4"/>
        <path d="M192 90Q169 98 153 117M447 65Q486 72 516 107M300 26H360" opacity=".6"/>
    </g>
    <g clip-path="url(#sw-at-disk)">
        <circle cx="330" cy="169" r="133" fill="url(#sw-at-dawn)"/>
        <circle cx="304" cy="96" r="84" fill="url(#sw-at-glow)"/>
        <circle cx="304" cy="96" r="31" fill="#fffbd7" stroke="#fff3b4" stroke-width="2"/>
        <circle cx="304" cy="96" r="37" stroke="#fffde0" opacity=".66"/>
        ${repeat(24,i=>'<path d="M304 54v-'+(i%3===0?40:16)+'" transform="rotate('+i*15+' 304 96)" stroke="#fffbee" opacity=".42"/>')}
        <use href="#sw-at-haze" transform="translate(192 111) scale(.86 .6)"/><use href="#sw-at-haze" transform="translate(388 87) scale(.9 .66)"/>
        <path d="M174 147 238 116 257 119 285 105 302 124 322 117 377 129 448 98 486 147V210H174Z" fill="var(--at-mountain)" opacity=".58"/>
        <path d="M253 75q7 -1 9 5q2 -8 11 -10M241 84q5 0 7 4q2 -5 7 -6M379 65q5 -1 7 3q2 -6 9 -7" stroke="var(--at-ink)" stroke-width="1.6"/>
    </g>
    <g stroke="#976337" stroke-width="1.6">
        <use href="#sw-at-sheet" transform="translate(0 7)" fill="var(--at-ink)"/>
        <use href="#sw-at-sheet" transform="translate(0 4)" fill="#f7da94"/>
        <use href="#sw-at-sheet" fill="url(#sw-at-map)"/>
    </g>
    <g clip-path="url(#sw-at-cut)">
        <path d="M86 197Q163 116 226 168T341 174Q493 97 566 142V206Q492 145 393 215T195 200Q155 216 122 260Z" fill="var(--at-tree)" opacity=".22"/>
        <path d="M106 255Q140 235 205 260T323 263 545 226M105 262Q146 242 205 267T323 270 545 233M109 269Q146 249 205 274T333 276 545 240M109 276Q146 256 205 281T333 283 545 247M109 283Q146 263 205 288T333 290 545 254" stroke="var(--at-tree)" opacity=".4"/>
        <path d="M313 159C214 180 423 182 331 217S391 271 342 309L432 329C473 243 253 270 354 216S255 179 329 159Z" fill="var(--at-water)" stroke="var(--at-tree)" stroke-width="1.2"/>
        <path d="M304 167C309 176 414 182 341 217S343 251 390 274M393 284q19 14 2 29M312 239q1-8 23-15" stroke="#fffddc" stroke-width="2"/>
        <use href="#sw-at-sheet" fill="url(#sw-at-grid)"/>
        <use href="#sw-at-sheet" fill="url(#sw-at-fold)"/>
        <path d="M278 103 252 280M393 131 419 314" stroke="#825032" opacity=".53" stroke-width="1.6"/>
        <path d="M281 103 255 283M390 132 416 313" stroke="#fffdea" opacity=".75" stroke-width="2"/>
        <use href="#sw-at-sheet" transform="translate(16 11) scale(.95 .945)" stroke="#a16b3e" stroke-width="1.3"/>
        <use href="#sw-at-sheet" transform="translate(23 16) scale(.93 .92)" stroke="#a16b3e" stroke-width=".7"/>
    </g>
    ${range(223,157,1.07)+range(264,167,1.18)+range(187,162,.66)+range(406,157,1.19)+range(376,159,.66)}
    <path d="M156 175Q217 149 272 158T365 154 447 151L478 164Q444 183 387 173T305 173Q227 162 156 175Z" fill="var(--at-tree)"/>
    <path d="M265 163Q309 113 361 134T416 172Q327 153 265 163Z" fill="var(--at-ink)"/>
    ${tower(306,148,.76)+tower(356,142,.86)+tower(331,141,1.1)}
    <path d="M291 154V130H368V155Z" fill="#f8dca7" stroke="#864530"/>
    <path d="M286 131L299 117H358L373 131Z" fill="var(--at-flag)" stroke="var(--at-ink)"/>
    <path d="M313 156V132L330 111 347 132V156Z" fill="#fff1c1" stroke="#935730"/>
    <path d="M309 133 330 109 351 133" stroke="var(--at-ink)" stroke-width="3"/>
    <circle cx="330" cy="127" r="4.5" fill="var(--at-ink)" stroke="url(#sw-at-gold)" stroke-width="1.6"/>
    <path d="M324 156V141Q330 130 336 141V156Z" fill="var(--at-ink)"/>
    ${tower(294,157,.55)+tower(367,157,.59)}
    ${[[160,181,.61],[175,184,.87],[191,180,.62],[213,175,.84],[232,177,.55],[260,170,.63],[274,168,.86],[284,164,.55],[374,166,.46],[386,170,.87],[399,171,.58],[418,173,.78],[482,176,.76],[497,186,1.21],[514,193,.88],[527,202,.59],[220,217,.59],[232,221,.82],[242,225,.49],[396,253,.7],[408,259,.53],[421,254,1.05],[439,258,.64]].map(a=>wood(...a)).join('')}
    <path d="${trace}" stroke="var(--at-paper)" stroke-width="5"/>
    <path d="${trace}" stroke="var(--at-flag)" stroke-dasharray="5 6" stroke-width="3.4"/>
    <g fill="var(--at-flag)" stroke="#fff7d3" stroke-width="2">
        <circle cx="266" cy="238" r="6"/><circle cx="294" cy="181" r="5"/><circle cx="392" cy="190" r="6"/>
    </g>
    <g transform="translate(459 164)">
        <ellipse rx="20" ry="5.5" fill="var(--at-flag)" opacity=".25"/>
        <ellipse rx="13" ry="3.6" stroke="var(--at-flag)" stroke-width="1.5"/>
        <path d="M0 -2C-9 -21 -34 -41 -34 -62A34 34 0 0 1 34 -62C34 -41 9 -21 0 -2Z" fill="var(--at-flag)" stroke="url(#sw-at-gold)" stroke-width="4"/>
        <path d="M0 -10Q-30 -47 -29 -62Q-26 -88 -3 -91" stroke="#fff4c4" opacity=".65" stroke-width="1.5"/>
        <circle cy="-62" r="20" fill="var(--at-ink)" stroke="url(#sw-at-gold)" stroke-width="3"/>
        <path d="M0 -79 4 -66 14 -62 4 -58 0 -45 -4 -58 -14 -62 -4 -66Z" fill="#fff3bb"/><circle cy="-62" r="3" fill="var(--at-flag)"/>
    </g>
    <g transform="translate(502 265) rotate(16)">
        <ellipse cy="33" rx="55" ry="20" fill="url(#sw-at-shadow)"/>
        <circle cy="-62" r="10" stroke="#94652d" stroke-width="6"/><circle cy="-62" r="10" stroke="url(#sw-at-gold)" stroke-width="4"/>
        <rect x="-7" y="-57" width="14" height="12" rx="3" fill="url(#sw-at-gold)" stroke="#8a582e"/>
        <circle cy="5" r="50" fill="var(--at-ink)" stroke="#90582e" stroke-width="2"/>
        <circle r="50" fill="url(#sw-at-gold)" stroke="#915822" stroke-width="1.5"/>
        <circle r="44" fill="#fff1c4" stroke="#7d4d21" stroke-width="2"/>
        <circle r="41" stroke="#b08a50"/><circle r="30" stroke="#b08a50"/><circle r="22" stroke="#b08a50" stroke-dasharray="2 4"/>
        <g stroke="var(--at-ink)">${ticks}</g>${pinwheel}
        <circle r="7" fill="url(#sw-at-gold)" stroke="#7d4d21"/><circle r="4" fill="var(--at-flag)"/>
    </g>
    <image href="${src}" x="14" y="158" width="212" height="160" mask="url(#sw-at-image-mask)" preserveAspectRatio="xMidYMid meet"/>
    ${stars.map(([x,y,s])=>'<use href="#sw-at-star" transform="translate('+x+' '+y+') scale('+s+')"/>').join('')}
    <g stroke="var(--empty-foil)" opacity=".79"><path d="M263 329H470M204 321H375M300 337H400"/><path d="M330 341v15M318 348h24"/></g>
    <path d="M330 340 336 348 330 356 324 348Z" fill="var(--empty-foil)"/>
    </svg>`;
}
