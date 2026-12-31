import assert from "node:assert/strict";
import { test } from "node:test";
import { sourcePacket, reviewSources, clients, SOURCE_POLICY } from "../scripts/import-source-review.mjs";

const raw = { head: "a".repeat(40), model: "Public landmark model, MIT", sources: "Geometry from a named public domain lidar dataset" };
const clear = { verdict: "clear", refs: ["model", "sources"], reason: "The source record covers the geometry." };
const low = { unsupported: .1, missing: .1, overlooked: .1 };

test("preview scopes the packet and keeps the head out of provider input", () => {
  const parsed = sourcePacket(raw);
  assert.equal(parsed.head, raw.head);
  assert.deepEqual(parsed.packet, { policy: SOURCE_POLICY, evidence: [{ ref: "model", text: raw.model }, { ref: "sources", text: raw.sources }] });
  for (const bad of [{ ...raw, head: "abc" }, { ...raw, body: "unreviewed PR text" }, { ...raw, sources: "Contact private@example.com" }, { ...raw, model: "a".repeat(8193) }]) {
    assert.throws(() => sourcePacket(bad));
  }
});

test("preview rejects recognizable credential assignments and private key headers", () => {
  for (const sources of ["DEEPSEEK_API_KEY=example", "TYPESAFE_API_KEY=example", '{\"password\": \"example\"}', "-----BEGIN PRIVATE KEY-----", "-----BEGIN OPENSSH PRIVATE KEY-----"]) {
    assert.throws(() => sourcePacket({ ...raw, sources }));
  }
});

test("DeepSeek drafts first and Jev gets that exact draft and its source evidence", async () => {
  const { head, packet } = sourcePacket(raw);
  const run = await reviewSources({ head, packet }, {
    draft: async p => { assert.equal(p, packet); return clear; },
    check: async (p, d) => { assert.equal(p, packet); assert.equal(d, clear); return low; },
  });
  assert.equal(run.head, head);
  assert.equal(run.stage, "verified-draft");
  assert.equal(run.verdict, "clear");
  assert.equal(run.advisory, true);
});

test("invalid, blank or invented references stop before Jev", async () => {
  for (const answer of [" ", { ...clear, refs: ["unseen"] }, { ...clear, refs: [] }, { ...clear, approve: true }]) {
    const run = await reviewSources(sourcePacket(raw), { draft: async () => answer, check: async () => assert.fail("unexpected Jev call") });
    assert.equal(run.stage, "invalid-draft");
    assert.equal(run.verdict, "needs-evidence");
  }
});

test("a missing evidence flag survives uncertainty and changes a clear to a handoff", async () => {
  const r = await reviewSources(sourcePacket({ ...raw, sources: null }), { draft: async () => clear, check: async () => ({ ...low, missing: .92, overlooked: .5 }) });
  assert.equal(r.verdict, "needs-evidence");
  assert.deepEqual(r.flags, ["missing"]);
  assert.deepEqual(r.uncertain, ["overlooked"]);
  assert.equal(r.draft.verdict, "clear");
});

test("uncertain or unavailable verification cannot clear a packet", async () => {
  for (const check of [async () => ({ ...low, missing: .5 }), async () => { throw Error("provider did not answer"); }, async () => ({ ...low, missing: NaN })]) {
    assert.equal((await reviewSources(sourcePacket(raw), { draft: async () => clear, check })).verdict, "needs-evidence");
  }
});

test("requests are bounded and credentials do not cross providers", async () => {
  const requests = [];
  const get = async (url, req) => {
    requests.push({ url, req });
    const data = url.includes("typesafe")
      ? { model: "jev-1.16.0", answers: Object.fromEntries(Object.entries(low).map(([k,v]) => [k, { noul: v }])) }
      : { model: "deepseek-v4-flash", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(clear) } }] };
    return new Response(JSON.stringify(data));
  };
  const provider = clients({ DEEPSEEK_API_KEY: "fake-ds", TYPESAFE_API_KEY: "fake-jev" }, get);
  assert.equal((await reviewSources(sourcePacket(raw), provider)).verdict, "clear");
  assert.deepEqual(requests.map(r => r.url), ["https://api.deepseek.com/chat/completions", "https://api.typesafe.ai/v1/systemone"]);
  assert.deepEqual(requests.map(r => r.req.headers.authorization), ["Bearer fake-ds", "Bearer fake-jev"]);
  assert.ok(requests.every(r => r.req.redirect === "error" && r.req.signal instanceof AbortSignal));
  assert.throws(() => clients({ TYPESAFE_API_KEY: "fake-jev", SOURCE_REVIEW_PROXY_PORT: "80/../" }, get));
});

test("the loopback route has its own key and does not fall back", async () => {
  const requests = [];
  const provider = clients({ DEEPSEEK_API_KEY: "fake-ds", TYPESAFE_API_KEY: "fake-jev", SOURCE_REVIEW_PROXY_PORT: "9338", SOURCE_REVIEW_PROXY_TOKEN: "fake-proxy" }, async (url, req) => {
    requests.push([url, req.headers.authorization]);
    return new Response(null, { status: 402 });
  });
  const r = await reviewSources(sourcePacket(raw), provider);
  assert.equal(r.stage, "draft-error");
  assert.deepEqual(requests, [["http://127.0.0.1:9338/v1/chat/completions", "Bearer fake-proxy"]]);
});
