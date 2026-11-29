import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutGrid,
  BarChart3,
  Lock,
  Fingerprint,
  Share2,
  ShieldAlert,
  History,
  Settings,
  Building2,
  FilePlus2,
  Users,
  ShieldCheck,
  Bell,
  LogOut,
  Menu,
  X,
  Search,
  ChevronRight,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../services/api";
import { NotificationItem } from "../types/api";
import { formatDateTime } from "../components/StatusBadge";
import { StatusDot } from "../components/ui";
import { AssistantWidget } from "../components/AssistantWidget";

interface NavItem {
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
}

function getNavItems(role: string): NavItem[] {
  if (role === "CANDIDATE") {
    return [
      { label: "Overview", path: "/app/dashboard", icon: LayoutGrid },
      { label: "My Offers", path: "/app/offers", icon: Lock },
      { label: "Verify Offer", path: "/app/verify", icon: Fingerprint },
      { label: "Shared Access", path: "/app/consent", icon: Share2 },
      { label: "Transparency", path: "/app/transparency", icon: BarChart3 },
      { label: "Fraud Reports", path: "/app/reports", icon: ShieldAlert },
      { label: "Activity", path: "/app/activity", icon: History },
      { label: "Settings", path: "/app/settings", icon: Settings },
    ];
  }
  if (role === "HR" || role === "COMPANY_ADMIN") {
    return [
      { label: "Overview", path: "/app/dashboard", icon: LayoutGrid },
      { label: "Issue Offer", path: "/app/issue", icon: FilePlus2 },
      { label: "Issued Offers", path: "/app/offers", icon: Lock },
      { label: "Verify Document", path: "/app/verify", icon: Fingerprint },
      { label: "Consent & Shares", path: "/app/consent", icon: Share2 },
      { label: "Transparency", path: "/app/transparency", icon: BarChart3 },
      { label: "Organization", path: "/app/organization", icon: Building2 },
      { label: "Fraud Reports", path: "/app/reports", icon: ShieldAlert },
      { label: role === "COMPANY_ADMIN" ? "Audit Logs" : "Activity", path: "/app/activity", icon: History },
      { label: "Settings", path: "/app/settings", icon: Settings },
    ];
  }
  return [
    { label: "Overview", path: "/app/dashboard", icon: LayoutGrid },
    { label: "Review Queue", path: "/app/moderation", icon: ShieldCheck },
    { label: "Organizations", path: "/app/organizations", icon: Building2 },
    { label: "Restricted Registry", path: "/app/registry", icon: Users },
    { label: "Verify Document", path: "/app/verify", icon: Fingerprint },
    { label: "Audit Logs", path: "/app/activity", icon: History },
    { label: "Settings", path: "/app/settings", icon: Settings },
  ];
}

