import { todayIso } from "../lib/utils/relative-dates";
import { expect, test, type Page } from "@playwright/test";

import { apiSchema } from "../lib/esther/estimate/api-schema";
import {
  contextFromAnswers,
  linesFromDraft,
  schedulePlanFromAnswers,
  uncoveredRequirements,
} from "../lib/esther/estimate/build";
import {
  draftResultSchema,
  scanResultSchema,
  statementsResultSchema,
  type ConfirmedAnswers,
  type DraftResult,
  type ScanResult,
} from "../lib/esther/estimate/types";
import { catalogForPlatform } from "../lib/proposal-catalog";
import { progressAt } from "../components/features/esther-estimate/EstherMagic";
import { MOODS, restingFrame } from "../components/features/esther-estimate/EstherFace";
import { existsSync } from "node:fs";
import * as XLSX from "xlsx";
import { looksLikeWorkbook, spreadsheetText } from "../lib/esther/estimate/spreadsheet";
import { E2E_PREFIX, env, waitForApp } from "./helpers";

/**
 * "Let Esther estimate". Three layers, none of which calls Claude:
 *  1. the pure rules that turn Esther's reply into line items (build.ts) and
 *     the schemas sent to the API;
 *  2. the real routes with no API key configured (auth, document checks);
 *  3. the whole UI flow with the two Esther routes mocked — drop a file, see
 *     her work, answer what's missing, land on a reviewable estimate.
 * The estimate the UI test creates is `[E2E]`-named and deleted afterwards.
 */

const WP = catalogForPlatform("wordpress");
const ROW = WP.find((r) => r.base_hours >= 2)!;

const sourced = <T,>(value: T, source: "document" | "guess" | "none" = "none", quote = "") => ({
  value,
  source,
  quote,
});

const SCAN: ScanResult = {
  project_title: `${E2E_PREFIX} Esther bakery site`,
  client_name: "Sunrise Bakery",
  summary: "A small bakery wants a new website with an online order form and a menu page.",
  rough_hours: 60,
  platform: sourced("wordpress", "document", "we use WordPress today"),
  primary_goal: sourced("lead_gen", "guess"),
  starting_point: sourced("replace", "document", "replace our old site"),
  current_url: sourced("https://example.com", "document", "example.com"),
  regulated_industry: sourced(false, "guess"),
  regulated_type: sourced(null),
  start_date: sourced(null),
  hard_deadline: sourced(null),
  review_days: sourced(null),
  blackout: sourced(null),
  blackout_notes: sourced(null),
  requirements: [
    { id: "R1", area: "Pages", text: "Home, About and Menu pages", quote: "" },
    { id: "R2", area: "Features", text: "Online order form for cakes", quote: "order cakes online" },
    { id: "R3", area: "Integrations", text: "Sync orders to their POS", quote: "" },
  ],
  questions: [
    {
      id: "Q1",
      question: "How many cake types will be on the order form?",
      why: "More types means more form logic.",
      kind: "choice",
      options: ["Up to 10", "10 to 30", "More than 30"],
      suggested: "Up to 10",
      statements: ["The order form covers up to 10 cake types.", "The order form covers 10 to 30 cake types.", "The order form covers more than 30 cake types.", "Cake types on the order form: {answer}."],
      affects: "hours",
    },
  ],
};

const DRAFT: DraftResult = {
  lines: [
    {
      catalog_id: ROW.id,
      title: "ignored for catalog rows",
      base_hours: 999,
      responsible: "Creative",
      level: 2,
      tier: "basic",
      quantity: 3,
      adjusted_hours: 50, // no finished-task history → ignored
      requirement_ids: ["R1"],
      note: "The three pages they listed.",
    },
    {
      catalog_id: null,
      title: "Cake order form with flavour options",
      base_hours: 7.3,
      responsible: "IT",
      level: 1,
      tier: "advanced",
      quantity: 1,
      adjusted_hours: null,
      requirement_ids: ["R2"],
      note: "Not in the catalog: a custom order form.",
    },
  ],
  assumptions: ["Client supplies all photos", "Two rounds of revisions"],
  open_questions: ["Which POS do they use?"],
  requirements_unclear: false,
};

const ANSWERS: ConfirmedAnswers = {
  title: `${E2E_PREFIX} Esther bakery site`,
  client_name: "Sunrise Bakery",
  platform: "wordpress",
  primary_goal: "lead_gen",
  starting_point: "replace",
  current_url: "https://example.com",
  regulated_industry: false,
  regulated_type: "legal",
  start_date: "2026-12-01",
  hard_deadline: "nonsense",
  review_days: 99,
  blackout: false,
  blackout_notes: "should be dropped",
  extra: {},
};

