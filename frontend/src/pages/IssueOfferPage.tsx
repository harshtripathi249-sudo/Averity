import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, Download, Lock, RefreshCw, ShieldAlert, Clock, Check } from "lucide-react";
import { apiRequest, downloadOfferPdf, errorMessage } from "../services/api";
import { Offer, Organization } from "../types/api";
import { useAuth } from "../context/AuthContext";
import { formatMoney, StatusBadge } from "../components/StatusBadge";
import { PageHeader, ProgressBar, Skeleton, useToast } from "../components/ui";

const STEPS = [
  { id: "step-candidate", title: "Candidate information" },
  { id: "step-employment", title: "Employment details" },
  { id: "step-compensation", title: "Compensation" },
  { id: "step-joining", title: "Joining information" },
  { id: "step-review", title: "Final review" },
];

const EMPLOYMENT_LABEL: Record<string, string> = {
  FULL_TIME: "Full time",
  PART_TIME: "Part time",
  CONTRACT: "Contract",
  INTERNSHIP: "Internship",
};

function Field({
  id,
  label,
  required,
  hint,
  className = "",
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="label">
        {label}
        {required && (
          <span className="text-coral-600 ml-0.5" aria-hidden>
            *
          </span>
        )}
      </label>
      {children}
      {hint && <p className="help">{hint}</p>}
    </div>
  );
}

function Section({
  id,
  number,
  title,
  description,
  children,
}: {
  id: string;
  number: number;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="card card-pad scroll-mt-24">
      <div className="flex items-start gap-3 mb-5">
        <span className="w-8 h-8 rounded-full bg-lavender text-indigo-700 font-display font-bold text-sm flex items-center justify-center flex-shrink-0">
          {number}
        </span>
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="section-title">
            {title}
          </h2>
          <p className="text-sm text-on-surface-variant mt-0.5">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function ReviewRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-outline-variant/30 last:border-0">
      <dt className="text-xs text-on-surface-variant flex-shrink-0">{label}</dt>
      <dd className="text-sm font-medium text-navy text-right break-words min-w-0">{value}</dd>
    </div>
  );
}

function GateCard({ icon, title, children }: { icon: ReactNode; title: ReactNode; children: ReactNode }) {
  return (
    <div className="card card-pad max-w-2xl">
      <div className="flex items-start gap-4">
        <div className="w-11 h-11 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">{icon}</div>
        <div className="min-w-0 space-y-3 flex-1">
          <div className="flex items-center gap-2 flex-wrap">{title}</div>
          {children}
        </div>
      </div>
    </div>
  );
}

