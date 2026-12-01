/**
 * E19 / E46 / E48 guard (Phase 0 estimate-engine test pass): PHI-like field names in cross-product event schemas.
 * Founder rule: no PHI or secrets in GENERAL cross-product event payloads; clinical data travels only in consent-bound, purpose-limited events or by
 * signed, scoped API retrieval. This is a RATCHET, not an approval: `phi-events-baseline.json` lists every event schema that today declares a PHI-like
 * field. Those events need a documented consent/purpose basis (review item), and the set may only shrink or be extended by a reviewed change to the
 * baseline. A new event, or a new PHI-like field on an existing event, fails here until someone reviews it.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../events/", import.meta.url);
const PHI = /(^|[a-z])(name|fullname|firstname|lastname|phone|email|nationalid|national_id|dob|dateofbirth|birth|address|diagnos|complaint|soap|subjective|objective|assessment|medication|drugname|allerg|photo|passport|mrn|insurance|notes?)($|[A-Z_])/i;
const SAFE_EXACT = new Set(["eventVersion", "tenantId", "correlationId"]);

function fields(node: any, out: Set<string>) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach((n) => fields(n, out)); return; }
  for (const [k, v] of Object.entries<any>(node.properties ?? {})) { out.add(k); fields(v, out); }
  for (const k of ["items", "oneOf", "anyOf", "allOf"]) if (node[k]) fields(node[k], out);
}

function current(): Record<string, string[]> {
  const res: Record<string, string[]> = {};
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".schema.json")).sort()) {
    const set = new Set<string>();
    fields(JSON.parse(readFileSync(new URL(f, dir), "utf8")), set);
    const hits = [...set].filter((k) => !SAFE_EXACT.has(k) && PHI.test(k)).sort();
    if (hits.length) res[f.replace(".schema.json", "")] = hits;
  }
  return res;
}

describe("PHI-like fields in event schemas (ratchet)", () => {
  const baseline: Record<string, string[]> = JSON.parse(readFileSync(new URL("./phi-events-baseline.json", import.meta.url), "utf8"));
  const now = current();

  it("no event gains a PHI-like field and no new event declares one without a reviewed baseline entry", () => {
    const added: string[] = [];
    for (const [ev, fs] of Object.entries(now)) for (const f of fs) if (!(baseline[ev] ?? []).includes(f)) added.push(`${ev}.${f}`);
    expect(added, "new PHI-like event fields need a consent/purpose review, then a baseline update").toEqual([]);
  });

  it("the baseline stays honest: entries that no longer exist are removed", () => {
    const stale: string[] = [];
    for (const [ev, fs] of Object.entries(baseline)) for (const f of fs) if (!(now[ev] ?? []).includes(f)) stale.push(`${ev}.${f}`);
    expect(stale).toEqual([]);
  });
});
