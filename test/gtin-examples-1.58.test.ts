import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EVENT_EXAMPLES, isValidGtin } from "../src/index.js";

// 1.58.1: every GTIN in the published examples (types, event examples, fixtures) passes the GS1 check digit, so a consumer validating them never rejects our own samples.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? files(p) : f.endsWith(".json") ? [p] : []; });
const gtins = (o: unknown, where: string, out: [string, string][]) => {
  if (Array.isArray(o)) o.forEach((x, i) => gtins(x, `${where}[${i}]`, out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { if (/gtin/i.test(k) && typeof v === "string") out.push([`${where}.${k}`, v]); else gtins(v, `${where}.${k}`, out); }
};

describe("example GTINs pass the GS1 check digit", () => {
  it("in types, events, openapi and fixtures, and in the generated event examples", () => {
    const found: [string, string][] = [];
    for (const d of ["types", "events", "openapi", "fixtures"]) for (const f of files(path.join(root, d))) gtins(JSON.parse(readFileSync(f, "utf8")), path.relative(root, f), found);
    gtins(EVENT_EXAMPLES, "EVENT_EXAMPLES", found);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(([, g]) => /^\d{8}$|^\d{12,14}$/.test(g) && !isValidGtin(g))).toEqual([]);
  });
  it("the check digit itself", () => {
    expect(isValidGtin("06223000000014")).toBe(true);
    expect(isValidGtin("06223000000017")).toBe(false);
  });
});
