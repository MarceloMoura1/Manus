import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { filterAdminUsers, formatLastActivity } from "./AdminUsersSection";

const rows = [
  { user: { id: "u1", name: "Ana", email: "ana@a.com", role: "admin", status: "active" }, client: { clientId: "c1" } },
  { user: { id: "u2", name: "Bruno", email: "bruno@b.com", role: "agent", status: "active" }, client: { clientId: "c2" } },
  { user: { id: "u3", name: "Carla", email: "carla@a.com", role: "agent", status: "blocked" }, client: { clientId: "c1" } },
];
const presence = { u1: { online: true, lastActivityAt: new Date().toISOString() }, u2: { online: false, lastActivityAt: null } };
const base = { search: "", presence: "all" as const, role: "", clientId: "", accountStatus: "" };

describe("filtros de Usuários do MegaAdmin", () => {
  it("filtra por presença online/offline, função, cliente e situação", () => {
    expect(filterAdminUsers(rows, { ...base, presence: "online" }, presence).map((r) => r.user.id)).toEqual(["u1"]);
    expect(filterAdminUsers(rows, { ...base, presence: "offline" }, presence).map((r) => r.user.id)).toEqual(["u2", "u3"]);
    expect(filterAdminUsers(rows, { ...base, role: "agent", clientId: "c1" }, presence).map((r) => r.user.id)).toEqual(["u3"]);
    expect(filterAdminUsers(rows, { ...base, accountStatus: "blocked" }, presence).map((r) => r.user.id)).toEqual(["u3"]);
    expect(filterAdminUsers(rows, { ...base, search: "BRUNO@" }, presence).map((r) => r.user.id)).toEqual(["u2"]);
  });

  it("formata a última atividade sem inventar valores", () => {
    expect(formatLastActivity(null)).toBe("sem atividade registrada");
    expect(formatLastActivity(new Date(Date.now() - 5 * 60000).toISOString())).toBe("há 5 min");
  });
});

describe("estrutura do MegaAdmin", () => {
  const source = readFileSync(resolve(__dirname, "../pages/AdminPanel.tsx"), "utf8");

  it("posiciona Escritório do Assistente exatamente entre Usuários e Administradores", () => {
    const block = source.slice(source.indexOf("const NAV_ITEMS"), source.indexOf("function Sidebar"));
    const labels = [...block.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
    const users = labels.indexOf("Usuários");
    expect(labels[users + 1]).toBe("Escritório do Assistente");
    expect(labels[users + 2]).toBe("Administradores");
  });

  it("ao cadastrar cliente, nunca reaproveita o cliente selecionado anteriormente", () => {
    const wizardCall = source.slice(source.indexOf("<ClientWizard"));
    expect(wizardCall).toContain("setSelectedClient(created ?? null)");
    expect(wizardCall).not.toMatch(/onCreated=\{\(\) => \{[^}]*setActive\("clients"\)/);
  });
});