test.describe("rules (pure)", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "pure — once"));

  test("the schemas sent to Claude use only what structured outputs accept", () => {
    const bad = new Set(["$schema", "minimum", "maximum", "minItems", "maxItems", "minLength", "maxLength"]);
    // Both go in one request each; the API refuses more than 16 union-typed fields
    // ("anyOf" / type arrays), and a big union count compiles into a grammar it
    // rejects as too large — found on the first live run (2026-11-24).
    for (const schema of [scanResultSchema, draftResultSchema, statementsResultSchema]) {
      let unions = 0;
      const walk = (n: unknown): void => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (!n || typeof n !== "object") return;
        const o = n as Record<string, unknown>;
        if (o.anyOf || Array.isArray(o.type)) unions++;
        for (const k of Object.keys(o)) expect(bad.has(k), `unsupported key ${k}`).toBe(false);
        if (o.type === "object") {
          expect(o.additionalProperties).toBe(false);
          expect([...(o.required as string[])].sort()).toEqual(Object.keys(o.properties as object).sort());
        }
        Object.values(o).forEach(walk);
      };
      walk(apiSchema(schema));
      expect(unions, "union-typed fields").toBeLessThanOrEqual(8);
    }
  });

  test("the scan stays under the API's grammar size limit", () => {
    // Field count is what tipped it (2026-12-28): with "starting point" and her
    // questions' "affects" label both added, EVERY scan was refused ("The
    // compiled grammar is too large") until two redundant quotes were dropped.
    // Measured live: 60 fields fails, 59 passes; it is 58 now. Adding a field to the scan
    // means removing one, or re-measuring against the API first.
    let fields = 0;
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object") return;
      const o = n as Record<string, unknown>;
      if (o.type === "object") fields += Object.keys(o.properties as object).length;
      Object.values(o).forEach(walk);
    };
    walk(apiSchema(scanResultSchema));
    expect(fields, "fields in the scan schema").toBeLessThanOrEqual(58);
  });

  test("the progress bar is time-based but never claims done before the answer", () => {
    expect(progressAt(0, 40)).toBe(0);
    expect(progressAt(40, 40)).toBeGreaterThan(75); // about 80% at the usual time
    expect(progressAt(40, 40)).toBeLessThan(85);
    expect(progressAt(10_000, 40)).toBeLessThanOrEqual(95); // a very slow answer never fills it
    expect(progressAt(20, 40)).toBeLessThan(progressAt(21, 40)); // always moving
  });

  test("every frame Esther's face plays exists, and each mood settles somewhere", () => {
    for (const [mood, { steps, loop }] of Object.entries(MOODS)) {
      for (const [frame] of steps) expect(existsSync(`public/esther/esther-${frame}.webp`), frame).toBe(true);
      // A mood either loops or ends on a hold (ms 0) — never stops mid-blink.
      if (loop === undefined) expect(steps.at(-1)![1], mood).toBe(0);
      expect(existsSync(`public/esther/esther-${restingFrame(mood as keyof typeof MOODS)}.webp`)).toBe(true);
    }
  });

  test("a spreadsheet reaches Esther as text: every sheet, values not formulas, no blank rows", () => {
    const book = XLSX.utils.book_new();
    const scope = XLSX.utils.aoa_to_sheet([["Page", "Hours"], ["Home", 4], [], ["Blog", 2]]);
    scope.C2 = { t: "n", f: "B2*2", v: 8 };
    scope["!ref"] = "A1:C4";
    XLSX.utils.book_append_sheet(book, scope, "Scope");
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Launch", "2027-03-01"]]), "Dates");
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), "Empty");
    const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
    expect(looksLikeWorkbook(bytes, "xlsx")).toBe(true);
    expect(spreadsheetText(bytes)).toBe(
      ["## Sheet: Scope", "Page,Hours,", "Home,4,8", "Blog,2,", "", "## Sheet: Dates", "Launch,2027-03-01"].join("\n"),
    );
    // Text renamed .xlsx is not a workbook (SheetJS would happily read it as one).
    expect(looksLikeWorkbook(new TextEncoder().encode("Page,Hours"), "xlsx")).toBe(false);
    expect(looksLikeWorkbook(bytes, "xls")).toBe(false);
  });

  test("a catalog line is sized by the catalog; a custom line is clamped and left to confirm", () => {
    const lines = linesFromDraft(DRAFT, "wordpress");
    const cat = lines.find((l) => l.catalog_id === ROW.id)!;
    expect(cat).toMatchObject({
      title: ROW.name,
      base_hours: ROW.base_hours, // not Esther's 999, nor her unbacked 50
      responsible: ROW.responsible, // the catalog's role, not hers
      level: ROW.level,
      quantity: 3,
      esther_note: "The three pages they listed.",
    });
    const custom = lines.find((l) => l.title.startsWith("Cake order form"))!;
    // Asked "advanced", kept basic: Esther's own hours already hold the complexity.
    expect(custom).toMatchObject({ catalog_id: null, base_hours: 7.25, tier: "basic", hours_confirmed: false });
    expect(custom.hours).toBe(7.25); // quarter hours
  });

  test("an id the platform doesn't have becomes a custom line; blank titles and wild numbers are tamed", () => {
    const lines = linesFromDraft(
      {
        ...DRAFT,
        lines: [
          { ...DRAFT.lines[1], catalog_id: 999_999, title: "Made-up row", base_hours: 5000, quantity: 0 },
          { ...DRAFT.lines[1], title: "   ", note: "dropped" },
        ],
      },
      "wordpress",
    );
    const made = lines.find((l) => l.title === "Made-up row")!;
    expect(made).toMatchObject({ catalog_id: null, base_hours: 400, quantity: 1, hours_confirmed: false });
    expect(lines.some((l) => l.esther_note === "dropped")).toBe(false);
  });

  test("PM and QA are added like Before you send's fixes — only when Esther wrote none of that role", () => {
    const lines = linesFromDraft(DRAFT, "wordpress");
    const pm = lines.find((l) => l.responsible === "Project Manager")!;
    const qa = lines.find((l) => l.responsible === "QA Tester")!;
    expect(pm).toMatchObject({ title: "Project management", hours_confirmed: true });
    expect(qa).toMatchObject({ title: "QA & testing", hours_confirmed: true });
    const build = ROW.base_hours * 3 + 7.5;
    expect(pm.base_hours).toBe(Math.max(1, Math.round(build * 0.1 * 2) / 2));
    expect(qa.base_hours).toBe(Math.max(1, Math.round(build * 0.2 * 2) / 2));

    const qaLine = (base_hours: number) =>
      linesFromDraft(
        { ...DRAFT, lines: [...DRAFT.lines, { ...DRAFT.lines[1], title: "Payment testing", responsible: "QA Tester", base_hours }] },
        "wordpress",
      ).filter((l) => l.responsible === "QA Tester");
    // Esther's own testing (the team's rounds) is all the testing: nothing added, however small.
    expect(qaLine(400)).toHaveLength(1);
    expect(qaLine(1)).toHaveLength(1);
  });

  test("requirements no line covers are reported; answers map onto the schedule and context", () => {
    expect(uncoveredRequirements(SCAN, DRAFT)).toEqual(["R3"]);

    const plan = schedulePlanFromAnswers(ANSWERS);
    expect(plan).toMatchObject({
      strategy: "efficient",
      start_date: "2026-12-01",
      hard_deadline: null, // not a date
      review_days: 30, // clamped
      blackout: false,
      blackout_notes: null, // only with a blackout
    });

    const meta = { file_name: "brief.txt", drafted_at: "", summary: "", requirements: [], uncovered: [], open_questions: [] };
    const ctx = contextFromAnswers(ANSWERS, DRAFT, meta);
    expect(ctx).toMatchObject({
      starting_point: "replace",
      current_url: "https://example.com",
      regulated_industry: false,
      regulated_type: undefined, // not regulated → no type
      assumptions: DRAFT.assumptions,
    });
    expect(ctx.esther?.file_name).toBe("brief.txt");
  });
});

