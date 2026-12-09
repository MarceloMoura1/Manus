/**
 * Resolve o clientId do tenant operacional ativo a partir da resposta de
 * `trpc.auth.me` (clientId / user.clientId / user.tenantId) com fallback seguro
 * para `localStorage.getItem("megadesk_session")`.
 */
export function getActiveTenantClientId(meData?: unknown): string | null {
  const data = meData as
    | {
        clientId?: string | null;
        user?: { clientId?: string | null; tenantId?: string | null } | null;
      }
    | null
    | undefined;
  const fromMe = data?.clientId ?? data?.user?.clientId ?? data?.user?.tenantId ?? null;
  if (fromMe) return String(fromMe);

  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem("megadesk_session");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.clientId) return String(parsed.clientId);
      }
    } catch {
      // Ignora JSON inválido no localStorage
    }
  }
  return null;
}

