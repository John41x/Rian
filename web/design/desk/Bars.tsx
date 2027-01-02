// What arrives from the field: a quiet note for a searched area, a calm bar for the hiker.

import { useEffect, useState } from "react";
import { FOUND, ME, SECTIONS } from "../examples";
import { latLon, pointAt } from "../geo";
import { TOP, type Search } from "./search";

export function Searched({ search }: { search: Search }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!search.searched) return;
    const timer = setTimeout(() => setGone(true), 8000);
    return () => clearTimeout(timer);
  }, [search.searched]);
  if (!search.searched || gone) return null;
  const now = search.sections.find((s) => s.id === TOP.id)!.percent;
  const before = SECTIONS.find((s) => s.id === TOP.id)!.percent;
  return <p className="toast quiet" role="status">{TOP.name} searched, {before}% to {now}%</p>;
}

export function FoundBar({ search }: { search: Search }) {
  const [copied, setCopied] = useState("");
  if (!search.hiker) return null;
  const spot = latLon(pointAt("main", FOUND.at)).join(", ");
  return (
    <div className="found-bar" role="status">
      <p><strong>{search.hiker === "ended" ? "Search ended. " : ""}{ME} found the hiker</strong>, 1 min ago</p>
      <p className="spot">{spot}</p>
      <button type="button" onClick={() => {
        navigator.clipboard.writeText(spot).then(() => setCopied("Copied"), () => setCopied("Couldn't copy"));
      }}>{copied || "Copy"}</button>
      {search.hiker === "found" && <button type="button" className="end" onClick={search.endSearch}>End search</button>}
    </div>
  );
}
