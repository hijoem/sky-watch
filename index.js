/// <reference types="@open-pets/plugin-sdk" />
//
// Sky Watch — a weather-aware desk companion.
// Uses only the companion-first, v5-ready surface: ctx.ui.bubble, ctx.ui.alert,
// ctx.pet.speak, ctx.commands, ctx.schedule, ctx.storage, ctx.status, ctx.net,
// and ctx.audio (via alert sound). No mood/reaction hijacking.

export const DEFAULT_CITY = "Jakarta";
export const DEFAULT_LATITUDE = 51.5072;
export const DEFAULT_LONGITUDE = -0.1276;
export const CHATTER_COOLDOWN_MS = 2 * 60 * 60 * 1000;
export const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
export const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
export const MAX_MESSAGE_CHARS = 140;

class SkyWatchError extends Error {
  constructor(key, vars) {
    super(key);
    this.name = "SkyWatchError";
    this.key = key;
    this.vars = vars;
  }
}

export function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function normalizeCity(value, fallback = DEFAULT_CITY) {
  const text =
    typeof value === "string"
      ? value.replace(/[\r\n\t]+/g, " ").replace(/[^\p{L}\p{N}\s'.,-]/gu, "").replace(/\s+/g, " ").trim()
      : "";
  return (text || fallback).slice(0, 80).trim();
}

/**
 * Desktop v4.1's validateSayMessage rejects newlines, >140 chars, code-like
 * tokens, and path-like strings for every bubble/alert/speech. Keep all
 * companion text within that contract.
 */
export function safeMessage(text) {
  let message = String(text ?? "")
    .replace(/https?:\/\/\S+|www\.\S+|[A-Za-z]:\\\S+|\/[\w.-]+\/[\w./-]+/g, " ")
    .replace(/```|<script|function\s+\w+|=>|\b(class|import|export|const|let|var)\b|api[_-]?key|secret|token|password/gi, " ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (message.length <= MAX_MESSAGE_CHARS) return message;
  const cut = message.slice(0, MAX_MESSAGE_CHARS - 1);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary > 80 ? cut.slice(0, boundary) : cut).trimEnd()}…`;
}

export function formatTemp(celsius, unit = "c") {
  if (typeof celsius !== "number" || !Number.isFinite(celsius)) return "—";
  const value = unit === "f" ? celsius * 9 / 5 + 32 : celsius;
  return `${Math.round(value)}°${unit === "f" ? "F" : "C"}`;
}

/** Map WMO weather codes to a localized sky key and status tone. */
export function describeWeather(code) {
  const c = Number(code);
  if (!Number.isFinite(c) || c < 0 || c > 99) return { key: "unknown", tone: "info" };
  if (c === 0) return { key: "clear", tone: "info" };
  if (c === 1) return { key: "mostlyClear", tone: "info" };
  if (c === 2) return { key: "partlyCloudy", tone: "info" };
  if (c === 3) return { key: "overcast", tone: "info" };
  if (c === 45 || c === 48) return { key: "fog", tone: "info" };
  if (c === 51 || c === 53 || c === 55) return { key: "drizzle", tone: "info" };
  if (c === 56 || c === 57) return { key: "freezingDrizzle", tone: "warning" };
  if (c === 61 || c === 63 || c === 65) return { key: "rain", tone: "info" };
  if (c === 66 || c === 67) return { key: "freezingRain", tone: "warning" };
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { key: "snow", tone: "info" };
  if (c >= 80 && c <= 82) return { key: "showers", tone: "info" };
  if (c >= 95) return { key: "storm", tone: "warning" };
  return { key: "unknown", tone: "info" };
}

export function localDayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function buildGeocodeUrl(city) {
  return `${GEOCODE_URL}?name=${encodeURIComponent(city)}&count=1&language=en&format=json`;
}

export function buildForecastUrl(latitude, longitude) {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: "2",
  });
  return `${FORECAST_URL}?${params.toString()}`;
}

function numeric(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Pure parser so deterministic tests can exercise real payload shapes. */
export function parseForecast(payload, { city, fetchedAt }) {
  const current = payload?.current;
  if (!current || typeof current.temperature_2m !== "number") return null;
  const daily = payload?.daily ?? {};
  return {
    city,
    fetchedAt,
    temperatureC: current.temperature_2m,
    feelsLikeC: numeric(current.apparent_temperature, current.temperature_2m),
    humidity: numeric(current.relative_humidity_2m, 0),
    windKmh: numeric(current.wind_speed_10m, 0),
    weatherCode: numeric(current.weather_code, 0),
    highC: numeric(daily.temperature_2m_max?.[0], null),
    lowC: numeric(daily.temperature_2m_min?.[0], null),
    precipProbability: numeric(daily.precipitation_probability_max?.[0], 0),
    dayKey: typeof daily.time?.[0] === "string" ? daily.time[0] : localDayKey(fetchedAt),
  };
}

/** Mini-HUD bars are 0–100 only; map real measurements onto honest ranges. */
export function hudMetrics(snapshot) {
  const clamp = (value) => Math.max(0, Math.min(100, Math.round(value)));
  const tempC = numeric(snapshot?.temperatureC, 0);
  return {
    // -10°C..40°C spans the bar; the label always shows the real temperature.
    temp: clamp(((tempC + 10) / 50) * 100),
    rain: clamp(numeric(snapshot?.precipProbability, 0)),
    humidity: clamp(numeric(snapshot?.humidity, 0)),
    // 0..60 km/h spans the wind bar; the label always shows the real speed.
    wind: clamp((numeric(snapshot?.windKmh, 0) / 60) * 100),
  };
}

export function buildHudItems(ctx, snapshot, cfg) {
  const metrics = hudMetrics(snapshot);
  const tempC = numeric(snapshot.temperatureC, 0);
  const rain = Math.round(numeric(snapshot.precipProbability, 0));
  const humidity = Math.round(numeric(snapshot.humidity, 0));
  const wind = Math.round(numeric(snapshot.windKmh, 0));
  return [
    {
      icon: ctx.assets.icon("temp"),
      value: metrics.temp,
      label: safeMessage(ctx.t("hud.temp", { temp: formatTemp(tempC, cfg.unit) })),
      tone: tempC <= 5 ? "blue" : tempC >= 32 ? "red" : "amber",
    },
    {
      icon: ctx.assets.icon("rain"),
      value: metrics.rain,
      label: safeMessage(ctx.t("hud.rain", { chance: rain })),
      tone: rain >= cfg.rainThreshold ? "red" : "blue",
    },
    {
      icon: ctx.assets.icon("humidity"),
      value: metrics.humidity,
      label: safeMessage(ctx.t("hud.humidity", { humidity })),
      tone: "green",
    },
    {
      icon: ctx.assets.icon("wind"),
      value: metrics.wind,
      label: safeMessage(ctx.t("hud.wind", { wind })),
      tone: wind >= 40 ? "red" : wind >= 25 ? "amber" : "slate",
    },
  ];
}

function createHudController(ctx, initialVisible = true) {
  let handle = null;
  // Visibility is driven by the Show/Hide command and the `skyHud` setting;
  // commands persist the value so it survives restarts.
  let visible = initialVisible !== false;

  const dismiss = async () => {
    const current = handle;
    handle = null;
    if (!current) return;
    try {
      await current.dismiss();
    } catch (error) {
      ctx.log.warn("Sky Watch HUD dismiss failed:", error instanceof Error ? error.message : String(error));
    }
  };

  const isVisible = () => visible;

  const setVisible = (value) => {
    visible = value !== false;
  };

  const sync = async (cfg, snapshot) => {
    if (!visible) {
      await dismiss();
      return;
    }
    if (!snapshot) return;
    const items = buildHudItems(ctx, snapshot, cfg);
    if (items.length === 0) return;
    try {
      if (handle) {
        await handle.update({ hud: { items } });
        return;
      }
      // Low priority: yields the single pinned slot to higher-priority HUDs.
      const next = await ctx.ui.bubble({ pin: true, priority: "low", hud: { items } });
      handle = next;
      next.onDismiss?.(() => {
        if (handle === next) handle = null;
      });
    } catch (error) {
      ctx.log.warn("Sky Watch HUD update failed:", error instanceof Error ? error.message : String(error));
      handle = null;
    }
  };

  return { sync, dismiss, setVisible, isVisible };
}

/**
 * Persist the HUD's runtime visibility (`hudVisible`) and the `skyHud`
 * setting value last seen (`hudConfigValue`), so the Show/Hide command
 * survives restarts and a later Settings change takes precedence again.
 */
async function persistHudVisibility(ctx, visible, configValue) {
  try {
    await ctx.storage.set("hudVisible", visible);
    await ctx.storage.set("hudConfigValue", configValue);
  } catch (error) {
    ctx.log.warn("Sky Watch HUD visibility persist failed:", error instanceof Error ? error.message : String(error));
  }
}

function indicatorFor(ctx, label) {
  return {
    icon: ctx.assets.icon("main"),
    label: safeMessage(label),
  };
}

async function readConfig(ctx) {
  const raw = (await ctx.config.get()) ?? {};
  const configuredCity = normalizeCity(raw.city, DEFAULT_CITY);
  const override = await ctx.storage.get("locationOverride");
  const city = normalizeCity(typeof override === "string" && override ? override : configuredCity, DEFAULT_CITY);
  const unit = raw.temperatureUnit === "f" || raw.temperatureUnit === "F" ? "f" : "c";
  return {
    city,
    configuredCity,
    refreshMinutes: clampNumber(raw.refreshMinutes, 15, 360, 60),
    unit,
    autoChatter: raw.autoChatter === true,
    umbrellaNudges: raw.umbrellaNudges === true,
    umbrellaTime: (() => {
      const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(
        typeof raw.umbrellaTime === "string" ? raw.umbrellaTime.trim() : "",
      );
      return match ? `${match[1].padStart(2, "0")}:${match[2]}` : "08:00";
    })(),
    rainThreshold: clampNumber(raw.rainThreshold, 10, 100, 60),
    soundEnabled: raw.soundEnabled === true,
    skyHud: raw.skyHud !== false,
  };
}

async function getCachedSnapshot(ctx) {
  const snapshot = await ctx.storage.get("weather");
  return snapshot && typeof snapshot.temperatureC === "number" && typeof snapshot.city === "string"
    ? snapshot
    : null;
}

async function resolveLocation(ctx, cfg) {
  const stored = await ctx.storage.get("location");
  if (
    stored &&
    typeof stored.latitude === "number" &&
    typeof stored.longitude === "number" &&
    normalizeCity(stored.city) === cfg.city
  ) {
    return stored;
  }

  let response;
  try {
    response = await ctx.net.fetch(buildGeocodeUrl(cfg.city), { timeoutMs: 8_000 });
  } catch {
    throw new SkyWatchError("error.network");
  }
  if (!response.ok) throw new SkyWatchError("error.network");

  const result = response.json?.results?.[0];
  if (!result || typeof result.latitude !== "number" || typeof result.longitude !== "number") {
    throw new SkyWatchError("error.location", { city: cfg.city });
  }

  const location = {
    city: cfg.city,
    displayName: result.name
      ? `${result.name}${result.country ? `, ${result.country}` : ""}`
      : cfg.city,
    latitude: result.latitude,
    longitude: result.longitude,
  };
  await ctx.storage.set("location", location);
  return location;
}

async function applyStatus(ctx, snapshot, cfg) {
  const desc = describeWeather(snapshot.weatherCode);
  const text = ctx.t("status.weather", {
    city: snapshot.city,
    temp: formatTemp(snapshot.temperatureC, cfg.unit),
    label: ctx.t(`sky.${desc.key}.label`),
  });
  await ctx.status.set({ text: text.slice(0, 120), tone: desc.tone });
}

async function fetchSnapshot(ctx, cfg, location) {
  let response;
  try {
    response = await ctx.net.fetch(buildForecastUrl(location.latitude, location.longitude), {
      timeoutMs: 8_000,
    });
  } catch {
    throw new SkyWatchError("error.network");
  }
  if (!response.ok) throw new SkyWatchError("error.network");

  const snapshot = parseForecast(response.json, {
    city: location.displayName,
    fetchedAt: Date.now(),
  });
  if (!snapshot) throw new SkyWatchError("error.noData", { city: location.displayName });

  await ctx.storage.set("weather", snapshot);
  await applyStatus(ctx, snapshot, cfg);
  return snapshot;
}

async function fetchWeather(ctx, cfg) {
  const location = await resolveLocation(ctx, cfg);
  return fetchSnapshot(ctx, cfg, location);
}

function isNotableChange(previous, snapshot, threshold) {
  if (!previous) return false;
  if (describeWeather(previous.weatherCode).key !== describeWeather(snapshot.weatherCode).key) return true;
  if (Math.abs(previous.temperatureC - snapshot.temperatureC) >= 5) return true;
  return snapshot.precipProbability >= threshold && (previous.precipProbability ?? 0) < threshold;
}

async function maybeChatter(ctx, cfg, previous, snapshot) {
  const lastChatterAt = await ctx.storage.get("lastChatterAt");
  if (typeof lastChatterAt === "number" && Date.now() - lastChatterAt < CHATTER_COOLDOWN_MS) return;
  if (!isNotableChange(previous, snapshot, cfg.rainThreshold)) return;

  const desc = describeWeather(snapshot.weatherCode);
  const rainCrossed =
    snapshot.precipProbability >= cfg.rainThreshold && (previous?.precipProbability ?? 0) < cfg.rainThreshold;
  const text = rainCrossed
    ? ctx.t("speech.chatter.rain", { chance: Math.round(snapshot.precipProbability) })
    : ctx.t("speech.chatter.change", {
        label: ctx.t(`sky.${desc.key}.label`),
        city: snapshot.city,
        temp: formatTemp(snapshot.temperatureC, cfg.unit),
      });
  await ctx.pet.speak(safeMessage(text));
  await ctx.storage.set("lastChatterAt", Date.now());
}

async function refreshQuiet(ctx, hud) {
  const cfg = await readConfig(ctx);
  const previous = await getCachedSnapshot(ctx);
  try {
    const snapshot = await fetchWeather(ctx, cfg);
    await hud?.sync(cfg, snapshot);
    if (cfg.autoChatter) await maybeChatter(ctx, cfg, previous, snapshot);
  } catch (error) {
    ctx.log.warn("Sky Watch refresh failed:", error instanceof Error ? error.message : String(error));
    const cached = await getCachedSnapshot(ctx);
    if (cached) await applyStatus(ctx, cached, cfg);
    else await ctx.status.set({ text: ctx.t("status.unavailable"), tone: "warning" });
    await hud?.sync(cfg, cached);
  }
}

async function checkUmbrella(ctx, hud) {
  const cfg = await readConfig(ctx);
  if (!cfg.umbrellaNudges) return;
  const day = localDayKey(Date.now());
  if ((await ctx.storage.get("lastUmbrellaDate")) === day) return;

  let snapshot;
  try {
    snapshot = await fetchWeather(ctx, cfg);
  } catch (error) {
    ctx.log.warn("Sky Watch umbrella check failed:", error instanceof Error ? error.message : String(error));
    return;
  }
  await hud?.sync(cfg, snapshot);
  if (snapshot.precipProbability < cfg.rainThreshold) return;

  await ctx.ui.alert({
    text: safeMessage(ctx.t("alert.umbrella", {
      chance: Math.round(snapshot.precipProbability),
    })),
    indicator: indicatorFor(ctx, snapshot.city),
    tone: "warning",
    ...(cfg.soundEnabled ? { sound: "chime" } : {}),
  });
  await ctx.storage.set("lastUmbrellaDate", day);
}

async function reportError(ctx, error) {
  // Only expected weather/network errors become friendly bubbles; unexpected
  // errors must surface to the host log instead of masquerading as outages.
  if (!(error instanceof SkyWatchError)) throw error;
  ctx.log.warn("Sky Watch command failed:", error.message);
  await ctx.ui.bubble({
    text: safeMessage(ctx.t(error.key, error.vars)),
    indicator: indicatorFor(ctx, ctx.t("indicator.skyWatch")),
    tone: "warning",
    durationMs: 10_000,
  });
}

async function applySchedules(ctx, cfg, hud) {
  await ctx.schedule.cancelAll();
  await ctx.schedule.every("sky-refresh", cfg.refreshMinutes * 60_000, () => refreshQuiet(ctx, hud));
  if (cfg.umbrellaNudges) {
    await ctx.schedule.daily("umbrella-check", cfg.umbrellaTime, () => checkUmbrella(ctx, hud));
  }
}

export function register(OpenPetsPlugin) {
  let activeCtx = null;
  let unsubscribeConfig = null;
  let lastConfiguredCity = null;
  let lastSkyHud = true;
  let hud = null;
  let active = false;
  let hudCommandId = null;
  let hudCommandSync = Promise.resolve();

  // Offer only the HUD toggle that applies: "Hide" while the HUD is visible,
  // "Show" while it is hidden. Chained so concurrent changes cannot leave both
  // commands registered.
  const syncHudCommand = () => {
    const step = hudCommandSync.then(async () => {
      const ctx = activeCtx;
      if (!active || !ctx || !hud) return;
      const shown = hud.isVisible();
      const id = shown ? "hide" : "show";
      if (hudCommandId === id) return;
      try {
        await ctx.commands.unregister(shown ? "show" : "hide");
        await ctx.commands.register(
          {
            id,
            title: `$t:command.${id}.title`,
            description: `$t:command.${id}.description`,
            icon: ctx.assets.icon("main"),
            // Re-registering after a toggle moves the command to the end of
            // the host's insertion order; a higher priority keeps it pinned
            // at the top of the Sky Watch menu as Hide or Show.
            priority: 10,
          },
          () => setHudVisible(!hud.isVisible()),
        );
        hudCommandId = id;
      } catch (error) {
        ctx.log.warn(`Sky Watch HUD command sync failed (${id}):`, error instanceof Error ? error.message : String(error));
      }
    });
    hudCommandSync = step.catch(() => undefined);
    return step;
  };

  const setHudVisible = async (visible) => {
    const ctx = activeCtx;
    if (!active || !ctx || !hud) return;
    hud.setVisible(visible);
    await syncHudCommand();
    if (!visible) {
      await hud.dismiss();
      await persistHudVisibility(ctx, false, lastSkyHud);
      return;
    }
    await persistHudVisibility(ctx, true, lastSkyHud);
    await refreshQuiet(ctx, hud);
  };

  OpenPetsPlugin.register({
    async start(ctx) {
      activeCtx = ctx;
      active = true;
      hudCommandId = null;
      hudCommandSync = Promise.resolve();
      const initial = await readConfig(ctx);
      lastConfiguredCity = initial.configuredCity;
      lastSkyHud = initial.skyHud;

      // Restore the HUD's Show/Hide state unless the `skyHud` setting changed
      // since it was last stored (a Settings change wins over the command).
      const [storedVisible, storedConfig] = await Promise.all([
        ctx.storage.get("hudVisible"),
        ctx.storage.get("hudConfigValue"),
      ]);
      let hudVisible;
      if (typeof storedVisible !== "boolean") {
        hudVisible = initial.skyHud;
      } else if (typeof storedConfig === "boolean" && storedConfig !== initial.skyHud) {
        hudVisible = initial.skyHud;
      } else {
        hudVisible = storedVisible;
      }
      hud = createHudController(ctx, hudVisible);
      if (
        typeof storedVisible !== "boolean" ||
        typeof storedConfig !== "boolean" ||
        storedConfig !== initial.skyHud
      ) {
        await persistHudVisibility(ctx, hudVisible, initial.skyHud);
      }
      await syncHudCommand();

      await ctx.commands.register(
        {
          id: "weather-now",
          title: "$t:command.weatherNow.title",
          description: "$t:command.weatherNow.description",
        },
        async () => {
          const cfg = await readConfig(ctx);
          try {
            const snapshot = await fetchWeather(ctx, cfg);
            await hud?.sync(cfg, snapshot);
            const desc = describeWeather(snapshot.weatherCode);
            await ctx.ui.bubble({
              text: safeMessage(ctx.t("bubble.current", {
                temp: formatTemp(snapshot.temperatureC, cfg.unit),
                label: ctx.t(`sky.${desc.key}.label`),
                feels: formatTemp(snapshot.feelsLikeC, cfg.unit),
                wind: Math.round(snapshot.windKmh),
                humidity: Math.round(snapshot.humidity),
              })),
              indicator: indicatorFor(ctx, snapshot.city),
              tone: desc.tone,
              durationMs: 15_000,
            });
          } catch (error) {
            await reportError(ctx, error);
          }
        },
      );

      await ctx.commands.register(
        {
          id: "forecast-today",
          title: "$t:command.forecastToday.title",
          description: "$t:command.forecastToday.description",
        },
        async () => {
          const cfg = await readConfig(ctx);
          try {
            const snapshot = await fetchWeather(ctx, cfg);
            await hud?.sync(cfg, snapshot);
            const desc = describeWeather(snapshot.weatherCode);
            await ctx.ui.bubble({
              text: safeMessage(ctx.t("bubble.forecast", {
                label: ctx.t(`sky.${desc.key}.label`),
                high: formatTemp(snapshot.highC, cfg.unit),
                low: formatTemp(snapshot.lowC, cfg.unit),
                chance: Math.round(snapshot.precipProbability),
              })),
              indicator: indicatorFor(ctx, snapshot.city),
              tone: snapshot.precipProbability >= cfg.rainThreshold ? "warning" : "info",
              durationMs: 15_000,
            });
          } catch (error) {
            await reportError(ctx, error);
          }
        },
      );

      await ctx.commands.register(
        {
          id: "sky-note",
          title: "$t:command.skyNote.title",
          description: "$t:command.skyNote.description",
        },
        async () => {
          const cfg = await readConfig(ctx);
          let snapshot = await getCachedSnapshot(ctx);
          if (!snapshot) {
            try {
              snapshot = await fetchWeather(ctx, cfg);
              await hud?.sync(cfg, snapshot);
            } catch (error) {
              await reportError(ctx, error);
              return;
            }
          }
          const desc = describeWeather(snapshot.weatherCode);
          await ctx.pet.speak(
            safeMessage(ctx.t("speech.note", {
              label: ctx.t(`sky.${desc.key}.label`),
              temp: formatTemp(snapshot.temperatureC, cfg.unit),
              line: ctx.t(`sky.${desc.key}.line`),
            })),
          );
        },
      );

      await ctx.commands.register(
        {
          id: "set-location",
          title: "$t:command.setLocation.title",
          description: "$t:command.setLocation.description",
          form: {
            submitLabel: "$t:form.city.submit",
            fields: [
              { id: "city", type: "text", label: "$t:form.city.label", required: true, maxLength: 80 },
            ],
          },
        },
        async (values) => {
          const city = normalizeCity(values?.city, "");
          if (!city) throw new SkyWatchError("error.noCity");
          await ctx.storage.set("locationOverride", city);
          await ctx.storage.delete("location");
          const cfg = await readConfig(ctx);
          try {
            const snapshot = await fetchWeather(ctx, cfg);
            await hud?.sync(cfg, snapshot);
            await ctx.pet.speak(safeMessage(ctx.t("speech.locationSet", { city: snapshot.city })));
          } catch (error) {
            // Roll back the override so the configured city remains in effect.
            await ctx.storage.delete("locationOverride");
            await ctx.storage.delete("location");
            await reportError(ctx, error);
          }
        },
      );

      await applySchedules(ctx, initial, hud);

      unsubscribeConfig = ctx.config.onChange(async () => {
        const next = await readConfig(ctx);
        if (next.configuredCity !== lastConfiguredCity) {
          lastConfiguredCity = next.configuredCity;
          await ctx.storage.delete("locationOverride");
          await ctx.storage.delete("location");
        }
        if (next.skyHud !== lastSkyHud) {
          lastSkyHud = next.skyHud;
          if (hud) hud.setVisible(next.skyHud);
          await syncHudCommand();
          if (!next.skyHud && hud) await hud.dismiss();
          await persistHudVisibility(ctx, next.skyHud, next.skyHud);
        }
        await applySchedules(ctx, next, hud);
        await refreshQuiet(ctx, hud);
      });

      await refreshQuiet(ctx, hud);
    },
    async stop() {
      active = false;
      unsubscribeConfig?.();
      unsubscribeConfig = null;
      if (hud) {
        await hud.dismiss();
        hud = null;
      }
      if (activeCtx) {
        await activeCtx.schedule.cancelAll();
        await activeCtx.status.clear();
      }
      activeCtx = null;
      hudCommandId = null;
    },
  });
}

if (typeof OpenPetsPlugin !== "undefined") {
  register(OpenPetsPlugin);
}
