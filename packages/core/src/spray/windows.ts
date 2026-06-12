import { HourlyForecast, SprayAssessment, SprayThresholds, SprayWindow } from "../types.js";

/**
 * Conservative default thresholds — PLACEHOLDERS pending agronomist sign-off
 * (see data/pest-models.json spray_window_defaults). Callers can override.
 */
export const DEFAULT_THRESHOLDS: SprayThresholds = {
  maxWindKmh: 15,
  rainfastnessHours: 24,
  minTempC: 8,
  maxTempC: 30,
};

const DISCLAIMER =
  "Spray windows are weather-suitability guidance only. Always follow the product label for " +
  "application conditions, rates, PHI and buffer zones. Thresholds are conservative defaults.";

/** Find contiguous daylight-biased windows (>=2h) in the hourly forecast meeting wind/temp/rain rules. */
export function sprayWindows(hourly: HourlyForecast[], custom?: Partial<SprayThresholds>): SprayAssessment {
  const th: SprayThresholds = { ...DEFAULT_THRESHOLDS, ...custom };
  const windows: SprayWindow[] = [];
  const rejected = new Map<string, number>();

  const ok = (h: HourlyForecast): string | null => {
    if (h.windKmh > th.maxWindKmh) return "wind above threshold";
    if (h.tempC < th.minTempC) return "too cold";
    if (h.tempC > th.maxTempC) return "too hot";
    if (h.precipMmNextHour > 0.1) return "rain during window";
    return null;
  };

  let run: HourlyForecast[] = [];
  const flush = (nextIdx: number) => {
    if (run.length >= 2) {
      const winds = run.map((h) => h.windKmh);
      const temps = run.map((h) => h.tempC);
      // hours until next meaningful rain after window end
      let rainAfter: number | null = null;
      for (let j = nextIdx, c = 1; j < hourly.length; j++, c++) {
        if (hourly[j].precipMmNextHour > 0.5) { rainAfter = c; break; }
      }
      const reasons: string[] = [];
      const score: SprayWindow["score"] =
        rainAfter !== null && rainAfter < th.rainfastnessHours ? "marginal" : "good";
      if (score === "marginal") reasons.push(`rain expected ${rainAfter}h after window — below ${th.rainfastnessHours}h rainfastness`);
      reasons.push(`avg wind ${round1(avg(winds))} km/h`, `temp ${round1(Math.min(...temps))}–${round1(Math.max(...temps))}°C`);
      windows.push({
        startISO: run[0].time,
        endISO: run[run.length - 1].time,
        score,
        avgWindKmh: round1(avg(winds)),
        maxWindKmh: round1(Math.max(...winds)),
        tempRangeC: [round1(Math.min(...temps)), round1(Math.max(...temps))],
        rainWithinHoursAfter: rainAfter,
        reasons,
      });
    }
    run = [];
  };

  hourly.forEach((h, i) => {
    const why = ok(h);
    if (why === null) run.push(h);
    else { rejected.set(why, (rejected.get(why) ?? 0) + 1); flush(i); }
  });
  flush(hourly.length);

  windows.sort((a, b) => (a.score === b.score ? a.startISO.localeCompare(b.startISO) : a.score === "good" ? -1 : 1));

  return {
    thresholds: th,
    windows: windows.slice(0, 10),
    rejectedSummary: [...rejected.entries()].map(([k, v]) => `${v} hours rejected: ${k}`),
    disclaimer: DISCLAIMER,
  };
}

const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const round1 = (n: number) => Math.round(n * 10) / 10;
