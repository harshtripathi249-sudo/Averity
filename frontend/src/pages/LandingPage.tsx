import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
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

const INTRO_KEY = "averity_intro_played";
const WORD_STAGGER = 90;

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function delayStyle(ms: number): CSSProperties {
  return { animationDelay: `${ms}ms`, animationFillMode: "both" };
}

/** Fades children up the first time they scroll into view. Respects reduced motion. */
function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(
    () => prefersReducedMotion() || typeof IntersectionObserver === "undefined"
  );
  useEffect(() => {
    if (shown) return;
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown]);
  return (
    <div
      ref={ref}
      className={`${className} ${shown ? "animate-fade-up" : "opacity-0"}`}
      style={shown && delay ? delayStyle(delay) : undefined}
    >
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
      <p className={`eyebrow mb-3 ${light ? "!text-indigo-100" : ""}`}>{eyebrow}</p>
      <h2
        className={`font-display text-3xl sm:text-4xl font-extrabold tracking-tight ${
          light ? "text-white" : "text-navy"
        }`}
      >
        {title}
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

function HeroHeadline({ animate }: { animate: boolean }) {
  const renderWords = (words: string[], offset: number) =>
    words.map((word, i) => (
      <span key={word + i}>
        <span
          className={`inline-block ${animate ? "animate-fade-up" : ""}`}
          style={animate ? delayStyle((offset + i) * WORD_STAGGER) : undefined}
        >
          {word}
        </span>
        {i < words.length - 1 ? " " : ""}
      </span>
    ));
  return (
    <h1
      aria-label="Trust Every Offer. Share Only What Matters."
      className="font-display text-5xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight leading-[1.05] text-navy"
    >
      <span aria-hidden className="block">
        {renderWords(LINE_1, 0)}
      </span>
      <span aria-hidden className="block text-indigo">
        {renderWords(LINE_2, LINE_1.length)}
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

export function LandingPage() {
  const [playIntro] = useState(() => {
    if (prefersReducedMotion()) return false;
    try {
      return sessionStorage.getItem(INTRO_KEY) !== "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(INTRO_KEY, "1");
    } catch {
      /* storage unavailable: the intro simply replays */
    }
  }, []);

  const headlineMs = (LINE_1.length + LINE_2.length) * WORD_STAGGER; // ~630ms
  const after = (extra: number) => (playIntro ? delayStyle(headlineMs + extra) : undefined);
  const lead = playIntro ? "animate-fade-up" : "";

  return (
    <div className="page-enter min-h-screen bg-surface text-on-surface flex flex-col overflow-x-hidden scroll-smooth">
      {/* A. Navigation */}
      <header className="sticky top-0 z-30 border-b border-outline-variant/40 bg-white/75 backdrop-blur-md">
        <div className="max-w-6xl mx-auto h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <a href="#top" aria-label="AVerity home">
            <Logo />
          </a>
          <nav aria-label="Primary" className="hidden md:flex items-center gap-7">
            {NAV_LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                className="text-sm font-medium text-on-surface-variant hover:text-navy transition-colors"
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
        <section className="relative">
          <div aria-hidden className="absolute inset-0 bg-grid pointer-events-none opacity-70" />
          <div aria-hidden className="absolute inset-0 overflow-hidden pointer-events-none">
            <div className="absolute -top-24 -left-24 w-[26rem] h-[26rem] rounded-full bg-lavender blur-3xl opacity-70 animate-drift" />
            <div
              className="absolute top-32 -right-24 w-[24rem] h-[24rem] rounded-full bg-mint blur-3xl opacity-60 animate-drift"
              style={{ animationDelay: "-6s" }}
            />
            <div
              className="absolute -bottom-32 left-1/3 w-[22rem] h-[22rem] rounded-full bg-indigo-100 blur-3xl opacity-40 animate-drift"
              style={{ animationDelay: "-11s" }}
            />
            <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-b from-transparent to-surface" />
          </div>

          <div className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-20 sm:pt-20 lg:pt-24 lg:pb-28 grid lg:grid-cols-[1.1fr_0.9fr] gap-14 lg:gap-10 items-center">
            <div className="min-w-0">
              <p className="eyebrow mb-5">CRYPTOGRAPHIC OFFER VERIFICATION</p>
              <HeroHeadline animate={playIntro} />
              <p
                className={`mt-6 max-w-xl text-base sm:text-lg text-on-surface-variant leading-relaxed ${lead}`}
                style={after(0)}
              >
                Verify employment offers cryptographically, identify suspicious document manipulation, and share
                selected compensation details without exposing your complete offer letter.
              </p>
              <div className={`mt-8 flex flex-col sm:flex-row gap-3 ${lead}`} style={after(120)}>
                <Link to="/register" className="btn-primary btn-lg justify-center">
                  Open Candidate Vault <ArrowRight className="w-4 h-4" />
                </Link>
                <Link to="/login" className="btn-secondary btn-lg justify-center">
                  Employer &amp; HR Console
                </Link>
              </div>
              <ul
                className={`mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-sm text-on-surface-variant ${lead}`}
                style={after(240)}
              >
                {TRUST_FACTS.map(({ icon: Icon, label }) => (
                  <li key={label} className="flex items-center gap-2 font-medium">
                    <Icon className="w-4 h-4 text-emerald" /> {label}
                  </li>
                ))}
              </ul>
            </div>

            <div className={playIntro ? "animate-fade-in" : ""} style={playIntro ? delayStyle(250) : undefined}>
              <HeroIllustration />
            </div>
          </div>
        </section>

        {/* C. Why */}
        <section id="why" className="scroll-mt-20 py-20 sm:py-24">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <SectionHeading
              eyebrow="The problem"
              title="Recruitment deserves better trust."
              subtitle="Offer letters move as ordinary PDFs. That leaves three gaps that hurt candidates and employers alike."
            />
            <div className="mt-12 grid md:grid-cols-3 gap-5">
              {PROBLEMS.map(({ icon: Icon, title, desc }, i) => (
                <Reveal key={title} delay={i * 90} className="h-full">
                  <div className="card card-hover card-pad h-full">
                    <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="font-display text-lg font-bold text-navy mt-4">{title}</h3>
                    <p className="text-sm text-on-surface-variant mt-2 leading-relaxed">{desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* D. How it works */}
        <section id="how" className="scroll-mt-20 py-20 sm:py-24 bg-white border-y border-outline-variant/40">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <SectionHeading
              eyebrow="Workflow"
              title="How AVerity works"
              subtitle="Cryptographic integrity from company issuance to selective candidate disclosure."
            />
            <ol className="relative mt-14 grid gap-8 lg:grid-cols-5 lg:gap-5">
              <span
                aria-hidden
                className="hidden lg:block absolute top-6 left-[10%] right-[10%] h-px bg-gradient-to-r from-indigo-100 via-indigo to-mint"
              />
              <span
                aria-hidden
                className="lg:hidden absolute left-6 top-6 bottom-6 w-px bg-gradient-to-b from-indigo-100 via-indigo to-mint"
              />
              {STEPS.map(({ icon: Icon, title, desc }, i) => (
                <li key={title} className="relative">
                  <Reveal delay={i * 110} className="flex gap-4 lg:flex-col lg:items-center lg:text-center lg:gap-0">
                    <div className="relative flex-shrink-0 w-12 h-12 rounded-full bg-white border border-indigo-100 shadow-soft text-indigo flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                      <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-navy text-white text-[10px] font-bold flex items-center justify-center">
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

        {/* E. Features */}
        <section id="features" className="scroll-mt-20 py-20 sm:py-24">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <SectionHeading
              eyebrow="Features"
              title="Everything needed to trust an offer"
              subtitle="Verification for recruiters, control for candidates, and an honest account of what each check can and cannot tell you."
            />
            <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {FEATURES.map(({ icon: Icon, title, desc }, i) => (
                <Reveal key={title} delay={(i % 4) * 80} className="h-full">
                  <div className="card card-hover p-5 h-full group">
                    <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center transition-colors group-hover:bg-indigo group-hover:text-white">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="font-display text-[15px] font-bold text-navy mt-4">{title}</h3>
                    <p className="text-sm text-on-surface-variant mt-1.5 leading-relaxed">{desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* F. Privacy */}
        <section id="privacy" className="scroll-mt-20 px-4 sm:px-6">
          <div className="relative max-w-6xl mx-auto rounded-3xl bg-navy text-white overflow-hidden px-6 py-14 sm:px-10 sm:py-16 lg:px-14">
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
                <ul className="mt-8 space-y-5">
                  {PRIVACY_POINTS.map(({ icon: Icon, title, desc }) => (
                    <li key={title} className="flex gap-3.5">
                      <span className="w-9 h-9 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0">
                        <Icon className="w-4 h-4 text-mint" />
                      </span>
                      <div>
                        <p className="font-semibold text-white">{title}</p>
                        <p className="text-sm text-white/75 mt-0.5 leading-relaxed">{desc}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                <p className="mt-8 text-sm text-white/70 leading-relaxed border-l-2 border-amber pl-3.5">
                  Honest limit: shared views carry a watermark that deters forwarding, but it cannot prevent
                  screenshots.
                </p>
              </Reveal>
              <Reveal delay={120}>
                <SampleShareCard />
              </Reveal>
            </div>
          </div>
        </section>

        {/* Security */}
        <section id="security" className="scroll-mt-20 py-20 sm:py-24">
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
