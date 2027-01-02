// Times are stored in UTC and shown in the trail's time zone.

export const TIME_ZONE = "America/Phoenix";

export const format = (iso: string | number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, ...options }).format(new Date(iso));

export const clock = (iso: string) => format(iso, { hour: "numeric", minute: "2-digit" });

export function ago(iso: string) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} d ago`;
}

// "Today 3:40 PM", or "Dec 30, 3:40 PM" for another day.
export function dayAndTime(iso: string) {
  const day = (value: string | number) =>
    format(value, { year: "numeric", month: "short", day: "numeric" });
  if (day(iso) === day(Date.now())) return `Today ${clock(iso)}`;
  const year = (value: string | number) => format(value, { year: "numeric" });
  return format(iso, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    ...(year(iso) !== year(Date.now()) && { year: "numeric" }),
  });
}

// The trail zone's wall clock at an instant, in the form a datetime-local input uses.
export function toZoneInput(time: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(time);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

// The reverse: a wall-clock value in the trail zone to a UTC time. NaN if incomplete.
export function fromZoneInput(value: string) {
  const asUtc = Date.parse(`${value}Z`);
  if (Number.isNaN(asUtc)) return NaN;
  const offset = (time: number) => Date.parse(`${toZoneInput(time)}Z`) - time;
  return asUtc - offset(asUtc - offset(asUtc));
}

export const isWeb = (url: string | undefined): url is string => /^https?:\/\//i.test(url ?? "");

// Miles from a point to the nearest part of any line. Flat-earth maths is fine this close.
export function milesToLines(point: { lat: number; lon: number }, lines: number[][][]) {
  const scale = Math.cos((point.lat * Math.PI) / 180);
  const xy = ([lon, lat]: number[]) =>
    [(lon - point.lon) * scale * 69.17, (lat - point.lat) * 69.17];
  let best = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = xy(line[i - 1]);
      const [bx, by] = xy(line[i]);
      const dx = bx - ax;
      const dy = by - ay;
      const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(ax + along * dx, ay + along * dy));
    }
  }
  return best;
}
