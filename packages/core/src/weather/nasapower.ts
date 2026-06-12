import { HistoryResult, DailyWeather, assertCoords, AgriDataError } from "../types.js";
import { cached, fetchJson } from "../http.js";

const ATTRIBUTION = "Historical climate data from NASA POWER (power.larc.nasa.gov), public domain.";
const BASE = "https://power.larc.nasa.gov/api/temporal";

interface PowerDaily {
  properties: { parameter: { T2M_MAX: Record<string, number>; T2M_MIN: Record<string, number>; PRECTOTCORR: Record<string, number> } };
}
interface PowerHourly {
  properties: { parameter: { T2M: Record<string, number> } };
}

const fmt = (d: string) => d.replaceAll("-", "");
const unfmt = (k: string) => `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}`;

/** Daily Tmin/Tmax/precip history. NASA POWER has ~2–5 days latency; missing values are -999 and skipped. */
export async function getDailyHistory(lat: number, lon: number, startDate: string, endDate: string): Promise<HistoryResult> {
  assertCoords(lat, lon);
  validateRange(startDate, endDate);
  const key = `power:d:${lat.toFixed(2)}:${lon.toFixed(2)}:${startDate}:${endDate}`;
  return cached(key, 24 * 60 * 60 * 1000, async () => {
    const url = `${BASE}/daily/point?parameters=T2M_MAX,T2M_MIN,PRECTOTCORR&community=AG&latitude=${lat}&longitude=${lon}&start=${fmt(startDate)}&end=${fmt(endDate)}&format=JSON`;
    const data = await fetchJson<PowerDaily>(url, { timeoutMs: 12_000 });
    const p = data.properties.parameter;
    const daily: DailyWeather[] = [];
    for (const k of Object.keys(p.T2M_MAX)) {
      const tMax = p.T2M_MAX[k], tMin = p.T2M_MIN[k], pr = p.PRECTOTCORR[k];
      if (tMax <= -900 || tMin <= -900) continue; // POWER fill value for not-yet-available days
      daily.push({ date: unfmt(k), tMin, tMax, precipMm: pr <= -900 ? 0 : pr });
    }
    return { source: "nasa-power", attribution: ATTRIBUTION, daily } satisfies HistoryResult;
  });
}

/** Hourly air temperature history — used for chill-hour accumulation. */
export async function getHourlyTemps(lat: number, lon: number, startDate: string, endDate: string): Promise<Array<{ time: string; tempC: number }>> {
  assertCoords(lat, lon);
  validateRange(startDate, endDate);
  const key = `power:h:${lat.toFixed(2)}:${lon.toFixed(2)}:${startDate}:${endDate}`;
  return cached(key, 24 * 60 * 60 * 1000, async () => {
    const url = `${BASE}/hourly/point?parameters=T2M&community=AG&latitude=${lat}&longitude=${lon}&start=${fmt(startDate)}&end=${fmt(endDate)}&format=JSON`;
    const data = await fetchJson<PowerHourly>(url, { timeoutMs: 15_000 });
    const out: Array<{ time: string; tempC: number }> = [];
    for (const [k, v] of Object.entries(data.properties.parameter.T2M)) {
      if (v <= -900) continue;
      // key format YYYYMMDDHH
      out.push({ time: `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}T${k.slice(8, 10)}:00Z`, tempC: v });
    }
    return out;
  });
}

function validateRange(start: string, end: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    throw new AgriDataError("Dates must be YYYY-MM-DD.", `Got start=${start}, end=${end}.`);
  }
  if (start > end) throw new AgriDataError("startDate is after endDate.", "Swap the dates.");
}
