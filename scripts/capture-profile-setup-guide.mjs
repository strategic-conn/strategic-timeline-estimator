// Retakes the screenshots for docs/Profile-Setup-Guide.html, with numbered
// arrows drawn onto each one. Needs the dev server on :3000 and .env.local.
//   node scripts/capture-profile-setup-guide.mjs
//   node scripts/render-qa-pdf.mjs docs/Profile-Setup-Guide.html
// Uses a throwaway member ("Jamie Cruz", @example.test) that is deleted at the
// end; the notifications it would send are answered locally, never sent.
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const ROOT = process.argv[2] ?? process.cwd();
const { chromium } = await import(pathToFileURL(resolve(ROOT, "node_modules/playwright/index.mjs")).href);
const OUT = resolve(process.argv[3] ?? "docs/profile-setup-guide");
mkdirSync(OUT, { recursive: true });
const env = Object.fromEntries(
  readFileSync(resolve(ROOT, ".env.local"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
const key = env.SUPABASE_SERVICE_ROLE_KEY;
const H = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const BASE = "http://localhost:3000";
const SAMPLE = resolve(tmpdir(), "guide-sample-avatar.png");

const run = Math.random().toString(36).slice(2, 8);
const email = `jamie.cruz.${run}@example.test`;
const password = `Guide-${run}-x9!`;

// ---------------------------------------------------------------- overlay
/** Draw a red box + numbered badge + arrow on each target, in page coords. */
async function mark(page, items) {
  const boxes = [];
  for (const it of items) {
    const loc = typeof it.at === "string" ? page.locator(it.at).first() : it.at;
    const b = await loc.boundingBox();
    if (!b) throw new Error("no box for " + it.n);
    const sy = await page.evaluate(() => window.scrollY);
    const rest = { ...it };
    delete rest.at;
    boxes.push({ ...rest, x: b.x, y: b.y + sy, w: b.width, h: b.height });
  }
  await page.evaluate((boxes) => {
    document.getElementById("guide-ov")?.remove();
    const W = document.documentElement.scrollWidth;
    const Hh = document.documentElement.scrollHeight;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.id = "guide-ov";
    svg.setAttribute("width", W);
    svg.setAttribute("height", Hh);
    svg.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:2147483647";
    svg.innerHTML =
      '<defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#e11d48"/></marker></defs>';
    const C = "#e11d48";
    for (const b of boxes) {
      const p = b.pad ?? 5;
      const r = { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p };
      const side = b.side ?? "left";
      const gap = b.gap ?? 64;
      const cy = r.y + r.h / 2, cx = r.x + r.w / 2;
      const badge =
        side === "left" ? { x: r.x - gap, y: cy } :
        side === "right" ? { x: r.x + r.w + gap, y: cy } :
        side === "top" ? { x: cx, y: r.y - gap } : { x: cx, y: r.y + r.h + gap };
      const tip =
        side === "left" ? { x: r.x - 3, y: cy } :
        side === "right" ? { x: r.x + r.w + 3, y: cy } :
        side === "top" ? { x: cx, y: r.y - 3 } : { x: cx, y: r.y + r.h + 3 };
      const dx = tip.x - badge.x, dy = tip.y - badge.y, len = Math.hypot(dx, dy) || 1;
      const start = { x: badge.x + (dx / len) * 17, y: badge.y + (dy / len) * 17 };
      svg.innerHTML +=
        `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="10" fill="rgba(225,29,72,0.06)" stroke="${C}" stroke-width="3"/>` +
        `<line x1="${start.x}" y1="${start.y}" x2="${tip.x}" y2="${tip.y}" stroke="${C}" stroke-width="3.5" marker-end="url(#ah)"/>` +
        `<circle cx="${badge.x}" cy="${badge.y}" r="15" fill="${C}" stroke="#fff" stroke-width="2.5"/>` +
        `<text x="${badge.x}" y="${badge.y + 5.5}" text-anchor="middle" font-family="Segoe UI,Arial" font-weight="700" font-size="16" fill="#fff">${b.n}</text>`;
    }
    document.body.appendChild(svg);
  }, boxes);
}

/** Screenshot the region around `around` (page coords), with room for badges. */
async function shot(page, name, around, pad = { x: 90, y: 40 }) {
  const loc = typeof around === "string" ? page.locator(around).first() : around;
  const b = await loc.boundingBox();
  const sy = await page.evaluate(() => window.scrollY);
  const W = await page.evaluate(() => document.documentElement.scrollWidth);
  const x = Math.max(0, b.x - pad.x);
  const y = Math.max(0, b.y + sy - pad.y);
  await page.screenshot({
    path: `${OUT}/${name}.png`,
    fullPage: true,
    clip: { x, y, width: Math.min(W - x, b.width + 2 * pad.x), height: b.height + 2 * pad.y },
  });
  await page.evaluate(() => document.getElementById("guide-ov")?.remove());
  console.log("shot", name);
}

async function snap(page, name, around, pad, items) {
  if (Array.isArray(pad)) [pad, items] = [undefined, pad];
  const loc = typeof around === "string" ? page.locator(around).first() : around;
  await loc.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(400);
  await mark(page, items);
  await shot(page, name, loc, pad);
}

const quiet = (page, on) =>
  page.evaluate((on) => {
    let s = document.getElementById("guide-quiet");
    if (!s) {
      s = document.createElement("style");
      s.id = "guide-quiet";
      document.head.appendChild(s);
    }
    s.textContent = on ? "[data-sonner-toaster]{display:none!important}" : "";
  }, on);

// ---------------------------------------------------------------- user
let userId = null;
async function cleanup() {
  if (userId) await fetch(`${url}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: H });
  await fetch(`${url}/rest/v1/allowed_emails?email=eq.${encodeURIComponent(email)}`, { method: "DELETE", headers: H });
}

const browser = await chromium.launch();
try {
  await fetch(`${url}/rest/v1/allowed_emails?on_conflict=email`, {
    method: "POST",
    headers: { ...H, Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify([{ email, role: "member" }]),
  });
  const u = await (
    await fetch(`${url}/auth/v1/admin/users`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ email, password, email_confirm: true }),
    })
  ).json();
  if (!u?.id) throw new Error("couldn't create user: " + JSON.stringify(u));
  userId = u.id;
  await fetch(`${url}/rest/v1/profiles?id=eq.${userId}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ name: "Jamie Cruz", role: "member", confirmed_at: new Date().toISOString() }),
  });

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  // Nothing this account does may reach the real team.
  await ctx.route("**/rest/v1/notifications**", (r) =>
    r.request().method() === "GET" ? r.continue() : r.fulfill({ status: 201, contentType: "application/json", body: "[]" }),
  );
  await ctx.route("**/api/notifications/email", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  const page = await ctx.newPage();

  // 1. Sign in
  await page.goto(`${BASE}/login`);
  await page.waitForFunction(() => {
    const f = document.querySelector("form");
    return !!f && Object.keys(f).some((k) => k.startsWith("__react"));
  }, null, { timeout: 120_000 });
  await page.locator("#email").fill(email.replace(`.${run}`, "")); // a tidy address for the picture
  await page.locator("#password").fill(password);
  await snap(page, "01-sign-in", "form", { x: 110, y: 120 }, [
    { n: 1, at: "#email", side: "left" },
    { n: 2, at: "#password", side: "left" },
    { n: 3, at: page.getByRole("button", { name: /sign in/i }), side: "left" },
  ]);
  await page.locator("#email").fill(email);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });

  // 2. The dialog on the dashboard
  const dlg = page.getByRole("dialog", { name: /set up your profile/i });
  await dlg.waitFor({ timeout: 60_000 });
  await page.waitForTimeout(600);
  await snap(page, "02-welcome-dialog", '[role="dialog"]', { x: 40, y: 80 }, [
    { n: 1, at: dlg.getByRole("button", { name: "Set up my profile" }), side: "bottom", gap: 50 },
    { n: 2, at: dlg.getByRole("button", { name: "Later" }), side: "bottom", gap: 50 },
  ]);
  await dlg.getByRole("button", { name: "Set up my profile" }).click();
  await page.waitForURL("**/setup");
  await page.getByText("Step 1 · Your photo and name").waitFor();
  await page.waitForTimeout(1500);
  await quiet(page, true);

  const section = (n) => page.locator("section").filter({ hasText: new RegExp(`Step ${n} ·`) });

  await page.evaluate(() => {
    for (const el of document.querySelectorAll("input")) if (/@example\.test$/.test(el.value)) el.value = "jamie.cruz@example.com";
    for (const el of document.querySelectorAll("p, span, div"))
      if (el.children.length === 0 && /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(el.textContent.trim())) el.textContent = "(filled in for you)";
  });
  // 3. Photo + name
  await snap(page, "03-photo-name", section(1), [
    { n: 1, at: page.getByRole("button", { name: "Upload photo" }), side: "left", gap: 70 },
    { n: 2, at: "#profile-name", side: "right", gap: 60 },
    { n: 3, at: page.getByRole("button", { name: "Save changes" }), side: "left", gap: 70 },
  ]);

  // 3b. Crop dialog (cancelled — nothing is uploaded)
  const pic = await ctx.newPage();
  await pic.setViewportSize({ width: 400, height: 400 });
  await pic.setContent(
    '<div style="width:400px;height:400px;background:linear-gradient(135deg,#6366f1,#ec4899);display:flex;align-items:center;justify-content:center;font:700 140px Segoe UI,Arial;color:#fff">JC</div>',
  );
  await pic.screenshot({ path: SAMPLE });
  await pic.close();
  await page.locator('input[type="file"]').first().setInputFiles(SAMPLE);
  const crop = page.getByRole("dialog", { name: /adjust your photo/i });
  await crop.waitFor();
  await page.waitForTimeout(700);
  await snap(page, "04-crop-photo", '[role="dialog"]', { x: 40, y: 80 }, [
    { n: 1, at: crop.getByRole("slider", { name: "Zoom" }).or(crop.locator('input[aria-label="Zoom"]')), side: "top", gap: 40 },
    { n: 2, at: crop.getByRole("button", { name: "Save photo" }), side: "bottom", gap: 50 },
  ]);
  await crop.getByRole("button", { name: "Cancel" }).click();
  await crop.waitFor({ state: "hidden" });

  // 4. What do you do?
  await section(2).getByRole("button", { name: "Development" }).click();
  await snap(page, "05-what-you-do", section(2), [{ n: 1, at: section(2).locator(".flex-wrap").first(), side: "left", gap: 60 }]);

  // 5. Skills — add one, then rate it
  const add = page.getByRole("textbox", { name: "Add a skill" });
  await add.fill("WordPress");
  await snap(page, "06-add-skill", section(3), { x: 90, y: 60 }, [
    { n: 1, at: add, side: "left", gap: 64 },
    { n: 2, at: section(3).getByRole("button", { name: /^add$/i }), side: "right", gap: 55 },
  ]);
  await add.press("Enter");
  const stars = section(3).getByRole("radiogroup").first();
  await stars.waitFor();
  await section(3).getByRole("button", { name: /4 of 5/ }).first().click();
  await page.waitForTimeout(800);
  await snap(page, "07-rate-skill", section(3), { x: 90, y: 60 }, [{ n: 1, at: stars, side: "left", gap: 90 }]);

  // 6. Hours
  const hours = page.getByRole("spinbutton", { name: /weekly capacity/i }).or(page.getByLabel(/weekly capacity/i));
  await snap(page, "08-hours", section(4), [{ n: 1, at: hours.first(), side: "left", gap: 64 }]);

  // 7. Emails
  await snap(page, "09-emails", section(5), [{ n: 1, at: "#email-notifications", side: "left", gap: 55, pad: 7 }]);

  // 8. Two-factor
  const setUp = page.getByRole("button", { name: "Set up authenticator app" });
  await setUp.waitFor();
  await snap(page, "10-two-factor", section(6), [{ n: 1, at: setUp, side: "right", gap: 60 }]);
  await setUp.click();
  const qr = page.getByRole("img", { name: /qr code/i });
  await qr.waitFor({ timeout: 30_000 });
  // An example: blur the real code and key.
  await page.evaluate(() => {
    document.querySelector('img[alt^="QR code"]').style.filter = "blur(5px)";
    const k = [...document.querySelectorAll("span.font-mono")].find((s) => s.textContent.length > 12);
    if (k) k.textContent = "ABCD EFGH IJKL MNOP (your own key appears here)";
  });
  await snap(page, "11-two-factor-qr", section(6), [
    { n: 1, at: qr, side: "right", gap: 70 },
    { n: 2, at: "#totp-enroll-code", side: "left", gap: 70 },
    { n: 3, at: page.getByRole("button", { name: "Turn on two-factor" }), side: "left", gap: 70 },
  ]);
  await page.getByRole("button", { name: "Cancel" }).click();

  // 9. Finish
  const bar = page.getByRole("button", { name: "Finish setup" }).locator("..");
  await snap(page, "12-finish", bar, { x: 120, y: 90 }, [
    { n: 1, at: page.getByRole("button", { name: "Finish setup" }), side: "top", gap: 50 },
    { n: 2, at: page.getByRole("button", { name: /finish later/i }), side: "top", gap: 50 },
  ]);

  // Full page overview (no marks)
  await page.evaluate(() => window.scrollTo(0, 0));

  await quiet(page, false);
  await page.getByRole("button", { name: "Finish setup" }).click();
  await page.waitForURL("**/dashboard");
  const welcome = page.getByRole("dialog", { name: /^Welcome, / });
  await welcome.waitFor({ timeout: 60_000 });
  await page.waitForTimeout(800);
  await snap(page, "13-welcome-tour", '[role="dialog"]', { x: 40, y: 80 }, [{ n: 1, at: welcome.getByRole("button", { name: "Start the tour" }), side: "bottom", gap: 50 }]);
  await ctx.close();
} finally {
  await browser.close();
  await cleanup();
  console.log("cleaned up", userId);
}
