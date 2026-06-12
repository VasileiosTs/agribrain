import { SoilProfile, assertCoords } from "../types.js";
import { cached, fetchJson, userAgent } from "../http.js";

const ATTRIBUTION = "Soil data from ISRIC SoilGrids (soilgrids.org), CC BY 4.0.";

interface SgResponse {
  properties: {
    layers: Array<{
      name: string;
      depths: Array<{ label: string; values: { mean: number | null } }>;
    }>;
  };
}

/** Topsoil (0-5cm) properties at a point. 250m global grid — a default, not a soil test. */
export async function getSoilProfile(lat: number, lon: number): Promise<SoilProfile> {
  assertCoords(lat, lon);
  const key = `soilgrids:${lat.toFixed(3)}:${lon.toFixed(3)}`;
  return cached(key, 7 * 24 * 60 * 60 * 1000, async () => {
    const props = "phh2o,soc,clay,sand,silt";
    const url = `https://rest.isric.org/soilgrids/v2.0/properties/query?lat=${lat}&lon=${lon}&property=${props.replaceAll(",", "&property=")}&depth=0-5cm&value=mean`;
    const data = await fetchJson<SgResponse>(url, { headers: { "User-Agent": userAgent() }, timeoutMs: 20_000 });

    const layer = (name: string): number | null => {
      const l = data.properties.layers.find((x) => x.name === name);
      const v = l?.depths?.[0]?.values?.mean;
      return v === null || v === undefined ? null : v;
    };
    // SoilGrids units: phh2o = pH*10, soc = dg/kg (=g/kg*10... actually dg/kg → /10 to g/kg), clay/sand/silt = g/kg (/10 → %)
    const ph = layer("phh2o");
    const soc = layer("soc");
    const clay = layer("clay");
    const sand = layer("sand");
    const silt = layer("silt");
    const clayPct = clay === null ? null : clay / 10;
    const sandPct = sand === null ? null : sand / 10;
    const siltPct = silt === null ? null : silt / 10;

    return {
      source: "soilgrids",
      attribution: ATTRIBUTION,
      resolutionNote: "250m global grid (0-5cm depth, mean). Use as a default; a local soil test always overrides.",
      phH2o: ph === null ? null : Math.round(ph) / 10,
      organicCarbonGKg: soc === null ? null : Math.round(soc) / 10,
      clayPct, sandPct, siltPct,
      textureClass: textureClass(sandPct, clayPct, siltPct),
    } satisfies SoilProfile;
  });
}

/** Simplified USDA texture triangle classification. */
export function textureClass(sand: number | null, clay: number | null, silt: number | null): string | null {
  if (sand === null || clay === null || silt === null) return null;
  if (clay >= 40) {
    if (sand >= 45) return "sandy clay";
    if (silt >= 40) return "silty clay";
    return "clay";
  }
  if (clay >= 27) {
    if (sand >= 45) return "sandy clay loam";
    if (silt >= 28 && sand < 20) return "silty clay loam";
    return "clay loam";
  }
  if (silt >= 80 && clay < 12) return "silt";
  if (silt >= 50) return "silt loam";
  if (sand >= 85) return "sand";
  if (sand >= 70 && clay < 15) return "loamy sand";
  if (sand >= 52) return "sandy loam";
  return "loam";
}
