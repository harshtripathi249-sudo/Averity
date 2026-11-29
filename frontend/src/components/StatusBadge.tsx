import { CheckCircle2, AlertTriangle, ShieldAlert, HelpCircle, Ban, Clock } from "lucide-react";

interface BadgeStyle {
  bg: string;
  border: string;
  text: string;
}

const SUCCESS: BadgeStyle = { bg: "bg-mint", border: "border-emerald/25", text: "text-emerald-700" };
const DANGER: BadgeStyle = { bg: "bg-coral", border: "border-coral-600/25", text: "text-coral-800" };
const WARN: BadgeStyle = { bg: "bg-amber-100", border: "border-amber/60", text: "text-amber-800" };
const INFO: BadgeStyle = { bg: "bg-lavender", border: "border-indigo/25", text: "text-indigo-700" };
const NEUTRAL: BadgeStyle = {
  bg: "bg-surface-container-low",
  border: "border-outline-variant",
  text: "text-on-surface-variant",
};

const STATUS_STYLES: Record<string, BadgeStyle> = {
  VERIFIED: SUCCESS,
  ACTIVE: SUCCESS,
  CONFIRMED: SUCCESS,
  GRANTED: SUCCESS,
  TAMPERED: DANGER,
  REVOKED: DANGER,
  REJECTED: DANGER,
  SUSPICIOUS: WARN,
  PENDING: WARN,
  SUBMITTED: INFO,
  EXPIRED: NEUTRAL,
  UNVERIFIED: NEUTRAL,
};

// Statuses that share the look of one of the base styles above.
const STATUS_ALIASES: Record<string, string> = {
  ACCEPTED: "VERIFIED",
  RESOLVED: "VERIFIED",
  PASSED: "VERIFIED",
  FAILED: "TAMPERED",
  SUSPENDED: "REVOKED",
  DECLINED: "REVOKED",
  CONFIRMED_RESTRICTED: "REVOKED",
  UNDER_REVIEW: "PENDING",
  NEEDS_MORE_INFORMATION: "PENDING",
  RESPONSE_REQUESTED: "PENDING",
  APPEALED: "PENDING",
  ROTATED: "EXPIRED",
  VIEW_LIMIT_REACHED: "EXPIRED",
  NOT_PERFORMED: "UNVERIFIED",
  UNREGISTERED_UPLOAD: "UNVERIFIED",
  INFO: "SUBMITTED",
};

export function StatusBadge({ status }: { status: string }) {
  const label = (status || "UNVERIFIED").toUpperCase();
  const key = STATUS_ALIASES[label] || label;
  const style = STATUS_STYLES[key] || STATUS_STYLES.UNVERIFIED;

  const Icon =
    key === "VERIFIED" || key === "ACTIVE" || key === "CONFIRMED" || key === "GRANTED"
      ? CheckCircle2
      : key === "TAMPERED"
        ? ShieldAlert
        : key === "SUSPICIOUS" || key === "PENDING"
          ? AlertTriangle
          : key === "REVOKED" || key === "REJECTED"
            ? Ban
            : key === "EXPIRED"
              ? Clock
              : HelpCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold tracking-wide whitespace-nowrap ${style.bg} ${style.border} ${style.text}`}
    >
      <Icon className="w-3.5 h-3.5 flex-shrink-0" aria-hidden />
      <span>{label.replace(/_/g, " ")}</span>
    </span>
  );
}

export function formatMoney(amount: number | string | null | undefined, currency = "INR"): string {
  const num = Number(amount || 0);
  try {
    return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(num);
  } catch {
    return `${currency} ${num.toLocaleString()}`;
  }
}

export function formatINR(amount: number | string | null | undefined): string {
  return formatMoney(amount, "INR");
}

export function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  // The API returns UTC; values from SQLite may lack the zone suffix.
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

export function parseApiDate(value: string): Date {
  return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
}
