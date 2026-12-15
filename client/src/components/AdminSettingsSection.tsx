import { useEffect, useState } from "react";
import { AdminSettingsPage } from "@/pages/AdminSettingsPage";

/**
 * Configurações do MegaAdmin: as configurações são por cliente (WhatsApp, dados da empresa,
 * tokens de IA). Antes a tela só funcionava com um cliente previamente aberto em "Clientes";
 * agora o administrador escolhe o cliente aqui e o estado real é carregado/salvo no backend.
 */
export function AdminSettingsSection({ clients, preferredClientId }: { clients: any[]; preferredClientId?: string }) {
  const [clientId, setClientId] = useState<string>(preferredClientId || clients[0]?.clientId || "");

  useEffect(() => {
    if (!clientId && clients.length > 0) setClientId(preferredClientId || clients[0].clientId);
    if (clientId && clients.length > 0 && !clients.some((client) => client.clientId === clientId)) setClientId(clients[0].clientId);
  }, [clients, clientId, preferredClientId]);

  if (clients.length === 0) {
    return (
      <div className="rounded-[2rem] border border-dashed border-white/10 p-8 text-center text-sm text-slate-400">
        Cadastre um cliente para configurar WhatsApp, dados da empresa e tokens de IA.
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="admin-settings-section">
      <div className="rounded-[2rem] border border-white/10 bg-slate-950/70 p-5">
        <label className="block text-sm text-slate-300" htmlFor="settings-client">
          Configurações do cliente
        </label>
        <select
          id="settings-client"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          className="mt-2 w-full max-w-md rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm text-white outline-none focus:border-cyan-400"
        >
          {clients.map((client) => (
            <option key={client.clientId} value={client.clientId}>
              {client.company}
            </option>
          ))}
        </select>
        <p className="mt-2 text-xs text-slate-500">As alterações são salvas somente para o cliente selecionado.</p>
      </div>
      <div className="rounded-[2rem] bg-white p-5 text-slate-900 shadow-xl">
        <AdminSettingsPage key={clientId} clientId={clientId} />
      </div>
    </div>
  );
}

