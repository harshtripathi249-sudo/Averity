import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  History,
  Building2,
  KeyRound,
  UserPlus,
  ShieldCheck,
  RefreshCw,
  User,
  LogIn,
  FileText,
  PenLine,
  Fingerprint,
  Share2,
  ShieldAlert,
  LogOut,
  AlertTriangle,
  Clock,
  type LucideIcon,
} from "lucide-react";
import { apiRequest, errorMessage } from "../services/api";
import { AuditChainResult, AuditLogEntry, Organization, OrgMember, SigningKeyInfo } from "../types/api";
import { useAuth } from "../context/AuthContext";
import { formatDateTime, StatusBadge } from "../components/StatusBadge";
import { ConfirmModal } from "../components/ConfirmModal";
import { EmptyState, PageHeader, Skeleton, useToast } from "../components/ui";

function summarize(meta: Record<string, unknown>): string {
  return Object.entries(meta || {})
    .filter(([, v]) => v !== null && v !== "" && typeof v !== "object")
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${String(v).length > 40 ? `${String(v).slice(0, 16)}…` : v}`)
    .join(" • ");
}

function initials(name: string | null | undefined): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

// Client-side filters over the already-fetched events, matched by action prefix.
const ACTIVITY_FILTERS: { key: string; label: string; prefixes: string[] }[] = [
  { key: "ALL", label: "All", prefixes: [] },
  { key: "SIGNIN", label: "Sign-in", prefixes: ["USER_"] },
  { key: "OFFERS", label: "Offers", prefixes: ["OFFER_"] },
  { key: "VERIFICATION", label: "Verification", prefixes: ["VERIFICATION_"] },
  { key: "SHARING", label: "Sharing", prefixes: ["CONSENT_", "SHARED_"] },
  { key: "REPORTS", label: "Reports & moderation", prefixes: ["FRAUD_", "MODERATOR_"] },
  { key: "ORG", label: "Organization", prefixes: ["ORGANIZATION_", "SIGNING_"] },
];

function eventIcon(action: string): LucideIcon {
  if (action.startsWith("USER_")) return action.includes("LOGIN") || action.includes("LOGOUT") ? LogIn : User;
  if (action.startsWith("OFFER_")) return action.includes("SIGN") ? PenLine : FileText;
  if (action.startsWith("VERIFICATION_")) return Fingerprint;
  if (action.startsWith("CONSENT_") || action.startsWith("SHARED_")) return Share2;
  if (action.startsWith("FRAUD_") || action.startsWith("MODERATOR_")) return ShieldAlert;
  if (action.startsWith("ORGANIZATION_")) return Building2;
  if (action.startsWith("SIGNING_")) return KeyRound;
  return History;
}

function eventTone(action: string): string {
  if (/_FAILED|_DENIED|REVOKED/.test(action)) return "bg-coral text-coral-800";
  if (/PASSED|CREATED|SIGNED/.test(action)) return "bg-mint text-emerald-700";
  return "bg-indigo-50 text-indigo-700";
}

export function ActivityPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [limit, setLimit] = useState(50);
  const [chain, setChain] = useState<AuditChainResult | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [category, setCategory] = useState("ALL");
  const isModerator = user?.role === "MODERATOR";

  const { data: logs = [], isLoading, error, isFetching } = useQuery({
    queryKey: ["audit-logs", limit],
    queryFn: () => apiRequest<AuditLogEntry[]>(`/api/v1/audit/logs?limit=${limit}`),
  });

  const verifyChain = useMutation({
    mutationFn: () => apiRequest<AuditChainResult>("/api/v1/admin/audit-logs/verify"),
    onSuccess: (res) => {
      setChainError(null);
      setChain(res);
      toast(res.valid ? "Hash chain intact." : "Hash chain is broken.", res.valid ? "success" : "error");
    },
    onError: (err) => {
      setChainError(errorMessage(err, "Could not verify the chain"));
      toast(errorMessage(err, "Could not verify the chain"), "error");
    },
  });

  const scope = isModerator
    ? "All events on the platform."
    : user?.member_role === "ADMIN"
      ? "Events in your organization, and your own."
      : "Actions performed by your account.";

  const activeFilter = ACTIVITY_FILTERS.find((f) => f.key === category) ?? ACTIVITY_FILTERS[0];
  const visible =
    activeFilter.prefixes.length === 0 ? logs : logs.filter((l) => activeFilter.prefixes.some((p) => l.action.startsWith(p)));

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        eyebrow="Audit trail"
        title="Activity & Audit Log"
        subtitle={
          <>
            {scope} Events are append-only and hash-chained: each stores the SHA-256 of the previous event, so edits,
            deletions and reordering are detectable. The log is tamper-evident, not immutable.
          </>
        }
        actions={
          isModerator && (
            <button onClick={() => verifyChain.mutate()} disabled={verifyChain.isPending} className="btn-primary">
              <ShieldCheck className="w-4 h-4" /> {verifyChain.isPending ? "Verifying..." : "Verify hash chain"}
            </button>
          )
        }
      />

      {chainError && <div role="alert" className="alert-error">{chainError}</div>}
      {chain && (
        <div role="status" className={`${chain.valid ? "alert-success" : "alert-error"} flex items-start gap-2.5`}>
          {chain.valid ? <ShieldCheck className="w-5 h-5 flex-shrink-0" /> : <AlertTriangle className="w-5 h-5 flex-shrink-0" />}
          <div className="min-w-0">
            <p className="font-semibold">
              {chain.valid
                ? `Chain intact: all ${chain.total_events} events were recomputed and match.`
                : `Chain broken after ${chain.events_checked} of ${chain.total_events} events (event ${chain.broken_at_event_id}).`}
            </p>
            <p className="mt-0.5 text-xs font-normal break-words">{chain.detail} Checked {formatDateTime(chain.verified_at)}.</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter events by category">
        {ACTIVITY_FILTERS.map((f) => (
          <button key={f.key} onClick={() => setCategory(f.key)} aria-pressed={category === f.key} className={`chip ${category === f.key ? "chip-active" : ""}`}>
            {f.label}
          </button>
        ))}
      </div>

      <div className="card card-pad">
        {isLoading ? (
          <div className="space-y-5" role="status" aria-label="Loading events">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex gap-4">
                <Skeleton className="h-10 w-10 rounded-xl flex-shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <p role="alert" className="alert-error">{errorMessage(error, "Could not load the audit log")}</p>
        ) : logs.length === 0 ? (
          <EmptyState icon={History} title="No activity yet" description="No events recorded yet." />
        ) : (
          <>
            {visible.length === 0 ? (
              <EmptyState
                icon={History}
                title="No matching events"
                description={`None of the ${logs.length} loaded events are in "${activeFilter.label}".`}
                action={<button onClick={() => setCategory("ALL")} className="btn-secondary btn-sm">Show all events</button>}
              />
            ) : (
              <ol>
                {visible.map((log, i) => {
                  const Icon = eventIcon(log.action);
                  const summary = summarize(log.event_metadata);
                  const offerRef = log.event_metadata?.offer_reference;
                  return (
                    <li key={log.id} className="relative flex gap-3.5 sm:gap-4 pb-6 last:pb-0">
                      {i < visible.length - 1 && <span aria-hidden className="absolute left-5 top-10 bottom-0 w-px -translate-x-1/2 bg-outline-variant/70" />}
                      <div className={`relative w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${eventTone(log.action)}`}>
                        <Icon className="w-[18px] h-[18px]" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-x-4 gap-y-0.5">
                          <p className="text-sm font-semibold text-navy break-words">{log.action.replace(/_/g, " ")}</p>
                          <time className="text-[11px] font-mono text-on-surface-variant flex-shrink-0 sm:pt-0.5">{formatDateTime(log.timestamp)}</time>
                        </div>
                        <p className="text-xs text-on-surface-variant break-all">
                          {log.actor_email ? `${log.actor_email} (${log.actor_role})` : "System / unauthenticated"}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <span className="text-[11px] font-mono bg-surface-container-low text-navy px-2 py-0.5 rounded-md">
                            {log.resource_type}{log.resource_id ? ` ${log.resource_id.slice(0, 8)}` : ""}
                          </span>
                          {typeof offerRef === "string" && offerRef && (
                            <span className="text-[11px] font-mono bg-lavender text-indigo-700 px-2 py-0.5 rounded-md break-all">offer {offerRef}</span>
                          )}
                        </div>
                        {summary && <p className="text-[11px] text-on-surface-variant break-words leading-relaxed">{summary}</p>}
                        <p className="text-[10px] font-mono text-on-surface-variant break-all">
                          event {log.id.slice(0, 8)} • hash {log.event_hash.slice(0, 16)}… ← prev {log.previous_hash.slice(0, 12)}…
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            {logs.length >= limit && limit < 200 && (
              <div className="mt-5 pt-4 border-t border-surface-container flex justify-center">
                <button onClick={() => setLimit(Math.min(limit + 50, 200))} disabled={isFetching} className="btn-secondary btn-sm">
                  {isFetching ? "Loading..." : "Show more"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function OrganizationPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("SIGNER");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: "rotate" } | { kind: "revoke"; key: SigningKeyInfo } | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  const orgQuery = useQuery({
    queryKey: ["my-org"],
    queryFn: () => apiRequest<{ organization: Organization | null; membership: OrgMember | null }>("/api/v1/organizations/me"),
  });
  const org = orgQuery.data?.organization;
  const membership = orgQuery.data?.membership;
  const active = membership?.membership_status === "ACTIVE";
  const isAdmin = active && user?.role === "COMPANY_ADMIN" && membership?.member_role === "ADMIN";

  const { data: members = [] } = useQuery({
    queryKey: ["org-members"],
    queryFn: () => apiRequest<OrgMember[]>("/api/v1/organizations/members"),
    enabled: !!org && active,
  });
  const { data: keys = [] } = useQuery({
    queryKey: ["signing-keys"],
    queryFn: () => apiRequest<SigningKeyInfo[]>("/api/v1/organizations/signing-keys"),
    enabled: !!org && active,
  });

  const ok = (text: string, ...keysToRefresh: string[]) => () => {
    setErr(null);
    setMsg(text);
    toast(text, "success");
    setConfirm(null);
    setRevokeReason("");
    keysToRefresh.forEach((k) => void queryClient.invalidateQueries({ queryKey: [k] }));
  };
  const fail = (fallback: string) => (e: unknown) => {
    setMsg(null);
    setConfirm(null);
    setErr(errorMessage(e, fallback));
    toast(errorMessage(e, fallback), "error");
  };

  const invite = useMutation({
    mutationFn: () =>
      apiRequest("/api/v1/organizations/members/invite", { method: "POST", body: JSON.stringify({ email: inviteEmail, member_role: inviteRole }) }),
    onSuccess: () => {
      setInviteEmail("");
      ok("Member added.", "org-members")();
    },
    onError: fail("Failed to add member"),
  });
  const updateMember = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiRequest(`/api/v1/organizations/members/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: ok("Member updated. The change applies to their next request.", "org-members"),
    onError: fail("Failed to update member"),
  });
  const rotate = useMutation({
    mutationFn: () => apiRequest("/api/v1/organizations/signing-keys/rotate", { method: "POST" }),
    onSuccess: ok("New signing key issued. Offers signed with the previous key remain valid.", "signing-keys"),
    onError: fail("Failed to rotate the key"),
  });
  const revokeKey = useMutation({
    mutationFn: (keyId: string) =>
      apiRequest(`/api/v1/organizations/signing-keys/${encodeURIComponent(keyId)}/revoke`, { method: "POST", body: JSON.stringify({ reason: revokeReason.trim() }) }),
    onSuccess: ok("Key revoked. Every offer signed with it now verifies as REVOKED.", "signing-keys", "offers"),
    onError: fail("Failed to revoke the key"),
  });

  if (orgQuery.isLoading)
    return (
      <div className="page-enter space-y-6" role="status" aria-label="Loading organization">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-28 w-full rounded-2xl" />
        <div className="grid lg:grid-cols-2 gap-6">
          <Skeleton className="h-64 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      </div>
    );
  if (orgQuery.error)
    return (
      <div className="page-enter">
        <p role="alert" className="alert-error">{errorMessage(orgQuery.error, "Could not load your organization")}</p>
      </div>
    );

  if (!org) {
    return (
      <div className="page-enter max-w-xl">
        <div className="card">
          <EmptyState
            icon={Building2}
            title="No organization yet"
            description={
              user?.role === "COMPANY_ADMIN" ? (
                <>Register your organization on the <Link to="/app/issue" className="text-indigo-700 font-semibold underline">Issue Offer</Link> page. It can issue offers once Averity Trust &amp; Safety has verified it.</>
              ) : (
                "Ask your company admin to add your account to the organization."
              )
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="page-enter space-y-6">
      <PageHeader
        eyebrow="Organization"
        title="Organization & Signing Keys"
        subtitle="Verification status, team members and the Ed25519 keys that sign your offers."
      />

      {msg && <div role="status" className="alert-success">{msg}</div>}
      {err && <div role="alert" className="alert-error">{err}</div>}

      <div className="card card-pad space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
              <Building2 className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-navy break-words">{org.name}</h2>
              <p className="text-xs text-on-surface-variant break-all">{org.domain} • {org.country}</p>
            </div>
          </div>
          <StatusBadge status={org.verification_status} />
        </div>
        {org.verification_status !== "VERIFIED" && (
          <p className="alert-warn flex items-start gap-2 text-xs">
            <Clock className="w-4 h-4 flex-shrink-0 mt-px" />
            <span>
              {org.verification_status === "PENDING"
                ? "Awaiting review by Averity Trust & Safety. Offers cannot be issued until the organization is verified."
                : `Status ${org.verification_status}: offers cannot be issued and existing offers do not verify.`}
            </span>
          </p>
        )}
      </div>

      {!active ? (
        <p className="alert-warn">Your membership is {membership?.membership_status}. You have no access to this organization's data.</p>
      ) : (
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          <div className="card card-pad space-y-4 min-w-0">
            <h3 className="section-title flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-indigo" /> Team members
            </h3>
            {isAdmin && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  invite.mutate();
                }}
                className="p-3.5 panel-muted space-y-2"
              >
                <p className="text-xs font-semibold text-navy">Add a member</p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input required type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Email of a registered HR account" aria-label="Member email" className="input h-10 flex-1 min-w-0" />
                  <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} aria-label="Member role" className="input h-10 sm:w-auto">
                    <option value="SIGNER">Signer</option>
                    <option value="HR_VIEWER">Viewer (read-only)</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                  <button type="submit" disabled={invite.isPending} className="btn-primary">{invite.isPending ? "Adding..." : "Add"}</button>
                </div>
              </form>
            )}
            <ul className="divide-y divide-surface-container">
              {members.map((m) => {
                const self = m.id === membership?.id;
                return (
                  <li key={m.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2.5">
                    <div className="flex items-center gap-3">
                      <div aria-hidden className="w-9 h-9 rounded-full bg-lavender text-indigo-700 text-xs font-bold flex items-center justify-center flex-shrink-0">
                        {initials(m.full_name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-navy truncate">{m.full_name}{self ? " (you)" : ""}</p>
                        <p className="text-xs text-on-surface-variant truncate">{m.email}</p>
                      </div>
                      <StatusBadge status={m.membership_status} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 sm:pl-12">
                      <p className="font-mono text-[11px] text-on-surface-variant">
                        {m.member_role} • <span className={m.can_sign_offers ? "text-emerald-700" : ""}>{m.can_sign_offers ? "can sign offers" : "cannot sign"}</span>
                      </p>
                      {isAdmin && !self && (
                        <div className="flex flex-wrap gap-1.5">
                          {m.member_role !== "HR_VIEWER" && (
                            <button disabled={updateMember.isPending} onClick={() => updateMember.mutate({ id: m.id, body: { can_sign_offers: !m.can_sign_offers } })} className="btn-secondary btn-sm">
                              {m.can_sign_offers ? "Remove signing" : "Allow signing"}
                            </button>
                          )}
                          <button
                            disabled={updateMember.isPending}
                            onClick={() => updateMember.mutate({ id: m.id, body: { membership_status: m.membership_status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" } })}
                            className={`${m.membership_status === "ACTIVE" ? "btn-danger" : "btn-secondary"} btn-sm`}
                          >
                            {m.membership_status === "ACTIVE" ? "Suspend" : "Reactivate"}
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="card card-pad space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="section-title flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-indigo" /> Ed25519 signing keys
              </h3>
              {isAdmin && (
                <button onClick={() => setConfirm({ kind: "rotate" })} className="btn-secondary btn-sm">
                  <RefreshCw className="w-3.5 h-3.5" /> Rotate key
                </button>
              )}
            </div>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Only public keys are shown. Private keys are generated and kept encrypted on the server and are never sent to a browser.
            </p>
            {keys.length === 0 ? (
              <p className="text-xs text-on-surface-variant panel-muted p-3.5">A key is created when your organization issues its first offer.</p>
            ) : (
              <div className="space-y-3">
                {keys.map((k) => (
                  <div key={k.id} className="p-3.5 rounded-xl border border-outline-variant/60 text-xs space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono font-bold text-navy break-all">{k.key_id}</span>
                      <StatusBadge status={k.status} />
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-on-surface-variant mb-1">Public key</p>
                      <p tabIndex={0} aria-label={`Public key for ${k.key_id}`} className="font-mono text-[11px] text-navy panel-muted px-2.5 py-2 overflow-x-auto whitespace-nowrap">Public key: {k.public_key}</p>
                    </div>
                    <p className="text-[11px] text-on-surface-variant break-words">
                      Activated {formatDateTime(k.activated_at)}
                      {k.rotated_at ? ` • rotated ${formatDateTime(k.rotated_at)} (still verifies existing offers)` : ""}
                      {k.revoked_at ? ` • revoked ${formatDateTime(k.revoked_at)}: ${k.revocation_reason}` : ""}
                    </p>
                    {isAdmin && k.status !== "REVOKED" && (
                      <button onClick={() => setConfirm({ kind: "revoke", key: k })} className="text-[11px] font-semibold text-coral-800 underline underline-offset-2 hover:text-coral-600">
                        Revoke (key compromised)
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {confirm?.kind === "revoke" && (
              <div className="p-3.5 rounded-xl border border-coral-600/30 bg-coral/40 space-y-2 animate-fade-in">
                <label htmlFor="revoke-reason" className="label break-all">Reason for revoking {confirm.key.key_id}</label>
                <input id="revoke-reason" value={revokeReason} maxLength={500} onChange={(e) => setRevokeReason(e.target.value)} placeholder="At least 5 characters" className="input h-10" />
                <p className="help">A confirmation appears once the reason has at least 5 characters.</p>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirm?.kind === "rotate"}
        title="Rotate signing key"
        description="A new key will sign future offers. The current key stops signing but offers it already signed stay valid."
        confirmLabel="Rotate Key"
        loading={rotate.isPending}
        onConfirm={() => rotate.mutate()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmModal
        open={confirm?.kind === "revoke" && revokeReason.trim().length >= 5}
        title="Revoke signing key"
        description={`Every offer signed with ${confirm?.kind === "revoke" ? confirm.key.key_id : ""} will verify as REVOKED from now on. This cannot be undone. Use it only if the key may be compromised.`}
        confirmLabel="Revoke Key"
        loading={revokeKey.isPending}
        onConfirm={() => confirm?.kind === "revoke" && revokeKey.mutate(confirm.key.key_id)}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

export function SettingsPage() {
  const { user, logout } = useAuth();
  if (!user) return null;

  return (
    <div className="page-enter max-w-2xl space-y-6">
      <PageHeader eyebrow="Settings" title="Account" subtitle="Your profile and session." />

      <div className="card overflow-hidden">
        <div className="card-pad flex items-center gap-4 border-b border-surface-container">
          <div aria-hidden className="w-14 h-14 rounded-2xl bg-lavender text-indigo-700 font-display text-lg font-bold flex items-center justify-center flex-shrink-0">
            {initials(user.full_name)}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-bold text-navy truncate">{user.full_name}</h2>
            <p className="text-sm text-on-surface-variant break-all">{user.email}</p>
          </div>
          <div className="hidden sm:block flex-shrink-0"><StatusBadge status={user.account_status} /></div>
        </div>

        <dl className="card-pad grid sm:grid-cols-2 gap-x-6 gap-y-5 text-sm">
          <div className="min-w-0">
            <dt className="text-xs text-on-surface-variant">Full name</dt>
            <dd className="font-semibold text-navy mt-0.5 break-words">{user.full_name}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-on-surface-variant">Email</dt>
            <dd className="font-semibold text-navy mt-0.5 break-all">{user.email}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-on-surface-variant">Role</dt>
            <dd className="font-mono text-xs font-semibold text-navy mt-1">{user.role}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-on-surface-variant">Account status</dt>
            <dd className="mt-1"><StatusBadge status={user.account_status} /></dd>
          </div>
          {user.organization_name && (
            <div className="sm:col-span-2 min-w-0">
              <dt className="text-xs text-on-surface-variant">Organization</dt>
              <dd className="font-semibold text-navy mt-0.5 break-words">{user.organization_name} ({user.member_role}, {user.organization_status})</dd>
            </div>
          )}
        </dl>

        <div className="card-pad bg-surface border-t border-surface-container flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-xs text-on-surface-variant leading-relaxed">
            Sessions last 8 hours and end when you close this tab. Signing out invalidates the session on the server immediately.
          </p>
          <button onClick={() => void logout()} className="btn-danger flex-shrink-0">
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
