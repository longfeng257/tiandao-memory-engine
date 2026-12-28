// Only mount the current theme's illustration. All artwork shares a 600 × 120 viewBox.
export const overviewArtwork = {
    rose: `
        <defs>
            <linearGradient id="sw-rose-light"><stop stop-color="#f3d1bf" stop-opacity="0"/><stop offset=".5" stop-color="#fffbea"/><stop offset="1" stop-color="#ebc9b1"/></linearGradient>
            <linearGradient id="sw-rose-petal" x2=".35" y2="1"><stop stop-color="#f0b0a6"/><stop offset=".52" stop-color="#c76674"/><stop offset="1" stop-color="#8a324e"/></linearGradient>
            <g id="sw-rose-glass" stroke="#ac7956" stroke-width="1.3" stroke-linejoin="round">
              <path fill="#fff8e3" d="M0 0Q-16-20-12-43T0-77Q13-60 12-43T0 0Z"/>
              <path fill="#edcfbc" d="M0-77Q-10-61-11-49L0-56 11-49Q9-65 0-77Z"/>
              <path fill="#cf957d" d="M0-33-5-44 0-54 5-44Z"/>
            </g>
            <g id="sw-rose-flower" stroke="#713244" stroke-width="1.45" stroke-linejoin="round">
              <path fill="url(#sw-rose-petal)" d="M-7-31Q4-40 16-30Q33-28 30-10Q45 4 30 16Q28 29 13 28Q-3 41-15 28Q-31 29-31 14Q-46 3-34-11Q-34-24-23-25Q-18-35-7-31Z"/>
              <path fill="#a44159" d="M-32-10Q-17-14-10-7Q-19 1-12 11Q-23 9-31 14Q-24 0-32-10ZM30-10Q18-5 17 6Q29 8 30 16Q27 3 30-10Z"/>
              <path fill="#e88a8f" d="M-20-24Q-1-30 12-12Q27-10 25 4Q15 20 1 21Q-17 22-22 6Q-29-6-14-13Z"/>
              <path fill="#a23350" d="M-21-3Q-12-15 3-11Q19-8 11 6Q7 15-2 14Q-18 14-21-3Z"/>
              <path fill="#f4a7a0" d="M-14-7Q-6-19 5-17Q20-15 20-2Q17 9 9 11Q19-8 3-9Q-6-10-6 0L3 6Q-12 10-14-7Z"/>
              <path fill="#7d243e" d="M-6 0Q0-9 8-3Q12 2 3 6Z"/>
              <path fill="none" d="M-15 28Q-22 19-22 6M-12 11Q-3 23 13 28M1 21Q19 19 23 5M-23-25Q-26-15-14-13M16-30Q17-22 12-15"/>
              <path stroke="#ffe2c1" stroke-linecap="round" fill="none" d="M-14-22Q-9-24-5-21M-5-14Q3-18 11-12M-18 12Q-14 18-9 19M20-25Q25-24 26-18"/>
            </g>
            <g id="sw-rose-wing" stroke="#a67b56" stroke-width="1.4" fill="none">
              <path fill="#fffcf2" fill-opacity=".68" d="M0 80V17Q9-31 62-65Q115-31 124 17V80Z"/>
              <path d="M5 80V17Q12-27 62-60Q111-27 119 17V80M62-58V82M0 19Q61-52 124 19M0 46Q59-12 124 46"/>
              <path fill="#d89d94" d="M62-57 76-31 62-14 48-31Z"/>
              <path d="M-34 18Q14 6 53 31T172 33" stroke-width="2.6"/>
              <path fill="#7d9981" d="M39 24Q4 31-4-2Q24-6 39 24ZM47 27Q36 56-3 52Q19 23 47 27ZM83 43Q80 7 114 2Q116 34 83 43Z"/>
              <path fill="#527766" d="M25 17Q2 21-4-2ZM41 30Q22 48-3 52ZM84 40Q104 34 114 2Z"/>
              <path fill="#edc9a6" d="M17-21 22-14 17-7 12-14ZM95-15 100-8 95-1 90-8Z"/>
              <use href="#sw-rose-flower" transform="translate(63 24) rotate(16) scale(.6)"/>
            </g>
          </defs>
          <path d="M0 0H600V120H0Z" fill="url(#sw-rose-light)"/>
          <g transform="translate(404 53)">
            <use href="#sw-rose-wing" transform="translate(-314)" opacity=".2"/>
            <use href="#sw-rose-wing" transform="translate(-190)" opacity=".84"/>
            <use href="#sw-rose-wing" transform="translate(190) scale(-1 1)" opacity=".84"/>
            <circle r="85" fill="#e4b89d" stroke="#aa7856" stroke-width="2"/>
            <circle r="81" fill="#b7c1ac" stroke="#aa7856"/>
            <use href="#sw-rose-glass" transform="rotate(0)"/>
            <use href="#sw-rose-glass" transform="rotate(30)"/>
            <use href="#sw-rose-glass" transform="rotate(60)"/>
            <use href="#sw-rose-glass" transform="rotate(90)"/>
            <use href="#sw-rose-glass" transform="rotate(120)"/>
            <use href="#sw-rose-glass" transform="rotate(150)"/>
            <use href="#sw-rose-glass" transform="rotate(180)"/>
            <use href="#sw-rose-glass" transform="rotate(210)"/>
            <use href="#sw-rose-glass" transform="rotate(240)"/>
            <use href="#sw-rose-glass" transform="rotate(270)"/>
            <use href="#sw-rose-glass" transform="rotate(300)"/>
            <use href="#sw-rose-glass" transform="rotate(330)"/>
            <circle r="42" fill="#f7e8c6" stroke="#986847" stroke-width="2"/>
            <circle r="38" fill="#c4cab5" stroke="#a67850"/>
            <use href="#sw-rose-flower" transform="rotate(-12) scale(.93)"/>
          </g>`,

    moonveil: `
        <defs>
          <radialGradient id="sw-moonveil-halo"><stop stop-color="#fbfaff"/><stop offset=".4" stop-color="#aab4f0" stop-opacity=".75"/><stop offset="1" stop-color="#d5c4f3" stop-opacity="0"/></radialGradient>
          <linearGradient id="sw-moonveil-wing" x1="0" x2="1" y1="1" y2="0"><stop stop-color="#785dab"/><stop offset=".44" stop-color="#eabfe8"/><stop offset=".72" stop-color="#b3e6ff"/><stop offset="1" stop-color="#7c8cda"/></linearGradient>
          <g id="sw-moonveil-half">
            <path fill="url(#sw-moonveil-wing)" stroke="#69519b" stroke-width="1.8" d="M0 2C10-21 31-31 46-32Q49-26 40-16C37-9 41-7 32-3Q35 3 21 5C32 10 28 20 23 20Q22 25 18 24L17 32Q15 38 13 30L12 24Q5 28 0 8Z"/>
            <path fill="none" stroke="#69519b" stroke-width="1" d="M0 4Q21-10 43-29M11-4Q17-7 16-17M19-10L36-9M0 5Q13 1 26-5L33-3M2 4Q14 4 23 5M5 5Q20 12 17 23M10 8Q18 10 24 16M3 8L10 21"/>
            <path fill="#fff" d="M16-14Q28-27 40-28L25-21ZM9 4L30-1L19 3ZM23-8L34-8L27-6Z"/>
            <circle cx="15" cy="17" r="3.4" fill="#64438c"/><circle cx="15" cy="17" r="1.65" fill="#f8e0ad"/>
            <path fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-dasharray=".1 4" d="M43-28Q38-21 36-15M26 12L22 19L18 21"/>
          </g>
          <g id="sw-moonveil-fly"><use href="#sw-moonveil-half"/><use href="#sw-moonveil-half" transform="scale(-1 1)"/><path d="M0 0Q1-10 8-13M0 1Q-2-12-8-13" fill="none" stroke="#513d76"/><path fill="#513d76" d="M0 18Q-6-8 0-5Q6-8 0 18"/></g>
          <path id="sw-moonveil-star" d="M0-9Q1-1 7 0Q1 1 0 9Q-1 1-7 0Q-1-1 0-9"/>
          <g id="sw-moonveil-bloom"><path fill="#fffdfc" stroke="#bfafe2" d="M0-4C-6-16 8-16 4-4C17-10 16 6 5 3C13 12-2 17 0 6C-9 18-16 4-6 2C-18-2-8-13 0-4Z"/><circle r="3" fill="#e7b977"/></g>
        </defs>
        <ellipse cx="363" cy="58" rx="285" ry="112" fill="url(#sw-moonveil-halo)"/>
        <path d="M356 15A44 44 0 1 0 387 76A39 39 0 0 1 356 15" fill="#fffefa"/><circle cx="346" cy="58" r="47" fill="none" stroke="#fcf9ff"/>
        <g fill="none"><path d="M59 69C217-44 260 168 451 69S555 78 614 21M41 84C198-15 271 139 456 75Q578 7 624 44" stroke="#b7a0da" opacity=".55"/><path stroke="#fff" stroke-width="2" d="M97 73C250-41 269 197 499 44Q536 23 605 34"/><path d="M144 112Q172 64 225 66Q326 68 397 35" stroke="#927cc1" stroke-dasharray="1 6" stroke-linecap="round" stroke-width="2"/></g>
        <g fill="#9075c1"><use href="#sw-moonveil-star" x="168" y="31"/><use href="#sw-moonveil-star" x="289" y="87"/><use href="#sw-moonveil-star" x="374" y="41"/><use href="#sw-moonveil-star" x="476" y="60"/></g>
        <path fill="#acafe0" d="M597 30Q550 29 485 93Q533 70 551 51Q557 33 597 30M545 51Q558 69 592 66Q573 42 545 51M537 56Q543 18 569 9Q565 40 537 56M519 63Q512 39 526 18Q535 37 519 63M510 74Q533 94 562 80Q541 66 510 74M492 86Q512 89 524 109Q502 110 492 86"/>
        <path fill="#8e87c1" d="M601 27Q539 32 451 112Q542 36 601 31M568 43Q589 45 600 59V42ZM515 72Q534 77 550 101Q523 94 515 72"/>
        <use href="#sw-moonveil-bloom" x="544" y="47"/><use href="#sw-moonveil-bloom" transform="translate(495 82) scale(.68)"/><use href="#sw-moonveil-bloom" transform="translate(583 30) scale(1.27)"/>
        <use href="#sw-moonveil-fly" transform="translate(236 49) rotate(21) scale(.49)" opacity=".79"/><use href="#sw-moonveil-fly" transform="translate(420 57) rotate(-14) scale(1 .96)"/>
        <g fill="#fff"><use href="#sw-moonveil-star" x="346" y="59"/><use href="#sw-moonveil-star" x="464" y="29"/><use href="#sw-moonveil-star" x="252" y="88"/><circle cx="401" cy="26" r="2"/><circle cx="380" cy="92" r="1.8"/></g>`,

    emerald: `
        <defs>
            <linearGradient id="sw-emerald-gold" x2=".8" y2="1"><stop stop-color="#ad7633"/><stop offset=".32" stop-color="#ffefbc"/><stop offset=".53" stop-color="#dcab56"/><stop offset=".85" stop-color="#f5d586"/><stop offset="1" stop-color="#ae763c"/></linearGradient>
            <linearGradient id="sw-emerald-quill" x2="0" y2="1"><stop stop-color="#5ec19a"/><stop offset=".5" stop-color="#177568"/><stop offset="1" stop-color="#092922"/></linearGradient>
            <g id="sw-emerald-feather" stroke-linejoin="round">
              <path fill="url(#sw-emerald-quill)" stroke="#c7984b" stroke-width="1.4" d="M0 0C-11-40-38-83 0-104C38-83 11-40 0 0Z"/>
              <path fill="none" stroke="#a0e6af" stroke-width=".9" d="M0-19Q-5-35-14-43M0-29Q-5-43-15-50M0-41Q-6-53-17-58M0-50Q-9-61-17-67M0-19Q5-35 14-43M0-29Q5-43 15-50M0-41Q6-53 17-58M0-50Q9-61 17-67"/>
              <path stroke="url(#sw-emerald-gold)" stroke-width="1.8" d="M0 0V-60"/>
              <path fill="url(#sw-emerald-gold)" d="M0-50C-25-71-15-88 0-96C15-88 25-71 0-50Z"/>
              <path fill="#0c6851" d="M0-57C-21-75-11-86 0-91C11-86 21-75 0-57Z"/>
              <path fill="#092935" stroke="#f6d480" stroke-width="1.3" d="M0-64Q-16-77 0-85Q16-77 0-64Z"/>
              <path d="M0-68-3-76 0-81 3-76Z" fill="#8bf4bc"/>
            </g>
            <g id="sw-emerald-wing" stroke="url(#sw-emerald-gold)" fill="none">
              <path stroke-width="1.8" d="M-325-34H-173V-47H-146V-56H-124V-67H-100L-62-29M-252-18H-160V-32H-141V-42H-119L-74 3M-302-10H-152V-20H-137V-30H-118L-73 15"/>
              <path d="M-262-66H-212L-182-96H-96L-54-54M-240-60H-201L-170-90H-100L-4 6M-218-50H-182L-146-86H-104L-18 0M-281 0H-146V-10H-126L-114 2"/>
              <path stroke-width="1.8" fill="#107567" d="M-174-76-153-55-174-34-195-55Z"/>
              <path fill="#eed097" stroke="none" d="M-174-69-168-55-174-41-180-55ZM-217-41-211-34-217-27-223-34ZM-127-105-122-98-127-91-132-98Z"/>
            </g>
          </defs>
          <g transform="translate(402 111)">
            <g opacity=".5"><use href="#sw-emerald-wing"/><use href="#sw-emerald-wing" transform="scale(-1 1)"/></g>
            <circle r="124" fill="#092821" stroke="#cfa65a" stroke-width="2"/>
            <circle r="119" fill="none" stroke="#d1bb76"/>
            <circle r="113" fill="#0f5747" stroke="#b7ad68" stroke-width="4" stroke-dasharray="1 5"/>
            <use href="#sw-emerald-feather" transform="rotate(-80)"/>
            <use href="#sw-emerald-feather" transform="rotate(-60)"/>
            <use href="#sw-emerald-feather" transform="rotate(-40)"/>
            <use href="#sw-emerald-feather" transform="rotate(-20)"/>
            <use href="#sw-emerald-feather" transform="rotate(0)"/>
            <use href="#sw-emerald-feather" transform="rotate(20)"/>
            <use href="#sw-emerald-feather" transform="rotate(40)"/>
            <use href="#sw-emerald-feather" transform="rotate(60)"/>
            <use href="#sw-emerald-feather" transform="rotate(80)"/>
            <circle r="42" fill="#0a3a34" stroke="url(#sw-emerald-gold)" stroke-width="5"/>
            <g transform="translate(0 -34)">
              <path fill="#145342" stroke="url(#sw-emerald-gold)" stroke-width="3" d="M-12-23H12L22-10V11L11 23H-11L-22 11V-10Z"/>
              <path fill="#79df9b" d="M-12-21H12L7-13H-7L-20-9Z"/>
              <path fill="#38b38c" d="M12-21 20-9V10L12 6V-6L7-13ZM-20-9-12-6V6L-20 10Z"/>
              <path fill="#18a77e" d="M7 13 20 10 10 21H-10L-20 10-7 13Z"/>
              <path fill="url(#sw-emerald-quill)" stroke="#98e9bb" d="M-7-13H7L12-6V6L7 13H-7L-12 6V-6Z"/>
              <path fill="#fff7c8" d="M-14-21-12-13-5-11-12-9-14-2-16-9-24-11-16-13Z"/>
            </g>
          </g>`,

    threadbook: `
        <defs>
            <linearGradient id="tiandao-art-fade"><stop stop-color="white" stop-opacity="0"/><stop offset=".26" stop-color="white"/></linearGradient>
            <mask id="tiandao-art-edge"><path fill="url(#tiandao-art-fade)" d="M0 0h600v120H0z"/></mask>
            <linearGradient id="tiandao-art-ridge" x2="0" y2="1">
              <stop stop-color="var(--sw-art-mid,#9caaa0)"/><stop offset="1" stop-color="var(--sw-art-mid,#9caaa0)" stop-opacity="0"/>
            </linearGradient>
            <linearGradient id="tiandao-art-mist" x2="0" y2="1">
              <stop stop-color="var(--sw-art-ink,#485e57)"/><stop offset="1" stop-color="var(--sw-art-ink,#485e57)" stop-opacity="0"/>
            </linearGradient>
            <path id="tiandao-art-pine" d="M0 0l-.3-6-5-1 3-1-2-.6 3.4-1-2-1.4 2-.6-1.3-.5 2-2-1-.4 1.6-5 .5 4 2 2-1 .4L3-11l-2 .3 3 2-2 .4 3 2-4.3.3L.4 0Z"/>
            <path id="tiandao-art-bird" d="M0 0Q4 .3 6.5 2Q8 0 14-3Q8-2 6 1Q4-.6 0 0Z"/>
            <g id="tiandao-art-post"><path d="M0 0v-6" stroke="var(--sw-art-ink,#485e57)" stroke-width="1.1"/><circle cy="-6" r=".9"/></g>
          </defs>
          <g mask="url(#tiandao-art-edge)" fill="var(--sw-art-ink,#485e57)">
            <circle cx="345" cy="38" r="16.4" fill="var(--sw-art-sun,#ba5750)" opacity=".86"/>
            <path opacity=".64" fill="var(--sw-art-paper,#f8eee6)" d="M299 32q27-1 43 .5l-30 .5ZM352 43l57-1-18 2h-19l-26 .3ZM288 49l49-.8 19 1-53 1z"/>
            <path fill="var(--sw-art-far,#c8c2b4)" opacity=".34" d="M44 58l50-19 7 1 35-7 11-6 5 1 11-5 23 7 7-1 21 9 10-1 13 5 11-2 14 6 24 2 14 4 38 9 18-8 6 1 12-3 29-14h5l25-12 7 1 5 3 3-1 21 10 11-5h7l32-20 8 1 11-6 18 15 65 1v49L0 70Z"/>
            <path fill="url(#tiandao-art-ridge)" opacity=".61" d="M0 48l33-6 19-10 9 3 40 11 14-1 12-6 10 1 8-6 6-1 11-8 7-1 12 6 4-1 33 22 20 2 22 10 24-2 26 7 29-5 38-11 24-13 9 2 19-11 10 3 4-3 12 6 21 4 23-6 21-14 6 1 13-7 3 2 18 5 27 20 35-22v63H0Z"/>
            <path fill="url(#tiandao-art-mist)" opacity=".22" d="M0 49l40-8 15 2 11-3 23-4 10-5 2 1 7-4 8 3 8-1 46 20 9-1 9 6 12 1 18 5 43 4 38 11 41 1 25-11 21-3 18-7 11 1 24-12 18 1 18-4 20-2 31-10 10-7 2 2 9-2 20 10 34-22v72H0Z"/>
            <path fill="var(--sw-art-paper,#f8eee6)" opacity=".68" d="M40 58l85-3 64 2-37 2 101 4-53-1ZM322 62q35-5 83-2l-53 2Zm46-11 69-3-22 2Z"/>
            <g opacity=".77">
              <use href="#tiandao-art-bird" transform="translate(249 26) rotate(-5)"/><use href="#tiandao-art-bird" transform="translate(229 35) scale(.73) rotate(12)"/><use href="#tiandao-art-bird" transform="translate(269 35) scale(.6)"/><use href="#tiandao-art-bird" transform="translate(217 28) scale(.43)"/>
            </g>
            <g opacity=".49">
              <path d="M0 75Q55 66 130 65l15-2 27 4 18-1 5 2 19 1 29 4 16 3-44 1 20 2-59 2L0 79Z" fill="url(#tiandao-art-mist)"/>
              <use href="#tiandao-art-pine" transform="translate(123 71)"/><use href="#tiandao-art-pine" transform="translate(134 70) scale(.77)"/><use href="#tiandao-art-pine" transform="translate(144 70) scale(.62)"/>
              <path d="M149 59q8 2 14-2l4-3 4 3q9 4 16 2l-3 4-12 1h-17Zm6 5h26v7h-26Zm35 2 6-5 15-1 5 5h-6v5h-14v-5Zm-98 8 42-5 32 2 25-2 48 5Z"/>
              <path fill="var(--sw-art-paper,#f8eee6)" d="M157 64h5v5h-5Zm7 0h5v5h-5Zm7 0h7v6h-7Zm26 1h5v4h-5Z"/>
            </g>
            <path opacity=".32" fill="var(--sw-art-mid,#9caaa0)" d="M90 81l132-1-40 2Zm50 6 129-3 5 1Zm69 6 50-4-12 2Zm33-16 114-3 43 1-86 1Zm8 4 49-2 17 1Zm-124 20 87-3-49 3Zm33 10 80-5 43 1Zm196-31 50-2 31 1Zm12 10 131-1-50 2Zm-32 28 116-3-47 2Z"/>
            <path fill="var(--sw-art-sun,#ba5750)" opacity=".42" d="M331 76h25l-21 1Zm7 3 27 1h-31Zm-17 4 32-1 9 1Zm13 2h21l-11 1Zm-9 5 24-2 16 1Zm16 2 26 1h-32Zm-11 4 20-1 5 1Zm24 7 15 1h-24Zm-16 3h12l-3 1Z"/>
            <g opacity=".74">
              <use href="#tiandao-art-pine" transform="translate(392 80) scale(.82)"/><use href="#tiandao-art-pine" transform="translate(401 80) scale(1.22)"/><use href="#tiandao-art-pine" transform="translate(412 80) scale(.91)"/>
              <path d="M368 83l9-2 9-4 5 1 13-3 22 4 4 4Z"/>
              <path fill-rule="evenodd" d="M389 84q16-2 47-17c22-12 40-20 72-4q27 14 54 18v3h-66a25 25 0 0 0-50 0ZM416 84a8 8 0 0 1 16 0Zm95 0a8 8 0 0 1 16 0Z"/>
              <path fill="none" stroke="var(--sw-art-paper,#f8eee6)" stroke-width=".8" opacity=".74" d="M443 84a28 28 0 0 1 56 0m-85 0a10 10 0 0 1 20 0m75 0a10 10 0 0 1 20 0M394 84q25-5 53-19 23-13 55 0l38 16M471 56v3m-11-1 2 3m-11 1 3 3m36-1 1-3m-10-1 1-3"/>
              <path fill="none" stroke="var(--sw-art-ink,#485e57)" stroke-width="1" d="M398 78Q414 74 436 62C458 50 476 42 508 58Q535 72 562 76"/>
              <use href="#tiandao-art-post" x="412" y="78"/><use href="#tiandao-art-post" x="424" y="73"/><use href="#tiandao-art-post" x="436" y="67"/><use href="#tiandao-art-post" x="447" y="61.5"/><use href="#tiandao-art-post" x="459" y="57"/><use href="#tiandao-art-post" x="471" y="54.5"/><use href="#tiandao-art-post" x="483" y="55"/><use href="#tiandao-art-post" x="495" y="58"/><use href="#tiandao-art-post" x="507" y="62.5"/><use href="#tiandao-art-post" x="519" y="68"/><use href="#tiandao-art-post" x="531" y="73"/>
            </g>
            <path fill="url(#tiandao-art-mist)" opacity=".44" d="M372 85h74q1 11 8 15l-18-1 12 3-11 1 27 1 27-2-23 1 19-4-5-1 11-4-7 1 10-4v-6h104v28H417l-34-4 38-3-28-2 19-4-18 1 8-4-24-3 22-2-26-2 38-3Z"/>
            <path fill="var(--sw-art-paper,#f8eee6)" d="M407 85h31l-12 1Zm-22 4 61-1-19 2Zm42 4h39l-45 1Zm58-6 57 1h-46Zm-44 10 68-2-12 2Z"/>
            <g>
              <path d="M525 48q11 4 25-10l8-6 39-3 11 13v8l-54 3q-22 2-29-5ZM536 54l62-3v25l-63 3Z"/>
              <path fill="var(--sw-art-paper,#f8eee6)" d="M535 54h10v17h-10Zm14 0h12v18h-12Zm16 0h11v16h-11Zm15 0h16v18h-16Z"/>
              <path fill="var(--sw-art-sun,#ba5750)" d="M528 57a3.5 5 0 1 1 7 0 3.5 5 0 1 1-7 0m3 4h1v5h-1ZM551 56h8v10h-8Zm16 0h7v10h-7Z"/>
              <path d="M531 50h1v3h-1Zm-13 31 9-6 9-2 3-4 49-2 13-4v19l-38 1-14 3-32-1 13-2Zm23-41 16-10 42-5 4 3-45 3-8 6Z"/>
              <path d="M603-6q-2 34-15 50l-16 31h9l10-25 13-15ZM600 4q-19 19-59 9l12 4q-15 5-30 6 28 0 37-5 24 6 42-9Z"/>
              <path fill="none" stroke="var(--sw-art-ink,#485e57)" stroke-width=".8" d="M536 22q-9 9-10 21m17-22q-10 6-11 16m-3-14q-18 2-23 20m32-21q-17 0-20 19m33-21q-8 3-11 13m23-16-4 10m17-9-7 9"/>
              <path d="M507 35q1-5 8-8l-2 4Zm14-5q3-6 10-7l-4 4Zm1-1-6 10 1-6Zm3 11 5-9-1 6Zm7-6 6-11-1 7Zm10-13-5 2-7-2Zm4 5 4-6 2 1Zm15-9-8 10 3-8Zm16-2-5 10 8-6Zm-24 2-15-8 9 1Zm20-2-11-8 8 1Zm-2 1 13-12-3 7Z"/>
            </g>
            <path opacity=".36" fill="url(#tiandao-art-mist)" d="M530 87h70v33l-14-2 3-9-31 2 12-5-30 1 24-3-32-3 10-2-19-2 27-3-18-1 18-2Z"/>
            <path d="M257 94q15 6 45 4t34-6l-9 9-55 1Zm18 3q2-12 10-12l19-1q6 0 9 12Zm42-9 1-5 3 1 1 4 2 7-3 2-1-5-3 5h-2Zm-1-6 4-3 5 4-9 1Zm-4 3 4 4 4-1v2h-5Z"/>
            <path fill="var(--sw-art-paper,#f8eee6)" d="M277 97q3-14 8 0Zm10-11q4 1 5 10-3-9-5-10Zm12-1q5 2 6 10-4-9-6-10Z"/>
            <path stroke="var(--sw-art-ink,#485e57)" stroke-width=".85" d="m310 77 23 27"/>
            <path opacity=".64" d="M246 103h84l-39 2 13 1-24 1 8-2Zm43 6 40-2-19 2Zm-22 4 43-1-27 2Zm-29-4 23-2h9Zm110-9 48-2-27 2Zm33 7 71-1-50 2Zm94-5 56-2-15 2Zm-9 10 57-3 4 2Z"/>
          </g>`,

    starglass: `
        <defs>
            <radialGradient id="sw-starglass-sky"><stop stop-color="#88eeff"/><stop offset=".25" stop-color="#579aff" stop-opacity=".8"/><stop offset=".6" stop-color="#4164cc" stop-opacity=".57"/><stop offset="1" stop-color="#4657ae" stop-opacity="0"/></radialGradient>
            <linearGradient id="sw-starglass-orbit"><stop stop-color="#7595fa" stop-opacity="0"/><stop offset=".4" stop-color="#9cbfff"/><stop offset=".7" stop-color="#fff9ca"/><stop offset="1" stop-color="#c699f6" stop-opacity=".26"/></linearGradient>
            <pattern id="sw-starglass-stars" width="131" height="87" patternUnits="userSpaceOnUse" patternTransform="rotate(17)">
              <path d="M2 6h1M53 32h2M73 6h.1M59 26h.3M105 46h1M33 71h.5M86 67h.1M8 47h.1M39 20h.4M102 8h.5M115 80h.7M42 80h.1M30 46h.1M22 38h.1" stroke="#c0d8ff" stroke-linecap="round" stroke-width="1.6"/>
            </pattern>
            <path id="sw-starglass-spark" d="M0-8Q.8-.8 6 0Q.8.8 0 8Q-.8.8-6 0Q-.8-.8 0-8"/>
          </defs>
          <g fill="url(#sw-starglass-sky)">
            <ellipse cx="368" cy="61" rx="243" ry="50" transform="rotate(-10 368 61)" opacity=".56"/>
            <ellipse cx="342" cy="59" rx="136" ry="64" opacity=".34"/>
            <ellipse cx="406" cy="57" rx="85" ry="84"/>
            <ellipse cx="561" cy="67" rx="160" ry="44" opacity=".39"/>
          </g>
          <path d="M102 0h498v120H102z" fill="url(#sw-starglass-stars)" opacity=".64"/>
          <g fill="none" stroke="url(#sw-starglass-orbit)">
            <path d="M45 93Q230 146 611 9M119 118Q300 80 597 76M153 16Q276 85 611 112" stroke-width=".8" opacity=".65"/>
            <path d="M55 94Q294 124 601 1" stroke-dasharray="1 5" stroke-width="2"/>
            <path d="M48 53L151 52L217 28L248 49L289 39L326 70L344 64M473 46L515 27L546 56L579 44L612 69"/>
          </g>
          <g fill="#e7fbff">
            <circle cx="151" cy="52" r="1.4"/><circle cx="248" cy="49" r="2"/><circle cx="289" cy="39" r="2"/><circle cx="326" cy="70" r="2"/><circle cx="546" cy="56" r="2.5"/>
            <use href="#sw-starglass-spark" x="217" y="28"/><use href="#sw-starglass-spark" x="515" y="27"/><use href="#sw-starglass-spark" x="334" y="23"/>
          </g>
          <g fill="#ffdc8c"><use href="#sw-starglass-spark" x="297" y="88"/><use href="#sw-starglass-spark" x="579" y="44"/><use href="#sw-starglass-spark" x="479" y="83"/></g>
          <g transform="translate(406 57) rotate(-14)">
            <g fill="none" stroke="#f8d28a">
              <circle r="46" stroke-width="1.3"/><circle r="41" stroke-width=".7"/>
              <circle r="43" stroke-width="3" stroke-dasharray="1 5.14"/>
              <circle r="65" stroke-width=".8" opacity=".44"/>
              <ellipse rx="105" ry="21" opacity=".63"/>
              <ellipse rx="70" ry="23" transform="rotate(56)" stroke="#b5e4ff" opacity=".7"/>
              <path d="M-27-27L0-19L27-27L19 0L27 27L0 19L-27 27L-19 0Z" fill="#627ed9"/>
            </g>
            <path d="M-27-27L0-19L27-27L0 0L27 27L0 19L-27 27L0 0Z" fill="#e8ffff" opacity=".79"/>
            <path d="M0-45L12-12L43 0L12 12L0 45L-12 12L-43 0L-12-12Z" fill="#4963c0" stroke="#fff4c2" stroke-width="1.8"/>
            <path d="M0-43V0L-11-11ZM-41 0H0L-11 11ZM0 43V0L11 11ZM41 0H0L11-11Z" fill="#c0f8ff"/>
            <path d="M0-21L11-11L21 0L11 11L0 21L-11 11L-21 0L-11-11Z" fill="#80ccfc" opacity=".8"/>
            <path d="M0-21L7-7L21 0L7 7L0 21L-7 7L-21 0L-7-7Z" fill="#f4ffff"/>
            <path d="M-105 0A105 21 0 1 0 105 0" fill="none" stroke="#fff0b9" stroke-width="1.6"/>
            <circle cx="67" cy="16" r="4" fill="#ffdd95"/><circle cx="-92" cy="-10" r="2.7" fill="#fff"/>
          </g>
          <g transform="translate(540 88) rotate(17)">
            <circle r="13" fill="#98aeff"/><path d="M-10 8A13 13 0 0 0 8-10Q16 11-10 8" fill="#5c5ec6"/>
            <path d="M12-4C41-2 25 5 0 5S-38-3-12-4" fill="none" stroke="#ffdfa3" stroke-width="2"/>
          </g>`,

    washipaper: `
        <defs>
          <linearGradient id="sw-washipaper-fade"><stop stop-color="white" stop-opacity="0"/><stop offset=".35" stop-color="white"/></linearGradient>
          <mask id="sw-washipaper-edge"><path fill="url(#sw-washipaper-fade)" d="M0 0h600v120H0z"/></mask>
          <g id="sw-washipaper-stem">
            <path d="M0 2Q-12-45 3-80" stroke="currentColor" stroke-width="2" fill="none"/>
            <path fill="currentColor" d="M-4-15Q-28-17-31-38Q-9-37-4-15M-6-33Q-2-55 20-54Q18-35-6-33M-5-42Q-24-45-24-64Q-3-59-5-42M-2-58Q0-74 18-76Q17-62-2-58M1-72Q-13-85-3-99Q10-87 1-72"/>
            <path d="M-5-16L-24-32M-4-34L12-49M-6-43L-19-57M0-60L11-70M1-75L-2-91" stroke="#ffffe4" opacity=".55"/>
          </g>
          <g id="sw-washipaper-bloom"><path fill="currentColor" d="M0-3C-7-15 7-15 3-4C14-12 18 3 4 2C16 9 2 15 1 5C-3 18-15 9-4 2C-15 7-16-9-5-3Q-9-9 0-3"/><circle r="3.1" fill="#daa142"/></g>
        </defs>
        <g mask="url(#sw-washipaper-edge)">
        <circle cx="314" cy="46" r="28" fill="#e9b272"/>
        <path fill="#fffdf1" d="M209 34Q218 24 232 29Q252 4 269 29Q281 24 288 34ZM290 43Q306 37 321 41L352 44ZM495 26Q501 22 509 23Q527 8 542 23Q555 19 567 26Z"/>
        <path fill="#cddbc6" d="M20 76L116 53L129 54L158 37L173 39L207 29L263 58L271 56L317 71L385 51L390 53L421 44L461 64L477 58L485 60L543 35L557 36L600 21V120H0Z"/>
        <path fill="#acbe98" stroke="#ffffeb" stroke-width="1.7" d="M8 84L96 62L116 69L120 67L180 77L224 68L237 69L265 56L275 57L292 49L301 53L315 52L362 74L376 74L404 87L478 51L492 55L514 50L548 71L600 59V124H0Z"/>
        <path fill="#819e76" d="M55 113L164 78L176 80L225 64L269 88L283 86L324 98L337 97L366 103L433 76L457 76L483 71L510 86L575 44L600 56V120H40Z"/>
        <path fill="#577f61" d="M88 122L231 91L256 92L285 80L316 83L328 80L379 96L416 102L422 99L456 103L530 86L557 88L611 62V125Z"/>
        <path stroke="#f6f0d2" stroke-width="1.6" stroke-dasharray="5 7" fill="none" d="M67 99Q178 31 246 90T433 106T590 52"/>
        <g stroke="#d6c49d" stroke-linejoin="round" stroke-width="1">
          <path fill="#efe3cc" d="M391 59L378 16L421 57L452 31L419 78Z"/>
          <path fill="#fffdf3" d="M436 47L404 51L374 53L354 38L341 46L357 45L373 65L399 77L435 65L475 43L426 58Z"/>
          <path fill="#c47055" d="M387 62L421 48L398 77L436 65Z"/>
          <path fill="#fffef7" d="M387 62L448 16L420 58L399 77Z"/>
          <path fill="#f2dab6" d="M399 77L402 59L448 16Z"/>
        </g>
        <g color="#436c50">
          <use href="#sw-washipaper-stem" transform="translate(228 119) rotate(-26) scale(.94)"/>
          <use href="#sw-washipaper-stem" transform="translate(485 119) rotate(24) scale(1.13)"/>
          <use href="#sw-washipaper-stem" transform="translate(597 129) rotate(-14) scale(1.34)"/>
        </g>
        <g color="#b7c78b"><use href="#sw-washipaper-stem" transform="translate(529 129) rotate(43)"/><use href="#sw-washipaper-stem" transform="translate(325 119) rotate(-40) scale(.66)"/></g>
        <g color="#fffbea"><use href="#sw-washipaper-bloom" x="199" y="57"/><use href="#sw-washipaper-bloom" x="278" y="84"/><use href="#sw-washipaper-bloom" x="512" y="54"/><use href="#sw-washipaper-bloom" x="579" y="75"/></g>
        <g color="#da715a"><use href="#sw-washipaper-bloom" x="236" y="93"/><use href="#sw-washipaper-bloom" x="469" y="91"/><use href="#sw-washipaper-bloom" x="545" y="39"/></g>
        </g>`,

    pudding: `
        <defs>
          <linearGradient id="sw-pudding-cream" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ffd365"/><stop offset=".6" stop-color="#ffec9c"/><stop offset="1" stop-color="#ffbe46"/></linearGradient>
          <path id="sw-pudding-star" d="M0-11Q2-2 9 0Q1 2 0 11Q-2 2-9 0Q-1-2 0-11Z" fill="#ffd35d" stroke="#e8a442" stroke-width="1.6" stroke-linejoin="round"/>
          <g id="sw-pudding-biscuit" stroke="#b56f2d" stroke-width="2">
            <path fill="#dc9147" d="M-23-5a24 24 0 1 0 46 0Z"/>
            <circle cy="-5" r="23" fill="#f9c36e"/><circle cy="-5" r="17" fill="none" stroke-dasharray="2 3"/>
            <path d="M-4-16l6 2-2 5-6-1ZM5 3l5-2 2 5-4 2ZM-14 0l5-3 2 4-4 4ZM7-10l4-2 2 4-5 1Z" fill="#945126" stroke="none"/>
            <path stroke="#fff3c4" stroke-linecap="round" fill="none" stroke-width="3" d="M-19-10Q-15-22-4-24"/>
          </g>
        </defs>
        <path d="M62 82C172 47 175 116 291 77S486 24 620 72" stroke="#dab25c" stroke-dasharray="4 8" opacity=".75" fill="none" stroke-width="2" stroke-linecap="round"/>
        <ellipse cx="415" cy="95" rx="156" ry="10" fill="#dcae68" opacity=".27"/>
        <g stroke="#aa7431" stroke-width="2.4" stroke-linejoin="round">
          <path fill="#fffefa" d="M336 79Q352 108 417 104Q474 103 485 79Z"/>
          <ellipse cx="410" cy="79" rx="75" ry="19" fill="#fffef7"/>
          <ellipse cx="410" cy="79" rx="61" ry="13" fill="#b9e4d5" stroke="#7ab89e" stroke-width="1.2"/>
          <path fill="url(#sw-pudding-cream)" d="M373 40Q374 27 411 27Q448 27 448 40L458 75C460 95 363 95 363 75Z"/>
          <path fill="#da7932" d="M373 39C373 22 448 22 448 39L450 50Q446 49 442 46C442 62 434 61 434 52C434 45 423 54 409 51C397 50 385 44 382 54C380 61 374 58 375 50L370 50Z"/>
          <ellipse cx="410" cy="37" rx="35" ry="9" fill="#c96422" stroke="none"/>
        </g>
        <path d="M382 38Q389 33 402 33M373 63L371 72M381 78L383 78" stroke="#fffdea" stroke-width="4" stroke-linecap="round" fill="none"/>
        <g fill="#613d24"><ellipse cx="394" cy="65" rx="3.5" ry="5"/><ellipse cx="425" cy="65" rx="3.5" ry="5"/><path fill="none" stroke="#613d24" stroke-width="3" stroke-linecap="round" d="M404 69Q409 78 415 69"/></g>
        <path d="M385 71h6M429 71h6" stroke="#ed8d36" stroke-linecap="round" stroke-width="5"/>
        <path fill="#64bd90" stroke="#378063" stroke-width="2" d="M412 34Q405 9 387 16Q389 33 412 34Q442 34 439 10Q422 6 412 34Z"/>
        <path d="M394 19L412 34L432 15" fill="none" stroke="#e4f3b8" stroke-width="2"/>
        <use href="#sw-pudding-biscuit" transform="translate(305 73) rotate(-26)"/><use href="#sw-pudding-biscuit" transform="translate(343 83) scale(.79) rotate(24)"/>
        <g transform="translate(498 82) rotate(-30)" stroke-width="2.3" stroke="#548c81">
          <path d="M-10-13Q9-14 15-6L80-7Q99-6 84 6L15 2Q3 16-10 11Q-36-1-10-13" fill="#95daca"/>
          <ellipse cx="-4" cy="-3" rx="17" ry="9" fill="#e5f8ee"/><path d="M-14-6Q-5 5 5 1" fill="none" stroke="#acdecf" stroke-width="3"/>
          <path d="M28-3H78" stroke="#ecfff6" stroke-linecap="round"/>
        </g>
        <use href="#sw-pudding-star" transform="translate(179 49) scale(.6)"/><use href="#sw-pudding-star" x="273" y="32"/><use href="#sw-pudding-star" x="345" y="49"/><use href="#sw-pudding-star" x="479" y="33"/><use href="#sw-pudding-star" transform="translate(560 86) scale(.7)"/>
        <path stroke="#84c7b0" stroke-width="6" stroke-linecap="round" d="M122 77l6-3M225 29l4 6M238 94l8 1M318 31l8-6M501 50l5-8M589 63l6 4"/>
        <path stroke="#eea44b" stroke-width="5.5" stroke-linecap="round" d="M218 66l6-4M259 97l-3-6M364 21l-4-4M461 51l7-4M535 94l4 5M525 26l5 2"/>`,

    grimoire: `
        <defs>
            <radialGradient id="sw-grimoire-glow"><stop stop-color="#ff958a"/><stop offset=".3" stop-color="#c32752" stop-opacity=".73"/><stop offset=".66" stop-color="#8d336f" stop-opacity=".53"/><stop offset="1" stop-color="#572357" stop-opacity="0"/></radialGradient>
            <linearGradient id="sw-grimoire-page" x2="0" y2="1"><stop stop-color="#ffefbf"/><stop offset=".7" stop-color="#d2a35d"/><stop offset="1" stop-color="#66402e"/></linearGradient>
            <g id="sw-grimoire-lace" fill="none" stroke="#d29a55">
              <path d="M0 0Q0 23 39 55Q78 23 78 0M0 120Q0 97 39 65Q78 97 78 120M39 55V0M39 65v55M-9 60L0 36L9 60L0 84ZM20 60L39 49L58 60L39 71Z"/>
              <path d="M39 19Q24 25 39 41Q54 25 39 19M39 101Q24 95 39 79Q54 95 39 101M0 53L3 60L0 67L-3 60Z" fill="#945681"/>
            </g>
            <g id="sw-grimoire-flourish" fill="none" stroke="#ca9550">
              <path d="M0 25Q37-21 58-10C74-2 61 14 52 5Q47-4 57-3M16 14Q42 0 71 7T121 2M27 0Q73-33 98-21T154-22M75-4Q90-26 116-13T159-10"/>
              <path d="M8 13Q38-36 69-34Q54-19 33-12L18 4Q55-27 65-14Q42-17 8 13M68 1Q77-8 90-4Q82 5 68 1M80 12Q86 13 106 23L89 22ZM19 20Q27 11 46 15Q34 22 19 20" fill="#daa65b" stroke="none"/>
              <path d="M100-8V-53M100 14V41M109-21V-52M91-21V-52M92 1L100-13L108 1L100 15ZM100 40L103 46L100 52L97 46Z" fill="#472143"/>
              <path d="M100-6L103 1L100 8L97 1Z" fill="#e84a5b"/>
            </g>
            <g id="sw-grimoire-book">
              <path d="M0 7Q-20-6-76 0L-62-18Q-21-24 0-4" fill="#4e1831" stroke="#dfa95b" stroke-width="2"/>
              <path d="M0 3Q-25-11-69-4L-58-24Q-22-28 0-7" fill="#b77b45"/>
              <path d="M-67-7Q-32-14 0 1M-65-10Q-28-16 0-2" stroke="#f4d698" fill="none"/>
              <path d="M0-1Q-18-17-65-13L-55-36Q-20-32 0-12" fill="url(#sw-grimoire-page)" stroke="#60432d"/>
              <path d="M0-1Q-24-21-55-26L-46-42Q-21-35 0-12" fill="#fde7b2"/>
              <path d="M-46-37Q-20-29-9-18M-47-34Q-24-28-13-19M-43-29Q-28-25-22-21" fill="none" stroke="#9f6842"/>
            </g>
          </defs>
          <g opacity=".19"><use href="#sw-grimoire-lace" x="169"/><use href="#sw-grimoire-lace" x="247"/><use href="#sw-grimoire-lace" x="325"/><use href="#sw-grimoire-lace" x="403"/><use href="#sw-grimoire-lace" x="481"/><use href="#sw-grimoire-lace" x="559"/></g>
          <g transform="translate(403 43)">
            <ellipse rx="180" ry="115" fill="url(#sw-grimoire-glow)" opacity=".64"/>
            <g opacity=".82"><use href="#sw-grimoire-flourish" x="41" y="9"/><use href="#sw-grimoire-flourish" x="41" y="9" transform="scale(-1 1)"/></g>
            <g stroke="#f7c56b" fill="none">
              <circle r="55" opacity=".58"/><circle r="50" stroke-dasharray=".8 5.75" stroke-width="4"/>
              <circle r="44" stroke-width="1.4"/><circle r="40"/>
              <path d="M-39 0L0-39L39 0L0 39ZM-28-28H28V28H-28Z"/>
              <circle r="27"/><circle r="24" stroke-dasharray="3 3.28"/>
              <path d="M-79 0H79M0-43V43M-65 0L-55-5L-45 0L-55 5ZM65 0L55-5L45 0L55 5Z" fill="#ecbc71"/>
              <path d="M-27 0Q0-12 0-34Q0-12 27 0Q0 12 0 34Q0 12-27 0" fill="#521631"/>
            </g>
            <circle r="36" fill="url(#sw-grimoire-glow)"/>
            <path d="M0-23L14 0L0 23L-14 0Z" fill="#ab0f36" stroke="#ffe6aa" stroke-width="1.7"/>
            <path d="M0-21L6 0L0 20L-6 0Z" fill="#ff6d70"/><path d="M0-21L-13 0H-6Z" fill="#ffddd0"/><path d="M0 21L6 0H13Z" fill="#6d102e"/>
            <path d="M-2-14L0-4L6-2L0 0L-2 9L-3 0L-9-2L-3-4Z" fill="#fff4cf"/>
            <g transform="translate(0 54)"><use href="#sw-grimoire-book"/><use href="#sw-grimoire-book" transform="scale(-1 1)"/>
              <path d="M-39-16L-51 9L-45 6L-42 11L-32-15Z" fill="#b8293d"/>
              <path d="M0-6L6 1L0 10L-6 1Z" fill="#8c1831" stroke="#fec268" stroke-width="2"/>
            </g>
          </g>`,
};
