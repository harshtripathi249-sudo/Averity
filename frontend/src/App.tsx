import React from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ApiError } from "./services/api";
import { AppLayout } from "./layouts/AppLayout";
import { ToastProvider } from "./components/ui";
import { LandingPage } from "./pages/LandingPage";
import { AuthPage } from "./pages/AuthPage";
import { DashboardPage } from "./pages/DashboardPage";
import { OffersPage } from "./pages/OffersPage";
import { IssueOfferPage } from "./pages/IssueOfferPage";
import { VerifyPage } from "./pages/VerifyPage";
import { QrVerifyPage } from "./pages/QrVerifyPage";
import { ConsentPage } from "./pages/ConsentPage";
import { SharedCertificatePage } from "./pages/SharedCertificatePage";
import { FraudReportsPage } from "./pages/FraudReportsPage";
import { ModerationPage } from "./pages/ModerationPage";
import { TransparencyPage } from "./pages/TransparencyPage";
import { ActivityPage, OrganizationPage, SettingsPage } from "./pages/ActivityAndSettingsPages";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Client errors (401/403/404/429) need the user to act; retrying only adds load.
      retry: (count, error) =>
        !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

// Frontend guards are a convenience only. Every route's permissions are enforced by the API.
function ProtectedRoute({ children, roles }: { children: React.ReactNode; roles?: string[] }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center text-sm text-on-surface-variant">
        Loading Averity session...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/app/dashboard" replace />;
  }
  return <AppLayout>{children}</AppLayout>;
}

const STAFF = ["HR", "COMPANY_ADMIN"];
const NON_MODERATOR = ["CANDIDATE", "HR", "COMPANY_ADMIN"];

function guarded(element: React.ReactNode, roles?: string[]) {
  return <ProtectedRoute roles={roles}>{element}</ProtectedRoute>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/register" element={<AuthPage mode="register" />} />
            <Route path="/verify/:offerReference" element={<QrVerifyPage />} />
            {/* The share token is carried in the URL fragment (/share#token), which browsers never
                send to a server. The path form is still read for links created before this change. */}
            <Route path="/share" element={<SharedCertificatePage />} />
            <Route path="/share/:token" element={<SharedCertificatePage />} />

            <Route path="/app/dashboard" element={guarded(<DashboardPage />)} />
            <Route path="/app/offers" element={guarded(<OffersPage />, NON_MODERATOR)} />
            <Route path="/app/issue" element={guarded(<IssueOfferPage />, STAFF)} />
            <Route path="/app/verify" element={guarded(<VerifyPage />)} />
            <Route path="/app/consent" element={guarded(<ConsentPage />, NON_MODERATOR)} />
            <Route path="/app/transparency" element={guarded(<TransparencyPage />)} />
            <Route path="/app/reports" element={guarded(<FraudReportsPage />, NON_MODERATOR)} />
            <Route path="/app/moderation" element={guarded(<ModerationPage tab="queue" />, ["MODERATOR"])} />
            <Route path="/app/registry" element={guarded(<ModerationPage tab="registry" />, ["MODERATOR"])} />
            <Route
              path="/app/organizations"
              element={guarded(<ModerationPage tab="organizations" />, ["MODERATOR"])}
            />
            <Route path="/app/organization" element={guarded(<OrganizationPage />, STAFF)} />
            <Route path="/app/activity" element={guarded(<ActivityPage />)} />
            <Route path="/app/settings" element={guarded(<SettingsPage />)} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