test.describe("routes (live, no API key — nothing is billed)", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "once"));

  test("signed out is refused", async ({ playwright, baseURL }) => {
    const anon = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    expect((await anon.get("/api/esther")).status()).toBe(401);
    expect((await anon.post("/api/esther/scan", { multipart: { text: "x".repeat(50) } })).status()).toBe(401);
    expect((await anon.post("/api/esther/statements", { data: {} })).status()).toBe(401);
    await anon.dispose();
  });

  test("documents are checked before anything is sent", async ({ page }) => {
    await page.goto("/dashboard");
    const post = (multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }>) =>
      page.request.post("/api/esther/scan", { multipart });
    const none = await post({ note: "hi" });
    expect(none.status()).toBe(400);
    const wrongType = await post({ file: { name: "x.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") } });
    expect((await wrongType.json()).code).toBe("bad_input");
    const fakePdf = await post({ file: { name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf at all") } });
    expect((await fakePdf.json()).code).toBe("unreadable");
    const fakeXlsx = await post({ file: { name: "x.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("Page,Hours,Home,4,".repeat(10)) } });
    expect((await fakeXlsx.json()).code).toBe("unreadable");
    const tiny = await post({ text: "too short" });
    expect((await tiny.json()).code).toBe("unreadable");
    const big = await post({ file: { name: "x.txt", mimeType: "text/plain", buffer: Buffer.alloc(5 * 1024 * 1024, 97) } });
    expect(big.status()).toBe(413);

    // A good document reaches the Claude step; with no key it stops there.
    const status = await (await page.request.get("/api/esther")).json();
    if (!status.ready) {
      const ok = await post({ text: "We need a five page bakery website with an online cake order form." });
      expect(ok.status()).toBe(503);
      expect((await ok.json()).code).toBe("not_configured");
    }
  });
});

// ── The UI, with Esther mocked ─────────────────────────────────────────────

const e = env();
const sbUrl = (e.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
const sbKey = e.SUPABASE_SERVICE_ROLE_KEY || "";

async function mockEsther(page: Page) {
  await page.route("**/api/esther", (r) => r.fulfill({ json: { ready: true } }));
  await page.route("**/api/esther/scan", async (r) => {
    await new Promise((res) => setTimeout(res, 1500)); // long enough to see her work
    await r.fulfill({ json: { scan: SCAN, fileName: "bakery-brief.txt" } });
  });
  await page.route("**/api/esther/draft", async (r) => {
    // The confirmed answers travel with the request.
    const body = r.request().postData() ?? "";
    expect(body).toContain('"review_days":5');
    expect(body).toContain('"constraint":{"keys":["scope"],"requirements_complete":true');
    await new Promise((res) => setTimeout(res, 1500));
    await r.fulfill({ json: { draft: DRAFT } });
  });
  await page.route("**/api/zoho/accounts**", (r) =>
    r.fulfill({
      json: r.request().url().includes("contactsOf")
        ? { contacts: [] }
        : {
            accounts: [
              { id: "e2e-esther-acc", name: "Sunrise Bakery", phone: null, website: null, city: null, owner: null, webUrl: null, deals: [] },
            ],
          },
    }),
  );
}

test("Esther: drop a brief, answer what's missing, land on a reviewable estimate", async ({ page }) => {
  test.skip(!sbUrl || !sbKey, "needs the live database");
  test.setTimeout(120_000);
  await mockEsther(page);
  await page.goto("/proposals");
  await waitForApp(page);

  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  const chooser = page.getByTestId("estimate-chooser");
  await chooser.getByRole("button", { name: /let esther estimate/i }).click();

  const flow = page.getByTestId("esther-flow");
  const read = flow.getByRole("button", { name: /let esther read it/i });
  await expect(read).toBeDisabled();
  await flow.getByTestId("esther-file-input").setInputFiles({
    name: "bakery-brief.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Sunrise Bakery wants a new WordPress site to replace our old site, with order cakes online."),
  });
  await expect(flow.getByText("bakery-brief.txt")).toBeVisible();
  // The project constraint is required before she reads (Scope + all requirements in).
  await expect(read).toBeDisabled();
  const constraint = flow.getByTestId("esther-constraint");
  await constraint.getByRole("checkbox", { name: /^scope/i }).click();
  await expect(read).toBeDisabled();
  await constraint.getByRole("radio", { name: /^yes$/i }).click();
  await read.click();

  // Esther at work.
  await expect(flow.getByText("Esther is reading the document")).toBeVisible();
  await expect(flow.getByRole("button", { name: /^stop$/i })).toBeVisible();

  // A conversation: Esther says what she read, then asks one thing at a time.
  const step = flow.getByTestId("esther-step");
  const at = (id: string) => expect(step).toHaveAttribute("data-step", id, { timeout: 15_000 });
  const next = flow.getByRole("button", { name: /^(next|let's go|skip|done)$/i });
  await at("intro");
  await expect(flow.getByText("I've read", { exact: false })).toBeVisible();
  // name, client, the 4 missing, the 2 guessed (regulated, goal) and her Q1; found answers are not asked
  await expect(flow.getByText(/I have 9 quick questions/)).toBeVisible();
  await next.click();

  await at("name");
  await next.click();

  // Client from Zoho (searching for the name Esther found); waits for it.
  await at("client");
  if (await flow.getByTestId("esther-client").count()) {
    await expect(next).toBeDisabled();
    await flow.getByRole("button", { name: /find “sunrise bakery” in zoho/i }).click();
    const lookup = page.getByRole("dialog", { name: /find the client in zoho/i });
    await expect(lookup.getByRole("textbox")).toHaveValue("Sunrise Bakery");
    await lookup.getByText("Sunrise Bakery").first().click();
    await page.getByRole("button", { name: /use the company only/i }).click();
  }
  await next.click();

  // Not in the document → asked, and Next waits for an answer. A tap that
  // answers it moves on by itself.
  await at("start_date");
  await expect(flow.getByText("I couldn't find this in the document")).toBeVisible();
  await expect(next).toBeDisabled();
  await flow.getByRole("radio", { name: /as soon as it's approved/i }).click();
  await at("hard_deadline");
  await flow.getByRole("radio", { name: /no fixed deadline/i }).click();
  await at("review_days");
  await flow.getByRole("radio", { name: "5 days" }).click();
  await at("blackout");
  await flow.getByRole("radio", { name: "No" }).click();

  // A guess is pre-answered: check it and go on.
  await at("regulated_industry");
  await expect(flow.getByText("This is my guess — please check it")).toBeVisible();
  await expect(flow.getByRole("radio", { name: "No" })).toHaveAttribute("aria-checked", "true");
  await next.click();
  await at("primary_goal");
  await next.click();

  // Esther's own question changes the hours, so skipping asks first
  // (revision 3); "Not sure" assumes her guess, marked to confirm.
  await at("q:Q1");
  await expect(flow.getByTestId("esther-affects")).toHaveText("Changes the hours");
  await next.click();
  await expect(flow.getByTestId("esther-skip-confirm")).toBeVisible();
  await flow.getByRole("button", { name: "Cancel" }).click();
  await at("q:Q1");

  // Any question opens in one click. Jumping past one that changes the hours
  // is not a quiet skip: the review still asks for it and Build waits.
  const steps = flow.getByTestId("esther-steps");
  await steps.getByRole("button", { name: /^question 3: /i }).click();
  await at("start_date");
  await expect(steps.locator('[aria-current="step"]')).toHaveText("3");
  await expect(flow.getByText("3 of 9")).toBeVisible();
  const stepsBox = await steps.evaluate((el) => ({
    fits: el.scrollWidth <= el.clientWidth,
    smallest: Math.min(...[...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect().height)),
  }));
  expect(stepsBox.fits).toBe(true);
  expect(stepsBox.smallest).toBeGreaterThanOrEqual(24);
  await steps.getByRole("button", { name: /^review$/i }).click();
  await at("review");
  await expect(flow.getByTestId("esther-missing")).toContainText("question 9");
  await expect(flow.getByRole("button", { name: /build my estimate/i })).toBeDisabled();
  await expect(flow.locator('[data-review="q:Q1"]')).toContainText("Needs an answer");
  await steps.getByRole("button", { name: /^question 9: /i }).click();
  await at("q:Q1");
  await flow.getByRole("radio", { name: "Not sure — assume Up to 10" }).click();

  // The review: everything she'll use, found answers included.
  await at("review");
  const build = flow.getByRole("button", { name: /build my estimate/i });
  const review = flow.getByTestId("esther-review");
  await expect(review.locator('[data-review="starting_point"]')).toContainText("Replacing their current website — https://example.com");
  await expect(review.locator('[data-review="review_days"]')).toContainText("5 working days");
  await expect(review.locator('[data-review="q:Q1"]')).toContainText("Up to 10 (assumed, not confirmed)");

  // Changing a found answer shows the client's words, then comes back here.
  await review.locator('[data-review="starting_point"]').click();
  await at("starting_point");
  await expect(flow.getByText("“replace our old site”")).toBeVisible();
  await flow.getByRole("button", { name: /^done$/i }).click();
  await at("review");

  // Risks & assumptions are confirmed before she drafts (it costs tokens).
  const risks = flow.getByTestId("risk-review");
  await expect(risks.getByTestId("risk-review-assumptions")).toContainText("The order form covers up to 10 cake types.");
  await expect(risks.getByTestId("risk-review-risks")).toContainText("Replacing a live website");
  await expect(build).toBeDisabled();
  await expect(flow.getByTestId("esther-missing")).toContainText("Confirm you've reviewed the risks and assumptions");
  await risks.getByTestId("risk-review-ack").click();
  await expect(flow.getByTestId("esther-missing")).toContainText("All set");

  await build.click();
  await expect(flow.getByText("Esther is drafting your estimate")).toBeVisible();

  // The estimate opens, ready to review.
  await page.waitForURL(/\/proposals\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const id = page.url().split("/").pop()!;
  try {
    const card = page.getByTestId("esther-draft-card");
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText("bakery-brief.txt");
    await expect(card.getByTestId("esther-to-confirm")).toHaveText("Confirm hours on 1 new task");
    // Its list jumps to the line that needs the developer.
    await card.getByTestId("esther-to-confirm").click();
    await card.getByRole("button", { name: /cake order form with flavour options/i }).click();
    const target = page
      .locator('[id^="line-"]')
      .filter({ has: page.locator('input[value="Cake order form with flavour options"]') });
    await expect(target).toBeInViewport();
    await expect(card).toContainText("Sync orders to their POS"); // not priced
    await expect(card).toContainText("Which POS do they use?");
    await expect(card.getByTestId("esther-based-on")).toContainText("no past approved estimates"); // mock sent no history

    // Esther's lines are marked, and say why.
    const tags = page.getByTestId("esther-line-tag");
    await expect(tags).toHaveCount(4); // 2 drafted + PM + QA
    await tags.first().click();
    await expect(page.getByTestId("esther-line-note").first()).toContainText("Why Esther added this");

    // Saved as drafted: context, schedule and lines are in the database.
    const row = await (
      await fetch(`${sbUrl}/rest/v1/proposals?id=eq.${id}&select=*`, {
        headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` },
      })
    ).json();
    expect(row[0].line_items).toHaveLength(4);
    expect(row[0].schedule_plan).toMatchObject({ review_days: 5, blackout: false, start_date: null });
    expect(row[0].context.esther.uncovered).toEqual(["R3"]);
    // The confirmation is logged with the list that was shown.
    expect(row[0].context.esther.review_ack.risks.join(" ")).toContain("Replacing a live website");
    expect(row[0].context.esther.review_ack.at).toBeTruthy();
    expect(row[0].context.constraints).toEqual(["scope"]);
    expect(row[0].context.requirements_complete).toBe(true);
    expect(row[0].requirements_unclear).toBe(false);
    expect(row[0].schedule_plan.strategy).toBe("efficient");
    expect(row[0].context.assumptions).toEqual(["The order form covers up to 10 cake types (to confirm)", ...DRAFT.assumptions]);
    expect(row[0].discovery).toBeNull();
  } finally {
    await fetch(`${sbUrl}/rest/v1/proposals?id=eq.${id}`, {
      method: "DELETE",
      headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` },
    });
  }
});

test("Esther not set up: her card says so and can't be chosen", async ({ page }) => {
  await page.route("**/api/esther", (r) => r.fulfill({ json: { ready: false } }));
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  const card = page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i });
  await expect(card).toBeDisabled();
  await expect(card).toContainText("Not set up yet");
  await page.getByTestId("estimate-chooser").getByRole("button", { name: /build it myself/i }).click();
  await expect(page.getByRole("dialog", { name: "New estimate" }).getByText("How do you want to scope it?")).toBeVisible();
});

test("Esther's face blinks — and holds still for reduced motion", async ({ page }) => {
  await page.route("**/api/esther", (r) => r.fulfill({ json: { ready: true } }));
  const open = async () => {
    await page.goto("/proposals");
    await waitForApp(page);
    await page.getByRole("button", { name: /^new estimate$/i }).first().click();
    const face = page.getByTestId("estimate-chooser").getByTestId("esther-face");
    await expect(face).toBeVisible();
    // Every stacked frame actually loaded (a 404 would show as a gap mid-blink).
    await expect
      .poll(() => face.locator("img").evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).naturalWidth > 0)))
      .toBe(true);
    // Record which frame shows, every 20 ms, across one blink cycle (~4 s).
    return face.evaluate(
      (el) =>
        new Promise<string[]>((done) => {
          const seen = new Set<string>();
          const t = setInterval(() => seen.add(el.getAttribute("data-frame") ?? ""), 20);
          setTimeout(() => (clearInterval(t), done([...seen])), 4500);
        }),
    );
  };
  expect((await open()).sort()).toEqual(["base", "blink-1", "blink-2"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await open()).toEqual(["base"]);
});

test("the dropzone takes Excel and CSV, and names what it takes when it can't", async ({ page }) => {
  await page.route("**/api/esther", (r) => r.fulfill({ json: { ready: true } }));
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  await page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i }).click();
  const flow = page.getByTestId("esther-flow");
  await expect(flow).toContainText("PDF, Word, Excel, CSV or text");
  const input = flow.getByTestId("esther-file-input");
  const read = flow.getByRole("button", { name: /let esther read it/i });
  await flow.getByTestId("esther-constraint").getByRole("checkbox", { name: /^none of these/i }).click();
  await flow.getByTestId("esther-constraint").getByRole("radio", { name: /^best-fit/i }).click();
  for (const name of ["scope.xlsx", "scope.csv"]) {
    await input.setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from("Page,Hours") });
    await expect(read).toBeEnabled();
    await expect(flow.getByRole("alert")).toHaveCount(0);
    await expect(flow.getByText(name)).toBeVisible();
    await flow.getByRole("button", { name: /remove|choose a different file/i }).first().click();
  }
  await input.setInputFiles({ name: "x.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
  await expect(flow.getByRole("alert")).toContainText("Excel (.xlsx), CSV");
});

test("Esther: save and finish later keeps her reading and reopens at the questions", async ({ page }) => {
  test.skip(!sbUrl || !sbKey, "needs the live database");
  test.setTimeout(120_000);
  await mockEsther(page);
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  await page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i }).click();
  const flow = page.getByTestId("esther-flow");
  await flow.getByTestId("esther-file-input").setInputFiles({
    name: "bakery-brief.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Sunrise Bakery wants a new WordPress site to replace our old site, with order cakes online."),
  });
  await flow.getByTestId("esther-constraint").getByRole("checkbox", { name: /^scope/i }).click();
  // Scope fixed but requirements missing: she doesn't start; it can only be saved for later.
  const readIt = flow.getByRole("button", { name: /let esther read it/i });
  await flow.getByTestId("esther-constraint").getByRole("radio", { name: /^no$/i }).click();
  await expect(flow.getByTestId("scope-gate-note")).toBeVisible();
  await expect(readIt).toBeDisabled();
  await expect(flow.getByTestId("esther-save-later-drop")).toBeEnabled();
  await flow.getByTestId("esther-constraint").getByRole("radio", { name: /^yes$/i }).click();
  await readIt.click();
  const step = flow.getByTestId("esther-step");
  await expect(step).toHaveAttribute("data-step", "intro", { timeout: 15_000 });
  await flow.getByRole("button", { name: /let's go/i }).click();
  await expect(step).not.toHaveAttribute("data-step", "intro");
  const savedAt = await step.getAttribute("data-step");
  await flow.getByRole("button", { name: /save and finish later/i }).click();
  await expect(page.getByText("Saved — finish it later")).toBeVisible();

  const rows = await (
    await fetch(
      `${sbUrl}/rest/v1/proposals?title=eq.${encodeURIComponent(`${E2E_PREFIX} Esther bakery site`)}&context->esther_pending=not.is.null&select=id,line_items,context`,
      { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` } },
    )
  ).json();
  const ids: string[] = rows.map((r: { id: string }) => r.id);
  try {
    expect(rows).toHaveLength(1);
    expect(rows[0].line_items).toEqual([]);
    expect(rows[0].context.esther_pending.file_name).toBe("bakery-brief.txt");
    expect(rows[0].context.esther_pending.constraint).toMatchObject({ keys: ["scope"], requirements_complete: true });
    expect(rows[0].context.esther_pending.step).toBe("details");
    expect(rows[0].context.esther_pending.at).toBe(savedAt);
    await expect(page.getByText("Waiting for your answers").first()).toBeVisible();

    // Reopen: back on the exact question she was on.
    await page.goto(`/proposals/${ids[0]}`);
    await waitForApp(page);
    await page.getByTestId("esther-pending").getByRole("button", { name: /continue with esther/i }).click();
    await expect(step).toHaveAttribute("data-step", savedAt!);
  } finally {
    // Deleting the row directly skips the app's own file cleanup, so remove the kept brief too.
    const kept = rows.map((r: { context: { esther_pending?: { file_path?: string } } }) => r.context.esther_pending?.file_path).filter(Boolean);
    if (kept.length) {
      const gone = await fetch(`${sbUrl}/storage/v1/object/esther-documents`, {
        method: "DELETE",
        headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: kept }),
      });
      expect.soft(gone.ok, "the kept test brief is removed from Storage").toBe(true);
    }
    for (const id of ids) {
      await fetch(`${sbUrl}/rest/v1/proposals?id=eq.${id}`, {
        method: "DELETE",
        headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` },
      });
    }
  }
});

