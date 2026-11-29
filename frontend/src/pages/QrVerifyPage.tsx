import type { ReactNode } from "react";
import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, ArrowLeft, Building2, AlertTriangle, Upload } from "lucide-react";
import { apiRequest, errorMessage } from "../services/api";
import { formatDateTime, StatusBadge } from "../components/StatusBadge";
import { Skeleton } from "../components/ui";

interface QrResponse {
  offer_reference: string;
  registry_status: string;
  status_reason: string;
  issuer_name: string;
  issuer_domain?: string | null;
  issuer_verification_status: string;
  offer_status: string;
  is_expired: boolean;
  signing_key_id?: string | null;
  signing_key_status: string;
  signature_valid: boolean;
  file_sha256_prefix: string;
  issued_at?: string | null;
  expires_at?: string | null;
  notice: string;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-outline-variant/50 bg-white p-3.5 min-w-0">
      <p className="text-xs text-on-surface-variant">{label}</p>
      <div className="mt-1.5 text-sm font-semibold text-navy break-words">{children}</div>
    </div>
  );
}

export function QrVerifyPage() {
  const { offerReference } = useParams();

  const { data, isLoading, error } = useQuery({
    queryKey: ["qr-verify", offerReference],
    queryFn: () => apiRequest<QrResponse>(`/api/v1/verification/qr/${encodeURIComponent(offerReference || "")}`),
    enabled: !!offerReference,
  });

  return (
    <div className="page-enter min-h-screen bg-surface bg-grid px-4 py-8 sm:p-10 flex flex-col items-center justify-center">
      <div className="w-full max-w-xl space-y-4">
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-medium text-on-surface-variant hover:text-navy">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Averity
        </Link>

        <div className="card shadow-lift overflow-hidden animate-fade-up">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 sm:p-7 border-b border-outline-variant/40">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-navy flex items-center justify-center flex-shrink-0">
                <ShieldCheck className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <p className="eyebrow">Public registry</p>
                <h1 className="font-display text-lg font-bold text-navy">Offer registry check</h1>
                <p className="text-xs font-mono text-on-surface-variant break-all">{offerReference}</p>
              </div>
            </div>
            {data && (
              <div className="flex-shrink-0 sm:scale-110 sm:origin-right">
                <StatusBadge status={data.registry_status} />
              </div>
            )}
          </div>

          <div className="p-6 sm:p-7">
            {isLoading ? (
              <div className="space-y-3" role="status" aria-label="Looking up the registry">
                <p className="text-sm text-on-surface-variant">Looking up the registry...</p>
                <Skeleton className="h-16 w-full" />
                <div className="grid grid-cols-2 gap-3">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              </div>
            ) : error || !data ? (
              <div role="alert" className="alert-error block space-y-1">
                <p className="font-semibold">{errorMessage(error, "Offer reference not found")}</p>
                <p className="text-xs">
                  No offer with this reference was issued through Averity. That alone does not make a document fake,
                  but it cannot be verified here.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <p className="text-sm text-navy leading-relaxed">{data.status_reason}</p>

                <div className="panel-muted flex items-center justify-between gap-3 p-4 rounded-xl bg-surface-container-low">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-on-surface-variant">Issuing organization</p>
                      <p className="text-sm font-bold text-navy truncate">{data.issuer_name}</p>
                      {data.issuer_domain && <p className="text-xs font-mono text-on-surface-variant break-all">{data.issuer_domain}</p>}
                    </div>
                  </div>
                  <StatusBadge status={data.issuer_verification_status} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Fact label="Ed25519 signature on the record">
                    <span className={data.signature_valid ? "text-emerald-700" : "text-coral-800"}>
                      {data.signature_valid ? "Valid" : "Not valid"}
                    </span>
                  </Fact>
                  <Fact label="Offer lifecycle">
                    <StatusBadge status={data.is_expired && data.offer_status === "ACTIVE" ? "EXPIRED" : data.offer_status} />
                  </Fact>
                  <Fact label={`Signing key (${data.signing_key_status})`}>
                    <span className="font-mono text-xs font-medium break-all">{data.signing_key_id || "N/A"}</span>
                  </Fact>
                  <Fact label="Registered SHA-256 begins">
                    <span className="font-mono text-xs font-medium">{data.file_sha256_prefix}…</span>
                  </Fact>
                  <Fact label="Issued">{formatDateTime(data.issued_at)}</Fact>
                  <Fact label="Valid until">{formatDateTime(data.expires_at)}</Fact>
                </div>

                <div className="rounded-xl border border-amber/60 bg-amber-100 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-800 flex-shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs text-amber-800">
                      <p className="font-semibold text-sm">This page does not check the PDF you are holding.</p>
                      <p>{data.notice}</p>
                    </div>
                  </div>
                  <Link to="/app/verify" className="btn-secondary btn-sm">
                    <Upload className="w-3.5 h-3.5" /> Upload the PDF to verify it
                  </Link>
                </div>
                <p className="text-xs text-on-surface-variant">
                  Candidate identity and compensation are never shown on this public page.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
