---
name: Mascot Engine Studio
description: A VHS production deck for making AI Shorts. Near-black screen, off-white type, one neon "live" accent, a CRT start screen and film grain; copied in feel from the user's two references (arcmarumo.com, flowai.studio), built in our own code.
colors:
  bg: "#0b0b0d"
  bg-2: "#111114"
  bg-3: "#19191d"
  panel: "#0e0e10"
  text: "#f6f5ee"
  text-2: "#cfccc4"
  muted: "#949189"
  line: "#222226"
  line-2: "#2e2e33"
  accent-neon: "#74ff52"
  cta: "#f6f5ee"
  on-cta: "#121317"
  warn-mustard: "#f2cf67"
  error-red: "#ff5040"
typography:
  display:
    fontFamily: "Instrument Serif, Georgia, serif"
    fontSize: "44px (hero clamp 44-80px)"
    fontWeight: 400
    lineHeight: 1.02
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Inter Tight, Inter, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "IBM Plex Mono, ui-monospace, monospace"
    fontSize: "11.5-13px"
    fontWeight: 500
    textTransform: uppercase
    letterSpacing: "-0.02em"
  badge:
    fontFamily: "Silkscreen, monospace"
    fontWeight: 700
spacing: {s1: 4px, s2: 8px, s3: 12px, s4: 16px, s5: 24px, s6: 32px, s7: 48px}
radius: {r1: 6px, r2: 10px, r3: 14px, pill: 999px}
---

# Mascot Engine Studio: the VHS deck

Source of truth for tokens: `studio/web/src/styles.css` (`:root`, dark by default; `[data-theme='light']` is the "paper" variant). Reference measurements: `docs/DESIGN-REFS.md`. Approved page map and wireframes: https://claude.ai/artifact/JpXN6BGDEt8XuT2iwSXC9V (user, 2026-11-30: "apply all of it").

## North star
A tape deck, not a SaaS dashboard. The screen is dark glass, labels read like a deck's LED text (uppercase mono), titles are a quiet serif, and the only colour that shouts is the neon that means "live / done / go".

## Page map (4 places, no side rail)
- **Make**: Start (home), New video, Ideas, Clips.
- **Tapes**: Library, Pipeline, Queue; an episode ("Deck") opens from here.
- **Channels**: Channels, Calendar, Analytics.
- **Settings** sits in the ≡ Studio menu with the light/dark switch.
Top bar: ≡ Studio menu · live timecode (red REC dot while a job or draft runs) · Make / Tapes / Channels · channel picker · search ⌘K · New video · Jobs chip. Under it, a tab row with the current place's pages (`Rail.tsx` PLACES).

## Rules
- **One neon.** `--accent` (#74ff52) only for live, done, focus and progress. Primary actions are the off-white pill (`--cta`), like the references' CTAs.
- **Labels are mono.** Field labels, tabs, chips, status pills and section heads: IBM Plex Mono 500, uppercase, -0.02em.
- **Titles are serif.** Page h1 is Instrument Serif 400, 44px; body stays Inter Tight.
- **Pills and hairlines.** Buttons, segmented controls and nav are pills; panels use 1px lines, no drop shadows; the top bar ends on a dashed rule.
- **State colours.** Neon = done/ok, mustard = out of date/warning, red = failed/REC. Nothing else.
- **Tabular numbers** for timecode, durations, counts, percent.

## Motion (timings from arcmarumo)
- Start screen: full-screen CRT bezel, scanlines, a band rolling every 7 s, flicker 0.12 s steps(2), "LOADING" + count 0-100 over a dashed line filling with 1px ticks; fades out 0.42 s ease-in once data is in.
- Film grain overlay: fractal noise at 6% (3.5% light), jumping every 0.9 s step-end.
- Page swap-in: 0.8 s cubic-bezier(.16,1,.3,1) from 14px below. Menus 0.42 s.
- `prefers-reduced-motion`: every animation and transition off (global rule); the loader keeps only its counter.

## Don't
- No blue links, underlined body links, drop-shadow cards or gradients on UI chrome.
- No logos, names, text or images from the reference sites; no paid fonts (Neue Montreal → Inter Tight).
- No second accent hue; no text under 11px.
