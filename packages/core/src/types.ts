/** Shared types for @agribrain/core. All temperatures °C, precipitation mm, wind km/h unless stated. */

export interface DailyWeather {
  date: string;          // YYYY-MM-DD
  tMin: number;
  tMax: number;
  precipMm: number;
}

export interface HourlyForecast {
  time: string;          // ISO 8601
  tempC: number;
  windKmh: number;
  precipMmNextHour: number;
  humidityPct?: number;
}

export interface ForecastResult {
  source: "met.no";
  attribution: string;
  hourly: HourlyForecast[];
  daily: DailyWeather[]; // aggregated from hourly
}

export interface HistoryResult {
  source: "nasa-power";
  attribution: string;
  daily: DailyWeather[];
}

export interface Et0Day {
  date: string;
  et0Mm: number;
}

export interface WaterBalance {
  periodDays: number;
  et0TotalMm: number;
  rainTotalMm: number;
  irrigationTotalMm: number;
  netBalanceMm: number; // rain + irrigation - et0 (negative = deficit)
  daily: Array<{ date: string; et0Mm: number; rainMm: number }>;
  method: "hargreaves";
  note: string;
}

export interface SprayWindow {
  startISO: string;
  endISO: string;
  score: "good" | "marginal";
  avgWindKmh: number;
  maxWindKmh: number;
  tempRangeC: [number, number];
  rainWithinHoursAfter: number | null; // hours until next rain after window end, null if none in horizon
  reasons: string[];
}

export interface SprayAssessment {
  thresholds: SprayThresholds;
  windows: SprayWindow[];
  rejectedSummary: string[];
  disclaimer: string;
}

export interface SprayThresholds {
  maxWindKmh: number;
  rainfastnessHours: number;
  minTempC: number;
  maxTempC: number;
}

export interface GddResult {
  modelId: string;
  modelName: string;
  method: string;
  baseTempC: number;
  upperThresholdC: number | null;
  startDate: string;
  accumulatedGdd: number;
  asOfDate: string;
  events: Array<{
    event: string;
    gdd: number;
    status: "passed" | "upcoming";
    estimatedDate?: string;   // projected with forecast if upcoming and reachable
    adviceHint?: string;
  }>;
  estimateNote: string;
  sources: string[];
}

export interface ChillResult {
  model: "hours_below_7_2C";
  startDate: string;
  endDate: string;
  chillHours: number;
  note: string;
}

export interface SoilProfile {
  source: "soilgrids";
  attribution: string;
  resolutionNote: string;
  phH2o: number | null;
  organicCarbonGKg: number | null;
  clayPct: number | null;
  sandPct: number | null;
  siltPct: number | null;
  textureClass: string | null;
}

export class AgriDataError extends Error {
  constructor(message: string, public readonly hint?: string) {
    super(message);
    this.name = "AgriDataError";
  }
}

export function assertCoords(lat: number, lon: number): void {
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new AgriDataError(
      `Invalid coordinates lat=${lat}, lon=${lon}.`,
      "Latitude must be -90..90 and longitude -180..180. Did you swap lat/lon?"
    );
  }
}
