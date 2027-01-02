import { build } from "esbuild";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const bundle = await build({
  entryPoints: ["modules/documents/AssignmentPacket.tsx"],
  platform: "node",
  format: "cjs",
  write: false,
  bundle: true,
});
const mod = { exports: {} };
new Function("module", "exports", "require", bundle.outputFiles[0].text)(
  mod,
  mod.exports,
  createRequire(import.meta.url),
);
const { assemble } = mod.exports;
const p = {
  name: "Sample",
  home: "a",
  mapped: "a",
  confirmed: "a",
  state: "Confirmed",
  links: [],
  shifts: 0,
  payroll: ["Acme"],
  evidence: "SECRET",
  position: "Analyst",
  unit: "HQ",
};
const data = {
  today: "2027-01-02",
  companies: [
    { name: "Acme", id: "a", officers: [] },
    { name: "Studio", id: "b", officers: [] },
  ],
};
const d = {
  kind: "project",
  scope: "Produce a report",
  fee: "P100 per report",
  start: "2027-02-02",
  end: "2027-02-28",
  control: "independent",
  host: "b",
  evidence: "PRIVATE REFERENCE",
};
for (const [kind, n] of Object.entries({
  duties: 2,
  move: 1,
  support: 5,
  transfer: 2,
  project: 5,
})) {
  const result = assemble(
    p,
    { ...d, kind, control: kind === "support" ? "home" : "independent" },
    data,
  );
  assert.deepEqual(result.holds, []);
  assert.equal(result.pages.length, n);
  assert.equal(new Set(result.pages.map((x) => x.title)).size, n);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE REFERENCE|SECRET/);
  if (kind !== "project") assert(!JSON.stringify(result).includes(d.fee));
  if (["duties", "move"].includes(kind))
    assert(!JSON.stringify(result).includes("Studio"));
}
for (const patch of [
  { kind: "investigate" },
  { kind: "invalid" },
  { host: "a" },
  { host: "c" },
  { evidence: " " },
  { control: "direct" },
  { control: "home" },
  { fee: "" },
  { scope: "" },
  { start: "2027-02-30" },
  { end: "" },
  { end: "2027-01-10" },
  { start: "2026-01-01" },
]) {
  const r = assemble(p, { ...d, ...patch }, data);
  assert(r.holds.length);
  assert.equal(r.pages[0].title, "Evidence request for counsel");
}
for (const patch of [
  { state: "Payroll match" },
  { confirmed: null },
  { mapped: "b" },
  { stale: true },
  { shifts: 4 },
  { links: ["NTE issuer / Studio"] },
  { links: ["Org supervisor / Studio"] },
]) {
  assert(assemble({ ...p, ...patch }, d, data).holds.length);
}
assert.equal(
  assemble(p, { ...d, start: "2026-01-01", end: "2026-12-31" }, data).pages[1]
    .title,
  "Expired engagement review",
);
console.log(
  "PASS document sets, privacy, role changes, date limits, classification and expiry",
);
