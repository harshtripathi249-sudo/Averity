import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert, Paperclip, Download, ChevronDown, UploadCloud, X, Check, Search, FileText, Info, Inbox, ShieldCheck } from "lucide-react";
import { apiRequest, downloadEvidence, errorMessage } from "../services/api";
import { FraudReportItem, ModerationActionItem } from "../types/api";
import { formatDateTime, StatusBadge } from "../components/StatusBadge";
import { EmptyState, PageHeader, ProgressBar, Skeleton, useToast } from "../components/ui";

// Keys match the backend's validated lists.
const CATEGORIES = [
  { key: "FAKE_JOB_OFFER", label: "Fake job offer" },
  { key: "PAYMENT_DEMAND", label: "Payment / deposit demand" },
  { key: "RECRUITER_IMPERSONATION", label: "Recruiter impersonation" },
  { key: "COMPANY_IMPERSONATION", label: "Company impersonation" },
  { key: "SUSPICIOUS_DOMAIN", label: "Suspicious company domain" },
  { key: "MANIPULATED_DOCUMENT", label: "Manipulated document" },
  { key: "OTHER", label: "Other recruitment fraud" },
];
const TARGET_TYPES = [
  { key: "RECRUITER", label: "Recruiter (person)" },
  { key: "COMPANY", label: "Company" },
  { key: "CONSULTANCY", label: "Consultancy" },
  { key: "DOMAIN", label: "Domain / website" },
  { key: "EMAIL", label: "Email address" },
  { key: "PHONE", label: "Phone number" },
  { key: "OFFER_DOCUMENT", label: "Offer document" },
  { key: "OTHER", label: "Other" },
];
const EVIDENCE_ACCEPT = ".pdf,.png,.jpg,.jpeg,.txt,.eml";
const DESCRIPTION_MAX = 4000;

const labelFor = (list: { key: string; label: string }[], key: string) => list.find((x) => x.key === key)?.label ?? key.replace(/_/g, " ");

const TRACK_STEPS = ["Submitted", "Under review", "Decision"];

