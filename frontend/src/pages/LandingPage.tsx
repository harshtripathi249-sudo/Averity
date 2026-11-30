import { useEffect, useRef, useState, type CSSProperties } from "react";
import type React from "react";
import { Link } from "react-router-dom";
import {
  ShieldCheck,
  Lock,
  Fingerprint,
  Share2,
  CheckCircle2,
  ArrowRight,
  FileSearch,
  Building2,
  FileWarning,
  Scale,
  EyeOff,
  Eye,
  Hash,
  PenTool,
  QrCode,
  SlidersHorizontal,
  Undo2,
  Flag,
  History,
  Vault,
  UserCheck,
  Clock,
  KeyRound,
  Link2,
  Timer,
  Ban,
  type LucideIcon,
} from "lucide-react";
import { StatusDot } from "../components/ui";
import { OpeningScrollReveal } from "../components/OpeningScrollReveal";
import { Reveal, WordReveal, useParallax, useSpotlight } from "../components/motion";

const WORD_STAGGER = 90;

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function SpotCard({ className = "", children }: { className?: string; children: React.ReactNode }) {
  const spot = useSpotlight();
  return (
    <div {...spot} className={`spotlight ${className}`}>
      {children}
    </div>
  );
}

function SectionHeading({
  eyebrow,
  title,
  subtitle,
  light = false,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  light?: boolean;
}) {
  return (
    <Reveal className="max-w-2xl mx-auto text-center">
      <p className={`eyebrow mb-4 ${light ? "!text-indigo-100" : ""}`}>{eyebrow}</p>
      <h2
        className={`font-display text-3xl sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1] font-extrabold tracking-tight ${
          light ? "text-white" : "text-navy"
        }`}
      >
        <WordReveal text={title} />
      </h2>
      {subtitle && (
        <p className={`mt-4 text-base leading-relaxed ${light ? "text-white/75" : "text-on-surface-variant"}`}>
          {subtitle}
        </p>
      )}
    </Reveal>
  );
}

// ---- Hero -----------------------------------------------------------------------------------

const LINE_1 = ["Trust", "Every", "Offer."];
const LINE_2 = ["Share", "Only", "What", "Matters."];

function HeroHeadline() {
  return (
    <h1
      aria-label="Trust Every Offer. Share Only What Matters."
      className="font-display text-5xl sm:text-6xl lg:text-[4.5rem] font-extrabold tracking-tight leading-[1.04] text-navy"
    >
      <span className="block">
        <WordReveal text={LINE_1.join(" ")} stagger={WORD_STAGGER} />
      </span>
      <span className="block text-indigo pb-1">
        <WordReveal
          text={LINE_2.join(" ")}
         
          stagger={WORD_STAGGER}
          baseDelay={LINE_1.length * WORD_STAGGER}
        />
      </span>
    </h1>
  );
}

/** Deterministic QR-style illustration (not a scannable code). */
function QrIllustration({ className = "" }: { className?: string }) {
  const n = 15;
  const cells: Array<{ x: number; y: number }> = [];
  const inFinder = (x: number, y: number) =>
    (x < 5 && y < 5) || (x >= n - 5 && y < 5) || (x < 5 && y >= n - 5);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (inFinder(x, y)) continue;
      if ((x * 7 + y * 13 + ((x * y) % 5) + ((x ^ y) % 3)) % 3 === 0) cells.push({ x, y });
    }
  }
  const finder = (fx: number, fy: number) => (
    <g key={`${fx}-${fy}`}>
      <rect x={fx} y={fy} width={4} height={4} rx={0.6} fill="#17233B" />
      <rect x={fx + 0.8} y={fy + 0.8} width={2.4} height={2.4} rx={0.3} fill="#fff" />
      <rect x={fx + 1.4} y={fy + 1.4} width={1.2} height={1.2} rx={0.2} fill="#635BDB" />
    </g>
  );
  return (
    <svg viewBox="0 0 15 15" className={className} role="img" aria-label="Illustrative QR code">
      {cells.map((c) => (
        <rect key={`${c.x}-${c.y}`} x={c.x + 0.1} y={c.y + 0.1} width={0.8} height={0.8} rx={0.15} fill="#17233B" />
      ))}
      {finder(0, 0)}
      {finder(n - 4, 0)}
      {finder(0, n - 4)}
    </svg>
  );
}

