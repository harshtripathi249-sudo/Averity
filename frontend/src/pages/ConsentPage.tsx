import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Share2, Copy, Ban, CheckCircle2, Send, ChevronDown, Eye, EyeOff, Inbox, Link2, Search } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { apiRequest, errorMessage } from "../services/api";
import { ConsentHistoryItem, ConsentRequestItem, Offer, ShareGrantResult } from "../types/api";
import { formatDateTime, StatusBadge } from "../components/StatusBadge";
import { ConfirmModal } from "../components/ConfirmModal";
import { EmptyState, PageHeader, ProgressBar, SkeletonRows, useToast } from "../components/ui";

// Keys must match the backend's allow-list; unknown keys are rejected by the API.
const DISCLOSURE_FIELDS = [
  { key: "role_title", label: "Job title" },
  { key: "fixed_ctc", label: "Fixed CTC" },
  { key: "variable_ctc", label: "Variable pay" },
  { key: "bonus", label: "Joining bonus" },
  { key: "joining_date", label: "Joining date" },
  { key: "offer_status", label: "Offer status" },
  { key: "employer_name", label: "Employer identity" },
  { key: "issuer_verification_status", label: "Issuer verification status" },
  { key: "location", label: "Location" },
  { key: "esop_details", label: "ESOP details" },
];
const FIELD_LABEL = Object.fromEntries(DISCLOSURE_FIELDS.map((f) => [f.key, f.label]));
const EXPIRY_OPTIONS = [
  { hours: 1, label: "1 hour" },
  { hours: 24, label: "24 hours" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days" },
];

const labelFields = (fields: string[]) => fields.map((f) => FIELD_LABEL[f] || f).join(", ");

function SubStep({ number, title, hint, children }: { number: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 sm:gap-4">
      <span className="w-7 h-7 rounded-full bg-lavender text-indigo-700 font-display font-bold text-xs flex items-center justify-center flex-shrink-0 mt-0.5">
        {number}
      </span>
      <div className="flex-1 min-w-0 space-y-3">
        <div>
          <p className="text-sm font-semibold text-navy">{title}</p>
          {hint && <p className="text-xs text-on-surface-variant mt-0.5">{hint}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

function PreviewPanel({ allowedFields, title, note }: { allowedFields: string[]; title: string; note: string }) {
  const visible = DISCLOSURE_FIELDS.filter((f) => allowedFields.includes(f.key));
  const hidden = DISCLOSURE_FIELDS.filter((f) => !allowedFields.includes(f.key));
  return (
    <div className="card card-pad space-y-4" aria-live="polite">
      <div>
        <h2 className="section-title">{title}</h2>
        <p className="text-xs text-on-surface-variant mt-1">{note}</p>
      </div>
      <div>
        <p className="eyebrow mb-2">Visible ({visible.length})</p>
        {visible.length === 0 ? (
          <p className="text-xs text-on-surface-variant">Nothing selected yet.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {visible.map((f) => (
              <li key={f.key} className="inline-flex items-center gap-1.5 rounded-full bg-mint text-emerald-700 text-xs font-semibold px-2.5 py-1">
                <Eye className="w-3.5 h-3.5" /> {f.label}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="eyebrow mb-2">Hidden ({hidden.length})</p>
        {hidden.length === 0 ? (
          <p className="text-xs text-on-surface-variant">Every listed field is selected.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {hidden.map((f) => (
              <li key={f.key} className="inline-flex items-center gap-1.5 rounded-full bg-surface-container-low text-on-surface-variant text-xs font-medium px-2.5 py-1">
                <EyeOff className="w-3.5 h-3.5" /> {f.label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ConsentPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const isCandidate = user?.role === "CANDIDATE";

  const [selectedOfferId, setSelectedOfferId] = useState(searchParams.get("offer") || "");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [recipientOrg, setRecipientOrg] = useState("");
  const [purpose, setPurpose] = useState("Competing offer verification");
  const [allowedFields, setAllowedFields] = useState<string[]>(["fixed_ctc", "offer_status"]);
  const [expiryHours, setExpiryHours] = useState(24);
  const [maxViews, setMaxViews] = useState("3");
  const [generated, setGenerated] = useState<ShareGrantResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ConsentHistoryItem | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [hrCandidateEmail, setHrCandidateEmail] = useState("");
  const [hrPurpose, setHrPurpose] = useState("Competing offer compensation verification");
  const [checkEmail, setCheckEmail] = useState("");
  const [checkResult, setCheckResult] = useState<{
    consented: boolean;
    holds_other_offer: boolean | null;
    active_share_count: number;
    message: string;
    shared_offers?: Array<{ consent_token_id: string; allowed_fields: string[]; disclosed_data: Record<string, unknown>; views_remaining: number }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const offersQuery = useQuery({
    queryKey: ["offers"],
    queryFn: () => apiRequest<Offer[]>("/api/v1/offers"),
    enabled: isCandidate,
  });
  const requestsQuery = useQuery({
    queryKey: ["consent-requests"],
    queryFn: () => apiRequest<ConsentRequestItem[]>("/api/v1/consent/requests"),
  });
  const historyQuery = useQuery({
    queryKey: ["consent-history"],
    queryFn: () => apiRequest<ConsentHistoryItem[]>("/api/v1/consent/history"),
  });

  const shareable = (offersQuery.data ?? []).filter((o) => o.can_share);
  const requests = requestsQuery.data ?? [];
  const history = historyQuery.data ?? [];
  const offerId = shareable.some((o) => o.id === selectedOfferId) ? selectedOfferId : shareable[0]?.id || "";

  useEffect(() => setCopied(false), [generated]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["consent-requests"] });
    void queryClient.invalidateQueries({ queryKey: ["consent-history"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard-summary"] });
  };
  const onGranted = (data: ShareGrantResult) => {
    setError(null);
    setNotice(null);
    setGenerated(data);
    toast("Sharing link created. Copy it now.");
    refresh();
  };
  const fail = (fallback: string) => (err: unknown) => {
    const message = errorMessage(err, fallback);
    setNotice(null);
    setError(message);
    toast(message, "error");
  };
  const succeed = (message: string) => {
    setError(null);
    setNotice(message);
    toast(message);
  };
  const grantBody = () => ({
    offer_id: offerId,
    allowed_fields: allowedFields,
    expiry_hours: expiryHours,
    max_views: Number(maxViews),
  });

  const grantDirect = useMutation({
    mutationFn: () =>
      apiRequest<ShareGrantResult>("/api/v1/consent/grant", {
        method: "POST",
        body: JSON.stringify({ ...grantBody(), recipient_email: recipientEmail, recipient_org_name: recipientOrg || null, purpose }),
      }),
    onSuccess: onGranted,
    onError: fail("Failed to create sharing link"),
  });
  const grantRequest = useMutation({
    mutationFn: (reqId: string) =>
      apiRequest<ShareGrantResult>(`/api/v1/consent/requests/${reqId}/grant`, { method: "POST", body: JSON.stringify(grantBody()) }),
    onSuccess: onGranted,
    onError: fail("Failed to grant request"),
  });
  const rejectRequest = useMutation({
    mutationFn: (reqId: string) => apiRequest(`/api/v1/consent/requests/${reqId}/reject`, { method: "POST" }),
    onSuccess: () => {
      succeed("Request rejected. Nothing was shared.");
      refresh();
    },
    onError: fail("Failed to reject request"),
  });
  const revoke = useMutation({
    mutationFn: (tokenId: string) => apiRequest(`/api/v1/consent/${tokenId}/revoke`, { method: "POST" }),
    onSuccess: () => {
      setRevokeTarget(null);
      succeed("Access revoked. The link stopped working immediately.");
      refresh();
    },
    onError: (err) => {
      setRevokeTarget(null);
      fail("Failed to revoke access")(err);
    },
  });
  const hrRequest = useMutation({
    mutationFn: () =>
      apiRequest("/api/v1/consent/requests", {
        method: "POST",
        body: JSON.stringify({ candidate_email: hrCandidateEmail, requested_fields: allowedFields, purpose: hrPurpose }),
      }),
    onSuccess: () => {
      succeed("Request sent. The candidate decides whether to share, and which fields.");
      setHrCandidateEmail("");
      refresh();
    },
    onError: fail("Failed to send request"),
  });

  const toggleField = (field: string) =>
    setAllowedFields((prev) => (prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]));

  // The token sits after "#", which browsers never transmit, so it stays out of server logs.
  const shareUrl = generated ? `${window.location.origin}/share#${generated.share_token}` : "";
  const canSubmitShare = !!offerId && allowedFields.length > 0 && Number(maxViews) >= 1;

  const fieldPicker = (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {DISCLOSURE_FIELDS.map((f) => {
        const on = allowedFields.includes(f.key);
        return (
          <label
            key={f.key}
            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-sm cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-indigo/40 ${
              on
                ? "bg-indigo-50 border-indigo/50 text-navy font-semibold"
                : "bg-white border-outline-variant/60 text-on-surface-variant hover:border-outline-variant"
            }`}
          >
            <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleField(f.key)} />
            {on ? <Eye className="w-4 h-4 text-indigo flex-shrink-0" /> : <EyeOff className="w-4 h-4 flex-shrink-0" />}
            <span className="flex-1 min-w-0">{f.label}</span>
            <span className={`text-[11px] font-medium ${on ? "text-indigo-700" : "text-on-surface-variant"}`}>{on ? "Shared" : "Hidden"}</span>
          </label>
        );
      })}
    </div>
  );

  return (
    <div className="page-enter space-y-8">
      <PageHeader
        eyebrow="Consent"
        title="Consent-Based Compensation Sharing"
        subtitle={
          isCandidate
            ? "Prove selected details of an offer without handing over the offer letter. You choose the fields, the recipient, the expiry and the number of views, and you can revoke at any time."
            : "Ask a candidate for proof of selected offer details, and see the certificates shared with you."
        }
      />

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}
      {notice && <div className="alert-success">{notice}</div>}

      {generated && (
        <div className="rounded-2xl border border-emerald/30 bg-mint p-5 sm:p-6 space-y-4 animate-scale-in">
          <div className="flex items-center gap-2.5 text-emerald-700 font-display font-bold text-base">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
            <span className="break-all">Sharing link created for {generated.recipient_email}</span>
          </div>
          <p className="text-sm text-emerald-700">
            Copy it now: only a hash of the link is stored, so it cannot be shown again. Only {generated.recipient_email}{" "}
            can open it, after signing in. Shared fields: {labelFields(generated.allowed_fields)}. Expires{" "}
            {formatDateTime(generated.expires_at)}, {generated.max_views} view(s).
          </p>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 bg-white p-2.5 rounded-xl border border-emerald/30">
            <code className="text-xs font-mono flex-1 min-w-0 truncate text-navy px-1">{shareUrl}</code>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  navigator.clipboard.writeText(shareUrl).then(
                    () => {
                      setCopied(true);
                      toast("Link copied to clipboard.");
                    },
                    () => setError("Could not copy; select the link and copy it manually.")
                  )
                }
                className="btn-dark btn-sm flex-1 sm:flex-none"
              >
                <Copy className="w-3.5 h-3.5" /> {copied ? "Copied" : "Copy"}
              </button>
              <button type="button" onClick={() => setGenerated(null)} className="btn-secondary btn-sm flex-1 sm:flex-none">
                Done
              </button>
            </div>
          </div>
          <p className="text-xs text-emerald-700">
            The certificate is watermarked with the recipient's email. A watermark discourages forwarding; it cannot
            prevent screenshots or copying.
          </p>
        </div>
      )}

      {isCandidate ? (
        <div className="grid lg:grid-cols-5 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              grantDirect.mutate();
            }}
            className="card card-pad space-y-6 lg:col-span-3"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
                <Share2 className="w-5 h-5" />
              </div>
              <h2 className="section-title">Share selected offer details</h2>
            </div>

            <SubStep number={1} title="Offer" hint="Only offers signed by the issuer can be shared.">
              <div>
                <label htmlFor="share-offer" className="label">Offer</label>
                <select id="share-offer" value={offerId} onChange={(e) => setSelectedOfferId(e.target.value)} className="input">
                  {shareable.length === 0 && <option value="">{offersQuery.isLoading ? "Loading..." : "No issuer-signed offers in your vault"}</option>}
                  {shareable.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.role_title} — {o.organization_name} ({o.verification_verdict})
                    </option>
                  ))}
                </select>
              </div>
            </SubStep>

            <SubStep number={2} title="Recipient" hint="Only this email address can open the link, after signing in.">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="share-recipient" className="label">
                    Recipient email<span className="text-coral-600 ml-0.5" aria-hidden>*</span>
                  </label>
                  <input id="share-recipient" required type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} placeholder="recruiter@company.in" className="input" />
                </div>
                <div>
                  <label htmlFor="share-org" className="label">Recipient organization (optional)</label>
                  <input id="share-org" value={recipientOrg} maxLength={200} onChange={(e) => setRecipientOrg(e.target.value)} className="input" />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="share-purpose" className="label">Purpose</label>
                  <input id="share-purpose" value={purpose} maxLength={500} onChange={(e) => setPurpose(e.target.value)} className="input" />
                </div>
              </div>
            </SubStep>

            <SubStep number={3} title="Fields to share" hint="Fields to disclose — anything unchecked is never sent to the recipient">
              {fieldPicker}
              {allowedFields.length === 0 && <p className="text-xs text-coral-800 font-medium">Select at least one field.</p>}
            </SubStep>

            <SubStep number={4} title="Expiry & access limit">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="share-expiry" className="label">Link expiry</label>
                  <select id="share-expiry" value={expiryHours} onChange={(e) => setExpiryHours(Number(e.target.value))} className="input">
                    {EXPIRY_OPTIONS.map((o) => (
                      <option key={o.hours} value={o.hours}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="share-views" className="label">Maximum views</label>
                  <input id="share-views" type="number" min="1" max="100" value={maxViews} onChange={(e) => setMaxViews(e.target.value)} className="input tabular-nums" />
                </div>
              </div>
            </SubStep>

            <div className="space-y-3 pt-2 border-t border-outline-variant/40">
              <button type="submit" disabled={grantDirect.isPending || !canSubmitShare} className="btn-primary w-full mt-4">
                <Link2 className="w-4 h-4" />
                {grantDirect.isPending ? "Creating..." : "Give consent and create link"}
              </button>
              {grantDirect.isPending && <ProgressBar label="Creating your sharing link..." />}
            </div>
          </form>

          <div className="space-y-6 lg:col-span-2">
            <PreviewPanel
              allowedFields={allowedFields}
              title="What the recipient will see"
              note="Updates as you choose fields. Hidden fields are never sent to the recipient."
            />

            <div className="card card-pad space-y-4">
              <div>
                <h2 className="section-title">Requests from recruiters</h2>
                <p className="text-xs text-on-surface-variant mt-1">
                  Granting uses the offer, fields, expiry and view limit selected in the form on the left. You may grant
                  fewer fields than were requested.
                </p>
              </div>
              {requestsQuery.isLoading ? (
                <SkeletonRows rows={2} />
              ) : requests.length === 0 ? (
                <EmptyState icon={Inbox} title="No requests yet." description="Requests from recruiters for proof of your offer details appear here." />
              ) : (
                <div className="space-y-3">
                  {requests.map((r) => (
                    <div key={r.id} className="p-4 rounded-xl border border-outline-variant/50 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-navy break-words">
                            {r.organization_name}
                            {!r.organization_verified && <span className="ml-1 text-[11px] font-medium text-amber-800">(not a verified organization)</span>}
                          </p>
                          <p className="text-xs text-on-surface-variant break-all">{r.requester_name} • {r.requester_email}</p>
                        </div>
                        <StatusBadge status={r.request_status} />
                      </div>
                      <p className="text-sm text-navy">{r.purpose}</p>
                      <p className="text-xs text-on-surface-variant">Asked for: {labelFields(r.requested_fields)}</p>
                      {r.request_status === "PENDING" && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button type="button" disabled={!canSubmitShare || grantRequest.isPending} onClick={() => grantRequest.mutate(r.id)} className="btn-primary btn-sm">
                            Grant selected fields
                          </button>
                          <button type="button" disabled={rejectRequest.isPending} onClick={() => rejectRequest.mutate(r.id)} className="btn-danger btn-sm">
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid lg:grid-cols-5 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              hrRequest.mutate();
            }}
            className="card card-pad space-y-6 lg:col-span-3"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
                <Send className="w-5 h-5" />
              </div>
              <h2 className="section-title">Request compensation proof</h2>
            </div>

            <SubStep number={1} title="Candidate and purpose">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="req-email" className="label">
                    Candidate email<span className="text-coral-600 ml-0.5" aria-hidden>*</span>
                  </label>
                  <input id="req-email" required type="email" value={hrCandidateEmail} onChange={(e) => setHrCandidateEmail(e.target.value)} className="input" />
                </div>
                <div>
                  <label htmlFor="req-purpose" className="label">
                    Purpose<span className="text-coral-600 ml-0.5" aria-hidden>*</span>
                  </label>
                  <input id="req-purpose" required minLength={3} maxLength={500} value={hrPurpose} onChange={(e) => setHrPurpose(e.target.value)} className="input" />
                </div>
              </div>
            </SubStep>

            <SubStep number={2} title="Fields you are asking for" hint="The candidate may grant fewer fields than you request.">
              {fieldPicker}
            </SubStep>

            <div className="space-y-3">
              <button type="submit" disabled={hrRequest.isPending || allowedFields.length === 0} className="btn-primary w-full sm:w-auto">
                <Send className="w-4 h-4" />
                {hrRequest.isPending ? "Sending..." : "Send consent request"}
              </button>
              {hrRequest.isPending && <ProgressBar label="Sending request..." />}
            </div>

            <div className="pt-6 border-t border-outline-variant/40 space-y-3">
              <h3 className="text-sm font-semibold text-navy">Check if Candidate Holds Another Offer (Consent-Gated)</h3>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="email"
                  aria-label="Candidate email to check"
                  value={checkEmail}
                  onChange={(e) => setCheckEmail(e.target.value)}
                  placeholder="candidate@example.in"
                  className="input flex-1"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!checkEmail.trim()) return;
                    try {
                      const res = await apiRequest<NonNullable<typeof checkResult>>(
                        `/api/v1/consent/candidate-offer-check?candidate_email=${encodeURIComponent(checkEmail.trim())}`
                      );
                      setCheckResult(res);
                      setError(null);
                    } catch (err) {
                      const message = errorMessage(err, "Check failed");
                      setError(message);
                      toast(message, "error");
                    }
                  }}
                  className="btn-secondary"
                >
                  <Search className="w-4 h-4" /> Check Status
                </button>
              </div>
              {checkResult && (
                <div className={`p-3.5 rounded-xl text-sm space-y-1 ${checkResult.consented ? "bg-mint text-emerald-700" : "bg-surface-container-low text-on-surface-variant"}`}>
                  <p className="font-semibold">{checkResult.message}</p>
                  {checkResult.consented && (
                    <p>
                      Holds Other Active Consented Offer: <strong>{checkResult.holds_other_offer ? "YES" : "NO"}</strong> ({checkResult.active_share_count} active share(s))
                    </p>
                  )}
                </div>
              )}
            </div>
          </form>

          <div className="space-y-6 lg:col-span-2">
            <PreviewPanel
              allowedFields={allowedFields}
              title="What you are requesting"
              note="Fields marked hidden are not part of this request."
            />

            <div className="card card-pad space-y-4">
              <h2 className="section-title">Requests you sent</h2>
              {requestsQuery.isLoading ? (
                <SkeletonRows rows={2} />
              ) : requests.length === 0 ? (
                <EmptyState icon={Inbox} title="You have not sent any requests." />
              ) : (
                <div className="space-y-3">
                  {requests.map((r) => (
                    <div key={r.id} className="p-4 rounded-xl border border-outline-variant/50 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold text-navy break-all min-w-0">{r.candidate_email}</span>
                        <StatusBadge status={r.request_status} />
                      </div>
                      <p className="text-xs text-on-surface-variant">{labelFields(r.requested_fields)}</p>
                      <p className="font-mono text-[11px] text-on-surface-variant">Sent {formatDateTime(r.created_at)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="card card-pad space-y-4">
        <div>
          <h2 className="section-title">{isCandidate ? "Links you created" : "Certificates shared with you"}</h2>
          {!isCandidate && (
            <p className="text-xs text-on-surface-variant mt-1">
              Open a certificate with the link the candidate sent you. Each opening uses one of the allowed views.
            </p>
          )}
        </div>
        {historyQuery.isLoading ? (
          <SkeletonRows rows={3} />
        ) : historyQuery.error ? (
          <div role="alert" className="alert-error">{errorMessage(historyQuery.error, "Could not load sharing history")}</div>
        ) : history.length === 0 ? (
          <EmptyState icon={Link2} title={isCandidate ? "You have not shared anything yet." : "Nothing has been shared with you yet."} />
        ) : (
          <div className="space-y-3">
            {history.map((item) => {
              const pct = item.max_views > 0 ? Math.min(100, (item.successful_views / item.max_views) * 100) : 0;
              return (
                <div key={item.id} className="p-4 sm:p-5 rounded-xl border border-outline-variant/50">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-navy break-all">{isCandidate ? item.recipient_email : item.purpose || "Compensation certificate"}</span>
                        <StatusBadge status={item.status} />
                      </div>
                      <p className="text-xs text-on-surface-variant">
                        {item.offer_reference ? `${item.role_title} (${item.offer_reference}) • ` : ""}
                        Fields: {labelFields(item.allowed_fields)}
                      </p>
                      <div className="max-w-xs">
                        <div
                          className="h-1.5 w-full rounded-full bg-surface-container-low overflow-hidden"
                          role="progressbar"
                          aria-label="Views used"
                          aria-valuemin={0}
                          aria-valuemax={item.max_views}
                          aria-valuenow={item.successful_views}
                        >
                          <div className="h-full rounded-full bg-indigo transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                      <p className="text-[11px] font-mono text-on-surface-variant">
                        Viewed {item.successful_views}/{item.max_views} • expires {formatDateTime(item.expires_at)} • consent v{item.consent_version}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isCandidate && item.events.length > 0 && (
                        <button
                          type="button"
                          aria-expanded={expandedId === item.id}
                          onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}
                          className="btn-secondary btn-sm"
                        >
                          Access log ({item.events.length}) <ChevronDown className={`w-3.5 h-3.5 transition-transform ${expandedId === item.id ? "rotate-180" : ""}`} />
                        </button>
                      )}
                      {isCandidate && !item.revoked_at && item.status !== "EXPIRED" && (
                        <button type="button" onClick={() => setRevokeTarget(item)} className="btn-danger btn-sm">
                          <Ban className="w-3.5 h-3.5" /> Revoke
                        </button>
                      )}
                    </div>
                  </div>
                  {expandedId === item.id && (
                    <ul className="mt-4 pt-3 border-t border-outline-variant/40 space-y-2 animate-fade-in">
                      {item.events.map((e) => (
                        <li key={e.id} className="text-xs flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                          <span className={e.event_type.startsWith("FAILED") ? "text-coral-800 font-semibold" : "text-navy font-semibold"}>
                            {e.event_type.replace(/_/g, " ")}
                          </span>
                          <span className="font-mono text-on-surface-variant">{formatDateTime(e.timestamp)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        open={!!revokeTarget}
        title="Revoke sharing access"
        description={`Revoke access for ${revokeTarget?.recipient_email}? The link stops working immediately and cannot be re-enabled.`}
        confirmLabel="Revoke Access"
        loading={revoke.isPending}
        onConfirm={() => revokeTarget && revoke.mutate(revokeTarget.id)}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
