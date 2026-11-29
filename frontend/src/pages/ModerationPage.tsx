import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, Search, CheckCircle2, XCircle, MessageSquare, Download, Eye, StickyNote, Building2, Inbox, Paperclip, MousePointerClick, ListX } from "lucide-react";
import { apiRequest, downloadEvidence, errorMessage } from "../services/api";
import { FraudReportItem, ModerationDetail, Organization } from "../types/api";
import { formatDateTime, StatusBadge } from "../components/StatusBadge";
import { EmptyState, PageHeader, Skeleton, SkeletonRows, useToast } from "../components/ui";

interface RegistryEntry {
  id: string;
  entity_type: string;
  entity_identifier_hash: string;
  display_identifier: string;
  incident_count: number;
  evidence_summary: string;
  verification_status: string;
  listed_at: string;
}

type Tab = "queue" | "registry" | "organizations";
const FINAL = ["CONFIRMED", "REJECTED", "RESOLVED"];
const QUEUE_FILTERS = ["ALL", "SUBMITTED", "UNDER_REVIEW", "NEEDS_MORE_INFORMATION", "APPEALED", "CONFIRMED", "REJECTED", "RESOLVED"];

function Banner({ ok, error }: { ok: string | null; error: string | null }) {
  return (
    <>
      {ok && <div role="status" className="alert-success">{ok}</div>}
      {error && <div role="alert" className="alert-error">{error}</div>}
    </>
  );
}

function FilterChips({ options, value, onChange, label }: { options: string[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {options.map((s) => (
        <button key={s} onClick={() => onChange(s)} aria-pressed={value === s} className={`chip ${value === s ? "chip-active" : ""}`}>
          {s.replace(/_/g, " ")}
        </button>
      ))}
    </div>
  );
}

function PanelSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">{title}</h3>
      {children}
    </section>
  );
}

