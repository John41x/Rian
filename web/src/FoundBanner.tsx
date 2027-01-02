// Someone has reported finding them. It stays until the search is over.

import { useState } from "react";
import { clock } from "./format";
import type { Found } from "./search";

export function FoundBanner({ found, onShow }: { found: Found; onShow: () => void }) {
  const [copied, setCopied] = useState("");
  const coordinates = found.lat === null || found.lon === null
    ? null : `${found.lat.toFixed(5)}, ${found.lon.toFixed(5)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(coordinates!);
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy");
    }
  }

  return (
    <div id="found">
      <p role="alert" className="found-who"><bdi>{found.name}</bdi> found them at {clock(found.at)}</p>
      {coordinates ? (
        <>
          <p className="coords">{coordinates}</p>
          {found.accuracy_m !== null && <p>{`within ${Math.round(found.accuracy_m)} m`}</p>}
          <div className="found-actions">
            <button type="button" className="secondary" onClick={copy}>Copy</button>
            <button type="button" className="secondary" onClick={onShow}>Show on map</button>
            <span role="status">{copied}</span>
          </div>
        </>
      ) : <p>Their phone sent no position.</p>}
    </div>
  );
}
