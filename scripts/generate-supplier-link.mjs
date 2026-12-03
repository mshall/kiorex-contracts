// src/supplier-link.ts schemas -> openapi/kiorly-supplier-order-link.v1.openapi.json (1.43.0). Needs Node >= 23 (type stripping).
// test/supplier-link-1.41.test.ts fails if the committed file drifts from the schemas.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSupplierLinkOpenApi } from "./supplier-link-openapi.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const S = await import(join(root, "src/supplier-link.ts"));
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
writeFileSync(join(root, "openapi/kiorly-supplier-order-link.v1.openapi.json"), JSON.stringify(buildSupplierLinkOpenApi(S, version), null, 2) + "\n");
console.log("generated openapi/kiorly-supplier-order-link.v1.openapi.json");
