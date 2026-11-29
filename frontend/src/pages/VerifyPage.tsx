import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  UploadCloud,
  Fingerprint,
  CheckCircle2,
  XCircle,
  MinusCircle,
  Info,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  ShieldQuestion,
  FileText,
  Hash,
  KeyRound,
  CalendarClock,
  Loader2,
  Circle,
  X,
  type LucideIcon,
} from "lucide-react";
import { apiRequest, errorMessage } from "../services/api";
import { CheckStatus, ForensicReport, VaultUploadResult, VerificationCheck } from "../types/api";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { PageHeader, ProgressBar } from "../components/ui";

const MAX_BYTES = 10 * 1024 * 1024;

const VERDICT_MEANING: Record<string, string> = {
  VERIFIED: "A trusted issuer record exists, its signature is valid, and this file is byte-identical to the signed document.",
  TAMPERED: "A trusted issuer record exists, but this file's hash does not match it.",
  SUSPICIOUS: "No issuer record exists and forensic indicators call for a closer look. Not proof of fraud.",
  UNVERIFIED: "There is no trusted issuer record, so authenticity cannot be established either way.",
  REVOKED: "The offer, or the key that signed it, has been revoked by the issuer.",
  EXPIRED: "The document is authentic but the offer's validity period has ended.",
};

const GROUP_NOTES: Record<VerificationCheck["group"], string> = {
  integrity: "Is this exact file the one that was registered?",
  signature: "Did a verified organization sign the registered record?",
  lifecycle: "Is the offer still in force?",
} as Record<VerificationCheck["group"], string>;

const PROGRESS_STEPS = [
  "Hashing file with SHA-256",
  "Looking up the issuer record",
  "Validating Ed25519 signature",
  "Running PDF forensic analysis",
];

interface VerdictStyle {
  banner: string;
  tile: string;
  word: string;
  icon: LucideIcon;
}

const NEUTRAL_STYLE: VerdictStyle = {
  banner: "bg-surface-container-low border-outline-variant",
  tile: "bg-white text-navy",
  word: "text-navy",
  icon: ShieldQuestion,
};

const VERDICT_STYLE: Record<string, VerdictStyle> = {
  VERIFIED: { banner: "bg-mint border-emerald/30", tile: "bg-white text-emerald", word: "text-emerald-700", icon: ShieldCheck },
  TAMPERED: { banner: "bg-coral border-coral-600/30", tile: "bg-white text-coral-600", word: "text-coral-800", icon: ShieldX },
  REVOKED: { banner: "bg-coral border-coral-600/30", tile: "bg-white text-coral-600", word: "text-coral-800", icon: ShieldX },
  SUSPICIOUS: { banner: "bg-amber-100 border-amber/60", tile: "bg-white text-amber-800", word: "text-amber-800", icon: ShieldAlert },
  EXPIRED: { banner: "bg-amber-100 border-amber/60", tile: "bg-white text-amber-800", word: "text-amber-800", icon: CalendarClock },
  UNVERIFIED: NEUTRAL_STYLE,
};

function CheckIcon({ status }: { status: CheckStatus }) {
  if (status === "PASSED") return <CheckCircle2 className="w-5 h-5 text-emerald flex-shrink-0" aria-hidden />;
  if (status === "FAILED") return <XCircle className="w-5 h-5 text-coral-600 flex-shrink-0" aria-hidden />;
  if (status === "NOT_PERFORMED") return <MinusCircle className="w-5 h-5 text-on-surface-variant flex-shrink-0" aria-hidden />;
  return <Info className="w-5 h-5 text-indigo flex-shrink-0" aria-hidden />;
}

const STATUS_TEXT: Record<CheckStatus, string> = {
  PASSED: "Passed",
  FAILED: "Failed",
  NOT_PERFORMED: "Could not be performed",
  INFO: "Info",
};

const STATUS_TONE: Record<CheckStatus, string> = {
  PASSED: "text-emerald-700",
  FAILED: "text-coral-800",
  NOT_PERFORMED: "text-on-surface-variant",
  INFO: "text-indigo-700",
};

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function CheckList({ checks }: { checks: VerificationCheck[] }) {
  if (checks.length === 0) {
    return <p className="panel-muted p-3 text-sm text-on-surface-variant">No checks in this group were reported for this document.</p>;
  }
  return (
    <ul className="divide-y divide-outline-variant/40 rounded-xl border border-outline-variant/50">
      {checks.map((c) => (
        <li key={c.code} className="p-3.5 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-3 text-sm">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <CheckIcon status={c.status} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-navy">{c.label}</p>
              <p className="text-on-surface-variant break-words">{c.detail}</p>
            </div>
          </div>
          <span className={`font-mono text-xs font-semibold flex-shrink-0 pl-8 sm:pl-0 ${STATUS_TONE[c.status]}`}>{STATUS_TEXT[c.status]}</span>
        </li>
      ))}
    </ul>
  );
}