for (const ok of [true, false]) {
  test(`Esther: an estimate saved before she worded answers ${ok ? "gets quote sentences once, and keeps them" : "keeps the plain answers when wording fails"}`, async ({ page }) => {
    test.skip(!sbUrl || !sbKey, "needs the live database");
    test.setTimeout(120_000);
    await mockEsther(page);
    const headers = { apikey: sbKey, Authorization: `Bearer ${sbKey}`, "Content-Type": "application/json", Prefer: "return=representation" };
    const title = `${E2E_PREFIX} Esther older reading ${ok} ${Date.now()}`;
    const { statements: _none, ...oldQuestion } = SCAN.questions[0];
    void _none;
    const pending = {
      scan: { ...SCAN, questions: [oldQuestion] },
      draft: {
        title, client_name: "Sunrise Bakery", platform: "wordpress", primary_goal: "lead_gen", starting_point: "new", current_url: "",
        regulated_industry: false, regulated_type: null, start_date: "2035-01-08", hard_deadline: "", review_days: 3,
        blackout: false, blackout_notes: "", extra: { Q1: "About 12 kinds" }, skipped: [],
      },
      step: "details", at: "review", pasted: "Sunrise Bakery wants a new WordPress site with order cakes online.",
      deal_breakers: { picked: [] }, constraint: { keys: [], requirements_complete: null, strategy: "efficient" },
      note: "", file_name: "Pasted scope", saved_at: new Date().toISOString(),
    };
    const owner = await (await fetch(`${sbUrl}/rest/v1/profiles?role=eq.manager&select=id&limit=1`, { headers })).json();
    const made = await fetch(`${sbUrl}/rest/v1/proposals`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title, platform: "wordpress", owner_id: owner[0]?.id, line_items: [], context: { esther_pending: pending } }),
    });
    const made0 = await made.json();
    expect(made.status, JSON.stringify(made0)).toBe(201);
    const id: string = made0[0].id;
    let calls = 0;
    await page.route("**/api/esther/statements", async (r) => {
      calls++;
      expect(r.request().postDataJSON().questions[0]).toMatchObject({ id: "Q1", answer: "About 12 kinds" });
      if (!ok) return r.fulfill({ status: 503, json: { error: "busy", code: "busy" } });
      return r.fulfill({
        json: { questions: [{ id: "Q1", said: "The order form will offer about 12 kinds of cake.", statements: SCAN.questions[0].statements }] },
      });
    });
    try {
      await page.goto(`/proposals/${id}`);
      await waitForApp(page);
      const resume = page.getByTestId("esther-pending").getByRole("button", { name: /continue with esther/i });
      await resume.click();
      const answers = page.getByTestId("risk-review-answers");
      if (!ok) {
        await expect(page.getByTestId("risk-review-answers-note")).toContainText("when she drafts");
        await expect(answers).toHaveText("About 12 kinds");
        await expect(page.getByTestId("risk-review-ack")).toBeEnabled();
        return;
      }
      await expect(answers).toHaveText("The order form will offer about 12 kinds of cake.");
      await expect(page.getByTestId("risk-review-answers-note")).toHaveCount(0);
      await expect
        .poll(async () => {
          const [row] = await (await fetch(`${sbUrl}/rest/v1/proposals?id=eq.${id}&select=context`, { headers })).json();
          return row.context.esther_pending.scan.questions[0].said?.statement;
        })
        .toBe("The order form will offer about 12 kinds of cake.");
      // Opened again: already worded, nothing charged.
      await page.reload();
      await waitForApp(page);
      await resume.click();
      await expect(answers).toHaveText("The order form will offer about 12 kinds of cake.");
      expect(calls).toBe(1);
    } finally {
      await fetch(`${sbUrl}/rest/v1/proposals?id=eq.${id}`, { method: "DELETE", headers });
    }
  });
}

