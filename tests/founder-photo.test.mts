import { test } from "node:test";
import assert from "node:assert/strict";
import { createFounderPhotoResolver, isPublicIp, validatePublicHttpsUrl } from "../src/lib/founder.ts";

// All network/DNS/clock access is stubbed — no real egress in tests.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const HTML = new TextEncoder().encode("<html><head><title>Not Found</title></head></html>");

type FetchStub = (url: string) => Response | Promise<Response>;
function makeFetch(handler: FetchStub) {
  const calls: string[] = [];
  const fetchFn = (async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    return handler(url);
  }) as typeof fetch;
  return { fetchFn, calls };
}
const publicLookup = async () => ["93.184.216.34"];
const img = (ctype = "image/jpeg", bytes: Uint8Array = JPEG, headers: Record<string, string> = {}) =>
  new Response(bytes, { status: 200, headers: { "content-type": ctype, ...headers } });
const found = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// ---------- Priority order ----------

test("explicit NEXLY_FOUNDER_PHOTO_URL wins immediately — zero network calls", async () => {
  const { fetchFn, calls } = makeFetch(() => { throw new Error("must not fetch"); });
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup,
    env: { NEXLY_FOUNDER_PHOTO_URL: "https://cdn.example.com/me.jpg" },
  });
  assert.equal(await resolver.resolvePhotoUrl(), "https://cdn.example.com/me.jpg");
  assert.equal(calls.length, 0);
});

test("NEXLY_FOUNDER_PHOTO_AUTO=false disables all automatic resolution", async () => {
  const { fetchFn, calls } = makeFetch(() => img());
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup,
    env: { NEXLY_FOUNDER_PHOTO_AUTO: "false", NEXLY_FOUNDER_PHOTO_SOURCES: "https://cdn.example.com/a.jpg" },
  });
  assert.equal(await resolver.resolvePhotoUrl(), null);
  assert.equal(calls.length, 0);
});

// ---------- Owner-verified sources chain ----------

test("sources are tried in order; 404 and non-image responses are skipped", async () => {
  const { fetchFn, calls } = makeFetch((url) => {
    if (url.includes("missing")) return new Response("nope", { status: 404 });
    if (url.includes("htmlpage")) return img("text/html", HTML);
    return img();
  });
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup,
    env: { NEXLY_FOUNDER_PHOTO_SOURCES: "https://cdn.example.com/missing.jpg, https://cdn.example.com/htmlpage, https://cdn.example.com/good.jpg" },
  });
  assert.equal(await resolver.resolvePhotoUrl(), "https://cdn.example.com/good.jpg");
  assert.equal(calls.length, 3);
});

test("an HTML error page disguised with an image content-type is rejected by magic bytes", async () => {
  const { fetchFn } = makeFetch(() => img("image/jpeg", HTML));
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup,
    env: { NEXLY_FOUNDER_PHOTO_SOURCES: "https://cdn.example.com/fake.jpg", NEXLY_FOUNDER_PHOTO_AUTO: "true", NEXT_PUBLIC_APP_URL: "https://off.example" },
  });
  // Source rejected; official origin + GitHub also fail (stub returns HTML for everything) → null fallback.
  assert.equal(await resolver.resolvePhotoUrl(), null);
});

test("oversized declared images are rejected", async () => {
  const { fetchFn } = makeFetch(() => img("image/jpeg", JPEG, { "content-length": "3000000" }));
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup,
    env: { NEXLY_FOUNDER_PHOTO_SOURCES: "https://cdn.example.com/big.jpg", NEXT_PUBLIC_APP_URL: "https://off.example" },
  });
  assert.equal(await resolver.resolvePhotoUrl(), null);
});

// ---------- SSRF protection ----------

