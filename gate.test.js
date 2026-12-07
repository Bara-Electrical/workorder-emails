import { test } from "node:test";
import assert from "node:assert/strict";
import * as gateExtras from "./gate.js";
import {
  gateMode, gateApplies, siteLine, propertyCheck, upsertGateRecord, pendingDecisions, GateHold, duplicatePrompt,
  GATE_TEST_CATEGORY, GATE_CONTINUE_CATEGORY, carryGateContinue,
  ClientHold, clientPickPrompt, carryClientPicked, CLIENT_PICKED_CATEGORY, dashboardClients, clientContext, gateRecord,
} from "./gate.js";

const env = { DASHBOARD_URL: "https://dash.test/", DASHBOARD_API_SECRET: "s3cret" };

// A scripted fetch: each call pops the next reply; the log records what was asked.
function scripted(replies) {
  const log = [];
  const f = async (url, init = {}) => {
    log.push({ url: String(url), method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body });
    const r = replies.shift();
    if (!r) throw new Error(`unexpected fetch ${url}`);
    return { ok: r.status < 300, status: r.status, text: async () => r.body ?? "", json: async () => JSON.parse(r.body) };
  };
  return { f, log };
}

test("gateMode defaults to off and falls back to off on an unknown value", () => {
  assert.equal(gateMode({}), "off");
  assert.equal(gateMode({ WORKORDER_GATE: "" }), "off");
  assert.equal(gateMode({ WORKORDER_GATE: "tagged" }), "tagged");
  assert.equal(gateMode({ WORKORDER_GATE: " ON " }), "on");
  assert.equal(gateMode({ WORKORDER_GATE: "maybe" }), "off");
});

test("gateApplies: off never, tagged only with Gate Test, on always — Gate: Continue disables all", () => {
  const plain = ["Bara AI"], tagged = ["Bara AI", GATE_TEST_CATEGORY], cont = [GATE_CONTINUE_CATEGORY];
  const matrix = [
    ["off",    plain,  false], ["off",    tagged, false], ["off",    [...tagged, ...cont], false],
    ["tagged", plain,  false], ["tagged", tagged, true],  ["tagged", [...tagged, ...cont], false],
    ["on",     plain,  true],  ["on",     tagged, true],  ["on",     [...plain, ...cont],  false],
  ];
  for (const [mode, cats, want] of matrix) assert.equal(gateApplies(mode, cats), want, `${mode} × ${cats.join("+")}`);
  assert.equal(gateApplies("on", undefined), true);
});

test("duplicatePrompt names the first recent job, the site and the date, with two answers", () => {
  const prompt = duplicatePrompt({
    site: "22 Macey Close, Rivervale",
    recentJobs: [
      { jobNumber: "107618", taskType: "Callout", requestedAt: "2026-09-12T00:00:00.000Z" },
      { jobNumber: "107615" },
    ],
  });
  assert.equal(prompt.question, "I found job 107618 (Callout) at 22 Macey Close, Rivervale, raised on 12/09/2026, and 1 more. Is this work order for a new job, or the same one?");
  assert.deepEqual(prompt.answers.map(a => [a.id, a.effect, a.primary === true]), [["CONTINUE", "CONTINUE", true], ["STOP", "STOP", false]]);
  assert.equal(prompt.answers[1].then, "Not created — treated as the same job as 107618.");
  assert.equal(duplicatePrompt({ recentJobs: [] }).question, "Something needs checking before I create this job at this property. Create it, or leave it?");
});

test("siteLine orders Split, Ducted, Evaporative, omits zeros, and is empty with nothing", () => {
  assert.equal(siteLine({ Evaporative: 1, Split: 2, Ducted: 1 }), "Site: 2× Split, 1× Ducted, 1× Evaporative");
  assert.equal(siteLine({ Split: 2, Ducted: 0 }), "Site: 2× Split");
  assert.equal(siteLine({ units: { Ducted: 1 } }), "Site: 1× Ducted");
  assert.equal(siteLine({}), "");
  assert.equal(siteLine(null), "");
});

test("propertyCheck GETs with the bearer and returns the body", async () => {
  const body = { locationId: "L1", recentJobs: [{ jobNumber: "107620" }], aircon: { units: { Split: 1 } } };
  const { f, log } = scripted([{ status: 200, body: JSON.stringify(body) }]);
  assert.deepEqual(await propertyCheck({ aroFloLocationId: "JiQq==", clientAroFloId: "C1", street: "2 Nardoo Way", suburb: "Maddington" }, { fetchImpl: f, env }), body);
  assert.equal(log[0].url, "https://dash.test/api/property-check?aroFloLocationId=JiQq%3D%3D&clientAroFloId=C1&street=2+Nardoo+Way&suburb=Maddington");
  assert.equal(log[0].headers.Authorization, "Bearer s3cret");
});