function DrawnCheck({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden>
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={24}
        className="animate-draw-check"
      />
    </svg>
  );
}

function HeroIllustration() {
  return (
    <div className="relative mx-auto w-full max-w-md lg:max-w-none lg:pl-6">
      <div className="animate-float">
        <div className="card shadow-lift p-5 sm:p-6 transition-transform duration-500 ease-out hover:-translate-y-1.5 hover:rotate-[-0.6deg]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-wider text-on-surface-variant">
                Sample - illustrative data
              </p>
              <p className="font-display text-lg font-bold text-navy mt-1 truncate">Senior Backend Engineer</p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-mint text-emerald-700 text-[11px] font-bold tracking-wide px-2.5 py-1 flex-shrink-0">
              <StatusDot tone="good" />
              VERIFIED
              <DrawnCheck />
            </span>
          </div>

          <div className="mt-5 flex items-center gap-4">
            <div className="flex-1 min-w-0 panel-muted p-4">
              <p className="text-xs text-on-surface-variant">Fixed CTC</p>
              <p className="font-display text-2xl sm:text-3xl font-extrabold text-navy tabular-nums mt-0.5">
                ₹38,00,000
              </p>
              <p className="text-[11px] text-on-surface-variant mt-1">per annum</p>
            </div>
            <div className="w-24 h-24 sm:w-28 sm:h-28 flex-shrink-0 rounded-xl border border-outline-variant bg-white p-2">
              <QrIllustration className="w-full h-full" />
            </div>
          </div>

          <ul className="mt-5 divide-y divide-outline-variant/50 text-sm">
            <li className="flex items-center justify-between gap-3 py-2.5">
              <span className="flex items-center gap-2 text-navy font-medium">
                <Hash className="w-4 h-4 text-indigo" /> SHA-256 match
              </span>
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-xs text-on-surface-variant truncate">9f2c41a7…e03b</span>
                <CheckCircle2 className="w-4 h-4 text-emerald flex-shrink-0" />
              </span>
            </li>
            <li className="flex items-center justify-between gap-3 py-2.5">
              <span className="flex items-center gap-2 text-navy font-medium">
                <Building2 className="w-4 h-4 text-indigo" /> Employer identity
              </span>
              <span className="flex items-center gap-2">
                <span aria-hidden className="h-3 w-16 rounded bg-navy/25 blur-[3px]" />
                <span className="flex items-center gap-1 text-xs font-semibold text-on-surface-variant">
                  <Lock className="w-3.5 h-3.5" /> Private
                </span>
              </span>
            </li>
            <li className="flex items-center justify-between gap-3 py-2.5">
              <span className="flex items-center gap-2 text-navy font-medium">
                <PenTool className="w-4 h-4 text-indigo" /> Ed25519 signature valid
              </span>
              <CheckCircle2 className="w-4 h-4 text-emerald flex-shrink-0" />
            </li>
          </ul>
        </div>
      </div>

      <div
        className="absolute -top-4 right-2 sm:-right-3 card shadow-soft px-3 py-1.5 flex items-center gap-1.5 text-xs font-semibold text-navy animate-float"
        style={{ animationDelay: "-2s" }}
      >
        <Clock className="w-3.5 h-3.5 text-indigo" /> Link expires in 24h
      </div>
      <div
        className="absolute -bottom-4 left-2 lg:left-0 card shadow-soft px-3 py-1.5 flex items-center gap-1.5 text-xs font-semibold text-navy animate-float"
        style={{ animationDelay: "-4s" }}
      >
        <Eye className="w-3.5 h-3.5 text-emerald" /> 2 of 3 views
      </div>
    </div>
  );
}

// ---- Content --------------------------------------------------------------------------------

const NAV_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#how", label: "How it works" },
  { href: "#privacy", label: "Privacy" },
  { href: "#security", label: "Security" },
];

