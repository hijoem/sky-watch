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
  FORECAST_URL,
  GEOCODE_URL,
} from "./index.js";

const PERMISSIONS = [
  "pet:speak",
  "commands",
  "schedule",
  "storage",
  "status",
  "network",
  "audio",
];

const LOCALES = {
  en: JSON.parse(await readFile(new URL("./locales/en.json", import.meta.url), "utf8")),
};

const GEOCODE_LONDON = {
  results: [{ name: "London", country: "United Kingdom", latitude: 51.5072, longitude: -0.1276 }],
};
const GEOCODE_TOKYO = {
  results: [{ name: "Tokyo", country: "Japan", latitude: 35.6762, longitude: 139.6503 }],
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
  assert.equal(h.calls.bubbles.length, 0, "startup should not spam bubbles");
  assert.equal(h.calls.react.length, 0, "companion-first plugin must never hijack mood");

  await h.runCommand("weather-now");
  h.expectBubble({ textMatch: /18°C/, indicator: { icon: { kind: "icon", name: "main" } } });
  await h.runCommand("forecast-today");
  h.expectBubble({ textMatch: /high 21°C, low 12°C/ });
  await h.runCommand("sky-note");
  h.expectSpoke(/Partly cloudy/);

  await h.clock.advance("60m");
  assert.equal(h.calls.bubbles.length, 3, "refresh should stay quiet with chatter off");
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
  assert.equal(h.calls.bubbles.length, 0);

  h.net.mock(FORECAST_URL, { json: RAINY });
  await h.clock.advance("60m");
  h.expectSpoke(/Rain is moving in/);
  assert.equal(h.calls.status.at(-1).tone, "info");

  const spokeCount = h.calls.speak.length;
  await h.clock.advance("60m");
  assert.equal(h.calls.speak.length, spokeCount, "chatter must respect the 2-hour cooldown");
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
  assert.ok(h.calls.sounds.some((s) => s.sound === "chime"));
  h.expectStored("lastUmbrellaDate", (v) => typeof v === "string" && v.length === 10);

  await h.clock.advance("2h");
  assert.equal(h.calls.alerts.length, 1, "umbrella nudge must not repeat the same day");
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
  h.expectBubble({ textMatch: /weather service/ });
  assert.equal(h.calls.status.at(-1).text, "London, United Kingdom · 18°C · Partly cloudy", "cached status is preserved");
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
  h.expectNoErrors();
  await h.stop();
  assert.equal(h.calls.schedules.size, 0);
}

console.log("Sky Watch tests passed.");
