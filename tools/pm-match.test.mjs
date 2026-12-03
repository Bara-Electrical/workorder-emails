#!/usr/bin/env node
// Regression tests for matchContact() — run with: npm test
//
// Chalk Property's work orders name the PM as "Firstname Lastname - Chalk Property", which
// never matched the Aroflo contact "Firstname Lastname", so every Chalk job came through with
// no PM. Same harness as the other tools/*.test.mjs files: the functions are lifted out of
// index.js and run alone. Names below are made up.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src  = fs.readFileSync(path.join(here, "..", "index.js"), "utf8").replace(/\r\n/g, "\n");
function lift(signature) {
  const i = src.indexOf(signature);
  if (i === -1) throw new Error(`index.js no longer contains ${signature}`);
  return src.slice(i, src.indexOf("\n}\n", i) + 3);
}
const code = lift("function pmNameVariants(pmName)") + lift("function matchContact(contacts, pmName)");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-match-"));
const tmp = path.join(tmpDir, "extracted.mjs");
fs.writeFileSync(tmp, code + "\nexport { matchContact };\n");
const { matchContact } = await import(pathToFileURL(tmp).href);
process.on("exit", () => fs.rmSync(tmpDir, { recursive: true, force: true }));

const contacts = [
  { userid: "A", givennames: "Clara", surname: "Yates" },
  { userid: "B", givennames: "Kathy", surname: "Combs" },
  { userid: "C", givennames: "Deborah", surname: "Jeffs" },
  { userid: "D", givennames: "Jess", surname: "Rossi" },
  { userid: "E", givennames: "Old", surname: "Archived", archived: "true" },
  { userid: "F", givennames: "Sam", surname: "Lee" },
  { userid: "G", givennames: "Samantha", surname: "Lee" },
];

const results = [];
const check = (name, pm, expected) => {
  const got = matchContact(contacts, pm)?.userid ?? null;
  results.push({ name, ok: got === expected, detail: `got ${got}, expected ${expected}` });
};

check("plain name still matches", "Clara Yates", "A");
check("agency suffix after a dash", "Clara Yates - Chalk Property", "A");
check("agency suffix after an en dash", "Kathy Combs – Chalk Property", "B");
check("agency suffix after a pipe", "Kathy Combs | Chalk Property", "B");
check("agency in brackets", "Kathy Combs (Chalk Property)", "B");
check("agency after a comma", "Kathy Combs, Chalk Property", "B");
check("short first name, same surname", "Deb Jeffs - Chalk Property", "C");
check("longer first name, same surname", "Jessica Rossi", "D");
check("archived contact never matched", "Old Archived", null);
check("two contacts fit the loose match: none picked", "Sa Lee", null);
check("exact first name still wins over the loose match", "Sam Lee", "F");
check("unknown person", "Nobody Here - Chalk Property", null);
check("empty name", "", null);

let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : ` — ${r.detail}`}`);
  if (!r.ok) failed++;
}
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) process.exit(1);
