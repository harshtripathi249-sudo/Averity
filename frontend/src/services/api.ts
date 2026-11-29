const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || "http://localhost:8000";

const TOKEN_KEY = "averity_access_token";
export const SESSION_EXPIRED_EVENT = "averity:session-expired";

// sessionStorage: the token disappears when the tab closes and is never shared across tabs.
export function getAuthToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function describeError(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  // FastAPI validation errors arrive as a list of {loc, msg}.
  if (Array.isArray(detail)) {
    return detail
      .map((d: { loc?: unknown[]; msg?: string }) => {
        const field = Array.isArray(d.loc) ? d.loc.filter((p) => p !== "body").join(".") : "";
        return field ? `${field}: ${d.msg}` : d.msg || "";
      })
      .filter(Boolean)
      .join("; ");
  }
  return fallback;
}

async function send(path: string, options: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers, cache: "no-store" });
  } catch {
    throw new ApiError("Cannot reach the Averity API. Check that the backend is running.", 0);
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      message = describeError(await res.json(), message);
    } catch {
      // non-JSON error body
    }
    // A 401 on an authenticated call means the session expired or was signed out elsewhere.
    if (res.status === 401 && token && !path.startsWith("/api/v1/auth/login")) {
      setAuthToken(null);
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(message, res.status);
  }
  return res;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await send(path, options);
  if (res.status === 204) return {} as T;
  return (await res.json()) as T;
}

async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await send(path);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function downloadOfferPdf(offerId: string, offerReference: string): Promise<void> {
  return downloadFile(`/api/v1/offers/${offerId}/pdf`, `${offerReference}.pdf`);
}

export function downloadEvidence(reportId: string, index: number, filename: string): Promise<void> {
  return downloadFile(`/api/v1/fraud-reports/${reportId}/evidence/${index}`, filename);
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
