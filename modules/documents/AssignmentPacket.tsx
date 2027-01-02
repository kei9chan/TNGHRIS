import React, { useState } from "react";
import type { Data, Person, Draft } from "./AssignmentReview";

type Page = { title: string; sections: [string, string][] };
export function assemble(p: Person, d: Draft, data: Data) {
  const pages: Page[] = [],
    holds: string[] = [];
  const add = (title: string, ...sections: [string, string][]) =>
    pages.push({ title, sections });
  const home = data.companies.find((x) => x.id === p.home);
  const host = data.companies.find((x) => x.id === d.host);
  const external = ["project", "support", "transfer"].includes(d.kind);
  const timed = ["project", "support"].includes(d.kind);
  const person = p.name?.trim() || "[verify identity]";
  const source = home?.name || "[verify home corporation]";
  const recipient = host?.name || "[verify receiving corporation]";
  const scope = d.scope.trim() || "[define scope]";
  const term = (d.start || "[start]") + " through " + (d.end || "[end]");
  const period: [string, string] = [
    "Proposed period",
    term +
      ". Any extension requires fresh written review before work continues.",
  ];
  const parties: [string, string] = [
    "Companies under review",
    source +
      " and " +
      recipient +
      ". Each must confirm its own authority and responsibilities.",
  ];
  const valid = (date: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date;
  if (!["duties", "move", "support", "project", "transfer"].includes(d.kind))
    holds.push("Select a scenario after checking the underlying work.");
  if (
    !home ||
    !p.mapped ||
    p.home !== p.mapped ||
    p.stale ||
    ["Conflict", "Flagged", "Unmapped"].includes(p.state)
  )
    holds.push(
      "Reconcile the employer and refresh changed records before preparing terms.",
    );
  if (external && (!host || host.id === p.home))
    holds.push("Select a separate receiving corporation.");
  if (!d.scope.trim())
    holds.push("Enter the specific duties, destination or deliverables.");
  if (
    !valid(d.start) ||
    (timed && !valid(d.end)) ||
    (d.end && (!valid(d.end) || d.end < d.start))
  )
    holds.push("Check the dates. Temporary work requires both dates.");
  if (d.start && d.start < data.today)
    holds.push(
      "Record existing work as history. Obtain advice on current documentation without backdating.",
    );
  if (d.control === "direct" && timed)
    holds.push(
      "The receiving company directs the work. Review the actual relationship before drafting.",
    );
  if (d.kind === "support" && d.control !== "home")
    holds.push("Verify who actually supervises work for the home company.");
  if (d.kind === "project") {
    if (
      d.control !== "independent" ||
      p.shifts > 0 ||
      p.links.some((x) => /NTE|supervisor|Shift/i.test(x))
    )
      holds.push(
        "Review control, shifts and disciplinary evidence before treating the work as independent.",
      );
    if (!d.fee.trim())
      holds.push("Specify fees, milestones and acceptance criteria.");
  }
  if (!d.evidence.trim())
    holds.push(
      "Record the supporting agreement or evidence in the private review first.",
    );
  if (!p.confirmed || p.state !== "Confirmed" || p.confirmed !== p.home)
    holds.push(
      "Employer confirmation is pending. A unit mapping or payroll match is insufficient.",
    );
  const notices = [
    "For Philippine counsel review only. Verify the actual working arrangement, dates and required approvals before use.",
  ];
  if (!home?.officers.length || (external && !host?.officers.length))
    notices.push(
      "Signing authority is missing for at least one party. No signatory has been inserted.",
    );
  if (p.payroll.length !== 1 || p.payroll[0] !== home?.name)
    notices.push("Reconcile payment history with actual disbursements.");
  if (holds.length) {
    add(
      "Evidence request for counsel",
      [
        "Account",
        person +
          " • " +
          (p.position || "[verify role]") +
          " • " +
          (p.unit || "[verify unit]"),
      ],
      [
        "Records to compare",
        "Collect the signed agreement, annexes, current role, approved pay records, proof of payment and written assignment instructions. Identify who hires, pays, directs, evaluates and can discipline or dismiss.",
      ],
      ["Proposed work", scope],
      ["Open issues", holds.join("\n")],
      [
        "Next decision",
        "Determine whether to document employment duties, a service between corporations, a separate independent engagement or a change of employer. Preserve existing records.",
      ],
    );
    if (timed && valid(d.end) && d.end < data.today)
      add(
        "Expired engagement review",
        ["Period to verify", term],
        [
          "Continuing work",
          "Establish the last day actually worked and whether instructions, shifts, access or payments continued. Collect handover evidence. Do not assume completion or extend dates retroactively.",
        ],
      );
    return { pages, holds, notices };
  }
  const start = d.start;
  if (d.kind === "duties") {
    add(
      "Employment addendum",
      [
        "Parties",
        source +
          " and " +
          person +
          " propose to amend the employment agreement dated [verify original date], effective " +
          start +
          ".",
      ],
      ["Duties", scope],
      [
        "Reporting and compensation",
        "Report to [confirmed supervisor]. Identify any changes in title, hours or pay separately and reconcile them with the approved PAN. This draft changes no compensation.",
      ],
      [
        "Continuity",
        "The original employment date, continuous service, accrued rights and all unaffected terms remain unchanged. Attach the revised job description for review by both parties.",
      ],
    );
    add(
      "Annex A • Updated role",
      ["Current role", p.position || "[verify title]"],
      ["Proposed responsibilities", scope],
      [
        "Accountability",
        "Specify decision limits, reporting lines, measurable outcomes, work location and resources. List duties removed and identify who assumes them.",
      ],
    );
  }
  if (d.kind === "move")
    add(
      "Internal assignment memorandum",
      ["To", person + " • " + source],
      [
        "Assignment",
        "From " +
          (p.unit || "[current unit]") +
          " effective " +
          start +
          ". Proposed destination and duties follow.\n" +
          scope,
      ],
      [
        "Conditions",
        "Verify that both units belong to " +
          source +
          ". Confirm the worksite, hours, supervisor, transport requirements and any cost or benefit impact. Refer any employer or material terms change for separate review.",
      ],
      [
        "Service",
        "Preserve service credit, pay and accrued benefits. Receipt acknowledges delivery only.",
      ],
    );
  if (d.kind === "support") {
    add(
      "Intercompany services agreement",
      parties,
      [
        "Services",
        source +
          " proposes to deliver the following services to " +
          recipient +
          ".\n" +
          scope,
      ],
      period,
      [
        "Management",
        source +
          " would select and supervise its personnel, manage pay and leave, and handle performance and discipline. " +
          recipient +
          " would specify service outcomes, coordinate site safety and refer personnel issues to the designated home supervisor. Verify actual practice.",
      ],
      [
        "Commercial terms",
        "Agree on service fees or documented cost allocation, invoicing, tax treatment and payment dates. Record access limits, equipment, insurance, incident reporting and responsibility for losses.",
      ],
      [
        "Changes",
        "Each company must review changes in scope, staffing or control. Pause work outside the agreed scope pending review.",
      ],
    );
    add(
      "Temporary assignment memorandum",
      ["To", person + " • " + source],
      ["Service location", recipient + " • [site and contact]"],
      period,
      ["Responsibilities", scope],
      [
        "Reporting",
        "Report to [home supervisor] for schedules, leave and performance. Refer conflicting instructions and safety concerns promptly. Confirm travel costs, hours, pay and return duties before assignment.",
      ],
      [
        "Return",
        "Coordinate handover and return to [home role and site] at the end of the assignment. Ending this assignment does not terminate employment.",
      ],
    );
  }
  if (d.kind === "project") {
    add(
      "Project consultancy agreement",
      [
        "Proposed parties",
        recipient +
          " as client and " +
          person +
          " as service provider. Verify authorization for separate outside work and conflicts with duties at " +
          source +
          ".",
      ],
      period,
      [
        "Scope",
        "The statement of work defines the result to be delivered. Agree on methods, resources and responsibility for rework. Stop for review if attendance, supervision or discipline resembles employment.",
      ],
      ["Payment", d.fee.trim()],
      [
        "Administration",
        "Confirm invoicing, applicable withholding, expenses, liability limits, governing law and dispute handling. No authority to bind the client is granted.",
      ],
    );
    add(
      "Statement of work",
      ["Deliverables", scope],
      period,
      ["Milestones and fees", d.fee.trim()],
      [
        "Acceptance",
        "Identify the reviewer, objective acceptance tests, delivery method and review deadline. Record acceptance or specific defects in writing. Agree on a correction period and price changes before any extra work.",
      ],
    );
  }
  if (timed) {
    add(
      "Confidentiality and intellectual property schedule",
      [
        "Application",
        d.kind === "support"
          ? source + " and " + recipient + " • personnel access for " + person
          : recipient + " and " + person,
      ],
      [
        "Access",
        "Limit access to information necessary for the specified work. Identify authorized users, secure storage and incident contacts. Preserve lawful reporting and required disclosures.",
      ],
      [
        "Rights",
        "List existing materials and third-party licenses. Specify ownership or license terms for each new output, permitted uses, duration and consideration in writing. This draft transfers no rights.",
      ],
      [
        "Return",
        "Return materials and revoke access at closeout. Respect retention duties and legal holds. Confirm what confidentiality obligations survive.",
      ],
    );
    add(
      "Completion and handover record",
      ["Proposed scope", scope],
      [
        "Evidence required",
        "Record actual delivery dates, accepted items, outstanding defects, reviewer and evidence references. Attach inventory and access handover records.",
      ],
      [
        "Reconciliation",
        "List open invoices, expenses and disputed items. Confirm only verified completion. No release of claims or automatic change in employment follows.",
      ],
    );
    add(
      "Early termination of engagement • draft",
      [
        "Scope",
        d.kind === "project"
          ? recipient + " and " + person + " • project only"
          : source + " and " + recipient + " • services only",
      ],
      [
        "Notice for review",
        "Under [verified agreement and clause], the proposing party seeks to end the engagement on [date]. Document the actual grounds, cure rights, notice period and delivery requirements before issue.",
      ],
      [
        "Closeout",
        "Reconcile accepted work and amounts due. Arrange return of access, materials and pending files. Preserve continuing obligations. This document cannot terminate employment.",
      ],
    );
  }
  if (d.kind === "transfer") {
    add(
      "Employer transition proposal",
      parties,
      ["Employee", person + " • proposed start " + start],
      ["Proposed terms", scope],
      [
        "Review before decision",
        "Compare role, work location, pay, benefits, seniority, leave, liabilities and service credit. Document the employee’s informed decision and each company’s approvals separately. No resignation, waiver or employer change is presumed.",
      ],
    );
    add(
      "Transition reconciliation schedule",
      [
        "Outgoing company",
        source +
          " to verify the last covered day, accrued amounts, outstanding claims and required records.",
      ],
      [
        "Receiving company",
        recipient +
          " to supply a separate proposed agreement, start date, benefit eligibility and treatment of prior service.",
      ],
      [
        "Joint checks",
        "Resolve gaps or overlapping payroll dates, statutory reporting, data access and responsibility for each obligation. Keep operational changes on hold.",
      ],
    );
  }
  return { pages, holds, notices };
}

export default function AssignmentPacket({
  p,
  d,
  data,
}: {
  p: Person;
  d: Draft;
  data: Data;
}) {
  const [index, pick] = useState(0);
  const { pages, holds, notices } = assemble(p, d, data);
  const current = pages[index] || pages[0];
  return (
    <section
      className="rounded-xl bg-white border min-w-0 p-4 space-y-3"
      aria-label="Counsel review packet"
    >
      <p className="text-xs font-bold text-teal-800">
        PRIVATE • UNSIGNED •{" "}
        {holds.length ? "EVIDENCE REVIEW" : "DRAFT DOCUMENTS"}
      </p>
      <h4 className="text-lg font-bold">
        {p.name} · {pages.length}{" "}
        {pages.length === 1 ? "document" : "documents"}
      </h4>
      <p className="text-xs">
        Generated from the fields above. Only the review fields are saved.
        Evidence notes stay outside the documents.
      </p>
      {notices.map((n) => (
        <p key={n} className="text-sm text-slate-700">
          {n}
        </p>
      ))}
      <div className="flex flex-wrap gap-2">
        {pages.map((page, i) => (
          <button
            type="button"
            key={page.title}
            aria-pressed={current === page}
            onClick={() => pick(i)}
            className={
              current === page
                ? "rounded-lg bg-teal-800 text-white px-3 py-2 text-left"
                : "rounded-lg border px-3 py-2 text-left"
            }
          >
            {i + 1}. {page.title}
          </button>
        ))}
      </div>
      <article
        className="border-t py-3 space-y-3"
        style={{ overflowWrap: "anywhere" }}
      >
        <h5 className="text-lg font-bold">{current.title}</h5>
        {current.sections.map(([title, body]) => (
          <div key={title}>
            <strong>{title}</strong>
            <p className="whitespace-pre-line">{body}</p>
          </div>
        ))}
        <p className="text-xs uppercase">
          Draft only • No signatures or operational effect
        </p>
      </article>
    </section>
  );
}