function ResultCard({
  icon: Icon,
  title,
  note,
  delay,
  children,
}: {
  icon: LucideIcon;
  title: string;
  note: ReactNode;
  delay: number;
  children: ReactNode;
}) {
  return (
    <section className="card card-pad space-y-4 animate-fade-up" style={{ animationDelay: `${delay}ms` }}>
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
          <Icon className="w-5 h-5" aria-hidden />
        </div>
        <div className="min-w-0">
          <h3 className="section-title">{title}</h3>
          <p className="text-sm text-on-surface-variant">{note}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function MetaRow({ label, value, truncate = true }: { label: string; value: ReactNode; truncate?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-2 text-sm min-w-0">
      <dt className="text-on-surface-variant flex-shrink-0">{label}</dt>
      <dd className={`font-mono text-xs text-navy text-right min-w-0 ${truncate ? "truncate" : ""}`}>{value}</dd>
    </div>
  );
}

export function VerifyPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [offerRef, setOfferRef] = useState("");
  const [saveToVault, setSaveToVault] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ForensicReport | null>(null);
  const [vaultNote, setVaultNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [step, setStep] = useState(0);
  const dragDepth = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const isCandidate = user?.role === "CANDIDATE";

  // Purely a progress indicator while the request is in flight: it never reaches a "done" state
  // on its own and no result is shown until the API responds.
  useEffect(() => {
    if (!loading) {
      setStep(0);
      return;
    }
    const id = window.setInterval(() => setStep((s) => Math.min(s + 1, PROGRESS_STEPS.length - 1)), 900);
    return () => window.clearInterval(id);
  }, [loading]);

  const chooseFile = (f: File | null) => {
    setError(null);
    if (f && !f.name.toLowerCase().endsWith(".pdf")) {
      setFile(null);
      setError("Only PDF files can be verified.");
      return;
    }
    if (f && f.size > MAX_BYTES) {
      setFile(null);
      setError("The file is larger than 10 MB.");
      return;
    }
    setFile(f);
  };

  const removeFile = () => {
    chooseFile(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setLoading(true);
    setError(null);
    setReport(null);
    setVaultNote(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (isCandidate && saveToVault) {
        const res = await apiRequest<VaultUploadResult>("/api/v1/offers/upload", { method: "POST", body: formData });
        setReport(res.report);
        setVaultNote(
          res.saved_to_vault
            ? "Saved to your vault as an UNVERIFIED document. It cannot be shared as a certificate."
            : res.offer
              ? "This document is already in your vault."
              : "Not saved: this document refers to an offer that is not addressed to your account."
        );
        void queryClient.invalidateQueries({ queryKey: ["offers"] });
      } else {
        if (offerRef.trim()) formData.append("offer_reference", offerRef.trim().toUpperCase());
        setReport(await apiRequest<ForensicReport>("/api/v1/verification/check", { method: "POST", body: formData }));
      }
      void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    } catch (err) {
      setError(errorMessage(err, "Verification failed"));
    } finally {
      setLoading(false);
    }
  };

  const meta = report?.extracted_fields.metadata ?? {};
  const checksFor = (group: VerificationCheck["group"]) =>
    report ? report.checks.filter((c) => c.group === group && c.code !== "SHA256_COMPUTED") : [];
  const style = report ? VERDICT_STYLE[report.verdict] ?? NEUTRAL_STYLE : NEUTRAL_STYLE;
  const VerdictIcon = style.icon;

  return (
    <div className="page-enter max-w-4xl space-y-6">
      <PageHeader
        eyebrow="VERIFICATION"
        title="Verify an Offer Document"
        subtitle={
          <>
            The exact bytes of the PDF are hashed with SHA-256 and compared with the issuer's Ed25519-signed record.
            Forensic analysis is reported separately and is advisory only.
          </>
        }
      />

      <form onSubmit={handleVerify} className="space-y-4">
        <div
          className={`card relative border-2 border-dashed transition-all duration-200 ${
            dragging ? "border-indigo bg-indigo-50 shadow-glow scale-[1.01]" : "border-outline-variant hover:border-indigo/60"
          }`}
          onDragEnter={(e) => {
            e.preventDefault();
            dragDepth.current += 1;
            setDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setDragging(false);
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            dragDepth.current = 0;
            setDragging(false);
            chooseFile(e.dataTransfer.files?.[0] || null);
          }}
        >
          <label htmlFor="verify-file" className="flex flex-col items-center justify-center text-center px-6 py-10 sm:py-14 cursor-pointer">
            <span className={`w-20 h-20 rounded-3xl bg-lavender text-indigo flex items-center justify-center mb-5 ${dragging ? "" : "animate-float"}`}>
              {file ? <FileText className="w-9 h-9" aria-hidden /> : <UploadCloud className="w-9 h-9" aria-hidden />}
            </span>
            <span className="font-display text-lg font-bold text-navy">
              {dragging ? "Drop the PDF to select it" : file ? "File ready to verify" : "Select or drop an offer letter PDF"}
            </span>
            <span className="text-sm text-on-surface-variant mt-1">
              {file ? "Choose a different file by clicking or dropping another PDF." : "Drag and drop here, or click to browse your files."}
            </span>
            <input
              id="verify-file"
              ref={inputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="sr-only"
              onChange={(e) => chooseFile(e.target.files?.[0] || null)}
            />
          </label>

          {file && (
            <div className="mx-4 mb-4 sm:mx-6 sm:mb-6 panel-muted p-3 flex items-center gap-3 animate-scale-in">
              <div className="w-10 h-10 rounded-xl bg-white text-indigo flex items-center justify-center flex-shrink-0">
                <FileText className="w-5 h-5" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-navy truncate">{file.name}</p>
                <p className="text-xs text-on-surface-variant font-mono">{formatSize(file.size)}</p>
              </div>
              <button type="button" onClick={removeFile} disabled={loading} aria-label="Remove selected file" className="btn-ghost btn-sm flex-shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <p className="text-xs text-on-surface-variant flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" aria-hidden />
          <span>PDF only, up to 10 MB. Use the original file: re-saving or printing to PDF changes the hash.</span>
        </p>

        <div className="card card-pad space-y-4">
          <div className="grid sm:grid-cols-3 gap-3 items-end">
            <div className="sm:col-span-2">
              <label htmlFor="offer-ref" className="label">
                Offer reference (optional — read from the document if present)
              </label>
              <input
                id="offer-ref"
                type="text"
                value={offerRef}
                maxLength={64}
                disabled={isCandidate && saveToVault}
                onChange={(e) => setOfferRef(e.target.value)}
                placeholder="AVERITY-XXXXXXXXXX"
                className="input font-mono disabled:bg-surface-container-low disabled:cursor-not-allowed"
              />
            </div>
            <button type="submit" disabled={!file || loading} className="btn-primary w-full disabled:opacity-50">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Fingerprint className="w-4 h-4" aria-hidden />}
              {loading ? "Analyzing PDF..." : "Run Verification"}
            </button>
          </div>

          {isCandidate && (
            <label className="flex items-center gap-2.5 text-sm text-navy cursor-pointer">
              <input
                type="checkbox"
                className="w-4 h-4 rounded border-outline-variant text-indigo focus:ring-indigo"
                checked={saveToVault}
                onChange={(e) => setSaveToVault(e.target.checked)}
              />
              Also keep this document in my vault
            </label>
          )}
        </div>
      </form>

      {loading && (
        <div className="card card-pad space-y-4 animate-fade-up">
          <ProgressBar label="Verification in progress — no result yet" />
          <ol className="space-y-2.5" aria-label="Verification steps in progress">
            {PROGRESS_STEPS.map((label, i) => (
              <li key={label} className={`flex items-center gap-2.5 text-sm ${i <= step ? "text-navy" : "text-on-surface-variant"}`}>
                {i === step ? (
                  <Loader2 className="w-4 h-4 text-indigo animate-spin flex-shrink-0" aria-hidden />
                ) : (
                  <Circle className={`w-4 h-4 flex-shrink-0 ${i < step ? "text-indigo" : "text-outline-variant"}`} aria-hidden />
                )}
                <span className={i === step ? "font-semibold" : ""}>{label}</span>
              </li>
            ))}
          </ol>
          <p className="help">These steps indicate activity only. The outcome of each check appears once the server responds.</p>
        </div>
      )}

      {error && <div role="alert" className="alert-error">{error}</div>}
      {vaultNote && <div role="status" className="alert-info">{vaultNote}</div>}

      {report && (
        <div className="space-y-5" aria-live="polite">
          {/* Verdict summary */}
          <section className={`rounded-2xl border p-5 sm:p-7 animate-scale-in ${style.banner}`}>
            <div className="flex flex-col sm:flex-row sm:items-start gap-4 sm:gap-5">
              <div className={`w-16 h-16 rounded-2xl shadow-soft flex items-center justify-center flex-shrink-0 ${style.tile}`}>
                <VerdictIcon className="w-8 h-8" aria-hidden />
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-[11px] font-mono text-on-surface-variant uppercase tracking-wide">
                  Verification report • {report.id.slice(0, 8)}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className={`font-display text-3xl sm:text-4xl font-extrabold tracking-tight ${style.word}`}>{report.verdict}</h2>
                  <StatusBadge status={report.verdict} />
                </div>
                <p className="text-sm font-medium text-navy flex items-center gap-1.5 min-w-0">
                  <FileText className="w-4 h-4 flex-shrink-0" aria-hidden />
                  <span className="truncate">{report.uploaded_filename}</span>
                </p>
                <p className="text-sm font-semibold text-navy leading-relaxed">{VERDICT_MEANING[report.verdict]}</p>
                <p className="text-sm text-navy/90 leading-relaxed">{report.explanation}</p>
              </div>
            </div>
          </section>

          <ResultCard icon={Hash} title="SHA-256 integrity" note={GROUP_NOTES.integrity} delay={60}>
            <CheckList checks={checksFor("integrity")} />
            <div className="panel-muted p-3">
              <p className="text-xs text-on-surface-variant">SHA-256 of uploaded file</p>
              <p className="font-mono text-xs text-navy break-all mt-1">{report.uploaded_file_hash}</p>
            </div>
          </ResultCard>

          <ResultCard icon={KeyRound} title="Ed25519 signature & issuer identity" note={GROUP_NOTES.signature} delay={120}>
            <div className="panel-muted p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs text-on-surface-variant">Issuer</p>
                <p className="text-sm font-bold text-navy mt-0.5">{report.issuer_name || "Not registered"}</p>
              </div>
              {report.issuer_verification_status && <StatusBadge status={report.issuer_verification_status} />}
            </div>
            <CheckList checks={checksFor("signature")} />
          </ResultCard>

          <ResultCard icon={CalendarClock} title="Offer lifecycle" note={GROUP_NOTES.lifecycle} delay={180}>
            <div className="panel-muted p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs text-on-surface-variant">Offer reference</p>
                <p className="text-sm font-bold font-mono text-navy mt-0.5 break-all">{report.offer_reference || "—"}</p>
              </div>
              {report.offer_status && <p className="text-xs text-on-surface-variant">Lifecycle: {report.offer_status}</p>}
            </div>
            <CheckList checks={checksFor("lifecycle")} />
          </ResultCard>

          <ResultCard
            icon={ShieldAlert}
            title="PDF forensic findings (heuristic)"
            note={
              <>
                Indicators are prompts for a human to investigate. They do not prove fraud, and a file with no indicators
                is not thereby genuine. Score {report.indicator_score}/100.
              </>
            }
            delay={240}
          >
            {report.risk_indicators.length === 0 ? (
              <p className="panel-muted p-3 text-sm text-navy">
                No metadata or structural indicators were found. This says nothing about who created the document.
              </p>
            ) : (
              <div className="space-y-2">
                {report.risk_indicators.map((ind) => (
                  <div key={ind.code} className="p-3.5 rounded-xl border border-amber/60 bg-amber-100 text-sm flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-amber-800">
                        {ind.label}
                        <span className="ml-2 font-mono font-normal text-[10px] uppercase">{ind.group}</span>
                      </p>
                      <p className="text-amber-800 mt-0.5 break-words">{ind.detail}</p>
                    </div>
                    <span className="font-mono font-bold text-amber-800 flex-shrink-0">+{ind.points}</span>
                  </div>
                ))}
              </div>
            )}
            <dl className="panel-muted px-4 py-1 grid sm:grid-cols-2 gap-x-8 divide-y divide-outline-variant/40 sm:divide-y-0">
              <MetaRow label="Producer" value={meta.producer || "—"} />
              <MetaRow label="Creator" value={meta.creator || "—"} />
              <MetaRow label="Created" value={meta.creationDate || "—"} />
              <MetaRow label="Modified" value={meta.modDate || "—"} />
              <MetaRow label="Pages" value={report.extracted_fields.page_count ?? "—"} truncate={false} />
              <MetaRow label="Fonts" value={(report.extracted_fields.fonts ?? []).join(", ") || "—"} />
            </dl>
            <p className="alert-warn">
              Forensic indicators are not proof of fraud, and the absence of indicators is not proof of authenticity.
              Only the cryptographic checks above establish whether this file matches an issuer-signed record.
            </p>
          </ResultCard>

          {(report.verdict === "TAMPERED" || report.verdict === "SUSPICIOUS") && (
            <p className="text-sm text-on-surface-variant">
              If you believe this document is part of a scam, you can{" "}
              <Link to={`/app/reports?report=${report.id}`} className="text-indigo-700 font-semibold underline">
                file a fraud report with this result attached
              </Link>
              .
            </p>
          )}
        </div>
      )}
    </div>
  );
}
