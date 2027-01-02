// What the panel under the map says during a search.

import { View as Box } from "react-native";

import { undo, undoable } from "./duty";
import { fromSeen, size } from "./geo";
import { distance, foundWords } from "./headline";
import { Button, T, useLook } from "./theme";
import type { View } from "./useDuty";
import type { Fix } from "./useLocation";

interface Props {
  view: View;
  fix: Fix | null;
  now: number;
  /** Signal, and the service answering. */
  online: boolean;
}

export function SearchWords({ view, fix, now, online }: Props) {
  const { colors } = useLook();
  const { phase, after, duty: { area }, team, said, mine, session } = view;

  if (mine) {
    return (
      <T size={20} accessibilityLiveRegion="polite">
        {mine.sent === 1 ? "Sent to the leader. Stay with them." : "Saved, not sent yet. Stay with them."}
      </T>
    );
  }
  const found = team.found && phase !== "waiting"
    ? <T size={20} strong color={colors.warn} accessibilityLiveRegion="assertive">{foundWords(team.found)}</T> : null;
  if (phase === "offered" && area) {
    return (
      <Box accessibilityLiveRegion="polite" style={{ gap: 4 }}>
        {found}
        <T size={32} strong>{area.name}</T>
        <T size={20} strong>{distance(view, fix, now)}</T>
        <T size={20}>{size(area)}</T>
        <T>{fromSeen(area.near_m, area.far_m)}</T>
      </Box>
    );
  }
  if (phase !== "waiting") return found;

  const sentAll = (kind: "searched" | "cant_go") =>
    said.find((r) => r.kind === kind && r.assignment_id === area?.id)?.sent ?? 1;
  const held = undoable(said, now);
  const waitingToSend = online ? "Saved. Sending…" : "Saved. Will send when there's signal.";
  return (
    <Box accessibilityLiveRegion="polite" style={{ gap: 8 }}>
      {team.found && (
        <T size={20}>{team.found.lat === null ? "No position was sent with it." : "The place is marked on the map."}</T>
      )}
      {after === "searched" && (
        <T size={20}>{sentAll("searched") === 1 ? "The leader knows the area is searched."
          : held && online ? "Saved. Sending in a few seconds." : "Saved. Will send when there's signal."}</T>
      )}
      {held && <Button label="Undo" onPress={() => undo(session.rescuer)} />}
      {after === "declined" && (
        <T size={20}>{sentAll("cant_go") === 1 ? "The leader knows you can't go."
          : online ? waitingToSend : "The leader will see you can't go once you have signal."}</T>
      )}
      <T size={20}>{online ? "Stay where you are. Your phone will show the area here."
        : "New areas need signal. Call the leader on the radio if this takes long."}</T>
    </Box>
  );
}

/** Whether what has been said is out. Null when there is nothing to add to the track's line. */
export function reportStatus(view: View, online: boolean, now: number): { text: string; warn: boolean } | null {
  if (view.said.some((r) => r.sent === 2)) {
    return { text: "The service didn't take your report. Call the leader on the radio.", warn: true };
  }
  // While waiting, and after a find, the panel says it already.
  if (view.phase === "waiting" || view.mine) return null;
  if (!view.said.some((r) => r.sent === 0 && r.hold_until <= now)) return null;
  return online ? { text: "Saved. Sending…", warn: false }
    : { text: "Saved. Will send when there's signal.", warn: true };
}
