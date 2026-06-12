import { DailyWeather, Et0Day, WaterBalance } from "../types.js";

/**
 * Reference evapotranspiration (ET0, mm/day) via Hargreaves–Samani (1985),
 * as presented in FAO-56 (Allen et al. 1998, Eq. 52):
 *   ET0 = 0.0023 * (Tmean + 17.8) * (Tmax - Tmin)^0.5 * Ra_mm
 * where Ra_mm is extraterrestrial radiation expressed in mm/day equivalent (Ra_MJ * 0.408).
 * Chosen because it needs only Tmin/Tmax — available everywhere for free.
 * Typical accuracy vs full Penman-Monteith: ±10-20% — fine for irrigation guidance,
 * stated honestly in outputs.
 */
export function hargreavesEt0(date: string, tMin: number, tMax: number, latDeg: number): number {
  if (tMax < tMin) [tMin, tMax] = [tMax, tMin];
  const tMean = (tMax + tMin) / 2;
  const raMm = extraterrestrialRadiationMm(latDeg, dayOfYear(date));
  const et0 = 0.0023 * (tMean + 17.8) * Math.sqrt(Math.max(tMax - tMin, 0)) * raMm;
  return Math.max(0, Math.round(et0 * 100) / 100);
}

/** Extraterrestrial radiation Ra in mm/day equivalent (FAO-56 Eq. 21, converted by 0.408). */
export function extraterrestrialRadiationMm(latDeg: number, doy: number): number {
  const Gsc = 0.0820; // MJ m-2 min-1
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * doy) / 365);
  const delta = 0.409 * Math.sin((2 * Math.PI * doy) / 365 - 1.39);
  const x = -Math.tan(phi) * Math.tan(delta);
  const ws = Math.acos(Math.min(1, Math.max(-1, x))); // sunset hour angle, clamped for polar edge cases
  const raMj = ((24 * 60) / Math.PI) * Gsc * dr * (ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws));
  return raMj * 0.408;
}

export function dayOfYear(date: string): number {
  const d = new Date(date + "T00:00:00Z");
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  return Math.floor((d.getTime() - start) / 86_400_000);
}

export function et0Series(daily: DailyWeather[], latDeg: number): Et0Day[] {
  return daily.map((d) => ({ date: d.date, et0Mm: hargreavesEt0(d.date, d.tMin, d.tMax, latDeg) }));
}

export function waterBalance(
  daily: DailyWeather[],
  latDeg: number,
  irrigationEvents: Array<{ date: string; mm: number }> = []
): WaterBalance {
  const et0 = et0Series(daily, latDeg);
  const et0Total = sum(et0.map((d) => d.et0Mm));
  const rainTotal = sum(daily.map((d) => d.precipMm));
  const irrTotal = sum(irrigationEvents.map((e) => e.mm));
  return {
    periodDays: daily.length,
    et0TotalMm: round1(et0Total),
    rainTotalMm: round1(rainTotal),
    irrigationTotalMm: round1(irrTotal),
    netBalanceMm: round1(rainTotal + irrTotal - et0Total),
    daily: daily.map((d, i) => ({ date: d.date, et0Mm: et0[i].et0Mm, rainMm: d.precipMm })),
    method: "hargreaves",
    note:
      "ET0 is reference evapotranspiration (grass) via Hargreaves-Samani (FAO-56 Eq.52), ±10-20% vs full Penman-Monteith. " +
      "Actual crop demand = ET0 × Kc for the crop and growth stage. Negative net balance = water deficit.",
  };
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const round1 = (n: number) => Math.round(n * 10) / 10;
