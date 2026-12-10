// SEC-151: a capsule's login (its SSH private key, that key's certificate and the desktop password) never goes into an
// agent's context. The agent drives the capsule through the tools and needs none of it. A login in a transcript opens
// a shell through the capsule's public SSH forward from anywhere, keeps working after the API key is revoked, and
// stays in every log and transcript of the run for as long as the capsule lives.

/** The fields of a capsule record that are its login. */
export const LOGIN_FIELDS: ReadonlySet<string> = new Set(["ephemeralSshKey", "ephemeralSshCert", "ephemeralPassword"]);

/** A JSON.stringify replacer that leaves a capsule's login out of any answer, at any depth. */
export function withoutLogin(key: string, value: unknown): unknown {
  return LOGIN_FIELDS.has(key) ? undefined : value;
}

/** What capsulate_get says in place of the login. */
export const LOGIN_NOTE =
  "Not given to agents: the SSH key and the desktop password. Drive the capsule with the capsulate tools; a person finds the login in the capsule's Connection panel in the dashboard.";
