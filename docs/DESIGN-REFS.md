# Studio redesign: reference measurements (2026-11-30)

Measured live with Playwright (1440x900) on the user's two references. We copy layout, mood, timing and type feel in our own code; no logos, text, images or paid fonts from them. Approval page: https://claude.ai/artifact/JpXN6BGDEt8XuT2iwSXC9V

## arcmarumo.com (loading screen + details)
- Root: `--bg #111`, `--light #fcf8ef`, text `#f6f5ee`, greys `#e4dfd9` / `#b2aeab`, label `#ffffffbf`, brand red `#ff3131`, `--edge 40px`, body `clamp(13px, .926vw, 18px)`.
- Fonts: `display` (serif), `neueMontreal` (sans), `mono` 500 uppercase ~13.75px, letter-spacing -0.48px; `bit` (pixel) 700 16px uppercase.
- Loader (`.vhs-loader`, role=status, aria-label "Loading, 54%"): label "Loading" bottom-left, count 0-100 bottom-right, bar = fine ticks filling to `--loaded` over a dashed line. Whole viewport framed by a rounded CRT bezel with a glass reflection.
- Motion: `.vhs-crt::before` + `.vhs-crt-lines` crt-flicker 0.12s steps(2) infinite (opacity .94 at 50%); `.vhs-crt-roll` crt-roll 7s linear infinite (translateY 128cqh); `.grain-layer` grain-shift 0.9s step-end infinite (8 translate jumps of 2-7%); `.media-loading::before` media-tracking 2.4s linear; `.swap-i` swap-in 0.8s cubic-bezier(.16,1,.3,1) (from translateY 100%, opacity 0); `.swap-out` 0.42s cubic-bezier(.7,0,.84,0); ticker `nw-ticker` 45s linear (translate -50%); page change = view-transition with channel-snow (SVG fractalNoise) 0.15s x6 + channel-in/out 0.9s glitch (sepia/hue-rotate/contrast filters, band masks, skew). `html.lite` turns flicker/roll/grain off.
- Layout: header HOME · 00:00:00 timecode · logo + "Year 2026" · PROFILE / NEWS WATCH / CONTACT; centred tilted VHS-case carousel (←/→/Enter); footer local time "17:34 SAST", "B&W [OFF]", "SOURCE: MACBOOK 13"".

## flowai.studio (dark/neon look, generator card)
- Body #000; surfaces #0b0b0d / #0e0e10 / #121317 / #282828; accent neon #74ff52; yellow #f2cf67 / #ffe000; dark text on light buttons #121317.
- Type: display 80px/500, letter-spacing -2.8px (-0.035em); logo 22px/500 -0.66px; nav 15px white 70%; buttons 13-14px/500-600; tabs 11px/500 (active #f2f2f2, idle #777); counters 10px white 35%; badges 9px neon.
- Generator card: tabs (Text to video / Image to video / First & last frame), image slot, prompt with char counter "109/1000", row of dropdown pills (model, "16:9 | 4s | 720p"), white pill CTA "Free Generate (5) →", "Local generation history" accordion. Behind: dimmed poster marquee (flow-marquee), cta-pulse-glow, shimmer-sweep, flow-reveal, flow-scale-in, flow-drift-y.
