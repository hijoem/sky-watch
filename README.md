# Sky Watch <img src="assets/icon.svg" width="36" height="36" alt="Sky Watch icon">

[![OpenPets Marketplace](https://img.shields.io/badge/OpenPets-Marketplace-6d28d9)](https://openpets.dev/studio/plugins/curious-panda-8623.sky-watch) [![GitHub](https://img.shields.io/badge/GitHub-hijoem%2Fsky--watch-181717?logo=github&logoColor=white)](https://github.com/hijoem/sky-watch) [![License: MIT](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)

A weather-aware desk companion for [OpenPets](https://openpets.dev/). Sky Watch keeps your pet gently tuned to the sky outside: current conditions in the status bar, companion sky notes, today's outlook, and an optional morning umbrella nudge.

Built for the OpenPets Monthly Plugin Hackathon and targeting **OpenPets v4.1** (`manifestVersion: 3`, `sdkVersion: "3.0.0"`) with the companion-first, v5-ready API subset. Upgrading to v5 later is a 2-line manifest bump (`"sdkVersion": "4.0.0"`, `"minOpenPetsVersion": "5.0.0"`); see [OpenPets v4.1 compatibility notes](#openpets-v41-compatibility-notes) for the v4.1-specific workarounds.

## What it does

- **Status badge** — shows city, temperature, and sky condition (e.g. `Jakarta, Indonesia · 30°C · Drizzle`) with a warning tone for storms or freezing rain.
- **Pinned sky HUD (on by default)** — a compact host-rendered mini-HUD pinned under your pet with four bars: temperature, rain chance, humidity, and wind. It updates in place on each refresh, uses low priority so other pinned HUD plugins can take the single pinned slot, and can be turned off in settings.
- **Card layout** — weather and umbrella cards show the city as the header label above the details (errors use "Sky Watch" as the header).
- **Commands** (pet context menu → Sky Watch):
  - **What's the weather?** — current temperature, feels-like, wind, and humidity.
  - **Today's outlook** — high, low, and precipitation chance.
  - **Say a sky note** — your pet remarks on the current sky in its own voice.
  - **Show / Hide Sky Watch HUD** — pin or unpin the mini-HUD under your pet; the menu label flips between Show and Hide depending on current visibility.
  - **Set location…** — look up any city without editing settings.
- **Quiet by default** — weather refreshes in the background every 60 minutes by default (configurable 15–360 min), on startup, on settings changes, and whenever you run a weather command. Background refreshes update the status and HUD only. Automatic weather chatter and umbrella nudges are strictly opt-in in settings.
- **Respects your attention** — chatter has a 2-hour cooldown and only fires on a notable change (sky type, ≥5°C shift, or crossing the rain threshold). The umbrella nudge fires at most once per local day.

## Pinned sky HUD

The pinned sky HUD is a compact host-rendered HUD under your pet with four items, each showing a real value (0–100), a short label, an icon, and a tone:

- **Temperature** (`Temp 18°C`) — blue when ≤5 °C, amber otherwise, red at ≥32 °C.
- **Rain chance** (`Rain 10%`) — blue below the alert threshold, red at/above it.
- **Humidity** (`Humidity 62%`) — green.
- **Wind** (`Wind 12 km/h`) — slate, amber at ≥25 km/h, red at ≥40 km/h.

The HUD updates in place on every refresh, uses `priority: "low"`, and yields the single pinned slot to higher-priority pinned HUDs (such as System Resources). Hide it with the **Hide Sky Watch HUD** command (or the **Pinned sky HUD** setting); refreshes never re-pin it while hidden.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| Location (city) | `Jakarta` | City used for geocoding and forecast lookups |
| Pinned sky HUD | On | Compact weather bar HUD under the pet (yields to higher-priority pinned HUDs) |
| Refresh interval (minutes) | `60` | Background status refresh (15–360 min) |
| Temperature unit | Celsius | Celsius or Fahrenheit |
| Weather chatter (opt-in) | Off | Speak on notable weather changes |
| Morning umbrella nudge (opt-in) | Off | One sticky alert when rain is likely |
| Umbrella check time | `08:00` | Local time for the umbrella check |
| Rain alert threshold (%) | `60` | Precipitation chance needed for alerts |
| Soft chime with umbrella nudge | Off | Play a gentle chime with the alert |

## Screenshots

<p align="center">
  <img src="assets/1-whats-the-weather.png" alt="Sky Watch HUD screenshot" height="240">
  <img src="assets/2-say-a-sky-note.png" alt="Sky Watch note screenshot" height="240">
  <img src="assets/3-pinned-hud.png" alt="Sky Watch pinned HUD screenshot" height="240">
</p>

## Privacy & data

Sky Watch uses [Open-Meteo](https://open-meteo.com/) (`geocoding-api.open-meteo.com` and `api.open-meteo.com`) over GET requests only — no API key, no account, no telemetry. Your city name is sent only to resolve coordinates; coordinates are sent to fetch the forecast. The current snapshot, resolved coordinates, and nudge timestamps are stored locally through `ctx.storage`.

Permissions requested: `pet:speak`, `pet:pin`, `commands`, `schedule`, `storage`, `status`, `network`, `audio`. No `pet:reaction` or mood hijacking.

## Language support

Sky Watch ships translations for all standard OpenPets locales: `en`, `es-419`, `fr`, `ja`, `ko`, `pt-BR`, `zh-Hans`, `zh-Hant`. Every locale file defines the same keys and `{placeholders}` as `locales/en.json` (enforced by `test.js`). The host falls back to English if a locale file is missing or missing a key.

## Install from folder (OpenPets Desktop v4.1)

1. Download or clone this repo.
2. In OpenPets Desktop, open **Control Center → Plugins → Load a plugin folder** and select this directory.
3. Enable **Sky Watch** and customize your city in plugin settings.

## OpenPets v4.1 compatibility notes

This plugin is written against the companion-first API subset that works on both Desktop v4.1 and v5. A few v4.1 runtime validator rules are stricter than `https://openpets.dev/sdk/llms.txt` and are not caught by `npx @open-pets/cli plugin validate .`, so Sky Watch deliberately works around them:

- **No `cardIcon` in the manifest.** Desktop v4.1's `jsV3TopLevelFields` rejects it (`$.cardIcon unknown_field: Unknown field cardIcon`). The icon is still declared in `assets.icons.main`; `cardIcon` is optional on v5 and can be re-added when you bump the manifest.
- **Bubble/alerts use `indicator`, not body `icon`.** Desktop v4.1 throws `Plugin bubble body media cannot be combined with text or markdown. Use indicator for icon + message alerts.` when `icon` is passed alongside `text`. Both `ctx.ui.bubble` and `ctx.ui.alert` therefore pass `indicator: { icon: ctx.assets.icon("main"), label: <city> }` instead of a top-level `icon`.
- **Bubble, alert, and speech text is single-line and ≤140 chars.** Desktop v4.1's `validateSayMessage` applies to `ctx.ui.bubble`, `ctx.ui.alert`, and `ctx.pet.speak`, rejecting newlines, messages over 140 characters, and code/path-like strings. All companion text passes through `safeMessage()`, and `test.js` enforces the same rules on every message.
- **Daily times are normalized to `HH:mm`.** `ctx.schedule.daily` on v4.1 requires two-digit hours (`08:00`, not `8:00`), so the `umbrellaTime` setting is normalized in code before scheduling.
- **Pinned HUD is HUD-only and low priority.** Desktop v4.1 only allows `hud` on pinned bubbles (`pin: true`, `pet:pin` permission) and rejects combining a HUD with text, markdown, media, or an indicator. Each HUD item needs a 0–100 value, an icon, a short single-line label, and a host tone token; 1–4 items per HUD. Sky Watch pins four items with `priority: "low"`, so other pinned HUDs (such as System Resources) can take the single pinned slot, and updates the HUD in place through the bubble handle.

Always confirm v4.1 behavior by loading the folder in Desktop; CLI validation alone can pass a manifest that Desktop rejects.

## Development

```bash
npm install
node test.js                         # deterministic harness tests (no app needed)
npx @open-pets/cli plugin validate .  # manifest + asset validation
```

Tests use `@open-pets/plugin-sdk/testing` with mocked Open-Meteo responses and a fake clock, so they run offline and deterministically.

## License

MIT — see [LICENSE](LICENSE).