export function IssueOfferPage() {
  const { user, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const { data: orgData, isLoading: orgLoading } = useQuery({
    queryKey: ["my-org"],
    queryFn: () =>
      apiRequest<{ organization: Organization | null; membership: unknown }>("/api/v1/organizations/me"),
  });

  const [orgForm, setOrgForm] = useState({
    name: "",
    domain: "",
    official_email: "",
    registration_identifier: "",
    country: "India",
  });

  const [offerForm, setOfferForm] = useState({
    candidate_name: "",
    candidate_email: "",
    role_title: "",
    department: "Engineering",
    employment_type: "FULL_TIME",
    currency: "INR",
    location: "Bengaluru, India",
    fixed_ctc: "1800000",
    variable_ctc: "200000",
    bonus: "100000",
    esop_details: "",
    joining_date: "",
    offer_expiry_days: "14",
    additional_terms: "",
  });

  const [issuedOffer, setIssuedOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const createOrgMutation = useMutation({
    mutationFn: () =>
      apiRequest<Organization>("/api/v1/organizations", {
        method: "POST",
        body: JSON.stringify(orgForm),
      }),
    onSuccess: async () => {
      setError(null);
      toast("Organization registered. It is now waiting for review.");
      await queryClient.invalidateQueries({ queryKey: ["my-org"] });
      await refreshUser();
    },
    onError: (err) => {
      const message = errorMessage(err, "Failed to register organization");
      setError(message);
      toast(message, "error");
    },
  });

  const issueMutation = useMutation({
    mutationFn: () =>
      apiRequest<Offer>("/api/v1/offers/issue", {
        method: "POST",
        body: JSON.stringify({
          ...offerForm,
          fixed_ctc: Number(offerForm.fixed_ctc),
          variable_ctc: Number(offerForm.variable_ctc || 0),
          bonus: Number(offerForm.bonus || 0),
          offer_expiry_days: Number(offerForm.offer_expiry_days || 14),
          joining_date: offerForm.joining_date || null,
          esop_details: offerForm.esop_details || null,
          additional_terms: offerForm.additional_terms || null,
        }),
      }),
    onSuccess: (data) => {
      setError(null);
      setIssuedOffer(data);
      toast(`Offer ${data.offer_reference} signed and registered.`);
      void queryClient.invalidateQueries({ queryKey: ["offers"] });
    },
    onError: (err) => {
      setIssuedOffer(null);
      const message = errorMessage(err, "Failed to issue offer");
      setError(message);
      toast(message, "error");
    },
  });

  const org = orgData?.organization;

  if (orgLoading) {
    return (
      <div className="page-enter space-y-6 max-w-4xl" role="status" aria-label="Loading organization status">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <span className="sr-only">Loading organization status...</span>
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const totalComp =
    Number(offerForm.fixed_ctc || 0) + Number(offerForm.variable_ctc || 0) + Number(offerForm.bonus || 0);
  const dash = <span className="text-on-surface-variant font-normal">Not provided</span>;

  return (
    <div className="page-enter space-y-8">
      <PageHeader
        eyebrow="Issuance"
        title="Issue a signed offer"
        subtitle="Generate finalized offer PDFs with embedded QR codes, SHA-256 hashes, and Ed25519 signatures."
      />

      {error && (
        <div role="alert" className="alert-error">
          {error}
        </div>
      )}

      {issuedOffer && (
        <div className="rounded-2xl border border-emerald/30 bg-mint p-6 sm:p-7 space-y-5 animate-scale-in">
          <div className="flex items-start justify-between flex-wrap gap-4">
            <div className="flex items-center gap-3 text-emerald-700">
              <div className="w-10 h-10 rounded-full bg-white/70 flex items-center justify-center flex-shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold text-lg">Offer Issued &amp; Cryptographically Sealed</h3>
                <p className="text-xs">Registry status: {issuedOffer.verification_verdict}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void downloadOfferPdf(issuedOffer.id, issuedOffer.offer_reference)}
              className="btn-dark"
            >
              <Download className="w-4 h-4" /> Download Signed PDF
            </button>
          </div>
          <dl className="grid sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-white/70 p-3.5 min-w-0">
              <dt className="text-[11px] uppercase tracking-wider font-semibold text-emerald-700">Offer Ref</dt>
              <dd className="font-mono text-sm text-navy mt-1 break-all">{issuedOffer.offer_reference}</dd>
            </div>
            <div className="rounded-xl bg-white/70 p-3.5 min-w-0">
              <dt className="text-[11px] uppercase tracking-wider font-semibold text-emerald-700">Key ID</dt>
              <dd className="font-mono text-sm text-navy mt-1 break-all">{issuedOffer.signing_key_id}</dd>
            </div>
            <div className="rounded-xl bg-white/70 p-3.5 sm:col-span-2 min-w-0">
              <dt className="text-[11px] uppercase tracking-wider font-semibold text-emerald-700">SHA-256</dt>
              <dd className="font-mono text-xs text-navy mt-1 break-all">{issuedOffer.file_sha256}</dd>
            </div>
          </dl>
          <p className="text-sm text-emerald-700">
            Registry status: {issuedOffer.verification_verdict}. Send the candidate this exact PDF. Any re-saved or
            edited copy will have a different SHA-256 and will not verify.
          </p>
        </div>
      )}

      {/* Organization Gate */}
      {!org && user?.role !== "COMPANY_ADMIN" ? (
        <GateCard
          icon={<Building2 className="w-5 h-5" />}
          title={<h2 className="section-title">No organization membership</h2>}
        >
          <p className="text-sm text-navy">
            You are not a member of an organization. Only a Company Admin can register one; ask yours to add your
            account as a signer.
          </p>
        </GateCard>
      ) : !org ? (
        <div className="card card-pad max-w-3xl space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="section-title">Step 1: Register Your Organization</h2>
              <p className="text-sm text-on-surface-variant mt-0.5">
                Only verified organizations can issue cryptographically signed offers.
              </p>
            </div>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createOrgMutation.mutate();
            }}
            className="grid sm:grid-cols-2 gap-4"
          >
            <Field id="org-name" label="Organization Name" required>
              <input
                id="org-name"
                required
                placeholder="e.g., Acme India Pvt Ltd"
                value={orgForm.name}
                onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                className="input"
              />
            </Field>
            <Field id="org-domain" label="Corporate Domain" required>
              <input
                id="org-domain"
                required
                placeholder="e.g., acme.in"
                value={orgForm.domain}
                onChange={(e) => setOrgForm({ ...orgForm, domain: e.target.value })}
                className="input"
              />
            </Field>
            <Field id="org-email" label="Official Contact Email" required>
              <input
                id="org-email"
                required
                type="email"
                value={orgForm.official_email}
                onChange={(e) => setOrgForm({ ...orgForm, official_email: e.target.value })}
                className="input"
              />
            </Field>
            <Field id="org-reg" label="CIN / Registration ID" hint="Optional">
              <input
                id="org-reg"
                value={orgForm.registration_identifier}
                onChange={(e) => setOrgForm({ ...orgForm, registration_identifier: e.target.value })}
                className="input"
              />
            </Field>
            <div className="sm:col-span-2 space-y-3">
              <button type="submit" disabled={createOrgMutation.isPending} className="btn-primary w-full sm:w-auto">
                {createOrgMutation.isPending ? "Registering..." : "Register Organization"}
              </button>
              {createOrgMutation.isPending && <ProgressBar label="Registering your organization..." />}
            </div>
          </form>
        </div>
      ) : org.verification_status !== "VERIFIED" ? (
        <GateCard
          icon={org.verification_status === "PENDING" ? <Clock className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5" />}
          title={
            <>
              <h2 className="section-title">{org.name}</h2>
              <StatusBadge status={org.verification_status} />
            </>
          }
        >
          <p className="text-sm text-navy">
            {org.verification_status === "PENDING"
              ? "Your organization is registered and waiting for review by Averity Trust & Safety."
              : `Your organization is ${org.verification_status}. It cannot issue offers.`}
          </p>
          <p className="text-sm text-on-surface-variant">
            An organization cannot verify itself: a moderator checks the registration details and approves it. You
            will get a notification when the decision is made, and this page will then show the offer form.
          </p>
          <button
            type="button"
            onClick={() => {
              void queryClient.invalidateQueries({ queryKey: ["my-org"] });
              void refreshUser();
            }}
            className="btn-secondary btn-sm"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Check status again
          </button>
        </GateCard>
      ) : !user?.can_sign_offers ? (
        <GateCard
          icon={<Lock className="w-5 h-5" />}
          title={<h2 className="section-title">Signing permission required</h2>}
        >
          <p className="text-sm text-navy">
            Your membership in {org.name} does not include permission to sign offers. Ask an organization admin to
            allow signing for your account.
          </p>
        </GateCard>
      ) : (
        <div className="grid lg:grid-cols-[220px_minmax(0,1fr)] gap-8 items-start">
          <nav aria-label="Offer form sections" className="hidden lg:block sticky top-24">
            <div className="flex items-center gap-2 mb-4">
              <StatusBadge status="VERIFIED" />
            </div>
            <p className="text-xs text-on-surface-variant mb-4">Issuing as {org.name}</p>
            <ol className="space-y-1 border-l border-outline-variant/60">
              {STEPS.map((s, i) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    className="flex items-center gap-3 -ml-px pl-4 py-2 border-l-2 border-transparent text-sm text-on-surface-variant hover:text-navy hover:border-indigo transition-colors"
                  >
                    <span className="w-5 h-5 rounded-full bg-surface-container-low text-[11px] font-bold text-navy flex items-center justify-center flex-shrink-0">
                      {i + 1}
                    </span>
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              issueMutation.mutate();
            }}
            className="space-y-5 min-w-0"
          >
            <div className="lg:hidden flex items-center justify-between gap-3 flex-wrap">
              <p className="text-sm text-on-surface-variant">Issuing as {org.name}</p>
              <StatusBadge status="VERIFIED" />
            </div>

            <Section id="step-candidate" number={1} title="Candidate information" description="Who is receiving this offer.">
              <div className="grid sm:grid-cols-2 gap-4">
                <Field id="offer-candidate-name" label="Candidate Full Name" required>
                  <input
                    id="offer-candidate-name"
                    required
                    value={offerForm.candidate_name}
                    onChange={(e) => setOfferForm({ ...offerForm, candidate_name: e.target.value })}
                    placeholder="Rohan Deshmukh"
                    className="input"
                  />
                </Field>
                <Field
                  id="offer-candidate-email"
                  label="Candidate Email"
                  required
                  hint="The offer is linked to the account with this email."
                >
                  <input
                    id="offer-candidate-email"
                    required
                    type="email"
                    value={offerForm.candidate_email}
                    onChange={(e) => setOfferForm({ ...offerForm, candidate_email: e.target.value })}
                    placeholder="rohan.deshmukh@example.in"
                    className="input"
                  />
                </Field>
              </div>
            </Section>

            <Section id="step-employment" number={2} title="Employment details" description="The role being offered.">
              <div className="grid sm:grid-cols-2 gap-4">
                <Field id="offer-role" label="Job Title" required>
                  <input
                    id="offer-role"
                    required
                    value={offerForm.role_title}
                    onChange={(e) => setOfferForm({ ...offerForm, role_title: e.target.value })}
                    placeholder="Senior Backend Engineer"
                    className="input"
                  />
                </Field>
                <Field id="offer-department" label="Department">
                  <input
                    id="offer-department"
                    value={offerForm.department}
                    onChange={(e) => setOfferForm({ ...offerForm, department: e.target.value })}
                    className="input"
                  />
                </Field>
                <Field id="offer-employment-type" label="Employment Type">
                  <select
                    id="offer-employment-type"
                    value={offerForm.employment_type}
                    onChange={(e) => setOfferForm({ ...offerForm, employment_type: e.target.value })}
                    className="input"
                  >
                    <option value="FULL_TIME">Full time</option>
                    <option value="PART_TIME">Part time</option>
                    <option value="CONTRACT">Contract</option>
                    <option value="INTERNSHIP">Internship</option>
                  </select>
                </Field>
                <Field id="offer-location" label="Location">
                  <input
                    id="offer-location"
                    value={offerForm.location}
                    onChange={(e) => setOfferForm({ ...offerForm, location: e.target.value })}
                    className="input"
                  />
                </Field>
              </div>
            </Section>

            <Section id="step-compensation" number={3} title="Compensation" description="Annual figures in the selected currency.">
              <div className="grid sm:grid-cols-2 gap-4">
                <Field id="offer-currency" label="Currency">
                  <select
                    id="offer-currency"
                    value={offerForm.currency}
                    onChange={(e) => setOfferForm({ ...offerForm, currency: e.target.value })}
                    className="input"
                  >
                    {["INR", "USD", "EUR", "GBP", "AED", "SGD"].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="offer-fixed" label="Fixed Annual CTC" required>
                  <input
                    id="offer-fixed"
                    required
                    type="number"
                    min="1"
                    value={offerForm.fixed_ctc}
                    onChange={(e) => setOfferForm({ ...offerForm, fixed_ctc: e.target.value })}
                    className="input tabular-nums"
                  />
                </Field>
                <Field id="offer-variable" label="Variable Pay" hint="Leave empty or 0 if none.">
                  <input
                    id="offer-variable"
                    type="number"
                    min="0"
                    value={offerForm.variable_ctc}
                    onChange={(e) => setOfferForm({ ...offerForm, variable_ctc: e.target.value })}
                    className="input tabular-nums"
                  />
                </Field>
                <Field id="offer-bonus" label="Joining Bonus" hint="Leave empty or 0 if none.">
                  <input
                    id="offer-bonus"
                    type="number"
                    min="0"
                    value={offerForm.bonus}
                    onChange={(e) => setOfferForm({ ...offerForm, bonus: e.target.value })}
                    className="input tabular-nums"
                  />
                </Field>
                <Field id="offer-esop" label="ESOP / Equity Details" hint="Optional" className="sm:col-span-2">
                  <input
                    id="offer-esop"
                    value={offerForm.esop_details}
                    onChange={(e) => setOfferForm({ ...offerForm, esop_details: e.target.value })}
                    placeholder="e.g., 4,000 RSUs vesting over 4 years"
                    className="input"
                  />
                </Field>
              </div>
            </Section>

            <Section id="step-joining" number={4} title="Joining information" description="Dates, validity and any extra terms.">
              <div className="grid sm:grid-cols-2 gap-4">
                <Field id="offer-joining" label="Joining Date" hint="Optional">
                  <input
                    id="offer-joining"
                    type="date"
                    value={offerForm.joining_date}
                    onChange={(e) => setOfferForm({ ...offerForm, joining_date: e.target.value })}
                    className="input"
                  />
                </Field>
                <Field id="offer-validity" label="Offer Validity (Days)" hint="1 to 180 days. Defaults to 14.">
                  <input
                    id="offer-validity"
                    type="number"
                    min="1"
                    max="180"
                    value={offerForm.offer_expiry_days}
                    onChange={(e) => setOfferForm({ ...offerForm, offer_expiry_days: e.target.value })}
                    className="input tabular-nums"
                  />
                </Field>
                <Field id="offer-terms" label="Additional Terms" hint="Optional. Included in the signed PDF." className="sm:col-span-2">
                  <textarea
                    id="offer-terms"
                    rows={4}
                    value={offerForm.additional_terms}
                    onChange={(e) => setOfferForm({ ...offerForm, additional_terms: e.target.value })}
                    className="input h-auto py-2.5 resize-y"
                  />
                </Field>
              </div>
            </Section>

            <Section id="step-review" number={5} title="Final review" description="This is what will be signed. Check it carefully.">
              <div className="grid md:grid-cols-2 gap-x-8">
                <dl>
                  <ReviewRow label="Candidate" value={offerForm.candidate_name || dash} />
                  <ReviewRow label="Email" value={offerForm.candidate_email || dash} />
                  <ReviewRow label="Job title" value={offerForm.role_title || dash} />
                  <ReviewRow label="Department" value={offerForm.department || dash} />
                  <ReviewRow label="Employment type" value={EMPLOYMENT_LABEL[offerForm.employment_type] || offerForm.employment_type} />
                  <ReviewRow label="Location" value={offerForm.location || dash} />
                  <ReviewRow label="Issuer" value={org.name} />
                </dl>
                <dl>
                  <ReviewRow label="Fixed annual CTC" value={formatMoney(Number(offerForm.fixed_ctc || 0), offerForm.currency)} />
                  <ReviewRow label="Variable pay" value={formatMoney(Number(offerForm.variable_ctc || 0), offerForm.currency)} />
                  <ReviewRow label="Joining bonus" value={formatMoney(Number(offerForm.bonus || 0), offerForm.currency)} />
                  <ReviewRow label="ESOP / equity" value={offerForm.esop_details || dash} />
                  <ReviewRow label="Joining date" value={offerForm.joining_date || dash} />
                  <ReviewRow label="Valid for" value={`${offerForm.offer_expiry_days || 14} day(s)`} />
                  <ReviewRow label="Additional terms" value={offerForm.additional_terms || dash} />
                </dl>
              </div>

              <div className="mt-5 rounded-xl bg-lavender/60 p-4 flex items-center justify-between gap-4 flex-wrap">
                <p className="text-sm font-semibold text-navy">Total compensation</p>
                <p className="font-display text-2xl font-bold text-navy tabular-nums">
                  {formatMoney(totalComp, offerForm.currency)}
                </p>
              </div>

              <ul className="mt-5 space-y-2 text-sm text-on-surface-variant">
                {[
                  "The offer PDF is generated from the details above.",
                  "The PDF is hashed with SHA-256 and signed with your organization's Ed25519 key.",
                  "A signed offer cannot be edited afterwards, only revoked.",
                ].map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-emerald flex-shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-6 space-y-3">
                <button type="submit" disabled={issueMutation.isPending} className="btn-primary btn-lg w-full sm:w-auto">
                  <Lock className="w-4 h-4" />
                  {issueMutation.isPending ? "Generating PDF & Signing..." : "Generate PDF & sign offer"}
                </button>
                {issueMutation.isPending && <ProgressBar label="Generating the PDF, hashing and signing with Ed25519..." />}
              </div>
            </Section>
          </form>
        </div>
      )}
    </div>
  );
}
