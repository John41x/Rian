// The area, the others and what has been said, as the screens see them.

import { reports, type Report, type Session } from "./db";
import { progress, readDuty, readTeam, type Duty, type Phase, type Team } from "./duty";
import { useStored } from "./useSearch";

export interface View {
  session: Session;
  duty: Duty;
  team: Team;
  said: Report[];
  phase: Phase;
  after: Duty["after"];
  /** This rescuer's own "I found them". */
  mine: Report | null;
}

export function useDuty(session: Session | null): View | null {
  useStored();
  if (!session) return null;
  const duty = readDuty(session.rescuer);
  const said = reports(session.rescuer);
  return {
    session, duty, said, team: readTeam(session.rescuer), ...progress(duty, said),
    mine: said.find((r) => r.kind === "found") ?? null,
  };
}
