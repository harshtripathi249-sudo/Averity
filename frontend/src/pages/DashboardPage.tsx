import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ShieldCheck,
  FilePlus2,
  Fingerprint,
  Share2,
  ArrowRight,
  Building2,
  History,
  Lock,
  KeyRound,
  Users,
  Search,
  FileText,
  BadgeCheck,
  Ban,
  ShieldAlert,
  Flag,
  Hourglass,
  Eye,
  CheckCircle2,
  AlertTriangle,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, errorMessage } from "../services/api";
import { DashboardSummary, Offer } from "../types/api";
import { formatDateTime, formatMoney, StatusBadge } from "../components/StatusBadge";
import { AnimatedNumber, EmptyState, Skeleton } from "../components/ui";

interface Metric {
  label: string;
  value: number;
  hint: string;
  tone?: "good" | "bad" | "info";
  to?: string;
  icon: LucideIcon;
}

function metricsFor(s: DashboardSummary): Metric[] {
  if (s.role === "MODERATOR") {
    return [
      { label: "Pending fraud reports", value: s.fraud_reports.pending ?? 0, hint: "Submitted, not yet reviewed", tone: "bad", to: "/app/moderation", icon: Hourglass },
      { label: "Under review", value: (s.fraud_reports.under_review ?? 0) + (s.fraud_reports.awaiting_reporter ?? 0), hint: `${s.fraud_reports.appealed ?? 0} appealed`, to: "/app/moderation", icon: Eye },
      { label: "Resolved reports", value: (s.fraud_reports.confirmed ?? 0) + (s.fraud_reports.rejected ?? 0), hint: `${s.fraud_reports.confirmed ?? 0} confirmed • ${s.fraud_reports.rejected ?? 0} rejected`, tone: "good", to: "/app/moderation", icon: CheckCircle2 },
      { label: "Organizations awaiting verification", value: s.organizations?.pending_verification ?? 0, hint: `${s.organizations?.verified ?? 0} verified`, tone: "info", to: "/app/organizations", icon: Building2 },
      { label: "Tampered / suspicious uploads", value: s.verifications.tampered + s.verifications.suspicious, hint: `of ${s.verifications.total} verifications platform-wide`, tone: "bad", icon: ShieldAlert },
    ];
  }
  const offers = s.offers!;
  const consent = s.consent!;
  return [
    { label: "Total offers", value: offers.total, hint: s.role === "CANDIDATE" ? "In your vault" : "Issued by your organization", to: "/app/offers", icon: FileText },
    { label: "Verified offers", value: offers.verified, hint: "Valid signature, verified issuer", tone: "good", to: "/app/offers", icon: BadgeCheck },
    { label: "Revoked / expired / unverified", value: offers.revoked + offers.expired + offers.unverified, hint: `${offers.revoked} revoked • ${offers.expired} expired • ${offers.unverified} unverified`, tone: "bad", to: "/app/offers", icon: Ban },
    { label: "Tampered / suspicious uploads", value: s.verifications.tampered + s.verifications.suspicious, hint: `of ${s.verifications.total} documents you verified`, tone: "bad", to: "/app/verify", icon: ShieldAlert },
    { label: s.role === "CANDIDATE" ? "Active consent shares" : "Active shares received", value: consent.active_shares, hint: `${consent.pending_requests} pending request(s)`, tone: "info", to: "/app/consent", icon: Share2 },
    { label: "Open fraud reports", value: s.fraud_reports.open ?? 0, hint: "Submitted by you, awaiting a decision", to: "/app/reports", icon: Flag },
  ];
}

// Tone colours apply only when the value is above zero; a zero count stays neutral.
const TONE_TEXT: Record<string, string> = { good: "text-emerald-700", bad: "text-coral-600", info: "text-indigo-700" };
const TONE_TILE: Record<string, string> = {
  good: "bg-mint text-emerald-700",
  bad: "bg-coral text-coral-600",
  info: "bg-lavender text-indigo",
};
const NEUTRAL_TILE = "bg-surface-container-low text-on-surface-variant";

interface QuickAction {
  label: string;
  hint: string;
  to: string;
  icon: LucideIcon;
}

