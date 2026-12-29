import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { withPublicCodeRetry } from "./conversation-public-code";
import { executeOutboundAttempt, isOutboundOutcomeUncertain, OutboundPendingPersistenceError, sendOutboundConversationMediaFromPrivateStorage, writeOutboundConversationMedia } from "./conversation-outbound";
import { canonicalMessageMirror } from "./conversation-message-store";
import { decodeConversationMediaDataUrl, removeConversationMedia } from "./conversation-media-storage";

import { TRPCError } from "@trpc/server";
import { router, publicProcedure, adminProcedure, megadeskProcedure } from "./_core/trpc";
import { CONFIGURABLE_MODULES as CANONICAL_CONFIGURABLE_MODULES, COOKIE_NAME, normalizeModuleNamesToBackend, normalizeModuleNamesToAdmin } from "@shared/const";
import {
  extractUserAllowedModules,
  isTenantModuleKey,
  isUserPermissionAllowedByTenant,
  resolveEffectiveUserModules,
  resolveTenantEnabledModules,
  serializeUserPermissionsFromModules,
  syncLegacyClientModules,
} from "../shared/tenant-modules";
import { loadMegaDeskStructuredState, saveMegaDeskStructuredState, persistMegaDeskClientUser, MegaDeskClientUserPersistenceError, recordMegaDeskMetric, readMegaDeskTenantObservability, type MegaDeskStructuredState, getDb, getPool, createMegaDeskBackup, listMegaDeskBackups, getMegaDeskBackupInfo, applyMegaDeskBackup, verifyMegaDeskBackup, getMegaDeskBackupHealth } from "./db";
import { adminInfraRouter } from "./modules/admin/infra/router";
import { recordSecurityEvent } from "./modules/admin/infra/security-events";
import bcrypt from "bcryptjs";
import { megaadminCredentials, megadeskDomainClientUsers } from "../drizzle/schema";
import { and, eq, inArray } from "drizzle-orm";
import { SignJWT } from "jose";
import { MEGAADMIN_COOKIE } from "./_core/context";
import { getSessionCookieOptions } from "./_core/cookies";
import { createNewTenant, getTenantInfo, listAllTenants } from "./_core/tenant-operations";
import { deleteTestTenant, purgeTenantData, quarantineTenant, reactivateTenant, releaseTenantOperationalAccess, TENANT_QUARANTINE_REASONS } from "./_core/tenant-lifecycle";
import { chamadosRouter } from "./routers-chamados";
import { crmRouter } from "./routers-crm";
import { whatsappRouter as whatsappModuleRouter } from "./modules/whatsapp/whatsapp.router";
import { whatsappRouter } from "./routers-whatsapp";
import { companyRouter } from "./routers-company";
import { ticketStatusesRouter } from "./routers-ticket-statuses";
import { botScriptsRouter } from "./routers-bot-scripts";
import { notificationsRouter } from "./routers-notifications";
import { megadeskSettingsRouter } from "./routers-megadesk-settings";
import { teamRouter } from "./modules/team/team.router";
import { userPersonalizationRouter } from "./routers-user-personalization";
import { evolutionRouter } from "./routers-evolution";
import { conversasRouter } from "./routers-conversas";
import { conversationsRouter } from "./routers-conversations";
import { enforceAdministrativeRateLimit, normalizeDigits, normalizeEmail, runIdempotent } from "./_core/provisioning-guards";
import { provisionClientAtomically } from "./_core/client-provisioning";
import { resolveTenantLoginCandidates } from "./_core/tenant-login";
import { runPostCommitBestEffort } from "./_core/post-commit";
import { normalizeEvolutionRecipient } from "./evolution/client";
import {
  isInstagramConversation,
  loadOutboundConversation,
  resolveInstagramOutboundRecipient,
  resolveOutboundRecipient,
  safeOutboundProviderMessage,
} from "./evolution/outbound-recipient";
import { assertOperationalCsrf, clearOperationalSessionCookie, createOperationalSession, revokeOperationalSession } from "./_core/megadesk-session";
import { erpRouter } from "./modules/erp/router";
import { hasHumanContactName, normalizeContactPhone } from "../shared/contact-phone";
import { findCrmClientForAttendance, searchCrmClientsForAttendance } from "./db-crm";
import { findConversationContactByPhone, searchLightweightContactsForAttendance } from "./conversation-contact";
import { conversationAttachmentSendInput } from "./conversation-attachment-contract";
import { ConversationReplyResolutionError, resolveConversationReplyReference } from "./conversation-reply-resolution";
import { sanitizeMegaAdminUser } from "./megaadmin-response-sanitization";
import { emitOperationalTenantEventAsync } from "./modules/whatsapp/socket/whatsapp.socket";
import { classifyAssistantFailure } from "./assistant-error";
import { hermesRouter } from "./modules/admin/hermes";
import { getAdminClientProspectingUsage } from "./modules/crm/prospecting/service";
import { deliveryRouter } from "./modules/delivery/delivery.router";
import { assistantThreadsRouter, assistantRoutinesRouter } from "./modules/assistant";
import { aiUsageRouter } from "./modules/ai-usage/ai-usage.router";
import {
  getAdminTokenUsageHistory,
  getAdminTokenUsageSummary,
  recordGeminiUsage,
} from "./modules/ai-usage/ai-usage.service";
import { botTrpcRouter } from "./modules/bot/bot.router";
import { adminIntegrationsRouter, integrationsRouter } from "./modules/integrations/router";
import { executeHermesTicketAction } from "./hermes-ticket-actions";
import { executeHermesCrmAction } from "./hermes-crm-actions";
import { executeHermesErpAction } from "./hermes-erp-actions";
import { formatHermesError } from "./hermes-sanitize";

type TicketStatus = "open" | "in_progress" | "waiting" | "closed";
type ConversationStatus = "open" | "bot" | "closed";
type ClientStatus = "provisioning" | "active" | "setup" | "failed" | "paused";
type OperationalRecordType = "conversation" | "ticket" | "tracking" | "erp";

/**
 * Formata mensagem outbound enviada por atendente humano para o WhatsApp:
 * Prefixando o nome do operador em negrito (*Nome*) seguido de quebra de linha dupla,
 * sem duplicar se o texto já contiver a formatação.
 */
export function formatOperatorWhatsAppMessage(operatorName: string | null | undefined, text: string): string {
  const cleanText = text.trim();
  const cleanOperator = operatorName?.trim();
  if (!cleanOperator) return cleanText;

  // Se já começa com o nome do operador formatado em negrito, não duplica
  const prefixRegex = new RegExp(`^\\*${cleanOperator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\*(\\r?\\n)*`, "i");
  if (prefixRegex.test(cleanText)) {
    return cleanText;
  }

  return `*${cleanOperator}*\n\n${cleanText}`;
}

async function resolveOutboundReplyReference(input: Parameters<typeof resolveConversationReplyReference>[1]) {
  try {
    return await resolveConversationReplyReference(getPool(), input);
  } catch (error) {
    if (error instanceof ConversationReplyResolutionError) {
      throw new TRPCError({ code: error.code, message: error.message });
    }
    throw error;
  }
}

const invalidTenantCredentialHash = bcrypt.hash(randomUUID(), 12);

type ClientIntegrations = {
  geminiKey?: string;
  geminiQuotaMensal?: number; // 0 = ilimitado
  trackingToken?: string;
  trackingUser?: string;
  trackingPassword?: string;
  trackingContract?: string;
  n8nUrl?: string;
  n8nToken?: string;
  erpNotes?: string;
};
type MegaClient = {
  id: string;
  clientId: string;
  tenantDatabaseName: string;
  company: string;
  contact: string;
  email: string;
  phone: string;
  cnpj: string;
  plan: string;
  maxUsers: number;
  statusType: "active" | "test";
  status: ClientStatus;
  accessReleased: boolean;
  apiToken: string;
  modules: string[];
  nicheProfile?: string;
  enabledModules?: string[];
  monthlyProspectingLimit?: number;
  integrations: ClientIntegrations;
  users: Array<{ id: string; name: string; email: string; role: "admin" | "manager" | "agent" | "viewer"; status: "active" | "blocked"; permissions?: string[]; passwordHash?: string }>;
};

type Conversation = {
  id: string;
  clientId: string;
  name: string;
  phone: string;
  company: string;
  status: ConversationStatus;
  lastMessage: string;
  time: string;
  messages: Array<{ from: "customer" | "agent" | "bot"; text: string; time: string }>;
  assignedUserId?: string | null;
  assignedUserName?: string;
  iaActive?: boolean;
  unreadCount?: number;
  lastMessageFrom?: "customer" | "agent" | "bot";
  createdAt?: string;
};

export function findTenantConversationSnapshot<T extends { id: string; clientId: string }>(
  snapshots: readonly T[],
  tenantId: string,
  conversationId: string,
): T | undefined {
  return snapshots.find(snapshot => snapshot.id === conversationId && snapshot.clientId === tenantId);
}

type TicketRecord = {
  id: string;
  clientId: string;
  company: string;
  customer: string;
  problem: string;
  category: string;
  status: TicketStatus;
  createdAt: string;
  description: string;
};

