export * from "./types.js";
export { getForecast } from "./weather/metno.js";
export { getDailyHistory, getHourlyTemps } from "./weather/nasapower.js";
export { hargreavesEt0, et0Series, waterBalance, extraterrestrialRadiationMm, dayOfYear } from "./et0/hargreaves.js";
export { dailyGdd, accumulateGdd, runGddModel, chillHours, type PestModel } from "./gdd/engine.js";
export { sprayWindows, DEFAULT_THRESHOLDS } from "./spray/windows.js";
export { getSoilProfile, textureClass } from "./soil/soilgrids.js";

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { PestModel } from "./gdd/engine.js";

/** Load bundled pest/phenology models from the repo's data file. */
export function loadPestModels(customPath?: string): PestModel[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = customPath
    ? [customPath]
    : [
        join(here, "../../..", "data", "pest-models.json"), // monorepo: packages/core/dist -> root/data
        join(here, "..", "data", "pest-models.json"),       // published package layout
      ];
  for (const p of candidates) {
    try {
      const raw = JSON.parse(readFileSync(p, "utf8"));
      return (raw.models ?? []) as PestModel[];
    } catch { /* try next */ }
  }
  return [];
}