function OrganizationsTab() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState("PENDING");
  const [evidence, setEvidence] = useState<Record<string, string>>({});
  const [ok, setOk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: orgs = [], isLoading, error: loadError } = useQuery({
    queryKey: ["mod-orgs", filter],
    queryFn: () => apiRequest<Organization[]>(filter === "ALL" ? "/api/v1/organizations" : `/api/v1/organizations?status=${filter}`),
  });

  const decide = useMutation({
    mutationFn: ({ org, status }: { org: Organization; status: string }) =>
      apiRequest<Organization>("/api/v1/organizations/verify", {
        method: "POST",
        body: JSON.stringify({ organization_id: org.id, status, verification_evidence: (evidence[org.id] || "").trim() }),
      }),
    onSuccess: (org) => {
      setError(null);
      setOk(`${org.name} is now ${org.verification_status}. The decision is recorded in the audit log.`);
      toast(`${org.name} is now ${org.verification_status}.`, "success");
      void queryClient.invalidateQueries({ queryKey: ["mod-orgs"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    },
    onError: (err) => {
      setOk(null);
      setError(errorMessage(err, "Could not record the decision"));
      toast(errorMessage(err, "Could not record the decision"), "error");
    },
  });

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        eyebrow="Moderation"
        title="Organization Verification"
        subtitle="An organization's signatures are trusted only while it is VERIFIED. Organizations cannot verify themselves."
      />
      <FilterChips options={["PENDING", "VERIFIED", "SUSPENDED", "REJECTED", "ALL"]} value={filter} onChange={setFilter} label="Filter by verification status" />
      <Banner ok={ok} error={error} />

      {isLoading ? (
        <div className="space-y-4" role="status" aria-label="Loading organizations">
          {[0, 1].map((i) => (
            <div key={i} className="card card-pad space-y-3">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-16 w-full" />
            </div>
          ))}
        </div>
      ) : loadError ? (
        <p role="alert" className="alert-error">{errorMessage(loadError, "Could not load organizations")}</p>
      ) : orgs.length === 0 ? (
        <div className="card">
          <EmptyState icon={Building2} title="Nothing here" description="No organizations with this status." />
        </div>
      ) : (
        <div className="grid xl:grid-cols-2 gap-4">
          {orgs.map((org) => {
            const note = (evidence[org.id] || "").trim();
            return (
              <div key={org.id} className="card card-pad space-y-4 min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-base font-bold text-navy break-words">{org.name}</p>
                      <p className="text-[11px] font-mono text-on-surface-variant">registered {formatDateTime(org.created_at)}</p>
                    </div>
                  </div>
                  <StatusBadge status={org.verification_status} />
                </div>

                <dl className="grid sm:grid-cols-2 gap-x-4 gap-y-3 p-3.5 panel-muted text-xs">
                  <div className="min-w-0">
                    <dt className="text-on-surface-variant">Domain</dt>
                    <dd className="font-semibold text-navy break-all">{org.domain}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-on-surface-variant">Official email</dt>
                    <dd className="font-semibold text-navy break-all">{org.official_email}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-on-surface-variant">Country</dt>
                    <dd className="font-semibold text-navy">{org.country}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-on-surface-variant">Registration ID</dt>
                    <dd className="font-mono font-semibold text-navy break-all">{org.registration_identifier || "not provided"}</dd>
                  </div>
                </dl>

                <div>
                  <label htmlFor={`ev-${org.id}`} className="label">What did you check? (required, recorded in the audit log)</label>
                  <textarea
                    id={`ev-${org.id}`}
                    rows={2}
                    maxLength={2000}
                    value={evidence[org.id] || ""}
                    onChange={(e) => setEvidence({ ...evidence, [org.id]: e.target.value })}
                    placeholder="e.g. CIN matched the MCA registry; domain ownership confirmed by email to the official address"
                    className="input"
                  />
                  {note.length < 5 && <p className="help">Write at least 5 characters to enable a decision.</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {org.verification_status !== "VERIFIED" && (
                    <button disabled={note.length < 5 || decide.isPending} onClick={() => decide.mutate({ org, status: "VERIFIED" })} className="btn-primary">
                      <CheckCircle2 className="w-4 h-4" /> Verify organization
                    </button>
                  )}
                  {org.verification_status === "PENDING" && (
                    <button disabled={note.length < 5 || decide.isPending} onClick={() => decide.mutate({ org, status: "REJECTED" })} className="btn-danger">
                      <XCircle className="w-4 h-4" /> Reject
                    </button>
                  )}
                  {org.verification_status === "VERIFIED" && (
                    <button disabled={note.length < 5 || decide.isPending} onClick={() => decide.mutate({ org, status: "SUSPENDED" })} className="btn-danger whitespace-normal h-auto min-h-[2.5rem] py-2 text-left">
                      Suspend (its offers stop verifying)
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RegistryTab() {
  const [search, setSearch] = useState("");
  const { data: registry = [], isLoading, error } = useQuery({
    queryKey: ["restricted-registry", search],
    queryFn: () =>
      apiRequest<RegistryEntry[]>(
        search.trim() ? `/api/v1/admin/restricted-registry?q=${encodeURIComponent(search.trim())}` : "/api/v1/admin/restricted-registry"
      ),
  });

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        eyebrow="Moderation"
        title="Restricted Registry (internal)"
        subtitle={
          <>
            An internal moderator reference, not a public blacklist. An entry exists only because a moderator confirmed a
            report and explicitly chose to list the target with written evidence. Reports and forensic scores never add
            entries on their own.
          </>
        }
      />
      <div className="card overflow-hidden">
        <div className="p-5 border-b border-surface-container">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search identifier" aria-label="Search registry" className="input pl-10" />
          </div>
        </div>
        {isLoading ? (
          <SkeletonRows rows={4} />
        ) : error ? (
          <p role="alert" className="alert-error m-5">{errorMessage(error, "Could not load the registry")}</p>
        ) : registry.length === 0 ? (
          <EmptyState icon={ListX} title="No entries" description={search.trim() ? "Nothing in the registry matches this search." : "The internal registry is empty."} />
        ) : (
          <ul className="divide-y divide-surface-container">
            {registry.map((entry) => (
              <li key={entry.id} className="px-5 py-4 transition-colors hover:bg-indigo-50/40">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-navy break-all">{entry.display_identifier}</span>
                  <StatusBadge status={entry.verification_status} />
                </div>
                <p className="text-xs text-on-surface-variant mt-1.5 leading-relaxed break-words">{entry.evidence_summary}</p>
                <p className="text-[11px] font-mono text-on-surface-variant mt-1.5">
                  {entry.entity_type} • {entry.incident_count} confirmed report(s) • listed {formatDateTime(entry.listed_at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ReviewPanel({ reportId, onDone }: { reportId: string; onDone: (msg: string) => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [evidenceSummary, setEvidenceSummary] = useState("");
  const [addToRegistry, setAddToRegistry] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading, error: loadError } = useQuery({
    queryKey: ["mod-report", reportId],
    queryFn: () => apiRequest<ModerationDetail>(`/api/v1/admin/reports/${reportId}`),
  });

  const done = (msg: string) => {
    setError(null);
    setReason("");
    setEvidenceSummary("");
    setAddToRegistry(false);
    void queryClient.invalidateQueries({ queryKey: ["mod-report", reportId] });
    void queryClient.invalidateQueries({ queryKey: ["mod-reports"] });
    void queryClient.invalidateQueries({ queryKey: ["restricted-registry"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    toast(msg, "success");
    onDone(msg);
  };
  const fail = (err: unknown) => {
    setError(errorMessage(err, "Action failed"));
    toast(errorMessage(err, "Action failed"), "error");
  };

  const decision = useMutation({
    mutationFn: (d: string) =>
      apiRequest(`/api/v1/admin/reports/${reportId}/decision`, {
        method: "POST",
        body: JSON.stringify({
          decision: d,
          decision_reason: reason.trim(),
          evidence_summary: evidenceSummary.trim() || null,
          add_to_restricted_registry: d === "CONFIRMED" && addToRegistry,
        }),
      }),
    onSuccess: (_res, d) => done(`Report marked ${d.replace(/_/g, " ")}. Decision, moderator and time are recorded.`),
    onError: fail,
  });
  const requestInfo = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/admin/reports/${reportId}/request-evidence`, { method: "POST", body: JSON.stringify({ message: reason.trim() }) }),
    onSuccess: () => done("The reporter was asked for more evidence."),
    onError: fail,
  });
  const addNote = useMutation({
    mutationFn: () => apiRequest(`/api/v1/admin/reports/${reportId}/notes`, { method: "POST", body: JSON.stringify({ note: reason.trim() }) }),
    onSuccess: () => done("Internal note added."),
    onError: fail,
  });

  if (isLoading)
    return (
      <div className="space-y-3" role="status" aria-label="Loading report">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  if (loadError || !data) return <p role="alert" className="alert-error text-xs">{errorMessage(loadError, "Could not load the report")}</p>;

  const { report, actions, forensic_report: forensic } = data;
  const isFinal = FINAL.includes(report.report_status);
  const busy = decision.isPending || requestInfo.isPending || addNote.isPending;
  const hasReason = reason.trim().length >= 10;
  const registryReady = !addToRegistry || evidenceSummary.trim().length > 0;

  return (
    <div className="space-y-5 animate-fade-in">
      <PanelSection title="Report summary">
        <div className="p-3.5 panel-muted text-xs space-y-2">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-bold text-navy break-all">{report.target_identifier}</p>
            <StatusBadge status={report.report_status} />
          </div>
          <p className="font-mono text-[11px] text-on-surface-variant">{report.report_category} • {report.target_type}</p>
          <p className="whitespace-pre-wrap break-words text-navy leading-relaxed">{report.description}</p>
          <p className="text-on-surface-variant break-words">Reporter: {report.reporter_email} ({report.reporter_role}) • {formatDateTime(report.created_at)}</p>
        </div>
      </PanelSection>

      <PanelSection title={`Evidence (${report.evidence.length})`}>
        {report.evidence.length === 0 ? (
          <p className="text-xs text-on-surface-variant">No files attached.</p>
        ) : (
          <ul className="space-y-1.5">
            {report.evidence.map((ev) => (
              <li key={ev.index} className="flex items-center gap-2 p-2 rounded-xl border border-outline-variant/60">
                <Paperclip className="w-3.5 h-3.5 text-on-surface-variant flex-shrink-0 ml-1" />
                <span className="text-xs font-medium text-navy truncate flex-1 min-w-0">{ev.filename}</span>
                <button onClick={() => downloadEvidence(report.id, ev.index, ev.filename).catch(fail)} aria-label={`Download ${ev.filename}`} className="btn-secondary btn-sm flex-shrink-0">
                  <Download className="w-3.5 h-3.5" /> Download
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="help">Files download as attachments; opening one is recorded in the audit log.</p>
      </PanelSection>

      {forensic && (
        <PanelSection title="Attached verification result">
          <div className="p-3.5 rounded-xl border border-outline-variant/60 text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-navy">Verdict</p>
              <StatusBadge status={forensic.verdict} />
            </div>
            <p className="text-on-surface-variant leading-relaxed">{forensic.explanation}</p>
            <p className="font-mono text-[11px] text-on-surface-variant break-all p-2 panel-muted">SHA-256 {forensic.uploaded_file_hash}</p>
            {forensic.risk_indicators.length > 0 && (
              <ul className="space-y-1">
                {forensic.risk_indicators.map((i) => (
                  <li key={i.code} className="text-amber-800 flex gap-1.5">
                    <span aria-hidden>•</span> <span>{i.label}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[11px] text-on-surface-variant">Forensic indicators are heuristic and are not proof of fraud.</p>
          </div>
        </PanelSection>
      )}

      <PanelSection title="Review history">
        {actions.length === 0 ? (
          <p className="text-xs text-on-surface-variant">No actions yet.</p>
        ) : (
          <ol className="space-y-3">
            {actions.map((a, i) => (
              <li key={a.id} className="relative pl-5 text-xs">
                <span className={`absolute left-0 top-1 w-2 h-2 rounded-full ${a.action_type === "NOTE" ? "bg-amber" : "bg-indigo"}`} />
                {i < actions.length - 1 && <span className="absolute left-[3.5px] top-3.5 -bottom-3 w-px bg-outline-variant" />}
                <p className="font-semibold text-navy">{a.action_type.replace(/_/g, " ")}{a.action_type === "NOTE" ? " (internal)" : ""}</p>
                <p className="text-on-surface-variant whitespace-pre-wrap break-words">{a.decision_reason}</p>
                <p className="font-mono text-[11px] text-on-surface-variant break-all mt-0.5">{a.moderator_email} • {formatDateTime(a.created_at)}</p>
              </li>
            ))}
          </ol>
        )}
      </PanelSection>

      <div className="pt-5 border-t border-surface-container space-y-3">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">Record an action</h3>

        {error && <p role="alert" className="alert-error text-xs">{error}</p>}

        <div>
          <label htmlFor="mod-reason" className="label">Reason / message / note (at least 10 characters)</label>
          <textarea id="mod-reason" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What you found, or what you need from the reporter" className="input" />
          <p className={`help font-mono tabular-nums text-right ${hasReason ? "text-emerald-700" : ""}`}>{reason.trim().length} / 10 minimum</p>
        </div>

        {isFinal ? (
          <p className="text-xs text-on-surface-variant panel-muted p-3">
            This report has a final decision. It can be reopened only if the reporter appeals. You can still add an internal note.
          </p>
        ) : (
          <>
            <label className="flex items-start gap-2.5 p-3 panel-muted text-xs text-navy cursor-pointer">
              <input type="checkbox" className="mt-0.5 accent-indigo" checked={addToRegistry} onChange={(e) => setAddToRegistry(e.target.checked)} />
              <span>When confirming, also add the target to the internal restricted registry</span>
            </label>
            {addToRegistry && (
              <textarea rows={2} maxLength={2000} value={evidenceSummary} onChange={(e) => setEvidenceSummary(e.target.value)} placeholder="Evidence summary for the registry entry (required)" aria-label="Evidence summary" className="input animate-fade-in" />
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {report.report_status !== "UNDER_REVIEW" && (
                <button disabled={!hasReason || busy} onClick={() => decision.mutate("UNDER_REVIEW")} className="btn-secondary">
                  <Eye className="w-4 h-4" /> Mark under review
                </button>
              )}
              <button disabled={!hasReason || busy} onClick={() => requestInfo.mutate()} className="btn-secondary">
                <MessageSquare className="w-4 h-4" /> Request evidence
              </button>
              <button disabled={!hasReason || !registryReady || busy} onClick={() => decision.mutate("CONFIRMED")} className="btn-primary">
                <CheckCircle2 className="w-4 h-4" /> Approve report
              </button>
              <button disabled={!hasReason || busy} onClick={() => decision.mutate("REJECTED")} className="btn-danger">
                <XCircle className="w-4 h-4" /> Reject report
              </button>
            </div>
          </>
        )}
        <button disabled={reason.trim().length < 3 || busy} onClick={() => addNote.mutate()} className="btn-ghost w-full whitespace-normal h-auto min-h-[2.5rem] py-2">
          <StickyNote className="w-4 h-4 flex-shrink-0" /> Save as internal note (not shown to the reporter)
        </button>
      </div>
    </div>
  );
}

export function ModerationPage({ tab = "queue" }: { tab?: Tab }) {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: reports = [], isLoading, error } = useQuery({
    queryKey: ["mod-reports", statusFilter],
    queryFn: () =>
      apiRequest<FraudReportItem[]>(statusFilter === "ALL" ? "/api/v1/admin/reports" : `/api/v1/admin/reports?status=${statusFilter}`),
    enabled: tab === "queue",
  });

  if (tab === "registry") return <RegistryTab />;
  if (tab === "organizations") return <OrganizationsTab />;

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        eyebrow="Moderation"
        title="Fraud Report Review Queue"
        subtitle="Every decision is made by a person and recorded with a reason. Reports and forensic scores have no automatic effect."
      />
      <FilterChips options={QUEUE_FILTERS} value={statusFilter} onChange={setStatusFilter} label="Filter by report status" />

      <Banner ok={feedback} error={error ? errorMessage(error, "Could not load the queue") : null} />

      <div className="grid lg:grid-cols-5 gap-6 items-start">
        <div className="lg:col-span-3 space-y-3 min-w-0">
          {isLoading ? (
            <div className="space-y-3" role="status" aria-label="Loading review queue">
              {[0, 1, 2].map((i) => (
                <div key={i} className="card p-5 space-y-3">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                </div>
              ))}
            </div>
          ) : reports.length === 0 ? (
            <div className="card">
              <EmptyState icon={Inbox} title="Queue is clear" description="No reports match this filter." />
            </div>
          ) : (
            reports.map((r) => (
              <button
                key={r.id}
                onClick={() => setSelectedId(r.id)}
                aria-pressed={selectedId === r.id}
                className={`w-full text-left card p-5 space-y-2.5 transition-all duration-200 hover:shadow-lift ${
                  selectedId === r.id ? "border-indigo ring-2 ring-indigo/30" : "hover:border-indigo/30"
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-bold text-indigo-700">#{r.id.slice(0, 8)}</span>
                    <StatusBadge status={r.report_status} />
                  </div>
                  <span className="text-[11px] font-mono text-on-surface-variant">{r.report_category} • {r.target_type}</span>
                </div>
                <p className="text-sm font-bold text-navy break-all">{r.target_identifier}</p>
                <p className="text-xs text-on-surface-variant line-clamp-2 break-words">{r.description}</p>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-on-surface-variant pt-1">
                  <span className="break-all">{r.reporter_email} • {formatDateTime(r.created_at)}</span>
                  <span>{r.evidence.length} evidence file(s){r.forensic_verdict ? ` • verification: ${r.forensic_verdict}` : ""}</span>
                </div>
              </button>
            ))
          )}
        </div>

        <aside className="lg:col-span-2 card card-pad space-y-4 min-w-0 lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h2 className="section-title">Review</h2>
          </div>
          {selectedId ? (
            <ReviewPanel key={selectedId} reportId={selectedId} onDone={setFeedback} />
          ) : (
            <EmptyState icon={MousePointerClick} title="No report selected" description="Select a report to inspect its evidence and history, then record a decision." />
          )}
        </aside>
      </div>
    </div>
  );
}