function quickActionsFor(role: string): QuickAction[] {
  if (role === "CANDIDATE") {
    return [
      { label: "Verify an offer", hint: "Check a PDF against its signed record", to: "/app/verify", icon: Fingerprint },
      { label: "View my offers", hint: "Open your offer vault", to: "/app/offers", icon: Lock },
      { label: "Share compensation", hint: "Consent-controlled, field by field", to: "/app/consent", icon: Share2 },
    ];
  }
  if (role === "MODERATOR") {
    return [
      { label: "Open review queue", hint: "Review submitted fraud reports", to: "/app/moderation", icon: ShieldCheck },
      { label: "Verify organizations", hint: "Approve issuers awaiting verification", to: "/app/organizations", icon: Building2 },
      { label: "Audit log", hint: "Tamper-evident record of platform events", to: "/app/activity", icon: History },
    ];
  }
  const staff: QuickAction[] = [
    { label: "Issue offer", hint: "Create a cryptographically signed offer", to: "/app/issue", icon: FilePlus2 },
    { label: "Verify a document", hint: "Check a PDF against its signed record", to: "/app/verify", icon: Fingerprint },
    { label: "Request compensation proof", hint: "Ask a candidate for consented access", to: "/app/consent", icon: Share2 },
  ];
  if (role === "COMPANY_ADMIN") {
    staff.push({ label: "Organization & signing keys", hint: "Members, verification and key rotation", to: "/app/organization", icon: KeyRound });
  }
  return staff;
}

