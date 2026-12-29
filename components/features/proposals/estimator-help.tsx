"use client";

import * as React from "react";

import { SectionHelp } from "@/components/common/section-help";

/**
 * The Estimator's section help — every "?" in a section's top-right corner,
 * written in one place so it reads as one voice and is easy to keep true.
 *
 * ⚠️ This restates how the estimator behaves. When pricing, add-ons, the risk
 * buffer or the Zoho send change, change the matching entry here in the same
 * commit (the same rule as the tour copy in lib/tours/tours.ts).
 *
 * Plain language on purpose: "Responsive" was read as "is the site
 * responsive?" — it always is; the box is about whether that WORK is billed.
 */
const HELP = {
  details: {
    label: "quote details",
    title: "The basics of this estimate",
    body: (
      <>
        <p>
          <strong>Title</strong>{" "}and{" "}<strong>client</strong>{" "}appear on the PDF
          the client gets. The client is always picked with{" "}
          <strong>Find in Zoho</strong>{" "}— it can&apos;t be typed — so every
          estimate is tied to a real company and contact and can be sent to Zoho.
        </p>
        <p>
          <strong>Zoho deal</strong>{" "}is the deal this estimate prices.{" "}
          <strong>Products</strong>{" "}are what you&apos;re selling, from the Zoho
          catalogue; they become the deal&apos;s package rows and share the
          estimate&apos;s price between them. They are separate from the line
          items, which are the work.
        </p>
        <p>
          <strong>Platform</strong>{" "}decides which ready-made tasks the catalog
          offers on the Line items tab. Changing it keeps the rows you have.
        </p>
        <p>
          <strong>Notes</strong>{" "}print on the PDF and Excel too, so write them
          for the client.
        </p>
      </>
    ),
  },
  scopeSummary: {
    label: "the guided estimate",
    title: "What the questionnaire worked out",
    body: (
      <>
        <p>
          Your answers give a{" "}<strong>risk score</strong>{" "}(how much is still
          uncertain), an{" "}<strong>hours range</strong>{" "}from best case to worst
          case, and a{" "}<strong>launch date</strong>.
        </p>
        <p>
          <strong>Generate line items</strong>{" "}turns that estimate into the
          quote&apos;s lines, priced at today&apos;s rates.{" "}
          <strong>Regenerating replaces</strong>{" "}the lines you have, including
          any edits you made to them.
        </p>
        <p>
          The{" "}<strong>Questionnaire</strong>,{" "}<strong>Hours</strong>{" "}and{" "}
          <strong>Timeline</strong>{" "}tabs below show the detail behind each
          number.
        </p>
      </>
    ),
  },
  scopeEmpty: {
    label: "guided scoping",
    title: "Guided scoping is optional",
    body: (
      <>
        <p>
          Answer a short questionnaire about the project and the estimator
          works out the hours (best to worst case), a phased timeline and a
          risk score — then it can write the line items for you.
        </p>
        <p>
          Prefer to pick tasks yourself? Skip this and use the{" "}
          <strong>Line items</strong>{" "}tab. You can start guided scoping later
          without losing anything.
        </p>
        <p>
          Either way, the hours and the timeline are on the{" "}
          <strong>Review</strong>{" "}tab.
        </p>
      </>
    ),
  },
  tentativeTimeline: {
    label: "the tentative timeline",
    title: "A rough timeline, not a promise",
    body: (
      <>
        <p>
          Drawn from your line items and add-ons, starting today, skipping
          weekends, US holidays and the team&apos;s approved time off.
        </p>
        <p>
          It firms up when the estimate becomes a project:{" "}<strong>Start
          project</strong>{" "}lays it out as sprints, with the client&apos;s
          sign-offs in between, for the manager to adjust.
        </p>
      </>
    ),
  },
  lineItems: {
    label: "line items",
    title: "The work being quoted",
    body: (
      <>
        <p>Each row is one piece of work.</p>
        <p>
          <strong>Hours</strong>{" "}= base hours × tier × quantity. Tiers:{" "}
          <strong>Basic 1×</strong>,{" "}<strong>Advanced 1.5×</strong>,{" "}
          <strong>Custom 2×</strong>.
        </p>
        <p>
          <strong>Price</strong>{" "}= hours × the hourly rate of the row&apos;s
          role and level. The rate is fixed when the row is added, so later
          rate changes in Settings don&apos;t quietly change this quote.
        </p>
        <p>
          <strong>Browse catalog</strong>{" "}adds ready-made tasks for the
          platform;{" "}<strong>Add row</strong>{" "}adds your own. Rows are grouped by
          module, as on the PDF.
        </p>
        <p>
          <strong>Download CSV</strong>{" "}gives the tasks as a spreadsheet (hours,
          no prices). Edit it and{" "}<strong>Upload CSV</strong>: rows match by
          their ID, a row without one is a new task, a missing row is removed.
          You see the changes before anything is applied.
        </p>
        <p>
          <strong>Depends on</strong>{" "}(in a row&apos;s details) makes that
          work wait: it starts the working day after the rows it depends on
          finish. Rows with no dependency run side by side. Generated rows come
          with the usual order already set — setup before pages, wireframes
          before template designs — and you can change it.
        </p>
      </>
    ),
  },
  requirements: {
    label: "requirements not pinned down",
    title: "When the client hasn't decided yet",
    body: (
      <>
        <p>
          Tick this when the details are still fuzzy. Every line is then priced
          as{" "}<strong>Advanced (1.5×)</strong>{" "}— more hours, a higher price, a
          safer quote.
        </p>
        <p>
          It forces every line{" "}<em>to</em>{" "}Advanced, so a{" "}
          <strong>Custom (2×)</strong>{" "}line actually goes down. Untick it once
          the scope is firm and each line uses its own tier again.
        </p>
        <p>
          This changes the{" "}<strong>price</strong>{" "}through each line&apos;s
          hours. The risk buffer below adds a separate line and also moves the
          dates.
        </p>
      </>
    ),
  },
  projectContext: {
    label: "project context",
    title: "Project context",
    body: (
      <>
        <p>
          Asked here, on Setup, so every estimate answers it, including one
          that goes straight to Line items.
        </p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            <strong>Primary business goal</strong>: printed on the quote (PDF,
            Excel, client preview). It changes no hours.
          </li>
          <li>
            <strong>Starting point</strong>: Brand-new, Replacing their
            current website, or Small changes to a live site. Replacing adds a
            site audit (3–5 h of Discovery with the questionnaire; a suggested
            line without it). Small changes drops the new-site setup, platform
            setup and DNS / SSL work from the questionnaire&apos;s estimate.
          </li>
          <li>
            <strong>Regulated industry</strong>: a compliance review. 4–8 h of
            Discovery with the questionnaire; a suggested line without it.
          </li>
        </ul>
      </>
    ),
  },
  projectConstraint: {
    label: "the project constraints",
    title: "Project constraints",
    body: (
      <>
        <p>
          What the client has fixed. Tick every one that applies; they can all
          hold at once. Changeable here until the estimate is approved.
        </p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            <strong>Time</strong>: a fixed deadline. The plan&apos;s launch must
            make it.
          </li>
          <li>
            <strong>Scope</strong>: fixed requirements. Nothing is estimated
            until you answer Yes to &quot;Do you have all the
            requirements?&quot;, and no work is dropped without the
            client&apos;s approval.
          </li>
          <li>
            <strong>Cost</strong>: a fixed budget. The price, risk buffer
            included, must fit it.
          </li>
          <li>
            <strong>None of these</strong>: you pick Best-fit or Fastest.
          </li>
        </ul>
        <p>
          Who gets each task: Time alone uses Fastest; any other combination
          uses Best-fit, switching to Fastest only when Best-fit would miss the
          deadline.
        </p>
        <p>
          The estimate is checked against each one on the Review tab. Only a
          real miss is a conflict: it says why, with the numbers, asks which
          constraint takes priority, and offers alternatives. Nothing changes
          until you pick one, and changing a fixed deadline, budget or scope
          needs the client&apos;s approval, which is logged.{" "}<strong>Send to Zoho</strong>{" "}waits until every
          constraint holds.
        </p>
      </>
    ),
  },
  dealBreakers: {
    label: "deal-breakers",
    title: "Deal-breakers",
    body: (
      <>
        <p>
          Tick what the client won&apos;t move on, before the estimate is
          built. Esther reads them before she drafts and tries to fit the
          scope to them.
        </p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            <strong>Deadline</strong>: the planned launch must be on or before
            the client&apos;s deadline.
          </li>
          <li>
            <strong>Budget cap</strong>: the estimate&apos;s price, risk buffer
            included, must not go over the amount.
          </li>
          <li>
            <strong>Must-haves</strong>,{" "}<strong>Compliance</strong>{" "}and{" "}
            <strong>Other</strong>: written down, so nobody drops them.
            Compliance also needs the regulated industry set under Project
            context.
          </li>
        </ul>
        <p>
          A ticked one that isn&apos;t met shows in red here and under Before
          you send, and{" "}<strong>Send to Zoho</strong>{" "}waits until it&apos;s
          met, or unticked.
        </p>
      </>
    ),
  },
  scheduleInputs: {
    label: "the schedule",
    title: "Schedule",
    body: (
      <>
        <p>
          The client&apos;s calendar, for every estimate, with or without the
          questionnaire. It moves{" "}<strong>dates</strong>{" "}only, never the
          price.
        </p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            <strong>Start date</strong>: when work can begin. Empty means today.
          </li>
          <li>
            <strong>Hard deadline</strong>: optional. The Timeline card warns
            when the launch lands after it.
          </li>
          <li>
            <strong>Client review time</strong>: working days the client takes
            at each sign-off (scope, design approval, testing the finished site).
          </li>
          <li>
            <strong>Blackout periods</strong>: adds 10 working days before
            launch. Note when and why.
          </li>
        </ul>
        <p>Locked with the price once the estimate is approved.</p>
      </>
    ),
  },
  schedulePlan: {
    label: "the timeline",
    title: "Timeline",
    body: (
      <>
        <p>
          This decides{" "}<strong>when</strong>{" "}the project starts and launches,
          and{" "}<strong>who</strong>{" "}does each task. Hours and price never
          change.
        </p>
        <p>
          The start date, deadline, review time and blackouts it plans around
          are on the{" "}<strong>Schedule</strong>{" "}card above.
        </p>
        <p>
          <strong>At a glance</strong>
        </p>
        <table className="w-full table-fixed border-collapse text-[0.7rem] [&_td]:border-t [&_td]:border-border/60 [&_td]:px-1 [&_td]:py-1 [&_td]:align-top [&_th]:px-1 [&_th]:pb-1 [&_th]:text-left [&_th]:font-medium [&_th]:text-foreground">
          <thead>
            <tr>
              <th className="w-[26%]" />
              <th>Best-fit</th>
              <th>Fastest</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Picks</td>
              <td>Most skill stars</td>
              <td>Who finishes first</td>
            </tr>
            <tr>
              <td>If tied</td>
              <td>Who finishes first</td>
              <td>Most skill stars</td>
            </tr>
            <tr>
              <td>Still tied</td>
              <td>Least work already on their plate</td>
              <td>Least work already on their plate</td>
            </tr>
            <tr>
              <td>Launch</td>
              <td>Can be later (waits for the best person)</td>
              <td>Usually earliest</td>
            </tr>
            <tr>
              <td>Use when</td>
              <td>Quality matters most</td>
              <td>The deadline matters most</td>
            </tr>
            <tr>
              <td>Price</td>
              <td>Same</td>
              <td>Same</td>
            </tr>
          </tbody>
        </table>
        <p>
          <strong>How it&apos;s decided.</strong>{" "}First, who{" "}<em>can</em>{" "}take
          each task (the same for every option):
        </p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            If anyone has a{" "}<strong>work key</strong>{" "}for the task&apos;s role
            (Team → a member&apos;s star → Work keys), only key holders. Level 2
            can take Level 1 work, not the other way round.
          </li>
          <li>
            Otherwise, people with the matching{" "}<strong>skill</strong>: the
            platform (e.g. WordPress), Quality Assurance for QA tasks, hosting or
            DNS for launch tasks.
          </li>
          <li>
            Nobody qualifies? The task is left for you to assign, and still gets
            time on the timeline.
          </li>
        </ul>
        <p>Then how soon each of them could finish it:</p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>Their hours per day (Workload → weekly hours ÷ 5).</li>
          <li>
            Work already on their plate on other projects (Workload&apos;s
            allocated tasks). What is overdue or due within a week is done
            first; what is due later takes a small share of each day until its
            due date.
          </li>
          <li>Approved time off, weekends and US holidays.</li>
        </ul>
        <p>
          <strong>How the timeline is laid out (sprints).</strong>
        </p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>
            <strong>Sprint 0</strong>{" "}is discovery, content and design. It
            ends with the client signing off the scope, delivering content and
            approving the design. Nothing is built before that.
          </li>
          <li>
            <strong>Sprints 1, 2…</strong>{" "}are the building, each as long as
            Settings → Workspace → Sprint length (2 weeks unless changed). Every
            build task gets its own{" "}<strong>test task</strong>, starting the
            day after it is built (the estimate&apos;s QA hours, split by size).
            Each sprint ends with a client review: the next sprint starts
            when it is done, and after the last sprint, acceptance testing
            does.
          </li>
          <li>
            <strong>Launch &amp; Handoff</strong>{" "}starts with the client
            testing the finished site (acceptance testing) and approving
            go-live. Then the launch work.
          </li>
          <li>
            Each client step takes the{" "}<strong>client review time</strong>{" "}
            above. It is the client&apos;s time: no hours, no price, nobody on
            the team.
          </li>
        </ul>
        <p>
          Approving the estimate locks the choice and remembers the launch
          date.{" "}<strong>Start project</strong>{" "}uses the same plan with
          today&apos;s team, and warns if it would now finish later.
        </p>
      </>
    ),
  },
  riskBuffer: {
    label: "the risk buffer",
    title: "Extra time for surprises",
    body: (
      <>
        <p>
          Makes the timeline longer to allow for things you can&apos;t list —
          a slow client, an undocumented system, a late surprise.
        </p>
        <p>
          It adjusts the{" "}<strong>dates and the price</strong>. The quote gets a{" "}
          <strong>Schedule risk buffer</strong>{" "}line: that percentage of the
          estimate&apos;s hours, priced at the same percentage of its price. It
          shows on the PDF, the Excel file and the price sent to Zoho.
        </p>
        <p>
          On the schedule it is{" "}<strong>time held back</strong>: that
          percentage of the plan&apos;s working days, placed after the last
          sprint review and before the client&apos;s acceptance testing. 20% on
          a 40-day plan moves the launch about 8 working days. It shows as a
          striped{" "}<strong>Risk buffer</strong>{" "}bar on the Timeline.
        </p>
        <p>
          It is locked once the estimate is approved or billed. An estimate
          approved before the buffer was priced keeps the price the client
          agreed to.
        </p>
        <p>
          The buffer carries over to the project when you press{" "}
          <strong>Start project</strong>.
        </p>
      </>
    ),
  },
  rates: {
    label: "hourly rates",
    title: "Which rates this quote uses",
    body: (
      <>
        <p>
          Each line keeps the hourly rate it had when it was added. So when
          someone changes a rate in Settings, existing quotes don&apos;t
          change by themselves.
        </p>
        <p>
          If today&apos;s rates differ, this card says so.{" "}
          <strong>Update to current rates</strong>{" "}shows the old and new price
          first, and only changes the quote if you confirm.
        </p>
      </>
    ),
  },
  addons: {
    label: "roll-up add-ons",
    title: "Extra hours on top of development",
    body: (
      <>
        <p>
          Each box asks one question:{" "}<strong>should this quote charge extra
          hours for this kind of work?</strong>{" "}It isn&apos;t asking whether the
          site will be responsive or designed — only whether that time is
          billed here.
        </p>
        <ul className="list-disc space-y-1 pl-4">
          <li>
            <strong>Responsive</strong>{" "}— making the pages work on phones and
            tablets.
          </li>
          <li>
            <strong>Design</strong>{" "}— mockups and visual design.
          </li>
          <li>
            <strong>QA</strong>{" "}— testing.
          </li>
          <li>
            <strong>PM</strong>{" "}— project management: meetings, updates,
            coordination. Simple 10%, Complex 15%, or type your own.
          </li>
        </ul>
        <p>
          <strong>They stack, in order.</strong>{" "}
          {"100 h dev → +25 h responsive (125) → +44 h design (169) → +34 h QA (203) → +20 h PM = about 223 h."}
        </p>
        <p>
          <strong>Tick it or not?</strong>{" "}If the line items&apos; hours
          already include that work, leave it off — or the client pays twice.
          If they don&apos;t, tick it — or that work is quoted for free.
        </p>
      </>
    ),
  },
  totals: {
    label: "totals",
    title: "How the final number is built",
    body: (
      <>
        <p>
          Development hours, plus each add-on that is switched on, give the
          total hours. Each line&apos;s hours × its rate, added up, give the
          price.
        </p>
        <p>
          This is the figure on the PDF header and the one sent to Zoho.
        </p>
      </>
    ),
  },
  review: {
    label: "the client preview",
    title: "What the client sees",
    body: (
      <>
        <p>
          This is exactly what goes into the PDF and Excel. Client documents
          show{" "}<strong>prices only</strong>{" "}— never roles, levels or hourly
          rates.
        </p>
        <p>
          <strong>Send to Zoho</strong>{" "}creates the deal (or updates the linked
          one) and attaches this PDF. You see exactly what will be written
          before anything is sent, and nothing in Zoho can be deleted from
          here, so check the preview.
        </p>
        <p>
          <strong>Team review</strong>{" "}comes first: a developer checks the
          hours (and a creative too, when there is design work). They see hours
          only, never prices, and send their changes back for you to accept.
          Send to Zoho and Approve wait until then; an admin can skip it.
        </p>
      </>
    ),
  },
} satisfies Record<string, { label: string; title: string; body: React.ReactNode }>;

export type EstimatorHelpSection = keyof typeof HELP;

export function EstimatorHelp({
  section,
  corner,
  className,
}: {
  section: EstimatorHelpSection;
  /** For a section with no card header: pin to its top-right corner. */
  corner?: boolean;
  className?: string;
}) {
  const h = HELP[section];
  return (
    <SectionHelp label={h.label} title={h.title} corner={corner} className={className}>
      {h.body}
    </SectionHelp>
  );
}
