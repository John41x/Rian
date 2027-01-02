// "I found them": make sure, then the coordinates to read out.

import { FOUND } from "../examples";
import { latLon, pointAt } from "../geo";
import { go } from "../route";
import { Primary, Screen } from "./parts";

export function Found({ sent, signal }: { sent: boolean; signal: boolean }) {
  if (!sent) {
    return (
      <Screen title="You found the missing hiker?" actions={
        <>
          {/* Replaced, so the browser's back button doesn't ask again. */}
          <Primary onClick={() => go("found/sent", true)}>Yes, I found them</Primary>
          <button type="button" className="plain" onClick={() => history.back()}>Not yet, go back</button>
        </>
      } />
    );
  }
  return (
    <Screen title={signal ? "Sent to the leader" : "Saved, not sent yet"}>
      <p className="lead">{signal ? "Stay with them." : "Will send when there's signal. Keep this app open and stay with them."}</p>
      <p className="call">If you have signal, call 911 now.</p>
      <p className="lead">Read these out over the radio.</p>
      <p className="coordinates" aria-label="Your coordinates">
        {latLon(pointAt("main", FOUND.at)).map((words) => <span key={words}>{words}</span>)}
      </p>
      <p className="place">{FOUND.place}. GPS accurate to {FOUND.accuracy} m.</p>
    </Screen>
  );
}
