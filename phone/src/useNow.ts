import { useEffect, useState } from "react";

/** The current time, so that ages on screen keep up. Read again at `deadline` too, for
 *  something that has to go from the screen at that moment. */
export function useNow(deadline = 0) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const wait = deadline - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), wait + 50);
    return () => clearTimeout(timer);
  }, [deadline]);
  return now;
}
