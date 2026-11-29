import React, { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Building2,
  Check,
  Eye,
  EyeOff,
  FileCheck2,
  Fingerprint,
  Gavel,
  Lock,
  ShieldCheck,
  User as UserIcon,
  Users,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../services/api";
import { firebaseConfigured, signInWithGoogle } from "../services/firebase";
import { UserRole } from "../types/api";

type SelfRegisterRole = Extract<UserRole, "CANDIDATE" | "HR" | "COMPANY_ADMIN">;

const ROLE_OPTIONS: {
  value: SelfRegisterRole;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    value: "CANDIDATE",
    title: "Candidate",
    description: "Verify offers and share selected details",
    icon: UserIcon,
  },
  {
    value: "HR",
    title: "HR Recruiter",
    description: "Verify documents, request consent, issue offers for your company",
    icon: Users,
  },
  {
    value: "COMPANY_ADMIN",
    title: "Company Admin",
    description: "Register your organization and issue signed offers",
    icon: Building2,
  },
];

const DEMO_ACCOUNTS: {
  label: string;
  email: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { label: "Candidate", email: "rohan.deshmukh@example.in", icon: UserIcon },
  { label: "Company Admin", email: "admin@razorpay-demo.in", icon: Building2 },
  { label: "HR Recruiter", email: "hr@stripe-demo.in", icon: Users },
  { label: "Moderator", email: "moderator@averity.trust", icon: Gavel },
];

const FACTS = ["Ed25519 signed offers", "SHA-256 file integrity", "Consent-controlled sharing"];

function Logo({ dark }: { dark?: boolean }) {
  return (
    <Link
      to="/"
      aria-label="AVerity home"
      className="inline-flex items-center gap-2.5 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
    >
      <span
        className={`flex h-9 w-9 items-center justify-center rounded-xl ${
          dark ? "bg-white/10 ring-1 ring-white/15" : "bg-navy"
        }`}
      >
        <ShieldCheck className="h-5 w-5 text-tertiary-fixed" aria-hidden="true" />
      </span>
      <span className={`font-display text-lg font-extrabold tracking-tight ${dark ? "text-white" : "text-navy"}`}>
        AVerity
      </span>
    </Link>
  );
}

function SecurityIllustration() {
  return (
    <div className="relative mx-auto flex h-64 w-full max-w-sm items-center justify-center" aria-hidden="true">
      <svg viewBox="0 0 320 320" className="absolute inset-0 h-full w-full" fill="none">
        <circle cx="160" cy="160" r="150" stroke="white" strokeOpacity="0.06" />
        <circle cx="160" cy="160" r="112" stroke="white" strokeOpacity="0.1" strokeDasharray="3 7" />
        <circle cx="160" cy="160" r="74" stroke="white" strokeOpacity="0.16" />
        <circle cx="160" cy="10" r="4" fill="#635BDB" />
        <circle cx="272" cy="160" r="4" fill="#DDF7EC" fillOpacity="0.9" />
        <circle cx="86" cy="160" r="3" fill="white" fillOpacity="0.5" />
        <circle cx="160" cy="272" r="3" fill="#635BDB" fillOpacity="0.8" />
      </svg>

      <div className="relative w-56 animate-float rounded-2xl border border-white/15 bg-white/10 p-4 shadow-lift backdrop-blur-md">
        <div className="flex items-center justify-between">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo">
            <Lock className="h-4 w-4 text-white" />
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-mint px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
            <Check className="h-3 w-3" /> Verified
          </span>
        </div>
        <div className="mt-4 space-y-2">
          <div className="h-2 w-3/4 rounded-full bg-white/30" />
          <div className="h-2 w-1/2 rounded-full bg-white/20" />
        </div>
        <div className="mt-4 flex items-center gap-2 border-t border-white/10 pt-3">
          <Fingerprint className="h-4 w-4 text-tertiary-fixed" />
          <span className="font-mono text-[11px] tracking-wider text-white/70">sig · ed25519</span>
        </div>
      </div>

      <span className="absolute right-6 top-8 flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/10 backdrop-blur">
        <FileCheck2 className="h-4 w-4 text-white/80" />
      </span>
      <span className="absolute bottom-8 left-6 flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/10 backdrop-blur">
        <ShieldCheck className="h-4 w-4 text-tertiary-fixed" />
      </span>
    </div>
  );
}