test("SSRF: http, loopback, private-DNS and dangerous redirects are never fetched", async () => {
  const { fetchFn, calls } = makeFetch((url) => {
    if (url.includes("redir")) return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest/meta-data" } });
    return img();
  });
  const lookupFn = async (host: string) => host === "sneaky.example.com" ? ["10.0.0.5"] : ["93.184.216.34"];
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn,
    env: {
      NEXLY_FOUNDER_PHOTO_SOURCES: "http://cdn.example.com/plain.jpg, https://127.0.0.1/loop.jpg, https://sneaky.example.com/dns.jpg, https://cdn.example.com/redir.jpg, https://cdn.example.com/good.jpg",
    },
  });
  assert.equal(await resolver.resolvePhotoUrl(), "https://cdn.example.com/good.jpg");
  assert.ok(!calls.some((c) => c.startsWith("http://")), "plain-http source never fetched");
  assert.ok(!calls.some((c) => c.includes("127.0.0.1")), "loopback never fetched");
  assert.ok(!calls.some((c) => c.includes("sneaky.example.com")), "private-resolving host never fetched");
  assert.ok(!calls.some((c) => c.includes("169.254.169.254")), "redirect target (cloud metadata) never fetched");
});

test("isPublicIp blocks private/reserved ranges and allows public addresses", () => {
  for (const ip of ["10.0.0.1", "172.16.5.4", "172.31.255.255", "192.168.1.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "ff02::1"]) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  for (const ip of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "2606:4700:4700::1111", "2001:4860:4860::8888"]) {
    assert.equal(isPublicIp(ip), true, ip);
  }
});

test("validatePublicHttpsUrl enforces https + no credentials + public host", async () => {
  assert.ok(await validatePublicHttpsUrl("https://cdn.example.com/a.jpg", publicLookup));
  assert.equal(await validatePublicHttpsUrl("http://cdn.example.com/a.jpg", publicLookup), null);
  assert.equal(await validatePublicHttpsUrl("https://user:pass@cdn.example.com/a.jpg", publicLookup), null);
  assert.equal(await validatePublicHttpsUrl("https://localhost/a.jpg", publicLookup), null);
  assert.equal(await validatePublicHttpsUrl("not a url", publicLookup), null);
});

// ---------- Official origin ----------

test("official NEXLY origin founder.jpg is used when present (and png as next candidate)", async () => {
  const jpg = makeFetch((url) => url.endsWith("/images/founder.jpg") ? img("image/jpeg", JPEG) : new Response("no", { status: 404 }));
  const r1 = createFounderPhotoResolver({ fetchFn: jpg.fetchFn, lookupFn: publicLookup, env: { NEXT_PUBLIC_APP_URL: "https://nexlyai.vercel.app" } });
  assert.equal(await r1.resolvePhotoUrl(), "https://nexlyai.vercel.app/images/founder.jpg");

  const png = makeFetch((url) => url.endsWith("/images/founder.png") ? img("image/png", PNG) : new Response("no", { status: 404 }));
  const r2 = createFounderPhotoResolver({ fetchFn: png.fetchFn, lookupFn: publicLookup, env: { NEXT_PUBLIC_APP_URL: "https://nexlyai.vercel.app" } });
  assert.equal(await r2.resolvePhotoUrl(), "https://nexlyai.vercel.app/images/founder.png");
});

// ---------- GitHub-verified source (never name-of-handle alone) ----------

const AVATAR = "https://avatars.githubusercontent.com/u/322355549?v=4";
function githubFetch(opts: { name: string; repos: unknown[] }) {
  return makeFetch((url) => {
    if (url.startsWith("https://api.github.com/users/omrajnexus31173/repos")) return found(opts.repos);
    if (url.startsWith("https://api.github.com/users/")) return found({ name: opts.name, avatar_url: AVATAR });
    if (url.startsWith("https://avatars.githubusercontent.com/")) return img("image/png", PNG);
    return new Response("no", { status: 404 });
  });
}
const OFFLINE_ENV = { NEXT_PUBLIC_APP_URL: "https://off.example" };

test("GitHub avatar accepted only when display name matches founder AND account owns nexly.ai repo", async () => {
  const { fetchFn } = githubFetch({
    name: "OMRAJSINH S RAVALJI",
    repos: [{ name: "nexly.ai", owner: { login: "omrajnexus31173" } }],
  });
  const resolver = createFounderPhotoResolver({ fetchFn, lookupFn: publicLookup, env: { ...OFFLINE_ENV } });
  assert.equal(await resolver.resolvePhotoUrl(), AVATAR);
});

test("wrong-person guard: GitHub avatar rejected when display name is someone else (avatar never fetched)", async () => {
  const { fetchFn, calls } = githubFetch({
    name: "Jane Doe",
    repos: [{ name: "nexly.ai", owner: { login: "omrajnexus31173" } }],
  });
  const resolver = createFounderPhotoResolver({ fetchFn, lookupFn: publicLookup, env: { ...OFFLINE_ENV } });
  assert.equal(await resolver.resolvePhotoUrl(), null);
  assert.ok(!calls.some((c) => c.startsWith("https://avatars.githubusercontent.com/")), "avatar of unverified person never fetched");
});

test("wrong-person guard: GitHub avatar rejected when account does not own the nexly.ai repo", async () => {
  const { fetchFn, calls } = githubFetch({
    name: "OMRAJSINH S RAVALJI",
    repos: [{ name: "some-other-app", owner: { login: "omrajnexus31173" } }],
  });
  const resolver = createFounderPhotoResolver({ fetchFn, lookupFn: publicLookup, env: { ...OFFLINE_ENV } });
  assert.equal(await resolver.resolvePhotoUrl(), null);
  assert.ok(!calls.some((c) => c.startsWith("https://avatars.githubusercontent.com/")));
});

// ---------- LinkedIn is link-only ----------

test("LinkedIn is never fetched/scraped for a photo (link remains env-configured separately)", async () => {
  const { fetchFn, calls } = makeFetch(() => new Response("no", { status: 404 }));
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup,
    env: { ...OFFLINE_ENV, NEXLY_FOUNDER_LINKEDIN_URL: "https://www.linkedin.com/in/omraj-test" },
  });
  assert.equal(await resolver.resolvePhotoUrl(), null);
  assert.ok(!calls.some((c) => c.includes("linkedin.com")), "no LinkedIn fetch attempts");
});