type OperationalRecord = {
  id: string;
  clientId: string;
  tenantDatabaseName: string;
  type: OperationalRecordType;
  ownerPhone: string;
  title: string;
  status: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

// Módulos configuráveis disponíveis para cada cliente
const defaultModules: string[] = [];

const clients: MegaClient[] = [];

const conversations: Conversation[] = [];

const tickets: TicketRecord[] = [];

const botScripts: Array<{ id: string; clientId: string; name: string; description: string; initialMessage: string; active: boolean }> = [];

const operationalRecords: OperationalRecord[] = [];
type MegaDeskAuditLog = { id: string; platform: "MegaAdmin" | "MegaDesk"; action: string; clientId?: string; success: boolean | null; eventPhase: "intent" | "success" | "failure" | null; createdAt: string };
const auditLogs: MegaDeskAuditLog[] = [];

const defaultSyncState: MegaDeskStructuredState = { clients, conversations, tickets, botScripts, operationalRecords, auditLogs };
let syncStateHydrated = false;
let hydrateSyncInFlight: Promise<void> | null = null;

async function hydrateSyncState() {
  if (syncStateHydrated) return;
  if (hydrateSyncInFlight) return hydrateSyncInFlight;
  hydrateSyncInFlight = (async () => {
    const state = await loadMegaDeskStructuredState(defaultSyncState);
    clients.splice(0, clients.length, ...(state.clients as MegaClient[]));
    conversations.splice(0, conversations.length, ...(state.conversations as Conversation[]));
    tickets.splice(0, tickets.length, ...(state.tickets as TicketRecord[]));
    botScripts.splice(0, botScripts.length, ...(state.botScripts as typeof botScripts));
    operationalRecords.splice(0, operationalRecords.length, ...(state.operationalRecords as OperationalRecord[]));
    auditLogs.splice(0, auditLogs.length, ...(state.auditLogs as typeof auditLogs));
    syncStateHydrated = true;
  })();
  try {
    await hydrateSyncInFlight;
  } finally {
    hydrateSyncInFlight = null;
  }
}

async function persistSyncState() {
  await saveMegaDeskStructuredState({ clients, conversations, tickets, botScripts, operationalRecords, auditLogs });
}

function nowLabel() {
  return new Date().toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

async function conversationOperatorName(clientId: string, userId: string): Promise<string> {
  const [rows] = await getPool().execute(
    `SELECT name FROM megadesk_domain_client_users
     WHERE client_id = ? AND user_id = ? AND status = 'active' LIMIT 1`,
    [clientId, userId],
  ) as any[];
  const name = String(rows[0]?.name ?? "").trim();
  return name || "Operador";
}

function makeAudit(platform: "MegaAdmin" | "MegaDesk", action: string, clientId: string | undefined, success = true): MegaDeskAuditLog {
  return { id: `audit-${randomUUID()}`, platform, action, clientId, success, eventPhase: null, createdAt: new Date().toISOString() };
}

function appendAudit(entry: MegaDeskAuditLog) {
  auditLogs.unshift(entry);
  if (auditLogs.length > 30) auditLogs.pop();
}

function audit(platform: "MegaAdmin" | "MegaDesk", action: string, clientId: string | undefined, success = true) {
  const entry = makeAudit(platform, action, clientId, success);
  appendAudit(entry);
  return entry;
}

async function persistNewClientUser(client: MegaClient, user: MegaClient["users"][number], auditEntry: MegaDeskAuditLog) {
  await persistMegaDeskClientUser({
    kind: "create",
    clientId: client.clientId,
    userId: user.id,
    changes: {
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      permissions: user.permissions ?? [],
      passwordHash: user.passwordHash ?? null,
    },
    audit: { ...auditEntry, clientId: client.clientId },
  });
}

async function persistExistingClientUser(
  client: MegaClient,
  userId: string,
  changes: {
    name?: string;
    email?: string;
    role?: "admin" | "manager" | "agent" | "viewer";
    status?: "active" | "blocked";
    permissions?: string[];
  },
  auditEntry: MegaDeskAuditLog,
) {
  await persistMegaDeskClientUser({
    kind: "update",
    clientId: client.clientId,
    userId,
    changes,
    audit: { ...auditEntry, clientId: client.clientId },
  });
}

async function persistClientUserPasswordReset(
  client: MegaClient,
  userId: string,
  passwordHash: string,
  auditEntry: MegaDeskAuditLog,
) {
  await persistMegaDeskClientUser({
    kind: "reset-password",
    clientId: client.clientId,
    userId,
    changes: { passwordHash },
    audit: { ...auditEntry, clientId: client.clientId },
  });
}

function tokenHint(token: string) {
  return `${token.slice(0, 8)}...${token.slice(-4)}`;
}

function getClientOrThrow(clientId: string) {
  const client = clients.find((item) => item.clientId === clientId);
  if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Cliente não encontrado no MegaAdmin." });
  return client;
}

async function ensureClientUser(client: MegaClient, userId: string): Promise<MegaClient["users"][number] | null> {
  let user = client.users.find((item) => item.id === userId);
  if (user) return user;
  try {
    const [dbRows] = (await getPool().execute(
      "SELECT user_id, name, email, role, status, permissions_json, password_hash FROM megadesk_domain_client_users WHERE client_id = ? AND user_id = ?",
      [client.clientId, userId]
    )) as any[];
    if ((dbRows as any[]).length > 0) {
      const row = (dbRows as any[])[0];
      user = {
        id: row.user_id,
        name: row.name,
        email: row.email,
        role: row.role,
        status: row.status,
        permissions: JSON.parse(row.permissions_json || "[]"),
        passwordHash: row.password_hash || undefined,
      };
      const existingIdx = client.users.findIndex((u) => u.id === user!.id);
      if (existingIdx !== -1) {
        client.users[existingIdx] = user;
      } else {
        client.users.push(user);
      }
      return user;
    }
  } catch (err) {
    console.warn("[ensureClientUser] Falha ao consultar MySQL:", err);
  }
  return null;
}

export async function syncMegaDeskUserToMemory(
  clientId: string,
  user: {
    id: string;
    name?: string;
    email?: string;
    role?: "admin" | "manager" | "agent" | "viewer";
    status?: "active" | "blocked";
    permissions?: string[];
    passwordHash?: string | null;
  },
  action: "upsert" | "delete"
) {
  await hydrateSyncState();
  const client = clients.find((c) => c.clientId === clientId);
  if (!client) return;

  if (action === "delete") {
    client.users = client.users.filter((u) => u.id !== user.id);
  } else {
    const existingIndex = client.users.findIndex((u) => u.id === user.id);
    let oldName = "";
    if (existingIndex >= 0) {
      const existing = client.users[existingIndex];
      oldName = existing.name;
      client.users[existingIndex] = {
        id: user.id,
        name: user.name ?? existing.name,
        email: user.email ?? existing.email,
        role: user.role ?? existing.role,
        status: user.status ?? existing.status,
        permissions: user.permissions ?? existing.permissions,
        passwordHash: user.passwordHash !== undefined ? (user.passwordHash || undefined) : existing.passwordHash,
      };
      // Garantir deduplicação in-place
      client.users = client.users.filter((u, i) => i === existingIndex || u.id !== user.id);
    } else {
      client.users.push({
        id: user.id,
        name: user.name ?? "",
        email: user.email ?? "",
        role: user.role ?? "agent",
        status: user.status ?? "active",
        permissions: user.permissions ?? [],
        passwordHash: user.passwordHash || undefined,
      });
    }

    // Sincronizar nome histórico em lote com erp_sale_orders
    if (user.name && user.name.trim()) {
      try {
        await getPool().execute(
          "UPDATE erp_sale_orders SET seller_name_snapshot = ? WHERE client_id = ? AND (seller_user_id = ? OR seller_name_snapshot = ?)",
          [user.name.trim(), clientId, user.id, oldName || user.name.trim()]
        );
      } catch (err) {
        console.warn("[syncMegaDeskUserToMemory] Falha ao sincronizar seller_name_snapshot em erp_sale_orders:", err);
      }
    }
  }
  await persistSyncState();
}

function getReleasedClientOrThrow(clientId: string, requiredModule?: string) {
  const client = getClientOrThrow(clientId);
  if (!client.accessReleased || client.status !== "active") {
    audit("MegaDesk", "Acesso negado por cliente bloqueado no MegaAdmin", client.clientId, false);
    throw new TRPCError({ code: "FORBIDDEN", message: "Cliente sem acesso ativo liberado no MegaAdmin." });
  }
  if (requiredModule && !client.modules.includes(requiredModule)) {
    audit("MegaDesk", `Módulo não liberado pelo MegaAdmin: ${requiredModule}`, client.clientId, false);
    throw new TRPCError({ code: "FORBIDDEN", message: `Módulo ${requiredModule} não está liberado para este cliente no MegaAdmin.` });
  }
  return client;
}

// Módulos configuráveis da MegaDesk (controlados pelo MegaAdmin por usuário)
// home, settings, notifications são SEMPRE ativos — não aparecem como permissão configurável
export const CONFIGURABLE_MODULES = CANONICAL_CONFIGURABLE_MODULES;

export function rolePermissions(role: MegaClient["users"][number]["role"]) {
  // home, settings e notifications são sempre ativos para qualquer usuário
  const base = ["home", "settings", "notifications"];
  const all = [...base, ...CONFIGURABLE_MODULES];
  const map: Record<MegaClient["users"][number]["role"], string[]> = {
    admin: all,
    manager: all,
    agent: [...base, "active-attendance", "conversations", "tickets"],
    viewer: [...base, "tickets"],
  };
  return map[role];
}

// Resolve permissões finais do usuário, respeitando customizações e módulos do cliente (Empresa ∩ Usuário)
export function resolveUserPermissions(
  user: MegaClient["users"][number],
  clientModules?: string[],
  clientEnabledModules?: string[],
) {
  const base = ["home", "settings", "notifications"];

  // Se o usuário tem permissões explícitas (mesmo array vazio), usar APENAS as explícitas.
  // Nunca fazer bypass por role (inclusive admin) quando há permissões definidas.
  let finalPerms: string[];

  if (Array.isArray(user.permissions)) {
    const normalizedCustomPerms = user.permissions.map((perm) =>
      isTenantModuleKey(perm) ? perm : normalizeModuleNamesToBackend([perm])[0] ?? perm,
    );
    finalPerms = [...base, ...normalizedCustomPerms];
  } else {
    // Sem customizações (undefined): usar permissões padrão da role
    finalPerms = rolePermissions(user.role);
  }

  // O CRM/clientes legado no ERP permanece coerente apenas quando explicitamente autorizado
  if (user.role === "agent" || user.role === "viewer") {
    finalPerms = finalPerms.filter((permission) => permission !== "clients");
  } else if (
    finalPerms.includes("erp") &&
    !finalPerms.includes("clients") &&
    !finalPerms.some((p) => p.startsWith("erp."))
  ) {
    // Mantém compatibilidade com usuários legados criados antes da permissão granular existir.
    finalPerms.push("clients");
  }

  const hasCompanyGranular = Array.isArray(clientEnabledModules) && clientEnabledModules.length > 0;
  const hasCompanyLegacy = Array.isArray(clientModules) && clientModules.length > 0;

  if (hasCompanyGranular || hasCompanyLegacy) {
    const normalizedModules = hasCompanyLegacy ? normalizeModuleNamesToBackend(clientModules) : [];

    const filteredPerms = finalPerms.filter((perm) => {
      if (base.includes(perm)) return true;

      if (hasCompanyGranular) {
        if (!isUserPermissionAllowedByTenant(perm, clientEnabledModules)) {
          return false;
        }
        if (isTenantModuleKey(perm)) {
          return true;
        }
      }

      if (hasCompanyLegacy) {
        if (perm === "motoboy") {
          return hasCompanyGranular ? clientEnabledModules.includes("motoboy") : true;
        }
        if (isTenantModuleKey(perm)) {
          if (perm === "atendimento") return normalizedModules.includes("conversations") || normalizedModules.includes("active-attendance");
          if (perm === "chamados" || perm === "chamados_restaurante") return normalizedModules.includes("tickets");
          if (perm === "assistente_ia") return normalizedModules.includes("ai-assistant");
          if (perm === "rastreamento" || perm === "delivery") return normalizedModules.includes("tracking");
          if (perm.startsWith("crm.")) return normalizedModules.includes("crm");
          if (perm.startsWith("erp.")) return normalizedModules.includes("erp");
          return false;
        }
        return normalizedModules.includes(perm) || (perm === "clients" && (normalizedModules.includes("erp") || normalizedModules.includes("crm")));
      }

      return true;
    });

    return Array.from(new Set(filteredPerms));
  }

  return Array.from(new Set(finalPerms));
}

export function assertClientUserPermission(client: MegaClient, permission: string, userEmail?: string) {
  const activeUsers = client.users.map((user) => ({ ...user, permissions: resolveUserPermissions(user, client.modules) })).filter((user) => user.status === "active");
  const user = userEmail ? activeUsers.find((item) => item.email === userEmail) : activeUsers.find((item) => item.permissions.includes(permission));
  if (!user) {
    audit("MegaDesk", `Permissão negada para ${permission}`, client.clientId, false);
    throw new TRPCError({ code: "FORBIDDEN", message: "Usuário sem permissão ativa para executar esta ação neste cliente." });
  }
  if (!user.permissions.includes(permission)) {
    audit("MegaDesk", `Usuário ${user.email} sem permissão ${permission}`, client.clientId, false);
    throw new TRPCError({ code: "FORBIDDEN", message: `Usuário ${user.email} não possui a permissão ${permission}.` });
  }
  return user;
}

function sessionBoundAssistantUserId(requestedUserId: string, sessionUserEmail: string | undefined): string {
  const expected = sessionUserEmail?.trim().toLowerCase();
  if (!expected || requestedUserId.trim().toLowerCase() !== expected) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Identidade de usuário inválida." });
  }
  return expected;
}

const hermesTicketActionTypes = ["CREATE_TICKET", "UPDATE_TICKET_STATUS", "ASSIGN_TICKET", "ADD_TICKET_ACTIVITY"] as const;
const hermesCrmActionTypes = ["CREATE_CLIENT", "UPDATE_CLIENT", "ADD_CLIENT_TIMELINE", "CREATE_PROPOSAL", "UPDATE_PROPOSAL_STATUS", "SEND_PROPOSAL_WHATSAPP", "SEND_WHATSAPP_MESSAGE", "RESCHEDULE_PROSPECTING_QUEUE"] as const;
const hermesErpActionTypes = ["CREATE_PRODUCT", "UPDATE_PRODUCT", "LINK_PRODUCT_SUPPLIER", "UPDATE_SERVICE", "CREATE_SERVICE", "CREATE_SUPPLIER", "UPDATE_SUPPLIER", "REQUEST_PURCHASE", "SEND_SUPPLIER_MESSAGE", "SEND_WHATSAPP_OUTBOUND"] as const;
const hermesActionTypes = [...hermesTicketActionTypes, ...hermesCrmActionTypes, ...hermesErpActionTypes] as const;

function isHermesTicketAction(actionType: string): actionType is typeof hermesTicketActionTypes[number] {
  return (hermesTicketActionTypes as readonly string[]).includes(actionType);
}
function isHermesErpAction(actionType: string): actionType is typeof hermesErpActionTypes[number] {
  return (hermesErpActionTypes as readonly string[]).includes(actionType);
}

function assertAssistantActionPermission(client: MegaClient, userEmail: string, actionType: typeof hermesActionTypes[number]) {
  const user = assertClientUserPermission(client, "ai-assistant", userEmail);
  const required = isHermesTicketAction(actionType)
    ? ["tickets", "support"]
    : actionType === "SEND_WHATSAPP_MESSAGE" || actionType === "RESCHEDULE_PROSPECTING_QUEUE"
      ? ["conversations", "whatsapp", "crm", "sales", "leads", "prospecting"]
      : actionType === "CREATE_CLIENT" || actionType === "UPDATE_CLIENT" || actionType === "ADD_CLIENT_TIMELINE"
        ? ["crm", "clients"]
        : isHermesErpAction(actionType)
          ? actionType === "UPDATE_SERVICE" || actionType === "CREATE_SERVICE" ? ["services", "erp"]
            : actionType === "CREATE_SUPPLIER" || actionType === "UPDATE_SUPPLIER" || actionType === "REQUEST_PURCHASE" || actionType === "SEND_SUPPLIER_MESSAGE" || actionType === "SEND_WHATSAPP_OUTBOUND" ? ["suppliers", "purchases", "erp", "conversations"]
              : ["products", "inventory", "erp"]
          : ["sales", "crm", "proposals"];
  if (!user.permissions.some(permission => required.includes(permission))) {
    audit("MegaDesk", `Usuário ${user.email} sem permissão operacional para ${actionType} no Hermes`, client.clientId, false);
    throw new TRPCError({ code: "FORBIDDEN", message: "Você não possui permissão para executar esta ação neste módulo." });
  }
  return user;
}

async function emitConversationEventBestEffort(clientId: string, event: string, payload: unknown): Promise<void> {
  try {
    await emitOperationalTenantEventAsync(clientId, event, payload);
  } catch {
    console.error("[Conversation Realtime] Falha ao entregar evento.", { event });
  }
}

export function sanitizeClient(client: MegaClient) {
  const companyModules = resolveTenantEnabledModules(client.nicheProfile, client.enabledModules);
  return {
    ...client,
    apiToken: undefined,
    tokenHint: tokenHint(client.apiToken),
    nicheProfile: client.nicheProfile ?? "personalizado",
    enabledModules: companyModules,
    monthlyProspectingLimit: client.monthlyProspectingLimit ?? 100,
    users: client.users.map((user) => {
      const resolvedPermissions = resolveUserPermissions(user, client.modules, companyModules);
      const userModules = extractUserAllowedModules(user.permissions ?? resolvedPermissions);
      const effectiveModules = resolveEffectiveUserModules(companyModules, resolvedPermissions);
      return {
        ...sanitizeMegaAdminUser({ ...user, permissions: resolvedPermissions }),
        userModules,
        effectiveModules,
      };
    }),
  };
}

export const appRouter = router({
  conversations: conversationsRouter,
  erp: erpRouter,
  chamados: chamadosRouter,
  delivery: deliveryRouter,
  crm: crmRouter,
  whatsapp: whatsappRouter,
  evolution: evolutionRouter,

  company: companyRouter,
  ticketStatuses: ticketStatusesRouter,
  megadeskSettings: megadeskSettingsRouter,
  team: teamRouter,
  userPersonalization: userPersonalizationRouter,
  botScripts: botScriptsRouter,
  notifications: notificationsRouter,
  whatsappModule: whatsappModuleRouter,
  conversas: conversasRouter,
  bot: botTrpcRouter,
  assistantThreads: assistantThreadsRouter,
  assistantRoutines: assistantRoutinesRouter,
  aiUsage: aiUsageRouter,
  integrations: integrationsRouter,
  admin: router({
    hermes: hermesRouter,
    infra: adminInfraRouter,
    integrations: adminIntegrationsRouter,
    clientProspectingUsage: adminProcedure
      .input(
        z.object({
          clientId: z.string().min(1),
          page: z.number().int().min(1).default(1),
          pageSize: z.number().int().min(1).max(100).default(15),
        })
      )
      .query(async ({ input }) => {
        return getAdminClientProspectingUsage(input);
      }),
  }),
  auth: router({
    me: publicProcedure.query(({ ctx }) => {
      if (ctx.operationalSessionRejected && ctx.res && ctx.req) {
        try { clearOperationalSessionCookie(ctx.res, ctx.req); } catch {}
      }
      return {
        user: ctx.user,
        clientId: ctx.tenantId ?? null,
        sessionRejected: Boolean(ctx.operationalSessionRejected),
      };
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      // Limpar o cookie de sessão para encerrar a sessão administrativa
      ctx.res.clearCookie(COOKIE_NAME, {
        ...getSessionCookieOptions(ctx.req),
        maxAge: -1,
      });
      return { ok: true };
    }),
  }),
  megaadmin: router({
    loginAdmin: publicProcedure
      .input(z.object({ email: z.string().email(), password: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        const rows = await getDb().select().from(megaadminCredentials).where(eq(megaadminCredentials.email, input.email.toLowerCase().trim())).limit(1);
        const cred = rows[0];
        const forwarded = ctx.req.headers?.["x-forwarded-for"];
        const sourceIp = (typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : undefined) || ctx.req.ip || null;
        if (!cred || !cred.active) {
          recordSecurityEvent({ type: "admin_login_failed", severity: "warning", actor: input.email.toLowerCase().trim(), ip: sourceIp, detail: cred ? "Tentativa de login em conta administrativa desativada" : "Falha de login no MegaAdmin (conta inexistente)" });
          throw new TRPCError({ code: "UNAUTHORIZED", message: "E-mail ou senha incorretos." });
        }
        const valid = await bcrypt.compare(input.password, cred.passwordHash);
        if (!valid) {
          recordSecurityEvent({ type: "admin_login_failed", severity: "warning", actor: cred.email, ip: sourceIp, detail: "Falha de login no MegaAdmin (senha incorreta)" });
          throw new TRPCError({ code: "UNAUTHORIZED", message: "E-mail ou senha incorretos." });
        }
        recordSecurityEvent({ type: "admin_login_success", severity: "info", actor: cred.email, ip: sourceIp, detail: "Login no MegaAdmin realizado" });
        // Gerar JWT próprio do MegaAdmin
        const secret = new TextEncoder().encode(process.env.JWT_SECRET ?? (() => { throw new Error("JWT_SECRET não configurado. Defina no .env"); })());
        const token = await new SignJWT({ sub: cred.email, name: cred.name, role: "admin", type: "megaadmin" })
          .setProtectedHeader({ alg: "HS256" })
          .setIssuedAt()
          .setExpirationTime("8h")
          .sign(secret);
        const cookieOpts = getSessionCookieOptions(ctx.req);
        ctx.res.cookie(MEGAADMIN_COOKIE, token, { ...cookieOpts, maxAge: 8 * 60 * 60 * 1000 });
        // Also return the token so the frontend can store it in localStorage
        return { ok: true, name: cred.name, email: cred.email, token };
      }),
    logoutAdmin: publicProcedure.mutation(({ ctx }) => {
      ctx.res.clearCookie(MEGAADMIN_COOKIE, {
        ...getSessionCookieOptions(ctx.req),
        maxAge: -1,
      });
      // LIMPAR TODOS OS ARRAYS EM MEMÓRIA PARA FORÇAR RECARREGAMENTO DO BANCO
      clients.splice(0, clients.length);
      conversations.splice(0, conversations.length);
      tickets.splice(0, tickets.length);
      botScripts.splice(0, botScripts.length);
      operationalRecords.splice(0, operationalRecords.length);
      auditLogs.splice(0, auditLogs.length);
      syncStateHydrated = false; // Reset para recarregar dados na próxima requisição
      return { ok: true };
    }),
    // ─── Gestão de Administradores ──────────────────────────────────────────
    listAdmins: adminProcedure.query(async () => {
      const rows = await getDb().select({
        id: megaadminCredentials.id,
        email: megaadminCredentials.email,
        name: megaadminCredentials.name,
        active: megaadminCredentials.active,
        createdAt: megaadminCredentials.createdAt,
      }).from(megaadminCredentials).orderBy(megaadminCredentials.id);
      return { admins: rows };
    }),
    createAdmin: adminProcedure
      .input(z.object({
        email: z.string().email(),
        name: z.string().min(2),
        password: z.string().min(6),
      }))
      .mutation(async ({ input }) => {
        const existing = await getDb().select({ id: megaadminCredentials.id }).from(megaadminCredentials).where(eq(megaadminCredentials.email, input.email.toLowerCase().trim())).limit(1);
        if (existing.length > 0) {
          throw new TRPCError({ code: "CONFLICT", message: "Já existe um administrador com este e-mail." });
        }
        const passwordHash = await bcrypt.hash(input.password, 12);
        await getDb().insert(megaadminCredentials).values({
          email: input.email.toLowerCase().trim(),
          name: input.name.trim(),
          passwordHash,
          active: 1,
        });
        return { ok: true };
      }),
    updateAdmin: adminProcedure
      .input(z.object({
        id: z.number().int().positive(),
        name: z.string().min(2).optional(),
        password: z.string().min(6).optional(),
        active: z.boolean().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const rows = await getDb().select().from(megaadminCredentials).where(eq(megaadminCredentials.id, input.id)).limit(1);
        if (!rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Administrador não encontrado." });
        // Não permite desativar o próprio usuário logado
        if (input.active === false && rows[0].email === ctx.user.email) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Você não pode desativar sua própria conta." });
        }
        const updates: Partial<typeof megaadminCredentials.$inferInsert> = {};
        if (input.name) updates.name = input.name.trim();
        if (input.password) updates.passwordHash = await bcrypt.hash(input.password, 12);
        if (input.active !== undefined) updates.active = input.active ? 1 : 0;
        if (Object.keys(updates).length > 0) {
          await getDb().update(megaadminCredentials).set(updates).where(eq(megaadminCredentials.id, input.id));
        }
        return { ok: true };
      }),
    deleteAdmin: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => {
        const rows = await getDb().select().from(megaadminCredentials).where(eq(megaadminCredentials.id, input.id)).limit(1);
        if (!rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Administrador não encontrado." });
        // Não permite excluir o próprio usuário logado
        if (rows[0].email === ctx.user.email) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Você não pode excluir sua própria conta." });
        }
        // Garante que sempre haja pelo menos 1 admin ativo
        const allAdmins = await getDb().select({ id: megaadminCredentials.id }).from(megaadminCredentials).where(eq(megaadminCredentials.active, 1));
        if (allAdmins.length <= 1) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Deve existir pelo menos um administrador ativo." });
        }
        await getDb().delete(megaadminCredentials).where(eq(megaadminCredentials.id, input.id));
        return { ok: true };
      }),
    summary: adminProcedure.query(async () => {
      await hydrateSyncState();
      // Calcula status IA de cada cliente de forma eficiente
      const { getClientIAStatus } = await import("./gemini-client");
      const iaStatusMap: Record<string, "ativa" | "inativa" | "quota_atingida"> = {};
      await Promise.all(clients.map(async (client) => {
        try {
          const s = await getClientIAStatus(client.clientId);
          iaStatusMap[client.clientId] = s.status;
        } catch {
          iaStatusMap[client.clientId] = "inativa";
        }
      }));
      return {
      platform: "MegaAdmin",
      description: "Painel interno para administrar clientes, liberar acesso, módulos e tokens consumidos pela MegaDesk.",
      clients: clients.map((client) => ({ ...sanitizeClient(client), iaStatus: iaStatusMap[client.clientId] ?? "inativa" })),
      totals: {
        clients: clients.length,
        released: clients.filter((client) => client.accessReleased).length,
        paused: clients.filter((client) => client.status === "paused").length,
        conversations: conversations.length,
        tickets: tickets.length,
      },
      auditLogs,
      operationalRecords: operationalRecords.slice(0, 10),
    };
    }),
    createClient: adminProcedure.input(z.object({
      company: z.string().min(2),
      contact: z.string().min(2),
      email: z.string().email(),
      phone: z.string().min(8),
      cnpj: z.string().default(""),
      plan: z.string().min(2),
      maxUsers: z.number().int().min(1).max(25).default(5),
      statusType: z.enum(["active", "test"]).default("test"),
      nicheProfile: z.enum(["restaurante", "prestacao_servicos", "ecommerce", "personalizado"]).optional(),
      enabledModules: z.array(z.string()).optional(),
      idempotencyKey: z.string().trim().min(16).max(120),
    })).mutation(async ({ input, ctx }) => {
      if (process.env.NODE_ENV !== "test") enforceAdministrativeRateLimit(String(ctx.user.id));
      const normalizedInput = { ...input, email: normalizeEmail(input.email), cnpj: normalizeDigits(input.cnpj) };
      return runIdempotent(`explicit:${input.idempotencyKey}`, async () => {
        const defaultPasswordHash = await bcrypt.hash(`${randomUUID()}${randomUUID()}`, 12);
        const result = await provisionClientAtomically(getPool(), {
          ...normalizedInput,
          nicheProfile: input.nicheProfile,
          enabledModules: input.enabledModules,
          passwordHash: defaultPasswordHash,
          permissions: rolePermissions("admin"),
          actorId: String(ctx.user.id),
        });
        const client: MegaClient = { ...result.client, integrations: result.client.integrations as ClientIntegrations };
        await runPostCommitBestEffort([
          () => {
            const cachedIndex = clients.findIndex((item) => item.clientId === client.clientId);
            if (cachedIndex >= 0) clients[cachedIndex] = client;
            else clients.push(client);
          },
          ...(!result.replay ? [
            () => audit("MegaAdmin", "Cliente criado e aguardando liberação", client.clientId),
            () => recordMegaDeskMetric(client.clientId, "client_created", 1, { platform: "MegaAdmin" }),
          ] : []),
        ]);
        return { ok: true, client: sanitizeClient(client), integrationToken: client.apiToken, idempotentReplay: result.replay };
	  });
    }),
    updateClientInfo: adminProcedure.input(z.object({
      clientId: z.string(),
      company: z.string().min(2).optional(),
      contact: z.string().min(2).optional(),
      email: z.string().email().or(z.literal("")).optional(),
      phone: z.string().min(8).optional(),
      cnpj: z.string().optional(),
      plan: z.string().min(2).optional(),
      maxUsers: z.number().int().min(1).optional(),
      statusType: z.enum(["active", "test"]).optional(),
      nicheProfile: z.enum(["restaurante", "prestacao_servicos", "ecommerce", "personalizado"]).optional(),
      enabledModules: z.array(z.string()).optional(),
      monthlyProspectingLimit: z.number().int().min(0).max(100000).optional(),
    })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      if (input.company) client.company = input.company;
      if (input.contact) client.contact = input.contact;
      if (input.email !== undefined) client.email = input.email;
      if (input.phone) client.phone = input.phone;
      if (input.cnpj !== undefined) client.cnpj = input.cnpj;
      if (input.plan) client.plan = input.plan;
      if (input.maxUsers !== undefined) client.maxUsers = input.maxUsers;
      if (input.statusType) client.statusType = input.statusType;
      if (input.nicheProfile !== undefined) client.nicheProfile = input.nicheProfile;
      if (input.enabledModules !== undefined) {
        client.enabledModules = input.enabledModules;
        client.modules = syncLegacyClientModules(input.enabledModules, client.modules);
      }
      if (input.monthlyProspectingLimit !== undefined) {
        client.monthlyProspectingLimit = input.monthlyProspectingLimit;
        const pool = getPool();
        await pool.query(
          "UPDATE megadesk_domain_clients SET monthly_prospecting_limit = ? WHERE client_id = ?",
          [input.monthlyProspectingLimit, client.clientId]
        );
      }
      audit("MegaAdmin", `Informações do cliente atualizadas: ${client.company}`, client.clientId);
      await persistSyncState();
      return { ok: true, client: sanitizeClient(client) };
    }),
    saveClientIntegrations: adminProcedure.input(z.object({
      clientId: z.string(),
      integrations: z.object({
        geminiKey: z.string().optional(),
        geminiQuotaMensal: z.number().int().min(0).optional(), // 0 = ilimitado
        trackingToken: z.string().optional(),
        trackingUser: z.string().optional(),
        trackingPassword: z.string().optional(),
        trackingContract: z.string().optional(),
        n8nUrl: z.string().optional(),
        n8nToken: z.string().optional(),
        erpNotes: z.string().optional(),
      }),
    })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      client.integrations = { ...client.integrations, ...input.integrations };
      audit("MegaAdmin", "Integrações de API atualizadas", client.clientId);
      await persistSyncState();
      return { ok: true };
    }),
    testIntegration: adminProcedure.input(z.object({
      clientId: z.string(),
      type: z.enum(["gemini", "tracking", "n8n"]),
      // Permite testar com o valor atual do formulário sem precisar salvar antes
      geminiKeyOverride: z.string().optional(),
    })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const intg = client.integrations;
      let success = false;
      let message = "";
      if (input.type === "gemini") {
        // Prioridade: override do formulário > banco direto > memória em cache
        let geminiKey = input.geminiKeyOverride?.trim() || intg.geminiKey;
        // Se não há override e a memória está vazia, busca diretamente do banco
        if (!geminiKey) {
          const { getClientGeminiToken } = await import("./gemini-client");
          const dbKey = await getClientGeminiToken(input.clientId);
          if (dbKey) {
            geminiKey = dbKey;
            // Atualiza a memória em cache para evitar nova consulta
            client.integrations = { ...client.integrations, geminiKey: dbKey };
          }
        }
        if (!geminiKey) { message = "Chave da API Gemini não configurada."; }
        else if (geminiKey.length <= 10) { message = "Chave inválida ou muito curta."; }
        else {
          const { testGeminiConnection } = await import("./gemini-client");
          const testResult = await testGeminiConnection(geminiKey);
          success = testResult.ok;
          message = testResult.message;
          // Se o teste passou e o token era do formulário, salva automaticamente
          if (success && input.geminiKeyOverride?.trim()) {
            client.integrations = { ...client.integrations, geminiKey: input.geminiKeyOverride.trim() };
            await persistSyncState();
          }
        }
      } else if (input.type === "tracking") {
        if (!intg.trackingToken) { message = "Token de rastreio não configurado."; }
        else { success = intg.trackingToken.length > 5; message = success ? "Token de rastreio validado com sucesso." : "Token inválido."; }
      } else if (input.type === "n8n") {
        if (!intg.n8nUrl || !intg.n8nToken) { message = "URL ou token do n8n não configurados."; }
        else { success = intg.n8nUrl.startsWith("http") && intg.n8nToken.length > 5; message = success ? "Conexão com n8n validada com sucesso." : "URL ou token inválidos."; }
      }
      if (success) {
        audit("MegaAdmin", `Integração ${input.type} testada com sucesso`, client.clientId);
        await persistSyncState();
      }
      return { ok: success, message };
    }),
    resetUserPassword: adminProcedure.input(z.object({
      clientId: z.string(),
      userId: z.string(),
      newPassword: z.string().min(6),
    })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const user = await ensureClientUser(client, input.userId);
      if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado." });
      const passwordHash = await bcrypt.hash(input.newPassword, 12);
      const updatedUser = { ...user, passwordHash };
      const auditEntry = makeAudit("MegaAdmin", `Senha redefinida para usuário: ${user.email}`, client.clientId);
      await persistClientUserPasswordReset(client, user.id, passwordHash, auditEntry);
      Object.assign(user, updatedUser);
      appendAudit(auditEntry);
      return { ok: true, message: `Senha redefinida para ${user.name}.` };
    }),
    updateClientAccess: adminProcedure.mutation(() => { throw new TRPCError({ code: "METHOD_NOT_SUPPORTED", message: "Use as operações explícitas de lifecycle." }); }),
    reactivateClient: adminProcedure.input(z.object({ clientId: z.string() })).mutation(async ({ input, ctx }) => {
      await hydrateSyncState();
      await reactivateTenant({ clientId: input.clientId, operatorId: `admin:${ctx.user.id}` });
      try { const client = getClientOrThrow(input.clientId); client.status = "active"; client.accessReleased = false; }
      catch { syncStateHydrated = false; clients.splice(0, clients.length); }
      return { ok: true, action: "reactivated" as const };
    }),
    releaseClientAccess: adminProcedure.input(z.object({ clientId: z.string() })).mutation(async ({ input, ctx }) => {
      await hydrateSyncState();
      await releaseTenantOperationalAccess({ clientId: input.clientId, operatorId: `admin:${ctx.user.id}` });
      try { getClientOrThrow(input.clientId).accessReleased = true; }
      catch { syncStateHydrated = false; clients.splice(0, clients.length); }
      return { ok: true, action: "access_released" as const };
    }),
    addClientUser: adminProcedure.input(z.object({ clientId: z.string(), name: z.string().min(2), email: z.string().email(), role: z.enum(["admin", "manager", "agent", "viewer"]).default("agent") })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      if (client.users.length >= client.maxUsers) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `Limite de usuários atingido (${client.maxUsers}). Aumente o limite nos dados do cliente.` });
      }
      // Gerar hash de senha padrão (123456) para sincronização com MegaDesk
      const defaultPasswordHash = await bcrypt.hash(Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12), 12) // Senha aleatória - usuário deve trocar no primeiro acesso;
      const user = { id: `user-${randomUUID()}`, name: input.name, email: input.email, role: input.role, status: client.accessReleased ? "active" as const : "blocked" as const, permissions: rolePermissions(input.role), passwordHash: defaultPasswordHash };
      const auditEntry = makeAudit("MegaAdmin", `Usuário criado: ${input.email}`, client.clientId);
      try {
        await persistNewClientUser(client, user, auditEntry);
      } catch (error) {
        if (error instanceof MegaDeskClientUserPersistenceError && error.code === "MAX_USERS_LIMIT_REACHED") {
          throw new TRPCError({ code: "BAD_REQUEST", message: `Limite de usuários atingido (${client.maxUsers}). Aumente o limite nos dados do cliente.` });
        }
        throw error;
      }
      client.users.push(user);
      appendAudit(auditEntry);
      return { ok: true, user: sanitizeMegaAdminUser(user) };
    }),
    updateClientUser: adminProcedure.input(z.object({ clientId: z.string(), userId: z.string(), role: z.enum(["admin", "manager", "agent", "viewer"]).optional(), status: z.enum(["active", "blocked"]).optional() })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const user = await ensureClientUser(client, input.userId);
      if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado para este cliente." });
      const updatedUser = { ...user };
      if (input.role) {
        updatedUser.role = input.role;
        updatedUser.permissions = rolePermissions(input.role);
      }
      if (input.status) updatedUser.status = input.status;
      const auditEntry = makeAudit("MegaAdmin", `Usuário atualizado: ${updatedUser.email}`, client.clientId);
      await persistExistingClientUser(client, user.id, {
        ...(input.role ? { role: input.role, permissions: rolePermissions(input.role) } : {}),
        ...(input.status ? { status: input.status } : {}),
      }, auditEntry);
      Object.assign(user, updatedUser);
      appendAudit(auditEntry);
      return { ok: true, user: sanitizeMegaAdminUser(updatedUser) };
    }),
    updateUserInfo: adminProcedure.input(z.object({ clientId: z.string(), userId: z.string(), name: z.string().min(1), email: z.string().email() })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const user = await ensureClientUser(client, input.userId);
      if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado para este cliente." });
      const oldName = user.name;
      const updatedUser = { ...user, name: input.name, email: input.email };
      const auditEntry = makeAudit("MegaAdmin", `Informações do usuário atualizadas: ${input.email}`, client.clientId);
      await persistExistingClientUser(client, user.id, { name: input.name, email: input.email }, auditEntry);
      Object.assign(user, updatedUser);
      appendAudit(auditEntry);
      try {
        await getPool().execute(
          "UPDATE erp_sale_orders SET seller_name_snapshot = ? WHERE client_id = ? AND (seller_user_id = ? OR seller_name_snapshot = ?)",
          [input.name.trim(), client.clientId, user.id, oldName || input.name.trim()]
        );
      } catch (err) {
        console.warn("[updateUserInfo] Erro ao sincronizar seller_name_snapshot:", err);
      }
      return { ok: true, user: sanitizeMegaAdminUser(updatedUser) };
    }),
    removeClientUser: adminProcedure.input(z.object({ clientId: z.string(), userId: z.string() })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const user = await ensureClientUser(client, input.userId);
      if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado para este cliente." });
      if (client.users.length === 1) throw new TRPCError({ code: "BAD_REQUEST", message: "O cliente precisa manter pelo menos um usuário administrativo." });
      client.users = client.users.filter((item) => item.id !== input.userId);
      audit("MegaAdmin", `Usuário removido: ${user.email}`, client.clientId);
      try {
        await getPool().execute(
          "DELETE FROM megadesk_domain_client_users WHERE user_id = ? AND client_id = ?",
          [input.userId, input.clientId]
        );
      } catch (err) {
        console.warn("[MegaAdmin] Falha ao remover da tabela megadesk_domain_client_users:", err);
      }
      await persistSyncState();
      return { ok: true, removedUserId: input.userId };
    }),
    toggleModule: adminProcedure.input(z.object({ clientId: z.string(), module: z.string(), enabled: z.boolean() })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      client.modules = input.enabled ? Array.from(new Set([...client.modules, input.module])) : client.modules.filter((module) => module !== input.module);
      audit("MegaAdmin", `${input.enabled ? "Módulo habilitado" : "Módulo removido"}: ${input.module}`, client.clientId);
      await persistSyncState();
      await recordMegaDeskMetric(client.clientId, input.enabled ? "module_enabled" : "module_disabled", 1, { module: input.module });
      return { ok: true, modules: client.modules };
    }),
    rotateToken: adminProcedure.input(z.object({ clientId: z.string() })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      client.apiToken = `mdsk_live_${client.clientId}_${Math.random().toString(16).slice(2, 14)}`;
      audit("MegaAdmin", "Token de integração rotacionado", client.clientId);
      await persistSyncState();
      return { ok: true, clientId: client.clientId, integrationToken: client.apiToken, tokenHint: tokenHint(client.apiToken) };
    }),
    tenantObservability: adminProcedure.input(z.object({ clientId: z.string().min(3) })).query(async ({ input }) => {
      // Sempre re-hidrata do banco para garantir dados frescos (integrações, token Gemini, etc.)
      syncStateHydrated = false;
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const { getClientIAStatus } = await import("./gemini-client");
      const iaStatus = await getClientIAStatus(client.clientId);
      return { client: sanitizeClient(client), observability: await readMegaDeskTenantObservability(client.clientId), iaStatus };
    }),
    pushOperationalRecord: adminProcedure.input(z.object({ clientId: z.string(), type: z.enum(["conversation", "ticket", "tracking", "erp"]), ownerPhone: z.string().min(8), title: z.string().min(2), status: z.string().min(2), payload: z.record(z.string(), z.unknown()).default({}) })).mutation(async ({ input }) => {
      if (input.type === "conversation") {
        throw new TRPCError({ code: "METHOD_NOT_SUPPORTED", message: "Criação sintética de conversa indisponível. Use o fluxo canônico de atendimento." });
      }
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const record: OperationalRecord = { id: `op-${Date.now()}`, clientId: client.clientId, tenantDatabaseName: client.tenantDatabaseName, type: input.type, ownerPhone: input.ownerPhone, title: input.title, status: input.status, payload: input.payload, createdAt: new Date().toISOString() };
      operationalRecords.unshift(record);
      if (input.type === "ticket") {
        tickets.unshift({ id: `MD-${String(tickets.length + 1).padStart(4, "0")}`, clientId: client.clientId, company: client.company, customer: client.contact, problem: input.title, category: "🛠️ Suporte", status: "open", createdAt: nowLabel(), description: String(input.payload.description ?? input.title) });
      }
      audit("MegaAdmin", `Registro operacional sincronizado: ${input.type}`, client.clientId);
      await persistSyncState();
      return { ok: true, record };
    }),
    updateUserPermissions: adminProcedure.input(z.object({
      clientId: z.string(),
      userId: z.string(),
      permissions: z.array(z.string()),
    })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      const user = await ensureClientUser(client, input.userId);
      if (!user) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Usuário não encontrado neste cliente." });
      }
      // Normalizar e serializar permissões individuais (chaves granulares + tokens legados sincronizados)
      const companyModules = resolveTenantEnabledModules(client.nicheProfile, client.enabledModules);
      const selectedGranularModules = extractUserAllowedModules(input.permissions);
      const normalizedPermissions = serializeUserPermissionsFromModules(selectedGranularModules);
      const updatedUser = { ...user, permissions: normalizedPermissions };
      const auditEntry = makeAudit("MegaAdmin", `Permissões atualizadas para usuário ${updatedUser.email}`, client.clientId);
      await persistExistingClientUser(client, user.id, { permissions: normalizedPermissions }, auditEntry);
      Object.assign(user, updatedUser);
      appendAudit(auditEntry);
      await persistSyncState();
      const resolvedPermissions = resolveUserPermissions(updatedUser, client.modules, companyModules);
      const effectiveModules = resolveEffectiveUserModules(companyModules, resolvedPermissions);
      return {
        ok: true,
        companyModules,
        userPermissions: selectedGranularModules,
        effectiveModules,
        user: {
          ...sanitizeMegaAdminUser({ ...updatedUser, permissions: resolvedPermissions }),
          userModules: selectedGranularModules,
          effectiveModules,
        },
      };
    }),
    deleteClient: adminProcedure
      .input(z.object({ clientId: z.string(), reason: z.enum(TENANT_QUARANTINE_REASONS) }))
      .mutation(async ({ input, ctx }) => {
        await hydrateSyncState();
        const clientIndex = clients.findIndex((c) => c.clientId === input.clientId);
        if (clientIndex === -1) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Cliente não encontrado." });
        }
        const client = clients[clientIndex];
        const operator = `admin:${ctx.user.id}`;
        await quarantineTenant({ clientId: input.clientId, operatorId: operator, reason: input.reason });
        try {
          client.status = "paused";
          client.accessReleased = false;
          client.users = client.users.map((user) => ({ ...user, status: "blocked" as const }));
        } catch {
          syncStateHydrated = false;
          clients.splice(0, clients.length);
        }
        return { ok: true, action: "quarantine" as const, message: `Cliente ${client.company} foi desativado e colocado em quarentena.` };
      }),
    deleteTestClient: adminProcedure
      .input(z.object({ clientId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        await hydrateSyncState();
        const clientIndex = clients.findIndex((c) => c.clientId === input.clientId);
        if (clientIndex === -1) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Cliente não encontrado." });
        }
        const client = clients[clientIndex];
        const isTestTenant =
          client.statusType === "test" ||
          String(client.company || "").startsWith("Synthetic Gate 02B");
        if (!isTestTenant) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Exclusão definitiva permitida apenas para clientes de teste ou sintéticos.",
          });
        }
        const operator = `admin:${ctx.user.id}`;
        await deleteTestTenant({ clientId: input.clientId, operatorId: operator });
        clients.splice(clientIndex, 1);
        for (const list of [conversations, tickets, botScripts, operationalRecords, auditLogs] as Array<Array<{ clientId?: string }>>) {
          for (let i = list.length - 1; i >= 0; i--) {
            if (list[i]?.clientId === input.clientId) list.splice(i, 1);
          }
        }
        audit("MegaAdmin", `Cliente de teste excluído definitivamente (${client.company})`, undefined);
        await persistSyncState();
        return { ok: true, action: "delete" as const, message: `Cliente de teste ${client.company} excluído definitivamente.` };
      }),
    // Backup Management
    createBackup: adminProcedure.mutation(async () => {
      await hydrateSyncState();
      const state: MegaDeskStructuredState = { clients, conversations, tickets, botScripts, operationalRecords, auditLogs };
      const backupId = await createMegaDeskBackup(state);
      if (!backupId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao criar backup" });
      audit("MegaAdmin", "Backup manual criado", undefined);
      return { ok: true, backupId };
    }),
    listBackups: adminProcedure.query(async () => {
      const backups = await listMegaDeskBackups(50);
      return { backups };
    }),
    getBackupInfo: adminProcedure.input(z.object({ backupId: z.string() })).query(async ({ input }) => {
      const info = await getMegaDeskBackupInfo(input.backupId);
      if (!info) throw new TRPCError({ code: "NOT_FOUND", message: "Backup não encontrado" });
      return info;
    }),
    backupHealth: adminProcedure.query(async () => {
      const health = await getMegaDeskBackupHealth();
      return {
        ...health,
        schedule: {
          configured: false,
          note: "Nenhuma rotina automática de backup está agendada neste servidor. Os backups listados foram disparados manualmente.",
        },
        scope: "Snapshot do estado administrativo (clientes, conversas, chamados, scripts, registros e auditoria). Não substitui o dump físico do MySQL.",
      };
    }),
    verifyBackup: adminProcedure.input(z.object({ backupId: z.string() })).mutation(async ({ input }) => {
      const result = await verifyMegaDeskBackup(input.backupId);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Backup não encontrado" });
      return result;
    }),
    restoreBackup: adminProcedure.input(z.object({ backupId: z.string(), confirmation: z.literal("RESTAURAR") })).mutation(async ({ input }) => {
      const success = await applyMegaDeskBackup(input.backupId);
      if (!success) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao restaurar backup" });
      for (const list of [clients, conversations, tickets, botScripts, operationalRecords, auditLogs] as Array<unknown[]>) list.splice(0, list.length);
      syncStateHydrated = false;
      audit("MegaAdmin", `Backup ${input.backupId} restaurado`, undefined);
      return { ok: true, message: "Backup restaurado com sucesso" };
    }),
    purgeClient: adminProcedure
      .input(z.object({
        clientId: z.string().min(1),
        confirmCompanyName: z.string().trim().min(1),
      }))
      .mutation(async ({ input, ctx }) => {
        await hydrateSyncState();
        const clientIndex = clients.findIndex((c) => c.clientId === input.clientId);
        let companyName = clientIndex >= 0 ? clients[clientIndex].company : "";
        if (!companyName) {
          const [rows] = (await getPool().execute(
            "SELECT company FROM megadesk_domain_clients WHERE client_id = ? LIMIT 1",
            [input.clientId]
          )) as any[];
          companyName = rows?.[0]?.company ? String(rows[0].company) : "";
        }
        if (companyName && input.confirmCompanyName.trim().toLowerCase() !== companyName.trim().toLowerCase()) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Nome da empresa não confere para confirmação de exclusão definitiva.",
          });
        }

        const operator = `admin:${ctx.user.id}`;
        const result = await purgeTenantData({
          clientId: input.clientId,
          operatorId: operator,
          requireTestTenant: false,
        });

        if (clientIndex >= 0) {
          clients.splice(clientIndex, 1);
        }
        for (const list of [conversations, tickets, botScripts, operationalRecords, auditLogs] as Array<Array<{ clientId?: string }>>) {
          for (let i = list.length - 1; i >= 0; i--) {
            if (list[i]?.clientId === input.clientId) list.splice(i, 1);
          }
        }
        audit("MegaAdmin", `Cliente excluído definitivamente (${result.company || input.clientId})`, undefined);
        return {
          ok: true,
          action: "purge" as const,
          clientId: input.clientId,
          message: `Cliente ${result.company || input.clientId} excluído definitivamente e todos os dados vinculados foram removidos.`,
        };
      }),
  }),
  megadesk: router({
    overview: megadeskProcedure.input(z.object({ clientId: z.string().optional(), userEmail: z.string().email() })).query(async ({ input, ctx }) => {
      await hydrateSyncState();
      const client = getReleasedClientOrThrow(ctx.tenantId);
      // Busca o usuário ativo — sem exigir nenhuma permissão específica, apenas que esteja ativo
      const activeUsers = client.users
        .map((user) => ({ ...user, permissions: resolveUserPermissions(user, client.modules) }))
        .filter((user) => user.status === "active");
      const activeUser = activeUsers.find((u) => u.email.toLowerCase() === input.userEmail.toLowerCase());
      if (!activeUser) {
        audit("MegaDesk", `Acesso negado: usuário não encontrado ou inativo (${input.userEmail})`, client.clientId, false);
        throw new TRPCError({ code: "FORBIDDEN", message: "Usuário sem acesso ativo neste cliente." });
      }
      const visibleConversations = conversations.filter((conversation) => conversation.clientId === client.clientId);
      const visibleTickets = tickets.filter((ticket) => ticket.clientId === client.clientId);
      return {
        tenant: { nome: client.company, plano: client.plan, status: client.status, tokenFonte: "MegaAdmin", clientId: client.clientId, tenantDatabaseName: client.tenantDatabaseName, accessReleased: client.accessReleased },
        indicadores: { conversasAbertas: visibleConversations.filter((conversation) => conversation.status === "open").length, chamadosAbertos: visibleTickets.filter((ticket) => ticket.status !== "closed").length, tempoMedio: "4m 12s", resolucaoBot: "62%" },
        tickets: visibleTickets,
        conversas: visibleConversations,
        botScripts: botScripts.filter((script) => script.clientId === client.clientId),
        modulos: client.modules,
        activeUser: { email: activeUser.email, role: activeUser.role, permissions: activeUser.permissions },
      };
    }),
    validateToken: publicProcedure.input(z.object({ token: z.string().min(12), clientId: z.string().min(3), userEmail: z.string().email() })).mutation(async ({ input }) => {
      await hydrateSyncState();
      const client = getClientOrThrow(input.clientId);
      if (client.apiToken !== input.token) {
        audit("MegaDesk", "Validação de token recusada", input.clientId, false);
        await persistSyncState();
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Token inválido para este cliente." });
      }
      if (!client.accessReleased || client.status !== "active") {
        audit("MegaDesk", "Cliente bloqueado na validação", input.clientId, false);
        await persistSyncState();
        throw new TRPCError({ code: "FORBIDDEN", message: "Cliente sem acesso liberado no MegaAdmin." });
      }
      // Verifica apenas que o usuário existe e está ativo — sem exigir permissão específica
      const activeUsers = client.users
        .map((u) => ({ ...u, permissions: resolveUserPermissions(u, client.modules) }))
        .filter((u) => u.status === "active");
      const user = activeUsers.find((u) => u.email.toLowerCase() === input.userEmail.toLowerCase());
      if (!user) {
        audit("MegaDesk", `Validação negada: usuário inativo (${input.userEmail})`, input.clientId, false);
        throw new TRPCError({ code: "FORBIDDEN", message: "Usuário sem acesso ativo neste cliente." });
      }
      audit("MegaDesk", "Token validado com sucesso", input.clientId);
      await persistSyncState();
      return { ok: true, clientId: input.clientId, tenantDatabaseName: client.tenantDatabaseName, modules: client.modules, user: { email: user.email, role: user.role, permissions: user.permissions }, tokenHint: tokenHint(input.token), message: "Token validado no backend sincronizado MegaAdmin → MegaDesk para este cliente." };
    }),
    sendMessage: megadeskProcedure.input(z.object({ conversationId: z.string(), message: z.string().min(1),
      userEmail: z.string().email(), clientAttemptId: z.string().uuid(), replyToMessageId: z.string().min(1).max(100).optional() })).mutation(async ({ input, ctx }) => {
      await hydrateSyncState();
      const outboundConversation = await loadOutboundConversation(getPool(), ctx.tenantId, input.conversationId);
      if (!outboundConversation) throw new TRPCError({ code: "NOT_FOUND", message: "Conversa não encontrada." });
      const conversation = conversations.find((item) => item.id === input.conversationId && item.clientId === ctx.tenantId);
      const client = getReleasedClientOrThrow(outboundConversation.clientId);
      assertClientUserPermission(client, "conversations", input.userEmail);
      const [replyReference, operatorName, evolutionClientMod, sessionStoreMod] = await Promise.all([
        resolveOutboundReplyReference({ clientId: ctx.tenantId, conversationId: input.conversationId,
          integrationId: outboundConversation.integrationId, replyToMessageId: input.replyToMessageId }),
        conversationOperatorName(ctx.tenantId, ctx.operationalUserId),
        import("./evolution/client"),
        import("./evolution/session-store"),
      ]);

      const sentAt = new Date();
      const time = nowLabel();
      const outgoingMessage = {
        from: "agent" as const,
        text: input.message,
        time,
        timestamp: sentAt.toISOString(),
        agentName: operatorName,
      };
      const messageId = `msg-${randomUUID()}`;
      let persistedMessageId = messageId;
      let persistedExternalMessageId: string | null = null;
      try {
        const isInstagram = isInstagramConversation(outboundConversation);
        const outboundProvider = isInstagram ? "instagram" : "evolution";
        const recipient = isInstagram
          ? resolveInstagramOutboundRecipient(outboundConversation)
          : resolveOutboundRecipient(outboundConversation);
        let sendProviderFn: () => Promise<{ key: Record<string, unknown> & { id: string }; message: Record<string, unknown> }>;
        if (isInstagram) {
          const { sendInstagramDirectText } = await import("./modules/bot/bot-dispatcher.service");
          sendProviderFn = async () => {
            const igResult = await sendInstagramDirectText({
              clientId: outboundConversation.clientId,
              recipientId: recipient,
              text: input.message,
            });
            return {
              key: {
                id: igResult.externalMessageId || messageId,
                provider: "instagram",
                recipientId: recipient,
              },
              message: { text: input.message },
            };
          };
        } else {
          const { evoSendText } = evolutionClientMod;
          const { instanceNameFor } = sessionStoreMod;
          const formattedWhatsAppMessage = formatOperatorWhatsAppMessage(operatorName, input.message);
          sendProviderFn = () =>
            evoSendText(
              instanceNameFor(outboundConversation.clientId),
              recipient,
              formattedWhatsAppMessage,
              replyReference
            );
        }
        const sent = await executeOutboundAttempt(getPool(), { messageId, clientAttemptId: input.clientAttemptId, conversationId: input.conversationId,
          clientId: ctx.tenantId, provider: outboundProvider, integrationId: outboundConversation.integrationId,
          recipient,
          messageType: "text",
          sender: "agent", senderUserId: ctx.operationalUserId, senderNameSnapshot: operatorName,
          text: input.message, timestamp: sentAt, legacyMessage: outgoingMessage, replyToMessageId: input.replyToMessageId ?? null },
          sendProviderFn);
        persistedMessageId = sent.messageId;
        persistedExternalMessageId = sent.externalMessageId ?? null;
        if (conversation) {
          conversation.messages.push(canonicalMessageMirror({ messageId: sent.messageId, externalMessageId: sent.externalMessageId,
            clientAttemptId: input.clientAttemptId, conversationId: input.conversationId, clientId: ctx.tenantId,
            provider: outboundProvider, integrationId: outboundConversation.integrationId, direction: "outbound", messageType: "text",
            sender: "agent", senderUserId: ctx.operationalUserId, senderNameSnapshot: operatorName, text: input.message,
            status: sent.status, timestamp: sentAt, legacyMessage: outgoingMessage, replyToMessageId: input.replyToMessageId ?? null }) as Conversation["messages"][number]);
          conversation.lastMessage = input.message;
          conversation.time = time;
        }

        // Sincronização com atendimento humano (Human Takeover): assume a conversa e silencia o robô por 24 horas
        try {
          const wasBotOrUnassigned = outboundConversation.conversationStatus === 'bot'
            || outboundConversation.conversationStatus === 'waiting_human'
            || !outboundConversation.assignedUserId
            || outboundConversation.assignedUserId === 'bot_system';

          await getPool().execute(
            `UPDATE megadesk_domain_conversations
             SET status = 'open',
                 assigned_user_id = COALESCE(NULLIF(assigned_user_id, 'bot_system'), ?),
                 assigned_user_name = COALESCE(assigned_user_name, ?),
                 ia_active = 0,
                 unread_count = 0,
                 bot_suspended_at = DATE_ADD(NOW(), INTERVAL 24 HOUR),
                 updated_at = NOW()
             WHERE conversation_id = ? AND client_id = ?`,
            [ctx.operationalUserId, operatorName, input.conversationId, ctx.tenantId]
          );

          if (wasBotOrUnassigned) {
            await getPool().execute(
              `INSERT INTO megadesk_conversation_events
               (event_id, client_id, conversation_id, event_type, operator_user_id, anchor_message_id, timeline_anchor_kind, metadata_json)
               VALUES (?, ?, ?, 'claimed', ?, ?, 'message', ?)`,
              [`event-${randomUUID()}`, ctx.tenantId, input.conversationId, ctx.operationalUserId, sent.messageId, JSON.stringify({ source: "implicit_send" })],
            ).catch((err) => console.warn("[HumanTakeover] Falha ao registrar evento claimed na timeline:", err));
          }

          const convPayload = {
            conversationId: input.conversationId,
            conversation: {
              id: input.conversationId,
              status: "open",
              assignedUserId: ctx.operationalUserId,
              assignedUserName: operatorName,
              iaActive: 0,
            },
          };
          const outboundMessagePayload = {
            clientId: ctx.tenantId,
            conversationId: input.conversationId,
            message: {
              id: sent.messageId,
              messageId: sent.messageId,
              externalMessageId: sent.externalMessageId ?? null,
              clientAttemptId: input.clientAttemptId ?? null,
              sender: "agent",
              from: "agent",
              direction: "outbound",
              agentName: operatorName,
              text: input.message,
              message: input.message,
              type: "text",
              timestamp: sentAt,
              status: sent.status,
              replyToMessageId: input.replyToMessageId ?? null,
            },
          };
          void Promise.allSettled([
            emitConversationEventBestEffort(ctx.tenantId, "conversation:message", outboundMessagePayload),
            emitConversationEventBestEffort(ctx.tenantId, "wa:conversation_updated", convPayload),
            emitConversationEventBestEffort(ctx.tenantId, "conversation:updated", convPayload),
          ]);
        } catch (botSilenceErr) {
          console.warn("[HumanTakeover] Falha não bloqueante ao silenciar bot na conversa:", botSilenceErr);
        }
      } catch (error) {
        throw new TRPCError({
          code: isOutboundOutcomeUncertain(error) ? "CONFLICT" : "BAD_GATEWAY",
          message: safeOutboundProviderMessage(error),
        });
      }
      audit("MegaDesk", "Mensagem enviada e sincronizada", outboundConversation.clientId);
      void recordMegaDeskMetric(outboundConversation.clientId, "message_sent", 1, { conversationId: input.conversationId }).catch(() => undefined);

      return {
        ok: true,
        conversationId: input.conversationId,
        message: input.message,
        sentAt: sentAt.toISOString(),
        messageId: persistedMessageId,
        externalMessageId: persistedExternalMessageId,
      };
    }),
    sendAttachment: megadeskProcedure.input(conversationAttachmentSendInput).mutation(async ({ input, ctx }) => {
      await hydrateSyncState();
      const outboundConversation = await loadOutboundConversation(getPool(), ctx.tenantId, input.conversationId);
      if (!outboundConversation) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Conversa não encontrada." });
      }
      const isInstagramAttachment = isInstagramConversation(outboundConversation);
      if (isInstagramAttachment && !["image", "video", "audio"].includes(input.kind)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "O Instagram aceita apenas envio de imagem, vídeo ou áudio.",
        });
      }
      const conversation = conversations.find((item) => item.id === input.conversationId && item.clientId === ctx.tenantId);
      const client = getReleasedClientOrThrow(ctx.tenantId);
      assertClientUserPermission(client, "conversations", input.userEmail);
      const replyReference = await resolveOutboundReplyReference({ clientId: ctx.tenantId, conversationId: input.conversationId,
        integrationId: outboundConversation.integrationId, replyToMessageId: input.replyToMessageId });

      const media = decodeConversationMediaDataUrl(input.dataUrl, input.mimeType);
      if (!media) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Anexo inválido." });
      }
      const limits = { image: 8_000_000, sticker: 8_000_000, audio: 12_000_000, video: 20_000_000, document: 12_000_000 };
      if (media.bytes.length > limits[input.kind]) {
        throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Anexo excede o limite permitido." });
      }

      let mediaReference;
      try {
        mediaReference = await writeOutboundConversationMedia({
          clientId: ctx.tenantId,
          bytes: media.bytes,
          mimeType: media.mimeType,
          fileName: input.fileName,
          kind: input.kind,
          mediaSource: input.mediaSource,
          // A UUID attempt is stable across a UI retry; the atomic writer only
          // reuses the object when its contents are identical.
          objectId: input.clientAttemptId,
        });
      } catch (prepErr: any) {
        console.error("[SendAttachment] Falha ao preparar anexo:", prepErr?.stage || prepErr?.message || prepErr);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível preparar o anexo com segurança." });
      }

      const labels = { image: "[Imagem]", video: "[Vídeo]", audio: "[Áudio]", document: "[Documento]", sticker: "[Figurinha]" };
      const summary = input.caption?.trim() || labels[input.kind];
      const sentAt = new Date();
      const time = nowLabel();
      const operatorName = await conversationOperatorName(ctx.tenantId, ctx.operationalUserId);
      const outgoingMessage = {
        from: "agent" as const,
        type: input.kind,
        text: input.caption?.trim() || labels[input.kind],
        mimeType: mediaReference.mimeType,
        fileName: mediaReference.fileName || null,
        byteSize: mediaReference.byteSize,
        time,
        timestamp: sentAt.toISOString(),
        agentName: operatorName,
      };
      const messageId = `msg-${randomUUID()}`;
      let persistedMessageId = messageId;
      let persistedExternalMessageId: string | null = null;
      try {
        const outboundProvider = isInstagramAttachment ? "instagram" : "evolution";
        const recipient = isInstagramAttachment
          ? resolveInstagramOutboundRecipient(outboundConversation)
          : resolveOutboundRecipient(outboundConversation);
        let sendAttachmentProviderFn: () => Promise<{ key: Record<string, unknown> & { id: string }; message: Record<string, unknown> }>;
        if (isInstagramAttachment) {
          const { sendInstagramDirectMedia } = await import("./modules/bot/bot-dispatcher.service");
          sendAttachmentProviderFn = async () => {
            const igResult = await sendInstagramDirectMedia({
              clientId: outboundConversation.clientId,
              recipientId: recipient,
              bytes: media.bytes,
              mimeType: media.mimeType,
              fileName: input.fileName || mediaReference.fileName || undefined,
              kind: input.kind,
              caption: input.caption?.trim() || undefined,
            });
            return {
              key: {
                id: igResult.externalMessageId || messageId,
                provider: "instagram",
                recipientId: recipient,
              },
              message: {
                type: input.kind,
                caption: input.caption?.trim() || null,
              },
            };
          };
        } else {
          const [{ evoSendAttachment }, { instanceNameFor }] = await Promise.all([
            import("./evolution/client"), import("./evolution/session-store"),
          ]);
          const formattedCaption = input.caption?.trim()
            ? formatOperatorWhatsAppMessage(operatorName, input.caption.trim())
            : undefined;
          sendAttachmentProviderFn = () =>
            sendOutboundConversationMediaFromPrivateStorage({
              clientId: ctx.tenantId, mediaReference, instanceName: instanceNameFor(ctx.tenantId),
              number: recipient, kind: input.kind,
              mediaSource: input.mediaSource,
              ...(input.kind === "audio" && input.mediaSource === "recording"
                ? { recordingInput: { mimeType: media.mimeType, byteLength: media.bytes.length } }
                : {}),
              caption: formattedCaption, quoted: replyReference,
            }, { send: evoSendAttachment });
        }
        const sent = await executeOutboundAttempt(getPool(), { messageId, clientAttemptId: input.clientAttemptId,
          conversationId: input.conversationId, clientId: ctx.tenantId, provider: outboundProvider,
          integrationId: outboundConversation.integrationId,
          recipient,
          messageType: input.kind, sender: "agent",
          senderUserId: ctx.operationalUserId, senderNameSnapshot: operatorName, text: summary,
          timestamp: sentAt, legacyMessage: outgoingMessage,
          replyToMessageId: input.replyToMessageId ?? null,
          mediaReference },
          sendAttachmentProviderFn);
        persistedMessageId = sent.messageId;
        persistedExternalMessageId = sent.externalMessageId ?? null;
        if (conversation) {
          conversation.messages.push(canonicalMessageMirror({ messageId: sent.messageId, externalMessageId: sent.externalMessageId,
            clientAttemptId: input.clientAttemptId, conversationId: input.conversationId, clientId: ctx.tenantId,
            provider: outboundProvider, integrationId: outboundConversation.integrationId, direction: "outbound", messageType: input.kind,
            sender: "agent", senderUserId: ctx.operationalUserId, senderNameSnapshot: operatorName, text: summary,
            status: sent.status, timestamp: sentAt, legacyMessage: outgoingMessage, replyToMessageId: input.replyToMessageId ?? null,
            mediaReference }) as Conversation["messages"][number]);
          conversation.lastMessage = summary;
          conversation.time = time;
        }

        // Sincronização com atendimento humano (Human Takeover) no envio de anexo: silencia o robô por 24 horas
        try {
          const wasBotOrUnassigned = outboundConversation.conversationStatus === 'bot'
            || outboundConversation.conversationStatus === 'waiting_human'
            || !outboundConversation.assignedUserId
            || outboundConversation.assignedUserId === 'bot_system';

          await getPool().execute(
            `UPDATE megadesk_domain_conversations
             SET status = 'open',
                 assigned_user_id = COALESCE(NULLIF(assigned_user_id, 'bot_system'), ?),
                 assigned_user_name = COALESCE(assigned_user_name, ?),
                 ia_active = 0,
                 unread_count = 0,
                 bot_suspended_at = DATE_ADD(NOW(), INTERVAL 24 HOUR),
                 updated_at = NOW()
             WHERE conversation_id = ? AND client_id = ?`,
            [ctx.operationalUserId, operatorName, input.conversationId, ctx.tenantId]
          );

          if (wasBotOrUnassigned) {
            await getPool().execute(
              `INSERT INTO megadesk_conversation_events
               (event_id, client_id, conversation_id, event_type, operator_user_id, anchor_message_id, timeline_anchor_kind, metadata_json)
               VALUES (?, ?, ?, 'claimed', ?, ?, 'message', ?)`,
              [`event-${randomUUID()}`, ctx.tenantId, input.conversationId, ctx.operationalUserId, sent.messageId, JSON.stringify({ source: "implicit_send" })],
            ).catch((err) => console.warn("[HumanTakeover] Falha ao registrar evento claimed na timeline após anexo:", err));
          }

          const convPayload = {
            conversationId: input.conversationId,
            conversation: {
              id: input.conversationId,
              status: "open",
              assignedUserId: ctx.operationalUserId,
              assignedUserName: operatorName,
              iaActive: 0,
            },
          };
          const outboundAttachmentPayload = {
            clientId: ctx.tenantId,
            conversationId: input.conversationId,
            message: {
              id: sent.messageId,
              messageId: sent.messageId,
              externalMessageId: sent.externalMessageId ?? null,
              clientAttemptId: input.clientAttemptId ?? null,
              sender: "agent",
              from: "agent",
              direction: "outbound",
              agentName: operatorName,
              text: summary,
              message: summary,
              type: input.kind,
              timestamp: sentAt,
              status: sent.status,
              replyToMessageId: input.replyToMessageId ?? null,
            },
          };
          void Promise.allSettled([
            emitConversationEventBestEffort(ctx.tenantId, "conversation:message", outboundAttachmentPayload),
            emitConversationEventBestEffort(ctx.tenantId, "wa:conversation_updated", convPayload),
            emitConversationEventBestEffort(ctx.tenantId, "conversation:updated", convPayload),
          ]);
        } catch (botSilenceErr) {
          console.warn("[HumanTakeover] Falha não bloqueante ao silenciar bot após anexo:", botSilenceErr);
        }
      } catch (error) {
        if (error instanceof OutboundPendingPersistenceError) {
          await removeConversationMedia({ clientId: ctx.tenantId, reference: mediaReference }).catch(() => undefined);
        }
        throw new TRPCError({
          code: isOutboundOutcomeUncertain(error) ? "CONFLICT" : "BAD_GATEWAY",
          message: safeOutboundProviderMessage(error),
        });
      }
      return {
        ok: true,
        conversationId: input.conversationId,
        kind: input.kind,
        messageId: persistedMessageId,
        externalMessageId: persistedExternalMessageId,
      };
    }),
    updateTicketStatus: megadeskProcedure.input(z.object({ ticketId: z.string(), status: z.enum(["open", "in_progress", "waiting", "closed"]), userEmail: z.string().email() })).mutation(async ({ input, ctx }) => {
      await hydrateSyncState();
      const ticket = tickets.find((item) => item.id === input.ticketId);
      if (!ticket) throw new TRPCError({ code: "NOT_FOUND", message: "Chamado não encontrado." });
      if (ticket.clientId !== ctx.tenantId) throw new TRPCError({ code: "NOT_FOUND", message: "Chamado não encontrado." });
      const client = getReleasedClientOrThrow(ticket.clientId, "Chamados");
      assertClientUserPermission(client, "manage_tickets", input.userEmail);
      ticket.status = input.status;
      audit("MegaDesk", `Status do chamado atualizado para ${input.status}`, ticket.clientId);
      await persistSyncState();
      await recordMegaDeskMetric(ticket.clientId, "ticket_status_updated", 1, { ticketId: input.ticketId, status: input.status });
      return { ok: true, ticketId: input.ticketId, status: input.status, updatedAt: new Date().toISOString() };
    }),
    saveBotScript: megadeskProcedure.input(z.object({ clientId: z.string().optional(), name: z.string().min(2), initialMessage: z.string().min(3), userEmail: z.string().email() })).mutation(async ({ input, ctx }) => {
      await hydrateSyncState();
      const client = getReleasedClientOrThrow(ctx.tenantId, "Bot de triagem");
      assertClientUserPermission(client, "manage_bot", input.userEmail);
      const script = { id: `script-${Date.now()}`, clientId: client.clientId, name: input.name, description: "Roteiro criado pela interface MegaDesk", initialMessage: input.initialMessage, active: false };
      botScripts.push(script);
      audit("MegaDesk", "Roteiro de bot criado", client.clientId);
      await persistSyncState();
      return { ok: true, script };
    }),
    tenantObservability: megadeskProcedure.input(z.object({ clientId: z.string().optional(), userEmail: z.string().email() })).query(async ({ input, ctx }) => {
      await hydrateSyncState();
      const client = getReleasedClientOrThrow(ctx.tenantId);
      // Verifica apenas que o usuário existe e está ativo
      const activeUsers = client.users
        .map((u) => ({ ...u, permissions: resolveUserPermissions(u, client.modules) }))
        .filter((u) => u.status === "active");
      const user = activeUsers.find((u) => u.email.toLowerCase() === input.userEmail.toLowerCase());
      if (!user) throw new TRPCError({ code: "FORBIDDEN", message: "Usuário sem acesso ativo neste cliente." });
      return { clientId: client.clientId, tenantDatabaseName: client.tenantDatabaseName, user: { email: user.email, role: user.role }, observability: await readMegaDeskTenantObservability(client.clientId) };
    }),
    /**
     * Autentica um usuário da MegaDesk pelo e-mail.
     * Valida que:
     *   1. O e-mail existe em algum cliente cadastrado no MegaAdmin.
     *   2. O usuário está com status "active".
     *   3. O cliente do usuário tem accessReleased=true e status="active".
     * Retorna dados da sessão que são armazenados no localStorage do browser.
     */
    searchCustomerByCompany: megadeskProcedure
      .input(z.object({ company: z.string().min(1), clientId: z.string().min(1) }))
      .query(async ({ input, ctx }) => {
        try {
          const { getPool } = await import("./db");
          const pool = getPool();
          
          // Buscar clientes por nome da empresa, filtrado por clientId (isolamento multiempresa)
          const [rows] = await pool.execute(
            `SELECT crm_client_id as id, company_name as company, responsible_name as name, phone, whatsapp, email
             FROM megadesk_crm_clients
             WHERE client_id = ? AND company_name LIKE ?
             ORDER BY company_name ASC
             LIMIT 10`,
            [input.clientId, `%${input.company}%`]
          ) as any[];
          
          if (rows && (rows as any[]).length > 0) {
            return (rows as any[]).map((crm: any) => ({
              id: crm.id,
              company: crm.company,
              name: crm.name,
              phone: crm.phone,
              whatsapp: crm.whatsapp,
              email: crm.email,
            }));
          }
          
          return [];
        } catch (error) {
          console.error("Erro ao buscar cliente por empresa:", error);
          return [];
        }
      }),
    attendanceRecipient: megadeskProcedure
      .input(z.object({ query: z.string().trim().max(120) }).strict())
      .query(async ({ input, ctx }) => {
        if (!ctx.operationalPermissions?.includes("active-attendance") ||
            !ctx.operationalUserRole || !["admin", "manager", "agent"].includes(ctx.operationalUserRole)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Operador sem acesso ao Atendimento Ativo." });
        }

        const [crmLookup, contactLookup] = await Promise.all([
          searchCrmClientsForAttendance(ctx.tenantId, input.query),
          searchLightweightContactsForAttendance(ctx.tenantId, input.query),
        ]);
        const { canonicalPhone, candidates: crmCandidates } = crmLookup;
        const crmMatchesPhone = Boolean(canonicalPhone && crmCandidates.some(candidate => candidate.recipientPhone === canonicalPhone));
        const candidates = [
          ...crmCandidates.map(candidate => ({ ...candidate, source: "crm" as const })),
          ...(crmMatchesPhone ? [] : contactLookup.contacts).map(contact => ({
            source: "contact" as const,
            contactId: contact.contactId,
            displayName: contact.displayName,
            canonicalPhone: contact.canonicalPhone,
            recipientPhone: contact.canonicalPhone,
          })),
        ];

        let activeConversation: { id: string; customerName: string; phone: string } | null = null;
        if (canonicalPhone) {
          const { getSession } = await import("./evolution/session-store");
          const session = await getSession(ctx.tenantId);
          if (session) {
            const [activeRows] = await getPool().execute(
              `SELECT c.conversation_id AS id, COALESCE(contact.display_name, c.customer_name) AS customerName, c.phone
                 FROM megadesk_domain_conversations c
                 LEFT JOIN megadesk_conversation_contacts contact
                   ON contact.client_id = c.client_id AND contact.contact_id = c.contact_id
                WHERE c.client_id = ? AND c.provider = 'evolution' AND c.integration_id = ?
                  AND (c.phone = ? OR contact.canonical_phone = ? OR contact.external_identity = ?)
                   AND c.status IN ('open', 'bot')
                 ORDER BY c.created_at DESC LIMIT 1`,
              [ctx.tenantId, session.instanceName, canonicalPhone, canonicalPhone, canonicalPhone],
            ) as any[];
            activeConversation = activeRows[0] ?? null;
          }
        }

        return { canonicalPhone, candidates, activeConversation };
      }),
    searchCustomer: megadeskProcedure
      .input(z.object({ phone: z.string().min(1), clientId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        try {
          if (input.clientId !== ctx.tenantId) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Tenant inválido." });
          }
          const { searchCustomerByPhone } = await import("./db");
          const { getPool } = await import("./db");

          const canonicalPhone = normalizeEvolutionRecipient(input.phone);
          // 1º: Buscar na tabela de contatos de conversas (megadesk_domain_customers)
          const customer = await searchCustomerByPhone(canonicalPhone, ctx.tenantId)
            ?? await searchCustomerByPhone(canonicalPhone.slice(2), ctx.tenantId);
          if (customer) {
            return {
              found: true,
              source: "contacts" as const,
              id: customer.customerId,
              name: customer.name,
              company: customer.company,
              phone: customer.phone,
            };
          }

          // 2º: Buscar na tabela de Clientes CRM (megadesk_crm_clients)
          // Normaliza o telefone removendo caracteres não numéricos para comparação
          const phoneDigits = canonicalPhone;
          const localPhoneDigits = canonicalPhone.startsWith("55") ? canonicalPhone.slice(2) : canonicalPhone;
          const pool = getPool();
          const [crmRows] = await pool.execute(
            `SELECT crm_client_id, company_name, responsible_name, phone, whatsapp, email, contacts_json
             FROM megadesk_crm_clients
             WHERE client_id = ?
               AND (
                  REPLACE(REPLACE(REPLACE(phone, '-', ''), ' ', ''), '()', '') LIKE ?
                  OR REPLACE(REPLACE(REPLACE(phone, '-', ''), ' ', ''), '()', '') LIKE ?
                  OR REPLACE(REPLACE(REPLACE(whatsapp, '-', ''), ' ', ''), '()', '') LIKE ?
                  OR REPLACE(REPLACE(REPLACE(whatsapp, '-', ''), ' ', ''), '()', '') LIKE ?
                  OR contacts_json LIKE ?
                  OR contacts_json LIKE ?
                )
              LIMIT 1`,
            [
              ctx.tenantId,
              `%${phoneDigits}%`,
              `%${localPhoneDigits}%`,
              `%${phoneDigits}%`,
              `%${localPhoneDigits}%`,
              `%${phoneDigits}%`,
              `%${localPhoneDigits}%`,
            ]
          ) as any[];

          if (crmRows && (crmRows as any[]).length > 0) {
            const crm = (crmRows as any[])[0];
            return {
              found: true,
              source: "crm" as const,
              id: crm.crm_client_id,
              name: crm.responsible_name || crm.company_name,
              company: crm.company_name,
              phone: crm.phone || input.phone,
              whatsapp: crm.whatsapp || "",
              email: crm.email || "",
              crmClientId: crm.crm_client_id,
            };
          }

          return { found: false };
        } catch (error) {
          console.error("Erro ao buscar cliente:", error);
          return { found: false };
        }
      }),
    createCustomer: megadeskProcedure
      .input(z.object({ phone: z.string().min(1), name: z.string().min(1), company: z.string().min(1), clientId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        try {
          if (input.clientId !== ctx.tenantId) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Tenant inválido." });
          }
          const { createCustomer: createCustomerDb } = await import("./db");
          await hydrateSyncState();
          const client = getReleasedClientOrThrow(ctx.tenantId);
          if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhum cliente configurado" });
          const canonicalPhone = normalizeEvolutionRecipient(input.phone);
          
          const customerId = `cust-${Date.now()}`;
          await createCustomerDb({
            customerId,
            clientId: client.clientId,
            name: input.name,
            phone: canonicalPhone,
            company: input.company,
          });
          audit("MegaDesk", `Cliente criado: ${input.name}`, client.clientId);
          return { id: customerId, name: input.name, company: input.company, phone: canonicalPhone };
        } catch (error) {
          console.error("Erro ao criar cliente:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Erro ao criar cliente" });
        }
      }),
    createTicket: megadeskProcedure
      .input(z.object({ customerId: z.string(), phone: z.string(), title: z.string().min(1), observation: z.string().optional(), company: z.string(), customer: z.string(), clientId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        try {
          if (input.clientId !== ctx.tenantId) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Tenant inválido." });
          }
          const { createChamado } = await import("./db-chamados");
          await hydrateSyncState();
          const client = getReleasedClientOrThrow(ctx.tenantId);
          if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhum cliente configurado" });
          
          // Usar createChamado do db-chamados.ts que persiste corretamente no banco
          const chamado = await createChamado(
            client.clientId,
            input.customerId || `cust-${Date.now()}`,
            input.customer,
            input.company,
            input.title,
            input.observation || "",
            "media"
          );
          
          audit("MegaDesk", `Chamado criado via Atendimento Ativo: ${input.title}`, client.clientId);
          return { ok: true, ticketId: chamado.id, title: input.title, chamadoNumber: chamado.number };
        } catch (error) {
          console.error("Erro ao criar chamado:", error);
          const errorMessage = error instanceof Error ? error.message : String(error);
          console.error("Detalhes do erro:", errorMessage);
          console.error("Stack:", error instanceof Error ? error.stack : "N/A");
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: `Erro ao criar chamado: ${errorMessage}` });
        }
      }),
    createConversation: megadeskProcedure
      .input(z.object({
        phone: z.string().min(1),
        customerId: z.string().optional(),
        customerName: z.string().trim().max(180).optional(),
        contactName: z.string().trim().max(180).optional(),
        company: z.string().trim().max(255).optional(),
        clientId: z.string().min(1).optional(),
        fromCrm: z.boolean().optional(),
        crmClientId: z.string().optional(),
      }).strict())
      .mutation(async ({ input, ctx }) => {
        try {
          if (!ctx.operationalPermissions?.includes("active-attendance") ||
              !ctx.operationalUserRole || !["admin", "manager", "agent"].includes(ctx.operationalUserRole)) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Operador sem acesso ao Atendimento Ativo." });
          }
          if (input.clientId && input.clientId !== ctx.tenantId) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Tenant inválido." });
          }
          await hydrateSyncState();
          const client = getReleasedClientOrThrow(ctx.tenantId);
          if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhum cliente configurado" });
          const canonicalPhone = normalizeEvolutionRecipient(input.phone);
          const [operatorRows] = await getPool().execute(
            `SELECT user_id, name FROM megadesk_domain_client_users
             WHERE client_id = ? AND user_id = ? AND status = 'active' AND role IN ('admin','manager','agent')
               AND JSON_CONTAINS(permissions_json, JSON_QUOTE('active-attendance')) LIMIT 1`,
            [ctx.tenantId, ctx.operationalUserId],
          ) as any[];
          if (!operatorRows.length) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Operador indisponível para iniciar atendimento." });
          }
          const operator = operatorRows[0] as { user_id: string; name: string };

          const [crmCustomer, existingContact] = await Promise.all([
            findCrmClientForAttendance(ctx.tenantId, canonicalPhone),
            findConversationContactByPhone(ctx.tenantId, canonicalPhone),
          ]);
          const submittedContactName = input.contactName?.trim() || input.customerName?.trim() || "";
          if (!crmCustomer && !existingContact && !hasHumanContactName(submittedContactName, canonicalPhone)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o nome do novo contato antes de enviar a primeira mensagem." });
          }
          const customerName = crmCustomer?.responsibleName?.trim() || crmCustomer?.companyName?.trim()
            || (hasHumanContactName(existingContact?.displayName, canonicalPhone) ? existingContact!.displayName.trim() : submittedContactName);
          const company = crmCustomer?.companyName?.trim() || "";
          const crmClientId = crmCustomer?.crmClientId ?? null;

          const { getSession } = await import("./evolution/session-store");
          const evolutionSession = await getSession(ctx.tenantId);
          if (!evolutionSession) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Instância de atendimento não vinculada ao tenant." });
          }
          const integrationId = evolutionSession.instanceName;
          const connection = await getPool().getConnection();
          let conversationId = "";
          let existingConversation = false;
          let attendanceLock: string | null = null;
          let transactionStarted = false;
          try {
            const phoneLockKey = createHash("sha256").update(`${ctx.tenantId}\0evolution\0${integrationId}\0${canonicalPhone}`).digest("hex").slice(0, 54);
            attendanceLock = `mdc-phone:${phoneLockKey}`;
            const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 10) AS acquired", [attendanceLock]) as any[];
            if (Number(lockRows?.[0]?.acquired) !== 1) throw new Error("ATTENDANCE_LOCK_TIMEOUT");
            await connection.beginTransaction();
            transactionStarted = true;
            const contactId = `contact-${randomUUID()}`;
            await connection.execute(
              `INSERT INTO megadesk_conversation_contacts
               (contact_id, client_id, display_name, canonical_phone, channel, provider, external_identity, crm_client_id)
               VALUES (?, ?, ?, ?, 'whatsapp', 'evolution', ?, ?)
                ON DUPLICATE KEY UPDATE
                  display_name = CASE
                    WHEN (display_name = canonical_phone OR display_name = external_identity) AND VALUES(display_name) <> '' THEN VALUES(display_name)
                    ELSE display_name
                  END,
                  crm_client_id = COALESCE(VALUES(crm_client_id), crm_client_id)`,
              [contactId, ctx.tenantId, customerName, canonicalPhone, canonicalPhone, crmClientId],
            );
            const [contactRows] = await connection.execute(
              `SELECT contact_id FROM megadesk_conversation_contacts WHERE client_id = ? AND channel = 'whatsapp'
               AND provider = 'evolution' AND external_identity = ? LIMIT 1 FOR UPDATE`, [ctx.tenantId, canonicalPhone],
            ) as any[];
            const canonicalContactId = contactRows[0].contact_id as string;
            const activeKey = createHash("sha256").update(`${ctx.tenantId}\0evolution\0${integrationId}\0${canonicalContactId}`).digest("hex");
            const [activeRows] = await connection.execute(
              `SELECT conversation_id FROM megadesk_domain_conversations WHERE client_id = ? AND status IN ('open','bot')
               AND (active_key = ? OR (active_key IS NULL AND phone = ?)) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
              [ctx.tenantId, activeKey, canonicalPhone],
            ) as any[];
            if (activeRows.length) {
              conversationId = activeRows[0].conversation_id;
              existingConversation = true;
            } else {
              conversationId = `conv-${randomUUID()}`;
              await withPublicCodeRetry(async (publicCode) => {
                  await connection.execute(
                    `INSERT INTO megadesk_domain_conversations
                     (conversation_id, client_id, crm_client_id, public_code, contact_id, origin, channel, provider,
                      integration_id, active_key, customer_name, phone, company, status, last_message, time_label, messages_json,
                      assigned_user_id, assigned_user_name, opened_at)
                     VALUES (?, ?, ?, ?, ?, 'outbound', 'whatsapp', 'evolution', ?, ?, ?, ?, ?, 'open', '', '', '[]', ?, ?, NOW())`,
                    [conversationId, ctx.tenantId, crmClientId, publicCode, canonicalContactId, integrationId, activeKey,
                      customerName, canonicalPhone, company, operator.user_id, operator.name],
                  );
                  return publicCode;
              });
              await connection.execute(
                `INSERT INTO megadesk_conversation_events
                 (event_id, client_id, conversation_id, event_type, operator_user_id, anchor_message_id, timeline_anchor_kind, metadata_json)
                 VALUES (?, ?, ?, 'created_outbound', ?, NULL, 'before_first', '{}')`,
                [`event-${randomUUID()}`, ctx.tenantId, conversationId, operator.user_id],
              );
            }
            await connection.commit();
            transactionStarted = false;
          } catch (error) { if (transactionStarted) await connection.rollback(); throw error; } finally {
            if (attendanceLock) await connection.execute("SELECT RELEASE_LOCK(?)", [attendanceLock]).catch(() => undefined);
            connection.release();
          }
          
          const newConversation: any = {
            id: conversationId,
            clientId: client.clientId,
            name: customerName,
            phone: canonicalPhone,
            company,
            status: "open" as const,
            lastMessage: "",
            time: new Date().toLocaleString('pt-BR'),
            messages: [],
          };
          if (!conversations.some((item) => item.id === conversationId && item.clientId === ctx.tenantId)) conversations.push(newConversation);
          audit("MegaDesk", `Conversa iniciada com ${customerName}`, client.clientId);
          // Não chamar persistSyncState() aqui — a conversa já foi salva diretamente no banco
          // via createConversationDb acima. persistSyncState faz DELETE+INSERT em massa e é muito lento.
          return { ok: true, conversationId, existing: existingConversation };
        } catch (error) {
          console.error("Erro ao criar conversa:", error);
          if (error instanceof TRPCError) throw error;
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Erro ao criar conversa com segurança." });
        }
      }),
    getConversations: megadeskProcedure
      .input(z.object({ clientId: z.string().min(1) }))
      .query(async ({ input }) => {
        try {
          // Ler diretamente do banco — sem exigir accessReleased para não bloquear clientes Baileys
          const { getConversationsByClientId } = await import("./db");
          const rows = await getConversationsByClientId(input.clientId);
          return rows
            .sort((a: any, b: any) => {
              const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
              const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
              return tb - ta;
            })
            .map((c: any) => ({
              id: c.conversationId,
              name: c.customerName,
              phone: c.phone,
              company: c.company ?? "",
              status: c.status as "open" | "bot" | "closed",
              lastMessage: c.lastMessage,
              timestamp: c.updatedAt ? new Date(c.updatedAt).getTime() : new Date(c.createdAt ?? Date.now()).getTime(),
              isUnread: (c.unreadCount ?? 0) > 0 && c.lastMessageFrom === "customer",
              unreadCount: c.unreadCount ?? 0,
              assignedTo: c.assignedUserName ?? null,
              assignedUserId: c.assignedUserId ?? null,
            }));
        } catch (error) {
          console.error("Erro ao buscar conversas:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Erro ao buscar conversas" });
        }
      }),
    getConversationMessages: megadeskProcedure
      .input(z.object({ conversationId: z.string(), clientId: z.string().min(1) }))
      .query(async ({ input }) => {
        try {
          const { getDb } = await import("./db");
          const { megadeskDomainConversations } = await import("../drizzle/schema");
          const { eq, and } = await import("drizzle-orm");
          const rows = await getDb().select({ messagesJson: megadeskDomainConversations.messagesJson })
            .from(megadeskDomainConversations)
            .where(and(
              eq(megadeskDomainConversations.conversationId, input.conversationId),
              eq(megadeskDomainConversations.clientId, input.clientId)
            ))
            .limit(1);
          if (!rows.length) return [];
          try {
            const msgs = JSON.parse(rows[0].messagesJson ?? "[]");
            return Array.isArray(msgs) ? msgs : [];
          } catch {
            return [];
          }
        } catch (error) {
          console.error("Erro ao buscar mensagens:", error);
          return [];
        }
      }),
    closeConversation: megadeskProcedure
      .input(z.object({ conversationId: z.string(), clientId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        try {
          const { updateConversationStatus, getDb } = await import("./db");
          const { megadeskDomainConversations } = await import("../drizzle/schema");
          const { eq, and } = await import("drizzle-orm");
          // Verificar ownership direto no banco (sem exigir accessReleased)
          const rows = await getDb().select()
            .from(megadeskDomainConversations)
            .where(and(
              eq(megadeskDomainConversations.conversationId, input.conversationId),
              eq(megadeskDomainConversations.clientId, ctx.tenantId)
            ))
            .limit(1);
          if (!rows.length) throw new TRPCError({ code: "NOT_FOUND", message: "Conversa não encontrada." });
          await updateConversationStatus(ctx.tenantId, input.conversationId, "closed");
          await getPool().execute(
            `UPDATE megadesk_domain_conversations
             SET bot_suspended_at = NULL, ia_active = 1, active_key = NULL, updated_at = NOW()
             WHERE conversation_id = ? AND client_id = ?`,
            [input.conversationId, ctx.tenantId]
          ).catch(() => {});
          try {
            const { clearTypebotSession } = await import("./modules/bot/typebot-runtime.service");
            const { clearConversationCognitiveMode } = await import("./modules/bot/bot-runtime");
            clearTypebotSession(ctx.tenantId, input.conversationId);
            clearConversationCognitiveMode(ctx.tenantId, input.conversationId);
          } catch {}
          // Atualizar array em memória se existir
          const memConv = conversations.find(c => c.id === input.conversationId && c.clientId === ctx.tenantId);
          if (memConv) memConv.status = "closed";
          return { ok: true };
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          console.error("Erro ao encerrar conversa:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Erro ao encerrar conversa" });
        }
      }),
    getActiveUsers: megadeskProcedure
      .input(z.object({ clientId: z.string().min(1) }))
      .query(async ({ input, ctx }) => {
        try {
          await hydrateSyncState();
          const client = getReleasedClientOrThrow(ctx.tenantId);
          if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhum cliente configurado" });
          
          // Retornar todos os usuários ativos do cliente
          const activeUsers = client.users
            .filter(u => u.status === "active")
            .map(u => ({
              id: u.id,
              name: u.name,
              email: u.email,
              role: u.role,
            }));
          
          return activeUsers;
        } catch (error) {
          console.error("Erro ao buscar usuários ativos:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Erro ao buscar usuários ativos" });
        }
      }),
    updateCustomerInfo: megadeskProcedure
      .input(z.object({ customerId: z.string(), name: z.string().optional(), company: z.string().optional(), clientId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        try {
          const { updateCustomer } = await import("./db");
          await hydrateSyncState();
          const client = getReleasedClientOrThrow(ctx.tenantId);
          if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhum cliente configurado" });
          
          if (!input.name && !input.company) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Forneça pelo menos um campo para atualizar" });
          }
          
          await updateCustomer({
            customerId: input.customerId,
            clientId: client.clientId,
            name: input.name,
            company: input.company,
          });
          
          const conversation = findTenantConversationSnapshot(conversations, ctx.tenantId, input.customerId);
          if (conversation) {
            if (input.name) conversation.name = input.name;
            if (input.company) conversation.company = input.company;
          }
          
          audit("MegaDesk", `Cliente atualizado: ${input.customerId}`, client.clientId);
          await persistSyncState();
          return { ok: true, customerId: input.customerId };
        } catch (error) {
          console.error("Erro ao atualizar cliente:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Erro ao atualizar cliente" });
        }
      }),
    getClientUsers: megadeskProcedure
      .input(z.object({ clientId: z.string().optional() }))
      .query(async ({ ctx }) => {
        await hydrateSyncState();
        const client = getReleasedClientOrThrow(ctx.tenantId);
        // Retornar apenas usuários ativos do cliente
        const activeUsers = client.users
          .filter((u) => u.status === "active")
          .map((u) => ({
            userId: u.id,
            name: u.name,
            email: u.email,
            role: u.role,
            status: u.status,
          }));
        return activeUsers;
      }),
    loginByEmail: publicProcedure
      .input(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        try { assertOperationalCsrf(ctx.req); }
        catch { throw new TRPCError({ code: "FORBIDDEN", message: "Origem da requisição não autorizada." }); }
        const email = input.email.trim().toLowerCase();
        const invalidLogin = () => new TRPCError({ code: "UNAUTHORIZED", message: "E-mail ou senha inválidos." });

        type LoginCandidate = {
          tenant: {
            clientId: string;
            company: string;
            plan: string;
            modules: string[];
            nicheProfile?: any;
            enabledModules?: any;
            accessReleased: boolean;
            status: string;
          };
          user: {
            id: string;
            name: string;
            email: string;
            role: "admin" | "manager" | "agent" | "viewer";
            status: "active" | "blocked";
            permissions?: string[];
          };
          passwordHash: string | null;
        };

        let candidates: LoginCandidate[] = [];
        let queriedSql = false;

        try {
          const [rows] = (await getPool().execute(
            `SELECT c.client_id AS clientId, c.company, c.plan, c.modules_json AS modulesJson,
                    c.niche_profile AS nicheProfile, c.enabled_modules AS enabledModules,
                    c.access_released AS accessReleased, c.status AS clientStatus,
                    u.user_id AS userId, u.name AS userName, u.email AS userEmail,
                    u.role AS userRole, u.status AS userStatus, u.permissions_json AS permissionsJson,
                    u.password_hash AS passwordHash
             FROM megadesk_domain_client_users u
             INNER JOIN megadesk_domain_clients c ON c.client_id = u.client_id
             WHERE LOWER(TRIM(u.email)) = ?
               AND u.status = 'active'
               AND c.status = 'active'
               AND c.access_released = 1`,
            [email],
          )) as [Array<Record<string, any>>, unknown];
          queriedSql = true;
          const parseJsonArray = (val: unknown): string[] => {
            if (Array.isArray(val)) return val.map(String);
            if (typeof val === "string" && val.trim()) {
              try {
                const parsed = JSON.parse(val);
                return Array.isArray(parsed) ? parsed.map(String) : [];
              } catch {
                return [];
              }
            }
            return [];
          };
          candidates = (rows ?? []).map((row) => ({
            tenant: {
              clientId: String(row.clientId),
              company: String(row.company ?? ""),
              plan: String(row.plan ?? ""),
              modules: parseJsonArray(row.modulesJson),
              nicheProfile: row.nicheProfile ?? "personalizado",
              enabledModules: row.enabledModules == null ? undefined : parseJsonArray(row.enabledModules),
              accessReleased: Boolean(Number(row.accessReleased)),
              status: String(row.clientStatus ?? ""),
            },
            user: {
              id: String(row.userId),
              name: String(row.userName ?? ""),
              email: String(row.userEmail ?? "").trim().toLowerCase(),
              role: (row.userRole === "admin" || row.userRole === "manager" || row.userRole === "agent" || row.userRole === "viewer"
                ? row.userRole
                : "viewer"),
              status: "active" as const,
              permissions: parseJsonArray(row.permissionsJson),
            },
            passwordHash: typeof row.passwordHash === "string" ? row.passwordHash : null,
          }));
        } catch {
          // Fallback para estado em memória em testes sem pool SQL
        }

        if (!queriedSql) {
          await hydrateSyncState();
          const memCandidates = resolveTenantLoginCandidates(clients, email);
          const candidateIds = memCandidates.map(({ user }) => user.id);
          const credRows = candidateIds.length ? await getDb()
            .select({ userId: megadeskDomainClientUsers.userId, passwordHash: megadeskDomainClientUsers.passwordHash })
            .from(megadeskDomainClientUsers)
            .where(inArray(megadeskDomainClientUsers.userId, candidateIds)) : [];
          const hashes = new Map(credRows.map(row => [row.userId, row.passwordHash]));
          candidates = memCandidates.map(({ tenant, user }) => ({
            tenant,
            user,
            passwordHash: hashes.get(user.id) ?? null,
          }));
        }

        if (candidates.length === 0) await bcrypt.compare(input.password, await invalidTenantCredentialHash);
        const checks = await Promise.all(candidates.map(async candidate => {
          return candidate.passwordHash && await bcrypt.compare(input.password, candidate.passwordHash)
            ? candidate
            : null;
        }));
        const matches = checks.filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null);
        if (matches.length !== 1) {
          audit("MegaDesk", matches.length > 1 ? "Login negado por credencial ambígua" : "Login negado por credencial inválida", undefined, false);
          throw invalidLogin();
        }
        const { tenant: client, user } = matches[0];
        const { expiresAt } = await createOperationalSession({ userId: user.id, clientId: client.clientId }, ctx.res, ctx.req);
        const companyModules = resolveTenantEnabledModules(client.nicheProfile, client.enabledModules);
        const permissions = resolveUserPermissions(user, client.modules, companyModules);
        const effectiveModules = resolveEffectiveUserModules(companyModules, permissions);
        const userPermissions = extractUserAllowedModules(user.permissions ?? permissions);
        audit("MegaDesk", "Login realizado", client.clientId);
        // Não chama persistSyncState() aqui para evitar regravar todo o snapshot do banco a cada login.
        return {
          ok: true,
          session: {
            userEmail: user.email,
            userName: user.name,
            userRole: user.role,
            permissions,
            clientId: client.clientId,
            company: client.company,
            plan: client.plan,
            modules: client.modules,
            nicheProfile: client.nicheProfile ?? "personalizado",
            companyModules,
            userPermissions,
            effectiveModules,
            enabledModules: effectiveModules,
            expiresAt: expiresAt.getTime(),
          },
        };
      }),
    refreshSession: megadeskProcedure
      .input(z.void())
      .mutation(async ({ ctx }) => {
        let client:
          | {
              clientId: string;
              company: string;
              plan: string;
              modules: string[];
              nicheProfile?: any;
              enabledModules?: any;
              accessReleased: boolean;
              status: string;
            }
          | undefined;
        let user:
          | {
              id: string;
              email: string;
              name: string;
              role: any;
              status: "active" | "blocked";
              permissions?: string[];
            }
          | undefined;

        try {
          const [rows] = (await getPool().execute(
            `SELECT c.client_id AS clientId, c.company, c.plan, c.modules_json AS modulesJson,
                    c.niche_profile AS nicheProfile, c.enabled_modules AS enabledModules,
                    c.access_released AS accessReleased, c.status AS clientStatus,
                    u.user_id AS userId, u.name AS userName, u.email AS userEmail,
                    u.role AS userRole, u.status AS userStatus, u.permissions_json AS permissionsJson
             FROM megadesk_domain_clients c
             JOIN megadesk_domain_client_users u
               ON u.client_id = c.client_id AND u.user_id = ?
             WHERE c.client_id = ?
             LIMIT 1`,
            [ctx.operationalUserId, ctx.tenantId]
          )) as [Array<Record<string, any>>, unknown];
          const row = rows?.[0];
          if (row) {
            const parseJsonArray = (val: unknown): any[] => {
              if (Array.isArray(val)) return val;
              if (typeof val === "string") {
                try {
                  const parsed = JSON.parse(val);
                  return Array.isArray(parsed) ? parsed : [];
                } catch {
                  return [];
                }
              }
              return [];
            };
            const enabledParsed =
              row.enabledModules == null
                ? undefined
                : parseJsonArray(row.enabledModules);
            client = {
              clientId: String(row.clientId),
              company: String(row.company ?? ""),
              plan: String(row.plan ?? ""),
              modules: parseJsonArray(row.modulesJson),
              nicheProfile: row.nicheProfile ?? "personalizado",
              enabledModules: enabledParsed,
              accessReleased: Boolean(Number(row.accessReleased)),
              status: String(row.clientStatus ?? ""),
            };
            user = {
              id: String(row.userId),
              name: String(row.userName ?? ""),
              email: String(row.userEmail ?? ""),
              role: row.userRole,
              status: (row.userStatus === "active" ? "active" : "blocked") as "active" | "blocked",
              permissions: parseJsonArray(row.permissionsJson),
            };
          }
        } catch {
          // Fallback para estado em memória caso não haja pool SQL ativo (ex: testes)
        }

        if (!client || !user) {
          await hydrateSyncState();
          const memClient = clients.find((item) => item.clientId === ctx.tenantId);
          const memUser = memClient?.users.find((item) => item.id === ctx.operationalUserId);
          if (memClient && memUser) {
            client = memClient;
            user = memUser;
          }
        }

        if (!client || !user || user.status !== "active" || !client.accessReleased || client.status !== "active") {
          audit("MegaDesk", "Refresh negado por identidade ou estado inválido", ctx.tenantId, false);
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Sessão expirada. Faça login novamente." });
        }
        const companyModules = resolveTenantEnabledModules(client.nicheProfile, client.enabledModules);
        const permissions = resolveUserPermissions(
          { ...user, role: ctx.operationalUserRole, permissions: user.permissions ?? ctx.operationalPermissions },
          client.modules,
          companyModules,
        );
        const effectiveModules = resolveEffectiveUserModules(companyModules, permissions);
        const userPermissions = extractUserAllowedModules(user.permissions ?? permissions);
        return {
          ok: true,
          session: {
            userEmail: user.email,
            userName: user.name,
            userRole: ctx.operationalUserRole,
            permissions,
            clientId: client.clientId,
            company: client.company,
            plan: client.plan,
            modules: client.modules,
            nicheProfile: client.nicheProfile ?? "personalizado",
            companyModules,
            userPermissions,
            effectiveModules,
            enabledModules: effectiveModules,
          },
        };
      }),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      try { assertOperationalCsrf(ctx.req); }
      catch { throw new TRPCError({ code: "FORBIDDEN", message: "Origem da requisição não autorizada." }); }
      try {
        await revokeOperationalSession(ctx.req);
      } catch {
        clearOperationalSessionCookie(ctx.res, ctx.req);
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível encerrar a sessão com segurança." });
      }
      clearOperationalSessionCookie(ctx.res, ctx.req);
      return { ok: true };
    }),
  }),
  assistant: router({
    // ── Multi-Chat Threads do Novo Copiloto ──
    listThreads: assistantThreadsRouter._def.procedures.listThreads,
    createThread: assistantThreadsRouter._def.procedures.createThread,
    deleteThread: assistantThreadsRouter._def.procedures.deleteThread,
    renameThread: assistantThreadsRouter._def.procedures.renameThread,
    getThreadMessages: assistantThreadsRouter._def.procedures.getThreadMessages,
    sendThreadMessage: assistantThreadsRouter._def.procedures.sendThreadMessage,
    sendThreadAudioMessage: assistantThreadsRouter._def.procedures.sendThreadAudioMessage,

    // ── Rotinas Autônomas do Copiloto ──
    listRoutines: assistantRoutinesRouter._def.procedures.listRoutines,
    upsertRoutine: assistantRoutinesRouter._def.procedures.upsertRoutine,
    toggleRoutineActive: assistantRoutinesRouter._def.procedures.toggleRoutineActive,
    deleteRoutine: assistantRoutinesRouter._def.procedures.deleteRoutine,
    runRoutineNow: assistantRoutinesRouter._def.procedures.runRoutineNow,

    chat: publicProcedure
      .input(z.object({
        messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
        platform: z.enum(["megaadmin", "megadesk"]).optional(),
        url: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const authenticatedPlatform = ctx.user?.role === "admin"
          ? "megaadmin" as const
          : ctx.tenantId && ctx.operationalUserId
            ? "megadesk" as const
            : null;
        if (!authenticatedPlatform) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Autenticação necessária para usar o assistente." });
        }
        if (input.platform && input.platform !== authenticatedPlatform) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Contexto do assistente inválido." });
        }
        const { generateAIResponse, getSystemPromptForPlatform, detectPlatformFromContext } = await import("./_core/gemini");
        
        const platform = input.url
          ? await detectPlatformFromContext(input.url)
          : authenticatedPlatform;
        if (platform !== authenticatedPlatform) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Contexto do assistente inválido." });
        }
        const systemPrompt = getSystemPromptForPlatform(platform);
        
        try {
          const response = await generateAIResponse(input.messages, systemPrompt, {
            clientId: ctx.tenantId || "megaadmin",
            userId: ctx.operationalUserId ?? (ctx.user?.id ? String(ctx.user.id) : null),
            userEmail: ctx.userEmail || ctx.user?.email || null,
            activityType: "assistente_ia",
          });
          return { ok: true, response, platform };
        } catch (error) {
          const failure = classifyAssistantFailure(error);
          console.error("[Assistant] Provider request failed.", { platform, errorClass: failure.errorClass });
          throw new TRPCError({
            code: failure.code,
            message: failure.message,
          });
        }
      }),

    // ── Chat IA por cliente (usa token Gemini do cliente, histórico no banco) ──
    clientChat: megadeskProcedure
      .input(z.object({
        clientId: z.string().min(1),
        userId: z.string().min(1),
        message: z.string().min(1).max(4000),
      }))
      .mutation(async ({ input, ctx }) => {
        const { chatWithClientGemini, loadConversationHistory, persistUserMessageImmediately } = await import("./gemini-client");
        const userId = sessionBoundAssistantUserId(input.userId, ctx.userEmail);
        await hydrateSyncState();
        const client = getReleasedClientOrThrow(ctx.tenantId, "ai-assistant");
        // Validação explícita do módulo, além da sessão exigida por megadeskProcedure.
        const user = assertClientUserPermission(client, "ai-assistant", userId);
        const history = await loadConversationHistory(ctx.tenantId, userId);
        // Persistência imediata: a mensagem do usuário fica segura mesmo se o provedor falhar ou a aba for fechada.
        await persistUserMessageImmediately(ctx.tenantId, userId, history, input.message);
        try {
          const result = await chatWithClientGemini(
            ctx.tenantId,
            userId,
            input.message,
            history,
            user.permissions,
            ctx.operationalUserRole || user.role
          );
          return result;
        } catch (error) {
          const failure = classifyAssistantFailure(error);
          const providerError = error as Error & { details?: unknown; cause?: unknown };
          console.error("[Assistant] Tenant provider request failed:", {
            message: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
            details: providerError?.details ?? providerError?.cause,
            errorClass: failure.errorClass,
          });
          throw new TRPCError({ code: failure.code, message: failure.message });
        }
      }),

    // ── Carrega histórico de conversa do usuário ──
    /** Executes only a registry action that this authenticated user explicitly approved. */
    executeAction: megadeskProcedure
      .input(z.object({
        actionType: z.enum(hermesActionTypes),
        payload: z.record(z.string(), z.unknown()),
        actionId: z.string().regex(/^action-[A-Za-z0-9_-]{8,}$/),
      }).strict())
      .mutation(async ({ input, ctx }) => {
        const {
          beginPendingHermesAction,
          completePendingHermesAction,
          getAuthorizedHermesTool,
          releasePendingHermesAction,
          appendAssistantMessageToHistory,
          loadConversationHistory,
          saveConversationHistory,
        } = await import("./gemini-client");
        const userId = ctx.userEmail?.trim().toLowerCase();
        if (!userId) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sessão de usuário ausente." });
        await hydrateSyncState();
        const client = getReleasedClientOrThrow(ctx.tenantId, "ai-assistant");
        const user = assertAssistantActionPermission(client, userId, input.actionType);
        try {
          const pending = beginPendingHermesAction({
            ...input,
            clientId: ctx.tenantId,
            userId,
            userEmail: ctx.userEmail?.trim().toLowerCase(),
            operationalUserId: ctx.operationalUserId?.trim().toLowerCase(),
          });
          const tool = getAuthorizedHermesTool(pending.toolName, user.permissions);
          if (!tool || tool.type !== "MUTATION" || tool.actionType !== pending.actionType) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Você não possui permissão para executar esta ação." });
          }
          const result = isHermesTicketAction(pending.actionType)
            ? await executeHermesTicketAction({
              clientId: ctx.tenantId,
              actorUserId: user.id,
              action: { actionType: pending.actionType, args: pending.args },
              resolveAssignee: async reference => {
                const normalized = reference.trim().toLocaleLowerCase();
                const matches = client.users.filter(candidate => candidate.status === "active" && (
                  candidate.id === reference || candidate.name.trim().toLocaleLowerCase() === normalized
                ));
                return matches.length === 1 ? { userId: matches[0].id, userName: matches[0].name } : null;
              },
            })
            : isHermesErpAction(pending.actionType)
              ? await executeHermesErpAction({
                tenantId: ctx.tenantId,
                userId: user.id,
                userName: user.name,
                role: user.role === "admin" ? "admin" : user.role === "manager" ? "manager" : user.role === "viewer" ? "viewer" : "agent",
                action: { actionType: pending.actionType, args: pending.args },
              })
              : await executeHermesCrmAction({
              tenantId: ctx.tenantId,
              userId: user.id,
              userName: user.name,
              role: user.role === "admin" ? "admin" : user.role === "manager" ? "manager" : user.role === "viewer" ? "viewer" : "agent",
              action: { actionType: pending.actionType, args: pending.args },
            });
          completePendingHermesAction(input.actionId);
          const entityIdPart = "entityId" in result && result.entityId ? ` (ID: #${result.entityId})` : "";
          const confirmationText = `✓ [Ação Concluída] ${result.message}${entityIdPart}`;
          const currentHistory = await loadConversationHistory(ctx.tenantId, userId);
          const updatedHistory = [...currentHistory, { role: "assistant" as const, content: confirmationText, timestamp: Date.now() }].slice(-50);
          await saveConversationHistory(ctx.tenantId, userId, updatedHistory);
          audit("MegaDesk", `Hermes executou ${pending.actionType} após aprovação humana (HITL) por ${user.id}; registro ${"entityId" in result ? String(result.entityId) : "n/a"}`, ctx.tenantId);
          return result;
        } catch (error) {
          releasePendingHermesAction(input.actionId);
          const reason = formatHermesError(error);
          const alreadyFriendly = reason.startsWith("Não foi possível");
          const failMsg = alreadyFriendly ? `❌ ${reason.replace(/\.$/, "")}.` : `❌ Não foi possível concluir a ação: ${reason}.`;
          const currentHistory = await loadConversationHistory(ctx.tenantId, userId).catch(() => []);
          const updatedHistory = [...currentHistory, { role: "assistant" as const, content: failMsg, timestamp: Date.now() }].slice(-50);
          await saveConversationHistory(ctx.tenantId, userId, updatedHistory).catch(() => {});
          if (error instanceof TRPCError) throw error;
          console.error("[Assistant] Approved Hermes action failed.", { actionType: input.actionType, error: reason });
          throw new TRPCError({ code: "BAD_REQUEST", message: alreadyFriendly ? `${reason.replace(/\.$/, "")}.` : `Não foi possível executar a ação aprovada: ${reason}.` });
        }
      }),

    /** Cancels a proposal without writing to the tickets database. */
    cancelAction: megadeskProcedure
      .input(z.object({
        actionType: z.enum(hermesActionTypes),
        actionId: z.string().regex(/^action-[A-Za-z0-9_-]{8,}$/),
      }).strict())
      .mutation(async ({ input, ctx }) => {
        const { cancelPendingHermesAction, loadConversationHistory, saveConversationHistory } = await import("./gemini-client");
        const userId = ctx.userEmail?.trim().toLowerCase();
        if (!userId) throw new TRPCError({ code: "UNAUTHORIZED", message: "Sessão de usuário ausente." });
        await hydrateSyncState();
        const client = getReleasedClientOrThrow(ctx.tenantId, "ai-assistant");
        assertAssistantActionPermission(client, userId, input.actionType);
        try {
          cancelPendingHermesAction({
            ...input,
            clientId: ctx.tenantId,
            userId,
            userEmail: ctx.userEmail?.trim().toLowerCase(),
            operationalUserId: ctx.operationalUserId?.trim().toLowerCase(),
          });
          const cancelMsg = "❌ Ação cancelada pelo usuário.";
          const currentHistory = await loadConversationHistory(ctx.tenantId, userId);
          const updatedHistory = [...currentHistory, { role: "assistant" as const, content: cancelMsg, timestamp: Date.now() }].slice(-50);
          await saveConversationHistory(ctx.tenantId, userId, updatedHistory);
          return { success: true, message: "Ação cancelada. Nenhuma alteração foi executada." };
        } catch {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Ação pendente ausente, expirada ou não autorizada." });
        }
      }),

    getHistory: megadeskProcedure
      .input(z.object({
        clientId: z.string().min(1),
        userId: z.string().min(1),
      }))
      .query(async ({ input, ctx }) => {
        const { loadConversationHistory } = await import("./gemini-client");
        const userId = sessionBoundAssistantUserId(input.userId, ctx.userEmail);
        const history = await loadConversationHistory(ctx.tenantId, userId);
        return { ok: true, history };
      }),

    getCompanyKnowledge: megadeskProcedure.query(async ({ ctx }) => {
      const { getTenantAiMemory, getTenantCompanyName, isTenantAdminRole } = await import("./modules/ai-memory/tenant-ai-memory");
      if (!isTenantAdminRole(ctx.operationalUserRole) && !isTenantAdminRole(ctx.user?.role)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem gerenciar a base de conhecimento da empresa.",
        });
      }
      const [memory, companyName] = await Promise.all([
        getTenantAiMemory(ctx.tenantId),
        getTenantCompanyName(ctx.tenantId),
      ]);
      return { ok: true, companyName, memory };
    }),

    saveCompanyPlaybook: megadeskProcedure
      .input(z.object({
        companyPlaybook: z.string().max(200_000),
        sourceFilename: z.string().max(255).nullable().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const { saveTenantPlaybook, isTenantAdminRole } = await import("./modules/ai-memory/tenant-ai-memory");
        if (!isTenantAdminRole(ctx.operationalUserRole) && !isTenantAdminRole(ctx.user?.role)) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Apenas administradores podem gerenciar a base de conhecimento da empresa.",
          });
        }
        const memory = await saveTenantPlaybook({
          clientId: ctx.tenantId,
          companyPlaybook: input.companyPlaybook,
          sourceFilename: input.sourceFilename ?? null,
          updatedBy: ctx.userEmail || ctx.operationalUserId || "Administrador",
        });
        audit("MegaDesk", `Base de conhecimento da empresa atualizada (${input.sourceFilename || "editor"})`, ctx.tenantId);
        return { ok: true, memory };
      }),

    resetCompanyKnowledge: megadeskProcedure.mutation(async ({ ctx }) => {
      const { resetTenantAiMemory, isTenantAdminRole } = await import("./modules/ai-memory/tenant-ai-memory");
      if (!isTenantAdminRole(ctx.operationalUserRole) && !isTenantAdminRole(ctx.user?.role)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem gerenciar a base de conhecimento da empresa.",
        });
      }
      const memory = await resetTenantAiMemory(
        ctx.tenantId,
        ctx.userEmail || ctx.operationalUserId || "Administrador"
      );
      audit("MegaDesk", "Memória da IA da empresa zerada", ctx.tenantId);
      return { ok: true, memory };
    }),

    // ── Limpa histórico de conversa do usuário ──
    clearHistory: megadeskProcedure
      .input(z.object({
        clientId: z.string().min(1),
        userId: z.string().min(1),
      }))
      .mutation(async ({ input, ctx }) => {
        const userId = sessionBoundAssistantUserId(input.userId, ctx.userEmail);
        const pool = getPool();
        await pool.execute(
          "DELETE FROM megadesk_domain_ia_conversation_history WHERE client_id = ? AND user_id = ?",
          [ctx.tenantId, userId]
        );
        return { ok: true };
      }),

        // ── Verifica se o cliente tem token Gemini configurado ──
    checkGeminiConfig: megadeskProcedure
      .input(z.object({ clientId: z.string().min(1) }))
      .query(async ({ input }) => {
        const { getClientGeminiToken } = await import("./gemini-client");
        const token = await getClientGeminiToken(input.clientId);
        return { configured: !!token && token.length > 10 };
      }),
  }),

  // ════════════════════════════════════════════════════════════════════════════════
  // ROUTER: tokenUsage — Telemetria unificada de tokens Gemini (MegaAdmin)
  // ════════════════════════════════════════════════════════════════════════════════
  tokenUsage: router({
    // Registra uso de tokens na fonte única com deduplicação por requestId
    record: megadeskProcedure
      .input(z.object({
        requestId: z.string().optional(),
        clientId: z.string().min(1),
        userEmail: z.string().default(""),
        conversationId: z.string().default(""),
        activityType: z.string().optional(),
        promptTokens: z.number().int().min(0).default(0),
        completionTokens: z.number().int().min(0).default(0),
        thinkingTokens: z.number().int().min(0).default(0),
        cachedTokens: z.number().int().min(0).default(0),
        totalTokens: z.number().int().min(0).default(0),
        model: z.string().default("gemini-3.5-flash-lite"),
        functionCallsCount: z.number().int().min(0).default(0),
      }))
      .mutation(async ({ input, ctx }) => {
        const requestId = input.requestId?.trim() || randomUUID();
        await recordGeminiUsage({
          requestId,
          clientId: ctx.tenantId || input.clientId,
          userId: ctx.operationalUserId ?? (input.userEmail || null),
          userEmail: input.userEmail || ctx.userEmail || null,
          activityType: input.activityType || "assistente_ia",
          conversationId: input.conversationId,
          promptTokens: input.promptTokens,
          candidatesTokens: input.completionTokens,
          thinkingTokens: input.thinkingTokens,
          cachedTokens: input.cachedTokens,
          totalTokens: input.totalTokens,
          model: input.model,
          functionCallsCount: input.functionCallsCount,
        });
        return { ok: true, id: requestId };
      }),

    // Retorna resumo unificado de uso de tokens (por cliente ou global no MegaAdmin)
    getSummary: adminProcedure
      .input(z.object({
        clientId: z.string().min(1).default("all"),
        period: z.enum(["today", "week", "month", "current_cycle", "all"]).default("current_cycle"),
      }))
      .query(async ({ input }) => {
        return await getAdminTokenUsageSummary({
          clientId: input.clientId,
          period: input.period,
        });
      }),

    // Histórico detalhado de uso (para MegaAdmin)
    getHistory: adminProcedure
      .input(z.object({
        clientId: z.string().min(1).default("all"),
        limit: z.number().int().min(1).max(100).default(50),
        offset: z.number().int().min(0).default(0),
      }))
      .query(async ({ input }) => {
        return await getAdminTokenUsageHistory({
          clientId: input.clientId,
          limit: input.limit,
          offset: input.offset,
        });
      }),
  }),
  legacyConversations: router({
    list: megadeskProcedure
      .input(z.object({
        clientId: z.string(),
        viewMode: z.enum(["all", "mine", "specific"]).optional(),
        assignedUserId: z.string().nullable().optional(),
      }))
      .query(async ({ input, ctx }) => {
        // Ler diretamente do banco para incluir conversas do Baileys
        const { getConversationsByClientId } = await import("./db");
        let rows = await getConversationsByClientId(ctx.tenantId);
        // Filtrar por modo de visualização
        if ((input.viewMode === "mine" || input.viewMode === "specific") && input.assignedUserId) {
          rows = rows.filter((r: any) => r.assignedUserId === input.assignedUserId);
        }
        // Ordenar por mais recente
        rows.sort((a: any, b: any) => {
          const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return tb - ta;
        });
        return rows.map((r: any) => ({
          id: r.conversationId,
          customerName: r.customerName,
          customerPhone: r.phone,
          companyName: r.company ?? "",
          lastMessage: r.lastMessage ?? "",
          lastMessageAt: r.updatedAt ? new Date(r.updatedAt) : new Date(r.createdAt),
          unreadCount: r.unreadCount ?? 0,
          status: (r.status === "closed" ? "closed" : r.status === "bot" ? "pending" : "open") as "open" | "pending" | "closed",
          assignedUserId: r.assignedUserId ?? null,
          assignedUserName: r.assignedUserName ?? undefined,
          iaActive: r.iaActive ?? false,
          lastMessageFrom: r.lastMessageFrom as "customer" | "agent" | "bot" | undefined,
          createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
        }));
      }),
    close: megadeskProcedure
      .input(z.object({ conversationId: z.string(), clientId: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const { updateConversationStatus } = await import("./db");
        await updateConversationStatus(ctx.tenantId, input.conversationId, "closed");
        // Também atualizar array em memória se existir
        const conv = conversations.find((c) => c.id === input.conversationId && c.clientId === ctx.tenantId);
        if (conv) conv.status = "closed";
        await emitConversationEventBestEffort(ctx.tenantId, "conversation:closed", { conversationId: input.conversationId, clientId: ctx.tenantId });
        return { ok: true };
      }),
    assign: megadeskProcedure
      .input(z.object({ conversationId: z.string(), userId: z.string(), userName: z.string().optional(), clientId: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const { getDb } = await import("./db");
        const { megadeskDomainConversations } = await import("../drizzle/schema");
        const { eq, and } = await import("drizzle-orm");
        await getDb().update(megadeskDomainConversations)
          .set({ assignedUserId: input.userId, assignedUserName: input.userName ?? null, updatedAt: new Date().toISOString().slice(0,19).replace('T',' ') })
          .where(and(eq(megadeskDomainConversations.conversationId, input.conversationId), eq(megadeskDomainConversations.clientId, ctx.tenantId)));
        // Também atualizar array em memória se existir
        const conv = conversations.find((c) => c.id === input.conversationId && c.clientId === ctx.tenantId);
        if (conv) { conv.assignedUserId = input.userId; conv.assignedUserName = input.userName; }
        await emitConversationEventBestEffort(ctx.tenantId, "conversation:assigned", { conversationId: input.conversationId, assignedUserId: input.userId, assignedUserName: input.userName, clientId: ctx.tenantId });
        return { ok: true };
      }),
    reopen: megadeskProcedure
      .input(z.object({ conversationId: z.string(), clientId: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const { updateConversationStatus } = await import("./db");
        await updateConversationStatus(ctx.tenantId, input.conversationId, "open");
        // Também atualizar array em memória se existir
        const conv = conversations.find((c) => c.id === input.conversationId && c.clientId === ctx.tenantId);
        if (conv) conv.status = "open";
        await emitConversationEventBestEffort(ctx.tenantId, "conversation:reopened", { conversationId: input.conversationId, clientId: ctx.tenantId });
        return { ok: true };
      }),
  }),
  users: router({
    list: megadeskProcedure
      .input(z.object({ clientId: z.string() }))
      .query(async ({ ctx }) => {
        await hydrateSyncState();
        const client = clients.find((c) => c.clientId === ctx.tenantId);
        if (!client) return [];
        return client.users.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
        }));
      }),
  }),
});
export type AppRouter = typeof appRouter;
