import { useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { Home } from "./pages/Home";
import AdminPanel from "./pages/AdminPanel";
import { SettingsPage } from "./pages/SettingsPage";
import { BotConfigPage } from "./pages/BotConfigPage";
import { NotificationsModernPage } from "./pages/NotificationsModernPage";
import { WhatsAppBaileysPage } from "./pages/WhatsAppBaileysPage";
import { PublicDeliveryTrackingPage } from "./pages/PublicDeliveryTrackingPage";
import { trpc } from "./lib/trpc";
import { ThemeProvider } from "./contexts/ThemeContext";
import ErrorBoundary from "./components/ErrorBoundary";
import { Toaster } from "sonner";
import { browserBrandForHostname } from "./lib/browser-branding";
import { trpcBaseUrl } from "./lib/trpc-url";

const hostname = typeof window !== "undefined" ? window.location.hostname : "localhost";
const browserBrand = browserBrandForHostname(hostname);
const IS_PROD = hostname.endsWith("megadesk.online");
const TRPC_URL = trpcBaseUrl(hostname);
// Canonical backend path remains /api/trpc; trpcBaseUrl only selects its origin.
// admin.megadesk.online sempre renderiza AdminPanel
const IS_ADMIN_SUBDOMAIN = hostname === "admin.megadesk.online";

function isAdminRoute() {
  if (IS_ADMIN_SUBDOMAIN) return true;
  const pathname = window.location.pathname.toLowerCase();
  return pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/megaadmin" || pathname.startsWith("/megaadmin/");
}

function isSettingsRoute() {
  const pathname = window.location.pathname.toLowerCase();
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

function isBotConfigRoute() {
  const pathname = window.location.pathname.toLowerCase();
  return pathname === "/bot-config" || pathname.startsWith("/bot-config/");
}

function isNotificationsRoute() {
  const pathname = window.location.pathname.toLowerCase();
  return pathname === "/notifications" || pathname.startsWith("/notifications/");
}

function getPublicTrackingToken(): string | null {
  const match = window.location.pathname.match(/^\/r\/([^/?#]+)\/?$/i);
  return match ? decodeURIComponent(match[1]) : null;
}

function isPublicTrackingRoute(): boolean {
  return window.location.pathname === "/r" || window.location.pathname.startsWith("/r/");
}

function isWhatsAppBaileysRoute() {
  const pathname = window.location.pathname.toLowerCase();
  return pathname === "/whatsapp" || pathname.startsWith("/whatsapp/");
}

function TenantQueryCacheGuard() {
  const queryClient = useQueryClient();
  const meQuery = trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const previousIdentityRef = useRef<string | null>(null);

  useEffect(() => {
    const user: any = meQuery.data;
    const currentIdentity = user
      ? `${String(user.activeClientId || user.clientId || "")}:${String(user.id || user.openId || user.email || "")}`
      : "";

    if (
      previousIdentityRef.current !== null &&
      previousIdentityRef.current !== currentIdentity
    ) {
      queryClient.removeQueries({
        predicate: (query) => {
          const firstKey = Array.isArray(query.queryKey) ? query.queryKey[0] : null;
          if (Array.isArray(firstKey) && firstKey[0] === "auth" && firstKey[1] === "me") {
            return false;
          }
          return true;
        },
      });
    }
    previousIdentityRef.current = currentIdentity;
  }, [meQuery.data, queryClient]);

  useEffect(() => {
    const handleSessionInvalidated = () => {
      previousIdentityRef.current = "";
      queryClient.clear();
    };
    window.addEventListener("megadesk-session-invalidated", handleSessionInvalidated);
    return () =>
      window.removeEventListener("megadesk-session-invalidated", handleSessionInvalidated);
  }, [queryClient]);

  return null;
}

export default function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: false,
            retry: (failureCount, error: any) => {
              const code = error?.data?.code || error?.shape?.data?.code;
              if (
                code === "UNAUTHORIZED" ||
                code === "FORBIDDEN" ||
                code === "BAD_REQUEST" ||
                code === "NOT_FOUND"
              ) {
                return false;
              }
              return failureCount < 1;
            },
          },
          mutations: {
            retry: false,
          },
        },
      }),
  );
  const [trpcClient] = useState(() =>
    trpc.createClient({
      links: [
        httpBatchLink({
          url: TRPC_URL,
          maxURLLength: 2048,
          transformer: superjson,
          async fetch(url, options) {
            const response = await fetch(url, { ...options, credentials: "include" });
            const urlStr = typeof url === "string" ? url : url instanceof URL ? url.toString() : "";
            const isAuthTransitionCall =
              urlStr.includes("megadesk.loginByEmail") ||
              urlStr.includes("megadesk.logout");
            if (response.status === 401 && !isAuthTransitionCall && typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("megadesk-session-invalidated"));
            }
            return response;
          },
          headers() {
            // Forward local session token for megaadmin procedures if present
            const token = localStorage.getItem("megadesk-session-token");
            const headers: Record<string, string> = {};
            if (token) headers["Authorization"] = `Bearer ${token}`;
            return headers;
          },
        }),
      ],
    }),
  );

  const publicRoute = isPublicTrackingRoute();
  const publicToken = getPublicTrackingToken() ?? "";

  useEffect(() => {
    if (!publicRoute) {
      document.title = browserBrand.title;
    }
  }, [publicRoute]);

  return (
    <ThemeProvider>
      <trpc.Provider client={trpcClient} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <TenantQueryCacheGuard />
          {!isAdminRoute() && <Toaster richColors position="top-right" />}
          <ErrorBoundary>
            {publicRoute ? (
              <PublicDeliveryTrackingPage token={publicToken} />
            ) : isAdminRoute() ? (
              <AdminPanel />
            ) : isBotConfigRoute() ? (
              <BotConfigPage />
            ) : isNotificationsRoute() ? (
              <NotificationsModernPage />
            ) : isWhatsAppBaileysRoute() ? (
              <WhatsAppBaileysPage />
            ) : isSettingsRoute() ? (
              <SettingsPage />
            ) : (
              <Home />
            )}
          </ErrorBoundary>
        </QueryClientProvider>
      </trpc.Provider>
    </ThemeProvider>
  );
}
