// "I found something": what, then the few things that matter, then send.

import { useState } from "react";
import { FIND } from "../examples";
import { pointAt } from "../geo";
import { go } from "../route";
import { Choices, Primary, Screen } from "./parts";

const KINDS: [string, string, string][] = [
  ["hiker", "Found the hiker", "The missing person is here"],
  ["item", "Found an item", "Clothing, gear or a track"],
  ["heard", "Heard or saw something", "A voice, a whistle or a light"],
];
const CONDITIONS: Record<string, string> = { talking: "Talking", hurt: "Hurt", silent: "Not responding" };
const [LON, LAT] = pointAt("main", FIND.at);

const Coordinates = () => (
  <p className="coordinates" aria-label="Your coordinates">
    <span>{LAT.toFixed(5)} N</span>
    <span>{Math.abs(LON).toFixed(5)} W</span>
  </p>
);
const Place = () => <p className="place">{FIND.place}. GPS accurate to {FIND.accuracy} m.</p>;

export interface Report { note: string; photo: string }

export function Found({ step, condition, signal, report, setReport }: {
  step?: string;
  condition?: string;
  signal: boolean;
  report: Report;
  setReport: (report: Report) => void;
}) {
  const [sentKind, setSentKind] = useState("");
  const send = () => {
    setSentKind(step ?? "");
    go("found/sent");
  };

  if (step === "sent") {
    return (
      <Screen back="found" title={signal ? "Sent" : "Saved. Will send when you have signal."}
        actions={<Primary onClick={() => { setReport({ note: "", photo: "" }); go("go"); }}>Back to the trail</Primary>}>
        <p className="lead">{signal ? "The leader can see it." : "Keep this app open. You can keep walking."}</p>
        {sentKind === "hiker" && (
          <>
            <p className="lead">Stay with them.</p>
            <Coordinates />
          </>
        )}
      </Screen>
    );
  }
  if (step === "hiker" && !CONDITIONS[condition ?? ""]) {
    return (
      <Screen back="found" title="How are they?">
        <Choices onChoose={(value) => go(`found/hiker/${value}`)}
          list={Object.entries(CONDITIONS).map(([value, title]) => [value, title])} />
      </Screen>
    );
  }
  if (step === "hiker") {
    return (
      <Screen back="found/hiker" title={`Found, ${CONDITIONS[condition!].toLowerCase()}`}
        actions={<Primary onClick={send}>Send</Primary>}>
        <p className="call">If you have signal, call 911 now.</p>
        <p className="lead">Read these out over the radio.</p>
        <Coordinates />
        <Place />
      </Screen>
    );
  }
  if (step === "item" || step === "heard") {
    return (
      <Screen back="found" title={step === "item" ? "Found an item" : "Heard or saw something"}
        actions={<Primary onClick={send}>Send</Primary>}>
        <label className="photo-button">
          {report.photo ? `Photo added: ${report.photo}` : "Add a photo (optional)"}
          <input type="file" accept="image/*" onChange={(e) => setReport({ ...report, photo: e.target.files?.[0]?.name ?? "" })} />
        </label>
        <label className="note-label" htmlFor="note">Short note (optional)</label>
        <textarea id="note" rows={3} maxLength={200} value={report.note}
          onChange={(e) => setReport({ ...report, note: e.target.value })} />
        <Place />
      </Screen>
    );
  }
  return (
    <Screen back="go" title="What did you find?">
      <Choices onChoose={(value) => go(`found/${value}`)} list={KINDS} />
    </Screen>
  );
}
