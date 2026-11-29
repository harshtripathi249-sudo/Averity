import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Download, Search, Ban, Share2, QrCode, X, Eye, FileSearch, Inbox, ShieldCheck, Plus } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest, downloadOfferPdf, errorMessage } from "../services/api";
import { Offer, OfferDetail } from "../types/api";
import { formatDateTime, formatMoney, StatusBadge } from "../components/StatusBadge";
import { ConfirmModal } from "../components/ConfirmModal";
import { EmptyState, PageHeader, Skeleton, SkeletonRows, useToast } from "../components/ui";

const FILTERS = ["ALL", "VERIFIED", "UNVERIFIED", "REVOKED", "EXPIRED", "ACTIVE", "ACCEPTED", "DECLINED"];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2.5 text-sm">
      <dt className="text-on-surface-variant flex-shrink-0">{label}</dt>
      <dd className="font-medium text-navy text-right break-all">{children}</dd>
    </div>
  );
}

function OfferDetailPanel({ offerId, onClose }: { offerId: string; onClose: () => void }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);

  const { data: offer, isLoading, error: loadError } = useQuery({
    queryKey: ["offer", offerId],
    queryFn: () => apiRequest<OfferDetail>(`/api/v1/offers/${offerId}`),
  });

  const respond = useMutation({
    mutationFn: (decision: string) =>
      apiRequest(`/api/v1/offers/${offerId}/respond`, { method: "POST", body: JSON.stringify({ decision }) }),
    onSuccess: () => {
      setError(null);
      toast("Your response has been recorded.", "success");
      void queryClient.invalidateQueries({ queryKey: ["offer", offerId] });
      void queryClient.invalidateQueries({ queryKey: ["offers"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    },
    onError: (err) => {
      const msg = errorMessage(err, "Could not record your response");
      setError(msg);
      toast(msg, "error");
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isCandidate = user?.role === "CANDIDATE";
  const yes = (ok: boolean) => (ok ? "Yes" : "No");

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-navy/40 backdrop-blur-sm animate-fade-in" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Offer details"
        className="w-full max-w-lg h-full bg-white shadow-lift overflow-y-auto animate-slide-in-right flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-outline-variant/40 px-5 sm:px-6 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono text-on-surface-variant truncate">{offer?.offer_reference ?? "Offer"}</p>
            <h2 className="font-display text-lg font-bold text-navy truncate">{offer?.role_title ?? "Loading..."}</h2>
            {offer && <p className="text-sm text-on-surface-variant truncate">{offer.organization_name}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="btn-ghost btn-sm flex-shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 sm:px-6 py-5 space-y-6 flex-1">
          {isLoading && (
            <div className="space-y-3" role="status" aria-label="Loading offer">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          )}
          {loadError && (
            <p role="alert" className="alert-error">
              {errorMessage(loadError, "Could not load this offer")}
            </p>
          )}
          {error && <p role="alert" className="alert-error">{error}</p>}

          {offer && (
            <>
              <div className="panel-muted p-4 space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <StatusBadge status={offer.verification_verdict} />
                  <span className="text-xs text-on-surface-variant">Lifecycle:</span>
                  <StatusBadge status={offer.offer_status} />
                </div>
                <p className="text-sm text-navy leading-relaxed">{offer.verification_reason}</p>
                {offer.revocation_reason && (
                  <p className="text-sm text-coral-800">
                    Revoked {formatDateTime(offer.revoked_at)}: {offer.revocation_reason}
                  </p>
                )}
              </div>

              <section>
                <h3 className="section-title mb-1">Compensation</h3>
                <dl className="divide-y divide-outline-variant/40">
                  <Row label="Fixed CTC">{formatMoney(offer.fixed_ctc, offer.currency)}</Row>
                  <Row label="Variable pay">{formatMoney(offer.variable_ctc, offer.currency)}</Row>
                  <Row label="Joining bonus">{formatMoney(offer.bonus, offer.currency)}</Row>
                  {offer.esop_details && <Row label="ESOP">{offer.esop_details}</Row>}
                </dl>
              </section>

              <section>
                <h3 className="section-title mb-1">Position</h3>
                <dl className="divide-y divide-outline-variant/40">
                  <Row label="Candidate">{offer.candidate_name} ({offer.candidate_email})</Row>
                  <Row label="Department">{offer.department || "—"}</Row>
                  <Row label="Employment type">{offer.employment_type || "—"}</Row>
                  <Row label="Location">{offer.location || "—"}</Row>
                  <Row label="Joining date">{offer.joining_date || "—"}</Row>
                  <Row label="Issued">{formatDateTime(offer.issued_at)}</Row>
                  <Row label="Valid until">{formatDateTime(offer.expires_at)}</Row>
                  {offer.additional_terms && <Row label="Additional terms">{offer.additional_terms}</Row>}
                </dl>
              </section>

              <section>
                <h3 className="section-title mb-1">Cryptographic record</h3>
                {offer.has_signature ? (
                  <dl className="divide-y divide-outline-variant/40">
                    <Row label="Ed25519 signature valid">{yes(offer.registry_checks.signature_valid)}</Row>
                    <Row label="Record matches signed payload">{yes(offer.registry_checks.record_consistent)}</Row>
                    <Row label="Signing key">{offer.signing_key_id} ({offer.registry_checks.signing_key_status})</Row>
                    <Row label="Issuer status">{offer.registry_checks.issuer_verification_status}</Row>
                    <Row label="SHA-256 of PDF"><span className="font-mono text-xs">{offer.file_sha256}</span></Row>
                  </dl>
                ) : (
                  <p className="alert-warn mt-2">
                    This is a document you uploaded. No issuer signed it, so it is UNVERIFIED and its details cannot be
                    shared as a certificate. Any amount shown was read from the PDF text and is not confirmed.
                  </p>
                )}
              </section>

              <div className="flex flex-wrap gap-2">
                {offer.has_pdf && (
                  <button
                    onClick={() =>
                      downloadOfferPdf(offer.id, offer.offer_reference).catch((e) => {
                        const msg = errorMessage(e, "Download failed");
                        setError(msg);
                        toast(msg, "error");
                      })
                    }
                    className="btn-secondary btn-sm"
                  >
                    <Download className="w-4 h-4" /> Download PDF
                  </button>
                )}
                {offer.has_signature && (
                  <Link to={`/verify/${offer.offer_reference}`} className="btn-secondary btn-sm">
                    <QrCode className="w-4 h-4" /> QR registry check
                  </Link>
                )}
                {isCandidate && offer.can_share && (
                  <Link to={`/app/consent?offer=${offer.id}`} className="btn-primary btn-sm">
                    <Share2 className="w-4 h-4" /> Share selected details
                  </Link>
                )}
              </div>

              {isCandidate && offer.has_signature && offer.offer_status === "ACTIVE" && !offer.is_expired && (
                <div className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-sm text-on-surface-variant">Record your decision on this offer.</p>
                  <div className="flex gap-2">
                    <button disabled={respond.isPending} onClick={() => respond.mutate("ACCEPTED")} className="btn-primary btn-sm disabled:opacity-50">Accept</button>
                    <button disabled={respond.isPending} onClick={() => respond.mutate("DECLINED")} className="btn-secondary btn-sm disabled:opacity-50">Decline</button>
                  </div>
                </div>
              )}

              {offer.shares && (
                <section>
                  <h3 className="section-title mb-2">Sharing activity</h3>
                  {offer.shares.length === 0 ? (
                    <p className="text-sm text-on-surface-variant">You have not shared this offer with anyone.</p>
                  ) : (
                    <ul className="space-y-2">
                      {offer.shares.map((s) => (
                        <li key={s.id} className="panel-muted p-3 text-sm space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-navy truncate">{s.recipient_email}</span>
                            <StatusBadge status={s.status} />
                          </div>
                          <p className="text-xs text-on-surface-variant">Fields: {s.allowed_fields.join(", ")}</p>
                          <p className="font-mono text-[11px] text-on-surface-variant">
                            Viewed {s.successful_views}/{s.max_views} • created {formatDateTime(s.created_at)} • expires {formatDateTime(s.expires_at)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Link to="/app/consent" className="text-sm text-indigo-700 font-semibold underline mt-3 inline-block">Manage or revoke shares</Link>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function OfferActions({
  offer,
  isCandidate,
  canRevoke,
  onDetails,
  onDownload,
  onRevoke,
}: {
  offer: Offer;
  isCandidate: boolean;
  canRevoke: boolean;
  onDetails: () => void;
  onDownload: () => void;
  onRevoke: () => void;
}) {
  return (
    <>
      <button onClick={onDetails} className="btn-secondary btn-sm" aria-label={`View details of ${offer.offer_reference}`}>
        <Eye className="w-3.5 h-3.5" /> Details
      </button>
      {offer.has_pdf && (
        <button onClick={onDownload} className="btn-ghost btn-sm" title="Download the PDF" aria-label={`Download PDF of ${offer.offer_reference}`}>
          <Download className="w-3.5 h-3.5" /> PDF
        </button>
      )}
      {offer.has_signature && (
        <Link to={`/verify/${offer.offer_reference}`} className="btn-ghost btn-sm" title="QR registry check" aria-label={`QR registry check for ${offer.offer_reference}`}>
          <QrCode className="w-3.5 h-3.5" /> QR
        </Link>
      )}
      {isCandidate && offer.can_share && (
        <Link to={`/app/consent?offer=${offer.id}`} className="btn-primary btn-sm" aria-label={`Share selected details of ${offer.offer_reference}`}>
          <Share2 className="w-3.5 h-3.5" /> Share
        </Link>
      )}
      {canRevoke && offer.offer_status !== "REVOKED" && (
        <button onClick={onRevoke} className="btn-danger btn-sm" aria-label={`Revoke ${offer.offer_reference}`}>
          <Ban className="w-3.5 h-3.5" /> Revoke
        </button>
      )}
    </>
  );
}

export function OffersPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState(searchParams.get("q") || "");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [revokeTarget, setRevokeTarget] = useState<Offer | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => setSearch(searchParams.get("q") || ""), [searchParams]);

  const { data: offers = [], isLoading, error, refetch } = useQuery({
    queryKey: ["offers"],
    queryFn: () => apiRequest<Offer[]>("/api/v1/offers"),
    enabled: !!user,
  });

  const revokeMutation = useMutation({
    mutationFn: (offerId: string) =>
      apiRequest(`/api/v1/offers/${offerId}/revoke`, {
        method: "POST",
        body: JSON.stringify({ reason: revokeReason.trim() || "Revoked by issuing organization" }),
      }),
    onSuccess: () => {
      setRevokeTarget(null);
      setRevokeReason("");
      setActionError(null);
      setActionMsg("Offer revoked. The revocation is recorded in the audit log and applies to every future verification.");
      toast("Offer revoked.", "success");
      void queryClient.invalidateQueries({ queryKey: ["offers"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
    },
    onError: (err) => {
      const msg = errorMessage(err, "Could not revoke the offer");
      setRevokeTarget(null);
      setActionMsg(null);
      setActionError(msg);
      toast(msg, "error");
    },
  });

  const isCandidate = user?.role === "CANDIDATE";
  const canRevoke = !isCandidate && !!user?.can_sign_offers;
  const term = search.trim().toLowerCase();
  const filtered = offers.filter((o) => {
    const matchesSearch =
      !term ||
      [o.role_title, o.organization_name, o.offer_reference, o.candidate_name].some((v) => v.toLowerCase().includes(term));
    const matchesStatus = statusFilter === "ALL" || o.verification_verdict === statusFilter || o.offer_status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const download = (offer: Offer) =>
    downloadOfferPdf(offer.id, offer.offer_reference).catch((e) => {
      const msg = errorMessage(e, "Download failed");
      setActionError(msg);
      toast(msg, "error");
    });

  const actionLink = (
    <Link to={isCandidate ? "/app/verify" : "/app/issue"} className="btn-primary">
      {isCandidate ? <FileSearch className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
      {isCandidate ? "Verify a PDF" : "Issue Signed Offer"}
    </Link>
  );

  const actionsFor = (offer: Offer) => (
    <OfferActions
      offer={offer}
      isCandidate={isCandidate}
      canRevoke={canRevoke}
      onDetails={() => setDetailId(offer.id)}
      onDownload={() => void download(offer)}
      onRevoke={() => setRevokeTarget(offer)}
    />
  );

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        eyebrow={isCandidate ? "OFFER VAULT" : "ISSUED OFFERS"}
        title={isCandidate ? "My Offer Vault" : "Issued Offers"}
        subtitle={
          isCandidate
            ? "Offers issued to your email address, plus documents you chose to keep."
            : "Offers signed by your organization. Other organizations' offers are never visible here."
        }
        actions={actionLink}
      />

      {actionMsg && <div role="status" className="alert-success">{actionMsg}</div>}
      {actionError && <div role="alert" className="alert-error">{actionError}</div>}
      {error && (
        <div role="alert" className="alert-error flex items-center justify-between gap-3">
          <span>{errorMessage(error, "Failed to load offers")}</span>
          <button onClick={() => void refetch()} className="underline font-semibold flex-shrink-0">Retry</button>
        </div>
      )}

      <div className="card p-4 flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
        <div className="relative flex-1 lg:max-w-md">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" aria-hidden />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search role, company, candidate or reference"
            aria-label="Search offers"
            className="input pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
          {FILTERS.map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              aria-pressed={statusFilter === st}
              className={statusFilter === st ? "chip chip-active" : "chip"}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="card">
          <SkeletonRows rows={5} />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          {offers.length === 0 ? (
            <EmptyState
              icon={isCandidate ? Inbox : ShieldCheck}
              title="No offers yet"
              description={
                isCandidate
                  ? "No offers have been issued to your email address yet."
                  : "Your organization has not issued any offers yet."
              }
              action={actionLink}
            />
          ) : (
            <EmptyState
              icon={Search}
              title="No matches"
              description="No offers match this search or filter."
              action={
                <button
                  className="btn-secondary"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("ALL");
                  }}
                >
                  Clear search and filters
                </button>
              }
            />
          )}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="table-wrap hidden md:block">
            <table className="table">
              <thead>
                <tr>
                  <th>Role &amp; organization</th>
                  <th>Reference</th>
                  <th>Fixed CTC</th>
                  <th>Verification</th>
                  <th>Lifecycle</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((offer) => (
                  <tr key={offer.id}>
                    <td>
                      <p className="font-semibold text-navy">{offer.role_title}</p>
                      <p className="text-xs text-on-surface-variant">
                        {offer.organization_name}
                        {!isCandidate ? ` • ${offer.candidate_name}` : ""}
                      </p>
                    </td>
                    <td className="font-mono text-xs text-on-surface-variant whitespace-nowrap">{offer.offer_reference}</td>
                    <td className="font-bold tabular-nums text-navy whitespace-nowrap">
                      {offer.has_signature ? formatMoney(offer.fixed_ctc, offer.currency) : <span className="font-normal text-on-surface-variant">Unconfirmed</span>}
                    </td>
                    <td>
                      <StatusBadge status={offer.verification_verdict} />
                      {offer.verification_reason && (
                        <p className="text-xs text-on-surface-variant mt-1 max-w-[16rem] truncate" title={offer.verification_reason}>
                          {offer.verification_reason}
                        </p>
                      )}
                    </td>
                    <td><StatusBadge status={offer.offer_status} /></td>
                    <td>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">{actionsFor(offer)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="md:hidden space-y-3">
            {filtered.map((offer) => (
              <li key={offer.id} className="card p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-display font-bold text-navy">{offer.role_title}</p>
                    <p className="text-xs text-on-surface-variant">
                      {offer.organization_name}
                      {!isCandidate ? ` • ${offer.candidate_name}` : ""}
                    </p>
                    <p className="font-mono text-[11px] text-on-surface-variant mt-1 break-all">{offer.offer_reference}</p>
                  </div>
                  <p className="font-bold tabular-nums text-navy text-sm flex-shrink-0">
                    {offer.has_signature ? formatMoney(offer.fixed_ctc, offer.currency) : <span className="font-normal text-on-surface-variant">Unconfirmed</span>}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={offer.verification_verdict} />
                  <span className="text-xs text-on-surface-variant">Lifecycle:</span>
                  <StatusBadge status={offer.offer_status} />
                </div>
                {offer.verification_reason && (
                  <p className="text-xs text-on-surface-variant line-clamp-2">{offer.verification_reason}</p>
                )}
                <div className="flex flex-wrap gap-1.5 pt-3 border-t border-outline-variant/40">{actionsFor(offer)}</div>
              </li>
            ))}
          </ul>
        </>
      )}

      {detailId && <OfferDetailPanel offerId={detailId} onClose={() => setDetailId(null)} />}

      <ConfirmModal
        open={!!revokeTarget}
        title="Revoke signed offer"
        description={`Revoke offer ${revokeTarget?.offer_reference} for ${revokeTarget?.candidate_name}? This cannot be undone: every future verification will report REVOKED.`}
        confirmLabel="Revoke Offer"
        loading={revokeMutation.isPending}
        onConfirm={() => revokeTarget && revokeMutation.mutate(revokeTarget.id)}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