test("Esther: save and finish later works on the first screen and reopens it as it was", async ({ page }) => {
  test.skip(!sbUrl || !sbKey, "needs the live database");
  test.setTimeout(120_000);
  await mockEsther(page);
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  await page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i }).click();
  const flow = page.getByTestId("esther-flow");
  const save = flow.getByTestId("esther-save-later-drop");
  await expect(save).toBeDisabled(); // nothing on the screen yet
  await flow.getByTestId("esther-constraint").getByRole("checkbox", { name: /^time/i }).click();
  await flow.getByTestId("esther-constraint").getByRole("checkbox", { name: /^scope/i }).click();
  await flow.getByTestId("esther-constraint").getByRole("radio", { name: /^no$/i }).click();
  await flow.getByLabel("Client's deadline").fill("2035-03-15");
  await flow.getByRole("button", { name: /paste/i }).first().click();
  const text = `${E2E_PREFIX} first-screen brief: a five-page site for a florist.`;
  await flow.getByRole("textbox").first().fill(text);
  await save.click();
  await expect(page.getByText("Saved — finish it later")).toBeVisible();

  const rows = await (
    await fetch(
      `${sbUrl}/rest/v1/proposals?context->esther_pending->>pasted=eq.${encodeURIComponent(text)}&select=id,line_items,context`,
      { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` } },
    )
  ).json();
  const ids: string[] = rows.map((r: { id: string }) => r.id);
  try {
    expect(rows).toHaveLength(1);
    expect(rows[0].line_items).toEqual([]);
    expect(rows[0].context.esther_pending.step).toBe("drop");
    expect(rows[0].context.esther_pending.scan ?? null).toBeNull();
    expect(rows[0].context.esther_pending.constraint).toMatchObject({ keys: ["time", "scope"], requirements_complete: false });

    await page.goto(`/proposals/${ids[0]}`);
    await waitForApp(page);
    await page.getByTestId("esther-pending").getByRole("button", { name: /continue with esther/i }).click();
    const reopened = page.getByTestId("esther-flow");
    await expect(reopened.getByRole("textbox").first()).toHaveValue(text);
    await expect(reopened.getByTestId("esther-constraint").getByRole("checkbox", { name: /^time/i })).toBeChecked();
    await expect(reopened.getByLabel("Client's deadline")).toHaveValue("2035-03-15");
    await expect(reopened.getByTestId("esther-constraint").getByRole("radio", { name: /^no$/i })).toBeChecked();
  } finally {
    for (const id of ids) {
      await fetch(`${sbUrl}/rest/v1/proposals?id=eq.${id}`, {
        method: "DELETE",
        headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` },
      });
    }
  }
});

