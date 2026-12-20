import { EmployerCosts, ProfilePay } from '../compensation/Readouts';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import Button from "../../components/ui/Button";
import Card from "../../components/ui/Card";
import { useAuth } from "../../hooks/useAuth";
import { EmployeePolicyPanel } from "./ConfirmedPolicyPanels";
import PayPackageBatchUpload from "./PayPackageBatchUpload";
import PayPackageBuilder from "./PayPackageBuilder";
import ProcessingModeBadge from "./ProcessingModeBadge";
import { arrangements } from "./payPackageImport";
import {
  fetchPayDirectory,
  fetchPayPackages,
  openPayPackageDocument,
  PayContext,
  PayDirectoryEntry,
  PayPackage,
  reviewPayPackage,
  submitPayPackageDraft,
} from "./payPackages";
import {
  fetchPendingPayPackageApprovals,
  PendingPayPackageApproval,
} from "../../services/payPackageApprovalService";
import PayPackageApprovalModal from "../../components/payroll/PayPackageApprovalModal";

type View = "builder" | "batch" | "review" | "pending";
const field =
  "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-200 dark:border-slate-600 dark:bg-slate-800 dark:text-white";
const money = (value: string | number | null | undefined) =>
  `₱${Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const streamLabel = (value: string) =>
  value === "professional_fee" ? "Consultant fee" : "Employee payroll";
const statusTone: Record<string, string> = {
  approved: "bg-emerald-100 text-emerald-800",
  draft: "bg-amber-100 text-amber-800",
  rejected: "bg-rose-100 text-rose-800",
};

const PayPackagesPage: React.FC = () => {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [directory, setDirectory] = useState<PayDirectoryEntry[]>([]);
  const [employeeId, setEmployeeId] = useState(params.get("employee") || "");
  const [view, setView] = useState<View>(
    (params.get("view") as View) || "builder",
  );
  const [data, setData] = useState<PayContext | null>(null);
  const [pendingPackages, setPendingPackages] = useState<PendingPayPackageApproval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [businessUnit, setBusinessUnit] = useState("");
  const [department, setDepartment] = useState("");
  const [initial, setInitial] = useState<PayPackage | undefined>();
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const pendingPromise = fetchPendingPayPackageApprovals();
      const list = await fetchPayDirectory();
      if (current !== sequence.current) return;
      setDirectory(list);
      const selected =
        employeeId && list.some((item) => item.id === employeeId)
          ? employeeId
          : list[0]?.id || "";
      if (selected !== employeeId) setEmployeeId(selected);
      const [result, pending] = await Promise.all([
        selected ? fetchPayPackages(selected) : Promise.resolve(null),
        pendingPromise,
      ]);
      if (current === sequence.current) {
        setData(result);
        setPendingPackages(pending);
      }
    } catch (reason) {
      if (current === sequence.current)
        setError(
          reason instanceof Error
            ? reason.message
            : "Pay packages could not be loaded.",
        );
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }, [employeeId, user?.id]);
  useEffect(() => {
    void refresh();
    return () => {
      ++sequence.current;
    };
  }, [refresh]);
  const units = useMemo(
    () =>
      [
        ...new Set(directory.map((item) => item.businessUnit).filter(Boolean)),
      ] as string[],
    [directory],
  );
  const departments = useMemo(
    () =>
      [
        ...new Set(
          directory
            .filter(
              (item) => !businessUnit || item.businessUnit === businessUnit,
            )
            .map((item) => item.department)
            .filter(Boolean),
        ),
      ] as string[],
    [directory, businessUnit],
  );
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return directory.filter(
      (item) =>
        (!businessUnit || item.businessUnit === businessUnit) &&
        (!department || item.department === department) &&
        (!query ||
          [
            item.name,
            item.employeeCode,
            item.businessUnit,
            item.department,
          ].some((value) => value?.toLowerCase().includes(query))),
    );
  }, [directory, businessUnit, department, search]);
  const selectedEmployee = directory.find((item) => item.id === employeeId);
  const select = (id: string) => {
    setEmployeeId(id);
    setSearch("");
    setSearchFocused(false);
    setInitial(undefined);
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set("employee", id);
      next.set("view", view);
      return next;
    });
  };
  const show = (next: View) => {
    setView(next);
    setParams((current) => {
      const value = new URLSearchParams(current);
      value.set("view", next);
      if (employeeId) value.set("employee", employeeId);
      return value;
    });
  };
  return (
    <div className="space-y-6 text-slate-800 dark:text-slate-200">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-violet-700 dark:text-violet-300">
            Payroll workspace
          </p>
          <h1 className="mt-1 text-3xl font-bold">Pay Package Builder</h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-500">
            Build dated employee-pay and consultant-fee arrangements with guided
            validation, cost review, documents, and approval.
          </p>
        </div>
        <ProcessingModeBadge scopeId={data?.scopeId} />
      </header>
      <EmployerCosts/>
      <nav aria-label="Pay package views" className="flex flex-wrap gap-2">
        {(
          [
            ["builder", "Build package"],
            ["batch", "Excel batch upload"],
            ["review", "Review & history"],
            ["pending", `Pending for approval (${pendingPackages.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            type="button"
            key={key}
            onClick={() => show(key)}
            className={`min-h-11 rounded-lg px-4 py-2 text-sm font-semibold ${view === key ? "bg-violet-600 text-white" : "border border-slate-300 bg-white text-slate-700 hover:border-violet-400 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"}`}
          >
            {label}
          </button>
        ))}
      </nav>
      {view !== "batch" && view !== "pending" && (
        <div className={`grid gap-5 ${view === "review" ? "lg:grid-cols-[310px,minmax(0,1fr)]" : ""}`}>
          <aside className={`space-y-4 ${view === "builder" ? "hidden" : ""}`}>
            <Card>
              <h2 className="font-semibold">Find a person</h2>
              <label className="mt-4 block text-sm font-medium">
                Search
                <input
                  className={`${field} mt-1`}
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Name or employee ID"
                />
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <label className="text-sm font-medium">
                  Business unit
                  <select
                    className={`${field} mt-1`}
                    value={businessUnit}
                    onChange={(event) => {
                      setBusinessUnit(event.target.value);
                      setDepartment("");
                    }}
                  >
                    <option value="">All business units</option>
                    {units.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-medium">
                  Department
                  <select
                    className={`${field} mt-1`}
                    value={department}
                    onChange={(event) => setDepartment(event.target.value)}
                  >
                    <option value="">All departments</option>
                    {departments.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div
                className="mt-4 max-h-96 space-y-2 overflow-y-auto"
                role="listbox"
                aria-label="Employees"
              >
                {filtered.map((item) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={item.id === employeeId}
                    key={item.id}
                    onClick={() => select(item.id)}
                    className={`w-full rounded-xl border p-3 text-left ${item.id === employeeId ? "border-violet-600 bg-violet-50 dark:bg-violet-950/30" : "border-slate-200 hover:border-violet-300 dark:border-slate-700"}`}
                  >
                    <span className="block font-semibold">{item.name}</span>
                    <span className="mt-1 block text-xs text-slate-500">
                      {item.employeeCode} ·{" "}
                      {item.businessUnit || "Business unit pending"} ·{" "}
                      {item.department || "Department pending"}
                    </span>
                  </button>
                ))}
                {filtered.length === 0 && (
                  <p className="rounded-lg border border-dashed p-4 text-sm text-slate-500">
                    No accessible employees match these filters.
                  </p>
                )}
              </div>
            </Card>
            <p className="px-1 text-xs text-slate-500">
              Results follow your payroll permissions and row-level access.{" "}
              <Link
                className="font-semibold text-violet-700"
                to="/payroll/access"
              >
                Manage access
              </Link>
            </p>
          </aside>
          <main className="space-y-5">
            {view === "builder" && (
              <Card className="relative z-40 overflow-visible">
                <div className="grid items-end gap-3 md:grid-cols-[minmax(220px,1.5fr),1fr,1fr,minmax(250px,1.5fr)]">
                  <label className="text-sm font-medium">
                    Find a person
                    <span className="relative mt-1 block">
                      <input
                        className={field}
                        type="search"
                        value={search}
                        onFocus={() => setSearchFocused(true)}
                        onBlur={() => setSearchFocused(false)}
                        onChange={(event) => setSearch(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && filtered[0]) {
                            event.preventDefault();
                            select(filtered[0].id);
                          }
                        }}
                        placeholder="Search name or employee ID"
                        aria-label="Search and select an employee"
                        aria-expanded={searchFocused && Boolean(search.trim())}
                      />
                      {searchFocused && search.trim() && (
                        <span className="absolute left-0 right-0 top-full z-[100] mt-2 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                          {filtered.length ? (
                            filtered.slice(0, 8).map((item) => (
                              <button
                                type="button"
                                key={item.id}
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => select(item.id)}
                                className="block w-full rounded-lg px-3 py-2 text-left hover:bg-violet-50 dark:hover:bg-violet-950/30"
                              >
                                <strong className="block text-sm">{item.name}</strong>
                                <span className="mt-0.5 block text-xs text-slate-500">
                                  {item.employeeCode} · {item.businessUnit || "Unit pending"} · {item.department || "Department pending"}
                                </span>
                              </button>
                            ))
                          ) : (
                            <span className="block px-3 py-2 text-sm text-slate-500">
                              No accessible employee matches this search.
                            </span>
                          )}
                          {filtered[0] && (
                            <span className="block border-t border-slate-100 px-3 pt-2 text-xs text-slate-400 dark:border-slate-800">
                              Click a person, or press Enter to open the first result.
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                  </label>
                  <label className="text-sm font-medium">
                    Business unit
                    <select
                      className={`${field} mt-1`}
                      value={businessUnit}
                      onChange={(event) => {
                        setBusinessUnit(event.target.value);
                        setDepartment("");
                      }}
                    >
                      <option value="">All business units</option>
                      {units.map((value) => <option key={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-medium">
                    Department
                    <select className={`${field} mt-1`} value={department} onChange={(event) => setDepartment(event.target.value)}>
                      <option value="">All departments</option>
                      {departments.map((value) => <option key={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-medium">
                    Employee
                    <select className={`${field} mt-1`} value={employeeId} onChange={(event) => select(event.target.value)}>
                      {filtered.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} · {item.employeeCode} · {item.businessUnit || "Unit pending"}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="mt-3 text-xs text-slate-500">
                  Employee results follow payroll permissions, business-unit scope, and row-level security.
                </p>
              </Card>
            )}
            {error && (
              <p
                role="alert"
                className="mb-4 rounded-lg bg-rose-50 p-4 text-sm text-rose-800"
              >
                {error}
              </p>
            )}
            {loading ? (
              <p
                role="status"
                className="rounded-xl border border-dashed p-8 text-center"
              >
                Loading authorized pay records…
              </p>
            ) : data ? (
              view === "builder" ? (
                <PayPackageBuilder
                  key={`${data.employeeId}:${initial?.id || "new"}`}
                  data={data}
                  employee={selectedEmployee}
                  initial={initial}
                  onSaved={refresh}
                />
              ) : (
                <>
                {data.employeeId===user?.id ? <ProfilePay/> : <EmployerCosts employee={data.employeeId}/>}
                <ReviewWorkspace
                  data={data}
                  onRefresh={refresh}
                  onEdit={(item) => {
                    setInitial(item);
                    show("builder");
                  }}
                />
                </>
              )
            ) : (
              <Card>
                <p>No accessible employee records.</p>
              </Card>
            )}
          </main>
        </div>
      )}
      {view === "batch" && (error || !directory.length) && (
        <div role={error ? "alert" : "status"} className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p>{loading ? "Loading authorized employee records…" : error || "No accessible employee records are available for upload."}</p>
          <Button variant="secondary" disabled={loading} onClick={() => void refresh()}>Reload employee records</Button>
        </div>
      )}
      {view === "batch" && directory.length > 0 && (
        <PayPackageBatchUpload
          key={user?.id}
          directory={directory}
          onSubmitted={async ({ unresolved }) => {
            await refresh();
            if (unresolved === 0) show("pending");
          }}
        />
      )}
      {view === "pending" && (
        <PendingApprovalWorkspace
          items={pendingPackages}
          requestedId={params.get("package") || undefined}
          onRefresh={refresh}
        />
      )}
    </div>
  );
};

const PendingApprovalWorkspace: React.FC<{
  items: PendingPayPackageApproval[];
  requestedId?: string;
  onRefresh: () => Promise<void>;
}> = ({ items, requestedId, onRefresh }) => {
  const [selected, setSelected] = useState<PendingPayPackageApproval | null>(() => items.find(item => item.id === requestedId && item.isActionable) || null);
  useEffect(() => {
    if (requestedId) setSelected(items.find(item => item.id === requestedId && item.isActionable) || null);
  }, [items, requestedId]);
  return <div className="space-y-5">
    <Card><div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-bold">Pending pay-package approvals</h2><p className="mt-1 text-sm text-slate-500">See every pending package you are allowed to view, who has approved, and whose decision is still outstanding.</p></div><span className="rounded-full bg-amber-100 px-4 py-2 text-sm font-bold text-amber-900">{items.length} pending</span></div></Card>
    {!items.length && <Card><p className="font-semibold">No pay packages are pending approval.</p></Card>}
    {items.map((item) => {
      return <article id={`package-${item.id}`} key={item.id} className={`rounded-2xl border bg-white p-5 shadow-sm dark:bg-slate-800 ${requestedId === item.id ? "border-violet-500 ring-2 ring-violet-200" : "border-slate-200 dark:border-slate-700"}`}>
        <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-wide text-violet-600">Pay package · {item.scopeName}</p><h3 className="mt-1 text-xl font-black">{item.employeeName}</h3><p className="text-sm text-slate-500">{item.employeeCode || "No employee ID"} · {item.businessUnit} · {item.department}</p></div><div className="text-right"><span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">Pending approval</span><p className="mt-2 text-sm text-slate-500">Effective {new Date(`${item.effectiveFrom}T00:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}</p></div></div>
        <div className="mt-5 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4 dark:bg-slate-900"><p><span className="text-slate-500">Base amount</span><strong className="block">{money(item.baseAmount)} / {item.rateType}</strong></p><p><span className="text-slate-500">Pay stream</span><strong className="block">{streamLabel(item.stream)}</strong></p><p><span className="text-slate-500">Submitted by</span><strong className="block">{item.submittedBy}</strong></p><p><span className="text-slate-500">Waiting for</span><strong className="block text-amber-800">{item.pendingApprovers.join(" or ") || "No pending reviewer"}</strong></p></div>
        <div className="mt-4"><strong className="text-sm">Approval progress</strong><div className="mt-2 flex flex-wrap gap-2">{item.approvalSteps.map((step) => <span key={`${step.userId}:${step.role}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${step.status === "Approved" ? "bg-emerald-100 text-emerald-800" : step.status === "Pending" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-600"}`}>{step.name} · {step.role} · {step.status}</span>)}</div></div>
        {item.isActionable ? <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4"><p className="rounded-lg bg-violet-50 p-3 text-sm font-semibold text-violet-900">This package is waiting for your decision.</p><Button onClick={() => setSelected(item)}>Review &amp; decide</Button></div> : <p className="mt-5 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">Visible for tracking. The outstanding decision belongs to {item.pendingApprovers.join(" or ") || "the assigned reviewer"}.</p>}
      </article>;
    })}
    <PayPackageApprovalModal isOpen={Boolean(selected)} item={selected} onClose={() => setSelected(null)} onProcessed={async () => { setSelected(null); await onRefresh(); }} />
  </div>;
};

const ReviewWorkspace: React.FC<{
  data: PayContext;
  onRefresh: () => Promise<void>;
  onEdit: (item: PayPackage) => void;
}> = ({ data, onRefresh, onEdit }) => {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [asOf, setAsOf] = useState("");
  const visible = asOf
    ? data.packages.filter(
        (item) =>
          item.status === "approved" &&
          item.effective_from <= asOf &&
          (!item.effective_until || asOf < item.effective_until),
      )
    : data.packages;
  const review = async (item: PayPackage, approve: boolean) => {
    setBusy(true);
    setError("");
    try {
      await reviewPayPackage(item.id, approve, reason);
      setReason("");
      await onRefresh();
    } catch (value) {
      setError(
        value instanceof Error ? value.message : "Review action failed.",
      );
    } finally {
      setBusy(false);
    }
  };
  const submitDraft = async (item: PayPackage) => {
    setBusy(true);
    setError("");
    try {
      await submitPayPackageDraft(item.id);
      await onRefresh();
    } catch (value) {
      setError(value instanceof Error ? value.message : "Draft submission failed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <EmployeePolicyPanel
        employeeId={data.employeeId}
        canApprove={data.canApprove}
      />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Packages and prior versions</h2>
            <p className="text-sm text-slate-500">
              Approved packages remain effective-dated. Draft issues do not
              invalidate other ready packages.
            </p>
          </div>
          <label className="text-sm font-medium">
            Applicable on date
            <input
              className={`${field} ml-2 max-w-48`}
              type="date"
              value={asOf}
              onChange={(event) => setAsOf(event.target.value)}
            />
          </label>
        </div>
      </Card>
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800"
        >
          {error}
        </p>
      )}
      {visible.length === 0 ? (
        <Card>
          <p>No package matches this view.</p>
        </Card>
      ) : (
        visible.map((item) => {
          const scope = data.scopes.find((value) => value.id === item.scope_id);
          const assignedApproval = item.approval_steps?.find(
            (step) => step.status === "Pending" && step.userId === user?.id,
          );
          const canApprove =
            item.source_kind !== "approved_pan" &&
            item.status === "draft" &&
            item.approval_state === "pending" &&
            (!!assignedApproval ||
              (!!scope?.canApprove &&
                item.approval_steps?.some(
                  (step) => step.status === "Pending" && step.userId === user?.id,
                )));
          const sourceLabel =
            item.source_kind === "approved_pan"
              ? "Generated from approved PAN"
              : item.source_kind === "copied_package"
                ? "Copied from previous approved package"
                : item.source_kind === "correction"
                  ? "Correction requiring approval"
                  : "Direct compensation entry";
          return (
            <Card key={item.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-bold">
                      {scope?.name || "Payroll scope"}
                    </h3>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${item.stream === "professional_fee" ? "bg-amber-100 text-amber-800" : "bg-violet-100 text-violet-800"}`}
                    >
                      {streamLabel(item.stream)}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${statusTone[item.status] || "bg-slate-100 text-slate-700"}`}
                    >
                      {item.status}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                      {sourceLabel}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-slate-500">
                    {item.effective_from} →{" "}
                    {item.effective_until || "next approved change"} ·{" "}
                    {money(item.base_amount)} / {item.rate_type}
                  </p>
                </div>
                {item.status === "draft" && item.approval_state !== "pending" ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => onEdit(item)}>
                      Edit draft
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => void submitDraft(item)}>
                      Submit for approval
                    </Button>
                  </div>
                ) : item.source_kind === "approved_pan" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onEdit(item)}
                  >
                    Create correction
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => onEdit(item)}
                  >
                    Copy package
                  </Button>
                )}
              </div>
              <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2 dark:bg-slate-900">
                <p>
                  <span className="text-slate-500">Arrangement</span>
                  <br />
                  <strong>
                    {Object.entries(arrangements).find(
                      ([, value]) =>
                        value === (item.treatment.payBasis || "gross"),
                    )?.[0] || "Needs review"}
                  </strong>
                </p>
                <p>
                  <span className="text-slate-500">Compensation source</span>
                  <br />
                  <strong>{sourceLabel}</strong>
                </p>
                <p>
                  <span className="text-slate-500">Tax responsibility</span>
                  <br />
                  <strong className="capitalize">
                    {item.treatment.taxResponsibility || "Needs review"}
                  </strong>
                </p>
                <p>
                  <span className="text-slate-500">Benefit responsibility</span>
                  <br />
                  <strong className="capitalize">
                    {item.treatment.benefitResponsibility || "Needs review"}
                  </strong>
                </p>
              </div>
              {item.stream === "professional_fee" && (
                <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  Not included in employee payroll or employee-pay company-cost
                  totals.
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-3">
                <details className="text-sm">
                  <summary className="cursor-pointer font-semibold text-violet-700">
                    View calculation details
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {item.components.map((component, index) => (
                      <li key={index}>
                        {component.name}: {money(component.amount)} ·{" "}
                        {component.frequency || component.recurrence}
                      </li>
                    ))}
                  </ul>
                </details>
                {item.source_pan_id ? (
                  <Link
                    className="text-sm font-semibold text-violet-700"
                    to={`/employees/pan?item=${item.source_pan_id}`}
                  >
                    View approved PAN
                  </Link>
                ) : (
                  <span className="text-sm font-semibold text-violet-700">
                    Source record: {item.source_ref || "Missing"}
                  </span>
                )}
                {item.source_metadata?.sourceDocument?.url && (
                  <Link
                    className="text-sm font-semibold text-violet-700"
                    to={item.source_metadata.sourceDocument.url}
                  >
                    View source document
                  </Link>
                )}
                {item.documents?.map((document) => (
                  <button
                    type="button"
                    className="text-sm font-semibold text-violet-700"
                    key={document.id}
                    onClick={() => void openPayPackageDocument(document.path)}
                  >
                    View {document.name}
                  </button>
                ))}
              </div>
              {!!item.approval_steps?.length && (
                <div className="mt-4 rounded-xl border border-slate-200 p-4 text-sm dark:border-slate-700">
                  <strong>Compensation approval</strong>
                  <p className="mt-1 text-xs text-slate-500">
                    Two-person approval is required. An authorized approver's
                    submission plus one independent review completes the
                    package; HR Staff submissions require two assigned
                    reviewers. The submitter cannot review their own package.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {item.approval_steps.map((step) => (
                      <span
                        key={`${step.userId}:${step.role}`}
                        className="rounded-full bg-slate-100 px-3 py-1 text-xs"
                      >
                        {step.name} · {step.role} · {step.status}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {canApprove && (
                <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-700">
                  <label className="block text-sm font-medium">
                    Approval note (optional)
                    <input
                      className={`${field} mt-1`}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Add an optional note"
                    />
                  </label>
                  <div className="mt-3 flex gap-3">
                    <Button
                      disabled={busy}
                      onClick={() => void review(item, true)}
                    >
                      Approve package
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={busy || reason.trim().length < 3}
                      onClick={() => void review(item, false)}
                    >
                      Reject draft
                    </Button>
                  </div>
                  <p className="mt-2 text-xs text-slate-500">Optional when approving. A rejection reason of at least 3 characters is required when rejecting.</p>
                </div>
              )}
            </Card>
          );
        })
      )}
    </div>
  );
};

export default PayPackagesPage;
