// Mock incident store: held in memory and gone on reload.
// The real API replaces this file and keeps the same interface.

export interface Spot {
  lat: number;
  lon: number;
}

export interface NewIncident {
  report: string;
  reportedBy: string;
  occurredAt: string; // UTC
  spot: Spot;
}

export interface Incident extends NewIncident {
  id: string;
  loggedBy: string;
  loggedAt: string; // UTC
}

export interface User {
  email: string;
}

export interface IncidentStore {
  signIn(email: string, password: string): Promise<User>;
  listIncidents(): Promise<Incident[]>; // newest event first
  addIncident(incident: NewIncident): Promise<Incident>;
}

function memoryStore(): IncidentStore {
  const incidents: Incident[] = [];
  let email = "";
  return {
    // The mockup accepts any password and keeps only the email.
    async signIn(address) {
      email = address;
      return { email };
    },
    async listIncidents() {
      return [...incidents].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    },
    async addIncident(incident) {
      const saved = {
        ...incident,
        id: String(incidents.length + 1),
        loggedBy: email,
        loggedAt: new Date().toISOString(),
      };
      incidents.push(saved);
      return saved;
    },
  };
}

export const store = memoryStore();