for (const c of [
  { name: "is used and not asked again", doc: sourced(null), asked: false },
  { name: "is asked about when the document gives another date", doc: sourced("2035-04-01", "document", "live by April 1"), asked: true },
]) {
  test(`Esther: a deadline typed on the first screen ${c.name}`, async ({ page }) => {
    await mockEsther(page);
    await page.route("**/api/esther/scan", (r) =>
      r.fulfill({ json: { scan: { ...SCAN, hard_deadline: c.doc }, fileName: "Pasted scope" } }),
    );
    await page.goto("/proposals");
    await waitForApp(page);
    await page.getByRole("button", { name: /^new estimate$/i }).first().click();
    await page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i }).click();
    const flow = page.getByTestId("esther-flow");
    await flow.getByRole("button", { name: /paste/i }).first().click();
    await flow.getByRole("textbox").first().fill("Sunrise Bakery wants a new WordPress site with cake orders online.");
    const deadline = flow.getByLabel("Client's deadline");
    // On its own the Deadline deal-breaker asks for it; with Time ticked, Time does. Once either way.
    await flow.locator("#deal-breaker-deadline").click();
    await expect(deadline).toHaveCount(1);
    await flow.getByTestId("esther-constraint").getByRole("checkbox", { name: /^time/i }).click();
    await expect(deadline).toHaveCount(1);
    // A past day is refused, and so is one no job could meet (today).
    const read = flow.getByRole("button", { name: /let esther read it/i });
    await expect(read).toBeEnabled();
    await deadline.fill("2020-01-15");
    await expect(flow.getByTestId("deadline-past")).toBeVisible();
    await expect(read).toBeDisabled();
    await expect(deadline).toHaveAttribute("min", /^\d{4}-\d{2}-\d{2}$/);
    await deadline.fill(todayIso());
    await expect(flow.getByTestId("deadline-past")).toHaveCount(0);
    await expect(flow.getByTestId("deadline-too-soon")).toContainText("the earliest possible launch is");
    await expect(read).toBeDisabled();
    // The first day the calendar offers is the first one that works.
    const earliest = (await deadline.getAttribute("min"))!;
    expect(earliest > todayIso()).toBe(true);
    await deadline.fill(earliest);
    // Possible, but under 7 working days: a rush job has to be ticked, per date.
    const rush = flow.getByTestId("deadline-rush");
    await expect(rush).toContainText("less than 7 working days away");
    await expect(read).toBeDisabled();
    await rush.getByRole("checkbox").click();
    await expect(read).toBeEnabled();
    await deadline.fill("2035-03-15");
    await expect(rush).toHaveCount(0);
    await read.click();
    // name, client, start, review, blackout, regulated, goal, Q1 (+ the deadline when they disagree)
    await expect(flow.getByText(`I have ${c.asked ? 9 : 8} quick questions`)).toBeVisible({ timeout: 15_000 });
  });
}

