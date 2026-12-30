# Sky Watch

A weather-aware desk companion for [OpenPets](https://openpets.dev/). Sky Watch keeps your pet gently tuned to the sky outside: current conditions in the status bar, companion sky notes, today's outlook, and an optional morning umbrella nudge.

Built for the OpenPets Monthly Plugin Hackathon and targeting **OpenPets v4.1** (`manifestVersion: 3`, `sdkVersion: "3.0.0"`) with the companion-first, v5-ready API subset. Upgrading to v5 later is a 2-line manifest bump (`"sdkVersion": "4.0.0"`, `"minOpenPetsVersion": "5.0.0"`); see [OpenPets v4.1 compatibility notes](#openpets-v41-compatibility-notes) for the v4.1-specific workarounds.

## What it does

- **Status badge** — shows city, temperature, and sky condition (e.g. `Jakarta, Indonesia · 30°C · Drizzle`) with a warning tone for storms or freezing rain.
- **Card layout** — weather and umbrella cards show the city as the header label above the details (errors use "Sky Watch" as the header).
- **Commands** (pet context menu → Sky Watch):
  - **What's the weather?** — current temperature, feels-like, wind, and humidity.
  - **Today's outlook** — high, low, and precipitation chance.
  - **Say a sky note** — your pet remarks on the current sky in its own voice.
  - **Set location…** — look up any city without editing settings.
- **Quiet by default** — background refreshes update the status only. Automatic weather chatter and umbrella nudges are strictly opt-in in settings.
- **Respects your attention** — chatter has a 2-hour cooldown and only fires on a notable change (sky type, ≥5°C shift, or crossing the rain threshold). The umbrella nudge fires at most once per local day.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| Location (city) | `Jakarta` | City used for geocoding and forecast lookups |
| Refresh interval (minutes) | `60` | Background status refresh (15–360 min) |
| Temperature unit | Celsius | Celsius or Fahrenheit |
| Weather chatter (opt-in) | Off | Speak on notable weather changes |
| Morning umbrella nudge (opt-in) | Off | One sticky alert when rain is likely |
| Umbrella check time | `08:00` | Local time for the umbrella check |
| Rain alert threshold (%) | `60` | Precipitation chance needed for alerts |
| Soft chime with umbrella nudge | Off | Play a gentle chime with the alert |

## Privacy & data

Sky Watch uses [Open-Meteo](https://open-meteo.com/) (`geocoding-api.open-meteo.com` and `api.open-meteo.com`) over GET requests only — no API key, no account, no telemetry. Your city name is sent only to resolve coordinates; coordinates are sent to fetch the forecast. The current snapshot, resolved coordinates, and nudge timestamps are stored locally through `ctx.storage`.

Permissions requested: `pet:speak`, `commands`, `schedule`, `storage`, `status`, `network`, `audio`. No `pet:reaction` or mood hijacking.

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