function MetricCard({ metric, delay }: { metric: Metric; delay: number }) {
  const Icon = metric.icon;
  const toned = metric.value > 0 && metric.tone;
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-on-surface-variant leading-snug">
          {metric.label}
        </p>
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${
            toned ? TONE_TILE[metric.tone!] : NEUTRAL_TILE
          }`}
        >
          <Icon className="w-[18px] h-[18px]" aria-hidden />
        </div>
      </div>
      <p className={`font-display text-3xl font-extrabold mt-3 ${toned ? TONE_TEXT[metric.tone!] : "text-navy"}`}>
        <AnimatedNumber value={metric.value} />
      </p>
      <p className="text-xs text-on-surface-variant mt-1.5">{metric.hint}</p>
    </>
  );
  const style: React.CSSProperties = { animationDelay: `${delay}ms` };
  return metric.to ? (
    <Link to={metric.to} style={style} className="card card-hover card-pad block animate-fade-up group">
      {body}
    </Link>
  ) : (
    <div style={style} className="card card-pad animate-fade-up">
      {body}
    </div>
  );
}

function ReferenceLookup() {
  const navigate = useNavigate();
  const [reference, setReference] = useState("");
  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ref = reference.trim().toUpperCase();
    if (!ref) return;
    navigate(`/verify/${encodeURIComponent(ref)}`);
  };
  return (
    <form onSubmit={onSubmit} className="card card-pad flex flex-col sm:flex-row sm:items-end gap-3">
      <div className="flex-1 min-w-0">
        <label htmlFor="dashboard-reference-lookup" className="label">
          Look up an offer reference
        </label>
        <div className="relative">
          <Search
            aria-hidden
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
          />
          <input
            id="dashboard-reference-lookup"
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="AVERITY-…"
            autoComplete="off"
            spellCheck={false}
            className="input pl-9 font-mono uppercase placeholder:normal-case"
          />
        </div>
      </div>
      <button type="submit" disabled={!reference.trim()} className="btn-secondary flex-shrink-0">
        Open verification page
        <ArrowRight className="w-4 h-4" />
      </button>
    </form>
  );
}

export function DashboardPage() {
  const { user } = useAuth();

  const summaryQuery = useQuery({
    queryKey: ["dashboard-summary"],
    queryFn: () => apiRequest<DashboardSummary>("/api/v1/dashboard/summary"),
    enabled: !!user,
  });

  const offersQuery = useQuery({
    queryKey: ["offers"],
    queryFn: () => apiRequest<Offer[]>("/api/v1/offers"),
    enabled: !!user && user.role !== "MODERATOR",
  });

  if (!user) return null;
  const summary = summaryQuery.data;
  const offers = offersQuery.data ?? [];
  const isModerator = user.role === "MODERATOR";
  const isStaff = user.role === "HR" || user.role === "COMPANY_ADMIN";
  const isAdmin = user.role === "COMPANY_ADMIN";
  const quickActions = quickActionsFor(user.role);

  return (
    <div className="page-enter space-y-8">
      {/* Greeting */}
      <section className="card relative overflow-hidden p-6 sm:p-8">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full bg-lavender blur-2xl opacity-80"
        />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="chip chip-active font-mono text-[11px]">{user.role.replace("_", " ")}</span>
              {summary?.organization && !isAdmin && (
                <span className="chip">
                  <Building2 className="w-3.5 h-3.5 text-indigo" aria-hidden />
                  <span className="font-semibold text-navy">{summary.organization.name}</span>
                </span>
              )}
            </div>
            <h1 className="page-title mt-3">Welcome back, {user.full_name}</h1>
            <p className="page-subtitle">
              {user.role === "CANDIDATE"
                ? "Your offer vault and consent-controlled compensation sharing"
                : isModerator
                  ? "Fraud report review, organization verification and audit oversight"
                  : "Signed offer issuance, document verification and consent requests"}
            </p>
            {summary?.organization && !isAdmin && (
              <div className="mt-4 flex items-center gap-2.5 flex-wrap text-xs text-on-surface-variant">
                <StatusBadge status={summary.organization.verification_status} />
                <span>{summary.organization.active_members} active member(s)</span>
              </div>
            )}
            {!isModerator && user.role !== "CANDIDATE" && summary && !summary.organization && (
              <p className="alert-warn mt-4 inline-flex">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden />
                <span>
                  You are not an active member of an organization yet.{" "}
                  {user.role === "COMPANY_ADMIN" ? (
                    <Link to="/app/issue" className="underline font-semibold">Register your organization</Link>
                  ) : (
                    "Ask your company admin to add you."
                  )}
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0">
            <Link to="/app/verify" className="btn-secondary">
              <Fingerprint className="w-4 h-4" />
              Verify PDF
            </Link>
            {user.role === "CANDIDATE" && (
              <Link to="/app/consent" className="btn-primary">
                <Share2 className="w-4 h-4" />
                Share Compensation
              </Link>
            )}
            {isStaff && (
              <Link to="/app/issue" className="btn-primary">
                <FilePlus2 className="w-4 h-4" />
                Issue Signed Offer
              </Link>
            )}
            {isModerator && (
              <Link to="/app/moderation" className="btn-primary">
                <ShieldCheck className="w-4 h-4" />
                Open Review Queue
              </Link>
            )}
          </div>
        </div>

        {/* Company admins see their organization prominently. */}
        {isAdmin && summary?.organization && (
          <div className="relative mt-6 pt-6 border-t border-outline-variant/50 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
                <Building2 className="w-5 h-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <p className="eyebrow">Organization</p>
                <p className="font-display text-base font-bold text-navy truncate">{summary.organization.name}</p>
              </div>
            </div>
            <div>
              <p className="eyebrow mb-1.5">Verification status</p>
              <StatusBadge status={summary.organization.verification_status} />
            </div>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-surface-container-low text-on-surface-variant flex items-center justify-center flex-shrink-0">
                <Users className="w-5 h-5" aria-hidden />
              </div>
              <div>
                <p className="eyebrow">Active members</p>
                <p className="font-display text-base font-bold text-navy">
                  <AnimatedNumber value={summary.organization.active_members} />{" "}
                  <span className="text-xs font-medium text-on-surface-variant">active member(s)</span>
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Quick actions */}
      <section aria-labelledby="dashboard-quick-actions" className="space-y-4">
        <h2 id="dashboard-quick-actions" className="section-title">Quick actions</h2>
        <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${quickActions.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
          {quickActions.map((a) => {
            const Icon = a.icon;
            return (
              <Link key={a.label} to={a.to} className="card card-hover card-pad flex items-start gap-3.5 group">
                <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0 transition-colors group-hover:bg-indigo group-hover:text-white">
                  <Icon className="w-5 h-5" aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-navy flex items-center gap-1.5">
                    {a.label}
                    <ArrowRight className="w-3.5 h-3.5 text-indigo opacity-0 -translate-x-1 transition-all group-hover:opacity-100 group-hover:translate-x-0" aria-hidden />
                  </p>
                  <p className="text-xs text-on-surface-variant mt-0.5">{a.hint}</p>
                </div>
              </Link>
            );
          })}
        </div>
        {isStaff && <ReferenceLookup />}
      </section>

      {summaryQuery.isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" role="status" aria-label="Loading dashboard figures">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="card card-pad space-y-3">
              <div className="flex items-start justify-between gap-3">
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-9 w-9 rounded-xl" />
              </div>
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-3 w-40" />
            </div>
          ))}
        </div>
      ) : summaryQuery.error || !summary ? (
        <div className="alert-error flex items-center justify-between gap-3" role="alert">
          <span>{errorMessage(summaryQuery.error, "Could not load dashboard figures")}</span>
          <button onClick={() => void summaryQuery.refetch()} className="btn-secondary btn-sm flex-shrink-0">
            Retry
          </button>
        </div>
      ) : (
        <>
          <section aria-labelledby="dashboard-overview" className="space-y-4">
            <h2 id="dashboard-overview" className="section-title">Overview</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {metricsFor(summary).map((m, i) => (
                <MetricCard key={m.label} metric={m} delay={i * 50} />
              ))}
            </div>
            <p className="text-xs text-on-surface-variant">
              Figures are counted from stored records at {formatDateTime(summary.generated_at)}.
            </p>
          </section>

          <div className="grid lg:grid-cols-3 gap-6">
            {!isModerator && (
              <section className="lg:col-span-2 card card-pad min-w-0">
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="min-w-0">
                    <h2 className="section-title">Recent offers</h2>
                    <p className="text-xs text-on-surface-variant mt-0.5">
                      Status is recomputed from the signed record on every load
                    </p>
                  </div>
                  <Link to="/app/offers" className="btn-ghost btn-sm flex-shrink-0">
                    View all <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
                {offersQuery.isLoading ? (
                  <div className="space-y-3" role="status" aria-label="Loading offers">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-14 w-full" />
                    ))}
                  </div>
                ) : offersQuery.error ? (
                  <p className="alert-error" role="alert">{errorMessage(offersQuery.error, "Could not load offers")}</p>
                ) : offers.length === 0 ? (
                  <EmptyState
                    icon={FileText}
                    title="No offers yet."
                    description={
                      user.role === "CANDIDATE"
                        ? "Verify an offer PDF to check it against its signed record."
                        : "Offers your organization issues will appear here."
                    }
                    action={
                      <Link to={user.role === "CANDIDATE" ? "/app/verify" : "/app/issue"} className="btn-primary btn-sm">
                        {user.role === "CANDIDATE" ? "Verify an offer PDF" : "Issue your first signed offer"}
                      </Link>
                    }
                  />
                ) : (
                  <ul className="divide-y divide-outline-variant/40">
                    {offers.slice(0, 5).map((offer) => (
                      <li
                        key={offer.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-surface-container-low text-on-surface-variant flex items-center justify-center flex-shrink-0">
                            <FileText className="w-4 h-4" aria-hidden />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-navy truncate">{offer.role_title}</p>
                            <p className="text-xs text-on-surface-variant truncate">
                              {offer.organization_name} • <span className="font-mono">{offer.offer_reference}</span>
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between sm:justify-end gap-3 flex-shrink-0 pl-12 sm:pl-0">
                          <div className="sm:text-right">
                            <p className="text-sm font-bold text-navy tabular-nums">
                              {formatMoney(offer.fixed_ctc, offer.currency)}
                            </p>
                            <p className="text-[11px] text-on-surface-variant">Fixed CTC</p>
                          </div>
                          <StatusBadge status={offer.verification_verdict} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section className={`card card-pad min-w-0 ${isModerator ? "lg:col-span-3" : ""}`}>
              <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="section-title flex items-center gap-2">
                  <History className="w-4 h-4 text-indigo" aria-hidden /> Recent activity
                </h2>
                <Link to="/app/activity" className="btn-ghost btn-sm flex-shrink-0">All events</Link>
              </div>
              {summary.recent_activity.length === 0 ? (
                <EmptyState icon={History} title="No activity recorded yet." />
              ) : (
                <ol>
                  {summary.recent_activity.map((e, i) => {
                    const last = i === summary.recent_activity.length - 1;
                    return (
                      <li key={e.id} className="relative flex gap-3">
                        <div className="flex flex-col items-center flex-shrink-0 w-2.5" aria-hidden>
                          <span className="mt-1.5 w-2.5 h-2.5 rounded-full bg-indigo ring-4 ring-lavender flex-shrink-0" />
                          {!last && <span className="flex-1 w-px bg-outline-variant/70 mt-1" />}
                        </div>
                        <div className={`min-w-0 ${last ? "" : "pb-4"}`}>
                          <p className="text-[13px] font-semibold text-navy break-words">
                            {e.action.replace(/_/g, " ")}
                          </p>
                          <p className="text-[11px] text-on-surface-variant break-words">
                            {isModerator && e.actor_email ? `${e.actor_email} • ` : ""}
                            {formatDateTime(e.timestamp)}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
