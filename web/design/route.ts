// Each screen is a hash, so the browser's back button works.
import { useEffect, useState } from "react";

export function useRoute(fallback: string) {
  const read = () => location.hash.slice(1) || fallback;
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const changed = () => setRoute(read());
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  return route.split("/");
}

export function go(to: string, replace = false) {
  if (replace) location.replace(`#${to}`);
  else location.hash = to;
}