function RuleCheck({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className={`flex items-center gap-1.5 text-xs ${ok ? "text-emerald-700" : "text-on-surface-variant"}`}>
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors ${
          ok ? "bg-mint" : "bg-surface-container-low ring-1 ring-outline-variant"
        }`}
        aria-hidden="true"
      >
        {ok && <Check className="h-3 w-3" />}
      </span>
      <span>
        {children}
        <span className="sr-only">{ok ? " (met)" : " (not met yet)"}</span>
      </span>
    </li>
  );
}

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const { login, register, refreshUser, loginWithFirebase } = useAuth();

  const handleGoogle = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const idToken = await signInWithGoogle();
      // The selected role is used only if this Google account has no AVerity account yet.
      const signedIn = await loginWithFirebase(idToken, mode === "register" ? role : "CANDIDATE");
      if (signedIn.role === "COMPANY_ADMIN" && !signedIn.organization_id) navigate("/app/issue", { replace: true });
      else redirectAfterAuth();
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        setError(err instanceof Error ? err.message : "Google sign-in failed");
      }
    } finally {
      setSubmitting(false);
    }
  };
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<UserRole>("CANDIDATE");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showResetNote, setShowResetNote] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [orgDomain, setOrgDomain] = useState("");
  const [orgEmail, setOrgEmail] = useState("");
  const [orgRegistrationId, setOrgRegistrationId] = useState("");

  // Where the visitor was heading before being asked to sign in (same-app paths only).
  const from = (location.state as { from?: string } | null)?.from;
  const redirectAfterAuth = () => {
    navigate(from && from.startsWith("/") && !from.startsWith("//") ? from : "/app/dashboard", { replace: true });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "login") await login(email, password);
      else await register(email, password, fullName, role);

      if (mode === "register" && role === "COMPANY_ADMIN") {
        // The account already exists at this point. If creating the organization fails,
        // do not block: send the admin to the page that has the organization form.
        try {
          await apiRequest("/api/v1/organizations", {
            method: "POST",
            body: JSON.stringify({
              name: orgName.trim(),
              domain: orgDomain.trim(),
              official_email: orgEmail.trim(),
              registration_identifier: orgRegistrationId.trim() || null,
              country: "India",
            }),
          });
          await refreshUser();
        } catch {
          navigate("/app/issue", { replace: true });
          return;
        }
      }
      redirectAfterAuth();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  };

  const quickFillDemo = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword("AverityDemo#2026");
  };

  const isLogin = mode === "login";
  const hasLength = password.length >= 8;
  const hasLetter = /[A-Za-z]/.test(password);
  const hasDigit = /\d/.test(password);

  return (
    <div className="min-h-screen bg-surface lg:flex">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-navy lg:flex lg:w-[45%] lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div className="bg-grid pointer-events-none absolute inset-0 opacity-10" aria-hidden="true" />
        <div
          className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 animate-drift rounded-full bg-indigo/40 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-28 -right-20 h-96 w-96 animate-drift rounded-full bg-emerald/30 blur-3xl"
          aria-hidden="true"
        />

        <div className="relative">
          <Logo dark />
        </div>

        <div className="relative">
          <SecurityIllustration />
        </div>

        <div className="relative max-w-md">
          <p className="font-display text-4xl font-extrabold leading-tight tracking-tight text-white">
            Trust Every Offer.
            <span className="block text-tertiary-fixed">Share Only What Matters.</span>
          </p>
          <p className="mt-4 text-sm leading-relaxed text-white/70">
            Verified organizations sign every offer cryptographically, so anyone can check that a document is
            authentic and unaltered. Candidates decide exactly which details are shared, and with whom.
          </p>
          <ul className="mt-6 space-y-2.5">
            {FACTS.map((fact) => (
              <li key={fact} className="flex items-center gap-2.5 text-sm text-white/85">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald/25" aria-hidden="true">
                  <Check className="h-3 w-3 text-tertiary-fixed" />
                </span>
                {fact}
              </li>
            ))}
          </ul>
        </div>
      </aside>

      {/* Form panel */}
      <main className="flex min-h-screen flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6 lg:py-12">
        <div className="page-enter w-full max-w-md">
          <div className="mb-6 flex items-center justify-between lg:hidden">
            <Logo />
          </div>

          <div className="card card-pad">
            <p className="eyebrow">{isLogin ? "Welcome back" : "Get started"}</p>
            <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-navy">
              {isLogin ? "Sign in to AVerity" : "Create your AVerity account"}
            </h1>
            <p className="mt-1.5 text-sm text-on-surface-variant">
              {isLogin
                ? "Access your offer vault, verifications and consent requests."
                : "Cryptographic offer verification and privacy-preserving sharing."}
            </p>

            {error && (
              <div className="alert-error mt-5" role="alert">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-5">
              {!isLogin && (
                <>
                  <fieldset>
                    <legend className="label">Account role</legend>
                    <div role="radiogroup" aria-label="Account role" className="grid gap-2">
                      {ROLE_OPTIONS.map((option) => {
                        const selected = role === option.value;
                        const Icon = option.icon;
                        return (
                          <label
                            key={option.value}
                            className={`relative flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-all focus-within:ring-2 focus-within:ring-indigo/40 ${
                              selected
                                ? "border-indigo bg-indigo-50 shadow-soft"
                                : "border-outline-variant bg-white hover:border-indigo/50"
                            }`}
                          >
                            <input
                              type="radio"
                              name="account-role"
                              value={option.value}
                              checked={selected}
                              onChange={() => setRole(option.value)}
                              className="sr-only"
                            />
                            <span
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                                selected ? "bg-indigo text-white" : "bg-surface-container-low text-navy"
                              }`}
                              aria-hidden="true"
                            >
                              <Icon className="h-4 w-4" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-semibold text-navy">{option.title}</span>
                              <span className="block text-xs leading-snug text-on-surface-variant">
                                {option.description}
                              </span>
                            </span>
                            <span
                              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                selected ? "border-indigo bg-indigo text-white" : "border-outline-variant bg-white"
                              }`}
                              aria-hidden="true"
                            >
                              {selected && <Check className="h-3 w-3" />}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <p className="help mt-2">
                      Moderator accounts are provisioned by AVerity and cannot be self-registered.
                    </p>
                  </fieldset>

                  <div>
                    <label htmlFor="auth-full-name" className="label">
                      Full name
                    </label>
                    <input
                      id="auth-full-name"
                      type="text"
                      required
                      autoComplete="name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Rohan Deshmukh"
                      className="input"
                    />
                  </div>
                </>
              )}

              <div>
                <label htmlFor="auth-email" className="label">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.in"
                  className="input"
                />
              </div>

              <div>
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor="auth-password" className="label">
                    Password
                  </label>
                  {isLogin && (
                    <button
                      type="button"
                      onClick={() => setShowResetNote((v) => !v)}
                      aria-expanded={showResetNote}
                      aria-controls="auth-reset-note"
                      className="mb-1.5 rounded text-xs font-semibold text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo/40"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={isLogin ? "current-password" : "new-password"}
                    aria-describedby={isLogin ? undefined : "auth-password-rules"}
                    placeholder={isLogin ? "Your password" : "At least 8 characters, with a letter and a digit"}
                    className="input pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-on-surface-variant hover:text-navy focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo/40"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {!isLogin && (
                  <ul id="auth-password-rules" className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5" aria-live="polite">
                    <RuleCheck ok={hasLength}>At least 8 characters</RuleCheck>
                    <RuleCheck ok={hasLetter}>A letter</RuleCheck>
                    <RuleCheck ok={hasDigit}>A digit</RuleCheck>
                  </ul>
                )}
                {isLogin && showResetNote && (
                  <div id="auth-reset-note" className="alert-info mt-3 animate-fade-in">
                    Password reset is not available in this build because no email provider is configured. Ask an
                    administrator, or use a demo account in development.
                  </div>
                )}
              </div>

              {!isLogin && role === "COMPANY_ADMIN" && (
                <fieldset className="panel-muted animate-fade-in space-y-4 p-4">
                  <legend className="sr-only">Organization</legend>
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-indigo" aria-hidden="true" />
                    <h2 className="section-title">Organization</h2>
                  </div>
                  <div>
                    <label htmlFor="auth-org-name" className="label">
                      Organization name
                    </label>
                    <input
                      id="auth-org-name"
                      type="text"
                      required
                      autoComplete="organization"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      placeholder="e.g., Acme Technologies Pvt Ltd"
                      className="input"
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="auth-org-domain" className="label">
                        Corporate domain
                      </label>
                      <input
                        id="auth-org-domain"
                        type="text"
                        required
                        value={orgDomain}
                        onChange={(e) => setOrgDomain(e.target.value)}
                        placeholder="e.g. acme.in"
                        className="input"
                      />
                    </div>
                    <div>
                      <label htmlFor="auth-org-reg" className="label">
                        Registration ID / CIN <span className="font-normal text-on-surface-variant">(optional)</span>
                      </label>
                      <input
                        id="auth-org-reg"
                        type="text"
                        value={orgRegistrationId}
                        onChange={(e) => setOrgRegistrationId(e.target.value)}
                        className="input font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="auth-org-email" className="label">
                      Official contact email
                    </label>
                    <input
                      id="auth-org-email"
                      type="email"
                      required
                      value={orgEmail}
                      onChange={(e) => setOrgEmail(e.target.value)}
                      placeholder="hr@acme.in"
                      className="input"
                    />
                  </div>
                  <p className="help">
                    Your organization starts as PENDING and can issue offers after AVerity Trust &amp; Safety verifies
                    it.
                  </p>
                </fieldset>
              )}

              <button type="submit" disabled={submitting} className="btn-primary btn-lg w-full">
                {submitting
                  ? isLogin
                    ? "Signing in..."
                    : "Creating account..."
                  : isLogin
                    ? "Sign In"
                    : "Create Account"}
              </button>

              {isLogin && (
                <p className="text-center text-xs text-on-surface-variant">
                  Sessions last 8 hours and end when you close the tab.
                </p>
              )}
            </form>

            {firebaseConfigured && (
              <div className="mt-5">
                <div className="flex items-center gap-3 text-[11px] text-on-surface-variant">
                  <span className="h-px flex-1 bg-outline-variant" />
                  or
                  <span className="h-px flex-1 bg-outline-variant" />
                </div>
                <button type="button" onClick={() => void handleGoogle()} disabled={submitting} className="btn-secondary btn-lg w-full mt-4">
                  <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden>
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.18a11 11 0 0 0 0 9.86l3.66-2.84z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
                  </svg>
                  Continue with Google
                </button>
                {!isLogin && (
                  <p className="help text-center">
                    A new Google account is created with the role selected above
                    {role === "COMPANY_ADMIN" ? "; you will register your organization on the next page." : "."}
                  </p>
                )}
              </div>
            )}

            {/* Demo accounts are seeded by the backend only when APP_ENV=development, and this
                shortcut is compiled out of production builds. */}
            {mode === "login" && import.meta.env.DEV && (
              <div className="mt-6 rounded-xl border border-dashed border-amber bg-amber-100/40 p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-amber-800">
                  Demo accounts - development only
                </p>
                <p className="mt-1 text-xs text-on-surface-variant">
                  Select a role to fill in its seeded credentials, then sign in.
                </p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {DEMO_ACCOUNTS.map((account) => {
                    const Icon = account.icon;
                    return (
                      <button
                        key={account.email}
                        type="button"
                        onClick={() => quickFillDemo(account.email)}
                        className="flex min-w-0 items-center gap-2.5 rounded-lg border border-outline-variant bg-white p-2.5 text-left transition-colors hover:border-indigo/50 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo/40"
                      >
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-container-low text-navy"
                          aria-hidden="true"
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-navy">{account.label}</span>
                          <span className="block truncate font-mono text-[11px] text-on-surface-variant">
                            {account.email}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-col items-center gap-3 text-sm text-on-surface-variant sm:flex-row sm:justify-between">
            <p>
              {isLogin ? (
                <>
                  New to AVerity?{" "}
                  <Link to="/register" className="font-semibold text-indigo-700 hover:underline">
                    Create an account
                  </Link>
                </>
              ) : (
                <>
                  Already have an account?{" "}
                  <Link to="/login" className="font-semibold text-indigo-700 hover:underline">
                    Sign in
                  </Link>
                </>
              )}
            </p>
            <Link to="/" className="inline-flex items-center gap-1.5 font-medium hover:text-navy">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to home
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