const TRUST_FACTS: Array<{ icon: LucideIcon; label: string }> = [
  { icon: PenTool, label: "Ed25519 signatures" },
  { icon: Hash, label: "SHA-256 integrity" },
  { icon: UserCheck, label: "Candidate-controlled sharing" },
];

const PROBLEMS: Array<{ icon: LucideIcon; title: string; desc: string }> = [
  {
    icon: FileWarning,
    title: "Fake or manipulated offer letters",
    desc: "A PDF is easy to edit and hard to check by eye. Candidates and recruiters often have no reliable way to tell whether an offer letter is the one the company actually issued.",
  },
  {
    icon: Scale,
    title: "Unreliable competing offer verification",
    desc: "Recruiters are asked to match competing offers they cannot confirm. Verification today usually means phone calls, screenshots and trust.",
  },
  {
    icon: EyeOff,
    title: "Exposure of confidential salary information",
    desc: "Proving one number often means forwarding the whole letter, including the employer, every pay component and personal details the recipient never needed.",
  },
];

const STEPS: Array<{ icon: LucideIcon; title: string; desc: string }> = [
  {
    icon: Building2,
    title: "Company issues an offer",
    desc: "A verified organization creates the offer for a candidate.",
  },
  {
    icon: Fingerprint,
    title: "AVerity cryptographically signs it",
    desc: "The PDF is hashed with SHA-256 and signed with Ed25519, with a QR code embedded.",
  },
  {
    icon: Vault,
    title: "Candidate stores the offer securely",
    desc: "The offer lives in the candidate's vault, under their control.",
  },
  {
    icon: FileSearch,
    title: "Recruiter verifies its authenticity",
    desc: "Scan the QR code or upload the PDF to check the hash and signature.",
  },
  {
    icon: Share2,
    title: "Candidate shares selected compensation details",
    desc: "Only the chosen fields are disclosed, through a time-bound, revocable link.",
  },
];

function WorkflowSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLOListElement>(null);
  const stepRefs = useRef<Array<HTMLLIElement | null>>([]);

  // Scroll-linked rail. Writes one CSS variable + toggles data-active on steps; React never re-renders.
  useEffect(() => {
    const section = sectionRef.current;
    const rail = railRef.current;
    if (!section || !rail) return;

    const apply = (progress: number) => {
      rail.style.setProperty("--p", progress.toFixed(4));
      stepRefs.current.forEach((el, i) => {
        if (!el) return;
        const on = progress >= i / (STEPS.length - 1) - 0.04;
        if (on !== el.hasAttribute("data-active")) el.toggleAttribute("data-active", on);
      });
    };

    if (prefersReducedMotion()) {
      apply(1);
      return;
    }

    let raf = 0;
    let visible = false;
    const update = () => {
      raf = 0;
      const r = rail.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      // 0 when the rail's top reaches 75% of the viewport, 1 when its bottom reaches 60%.
      const start = vh * 0.75;
      const end = vh * 0.6;
      const p = (start - r.top) / Math.max(1, r.height + start - end);
      apply(Math.min(1, Math.max(0, p)));
    };
    const onScroll = () => {
      if (visible && !raf) raf = requestAnimationFrame(update);
    };
    const io = new IntersectionObserver(
      ([e]) => {
        visible = e.isIntersecting;
        if (visible) onScroll();
      },
      { rootMargin: "20% 0px" }
    );
    io.observe(section);
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      io.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <section
      id="how"
      ref={sectionRef}
      className="relative scroll-mt-20 py-24 sm:py-32 bg-white border-y border-outline-variant/40 overflow-hidden"
    >
      <div aria-hidden className="absolute inset-0 bg-grid opacity-40 [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
      <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
        <SectionHeading
          eyebrow="Workflow"
          title="How AVerity works"
          subtitle="Cryptographic integrity from company issuance to selective candidate disclosure."
        />
        <ol ref={railRef} className="workflow-rail relative mt-16 grid gap-9 lg:grid-cols-5 lg:gap-5" style={{ "--p": 0 } as CSSProperties}>
          <span aria-hidden className="hidden lg:block absolute top-6 left-[10%] right-[10%] h-[3px] rounded-full bg-outline-variant/35" />
          <span
            aria-hidden
            className="hidden lg:block absolute top-6 left-[10%] right-[10%] h-[3px] rounded-full origin-left bg-gradient-to-r from-indigo via-secondary to-emerald will-change-transform"
            style={{ transform: "scaleX(var(--p))" }}
          />
          <span aria-hidden className="lg:hidden absolute left-6 top-6 bottom-6 w-[3px] rounded-full bg-outline-variant/35" />
          <span
            aria-hidden
            className="lg:hidden absolute left-6 top-6 bottom-6 w-[3px] rounded-full origin-top bg-gradient-to-b from-indigo via-secondary to-emerald will-change-transform"
            style={{ transform: "scaleY(var(--p))" }}
          />
          {STEPS.map(({ icon: Icon, title, desc }, i) => (
            <li
              key={title}
              ref={(el) => {
                stepRefs.current[i] = el;
              }}
              className="step group relative"
            >
              <Reveal delay={i * 90} className="flex gap-4 lg:flex-col lg:items-center lg:text-center lg:gap-0">
                <div className="step-node relative flex-shrink-0 w-12 h-12 rounded-full border bg-white text-indigo border-indigo-100 shadow-soft flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                  <span className="step-badge absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-navy text-white text-[10px] font-bold flex items-center justify-center">
                    {i + 1}
                  </span>
                </div>
                <div className="min-w-0 lg:mt-5">
                  <h3 className="font-display text-base font-bold text-navy leading-snug">{title}</h3>
                  <p className="text-sm text-on-surface-variant mt-1.5 leading-relaxed">{desc}</p>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const FEATURES: Array<{ icon: LucideIcon; title: string; desc: string }> = [
  {
    icon: Hash,
    title: "SHA-256 document integrity",
    desc: "Every issued PDF is fingerprinted. Any change to the file produces a different hash and fails the check.",
  },
  {
    icon: PenTool,
    title: "Ed25519 digital signatures",
    desc: "Offers are signed with the issuing organization's key, so authenticity can be checked against its public key.",
  },
  {
    icon: FileSearch,
    title: "PDF forensic analysis",
    desc: "Metadata and structure are inspected for signs of editing. Indicators are advisory, not proof of fraud.",
  },
  {
    icon: QrCode,
    title: "QR-based verification",
    desc: "Each offer carries a QR code that opens its verification page directly, with no account needed to check it.",
  },
  {
    icon: SlidersHorizontal,
    title: "Consent-controlled sharing",
    desc: "Candidates pick exactly which compensation fields a recipient can see. Everything else stays hidden.",
  },
  {
    icon: Undo2,
    title: "Revocable access",
    desc: "Share links expire, have view limits, and can be revoked by the candidate at any moment.",
  },
  {
    icon: Flag,
    title: "Fraud reporting",
    desc: "Suspicious offers or recruiters can be reported with evidence. Every report is human-reviewed.",
  },
  {
    icon: History,
    title: "Activity and audit history",
    desc: "Key actions are recorded in a hash-chained, tamper-evident log, so changes to history are detectable.",
  },
];

const PRIVACY_POINTS: Array<{ icon: LucideIcon; title: string; desc: string }> = [
  {
    icon: SlidersHorizontal,
    title: "Field-level consent",
    desc: "Share Fixed CTC alone, or add other components. You decide field by field.",
  },
  {
    icon: Link2,
    title: "Recipient-bound links",
    desc: "Each share link is created for a specific recipient rather than posted publicly.",
  },
  {
    icon: Timer,
    title: "Expiry and view limits",
    desc: "Links stop working after the time window or the number of views you set.",
  },
  {
    icon: Ban,
    title: "Instant revocation",
    desc: "Changed your mind? Revoke a link and access ends immediately.",
  },
];

const SECURITY_FACTS: Array<{ icon: LucideIcon; text: string }> = [
  { icon: KeyRound, text: "Private keys never leave the server and are encrypted at rest." },
  { icon: Hash, text: "Only a hash of each share link is stored, never the link itself." },
  { icon: UserCheck, text: "Organizations are verified by a human moderator before they can issue offers." },
  { icon: History, text: "An append-only, hash-chained audit log makes tampering evident." },
];

function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span
        className={`w-9 h-9 rounded-xl flex items-center justify-center ${
          light ? "bg-white/10" : "bg-navy"
        }`}
      >
        <ShieldCheck className="w-5 h-5 text-white" />
      </span>
      <span className={`font-display text-lg font-extrabold tracking-tight ${light ? "text-white" : "text-navy"}`}>
        AVerity
      </span>
    </span>
  );
}

function SampleShareCard() {
  return (
    <div className="rounded-2xl bg-white text-navy shadow-lift p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] font-mono uppercase tracking-wider text-on-surface-variant">
          Sample - illustrative data
        </p>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-mint text-emerald-700 text-[11px] font-bold px-2.5 py-1">
          <CheckCircle2 className="w-3.5 h-3.5" /> Verified offer
        </span>
      </div>
      <p className="font-display text-lg font-bold mt-2">Shared compensation</p>

      <dl className="mt-4 space-y-2.5 text-sm">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-container-low px-4 py-3">
          <dt className="flex items-center gap-2 font-medium">
            <Eye className="w-4 h-4 text-emerald" /> Fixed CTC
          </dt>
          <dd className="font-display text-lg font-extrabold tabular-nums">₹38,00,000</dd>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-container-low px-4 py-3">
          <dt className="font-medium">Variable pay</dt>
          <dd className="flex items-center gap-2">
            <span aria-hidden className="h-3 w-14 rounded bg-navy/25 blur-[3px]" />
            <span className="flex items-center gap-1 text-xs font-semibold text-on-surface-variant">
              <EyeOff className="w-3.5 h-3.5" /> Hidden by candidate
            </span>
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-container-low px-4 py-3">
          <dt className="font-medium">Employer identity</dt>
          <dd className="flex items-center gap-2">
            <span aria-hidden className="h-3.5 w-20 rounded-sm bg-navy" />
            <span className="flex items-center gap-1 text-xs font-semibold text-on-surface-variant">
              <Lock className="w-3.5 h-3.5" /> Redacted
            </span>
          </dd>
        </div>
      </dl>

      <div className="mt-5 pt-4 border-t border-outline-variant/60">
        <p className="text-xs text-on-surface-variant flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 flex-shrink-0" />
          Access expires in 23h 41m - 1 of 3 views used
        </p>
        <div
          className="mt-2 h-1 w-full rounded-full bg-lavender overflow-hidden"
          role="img"
          aria-label="1 of 3 views used"
        >
          <div className="h-full w-1/3 rounded-full bg-indigo" />
        </div>
      </div>
    </div>
  );
}

// ---- Page -----------------------------------------------------------------------------------

function PrivacySection() {
  const sectionRef = useRef<HTMLElement>(null);
  const [activeIdx, setActiveIdx] = useState<number>(-1);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let rafId = 0;

    const update = () => {
      const el = sectionRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const vh = window.innerHeight || 800;
        const start = vh * 0.78;
        const end = vh * 0.18;
        const raw = (start - rect.top) / Math.max(1, start - end + rect.height * 0.45);
        const progress = Math.min(1, Math.max(0, raw));

        if (progress <= 0.02 || progress >= 0.99) {
          setActiveIdx(-1);
        } else {
          const nextIdx = Math.min(
            PRIVACY_POINTS.length - 1,
            Math.floor(progress * PRIVACY_POINTS.length)
          );
          setActiveIdx((prev) => (prev !== nextIdx ? nextIdx : prev));
        }
      }
      rafId = 0;
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <section id="privacy" ref={sectionRef} className="scroll-mt-20 px-4 sm:px-6">
      <div className="grain relative max-w-6xl mx-auto rounded-3xl bg-navy text-white overflow-hidden px-6 py-14 sm:px-10 sm:py-16 lg:px-14 shadow-lift">
        <div aria-hidden className="absolute inset-0 pointer-events-none">
          <div className="absolute -top-32 -right-20 w-96 h-96 rounded-full bg-indigo blur-3xl opacity-30" />
          <div className="absolute -bottom-40 -left-20 w-96 h-96 rounded-full bg-emerald blur-3xl opacity-15" />
        </div>
        <div className="relative grid lg:grid-cols-2 gap-12 items-center">
          <Reveal>
            <p className="eyebrow !text-indigo-100 mb-3">Privacy by consent</p>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              Your offer. Your information. Your choice.
            </h2>
            <ul className="mt-8 space-y-4">
              {PRIVACY_POINTS.map(({ icon: Icon, title, desc }, i) => {
                const isActive = activeIdx === i;
                return (
                  <li
                    key={title}
                    className={`flex gap-3.5 rounded-xl p-2.5 -mx-2.5 transition-all duration-300 ${
                      isActive
                        ? "bg-white/[0.09] ring-1 ring-[#6ffbbe]/50 shadow-[0_0_24px_rgba(111,251,190,0.18)]"
                        : "bg-transparent"
                    }`}
                  >
                    <span
                      className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 transition-all duration-300 ${
                        isActive
                          ? "bg-[#6ffbbe]/25 text-[#6ffbbe] ring-1 ring-[#6ffbbe]/70 shadow-[0_0_18px_rgba(111,251,190,0.55)] animate-nudge-shake"
                          : "bg-white/10 text-mint"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div>
                      <p className={`font-semibold transition-colors ${isActive ? "text-[#6ffbbe]" : "text-white"}`}>
                        {title}
                      </p>
                      <p className="text-sm text-white/75 mt-0.5 leading-relaxed">{desc}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-7 text-sm text-white/70 leading-relaxed border-l-2 border-amber pl-3.5">
              Honest limit: shared views carry a watermark that deters forwarding, but it cannot prevent
              screenshots.
            </p>
          </Reveal>
          <Reveal delay={120} variant="left" className="lg:sticky lg:top-28 self-start">
            <div key={activeIdx} className={activeIdx >= 0 ? "animate-card-wobble" : ""}>
              <SampleShareCard />
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

export function LandingPage() {
  const progressBarRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [activeSection, setActiveSection] = useState<string>("");
  const parallaxRef = useParallax<HTMLElement>();
  // Page progress rail + header state. One passive listener, rAF-throttled, geometry cached on resize.
  useEffect(() => {
    let raf = 0;
    let maxScroll = 1;
    const measure = () => {
      maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    };
    const update = () => {
      raf = 0;
      const y = window.scrollY;
      if (progressBarRef.current) progressBarRef.current.style.transform = `scaleX(${Math.min(1, y / maxScroll)})`;
      headerRef.current?.toggleAttribute("data-scrolled", y > 8);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    measure();
    update();
    const ro = new ResizeObserver(() => {
      measure();
      onScroll();
    });
    ro.observe(document.body);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Scroll-spy for the nav: highlights the section crossing the middle of the viewport.
  useEffect(() => {
    const targets = NAV_LINKS.map((l) => document.querySelector(l.href)).filter(Boolean) as Element[];
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActiveSection(`#${e.target.id}`);
      },
      { rootMargin: "-45% 0px -50% 0px" }
    );
    targets.forEach((t) => io.observe(t));
    return () => io.disconnect();
  }, []);

  const headlineMs = (LINE_1.length + LINE_2.length) * WORD_STAGGER; // ~630ms

  return (
    <div className="page-enter min-h-screen bg-surface text-on-surface flex flex-col overflow-x-clip scroll-smooth">
      {/* Opening Brand Reveal & Live Scroll Animation */}
      <OpeningScrollReveal />

      {/* A. Navigation */}
      <header ref={headerRef} className="landing-header sticky top-0 z-30 border-b border-outline-variant/40 bg-white/80 backdrop-blur-xl">
        <div
          ref={progressBarRef}
          aria-hidden
          className="absolute bottom-0 left-0 right-0 h-[2px] origin-left bg-gradient-to-r from-indigo via-emerald to-indigo will-change-transform"
          style={{ transform: "scaleX(0)" }}
        />
        <div className="max-w-6xl mx-auto h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <a href="#top" aria-label="AVerity home">
            <Logo />
          </a>
          <nav aria-label="Primary" className="hidden md:flex items-center gap-7">
            {NAV_LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                aria-current={activeSection === l.href ? "true" : undefined}
                className="nav-link text-sm font-medium text-on-surface-variant hover:text-navy transition-colors"
              >
                {l.label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Link to="/login" className="btn-ghost btn-sm">
              Sign in
            </Link>
            <Link to="/register" className="btn-primary btn-sm">
              Get started
            </Link>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* B. Hero */}
        <section id="hero-main" ref={parallaxRef} className="relative scroll-mt-16">
          <div aria-hidden className="absolute inset-0 bg-grid pointer-events-none opacity-70" />
          <div aria-hidden className="absolute inset-0 overflow-hidden pointer-events-none">
            <div data-parallax="-0.12" className="absolute -top-24 -left-24 w-[26rem] h-[26rem]">
              <div className="w-full h-full rounded-full bg-lavender blur-3xl opacity-70 animate-drift" />
            </div>
            <div data-parallax="0.1" className="absolute top-32 -right-24 w-[24rem] h-[24rem]">
              <div
                className="w-full h-full rounded-full bg-mint blur-3xl opacity-60 animate-drift"
                style={{ animationDelay: "-6s" }}
              />
            </div>
            <div
              className="absolute -bottom-32 left-1/3 w-[22rem] h-[22rem] rounded-full bg-indigo-100 blur-3xl opacity-40 animate-drift"
              style={{ animationDelay: "-11s" }}
            />
            <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-b from-transparent to-surface" />
          </div>

          <div className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-20 sm:pt-20 lg:pt-24 lg:pb-28 grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-14 lg:gap-10 items-center">
            <div className="min-w-0">
              <Reveal>
                <p className="eyebrow mb-6">CRYPTOGRAPHIC OFFER VERIFICATION</p>
              </Reveal>
              <HeroHeadline />
              <Reveal delay={headlineMs}>
                <p className="mt-6 max-w-xl text-base sm:text-lg text-on-surface-variant leading-relaxed">
                  Verify employment offers cryptographically, identify suspicious document manipulation, and share
                  selected compensation details without exposing your complete offer letter.
                </p>
              </Reveal>
              <Reveal delay={headlineMs + 120} className="mt-8 flex flex-col sm:flex-row gap-3">
                <Link to="/register" className="btn-primary btn-lg justify-center">
                  Open Candidate Vault <ArrowRight className="w-4 h-4" />
                </Link>
                <Link to="/login" className="btn-secondary btn-lg justify-center">
                  Employer &amp; HR Console
                </Link>
              </Reveal>
              <Reveal delay={headlineMs + 240}>
                <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-sm text-on-surface-variant">
                  {TRUST_FACTS.map(({ icon: Icon, label }) => (
                    <li key={label} className="flex items-center gap-2 font-medium">
                      <Icon className="w-4 h-4 text-emerald" /> {label}
                    </li>
                  ))}
                </ul>
              </Reveal>
            </div>

            <Reveal variant="scale" delay={200}>
              <div data-parallax="-0.04">
                <HeroIllustration />
              </div>
            </Reveal>
          </div>
        </section>

        {/* C. Why */}
        <section id="why" className="scroll-mt-20 py-24 sm:py-32">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <SectionHeading
              eyebrow="The problem"
              title="Recruitment deserves better trust."
              subtitle="Offer letters move as ordinary PDFs. That leaves three gaps that hurt candidates and employers alike."
            />
            <div className="mt-12 grid md:grid-cols-3 gap-5">
              {PROBLEMS.map(({ icon: Icon, title, desc }, i) => (
                <Reveal key={title} delay={i * 90} className="h-full">
                  <SpotCard className="card card-hover card-pad h-full">
                    <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="font-display text-lg font-bold text-navy mt-4">{title}</h3>
                    <p className="text-sm text-on-surface-variant mt-2 leading-relaxed">{desc}</p>
                  </SpotCard>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* D. How it works (scroll-driven left-to-right progress bar) */}
        <WorkflowSection />

        {/* E. Features */}
        <section id="features" className="scroll-mt-20 py-24 sm:py-32">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <SectionHeading
              eyebrow="Features"
              title="Everything needed to trust an offer"
              subtitle="Verification for recruiters, control for candidates, and an honest account of what each check can and cannot tell you."
            />
            <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {FEATURES.map(({ icon: Icon, title, desc }, i) => (
                <Reveal key={title} delay={(i % 4) * 80} className="h-full">
                  <SpotCard className="card card-hover p-5 h-full group">
                    <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center transition-colors group-hover:bg-indigo group-hover:text-white">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="font-display text-[15px] font-bold text-navy mt-4">{title}</h3>
                    <p className="text-sm text-on-surface-variant mt-1.5 leading-relaxed">{desc}</p>
                  </SpotCard>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* F. Privacy */}
        <PrivacySection />

        {/* Security */}
        <section id="security" className="scroll-mt-20 py-24 sm:py-32">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <SectionHeading eyebrow="Security" title="Built on verifiable foundations" />
            <div className="mt-10 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {SECURITY_FACTS.map(({ icon: Icon, text }, i) => (
                <Reveal key={text} delay={i * 80} className="h-full">
                  <div className="panel-muted p-5 h-full flex gap-3">
                    <Icon className="w-5 h-5 text-emerald flex-shrink-0 mt-0.5" />
                    <p className="text-sm text-navy leading-relaxed">{text}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* G. Final CTA */}
        <section className="px-4 sm:px-6 pb-20 sm:pb-24">
          <Reveal className="max-w-6xl mx-auto">
            <div className="relative overflow-hidden rounded-3xl border border-indigo-100 bg-gradient-to-br from-lavender via-white to-mint px-6 py-14 sm:px-12 text-center">
              <div aria-hidden className="absolute inset-0 bg-grid opacity-50 pointer-events-none" />
              <div className="relative">
                <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-navy">
                  Trust every offer, starting with yours.
                </h2>
                <p className="mt-3 text-base text-on-surface-variant max-w-xl mx-auto">
                  Create a candidate vault, or sign in to issue and verify offers for your organization.
                </p>
                <div className="mt-8 flex flex-col sm:flex-row justify-center gap-3">
                  <Link to="/register" className="btn-primary btn-lg justify-center">
                    Get started <ArrowRight className="w-4 h-4" />
                  </Link>
                  <Link to="/login" className="btn-secondary btn-lg justify-center">
                    Sign in
                  </Link>
                </div>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-outline-variant/40 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 grid gap-10 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
          <div className="max-w-sm">
            <Logo />
            <p className="mt-4 text-sm text-on-surface-variant leading-relaxed">
              AVerity is a cryptographic offer verification platform that lets candidates prove compensation
              details without exposing their complete offer letter.
            </p>
          </div>
          <nav aria-label="Product">
            <p className="text-sm font-bold text-navy">Product</p>
            <ul className="mt-3 space-y-2 text-sm">
              {NAV_LINKS.map((l) => (
                <li key={l.href}>
                  <a href={l.href} className="text-on-surface-variant hover:text-indigo transition-colors">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Account">
            <p className="text-sm font-bold text-navy">Account</p>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <Link to="/login" className="text-on-surface-variant hover:text-indigo transition-colors">
                  Sign in
                </Link>
              </li>
              <li>
                <Link to="/register" className="text-on-surface-variant hover:text-indigo transition-colors">
                  Get started
                </Link>
              </li>
            </ul>
          </nav>
        </div>
        <div className="border-t border-outline-variant/40">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-on-surface-variant">
            <span>Built for a hackathon MVP. Sample data on this page is illustrative.</span>
            <span>Designed with India DPDP Act 2023 privacy principles in mind.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
