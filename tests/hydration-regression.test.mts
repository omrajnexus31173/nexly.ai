import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { formatDateDeterministic, formatDateTimeDeterministic, formatNumberDeterministic } from "../src/components/DateText.tsx";

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

// React #418 (text mismatch) was caused by ambient-locale formatting in
// SSR-rendered client components: Vercel renders en-US/UTC ("1/2/2026",
// "128,000") while e.g. an en-IN/Asia-Kolkata browser renders "2/1/2026"
// ("1,28,000"). These tests pin the deterministic helpers and scan the
// SSR components so ambient toLocale*() calls cannot creep back.

test("deterministic formatters are locale/timezone-independent", () => {
  assert.equal(formatDateDeterministic("2026-01-02T03:00:00.000Z"), "1/2/2026");
  assert.equal(formatDateTimeDeterministic("2026-01-02T03:00:00.000Z"), "1/2/2026, 3:00:00 AM");
  assert.equal(formatNumberDeterministic(128000), "128,000");
  assert.equal(formatDateDeterministic("not-a-date"), "");
  assert.equal(formatDateTimeDeterministic(""), "");
});

test("no ambient-locale toLocale*() calls remain in SSR-rendered components", () => {
  const ambient = /\.(toLocaleString|toLocaleDateString|toLocaleTimeString)\(\s*\)/;
  for (const rel of [
    "src/components/DashboardClient.tsx",
    "src/components/SettingsClient.tsx",
    "src/components/WorkspaceClient.tsx",
    "src/components/WorkspaceModals.tsx",
    "src/components/UsageRing.tsx",
    "src/app/auth/page.tsx",
    "src/app/page.tsx",
  ]) {
    assert.doesNotMatch(read(rel), ambient, `${rel} must not format with the ambient locale during render`);
  }
});

test("DateText pins en-US + UTC and upgrades to local format only in an effect", () => {
  const src = read("src/components/DateText.tsx");
  assert.match(src, /toLocaleDateString\("en-US", \{ timeZone: "UTC" \}\)/);
  assert.match(src, /toLocaleString\("en-US", \{ timeZone: "UTC" \}\)/);
  assert.match(src, /toLocaleString\("en-US"\)/);
  // Ambient-locale formatting is confined to the post-mount effect.
  const effectAt = src.indexOf("useEffect(() => {");
  assert.ok(effectAt > src.indexOf("formatDateDeterministic"));
  assert.match(src.slice(effectAt), /toLocaleString\(\)/);
});

test("workspace preview width does not read localStorage during render", () => {
  const src = read("src/components/WorkspaceClient.tsx");
  assert.match(src, /\[previewWidth, setPreviewWidth\] = useState<number>\(0\)/);
  assert.match(src, /localStorage\.getItem\("nexly-ws-preview"\)/);
});

test("auth page does not read window.location during render (invite param via effect)", () => {
  assert.doesNotMatch(read("src/app/auth/page.tsx"), /window\.location\.search/);
});

test("favicon.ico is a real ICO asset served at /favicon.ico (no 404)", () => {
  const icoPath = new URL("../public/favicon.ico", import.meta.url);
  assert.ok(existsSync(icoPath), "public/favicon.ico exists");
  const ico = readFileSync(icoPath);
  assert.ok(ico.length > 1000, `ico size ${ico.length}`);
  assert.deepEqual([...ico.subarray(0, 4)], [0, 0, 1, 0], "ICO header (reserved=0, type=1)");
  const count = ico.readUInt16LE(4);
  assert.ok(count >= 1, `ico entries: ${count}`);
  // First entry payload is a PNG (89 50 4E 47).
  const firstOffset = ico.readUInt32LE(6 + 12);
  assert.equal(ico[firstOffset], 0x89);
});

test("apple-touch-icon exists and layout metadata references both icons", () => {
  const apple = readFileSync(new URL("../public/apple-touch-icon.png", import.meta.url));
  assert.deepEqual([...apple.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], "PNG magic");
  const layout = read("src/app/layout.tsx");
  assert.match(layout, /icon: "\/favicon\.svg"/);
  assert.match(layout, /apple: "\/apple-touch-icon\.png"/);
});
