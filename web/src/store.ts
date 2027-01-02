// Sign-in and the incident log, over the API.

import { API } from "./api";

export interface Spot {
  lat: number;
  lon: number;
}

// How sure the leader is that the person reported was the missing one. null: not a sighting.
export type Sure = "maybe" | "probably" | "certain";

export interface NewIncident {
  id: string; // made once per draft, so saving again can't log it twice
  report: string;
  reportedBy: string;
  occurredAt: string; // UTC
  spot: Spot;
  sighting: Sure | null;
}

export interface Incident extends NewIncident {
  loggedBy: string;
  loggedAt: string; // UTC
}

export interface User {
  email: string;
  name: string; // full name, or email when there is none
  leads: boolean; // may start and end searches
}

// status 0 means the server couldn't be reached.
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
  }
}

// Kept for this tab only: a reload stays signed in, closing the tab doesn't.
const KEY = "rian-session";

interface Session extends User {
  token: string;
}

function session(): Session | null {
  return JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Session | null;
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = session()?.token;
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      ...init,
      headers: { ...init.headers, ...(token && { Authorization: `Bearer ${token}` }) },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    // The API sends a sentence, or a list of field errors.
    const detail = typeof body?.detail === "string" ? body.detail : body?.detail?.[0]?.msg;
    throw new ApiError(response.status, String(detail ?? "").replace(/^Value error, /, ""));
  }
  return body as T;
}

export const post = <T>(path: string, body: object) => request<T>(path, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

interface Row {
  id: string;
  report: string;
  reported_by: string | null;
  occurred_at: string;
  sighting: Sure | null;
  lat: number;
  lon: number;
  logged_by: string;
  logged_at: string;
}

const incident = (row: Row): Incident => ({
  id: row.id,
  report: row.report,
  reportedBy: row.reported_by ?? "",
  occurredAt: row.occurred_at,
  spot: { lat: row.lat, lon: row.lon },
  sighting: row.sighting,
  loggedBy: row.logged_by,
  loggedAt: row.logged_at,
});

const log = (trail: string) => `/api/v1/trails/${encodeURIComponent(trail)}/incidents`;

export const store = {
  user(): User | null {
    const saved = session();
    return saved && { email: saved.email, name: saved.name, leads: saved.leads };
  },

  async signIn(email: string, password: string): Promise<User> {
    sessionStorage.removeItem(KEY);
    const { access_token: token, user } = await post<{
      access_token: string;
      user: { email: string; full_name: string | null; role: "ADMIN" | "LEADER" | "RESCUER" };
    }>("/api/v1/auth/login", { email, password });
    const signedIn = {
      email: user.email, name: user.full_name || user.email, leads: user.role !== "RESCUER",
    };
    sessionStorage.setItem(KEY, JSON.stringify({ ...signedIn, token }));
    return signedIn;
  },

  signOut() {
    sessionStorage.removeItem(KEY);
  },

  // Newest event first.
  async listIncidents(trail: string): Promise<Incident[]> {
    return (await request<Row[]>(log(trail))).map(incident);
  },

  async addIncident(trail: string, added: NewIncident): Promise<Incident> {
    return incident(await post<Row>(log(trail), {
      id: added.id,
      report: added.report,
      reported_by: added.reportedBy,
      occurred_at: added.occurredAt,
      sighting: added.sighting,
      ...added.spot,
    }));
  },

  async setSighting(trail: string, id: string, sighting: Sure | null): Promise<void> {
    await request(`${log(trail)}/${id}/sighting`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sighting }),
    });
  },
};
