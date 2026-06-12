import { DailyWeather, GddResult, ChillResult, AgriDataError } from "../types.js";

export interface PestModel {
  id: string;
  common_name?: Record<string, string>;
  type: "pest" | "crop_phenology";
  host_crops: string[];
  base_temp_c: number | null;
  upper_threshold_c?: number | null;
  thresholds_gdd?: Array<{ event: string; gdd: number; advice_hint?: string }>;
  stages_gdd?: Array<{ stage: string; gdd: number | null }>;
  sources?: string[];
  status?: string;
  reviewed_by?: string | null;
}

/** Daily GDD, simple-average method: max(0, min(Tmax,upper)+max(Tmin,base))/2 - base (horizontal cutoff). */
export function dailyGdd(tMin: number, tMax: number, baseC: number, upperC: number | null): number {
  const hi = upperC !== null && upperC !== undefined ? Math.min(tMax, upperC) : tMax;
  const lo = Math.max(tMin, baseC);
  if (hi <= baseC) return 0;
  return Math.max(0, (hi + lo) / 2 - baseC);
}

export function accumulateGdd(daily: DailyWeather[], baseC: number, upperC: number | null): number {
  return round1(daily.reduce((s, d) => s + dailyGdd(d.tMin, d.tMax, baseC, upperC), 0));
}

/**
 * Run a pest/phenology model: accumulate from history, then project forward through the
 * forecast to estimate dates of upcoming thresholds. Refuses unreviewed models unless
 * allowDraft is set (the MCP server sets allowDraft=true but labels output ESTIMATE/DRAFT).
 */
export function runGddModel(opts: {
  model: PestModel;
  history: DailyWeather[];      // startDate..today
  forecast?: DailyWeather[];    // today..+N days
  startDate: string;
  allowDraft?: boolean;
}): GddResult {
  const { model, history, forecast = [], startDate } = opts;
  if (model.base_temp_c === null || model.base_temp_c === undefined) {
    throw new AgriDataError(
      `Model '${model.id}' has no base temperature defined yet.`,
      "This model is a skeleton awaiting agronomist review. Pick a reviewed model or supply custom base/upper temps."
    );
  }
  if (model.status?.startsWith("DRAFT") && !opts.allowDraft) {
    throw new AgriDataError(`Model '${model.id}' is DRAFT (not yet agronomist-reviewed).`, "Pass allowDraft to use it as an estimate.");
  }
  const base = model.base_temp_c;
  const upper = model.upper_threshold_c ?? null;
  const acc = accumulateGdd(history, base, upper);
  const asOf = history.length ? history[history.length - 1].date : startDate;

  const thresholds = (model.thresholds_gdd ?? (model.stages_gdd ?? [])
    .filter((s) => s.gdd !== null)
    .map((s) => ({ event: s.stage, gdd: s.gdd as number }))) as Array<{ event: string; gdd: number; advice_hint?: string }>;

  // Project forward through forecast days for upcoming thresholds.
  const events: GddResult["events"] = [];
  for (const t of thresholds.sort((a, b) => a.gdd - b.gdd)) {
    if (acc >= t.gdd) {
      events.push({ event: t.event, gdd: t.gdd, status: "passed", adviceHint: t.advice_hint });
    } else {
      let running = acc;
      let estimatedDate: string | undefined;
      for (const d of forecast) {
        running += dailyGdd(d.tMin, d.tMax, base, upper);
        if (running >= t.gdd) { estimatedDate = d.date; break; }
      }
      events.push({ event: t.event, gdd: t.gdd, status: "upcoming", estimatedDate, adviceHint: t.advice_hint });
    }
  }

  return {
    modelId: model.id,
    modelName: model.common_name?.en ?? model.id,
    method: "gdd_simple_average_horizontal_cutoff",
    baseTempC: base,
    upperThresholdC: upper,
    startDate,
    accumulatedGdd: acc,
    asOfDate: asOf,
    events,
    estimateNote:
      (model.status?.startsWith("DRAFT") ? "MODEL STATUS: DRAFT — thresholds pending agronomist review. " : "") +
      "Calendar-anchored GDD without local trap (biofix) data is an ESTIMATE; local trap catches override.",
    sources: model.sources ?? [],
  };
}

/** Classic chill hours: count of hours with 0°C < T ≤ 7.2°C. Standard simple model; Utah/Dynamic models are roadmap. */
export function chillHours(hourlyTemps: Array<{ time: string; tempC: number }>, startDate: string, endDate: string): ChillResult {
  let n = 0;
  for (const h of hourlyTemps) {
    const d = h.time.slice(0, 10);
    if (d >= startDate && d <= endDate && h.tempC > 0 && h.tempC <= 7.2) n++;
  }
  return {
    model: "hours_below_7_2C",
    startDate,
    endDate,
    chillHours: n,
    note: "Simple 0–7.2°C chill-hour model. Cultivar requirements vary; compare against your variety's published chill requirement.",
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
