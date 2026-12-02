import { describe, expect, it, vi } from "vitest";
import { resolveQuoteTemplateFilePath } from "./modules/crm/client-files/files-storage";
import { purgeTenantData, type LifecycleTransaction } from "./_core/tenant-lifecycle";
import { resolveOperationalSessionReadOnly, type OperationalSessionRepository } from "./_core/megadesk-session";
import { ENABLE_VEHICLE_QUOTE_FIELDS, resolveTenantEnabledModules } from "../shared/tenant-modules";

describe("Tenant Isolation, Standby Flag & Complete Purge", () => {
  it("ENABLE_VEHICLE_QUOTE_FIELDS permanece false por padrão e [] não vaza módulos", () => {
    expect(ENABLE_VEHICLE_QUOTE_FIELDS).toBe(false);
    expect(resolveTenantEnabledModules("personalizado", [])).toEqual([]);
    expect(resolveTenantEnabledModules("personalizado", "[]")).toEqual([]);
  });

  it("resolveQuoteTemplateFilePath isola arquivos físicos em tenants/<client_id>/quote-templates", () => {
    const fakeRoot = process.platform === "win32" ? "C:\\temp-megadesk-storage" : "/tmp/megadesk-storage";
    const pathA = resolveQuoteTemplateFilePath("cliente-a", "11111111-1111-4111-8111-111111111111", fakeRoot);
    const pathB = resolveQuoteTemplateFilePath("cliente-b", "11111111-1111-4111-8111-111111111111", fakeRoot);

    expect(pathA).not.toBe(pathB);
    expect(pathA.replace(/\\/g, "/")).toContain("/tenants/cliente-a/quote-templates/");
    expect(pathB.replace(/\\/g, "/")).toContain("/tenants/cliente-b/quote-templates/");
  });

  it("purgeTenantData remove dados vinculados de tabelas com client_id, tenant_id e registro principal", async () => {
    const executedSql: Array<{ sql: string; params?: unknown[] }> = [];
    const tx: LifecycleTransaction = {
      execute: vi.fn(async (sql: string, params?: unknown[]) => {
        executedSql.push({ sql, params });
        if (sql.includes("FROM megadesk_domain_clients WHERE client_id = ? FOR UPDATE")) {
          return [[{ client_id: "cliente-olyver", company: "Olyver", status: "active", status_type: "active" }], []];
        }
        if (sql.includes("FROM information_schema.COLUMNS")) {
          return [
            [
              { TABLE_NAME: "megadesk_domain_client_users", COLUMN_NAME: "client_id" },
              { TABLE_NAME: "megadesk_operational_sessions", COLUMN_NAME: "client_id" },
              { TABLE_NAME: "megadesk_crm_quote_templates", COLUMN_NAME: "client_id" },
              { TABLE_NAME: "megadesk_ai_usage_logs", COLUMN_NAME: "tenant_id" },
              { TABLE_NAME: "megadesk_ai_threads", COLUMN_NAME: "tenant_id" },
            ],
            [],
          ];
        }
        return [[{ affectedRows: 1 }], []];
      }),
      commit: vi.fn(async () => undefined),
      rollback: vi.fn(async () => undefined),
      release: vi.fn(),
    };

    const result = await purgeTenantData(
      { clientId: "cliente-olyver", operatorId: "admin:1", requireTestTenant: false },
      { begin: async () => tx }
    );

    expect(result.deleted).toBe(true);
    expect(tx.commit).toHaveBeenCalledOnce();
    expect(tx.rollback).not.toHaveBeenCalled();

    const joined = executedSql.map((e) => e.sql).join("\n");
    expect(joined).toContain("DELETE FROM `megadesk_domain_client_users` WHERE `client_id` = ?");
    expect(joined).toContain("DELETE FROM `megadesk_operational_sessions` WHERE `client_id` = ?");
    expect(joined).toContain("DELETE FROM `megadesk_crm_quote_templates` WHERE `client_id` = ?");
    expect(joined).toContain("DELETE FROM `megadesk_ai_usage_logs` WHERE `tenant_id` = ?");
    expect(joined).toContain("DELETE FROM `megadesk_ai_threads` WHERE `tenant_id` = ?");
    expect(joined).toContain("DELETE m FROM `megadesk_ai_thread_messages`");
    expect(joined).toContain("DELETE FROM megadesk_domain_clients WHERE client_id = ?");
  });

  it("sessão de tenant excluído ou pausado retorna null imediatamente sem entrar em loop", async () => {
    const repo: OperationalSessionRepository = {
      replaceForIdentity: vi.fn(),
      findByTokenHash: vi.fn(async () => null), // tenant ou usuário excluído (INNER JOIN não encontra)
      revokeByTokenHash: vi.fn(async () => false),
      touch: vi.fn(),
    };

    const token = "a".repeat(43);
    const session = await resolveOperationalSessionReadOnly(
      { headers: { cookie: `megadesk_session=${token}` } },
      repo
    );

    expect(session).toBeNull();
    expect(repo.findByTokenHash).toHaveBeenCalledOnce();
  });
});