/** 3-step tracker derived only from report_status. */
function StatusTracker({ status }: { status: string }) {
  const isFinal = ["CONFIRMED", "REJECTED", "RESOLVED"].includes(status);
  const current = isFinal ? 2 : status === "SUBMITTED" ? 0 : 1;
  const note =
    status === "NEEDS_MORE_INFORMATION" ? "More information requested" : status === "APPEALED" ? "Appeal under review" : null;
  return (
    <div>
      <ol className="flex items-center gap-1.5" aria-label={`Report progress: ${TRACK_STEPS[current]}`}>
        {TRACK_STEPS.map((step, i) => {
          const done = i < current || (isFinal && i === 2);
          const now = i === current && !done;
          return (
            <li key={step} className="flex items-center gap-1.5 min-w-0 flex-1 last:flex-none">
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 text-[10px] font-bold ${
                  done ? "bg-emerald text-white" : now ? "bg-amber-100 text-amber-800 ring-2 ring-amber/60" : "bg-surface-container-low text-on-surface-variant"
                }`}
              >
                {done ? <Check className="w-3 h-3" /> : i + 1}
              </span>
              <span className={`text-[11px] font-semibold whitespace-nowrap ${done || now ? "text-navy" : "text-on-surface-variant"}`}>{step}</span>
              {i < TRACK_STEPS.length - 1 && <span className={`h-px flex-1 min-w-[8px] ${i < current ? "bg-emerald" : "bg-outline-variant"}`} />}
            </li>
          );
        })}
      </ol>
      {note && <p className="text-[11px] text-amber-800 mt-1.5">{note}</p>}
    </div>
  );
}

function ReportCard({ report, onChanged }: { report: FraudReportItem; onChanged: (msg: string) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [appealReason, setAppealReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const detail = useQuery({
    queryKey: ["fraud-report", report.id],
    queryFn: () =>
      apiRequest<{ report: FraudReportItem; moderation_actions: ModerationActionItem[] }>(`/api/v1/fraud-reports/${report.id}`),
    enabled: open,
  });

  const addEvidence = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return apiRequest(`/api/v1/fraud-reports/${report.id}/evidence`, { method: "POST", body: fd });
    },
    onSuccess: () => {
      setError(null);
      onChanged("Evidence added to the report.");
    },
    onError: (err) => {
      setError(errorMessage(err, "Could not attach the file"));
      toast(errorMessage(err, "Could not attach the file"), "error");
    },
  });

  const appeal = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/fraud-reports/${report.id}/appeal`, { method: "POST", body: JSON.stringify({ reason: appealReason }) }),
    onSuccess: () => {
      setError(null);
      setAppealReason("");
      onChanged("Appeal submitted. A moderator will look at the report again.");
    },
    onError: (err) => {
      setError(errorMessage(err, "Could not submit the appeal"));
      toast(errorMessage(err, "Could not submit the appeal"), "error");
    },
  });

  return (
    <article className="rounded-2xl border border-outline-variant/60 bg-white p-4 sm:p-5 space-y-3.5 transition-shadow hover:shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-navy break-all">{report.target_identifier}</p>
          <p className="text-[11px] text-on-surface-variant mt-0.5">
            {labelFor(CATEGORIES, report.report_category)} • {labelFor(TARGET_TYPES, report.target_type)}
          </p>
        </div>
        <StatusBadge status={report.report_status} />
      </div>

      <StatusTracker status={report.report_status} />

      <p className="text-xs text-on-surface-variant whitespace-pre-wrap break-words leading-relaxed">{report.description}</p>
      <p className="text-[11px] font-mono text-on-surface-variant">submitted {formatDateTime(report.created_at)}</p>

      {report.evidence.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {report.evidence.map((ev) => (
            <li key={ev.index} className="max-w-full">
              <button
                onClick={() => downloadEvidence(report.id, ev.index, ev.filename).catch((e) => setError(errorMessage(e, "Download failed")))}
                aria-label={`Download ${ev.filename}`}
                className="max-w-full inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100 transition-colors"
              >
                <Download className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="truncate">{ev.filename}</span>
                <span className="font-normal text-on-surface-variant flex-shrink-0">({Math.max(1, Math.round(ev.size_bytes / 1024))} KB)</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && <p role="alert" className="alert-error text-xs">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {report.can_add_evidence && report.evidence.length < 5 && (
          <label className="btn-secondary btn-sm cursor-pointer focus-within:ring-4 focus-within:ring-indigo/15">
            <Paperclip className="w-3.5 h-3.5" /> {addEvidence.isPending ? "Uploading..." : "Add evidence"}
            <input
              type="file"
              accept={EVIDENCE_ACCEPT}
              className="sr-only"
              disabled={addEvidence.isPending}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) addEvidence.mutate(f);
                e.target.value = "";
              }}
            />
          </label>
        )}
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="btn-ghost btn-sm">
          Review history <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {open && (
        <div className="pt-3.5 border-t border-surface-container animate-fade-in">
          {detail.isLoading ? (
            <div className="space-y-2" role="status" aria-label="Loading">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ) : detail.error ? (
            <p className="text-xs text-coral-800">{errorMessage(detail.error, "Could not load review history")}</p>
          ) : (detail.data?.moderation_actions.length ?? 0) === 0 ? (
            <p className="text-xs text-on-surface-variant">No moderator has acted on this report yet.</p>
          ) : (
            <ol className="space-y-3">
              {detail.data!.moderation_actions.map((a, i, all) => (
                <li key={a.id} className="relative pl-5 text-xs">
                  <span className="absolute left-0 top-1 w-2 h-2 rounded-full bg-indigo" />
                  {i < all.length - 1 && <span className="absolute left-[3.5px] top-3.5 -bottom-3 w-px bg-outline-variant" />}
                  <p className="font-semibold text-navy">{a.action_type.replace(/_/g, " ")}</p>
                  <p className="text-on-surface-variant whitespace-pre-wrap break-words">{a.decision_reason}</p>
                  <p className="font-mono text-[11px] text-on-surface-variant mt-0.5">{formatDateTime(a.created_at)}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {report.can_appeal && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            appeal.mutate();
          }}
          className="pt-3.5 border-t border-surface-container space-y-2"
        >
          <label htmlFor={`appeal-${report.id}`} className="label">Appeal this decision</label>
          <textarea
            id={`appeal-${report.id}`}
            required
            minLength={10}
            maxLength={2000}
            rows={2}
            value={appealReason}
            onChange={(e) => setAppealReason(e.target.value)}
            placeholder="Explain what was missed or what new evidence you have (at least 10 characters)"
            className="input text-xs"
          />
          <button type="submit" disabled={appeal.isPending} className="btn-secondary btn-sm">
            {appeal.isPending ? "Submitting..." : "Submit appeal"}
          </button>
        </form>
      )}
    </article>
  );
}

function FormSection({ step, title, children }: { step: number; title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2.5">
        <span className="w-6 h-6 rounded-full bg-lavender text-indigo-700 text-[11px] font-bold flex items-center justify-center flex-shrink-0">{step}</span>
        <h3 className="text-sm font-bold text-navy">{title}</h3>
      </div>
      <div className="sm:pl-[34px] space-y-3">{children}</div>
    </section>
  );
}

export function FraudReportsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  // Set when arriving from a verification result ("file a fraud report with this result attached").
  const linkedReportId = searchParams.get("report");

  const [targetType, setTargetType] = useState(linkedReportId ? "OFFER_DOCUMENT" : "RECRUITER");
  const [targetIdentifier, setTargetIdentifier] = useState("");
  const [category, setCategory] = useState(linkedReportId ? "MANIPULATED_DOCUMENT" : "PAYMENT_DEMAND");
  const [description, setDescription] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [attachVerification, setAttachVerification] = useState(!!linkedReportId);
  const [registryQuery, setRegistryQuery] = useState("");
  const [registryResults, setRegistryResults] = useState<Array<{ id: string; entity_type: string; display_identifier: string; incident_count: number; evidence_summary: string }>>([]);
  const [registrySearched, setRegistrySearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const { data: reports = [], isLoading, error: loadError } = useQuery({
    queryKey: ["my-fraud-reports"],
    queryFn: () => apiRequest<FraudReportItem[]>("/api/v1/fraud-reports"),
  });

  const refresh = (msg: string) => {
    setSuccess(msg);
    toast(msg, "success");
    void queryClient.invalidateQueries({ queryKey: ["my-fraud-reports"] });
    void queryClient.invalidateQueries({ queryKey: ["fraud-report"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      const created = await apiRequest<FraudReportItem>("/api/v1/fraud-reports", {
        method: "POST",
        body: JSON.stringify({
          target_type: targetType,
          target_identifier: targetIdentifier,
          report_category: category,
          description,
          forensic_report_id: attachVerification && linkedReportId ? linkedReportId : null,
        }),
      });
      if (evidenceFile) {
        const fd = new FormData();
        fd.append("file", evidenceFile);
        try {
          await apiRequest(`/api/v1/fraud-reports/${created.id}/evidence`, { method: "POST", body: fd });
        } catch (err) {
          // The report itself exists; say so instead of reporting a total failure.
          throw new Error(`Report submitted, but the evidence file was rejected: ${errorMessage(err, "upload failed")}. You can add evidence from the list.`);
        }
      }
      return created;
    },
    onSuccess: () => {
      setError(null);
      setTargetIdentifier("");
      setDescription("");
      setEvidenceFile(null);
      refresh("Report submitted. A human moderator will review it; nobody is listed or restricted because of a report alone.");
    },
    onError: (err) => {
      setSuccess(null);
      setError(errorMessage(err, "Failed to submit report"));
      toast(errorMessage(err, "Failed to submit report"), "error");
      void queryClient.invalidateQueries({ queryKey: ["my-fraud-reports"] });
    },
  });

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        eyebrow="Trust & safety"
        title="Fraud Reports"
        subtitle={
          <>
            Report fake offers, payment demands, impersonation or manipulated documents. A report is an allegation:
            it is reviewed by a person and has no automatic effect on anyone.
          </>
        }
      />

      {error && <div role="alert" className="alert-error">{error}</div>}
      {success && <div role="status" className="alert-success">{success}</div>}

      <div className="grid lg:grid-cols-5 gap-6 items-start">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitMutation.mutate();
          }}
          className="card card-pad space-y-6 lg:col-span-3 min-w-0"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center flex-shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="section-title">New report</h2>
              <p className="text-xs text-on-surface-variant">Give the reviewer enough to check your account of what happened.</p>
            </div>
          </div>

          <FormSection step={1} title="What happened">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="fr-category" className="label">Category</label>
                <select id="fr-category" value={category} onChange={(e) => setCategory(e.target.value)} className="input">
                  {CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="fr-type" className="label">What are you reporting?</label>
                <select id="fr-type" value={targetType} onChange={(e) => setTargetType(e.target.value)} className="input">
                  {TARGET_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </div>
            </div>
          </FormSection>

          <FormSection step={2} title="Who or what">
            <div>
              <label htmlFor="fr-target" className="label">Identifier (name, email, domain, phone or offer reference)</label>
              <input id="fr-target" required minLength={2} maxLength={250} value={targetIdentifier} onChange={(e) => setTargetIdentifier(e.target.value)} placeholder="e.g. careers-acme-hiring.in" className="input" />
            </div>
          </FormSection>

          <FormSection step={3} title="Description">
            <div>
              <label htmlFor="fr-desc" className="label">What happened?</label>
              <textarea id="fr-desc" required rows={5} minLength={10} maxLength={DESCRIPTION_MAX} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Dates, what was asked of you, amounts demanded, how you were contacted..." aria-describedby="fr-desc-count" className="input" />
              <div className="flex items-center justify-between gap-3">
                <p className="help">At least 10 characters. Stick to what you saw or were told.</p>
                <p id="fr-desc-count" className="help font-mono tabular-nums flex-shrink-0">{description.length.toLocaleString()} / {DESCRIPTION_MAX.toLocaleString()}</p>
              </div>
            </div>
          </FormSection>

          <FormSection step={4} title="Evidence">
            <div>
              <p className="label" id="fr-evidence-label">Supporting evidence (optional; PDF, PNG, JPG, TXT or EML, up to 10 MB)</p>
              {evidenceFile ? (
                <div className="flex items-center gap-3 p-3.5 rounded-xl border border-indigo/30 bg-indigo-50 animate-scale-in">
                  <div className="w-9 h-9 rounded-lg bg-white text-indigo flex items-center justify-center flex-shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-navy truncate">{evidenceFile.name}</p>
                    <p className="text-[11px] text-on-surface-variant">{Math.max(1, Math.round(evidenceFile.size / 1024))} KB • uploaded when you submit</p>
                  </div>
                  <button type="button" onClick={() => setEvidenceFile(null)} aria-label="Remove attached file" className="btn-ghost btn-sm px-2">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center gap-1.5 text-center px-4 py-7 rounded-xl border-2 border-dashed border-outline-variant bg-surface cursor-pointer transition-colors hover:border-indigo/60 hover:bg-indigo-50 focus-within:border-indigo focus-within:ring-4 focus-within:ring-indigo/15">
                  <UploadCloud className="w-6 h-6 text-indigo" />
                  <span className="text-sm font-semibold text-navy">Attach a screenshot, email or document</span>
                  <span className="text-[11px] text-on-surface-variant">PDF, PNG, JPG, TXT or EML • up to 10 MB</span>
                  <input type="file" accept={EVIDENCE_ACCEPT} className="sr-only" aria-labelledby="fr-evidence-label" onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)} />
                </label>
              )}
            </div>

            {linkedReportId && (
              <label className="flex items-start gap-2.5 p-3 panel-muted text-xs text-navy cursor-pointer">
                <input type="checkbox" className="mt-0.5 accent-indigo" checked={attachVerification} onChange={(e) => setAttachVerification(e.target.checked)} />
                <span>
                  Attach my verification result (<span className="font-mono">{linkedReportId.slice(0, 8)}</span>) so the moderator can see its findings
                </span>
              </label>
            )}
          </FormSection>

          <div className="alert-info flex items-start gap-2.5 text-xs font-normal">
            <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <p>
              A report is an allegation, not a verdict. It is reviewed by a person, and nobody is listed or restricted
              because of a report alone.
            </p>
          </div>

          {submitMutation.isPending && <ProgressBar label={evidenceFile ? "Submitting report and uploading evidence..." : "Submitting report..."} />}

          <button type="submit" disabled={submitMutation.isPending} className="btn-primary w-full">
            {submitMutation.isPending ? "Submitting..." : "Submit report"}
          </button>
        </form>

        <section className="lg:col-span-2 min-w-0 space-y-3" aria-labelledby="your-reports-title">
          <div className="flex items-center justify-between gap-2">
            <h2 id="your-reports-title" className="section-title">Your reports</h2>
            {!isLoading && !loadError && reports.length > 0 && (
              <span className="text-[11px] font-semibold text-on-surface-variant">{reports.length} total</span>
            )}
          </div>
          {isLoading ? (
            <div className="space-y-3" role="status" aria-label="Loading reports">
              {[0, 1].map((i) => (
                <div key={i} className="card p-5 space-y-3">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ))}
            </div>
          ) : loadError ? (
            <p role="alert" className="alert-error">{errorMessage(loadError, "Could not load your reports")}</p>
          ) : reports.length === 0 ? (
            <div className="card">
              <EmptyState icon={Inbox} title="No reports yet" description="You have not submitted any reports." />
            </div>
          ) : (
            <div className="space-y-3">
              {reports.map((r) => <ReportCard key={r.id} report={r} onChanged={refresh} />)}
            </div>
          )}
        </section>
      </div>

      {/* Confirmed Restricted Registry Lookup */}
      <div className="card card-pad space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
            <Search className="w-5 h-5" />
          </div>
          <div>
            <h2 className="section-title">Check Confirmed Restricted Registry</h2>
            <p className="text-xs text-on-surface-variant mt-0.5 max-w-2xl leading-relaxed">
              Verify whether a recruiter email, domain, or consultancy has been confirmed by human moderators for recruitment fraud. Unverified allegations never appear here.
            </p>
          </div>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (registryQuery.trim().length < 2) return;
            try {
              const res = await apiRequest<typeof registryResults>(
                `/api/v1/fraud-reports/registry/check?q=${encodeURIComponent(registryQuery.trim())}`
              );
              setRegistryResults(res);
              setRegistrySearched(true);
            } catch (err) {
              setError(errorMessage(err, "Registry lookup failed"));
              toast(errorMessage(err, "Registry lookup failed"), "error");
            }
          }}
          className="flex flex-col sm:flex-row gap-2 max-w-xl"
        >
          <input
            value={registryQuery}
            onChange={(e) => setRegistryQuery(e.target.value)}
            placeholder="Search domain, email, or entity (min 2 chars)..."
            aria-label="Search the confirmed restricted registry"
            className="input flex-1"
          />
          <button type="submit" className="btn-dark h-11">
            <Search className="w-4 h-4" /> Search Registry
          </button>
        </form>
        {registrySearched && registryResults.length === 0 && (
          <p className="alert-success flex items-center gap-2 text-xs">
            <ShieldCheck className="w-4 h-4 flex-shrink-0" />
            <span>No confirmed restricted registry entries matched "{registryQuery}".</span>
          </p>
        )}
        {registryResults.length > 0 && (
          <div className="space-y-2">
            {registryResults.map((entry) => (
              <div key={entry.id} className="p-3.5 rounded-xl border border-coral-600/20 bg-coral text-xs space-y-1 animate-fade-in">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="font-bold text-coral-800 break-all">{entry.display_identifier}</span>
                  <span className="font-mono text-[10px] text-coral-800">{entry.entity_type} • {entry.incident_count} incident(s)</span>
                </div>
                <p className="text-coral-800">{entry.evidence_summary}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
