import test from "node:test";
import assert from "node:assert/strict";
import { hargreavesEt0, extraterrestrialRadiationMm, dayOfYear } from "../et0/hargreaves.js";
import { dailyGdd, accumulateGdd, chillHours } from "../gdd/engine.js";
import { textureClass } from "../soil/soilgrids.js";
import { sprayWindows } from "../spray/windows.js";

test("day of year", () => {
  assert.equal(dayOfYear("2026-01-01"), 1);
  assert.equal(dayOfYear("2026-12-31"), 365);
});

test("extraterrestrial radiation sane for Athens midsummer/midwinter", () => {
  const summer = extraterrestrialRadiationMm(38, 172); // ~Jun 21
  const winter = extraterrestrialRadiationMm(38, 355); // ~Dec 21
  assert.ok(summer > 15 && summer < 18.5, `summer Ra ${summer}`); // FAO tables: ~17 mm/day at 38°N
  assert.ok(winter > 4 && winter < 7, `winter Ra ${winter}`);     // FAO tables: ~5.5 mm/day
});

test("Hargreaves ET0 plausible for Greek July day", () => {
  // Athens July: Tmin 24, Tmax 34 → expect roughly 6-8 mm/day
  const et0 = hargreavesEt0("2026-07-15", 24, 34, 38);
  assert.ok(et0 > 5 && et0 < 9, `ET0 ${et0}`);
});

test("Hargreaves ET0 near zero in cold winter", () => {
  const et0 = hargreavesEt0("2026-01-15", 2, 8, 38);
  assert.ok(et0 >= 0 && et0 < 2.5, `ET0 ${et0}`);
});

test("daily GDD simple average with horizontal cutoff", () => {
  assert.equal(dailyGdd(10, 20, 10, null), 5);   // (20+10)/2 - 10
  assert.equal(dailyGdd(5, 9, 10, null), 0);     // below base
  assert.equal(dailyGdd(15, 40, 10, 30), 12.5);  // upper cutoff: (30+15)/2-10
  assert.equal(dailyGdd(8, 20, 10, null), 5);    // lo clamped to base: (20+10)/2-10
});

test("GDD accumulation", () => {
  const days = [
    { date: "2026-05-01", tMin: 12, tMax: 22, precipMm: 0 },
    { date: "2026-05-02", tMin: 14, tMax: 26, precipMm: 0 },
  ];
  assert.equal(accumulateGdd(days, 10, null), 7 + 10);
});

test("chill hours counts 0-7.2C only", () => {
  const hours = [
    { time: "2026-01-01T01:00Z", tempC: 5 },
    { time: "2026-01-01T02:00Z", tempC: 7.2 },
    { time: "2026-01-01T03:00Z", tempC: -1 },
    { time: "2026-01-01T04:00Z", tempC: 9 },
  ];
  assert.equal(chillHours(hours, "2026-01-01", "2026-01-01").chillHours, 2);
});

test("texture classification basics", () => {
  assert.equal(textureClass(33, 33, 34), "clay loam");
  assert.equal(textureClass(90, 5, 5), "sand");
  assert.equal(textureClass(40, 20, 40), "loam");
});

test("spray windows: calm dry hours found, windy rejected", () => {
  const mk = (h: number, wind: number, rain = 0) => ({
    time: `2026-06-12T${String(h).padStart(2, "0")}:00Z`, tempC: 22, windKmh: wind, precipMmNextHour: rain,
  });
  const hourly = [mk(6, 5), mk(7, 6), mk(8, 7), mk(9, 25), mk(10, 26), mk(11, 5), mk(12, 6)];
  const res = sprayWindows(hourly);
  assert.ok(res.windows.length >= 2);
  assert.ok(res.rejectedSummary.some((s) => s.includes("wind")));
  assert.equal(res.windows[0].score, "good");
});
