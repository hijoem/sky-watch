import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createTestHarness } from "@open-pets/plugin-sdk/testing";
import {
  register,
  clampNumber,
  normalizeCity,
  formatTemp,
  describeWeather,
  localDayKey,
  buildGeocodeUrl,
  buildForecastUrl,
  parseForecast,
  safeMessage,
  hudMetrics,
  FORECAST_URL,
  GEOCODE_URL,
} from "./index.js";

const PERMISSIONS = [
  "pet:speak",
  "pet:pin",
  "commands",
  "schedule",
  "storage",
  "status",
  "network",
  "audio",
];

const LOCALES = {
  en: JSON.parse(await readFile(new URL("./locales/en.json", import.meta.url), "utf8")),
  "es-419": JSON.parse(await readFile(new URL("./locales/es-419.json", import.meta.url), "utf8")),
  fr: JSON.parse(await readFile(new URL("./locales/fr.json", import.meta.url), "utf8")),
  ja: JSON.parse(await readFile(new URL("./locales/ja.json", import.meta.url), "utf8")),
  ko: JSON.parse(await readFile(new URL("./locales/ko.json", import.meta.url), "utf8")),
  "pt-BR": JSON.parse(await readFile(new URL("./locales/pt-BR.json", import.meta.url), "utf8")),
  "zh-Hans": JSON.parse(await readFile(new URL("./locales/zh-Hans.json", import.meta.url), "utf8")),
  "zh-Hant": JSON.parse(await readFile(new URL("./locales/zh-Hant.json", import.meta.url), "utf8")),
};

const GEOCODE_LONDON = {
  results: [{ name: "London", country: "United Kingdom", latitude: 51.5072, longitude: -0.1276 }],
};
const GEOCODE_TOKYO = {
  results: [{ name: "Tokyo", country: "Japan", latitude: 35.6762, longitude: 139.6503 }],
};
const GEOCODE_PARIS = {
  results: [{ name: "Paris", country: "France", latitude: 48.8566, longitude: 2.3522 }],
};
const SUNNY = {
  current: {
    temperature_2m: 18,
    apparent_temperature: 17,
    relative_humidity_2m: 62,
    wind_speed_10m: 11,
    weather_code: 2,
  },
  daily: {
    time: ["2026-06-15", "2026-06-16"],
    weather_code: [2, 61],
    temperature_2m_max: [21, 16],
    temperature_2m_min: [12, 10],
    precipitation_probability_max: [10, 80],
  },
};
const RAINY = {
  current: {
    temperature_2m: 11,
    apparent_temperature: 9,
    relative_humidity_2m: 91,
    wind_speed_10m: 24,
    weather_code: 63,
  },
  daily: {
    time: ["2026-06-15", "2026-06-16"],
    weather_code: [63, 95],
    temperature_2m_max: [13, 12],
    temperature_2m_min: [8, 7],
    precipitation_probability_max: [85, 90],
  },
};

function mockWeather(h, geocode, forecast) {
  h.net.mock(GEOCODE_URL, { json: geocode });
  h.net.mock(FORECAST_URL, { json: forecast });
}