test("propertyCheck throws on a non-200 and when the dashboard is not configured", async () => {
  const { f } = scripted([{ status: 503, body: "down" }]);
  await assert.rejects(propertyCheck({ aroFloLocationId: "x" }, { fetchImpl: f, env }), /Property check failed: 503 down/);
  await assert.rejects(propertyCheck({ aroFloLocationId: "x" }, { fetchImpl: f, env: {} }), /DASHBOARD_URL/);
});

test("upsertGateRecord PUTs the fields as JSON with the bearer", async () => {
  const { f, log } = scripted([{ status: 200, body: "{}" }]);
  await upsertGateRecord({ messageId: "m1", status: "CHECKED" }, { fetchImpl: f, env });
  assert.equal(log[0].method, "PUT");
  assert.equal(log[0].url, "https://dash.test/api/workorder-gate");
  assert.equal(log[0].headers.Authorization, "Bearer s3cret");
  assert.deepEqual(JSON.parse(log[0].body), { messageId: "m1", status: "CHECKED" });
});

test("pendingDecisions reads the dashboard's { items } and tolerates an empty body", async () => {
  const { f, log } = scripted([
    { status: 200, body: JSON.stringify({ items: [{ messageId: "a" }] }) },
    { status: 200, body: JSON.stringify({}) },
  ]);
  assert.deepEqual(await pendingDecisions("CONTINUED", { fetchImpl: f, env }), [{ messageId: "a" }]);
  assert.deepEqual(await pendingDecisions("STOPPED", { fetchImpl: f, env }), []);
  assert.equal(log[0].url, "https://dash.test/api/workorder-gate/pending?status=CONTINUED");
});

test("GateHold is an Error carrying the checks", () => {
  const hold = new GateHold({ recentJobs: [{ jobNumber: "1" }], aircon: { Split: 1 } });
  assert.ok(hold instanceof Error);
  assert.equal(hold.recentJobs.length, 1);
  assert.deepEqual(hold.aircon, { Split: 1 });
  assert.match(hold.message, /1 recent job/);
});

test("carryGateContinue: a Continue on the picked-up email survives the status strip", () => {
  const picked = ["Bara AI", GATE_CONTINUE_CATEGORY];
  const fetched = ["Bara AI", "Reading email"];
  const carried = carryGateContinue(picked, fetched);
  assert.deepEqual(carried, ["Bara AI", "Reading email", GATE_CONTINUE_CATEGORY]);
  assert.equal(gateApplies("on", carried), false);
  assert.deepEqual(carryGateContinue(["Bara AI"], fetched), fetched);
  assert.deepEqual(carryGateContinue(picked, carried), carried);
});

test("duplicatePrompt names the order number when the same order is already a job", () => {
  const p = duplicatePrompt({ orderNumber: "8252", sameOrder: [{ jobNumber: "107305" }], recentJobs: [{ jobNumber: "107305" }] });
  assert.match(p.question, /^Job 107305 already has order number 8252\./);
  assert.equal(p.answers.find(a => a.id === "STOP").then, "Not created — treated as the same job as 107305.");
});

test("propertyCheck passes the order number", async () => {
  let asked = "";
  await propertyCheck({ street: "1 Main St", orderNumber: "8252" }, { env, fetchImpl: async (url) => { asked = url; return { ok: true, json: async () => ({}) }; } });
  assert.match(asked, /orderNumber=8252/);
});

test("carryClientPicked: a pick on the picked-up email survives the status strip", () => {
  const fetched = ["Bara AI"];
  assert.deepEqual(carryClientPicked(["Bara AI", CLIENT_PICKED_CATEGORY], fetched), ["Bara AI", CLIENT_PICKED_CATEGORY]);
  assert.deepEqual(carryClientPicked(["Bara AI"], fetched), fetched);
  assert.deepEqual(carryClientPicked([CLIENT_PICKED_CATEGORY], [CLIENT_PICKED_CATEGORY]), [CLIENT_PICKED_CATEGORY]);
});