function initialsOf(name: string, email: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return (email || "?").slice(0, 2).toUpperCase();
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const notifRef = useRef<HTMLDivElement>(null);

  const { data: notifications = [] } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => apiRequest<NotificationItem[]>("/api/v1/notifications"),
    enabled: !!user,
    refetchInterval: 30000,
  });

  // Escape closes the mobile drawer and the notification dropdown.
  useEffect(() => {
    if (!mobileOpen && !notifOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen, notifOpen]);

  // Clicking outside the notification dropdown closes it.
  useEffect(() => {
    if (!notifOpen) return;
    const onDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [notifOpen]);

  if (!user) return null;

  const navItems = getNavItems(user.role);
  const currentTitle = navItems.find((n) => location.pathname.startsWith(n.path))?.label || "Console";
  const unreadCount = notifications.filter((n) => !n.read_at).length;
  const initials = initialsOf(user.full_name, user.email);

  const toggleNotifications = async () => {
    const opening = !notifOpen;
    setNotifOpen(opening);
    if (opening && unreadCount > 0) {
      try {
        await apiRequest("/api/v1/notifications/read-all", { method: "POST" });
        void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      } catch {
        // The list is still shown; the unread marker stays until the next attempt.
      }
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const term = searchTerm.trim();
    if (!term) return;
    if (term.toUpperCase().startsWith("AVERITY-")) {
      navigate(`/verify/${encodeURIComponent(term.toUpperCase())}`);
    } else if (user.role === "MODERATOR") {
      navigate("/app/moderation");
    } else {
      navigate(`/app/offers?q=${encodeURIComponent(term)}`);
    }
  };

  const handleLogout = async () => {
    await logout();
    queryClient.clear(); // drop every cached response belonging to the signed-out user
    navigate("/login");
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-outline-variant/60">
      <div className="h-16 px-5 flex items-center flex-shrink-0 border-b border-outline-variant/40">
        <Link to="/app/dashboard" onClick={() => setMobileOpen(false)} className="flex items-center gap-3 group">
          <div className="w-9 h-9 rounded-xl bg-indigo flex items-center justify-center shadow-soft transition-transform group-hover:scale-105">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          <div className="flex flex-col">
            <span className="font-display text-[17px] font-extrabold text-navy tracking-tight leading-none">
              Averity
            </span>
            <span className="text-[10px] font-semibold tracking-[0.14em] text-on-surface-variant mt-1">
              OFFER VERIFICATION
            </span>
          </div>
        </Link>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="px-4 pt-4 pb-2">
          <div className="rounded-xl border border-outline-variant/60 bg-surface p-3 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-lavender text-indigo flex items-center justify-center flex-shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-[10px] font-semibold tracking-wider uppercase text-on-surface-variant">
                {user.organization_name ? "Organization" : "Signed in as"}
              </span>
              <span className="text-[13px] font-semibold text-navy truncate">
                {user.organization_name || user.role.replace("_", " ")}
              </span>
              {user.organization_name && (
                <span className="text-[10px] font-mono text-on-surface-variant truncate">
                  {user.organization_status}
                  {user.member_role ? ` • ${user.member_role}` : ""}
                </span>
              )}
            </div>
          </div>
        </div>

        <nav className="flex flex-col px-3 py-2 gap-0.5" aria-label="Primary">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                onClick={() => setMobileOpen(false)}
                aria-current={active ? "page" : undefined}
                className={`relative flex items-center gap-3 pl-4 pr-3 py-2.5 rounded-lg text-sm transition-colors duration-150 ${
                  active
                    ? "bg-lavender text-indigo-700 font-semibold"
                    : "text-on-surface-variant hover:bg-surface-container-low hover:text-navy font-medium"
                }`}
              >
                {active && (
                  <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-indigo" />
                )}
                <Icon className={`w-[18px] h-[18px] flex-shrink-0 ${active ? "text-indigo" : ""}`} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-outline-variant/40 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div
            aria-hidden
            className="w-9 h-9 rounded-full bg-navy text-white flex items-center justify-center text-xs font-bold flex-shrink-0"
          >
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-navy truncate">{user.full_name}</p>
            <p className="text-[11px] font-mono text-on-surface-variant truncate" title={user.email}>
              {user.email}
            </p>
          </div>
        </div>
        <button
          onClick={() => void handleLogout()}
          className="mt-3 w-full flex items-center justify-center gap-2 h-9 rounded-lg border border-outline-variant/70 text-xs font-semibold text-on-surface-variant hover:text-coral-800 hover:bg-coral hover:border-coral-600/30 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      <aside className="hidden lg:block fixed left-0 top-0 bottom-0 w-64 z-40">{sidebarContent}</aside>

      {/* Mobile drawer: the panel stays mounted so the translate transition runs in both directions. */}
      <div className={`lg:hidden fixed inset-0 z-50 ${mobileOpen ? "" : "pointer-events-none"}`}>
        {mobileOpen && (
          <div
            className="absolute inset-0 bg-navy/40 backdrop-blur-sm animate-fade-in"
            onClick={() => setMobileOpen(false)}
          />
        )}
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
          aria-hidden={!mobileOpen}
          className={`absolute left-0 top-0 bottom-0 w-[min(18rem,85vw)] shadow-lift transition-transform duration-300 ease-out ${
            mobileOpen ? "translate-x-0" : "-translate-x-full invisible"
          }`}
        >
          {sidebarContent}
          <button
            className="absolute top-3.5 right-3 p-2 rounded-lg text-on-surface-variant hover:bg-surface-container-low hover:text-navy transition-colors"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="lg:pl-64 flex flex-col min-h-screen min-w-0">
        <header className="sticky top-0 h-16 bg-white/80 backdrop-blur-xl border-b border-outline-variant/50 z-30 flex items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-lg hover:bg-surface-container-low text-navy flex-shrink-0 transition-colors"
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav
              aria-label="Breadcrumb"
              className="hidden md:flex items-center gap-1.5 text-[13px] font-medium text-on-surface-variant flex-shrink-0"
            >
              <span>Averity</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden />
              <span className="text-navy font-semibold">{currentTitle}</span>
            </nav>
            <form onSubmit={handleSearch} role="search" className="relative flex-1 min-w-0 max-w-sm md:ml-3">
              <Search
                aria-hidden
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Offer reference (AVERITY-…) or role"
                aria-label="Search offers or look up an offer reference"
                className="w-full h-9 pl-9 pr-3 rounded-lg bg-surface-container-low border border-transparent text-[13px] text-navy placeholder:text-on-surface-variant transition-colors hover:border-outline-variant focus:bg-white focus:border-indigo focus:outline-none focus:ring-2 focus:ring-indigo/20"
              />
            </form>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0">
            <div className="relative" ref={notifRef}>
              <button
                onClick={() => void toggleNotifications()}
                className={`w-9 h-9 rounded-lg flex items-center justify-center relative transition-colors ${
                  notifOpen
                    ? "bg-lavender text-indigo-700"
                    : "text-on-surface-variant hover:bg-surface-container-low hover:text-navy"
                }`}
                aria-label={`Notifications (${unreadCount} unread)`}
                aria-haspopup="true"
                aria-expanded={notifOpen}
              >
                <Bell className="w-[18px] h-[18px]" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 flex">
                    <StatusDot tone="bad" />
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-2rem))] card shadow-lift z-50 origin-top-right animate-scale-in overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-outline-variant/50">
                    <span className="font-display text-sm font-bold text-navy">Notifications</span>
                    <button
                      onClick={() => setNotifOpen(false)}
                      className="text-xs font-medium text-on-surface-variant hover:text-navy transition-colors"
                    >
                      Close
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-outline-variant/40">
                    {notifications.length === 0 ? (
                      <div className="flex flex-col items-center text-center py-8 px-4">
                        <div className="w-10 h-10 rounded-xl bg-lavender text-indigo flex items-center justify-center mb-2.5">
                          <Bell className="w-4 h-4" />
                        </div>
                        <p className="text-xs text-on-surface-variant">No notifications yet.</p>
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <div key={n.id} className="px-4 py-3 hover:bg-surface transition-colors">
                          <p className="text-[13px] font-semibold text-navy">{n.title}</p>
                          <p className="text-xs text-on-surface-variant mt-0.5 leading-relaxed">{n.message}</p>
                          <p className="text-[10px] font-mono text-on-surface-variant mt-1">
                            {formatDateTime(n.created_at)}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="h-5 w-px bg-outline-variant/70 hidden sm:block" />

            <div className="flex items-center gap-2.5 sm:pl-1 sm:pr-3 sm:py-1 sm:rounded-full sm:border sm:border-outline-variant/60 sm:bg-white">
              <div
                aria-hidden
                className="w-8 h-8 rounded-full bg-navy flex items-center justify-center text-white text-[11px] font-bold"
              >
                {initials}
              </div>
              <div className="hidden sm:flex flex-col min-w-0 max-w-[10rem]">
                <span className="text-xs font-semibold text-navy truncate leading-tight">{user.full_name}</span>
                <span className="text-[10px] font-mono text-on-surface-variant leading-tight">{user.role}</span>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8 min-w-0">
          <div key={location.pathname} className="page-enter">
            {children}
          </div>
        </main>
      </div>
      <AssistantWidget />
    </div>
  );
}
