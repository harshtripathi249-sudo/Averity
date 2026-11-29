// Shared UI primitives for the AVerity design system. Styling comes from the component classes
// in index.css (.btn-primary, .card, .input ...) and the tokens in tailwind.config.js.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, X, type LucideIcon } from "lucide-react";

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-1.5">{eyebrow}</p>}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 flex-shrink-0">{actions}</div>}
    </div>
  );
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div aria-hidden className={`skeleton ${className}`} />;
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center text-center py-12 px-6 animate-fade-in">
      <div className="w-14 h-14 rounded-2xl bg-lavender text-indigo flex items-center justify-center mb-4">
        <Icon className="w-6 h-6" />
      </div>
      <p className="font-display text-base font-bold text-navy">{title}</p>
      {description && <p className="text-sm text-on-surface-variant mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Counts up to `value` once on mount / when the value changes. Real data only. */
export function AnimatedNumber({ value, duration = 700 }: { value: number; duration?: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !Number.isFinite(value)) {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const begin = from.current;
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(begin + (value - begin) * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return <span className="tabular-nums">{shown.toLocaleString()}</span>;
}

/** Indeterminate progress bar for uploads and verification. */
export function ProgressBar({ label }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-1.5">
      {label && <p className="text-xs font-medium text-on-surface-variant">{label}</p>}
      <div className="h-1.5 w-full rounded-full bg-lavender overflow-hidden">
        <div className="h-full w-2/5 rounded-full bg-indigo animate-progress" />
      </div>
    </div>
  );
}

/** Pulsing status dot: green = verified/live, amber = pending. */
export function StatusDot({ tone = "good" }: { tone?: "good" | "warn" | "bad" }) {
  const color = tone === "good" ? "bg-emerald" : tone === "warn" ? "bg-amber" : "bg-coral-600";
  return (
    <span className="relative inline-flex w-2.5 h-2.5">
      <span className={`absolute inset-0 rounded-full ${color} animate-pulse-ring`} />
      <span className={`relative w-2.5 h-2.5 rounded-full ${color}`} />
    </span>
  );
}

// ---- Toasts ---------------------------------------------------------------------------------

type ToastTone = "success" | "error";
interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}
const ToastContext = createContext<(message: string, tone?: ToastTone) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (message: string, tone: ToastTone = "success") => {
      const id = nextId.current++;
      setToasts((t) => [...t.slice(-3), { id, tone, message }]);
      window.setTimeout(() => dismiss(id), tone === "error" ? 7000 : 4500);
    },
    [dismiss]
  );
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 w-[min(92vw,22rem)]" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "error" ? "alert" : "status"}
            className="card p-3.5 flex items-start gap-2.5 shadow-lift animate-fade-up"
          >
            {t.tone === "success" ? (
              <CheckCircle2 className="w-5 h-5 text-emerald flex-shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-coral-600 flex-shrink-0" />
            )}
            <p className="text-sm text-navy flex-1">{t.message}</p>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="text-outline hover:text-navy">
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** const toast = useToast(); toast("Saved"); toast("Failed", "error"); */
export function useToast() {
  return useContext(ToastContext);
}