test("clientPickPrompt asks about the AI pick and keeps it out of the suggestions", () => {
  const ai = { aroFloId: "c", name: "Cooling Real Estate", reason: "letterhead" };
  const p = clientPickPrompt({
    extractedName: "Cooling Pty Ltd", from: "x@y", ai,
    suggestions: [{ aroFloId: "c", name: "Cooling Real Estate" }, { aroFloId: "1", name: "A" }, { aroFloId: "2", name: "B" }, { aroFloId: "3", name: "C" }, { aroFloId: "4", name: "D" }],
  });
  assert.equal(p.question, 'No client card is called "Cooling Pty Ltd". Is it Cooling Real Estate?');
  assert.deepEqual(p.suggestions.map(s => s.aroFloId), ["1", "2", "3"]);
  assert.equal(p.extractedName, "Cooling Pty Ltd");
});

test("clientPickPrompt: no AI pick, and a sender picked onto two cards before", () => {
  assert.match(clientPickPrompt({ extractedName: "Olifents" }).question, /Which client is this work order for\?$/);
  const twice = clientPickPrompt({ extractedName: "Austpro", askedBefore: [{ aroFloId: "1", name: "A" }, { aroFloId: "2", name: "B" }] });
  assert.match(twice.question, /put on 2 different cards before/);
});

test("ClientHold is an Error carrying the name, the AI pick and whether it was asked before", () => {
  const e = new ClientHold({ extractedName: "X", aiPick: "Y", alreadyAsked: true });
  assert.ok(e instanceof Error);
  assert.equal(e.name, "ClientHold");
  assert.deepEqual([e.extractedName, e.aiPick, e.alreadyAsked], ["X", "Y", true]);
});

test("dashboardClients and clientContext ask the dashboard with the secret", async () => {
  const { f, log } = scripted([
    { status: 200, body: JSON.stringify({ clients: [{ aroFloId: "a", name: "A", category: "Real Estate" }] }) },
    { status: 200, body: JSON.stringify({ picks: [], propertyCards: [] }) },
  ]);
  assert.deepEqual(await dashboardClients({ fetchImpl: f, env }), [{ aroFloId: "a", name: "A", category: "Real Estate" }]);
  await clientContext({ from: "pm@a.com", name: "A & B", street: "1 X St", suburb: "Como" }, { fetchImpl: f, env });
  assert.equal(log[0].url, "https://dash.test/api/workorder-gate/clients");
  assert.equal(log[1].url, "https://dash.test/api/workorder-gate/client-context?from=pm%40a.com&name=A+%26+B&street=1+X+St&suburb=Como");
  assert.equal(log[1].headers.Authorization, "Bearer s3cret");
});

test("gateRecord: a 404 is no record, other failures throw", async () => {
  const { f } = scripted([{ status: 404, body: "no record" }, { status: 200, body: JSON.stringify({ id: "r", clientAroFloId: "c" }) }, { status: 500, body: "boom" }]);
  assert.equal(await gateRecord("m1", { fetchImpl: f, env }), null);
  assert.equal((await gateRecord("m1", { fetchImpl: f, env })).clientAroFloId, "c");
  await assert.rejects(gateRecord("m1", { fetchImpl: f, env }), /500/);
});

test("isAutoReply: out-of-office subjects only", () => {
  const { isAutoReply } = gateExtras;
  assert.equal(isAutoReply("Automatic reply: Work Order 12762a-1153"), true);
  assert.equal(isAutoReply("Auto-Reply: Work order"), true);
  assert.equal(isAutoReply("Out of Office: Work order"), true);
  assert.equal(isAutoReply("Fw: Work Order 12762a-1153"), false);
  assert.equal(isAutoReply("RE: Automatic reply received"), false);
  assert.equal(isAutoReply(undefined), false);
});

test("pickThreadMessage: newest real message beats a newer auto-reply", () => {
  const { pickThreadMessage } = gateExtras;
  const fw   = { id: "fw",   subject: "Fw: Work Order 12762a-1153", receivedDateTime: "2026-12-07T10:32:29Z" };
  const auto = { id: "auto", subject: "Automatic reply: Work Order 12762a-1153", receivedDateTime: "2026-12-07T23:05:26Z" };
  const orig = { id: "orig", subject: "Work Order 12762a-1153", receivedDateTime: "2026-12-07T06:43:51Z" };
  assert.equal(pickThreadMessage([orig, auto, fw]).id, "fw");
  assert.equal(pickThreadMessage([auto]).id, "auto");
  assert.equal(pickThreadMessage([orig, fw]).id, "fw");
});
