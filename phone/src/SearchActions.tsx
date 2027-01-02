// What the rescuer can say. One main button; "I can't go" under it; "I found them" apart.

import { useRef } from "react";
import { View as Box } from "react-native";

import { say, UNDO_MS } from "./duty";
import type { Kind } from "./db";
import { flush } from "./sync";
import { Button, useLook } from "./theme";
import type { View } from "./useDuty";
import type { Fix } from "./useLocation";

const NEXT = {
  offered: ["I'm heading there", "heading"],
  going: ["I'm here", "arrived"],
  searching: ["Area searched", "searched"],
  waiting: null,
} as const;
// A new button in the same place ignores presses this long, so a double tap says one thing.
const SETTLE_MS = 700;

interface Props {
  view: View;
  fix: Fix | null;
  onFound: () => void;
}

const useSay = ({ view, fix }: Pick<Props, "view" | "fix">) => (kind: Kind) => {
  say(view.session.rescuer, kind, fix);
  void flush(true);
  // Sent as soon as it can no longer be undone. With the screen locked the next position does it.
  if (kind === "searched") setTimeout(() => void flush(true), UNDO_MS + 100);
};

export function MainAction({ view, fix, onFound }: Props) {
  const send = useSay({ view, fix });
  const shown = useRef({ phase: view.phase, at: 0 });
  if (shown.current.phase !== view.phase) shown.current = { phase: view.phase, at: Date.now() };
  if (view.mine) return <Button label="Show the coordinates" kind="go" onPress={onFound} />;
  const next = NEXT[view.phase];
  if (!next) return null;
  const [label, kind] = next;
  return (
    <Button key={kind} label={label} kind="go" onPress={() => {
      if (Date.now() - shown.current.at > SETTLE_MS) send(kind);
    }} />
  );
}

export function CantGo({ view, fix }: Pick<Props, "view" | "fix">) {
  const send = useSay({ view, fix });
  if (view.mine || view.phase !== "offered") return null;
  return <Button label="I can't go" onPress={() => send("cant_go")} />;
}

/** Set apart from the main button, so that it isn't pressed by mistake. */
export function FoundAction({ view, onFound }: Pick<Props, "view" | "onFound">) {
  const { colors } = useLook();
  if (view.mine) return null;
  return (
    <Box style={{ borderTopWidth: 1, borderColor: colors.line, paddingTop: 12, marginTop: 4 }}>
      <Button label="I found them" onPress={onFound} />
    </Box>
  );
}
