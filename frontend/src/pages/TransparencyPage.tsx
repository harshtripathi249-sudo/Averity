import { useQuery } from "@tanstack/react-query";
import { BarChart3, Scale, Building2, ShieldCheck } from "lucide-react";
import { apiRequest } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { formatINR, StatusBadge } from "../components/StatusBadge";

interface TransparencyBenchmark {
  organization_name: string;
  role_title: string;
  verified_offer_count: number;
  avg_fixed_ctc: number;
  min_fixed_ctc: number;
  max_fixed_ctc: number;
  currency: string;
}

interface TransparencyResponse {
  benchmarks: TransparencyBenchmark[];
  verdict_trends: {
    total: number;
    verified: number;
    tampered: number;
    suspicious: number;
    unverified: number;
    revoked_or_expired: number;
  };
  verified_organizations_count: number;
}

interface OfferComparisonRow {
  id: string;
  offer_reference: string;
  organization_name: string;
  role_title: string;
  location: string;
  fixed_ctc: number;
  variable_ctc: number;
  bonus: number;
  total_ctc: number;
  esop_details?: string | null;
  joining_date?: string | null;
  offer_status: string;
  verification_verdict: string;
  currency: string;
}

export function TransparencyPage() {
  const { user } = useAuth();

  const { data: transparency, isLoading } = useQuery({
    queryKey: ["transparency-dashboard"],
    queryFn: () => apiRequest<TransparencyResponse>("/api/v1/dashboard/transparency"),
  });

  const { data: comparisons = [] } = useQuery({
    queryKey: ["compare-offers"],
    queryFn: () => apiRequest<OfferComparisonRow[]>("/api/v1/dashboard/compare-offers"),
    enabled: user?.role === "CANDIDATE",
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-on-surface">Transparency &amp; Compensation Benchmarks</h1>
        <p className="text-sm text-on-surface-variant">
          Aggregated verified offer statistics by company and role. No candidate PII or confidential documents are exposed.
        </p>
      </div>

      {/* Platform Integrity Summary */}
      {transparency && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/30 shadow-sm">
            <p className="text-[11px] font-bold uppercase text-on-surface-variant">Verified Organizations</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{transparency.verified_organizations_count}</p>
          </div>
          <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/30 shadow-sm">
            <p className="text-[11px] font-bold uppercase text-on-surface-variant">Total Verifications</p>
            <p className="text-2xl font-bold tabular-nums mt-1">{transparency.verdict_trends.total}</p>
          </div>
          <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/30 shadow-sm">
            <p className="text-[11px] font-bold uppercase text-on-tertiary-container">Verified Authentic</p>
            <p className="text-2xl font-bold tabular-nums text-on-tertiary-container mt-1">
              {transparency.verdict_trends.verified}
            </p>
          </div>
          <div className="bg-surface-container-lowest rounded-xl p-4 border border-outline-variant/30 shadow-sm">
            <p className="text-[11px] font-bold uppercase text-error">Tampered / Suspicious</p>
            <p className="text-2xl font-bold tabular-nums text-error mt-1">
              {transparency.verdict_trends.tampered + transparency.verdict_trends.suspicious}
            </p>
          </div>
        </div>
      )}

      {/* Candidate Side-by-Side Offer Comparison */}
      {user?.role === "CANDIDATE" && (
        <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/40 p-6 space-y-4 shadow-sm">
          <div className="flex items-center gap-2">
            <Scale className="w-5 h-5 text-secondary" />
            <div>
              <h2 className="text-base font-semibold">My Side-by-Side Compensation Comparison</h2>
              <p className="text-xs text-on-surface-variant">
                Compare your offers across Fixed CTC, Variable, Bonus, ESOPs, and cryptographic status.
              </p>
            </div>
          </div>

          {comparisons.length === 0 ? (
            <p className="text-xs text-on-surface-variant bg-surface-container-low/50 p-4 rounded-xl">
              No offers in your vault yet to compare.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-surface-container-low/60 text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                    <th className="py-2.5 px-3">Company &amp; Role</th>
                    <th className="py-2.5 px-3">Fixed CTC</th>
                    <th className="py-2.5 px-3">Variable</th>
                    <th className="py-2.5 px-3">Bonus</th>
                    <th className="py-2.5 px-3">Total CTC</th>
                    <th className="py-2.5 px-3">Integrity</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {comparisons.map((row) => (
                    <tr key={row.id} className="hover:bg-surface-container-low/30">
                      <td className="py-3 px-3">
                        <p className="font-semibold">{row.role_title}</p>
                        <p className="text-xs text-on-surface-variant">
                          {row.organization_name} • {row.location}
                        </p>
                        {row.esop_details && (
                          <p className="text-[11px] text-secondary mt-0.5">ESOP: {row.esop_details}</p>
                        )}
                      </td>
                      <td className="py-3 px-3 font-semibold tabular-nums">{formatINR(row.fixed_ctc)}</td>
                      <td className="py-3 px-3 tabular-nums text-on-surface-variant">{formatINR(row.variable_ctc)}</td>
                      <td className="py-3 px-3 tabular-nums text-on-surface-variant">{formatINR(row.bonus)}</td>
                      <td className="py-3 px-3 font-bold tabular-nums text-secondary">{formatINR(row.total_ctc)}</td>
                      <td className="py-3 px-3">
                        <StatusBadge status={row.verification_verdict} />
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge status={row.offer_status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Anonymized Company & Role Benchmarks */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/40 p-6 space-y-4 shadow-sm">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-secondary" />
          <div>
            <h2 className="text-base font-semibold">Verified Offers by Company &amp; Role (Anonymized)</h2>
            <p className="text-xs text-on-surface-variant">
              Derived exclusively from cryptographically verified, non-revoked offers.
            </p>
          </div>
        </div>

        {isLoading ? (
          <p className="text-sm text-on-surface-variant">Loading transparency metrics...</p>
        ) : !transparency || transparency.benchmarks.length === 0 ? (
          <p className="text-sm text-on-surface-variant bg-surface-container-low/50 p-4 rounded-xl">
            No verified offers recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-surface-container-low/60 text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                  <th className="py-2.5 px-3">Verified Organization</th>
                  <th className="py-2.5 px-3">Role Title</th>
                  <th className="py-2.5 px-3">Verified Offers</th>
                  <th className="py-2.5 px-3">Min Fixed CTC</th>
                  <th className="py-2.5 px-3">Avg Fixed CTC</th>
                  <th className="py-2.5 px-3">Max Fixed CTC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {transparency.benchmarks.map((b, idx) => (
                  <tr key={idx} className="hover:bg-surface-container-low/30">
                    <td className="py-3 px-3 font-semibold flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-secondary flex-shrink-0" />
                      <span>{b.organization_name}</span>
                    </td>
                    <td className="py-3 px-3">{b.role_title}</td>
                    <td className="py-3 px-3">
                      <span className="inline-flex items-center gap-1 font-mono text-xs bg-[#ECFDF5] text-[#065F46] px-2 py-0.5 rounded-full font-semibold">
                        <ShieldCheck className="w-3.5 h-3.5" /> {b.verified_offer_count}
                      </span>
                    </td>
                    <td className="py-3 px-3 tabular-nums">{formatINR(b.min_fixed_ctc)}</td>
                    <td className="py-3 px-3 font-bold tabular-nums">{formatINR(b.avg_fixed_ctc)}</td>
                    <td className="py-3 px-3 tabular-nums">{formatINR(b.max_fixed_ctc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
