#!/usr/bin/env node
/**
 * agribrain — agronomic decision intelligence for AI assistants.
 * Free open data (MET Norway, NASA POWER, ISRIC SoilGrids), zero API keys.
 * Maintained as the open data layer of Ask Oli (https://www.ask-oli.com).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  getForecast, getDailyHistory, getHourlyTemps, waterBalance, sprayWindows,
  runGddModel, chillHours, getSoilProfile, loadPestModels, AgriDataError,
} from "@agribrain/core";

const server = new McpServer({ name: "agribrain-server", version: "0.1.1" });
const models = loadPestModels();

const Lat = z.number().min(-90).max(90).describe("Latitude in decimal degrees, e.g. 38.01");
const Lon = z.number().min(-180).max(180).describe("Longitude in decimal degrees, e.g. 23.72");
const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Date YYYY-MM-DD");

function ok(structured: unknown, text: string) {
  return { content: [{ type: "text" as const, text }], structuredContent: structured as Record<string, unknown> };
}
function fail(e: unknown) {
  const msg = e instanceof AgriDataError ? `${e.message}${e.hint ? ` Hint: ${e.hint}` : ""}` : `Unexpected error: ${(e as Error).message}`;
  return { content: [{ type: "text" as const, text: msg }], isError: true };
}
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const RO = { readOnlyHint: true, openWorldHint: true };

server.registerTool(
  "agri_get_weather",
  {
    title: "Agro weather (forecast + recent history)",
    description:
      "Weather for a field location in farming terms: ~9-day hourly forecast (MET Norway) plus recent daily history " +
      "(NASA POWER, ~2-5 day latency). Returns daily Tmin/Tmax/precip and hourly temp/wind/rain. Units: °C, mm, km/h.",
    inputSchema: { lat: Lat, lon: Lon, history_days: z.number().int().min(0).max(60).default(7).describe("Days of past weather to include (NASA POWER; keep small for speed)") },
    annotations: RO,
  },
  async ({ lat, lon, history_days }) => {
    try {
      // Fetch forecast and history in parallel; history is best-effort so a slow
      // NASA POWER response degrades gracefully instead of failing the whole call.
      const [fc, hist] = await Promise.all([
        getForecast(lat, lon),
        history_days > 0
          ? getDailyHistory(lat, lon, daysAgo(history_days + 4), today()).catch(() => null)
          : Promise.resolve(null),
      ]);
      const out = {
        forecastDaily: fc.daily, history: hist?.daily ?? [],
        historyAvailable: hist !== null,
        attribution: [fc.attribution, hist?.attribution].filter(Boolean),
      };
      const text =
        `Forecast (daily): ${fc.daily.map((d) => `${d.date}: ${d.tMin}–${d.tMax}°C, ${d.precipMm}mm`).join(" | ")}\n` +
        (hist ? `History last ${hist.daily.length}d: total rain ${r1(hist.daily.reduce((s, d) => s + d.precipMm, 0))}mm.`
              : history_days > 0 ? "(Historical data source was slow and was skipped; forecast above is current.)" : "");
      return ok(out, text);
    } catch (e) { return fail(e); }
  }
);

server.registerTool(
  "agri_get_water_balance",
  {
    title: "Field water balance (ET0 vs water received)",
    description:
      "Computes reference evapotranspiration (ET0, Hargreaves/FAO-56) from real temperatures and compares against rain " +
      "and logged irrigation over a period. Negative net balance = deficit in mm. Crop demand = ET0 × Kc (stated in note).",
    inputSchema: {
      lat: Lat, lon: Lon,
      days: z.number().int().min(3).max(60).default(7).describe("Period length ending today"),
      irrigation_events: z.array(z.object({ date: DateStr, mm: z.number().min(0).describe("Water applied in mm depth") })).default([])
        .describe("Irrigation applied during the period. 1mm = 1 L/m²; e.g. 45min drip ≈ ask the user for their system's mm"),
    },
    annotations: RO,
  },
  async ({ lat, lon, days, irrigation_events }) => {
    try {
      const hist = await getDailyHistory(lat, lon, daysAgo(days + 4), today());
      const period = hist.daily.slice(-days);
      const wb = waterBalance(period, lat, irrigation_events);
      const text =
        `Last ${wb.periodDays} days: ET0 loss ${wb.et0TotalMm}mm, rain ${wb.rainTotalMm}mm, irrigation ${wb.irrigationTotalMm}mm → ` +
        `net ${wb.netBalanceMm >= 0 ? "+" : ""}${wb.netBalanceMm}mm (${wb.netBalanceMm < 0 ? "DEFICIT" : "surplus"}). ${wb.note}`;
      return ok({ ...wb, attribution: hist.attribution }, text);
    } catch (e) { return fail(e); }
  }
);

server.registerTool(
  "agri_get_spray_windows",
  {
    title: "Spray application windows",
    description:
      "Scans the hourly forecast for suitable pesticide/foliar application windows: wind, temperature and rain-fastness rules. " +
      "Returns ranked windows with reasons and a summary of rejected hours. Guidance only — the product label always governs.",
    inputSchema: {
      lat: Lat, lon: Lon,
      max_wind_kmh: z.number().min(2).max(40).optional().describe("Override wind cutoff (default 15)"),
      rainfastness_hours: z.number().min(1).max(72).optional().describe("Hours product needs without rain (default 24; check label)"),
    },
    annotations: RO,
  },
  async ({ lat, lon, max_wind_kmh, rainfastness_hours }) => {
    try {
      const fc = await getForecast(lat, lon);
      const res = sprayWindows(fc.hourly, {
        ...(max_wind_kmh !== undefined ? { maxWindKmh: max_wind_kmh } : {}),
        ...(rainfastness_hours !== undefined ? { rainfastnessHours: rainfastness_hours } : {}),
      });
      const top = res.windows.slice(0, 4).map((w) =>
        `${w.score.toUpperCase()}: ${w.startISO.slice(0, 16)}→${w.endISO.slice(11, 16)}Z (${w.reasons.join("; ")})`).join("\n");
      return ok({ ...res, attribution: fc.attribution }, res.windows.length ? `Best windows:\n${top}\n${res.disclaimer}` : `No suitable windows in forecast horizon. ${res.rejectedSummary.join("; ")}`);
    } catch (e) { return fail(e); }
  }
);

server.registerTool(
  "agri_compute_gdd",
  {
    title: "Growing degree days (pest & crop models)",
    description:
      "Accumulates growing degree days from a start date (planting date or biofix) using real temperature history, runs a " +
      "bundled pest/phenology model (or custom base/upper temps), and projects upcoming thresholds through the forecast. " +
      `Bundled models: ${models.map((m) => m.id).join(", ") || "none"}. Outputs are estimates unless anchored to local trap data.`,
    inputSchema: {
      lat: Lat, lon: Lon,
      start_date: DateStr.describe("Accumulation start: planting date or biofix (first trap catch)"),
      model_id: z.string().optional().describe("Bundled model id, e.g. 'bactrocera_oleae'"),
      base_temp_c: z.number().optional().describe("Custom base temperature °C (used if no model_id)"),
      upper_threshold_c: z.number().optional().describe("Custom upper cutoff °C"),
    },
    annotations: RO,
  },
  async ({ lat, lon, start_date, model_id, base_temp_c, upper_threshold_c }) => {
    try {
      const model = model_id
        ? models.find((m) => m.id === model_id)
        : base_temp_c !== undefined
          ? { id: "custom", type: "pest" as const, host_crops: [], base_temp_c, upper_threshold_c: upper_threshold_c ?? null, thresholds_gdd: [] }
          : undefined;
      if (!model) {
        return fail(new AgriDataError(
          model_id ? `Unknown model '${model_id}'. Available: ${models.map((m) => m.id).join(", ")}` : "Provide model_id or base_temp_c.",
          "GDD needs either a bundled model or a custom base temperature."
        ));
      }
      const [hist, fc] = await Promise.all([getDailyHistory(lat, lon, start_date, today()), getForecast(lat, lon)]);
      const res = runGddModel({ model, history: hist.daily, forecast: fc.daily, startDate: start_date, allowDraft: true });
      const text =
        `${res.modelName}: ${res.accumulatedGdd} GDD accumulated since ${start_date} (base ${res.baseTempC}°C, as of ${res.asOfDate}). ` +
        res.events.map((e) => `${e.event}: ${e.status}${e.estimatedDate ? ` ~${e.estimatedDate}` : ""}`).join("; ") +
        ` NOTE: ${res.estimateNote}`;
      return ok({ ...res, attribution: [hist.attribution, fc.attribution] }, text);
    } catch (e) { return fail(e); }
  }
);

server.registerTool(
  "agri_get_chill_hours",
  {
    title: "Winter chill hours",
    description:
      "Accumulated chill hours (0–7.2°C model) for deciduous fruit dormancy, from NASA POWER hourly temperatures. " +
      "Compare against the cultivar's published chill requirement.",
    inputSchema: {
      lat: Lat, lon: Lon,
      start_date: DateStr.describe("Usually Nov 1 of the dormant season"),
      end_date: DateStr.describe("Usually end of February"),
    },
    annotations: RO,
  },
  async ({ lat, lon, start_date, end_date }) => {
    try {
      const temps = await getHourlyTemps(lat, lon, start_date, end_date);
      const res = chillHours(temps, start_date, end_date);
      return ok(res, `${res.chillHours} chill hours (0–7.2°C) between ${start_date} and ${end_date}. ${res.note}`);
    } catch (e) { return fail(e); }
  }
);

server.registerTool(
  "agri_get_soil_profile",
  {
    title: "Soil profile at a point",
    description:
      "Topsoil (0–5cm) pH, organic carbon and texture from ISRIC SoilGrids (250m global grid). " +
      "A default when no soil test exists — a local lab test always overrides.",
    inputSchema: { lat: Lat, lon: Lon },
    annotations: RO,
  },
  async ({ lat, lon }) => {
    try {
      const s = await getSoilProfile(lat, lon);
      return ok(s, `pH ${s.phH2o ?? "n/a"}, OC ${s.organicCarbonGKg ?? "n/a"} g/kg, texture ${s.textureClass ?? "n/a"} (clay ${s.clayPct ?? "?"}% / sand ${s.sandPct ?? "?"}% / silt ${s.siltPct ?? "?"}%). ${s.resolutionNote}`);
    } catch (e) { return fail(e); }
  }
);

server.registerTool(
  "agri_get_field_briefing",
  {
    title: "Field briefing (composite report)",
    description:
      "One-call field report: forecast summary, water balance, spray windows, soil, and optionally a pest/crop GDD model. " +
      "Use this for 'what should I worry about this week?' questions.",
    inputSchema: {
      lat: Lat, lon: Lon,
      crop: z.string().optional().describe("Crop, e.g. 'olive'"),
      planting_or_biofix_date: DateStr.optional().describe("Enables GDD section"),
      gdd_model_id: z.string().optional().describe(`One of: ${models.map((m) => m.id).join(", ")}`),
    },
    annotations: RO,
  },
  async ({ lat, lon, crop, planting_or_biofix_date, gdd_model_id }) => {
    try {
      const [fc, hist, soil] = await Promise.all([
        getForecast(lat, lon),
        getDailyHistory(lat, lon, daysAgo(11), today()),
        getSoilProfile(lat, lon).catch(() => null),
      ]);
      const wb = waterBalance(hist.daily.slice(-7), lat);
      const spray = sprayWindows(fc.hourly);
      let gdd = null;
      if (planting_or_biofix_date && (gdd_model_id || crop)) {
        const model = gdd_model_id
          ? models.find((m) => m.id === gdd_model_id)
          : models.find((m) => crop && m.host_crops.includes(crop.toLowerCase()));
        if (model && model.base_temp_c !== null && model.base_temp_c !== undefined) {
          const h = await getDailyHistory(lat, lon, planting_or_biofix_date, today());
          gdd = runGddModel({ model, history: h.daily, forecast: fc.daily, startDate: planting_or_biofix_date, allowDraft: true });
        }
      }
      const out = { forecastDaily: fc.daily.slice(0, 7), waterBalance: wb, sprayWindows: spray.windows.slice(0, 3), soil, gdd };
      const text =
        `FIELD BRIEFING (${lat.toFixed(3)}, ${lon.toFixed(3)})${crop ? ` — ${crop}` : ""}\n` +
        `Water (7d): ET0 ${wb.et0TotalMm}mm vs rain ${wb.rainTotalMm}mm → net ${wb.netBalanceMm}mm.\n` +
        `Next spray window: ${spray.windows[0] ? `${spray.windows[0].startISO.slice(0, 16)}Z (${spray.windows[0].score})` : "none in horizon"}.\n` +
        (gdd ? `GDD ${gdd.modelName}: ${gdd.accumulatedGdd} — ${gdd.events.map((e) => `${e.event} ${e.status}${e.estimatedDate ? ` ~${e.estimatedDate}` : ""}`).join("; ")}.\n` : "") +
        (soil ? `Soil: pH ${soil.phH2o}, ${soil.textureClass}.\n` : "") +
        `${spray.disclaimer}`;
      return ok(out, text);
    } catch (e) { return fail(e); }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);

const r1 = (n: number) => Math.round(n * 10) / 10;
