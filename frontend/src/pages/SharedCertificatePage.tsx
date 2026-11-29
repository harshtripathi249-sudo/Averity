import { useEffect, useRef, useState } from "react";
import { useParams, Link, useLocation } from "react-router-dom";
import { ShieldCheck, ShieldAlert, Lock, ArrowLeft } from "lucide-react";
import { ApiError, apiRequest, errorMessage } from "../services/api";
import { SharedCertificate } from "../types/api";
import { formatDateTime, formatMoney, StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { ProgressBar, Skeleton } from "../components/ui";

const FIELD_LABELS: Record<string, string> = {
  employer_name: "Employer",
  company_domain: "Employer domain",
  role_title: "Job title",
  department: "Department",
  employment_type: "Employment type",
  location: "Location",
  fixed_ctc: "Fixed CTC",
  variable_ctc: "Variable pay",
  bonus: "Joining bonus",
  esop_details: "ESOP details",
  joining_date: "Joining date",
  offer_expires_at: "Offer valid until",
  offer_status: "Offer status",
  issuer_verification_status: "Issuer verification status",
};

const STATUS_NOTE: Record<string, string> = {
  VERIFIED: "The values below come from an offer record with a valid Ed25519 signature from a verified organization.",
  REVOKED: "The issuer has revoked this offer or its signing key. Do not rely on these values.",
  EXPIRED: "The offer record is authentic, but the offer's validity period has ended.",
  UNVERIFIED: "The offer record could not be validated. Do not rely on these values.",
};

export function SharedCertificatePage() {
  const params = useParams();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  // Fragment first (never sent to any server); path segment only for links made before the change.
  const [token] = useState(() => decodeURIComponent(location.hash.replace(/^#/, "")) || params.token || "");
  const [data, setData] = useState<SharedCertificate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requested = useRef(false);

  useEffect(() => {
    // Take the token out of the address bar and history once it has been read.
    if (token && (location.hash || params.token)) {
      window.history.replaceState(null, "", "/share");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Each successful call consumes one view. The ref makes sure the request is sent exactly once
    // per page load, including under React StrictMode's double-invoked effects, and never retried.
    if (!user || !token || requested.current) return;
    requested.current = true;
    setLoading(true);
    apiRequest<SharedCertificate>("/api/v1/consent/share/access", {
      method: "POST",
      body: JSON.stringify({ token }),
    })
      .then(setData)
      .catch((err) =>
        setError(
          err instanceof ApiError && err.status === 422 ? "This sharing link is not valid." : errorMessage(err, "Access denied")
        )
      )
      .finally(() => setLoading(false));
  }, [user, token]);

  if (authLoading) {
    return (
      <div className="page-enter min-h-screen bg-surface bg-grid flex items-center justify-center text-sm text-on-surface-variant">
        Loading...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="page-enter min-h-screen bg-surface bg-grid flex items-center justify-center p-4">
        <div className="card shadow-lift max-w-md w-full p-8 text-center space-y-4 animate-scale-in">
          <div className="w-14 h-14 rounded-2xl bg-lavender text-indigo flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-bold text-navy">Sign in to view this certificate</h1>
          <p className="text-sm text-on-surface-variant">
            The candidate shared this certificate with one specific email address. Sign in with that account, then
            open the link again.
          </p>
          <Link to="/login" state={{ from: `/share#${encodeURIComponent(token)}` }} className="btn-primary">
            Sign In
          </Link>
        </div>
      </div>
    );
  }

  const currency = (data?.disclosed_data.currency as string) || "INR";
  const status = data?.verification.status ?? "UNVERIFIED";
  const verified = status === "VERIFIED";

  return (
    <div className="page-enter min-h-screen bg-surface bg-grid px-4 py-8 sm:p-10 flex flex-col items-center justify-center">
      <div className="w-full max-w-2xl space-y-4">
        <Link to="/app/dashboard" className="inline-flex items-center gap-1.5 text-xs font-medium text-on-surface-variant hover:text-navy">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Console
        </Link>

        <div className="card shadow-lift relative overflow-hidden animate-fade-up">
          {data && (
            // Deterrent only: the watermark names the recipient but cannot stop screenshots or copying.
            <div aria-hidden className="pointer-events-none select-none absolute inset-0 flex flex-wrap content-center justify-center gap-x-10 gap-y-12 opacity-[0.06] -rotate-12 text-sm font-bold">
              {Array.from({ length: 18 }).map((_, i) => (
                <span key={i}>{data.recipient_email}</span>
              ))}
            </div>
          )}

          <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 sm:p-8 border-b border-outline-variant/40">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-navy flex items-center justify-center flex-shrink-0">
                <ShieldCheck className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <p className="eyebrow">Averity compensation certificate</p>
                <h1 className="font-display text-lg sm:text-xl font-bold text-navy break-words">
                  {data ? `Shared by ${data.candidate_name}` : "Candidate-authorized disclosure"}
                </h1>
              </div>
            </div>
            {data && (
              <div className="flex-shrink-0">
                <StatusBadge status={status} />
              </div>
            )}
          </div>

          <div className="relative p-6 sm:p-8">
            {!token ? (
              <div className="alert-error">
                This link is incomplete. Ask the candidate to send the full sharing link again.
              </div>
            ) : loading ? (
              <div className="space-y-4 py-2">
                <ProgressBar label="Checking the link and your identity..." />
                <div className="grid sm:grid-cols-2 gap-3">
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-20 w-full" />
                </div>
              </div>
            ) : error || !data ? (
              <div role="alert" className="alert-error">
                {error || "Certificate unavailable"}
              </div>
            ) : (
              <div className="space-y-6">
                <div
                  className={`flex items-start gap-3 rounded-xl p-4 text-sm ${
                    verified ? "bg-mint text-emerald-700" : "bg-coral text-coral-800"
                  }`}
                >
                  {verified ? (
                    <ShieldCheck className="w-5 h-5 flex-shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-5 h-5 flex-shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold">{STATUS_NOTE[status]}</p>
                    <p className="mt-1 text-xs">
                      Signature valid: {data.verification.signature_valid ? "yes" : "no"} • Issuer verified:{" "}
                      {data.verification.issuer_verified ? "yes" : "no"} • Checked {formatDateTime(data.verification.checked_at)}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="eyebrow mb-3">Disclosed fields</p>
                  <div className="grid sm:grid-cols-2 gap-3">
                    {Object.entries(data.disclosed_data).map(([key, val]) => {
                      if (key === "currency") return null;
                      const formatted =
                        key.includes("ctc") || key === "bonus"
                          ? formatMoney(val, currency)
                          : key === "offer_expires_at"
                            ? formatDateTime(val as string | null)
                            : String(val ?? "Not specified");
                      return (
                        <div key={key} className="rounded-xl border border-outline-variant/40 bg-surface-container-low/70 p-4 min-w-0">
                          <p className="text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                            {FIELD_LABELS[key] || key.replace(/_/g, " ")}
                          </p>
                          <p className="font-display text-xl font-bold text-navy tabular-nums mt-1.5 break-words">{formatted}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-outline-variant/40 pt-5 text-xs text-on-surface-variant space-y-1.5">
                  <p>
                    <strong className="text-navy">Shared with:</strong> {data.recipient_email}
                    {data.recipient_org_name ? ` (${data.recipient_org_name})` : ""}
                  </p>
                  {data.purpose && (
                    <p>
                      <strong className="text-navy">Purpose:</strong> {data.purpose}
                    </p>
                  )}
                  <p>
                    <strong className="text-navy">Views used:</strong> {data.successful_views} of {data.max_views} •{" "}
                    <strong className="text-navy">Link expires:</strong> {formatDateTime(data.expires_at)} •{" "}
                    <strong className="text-navy">Consent terms:</strong> v{data.consent_version}
                  </p>
                  <p className="pt-1.5 leading-relaxed">
                    Only the fields above were released by the candidate. Everything else in the offer, including any
                    field not listed here, was never sent to this browser.
                    {data.is_owner_preview && " This is your own preview and does not use up a view."}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