test("Esther: a deadline in the document that has passed is asked again", async ({ page }) => {
  await mockEsther(page);
  await page.route("**/api/esther/scan", (r) =>
    r.fulfill({
      json: { scan: { ...SCAN, hard_deadline: sourced("2020-01-15", "document", "live by January 15") }, fileName: "Pasted scope" },
    }),
  );
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  await page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i }).click();
  const flow = page.getByTestId("esther-flow");
  await flow.getByRole("button", { name: /paste/i }).first().click();
  await flow.getByRole("textbox").first().fill("Sunrise Bakery wants a new WordPress site with cake orders online.");
  await flow.getByTestId("esther-constraint").getByRole("checkbox", { name: /^time/i }).click();
  await flow.getByRole("button", { name: /let esther read it/i }).click();
  await expect(flow.getByText("I have 9 quick questions")).toBeVisible({ timeout: 15_000 });
});

test("Esther: a deadline and budget her rough estimate can't fit stop her before the questions", async ({ page }) => {
  await mockEsther(page);
  let scans = 0;
  await page.route("**/api/esther/scan", (r) => {
    scans++;
    return r.fulfill({ json: { scan: { ...SCAN, rough_hours: 400 }, fileName: "Pasted scope" } });
  });
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  await page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i }).click();
  const flow = page.getByTestId("esther-flow");
  await flow.getByRole("button", { name: /paste/i }).first().click();
  await flow.getByRole("textbox").first().fill("Sunrise Bakery wants a new WordPress site with cake orders online.");
  const constraint = flow.getByTestId("esther-constraint");
  await constraint.getByRole("checkbox", { name: /^time/i }).click();
  await constraint.getByRole("checkbox", { name: /^cost/i }).click();
  const read = flow.getByRole("button", { name: /let esther read it/i });
  const deadline = flow.getByLabel("Client's deadline");
  const budget = flow.getByLabel("Budget cap in dollars");
  // Free, before anything is sent: a budget below the smallest job.
  await budget.fill("20");
  await expect(flow.getByTestId("budget-too-low")).toBeVisible();
  await expect(read).toBeDisabled();
  await budget.fill("2000");
  const earliest = (await deadline.getAttribute("min"))!;
  await deadline.fill(earliest);
  await flow.getByTestId("deadline-rush").getByRole("checkbox").click();
  await read.click();

  // Her rough estimate, and she stops.
  const card = flow.getByTestId("esther-outlook");
  await expect(card).toHaveAttribute("data-blocks", "true", { timeout: 15_000 });
  await expect(card).toContainText("280 – 520 hours");
  await expect(card).toContainText("It can't be live by");
  await expect(card).toContainText("It doesn't fit the $2,000 budget");
  const go = flow.getByRole("button", { name: /let's go/i });
  await expect(go).toBeDisabled();
  await expect(flow.getByRole("button", { name: /save and finish later/i })).toBeVisible();

  // Knowingly going on is allowed; changing a limit asks again.
  await card.getByTestId("esther-outlook-accept").click();
  await expect(go).toBeEnabled();
  await card.getByRole("button", { name: /^use \$/i }).click();
  await expect(card).not.toContainText("budget.");
  await expect(go).toBeDisabled();
  await card.getByRole("button", { name: /^Use [A-Z][a-z]{2} \d/ }).click();
  await expect(card).toHaveAttribute("data-blocks", "false");
  await expect(card).toContainText("Fits the deadline and the budget so far.");
  await expect(go).toBeEnabled();

  // Back to the first screen and on again: the same document isn't read (paid for) twice.
  await flow.getByRole("button", { name: /^back$/i }).click();
  const safe = await deadline.inputValue();
  await flow.getByRole("button", { name: /^continue$/i }).click();
  await expect(card).toBeVisible();
  expect(scans).toBe(1);

  // The client agrees to a later deadline: changed on the review, and the first
  // screen follows it instead of putting its old date back.
  await go.click();
  await flow.getByTestId("esther-steps").getByRole("button").last().click();
  await flow.locator('[data-review="hard_deadline"]').click();
  await flow.getByLabel("Deadline: pick a date").fill("2035-03-15");
  await flow.getByRole("button", { name: /^done$/i }).click();
  await expect(flow.locator('[data-review="hard_deadline"]')).toContainText("2035");
  await flow.getByTestId("esther-steps").getByRole("button").first().click();
  await flow.getByRole("button", { name: /^back$/i }).click();
  await flow.getByRole("button", { name: /^back$/i }).click();
  await expect(deadline).toHaveValue("2035-03-15");
  await flow.getByRole("button", { name: /^continue$/i }).click();
  await go.click();
  await flow.getByTestId("esther-steps").getByRole("button").last().click();
  await expect(flow.locator('[data-review="hard_deadline"]')).toContainText("2035");

  // Tight again: the risk itself offers the change, and Done returns to the review.
  const tight = new Date(`${safe}T00:00:00Z`);
  tight.setUTCDate(tight.getUTCDate() - 3);
  const change = flow.getByTestId("risk-review-risks").getByRole("button", { name: "Change deadline" });
  await expect(change).toHaveCount(0);
  await flow.locator('[data-review="hard_deadline"]').click();
  await flow.getByLabel("Deadline: pick a date").fill(tight.toISOString().slice(0, 10));
  await flow.getByRole("button", { name: /^done$/i }).click();
  await expect(flow.getByTestId("risk-review-risks")).toContainText("is tight");
  await change.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/change-deadline.png" });
  await change.click();
  await flow.getByLabel("Deadline: pick a date").fill("2035-03-15");
  await flow.getByRole("button", { name: /^done$/i }).click();
  await expect(change).toHaveCount(0);
});

