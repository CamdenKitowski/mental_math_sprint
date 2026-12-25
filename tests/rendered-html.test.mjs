import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";

const templateRoot = new URL("../", import.meta.url);
const appRoot = new URL("../app/", import.meta.url);
const fallbackOrigin = "http://localhost:3000";

function metadataOrigin() {
  try {
    const configured = new URL(process.env.SITE_URL ?? fallbackOrigin);
    return configured.protocol === "http:" || configured.protocol === "https:"
      ? configured.origin
      : fallbackOrigin;
  } catch {
    return fallbackOrigin;
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: {
        accept: "text/html",
        "x-forwarded-host": "untrusted.example.test",
        "x-forwarded-proto": "https",
      },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the complete Arithmetic Sprint setup", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  const expectedOrigin = escapeRegExp(metadataOrigin());

  assert.match(
    html,
    /<title>Arithmetic Sprint — Focused Mental Math Practice<\/title>/i,
  );
  assert.match(
    html,
    new RegExp(
      `<link(?=[^>]*\\brel=["']canonical["'])(?=[^>]*\\bhref=["']${expectedOrigin}\\/?["'])[^>]*>`,
      "i",
    ),
  );
  assert.match(
    html,
    new RegExp(
      `<meta(?=[^>]*\\bproperty=["']og:image["'])(?=[^>]*\\bcontent=["']${expectedOrigin}/og\\.png["'])[^>]*>`,
      "i",
    ),
  );
  assert.match(
    html,
    new RegExp(
      `<meta(?=[^>]*\\bname=["']twitter:image["'])(?=[^>]*\\bcontent=["']${expectedOrigin}/og\\.png["'])[^>]*>`,
      "i",
    ),
  );
  assert.doesNotMatch(html, /https:\/\/untrusted\.example\.test/i);

  assert.match(html, /<h1[^>]*>Arithmetic Sprint<\/h1>/i);
  assert.match(html, /Choose your operations/i);
  for (const operation of [
    "Addition",
    "Subtraction",
    "Multiplication",
    "Division",
  ]) {
    assert.match(html, new RegExp(`<strong>${operation}<\\/strong>`, "i"));
  }

  assert.match(html, /Pick a round length/i);
  for (const duration of [30, 60, 120, 300, 600]) {
    assert.match(
      html,
      new RegExp(
        `<input[^>]*type=["']radio["'][^>]*value=["']${duration}["']|` +
          `<input[^>]*value=["']${duration}["'][^>]*type=["']radio["']`,
        "i",
      ),
    );
  }
  // Dropped from the home page on purpose.
  assert.doesNotMatch(html, /Warm-up|Practice mode|run the same numbers backwards/i);

  for (const tab of ["Sprint", "Scores", "Missed", "80 in 8", "Dashboard"]) {
    assert.match(
      html,
      new RegExp(`<button(?=[^>]*\\brole=["']tab["'])[^>]*>${tab}</button>`, "i"),
    );
  }

  assert.doesNotMatch(html, /codex-preview/i);
  assert.doesNotMatch(html, /react-loading-skeleton/i);
  assert.doesNotMatch(html, /Your site is taking shape|Building your site/i);
});

test("keeps starter preview artifacts out of the current source", async () => {
  const [page, layout, game, packageText, appEntries] = await Promise.all([
    readFile(new URL("page.tsx", appRoot), "utf8"),
    readFile(new URL("layout.tsx", appRoot), "utf8"),
    readFile(new URL("mental-math-game.tsx", appRoot), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readdir(appRoot),
  ]);

  const packageJson = JSON.parse(packageText);
  const source = [page, layout, game, packageText].join("\n");

  assert.match(page, /<MentalMathGame \/>/);
  assert.match(layout, /Arithmetic Sprint — Focused Mental Math Practice/);
  assert.ok(appEntries.includes("mental-math-game.tsx"));
  assert.equal(packageJson.dependencies?.["react-loading-skeleton"], undefined);
  assert.equal(packageJson.devDependencies?.["react-loading-skeleton"], undefined);
  assert.doesNotMatch(
    source,
    /codex-preview|react-loading-skeleton|SkeletonPreview|Your site is taking shape|Starter Project/i,
  );

  await Promise.all([
    assert.rejects(
      access(new URL("app/_sites-preview/SkeletonPreview.tsx", templateRoot)),
    ),
    assert.rejects(
      access(new URL("app/_sites-preview/preview.css", templateRoot)),
    ),
  ]);
});
