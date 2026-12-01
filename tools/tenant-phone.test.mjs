#!/usr/bin/env node
// Tenant phone numbers — run with: npm test
// Job 111445 (24 Nov 2026): work order had +61451653665, the AI wrote 04151653665.

import assert from "node:assert/strict";
import { canonicalPhone, normaliseTenantPhone, checkTenantPhones } from "../tenantPhone.js";

let n = 0;
function t(name, fn) { fn(); n++; console.log("ok -", name); }

t("+61 mobile becomes 04 form", () => {
  assert.equal(normaliseTenantPhone("+61451653665"), "0451 653 665");
  assert.equal(normaliseTenantPhone("+61 433 948 803"), "0433 948 803");
  assert.equal(normaliseTenantPhone("61433948803"), "0433 948 803");
  assert.equal(normaliseTenantPhone("+61 (0)433 948 803"), "0433 948 803");
});

t("local forms", () => {
  assert.equal(normaliseTenantPhone("0412-345-678"), "0412 345 678");
  assert.equal(normaliseTenantPhone("412345678"), "0412 345 678");
  assert.equal(normaliseTenantPhone("(08) 9475 9622"), "08 9475 9622");
  assert.equal(normaliseTenantPhone("9205 6888"), "08 9205 6888");
});

t("overseas numbers kept", () => {
  assert.equal(normaliseTenantPhone("+919592573136"), "+919592573136");
});

t("job 111445: garbled number flagged, good one passes", () => {
  const source = "Tenant A +61451653665 tenant.a@example.com N/A Tenant B +61433948803";
  const r = checkTenantPhones("04151653665, 0433 948 803", source);
  assert.equal(r.contact, "04151653665, 0433 948 803");
  assert.equal(r.issues.length, 1);
  assert.match(r.issues[0], /04151653665/);
});

t("AI copying +61 as written gives clean numbers and no issues", () => {
  const source = "<td>+61451653665</td><td>x</td><td>+61433948803</td>";
  const r = checkTenantPhones("+61451653665, +61433948803", source);
  assert.equal(r.contact, "0451 653 665, 0433 948 803");
  assert.deepEqual(r.issues, []);
});

t("number in source with different formatting still matches", () => {
  const r = checkTenantPhones("0414152246", "contact tenant emma for access 0414 152 246 thanks");
  assert.deepEqual(r.issues, []);
  assert.equal(r.contact, "0414 152 246");
});

t("valid number not in work order is flagged", () => {
  const r = checkTenantPhones("0412 345 678", "Tenant: Bob 0412 345 679");
  assert.equal(r.issues.length, 1);
  assert.match(r.issues[0], /not in the work order/);
});

t("number next to a date in a table row", () => {
  const r = checkTenantPhones("0433948803", "Tenant B 0433 948 803 24/11/2026");
  assert.deepEqual(r.issues, []);
});

t("empty contact", () => {
  assert.deepEqual(checkTenantPhones("", "x"), { contact: null, issues: [] });
  assert.equal(canonicalPhone("n/a"), null);
});

console.log(`${n} tenant phone tests passed`);