test("Esther: a yes/no style question offers No, takes a typed answer, and lists it under the assumptions", async ({ page }) => {
  await mockEsther(page);
  const question = "Should the calculator include add-to-cart, or only show results?";
  const found = <T,>(v: T) => sourced(v, "document", "x");
  await page.route("**/api/esther/scan", (r) =>
    r.fulfill({
      json: {
        scan: {
          ...SCAN,
          primary_goal: found("lead_gen"),
          regulated_industry: found(false),
          start_date: found("2035-01-08"),
          hard_deadline: found("2035-12-14"),
          review_days: found(3),
          blackout: found(false),
          questions: [{ ...SCAN.questions[0], question, options: ["Results only", "Full checkout"], suggested: "Results only", statements: ["The calculator shows results only.", "The calculator includes a full checkout.", "Add-to-cart is not included.", "The calculator will handle add-to-cart as follows: {answer}."] }],
        },
        fileName: "Pasted scope",
      },
    }),
  );
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  await page.getByTestId("estimate-chooser").getByRole("button", { name: /let esther estimate/i }).click();
  const flow = page.getByTestId("esther-flow");
  await flow.getByRole("button", { name: /paste/i }).first().click();
  await flow.getByRole("textbox").first().fill("Add a tile calculator to our existing WordPress site please.");
  await flow.getByTestId("esther-constraint").getByRole("checkbox", { name: /^none of these/i }).click();
  await flow.getByTestId("esther-constraint").getByRole("radio", { name: /^best-fit/i }).click();
  await flow.getByRole("button", { name: /let esther read it/i }).click();
  const step = flow.getByTestId("esther-step");
  await flow.getByRole("button", { name: /let's go/i }).click({ timeout: 15_000 });
  await flow.getByRole("button", { name: /^next$/i }).click(); // name
  await expect(step).toHaveAttribute("data-step", "client");
  if (await flow.getByTestId("esther-client").count()) {
    await flow.getByRole("button", { name: /find “sunrise bakery” in zoho/i }).click();
    await page.getByRole("dialog", { name: /find the client in zoho/i }).getByText("Sunrise Bakery").first().click();
    await page.getByRole("button", { name: /use the company only/i }).click();
  }
  await flow.getByRole("button", { name: /^next$/i }).click();

  await expect(step).toHaveAttribute("data-step", "q:Q1");
  await flow.getByRole("radio", { name: "No", exact: true }).click();
  await expect(step).toHaveAttribute("data-step", "review");
  const answers = flow.getByTestId("risk-review-answers");
  await expect(answers).toHaveText("Add-to-cart is not included.");

  await flow.locator('[data-review="q:Q1"]').click();
  await flow.getByLabel("Or type your own answer").fill("No, email the result");
  await flow.getByRole("button", { name: /^done$/i }).click();
  await expect(answers).toHaveText("The calculator will handle add-to-cart as follows: No, email the result.");
});
