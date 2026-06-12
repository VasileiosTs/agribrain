import { ForecastResult, HourlyForecast, DailyWeather, assertCoords } from "../types.js";
import { cached, fetchJson, userAgent } from "../http.js";

const ATTRIBUTION = "Weather forecast data from MET Norway (api.met.no), CC BY 4.0.";

interface MetNoCompact {
  properties: {
    timeseries: Array<{
      time: string;
      data: {
        instant: { details: { air_temperature?: number; wind_speed?: number; relative_humidity?: number } };
        next_1_hours?: { details?: { precipitation_amount?: number } };
        next_6_hours?: { details?: { precipitation_amount?: number } };
      };
    }>;
  };
}

/** Hourly + daily forecast for a point. Source: MET Norway Locationforecast 2.0 (free, commercial use OK with attribution + identifying User-Agent). */
export async function getForecast(lat: number, lon: number): Promise<ForecastResult> {
  assertCoords(lat, lon);
  const key = `metno:${lat.toFixed(3)}:${lon.toFixed(3)}`;
  return cached(key, 60 * 60 * 1000, async () => {
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
    const data = await fetchJson<MetNoCompact>(url, { headers: { "User-Agent": userAgent() } });

    const hourly: HourlyForecast[] = [];
    for (const ts of data.properties.timeseries) {
      const d = ts.data.instant.details;
      const p1 = ts.data.next_1_hours?.details?.precipitation_amount;
      const p6 = ts.data.next_6_hours?.details?.precipitation_amount;
      if (d.air_temperature === undefined) continue;
      hourly.push({
        time: ts.time,
        tempC: d.air_temperature,
        windKmh: (d.wind_speed ?? 0) * 3.6,
        precipMmNextHour: p1 ?? (p6 !== undefined ? p6 / 6 : 0),
        humidityPct: d.relative_humidity,
      });
    }

    const byDay = new Map<string, { tMin: number; tMax: number; precip: number }>();
    for (const h of hourly) {
      const day = h.time.slice(0, 10);
      const e = byDay.get(day) ?? { tMin: h.tempC, tMax: h.tempC, precip: 0 };
      e.tMin = Math.min(e.tMin, h.tempC);
      e.tMax = Math.max(e.tMax, h.tempC);
      e.precip += h.precipMmNextHour;
      byDay.set(day, e);
    }
    const daily: DailyWeather[] = [...byDay.entries()].map(([date, e]) => ({
      date, tMin: round1(e.tMin), tMax: round1(e.tMax), precipMm: round1(e.precip),
    }));

    return { source: "met.no", attribution: ATTRIBUTION, hourly, daily } satisfies ForecastResult;
  });
}

const round1 = (n: number) => Math.round(n * 10) / 10;
