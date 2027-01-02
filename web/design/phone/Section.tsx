// A section from offer to finish: waiting, the offer, going there and searching it.

import { LAST_SYNC_MINUTES, ME, RESCUERS, SECTIONS } from "../examples";
import { LENGTH, PLACES, walk } from "../geo";
import { Profile } from "../Profile";
import { go } from "../route";
import { TrailMap, type Look } from "../TrailMap";
import { Back, Primary, Screen } from "./parts";

const ahead = () => walk(RESCUERS.find((r) => r.name === ME)!.at, LENGTH);
const distance = () => `${ahead().miles.toFixed(1)} mi, ${ahead().climb} ft of climb`;

const FoundButton = () => <button type="button" className="plain" onClick={() => go("found")}>I found them</button>;

interface Conditions { look: Look; signal: boolean }

const NearMe = ({ look }: { look: Look }) => <div className="trail-map"><TrailMap key={look} look={look} phone waiting /></div>;

export function Wait({ name, declined, look, signal }: Conditions & { name: string; declined: boolean }) {
  const answer = signal ? "The leader knows you can't go." : "No signal. The leader will see you can't go once you have it.";
  return (
    <Screen back="join/location" title={declined ? "Wait for another section" : "Wait for your first section"} actions={<FoundButton />}>
      <p className="lead">{declined ? answer : `You joined as ${name.trim() || ME}.`}</p>
      <p className="lead">{signal ? "Stay where you are. Your phone will show the section here."
        : "New sections need signal. Call the leader on the radio if this takes long."}</p>
      <NearMe look={look} />
    </Screen>
  );
}

export function Offer({ onDecline }: { onDecline: () => void }) {
  const section = SECTIONS.find((s) => s.id === "upper")!;
  return (
    <Screen back="wait" title="New section" actions={
      <>
        <Primary onClick={() => go("go")}>I'm heading there</Primary>
        <button type="button" className="plain" onClick={() => { onDecline(); go("wait"); }}>I can't go</button>
      </>
    }>
      <p className="where">{section.name}</p>
      <p className="lead">{distance()} from you</p>
      <p className="lead why">{section.reasons[0].text}.</p>
      <Profile from={PLACES.middle.from} height={144} me={ME} />
    </Screen>
  );
}

export function Trail({ arrived, look, signal, onSearched }: Conditions & { arrived: boolean; onSearched: () => void }) {
  return (
    <>
      <div className="trail-head">
        <div>
          <h1>{arrived ? "Search" : "Go"} up to the saddle</h1>
          <p>{distance()}</p>
        </div>
        <Back to={arrived ? "go" : "new"} />
      </div>
      <div className="trail-map"><TrailMap key={look} look={look} phone /></div>
      <section aria-label="Your stretch of trail">
        <Profile from={PLACES.middle.from} height={144} me={ME} />
      </section>
      <footer>
        <p className="status" role="status">
          {signal ? <><strong className="on">Connected.</strong> Your track is shared.</>
            : <><strong>No signal.</strong> Your track is being saved.<span>Last sync {LAST_SYNC_MINUTES} min ago</span></>}
        </p>
        {arrived
          ? <Primary key="searched" onClick={() => { onSearched(); go("done"); }}>Area searched</Primary>
          : <Primary key="here" onClick={() => go("go/arrived")}>I'm here</Primary>}
        <div className="apart"><FoundButton /></div>
      </footer>
    </>
  );
}

export function Thanks({ look, signal, onUndo }: Conditions & { onUndo: (() => void) | null }) {
  return (
    <Screen title="Thank you. Wait for the next section" actions={<FoundButton />}>
      <p className="lead">{signal ? "The leader knows the area is searched." : "Saved. Will send when there's signal."}</p>
      {onUndo && <button type="button" className="plain undo" onClick={onUndo}>Undo</button>}
      <p className="lead">Stay on the trail and keep your light on.</p>
      <NearMe look={look} />
    </Screen>
  );
}
