# Publishing + analytics loop (ROADMAP-V2 B2.10)

Free: YouTube Data API v3 (upload, ~1,600 of the 10,000 daily quota units per video) and YouTube Analytics API (retention). Your own Google account and OAuth client; nothing paid.

## One-time setup (about 10 minutes)

1. Open https://console.cloud.google.com/ and create a project (e.g. `mascot-engine`).
2. **APIs & Services > Library**: enable **YouTube Data API v3** and **YouTube Analytics API**.
3. **APIs & Services > OAuth consent screen** (Google Auth Platform): user type **External**, app name anything, your email as support + developer contact. Leave publishing status on **Testing**.
4. In the consent screen's **Audience / Test users**, add the Google account that owns the YouTube channel.
5. **Credentials > Create credentials > OAuth client ID**, application type **Desktop app**. Copy the client ID and secret.
6. In the repo's `.env` (gitignored):
   ```
   YT_CLIENT_ID=....apps.googleusercontent.com
   YT_CLIENT_SECRET=...
   ```
7. `npm run yt:auth` prints a Google URL. Open it, pick the channel's account, allow (the "Google hasn't verified this app" warning is expected in Testing: Continue). The token is saved to `data/yt-token.json` (gitignored, mode 600).

Scopes: `youtube.upload` and `yt-analytics.readonly` only (cannot delete or edit other videos).
In Testing mode Google expires the refresh token after 7 days: run `npm run yt:auth` again when a command says the token is invalid.
API uploads from an unverified ("Testing") project may be locked private by YouTube until the project passes Google's audit; uploading private and publishing in Studio always works.

## Upload

```
npm run yt:upload -- <id>                                   # private (default)
npm run yt:upload -- <id> --privacy unlisted
npm run yt:upload -- <id> --privacy public --at 2026-12-05T17:00:00Z   # scheduled: private now, public at that time
```

Refuses unless: the engine `qa` gate (`build/gates.json`) is ok and fresh (a forced gate is not enough), the final render and the publish pack (`npm run publish-pack -- <id>`) exist, the episode has no `publish.json` videoId yet. Anything but private needs an explicit `--privacy`; `--at` needs `--privacy public`.
Uses title[0], description, tags and category from `build/publish.json`, marks the video as altered/synthetic content, sets `build/thumbnail.png` (needs a verified channel; a failure is only a warning), and writes `episodes/<id>/publish.json` with the videoId.

## Analytics

`npm run yt:analytics` reads every episode with a `publish.json` videoId and stores views, average % viewed, average view duration and the audience retention curve (`elapsedVideoTimeRatio` -> `audienceWatchRatio`, 101 points in %) into `data/retention.json`, the same store `npm run analytics -- import <csv>` fills. So the director weighting (`retentionWeights`) and `npm run analytics -- summary` use it. Analytics lag YouTube by 2-3 days.

## Hook loop

`workedFormulas(root, channel)` (src/hooks/hookLab.ts) ranks the hook formulas of the channel's episodes (from `script-score.json` / `lines.json` punch) by retention right after the hook scene; pass it as `worked` to `hookVariants` and the top 3 go into the hook lab prompt. Needs `build/decisions.json` for the hook's end time.
