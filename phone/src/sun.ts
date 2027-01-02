// Sunrise and sunset from the NOAA solar equations, the same sums as
// src/sources/daylight.py. Worked out on the phone, so it needs no signal.

const HORIZON = 90.833; // the sun's upper edge at the horizon, degrees from overhead
const DAY_MS = 86_400_000;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** When the sun rises or sets on the UTC day that starts at `midnight`, in milliseconds. */
function sunAt(midnight: number, lat: number, lon: number, rising: boolean): number {
  const dayOfYear = Math.floor((midnight - Date.UTC(new Date(midnight).getUTCFullYear(), 0, 1)) / DAY_MS);
  const year = ((2 * Math.PI) / 365) * dayOfYear;
  const equationOfTime = 229.18 * (0.000075
    + 0.001868 * Math.cos(year) - 0.032077 * Math.sin(year)
    - 0.014615 * Math.cos(2 * year) - 0.040849 * Math.sin(2 * year)); // minutes
  const declination = 0.006918
    - 0.399912 * Math.cos(year) + 0.070257 * Math.sin(year)
    - 0.006758 * Math.cos(2 * year) + 0.000907 * Math.sin(2 * year)
    - 0.002697 * Math.cos(3 * year) + 0.00148 * Math.sin(3 * year); // radians
  const latitude = radians(lat);
  const hourAngle = (Math.acos(Math.cos(radians(HORIZON)) / (Math.cos(latitude) * Math.cos(declination))
    - Math.tan(latitude) * Math.tan(declination)) * 180) / Math.PI;
  const minutes = 720 - 4 * (lon + (rising ? hourAngle : -hourAngle)) - equationOfTime;
  return midnight + minutes * 60_000;
}

export interface Sun {
  isDay: boolean;
  /** The next sunrise or sunset, in milliseconds. */
  next: number;
}

export function sun(now: number, lat: number, lon: number): Sun {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  // Yesterday to tomorrow, because a day at the trail straddles two UTC days.
  const events = [-1, 0, 1, 2].flatMap((day) => [
    { at: sunAt(today + day * DAY_MS, lat, lon, true), rising: true },
    { at: sunAt(today + day * DAY_MS, lat, lon, false), rising: false },
  ]).sort((a, b) => a.at - b.at);
  const after = events.findIndex((event) => event.at > now);
  return { isDay: events[after - 1].rising, next: events[after].at };
}
