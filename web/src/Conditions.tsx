// What could hurt the searchers or the hiker in the next 12 hours, above the search list.

import type { Results } from "./api";
import { ago, clock, format } from "./format";
import { alertText, Fires, useEachMinute } from "./TrailPanel";

const HOT_F = 90;
const RAIN_LIKELY = 50;

type Hour = NonNullable<NonNullable<Results["weather"]>["data"]>["hours"][number];

/** "44°F, rain. Down to 37°F at 9 AM." Only hours still to come count. */
export function outlook(hours: Hour[], now: number): string | null {
  const ahead = hours.filter((hour) => Date.parse(hour.end) > now);
  const current = ahead[0];
  if (!current || Date.parse(current.time) > now) return null;
  const at = (hour: Hour) => format(hour.time, { hour: "numeric" });
  const words = [`${current.temp_f}°F, ${current.forecast.toLowerCase()}.`];
  const coldest = ahead.reduce((a, b) => (b.temp_f < a.temp_f ? b : a));
  const hottest = ahead.reduce((a, b) => (b.temp_f > a.temp_f ? b : a));
  if (hottest.temp_f >= HOT_F && hottest !== current) words.push(`Up to ${hottest.temp_f}°F at ${at(hottest)}.`);
  else if (coldest.temp_f < current.temp_f) words.push(`Down to ${coldest.temp_f}°F at ${at(coldest)}.`);
  if ((current.rain_percent ?? 0) < RAIN_LIKELY) {
    const rain = ahead.find((hour) => (hour.rain_percent ?? 0) >= RAIN_LIKELY);
    if (rain) words.push(`Rain or snow likely from ${at(rain)}.`);
  }
  return words.join(" ");
}

export function Conditions({ weather, daylight, fires }: Pick<Results, "weather" | "daylight" | "fires">) {
  const now = useEachMinute();
  const text = weather?.data && outlook(weather.data.hours, now);
  const sunset = daylight?.data?.sunset;
  const left = sunset ? Date.parse(sunset) - now : 0;
  return (
    <section aria-label="Weather and daylight" className="pad conditions">
      {weather?.data?.alerts.filter((alert) => !alert.ends || Date.parse(alert.ends) > now)
        .map((alert, i) => <p key={i} className="alert">{alertText(alert)}</p>)}
      <Fires fires={fires} quiet />
      {left > 0 && left <= 2 * 3600000 && (
        <p className="alert">{`${Math.round(left / 60000)} min of daylight left. Sunset at ${clock(sunset!)}`}</p>
      )}
      <p>{text || (weather?.data ? "The forecast is out of date." : "Weather didn't load.")}</p>
      {weather?.data && (
        <p className="small">{`National Weather Service, ${ago(weather.fetched_at)}${weather.stale ? ", couldn't refresh" : ""}`}</p>
      )}
    </section>
  );
}