// Mirrors Desktop v4.1's validateSayMessage / validateStatus rules.
function assertHostMessageSafe(text, label) {
  assert.equal(typeof text, "string", label);
  assert.ok(text.length >= 1 && text.length <= 140, `${label} must be 1..140 chars (got ${text.length})`);
  assert.ok(!/[\r\n]/.test(text), `${label} must be single-line`);
  assert.ok(!/```|<script|function\s+\w+|=>|\b(class|import|export|const|let|var)\b/.test(text), `${label} looks like code`);
  assert.ok(!/https?:\/\/|www\.|\/[\w.-]+\/[\w./-]+|[A-Za-z]:\\/.test(text), `${label} looks path-like`);
  assert.ok(!/(api[_-]?key|secret|token|password|passwd|BEGIN [A-Z ]+PRIVATE KEY)/i.test(text), `${label} looks secret-like`);
}

function assertAllHostMessagesSafe(h) {
  for (const bubble of h.calls.bubbles) {
    if (bubble.spec.text !== undefined) assertHostMessageSafe(bubble.spec.text, "bubble");
    if (bubble.spec.indicator) {
      assert.ok(bubble.spec.indicator.label, "bubble indicator needs a header label");
      assertHostMessageSafe(bubble.spec.indicator.label, "bubble indicator label");
    }
    if (bubble.spec.hud !== undefined) {
      assert.equal(bubble.spec.pin, true, "HUD bubble must be pinned");
      assert.equal(bubble.spec.text, undefined, "HUD bubble cannot combine with text");
      assert.equal(bubble.spec.indicator, undefined, "HUD bubble cannot combine with an indicator");
      const items = bubble.spec.hud.items;
      assert.ok(Array.isArray(items) && items.length >= 1 && items.length <= 4, "HUD needs 1..4 items");
      for (const item of items) {
        assert.ok(Number.isFinite(item.value) && item.value >= 0 && item.value <= 100, "HUD value must be 0..100");
        assert.equal(Number.isInteger(item.value), true, "HUD value must be rounded");
        assert.ok(item.icon, "HUD item needs an icon");
        assertHostMessageSafe(item.label, "HUD item label");
        assert.ok(["amber", "blue", "green", "pink", "slate", "red"].includes(item.tone), "HUD tone must be a host token");
      }
    }
  }
  for (const alert of h.calls.alerts) {
    if (alert.spec.text !== undefined) assertHostMessageSafe(alert.spec.text, "alert");
  }
  for (const line of h.calls.speak) assertHostMessageSafe(line, "speech");
  for (const status of h.calls.status) assert.ok(status.text.length >= 1 && status.text.length <= 120, "status 1..120 chars");
}

// --- pure helper unit checks --------------------------------------------
assert.equal(clampNumber("999", 15, 360, 60), 360);
assert.equal(clampNumber("oops", 15, 360, 60), 60);
assert.equal(normalizeCity("  New\nYork  "), "New York");
assert.equal(normalizeCity("!!!", "London"), "London");
assert.equal(formatTemp(20, "c"), "20°C");
assert.equal(formatTemp(20, "f"), "68°F");
assert.equal(formatTemp(null, "c"), "—");
assert.equal(describeWeather(0).key, "clear");
assert.equal(describeWeather(63).key, "rain");
assert.equal(describeWeather(95).tone, "warning");
assert.equal(describeWeather(999).key, "unknown");
assert.equal(localDayKey(new Date(2026, 5, 15, 9, 0).getTime()), "2026-06-15");
assert.ok(buildGeocodeUrl("New York").includes("name=New%20York"));
assert.ok(buildForecastUrl(51.5, -0.1).includes("latitude=51.5"));
assert.equal(parseForecast({}, { city: "London", fetchedAt: 1 }), null);
assert.equal(parseForecast(SUNNY, { city: "London", fetchedAt: 1 }).precipProbability, 10);
assert.deepEqual(hudMetrics(parseForecast(SUNNY, { city: "London", fetchedAt: 1 })), {
  temp: 56,
  rain: 10,
  humidity: 62,
  wind: 18,
});
assert.deepEqual(hudMetrics(parseForecast(RAINY, { city: "London", fetchedAt: 1 })), {
  temp: 42,
  rain: 85,
  humidity: 91,
  wind: 40,
});
assert.deepEqual(hudMetrics({ temperatureC: -50, precipProbability: 250, humidity: -5, windKmh: 120 }), {
  temp: 0,
  rain: 100,
  humidity: 0,
  wind: 100,
});
assertHostMessageSafe(safeMessage("Line one\n\nLine two"), "safeMessage newline");
assertHostMessageSafe(safeMessage("x".repeat(300)), "safeMessage truncation");
assertHostMessageSafe(safeMessage("See https://example.com/path/to/file or => const x = 1"), "safeMessage sanitize");

// 1) Default settings: status updates quietly, commands render host bubbles,
//    and automatic chatter stays off (opt-in).
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60, autoChatter: false },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();

  assert.equal(h.calls.status.at(-1).text, "London, United Kingdom · 18°C · Partly cloudy");
  assert.equal(h.calls.bubbles.length, 1, "startup creates only the pinned sky HUD");
  assert.equal(h.calls.bubbles[0].spec.pin, true);
  assert.equal(h.calls.bubbles[0].spec.priority, "low");
  assert.ok(h.calls.bubbles[0].spec.hud, "the default bubble is the HUD, not a text bubble");
  assert.equal(h.calls.react.length, 0, "companion-first plugin must never hijack mood");

  await h.runCommand("weather-now");
  h.expectBubble({
    textMatch: /18°C/,
    indicator: { icon: { kind: "icon", name: "main" }, label: "London, United Kingdom" },
  });
  await h.runCommand("forecast-today");
  h.expectBubble({ textMatch: /high 21°C, low 12°C/ });
  await h.runCommand("sky-note");
  h.expectSpoke(/Partly cloudy/);
  assert.equal(h.calls.bubbles.length, 4, "HUD + weather + forecast + spoken sky note");

  await h.clock.advance("60m");
  assert.equal(h.calls.bubbles.length, 4, "refresh updates the HUD in place and adds no text bubbles with chatter off");
  assert.equal(h.calls.bubbles[0].updates.length, 3, "HUD refreshed after each fetch");
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 2) set-location resolves a new city, updates status, and caches coordinates.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60, temperatureUnit: "f" },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();

  const geocodesBefore = h.calls.netCalls.filter((c) => c.url.startsWith(GEOCODE_URL)).length;
  h.net.mock(GEOCODE_URL, { json: GEOCODE_TOKYO });
  await h.runCommand("set-location", { city: "Tokyo" });

  h.expectStored("location", (v) => v?.displayName === "Tokyo, Japan");
  h.expectSpoke(/Tokyo, Japan/);
  assert.ok(h.calls.status.at(-1).text.includes("64°F"), "Fahrenheit setting should apply");
  assert.equal(
    h.calls.netCalls.filter((c) => c.url.startsWith(GEOCODE_URL)).length,
    geocodesBefore + 1,
  );
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 3) Opt-in weather chatter speaks on a notable change, then respects cooldown.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60, autoChatter: true, rainThreshold: 60 },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();
  assert.equal(h.calls.bubbles.filter((b) => !b.spec.hud).length, 0);

  h.net.mock(FORECAST_URL, { json: RAINY });
  await h.clock.advance("60m");
  h.expectSpoke(/Rain is moving in/);
  assert.equal(h.calls.status.at(-1).tone, "info");

  const spokeCount = h.calls.speak.length;
  await h.clock.advance("60m");
  assert.equal(h.calls.speak.length, spokeCount, "chatter must respect the 2-hour cooldown");
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 4) Opt-in umbrella nudge: one sticky alert with sound at the chosen time.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: {
      city: "London",
      refreshMinutes: 60,
      umbrellaNudges: true,
      umbrellaTime: "07:45",
      rainThreshold: 60,
      soundEnabled: true,
    },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 7, 30).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, RAINY);
  await h.start();
  await h.clock.advance("20m");

  assert.equal(h.calls.alerts.length, 1);
  assert.match(h.calls.alerts[0].spec.text, /85%/);
  assert.equal(h.calls.alerts[0].spec.indicator.label, "London, United Kingdom");
  assert.ok(h.calls.sounds.some((s) => s.sound === "chime"));
  h.expectStored("lastUmbrellaDate", (v) => typeof v === "string" && v.length === 10);

  await h.clock.advance("2h");
  assert.equal(h.calls.alerts.length, 1, "umbrella nudge must not repeat the same day");
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 5) Graceful degradation when the weather service is unreachable.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60 },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();
  h.net.mock(FORECAST_URL, { status: 503, text: "unavailable" });

  await h.runCommand("weather-now");
  h.expectBubble({
    textMatch: /weather service/,
    indicator: { icon: { kind: "icon", name: "main" }, label: "Sky Watch" },
  });
  assert.equal(h.calls.status.at(-1).text, "London, United Kingdom · 18°C · Partly cloudy", "cached status is preserved");
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 6) Config changes re-resolve location and reschedule without leaking handlers.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60, umbrellaNudges: false },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();
  assert.equal(h.calls.schedules.has("umbrella-check"), false);

  h.net.mock(GEOCODE_URL, { json: GEOCODE_TOKYO });
  await h.setConfig({ city: "Tokyo", refreshMinutes: 30, umbrellaNudges: true, umbrellaTime: "08:00" });

  assert.equal(h.calls.schedules.get("sky-refresh")?.intervalMs, 30 * 60_000);
  assert.equal(h.calls.schedules.has("umbrella-check"), true);
  assert.ok(h.calls.status.at(-1).text.includes("Tokyo, Japan"));
  assert.equal(h.calls.schedules.size, 2);
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
  assert.equal(h.calls.schedules.size, 0);
}

// 7) Long place names and opt-in chatter still obey v4.1 message limits.
{
  const longCity = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60, autoChatter: true },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();

  h.net.mock(GEOCODE_URL, {
    json: { results: [{ name: longCity, country: "Wales", latitude: 53.225, longitude: -4.17 }] },
  });
  await h.runCommand("set-location", { city: longCity });
  await h.runCommand("weather-now");
  await h.runCommand("forecast-today");

  h.net.mock(FORECAST_URL, { json: RAINY });
  await h.clock.advance("60m");
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 8) Changing the city in Settings clears a manual Set location override.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60 },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();

  // Manual override to Tokyo.
  h.net.mock(GEOCODE_URL, { json: GEOCODE_TOKYO });
  await h.runCommand("set-location", { city: "Tokyo" });
  assert.equal(h.calls.storage.get("locationOverride"), "Tokyo");
  assert.ok(h.calls.status.at(-1).text.includes("Tokyo, Japan"));

  // An unrelated setting change keeps the manual override active.
  await h.setConfig({ city: "London", refreshMinutes: 45, autoChatter: true });
  assert.equal(h.calls.storage.get("locationOverride"), "Tokyo", "non-city setting changes keep the manual location");
  assert.ok(h.calls.status.at(-1).text.includes("Tokyo, Japan"));

  // Changing the city in Settings wins over the manual override.
  h.net.mock(GEOCODE_URL, { json: GEOCODE_PARIS });
  await h.setConfig({ city: "Paris", refreshMinutes: 45, autoChatter: true });
  assert.equal(h.calls.storage.has("locationOverride"), false, "Settings city change must clear locationOverride");
  h.expectStored("location", (v) => v?.displayName === "Paris, France");
  assert.ok(h.calls.status.at(-1).text.includes("Paris, France"));
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 9) Pinned mini-HUD: on by default, updates in place, toggleable in settings, released on stop.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60 },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();

  assert.equal(h.calls.bubbles.length, 1, "sky HUD is enabled by default");
  const hudBubble = h.calls.bubbles[0];
  assert.equal(hudBubble.spec.pin, true);
  assert.equal(hudBubble.spec.priority, "low");
  assert.equal(hudBubble.spec.text, undefined);
  assert.equal(hudBubble.spec.indicator, undefined);
  assert.deepEqual(hudBubble.spec.hud.items.map((i) => i.value), [56, 10, 62, 18]);
  assert.deepEqual(hudBubble.spec.hud.items.map((i) => i.label), [
    "Temp 18°C",
    "Rain 10%",
    "Humidity 62%",
    "Wind 11 km/h",
  ]);
  assert.deepEqual(hudBubble.spec.hud.items.map((i) => i.tone), ["amber", "blue", "green", "slate"]);
  assert.deepEqual(hudBubble.spec.hud.items.map((i) => i.icon), [
    { kind: "icon", name: "temp" },
    { kind: "icon", name: "rain" },
    { kind: "icon", name: "humidity" },
    { kind: "icon", name: "wind" },
  ]);

  // A refresh updates the pinned HUD in place (no extra pinned bubbles).
  h.net.mock(FORECAST_URL, { json: RAINY });
  await h.clock.advance("60m");
  assert.equal(h.calls.bubbles.length, 1, "HUD updates in place instead of re-pinning");
  assert.equal(hudBubble.updates.length, 1);
  assert.deepEqual(hudBubble.spec.hud.items.map((i) => i.value), [42, 85, 91, 40]);
  assert.deepEqual(hudBubble.spec.hud.items.map((i) => i.tone), ["amber", "red", "green", "slate"]);

  // Turning the setting off dismisses the pinned HUD.
  await h.setConfig({ city: "London", refreshMinutes: 60, skyHud: false });
  assert.equal(hudBubble.dismissed, true, "skyHud off dismisses the pinned HUD");
  assert.equal(h.calls.bubbles.length, 1, "no HUD is pinned while the setting is off");

  // Turning it back on re-pins with the latest snapshot.
  await h.setConfig({ city: "London", refreshMinutes: 60, skyHud: true });
  assert.equal(h.calls.bubbles.length, 2, "skyHud on re-pins the HUD");
  const hud2 = h.calls.bubbles[1];
  assert.equal(hud2.spec.pin, true);
  assert.equal(hud2.dismissed, false);
  assert.deepEqual(hud2.spec.hud.items.map((i) => i.value), [42, 85, 91, 40]);

  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
  assert.equal(hud2.dismissed, true, "stopping the plugin releases the pinned HUD");
}

// 10) Fahrenheit setting flows into the HUD temperature label.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60, temperatureUnit: "f" },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();
  assert.equal(h.calls.bubbles.length, 1);
  assert.equal(h.calls.bubbles[0].spec.hud.items[0].label, "Temp 64°F");
  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// 13) Pet menu HUD toggle: Hide while visible, Show while hidden; Settings changes still win.
{
  const h = createTestHarness(register, {
    permissions: PERMISSIONS,
    config: { city: "London", refreshMinutes: 60 },
    locales: LOCALES,
    nowMs: new Date(2026, 5, 15, 9, 0).getTime(),
  });
  mockWeather(h, GEOCODE_LONDON, SUNNY);
  await h.start();

  const toggles = () => ["show", "hide"].filter((id) => h.calls.commands.has(id));
  assert.deepEqual(toggles(), ["hide"], "visible HUD offers only Hide in the command menu");
  assert.equal(h.calls.commands.get("hide").meta.title, "$t:command.hide.title");
  assert.equal(h.calls.commands.get("hide").meta.description, "$t:command.hide.description");
  assert.deepEqual(h.calls.commands.get("hide").meta.icon, { kind: "icon", name: "main" });
  assert.equal(h.calls.commands.get("hide").meta.priority, 10, "HUD toggle stays at the top of the menu");
  assert.equal(LOCALES.en["command.hide.title"], "Hide Sky Watch HUD");
  assert.equal(LOCALES.en["command.show.title"], "Show Sky Watch HUD");
  assert.equal(LOCALES.en["command.hide.description"], "Hide the sky weather HUD under your pet.");
  assert.equal(LOCALES.en["command.show.description"], "Show the sky weather HUD under your pet.");

  const hudBubble = h.calls.bubbles[0];
  await h.runCommand("hide");
  assert.deepEqual(toggles(), ["show"], "hidden HUD offers only Show in the command menu");
  assert.equal(h.calls.commands.get("show").meta.title, "$t:command.show.title");
  assert.equal(h.calls.commands.get("show").meta.priority, 10, "Show keeps the same top priority after toggling");
  assert.equal(hudBubble.dismissed, true, "Hide dismisses the pinned HUD");
  assert.equal(h.calls.storage.get("hudVisible"), false, "Hide is persisted for the next start");
  assert.equal(h.calls.status.at(-1).text, "London, United Kingdom · 18°C · Partly cloudy", "Hide keeps the status badge");

  // A background refresh while hidden does not re-pin the HUD.
  await h.clock.advance("60m");
  assert.equal(h.calls.bubbles.length, 1, "hidden HUD stays hidden across refreshes");

  await h.runCommand("show");
  assert.deepEqual(toggles(), ["hide"], "visible HUD offers Hide again");
  assert.equal(h.calls.storage.get("hudVisible"), true, "Show is persisted for the next start");
  assert.equal(h.calls.bubbles.length, 2, "Show re-pins the HUD");
  const hud2 = h.calls.bubbles[1];
  assert.equal(hud2.spec.pin, true);
  assert.equal(hud2.spec.priority, "low");
  assert.deepEqual(hud2.spec.hud.items.map((i) => i.value), [56, 10, 62, 18]);

  // A Settings change toggles visibility and swaps the command back.
  await h.setConfig({ city: "London", refreshMinutes: 60, skyHud: false });
  assert.deepEqual(toggles(), ["show"], "Settings off swaps the command to Show");
  assert.equal(hud2.dismissed, true, "Settings off dismisses the HUD");
  await h.setConfig({ city: "London", refreshMinutes: 60, skyHud: true });
  assert.deepEqual(toggles(), ["hide"], "Settings on swaps the command to Hide");
  assert.equal(h.calls.bubbles.length, 3, "Settings on re-pins the HUD");

  assertAllHostMessagesSafe(h);
  h.expectNoErrors();
  await h.stop();
}

// Translation parity: every locale file must define every key English defines
// with the same {placeholders}.
{
  const enKeys = Object.keys(LOCALES.en).sort();
  const placeholders = (text) => [...String(text).matchAll(/\{[a-zA-Z]+\}/g)].map((m) => m[0]).sort();
  for (const [locale, catalog] of Object.entries(LOCALES)) {
    const keys = Object.keys(catalog).sort();
    assert.deepEqual(keys, enKeys, `${locale} locale keys match en`);
    for (const key of enKeys) {
      assert.deepEqual(
        placeholders(catalog[key]),
        placeholders(LOCALES.en[key]),
        `${locale} ${key} keeps the same placeholders as en`,
      );
    }
  }
  assert.equal(
    LOCALES.fr["command.show.title"],
    "Afficher le HUD Sky Watch",
    "fr translation present"
  );
  assert.equal(
    LOCALES.ja["command.hide.title"],
    "Sky Watch HUD を隠す",
    "ja translation present"
  );
}

console.log("Sky Watch tests passed.");