// ---------- Caching + fallback ----------

test("all sources inaccessible → null (initials fallback downstream), failure cached for TTL", async () => {
  let now = 1_000_000;
  const { fetchFn, calls } = makeFetch(() => new Response("no", { status: 404 }));
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup, now: () => now,
    env: { ...OFFLINE_ENV, NEXLY_FOUNDER_PHOTO_SOURCES: "https://cdn.example.com/a.jpg" },
  });
  assert.equal(await resolver.resolvePhotoUrl(), null);
  const afterFirst = calls.length;
  assert.ok(afterFirst > 0);
  assert.equal(await resolver.resolvePhotoUrl(), null);
  assert.equal(calls.length, afterFirst, "failure cached — no refetch within TTL");
  now += 6 * 60 * 1000; // past the 5-minute failure TTL
  assert.equal(await resolver.resolvePhotoUrl(), null);
  assert.ok(calls.length > afterFirst, "refetch after failure TTL expiry");
});

test("successful resolution is cached for an hour", async () => {
  let now = 5_000_000;
  const { fetchFn, calls } = makeFetch(() => img());
  const resolver = createFounderPhotoResolver({
    fetchFn, lookupFn: publicLookup, now: () => now,
    env: { NEXLY_FOUNDER_PHOTO_SOURCES: "https://cdn.example.com/a.jpg" },
  });
  assert.equal(await resolver.resolvePhotoUrl(), "https://cdn.example.com/a.jpg");
  const afterFirst = calls.length;
  assert.equal(await resolver.resolvePhotoUrl(), "https://cdn.example.com/a.jpg");
  assert.equal(calls.length, afterFirst, "success cached — no refetch within TTL");
});
