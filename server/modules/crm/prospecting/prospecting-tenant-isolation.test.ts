import { afterEach, describe, expect, it, vi } from "vitest";
import * as dbMod from "../../../db";
import {
  assertValidProspectingTenantId,
  cancelProspectingQueueItem,
  deleteSavedProspectingSearch,
  getProspectingAiProfile,
  getSavedProspectingSearch,
  listSavedProspectingSearches,
  saveProspectingAiProfile,
} from "./service";

const TENANT_FAYERS = "cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3";
const TENANT_JC_BOXTRUSS = "cliente-754edffb-5c94-4ab7-a0fe-26ecc519d0a0";

function createMultiTenantProspectingPool() {
  const savedSearches = new Map<
    string,
    {
      id: string;
      client_id: string;
      user_id: string;
      niche: string;
      searched_terms_json: string;
      city: string;
      state: string;
      results_json: string;
      results_count: number;
      credits_used: number;
      created_at: Date;
      updated_at: Date;
    }
  >();

  const aiProfiles = new Map<
    string,
    {
      id: string;
      client_id: string;
      company_presentation: string;
      outreach_objective: string;
      tone_and_rules: string;
      qualification_criteria: string;
      handoff_message: string;
      updated_at: Date;
    }
  >();

  const queueItems = new Map<
    string,
    { id: string; client_id: string; status: string }
  >();

  const execute = vi.fn(async (sql: string, values: any[] = []) => {
    // Saved searches
    if (/FROM megadesk_crm_prospecting_searches/i.test(sql) && /WHERE client_id = \? AND id = \?/i.test(sql)) {
      const [clientId, id] = values;
      const row = savedSearches.get(String(id));
      return [row && row.client_id === clientId ? [row] : [], []] as any;
    }
    if (/FROM megadesk_crm_prospecting_searches/i.test(sql) && /WHERE client_id = \?/i.test(sql)) {
      const [clientId] = values;
      const rows = Array.from(savedSearches.values()).filter((r) => r.client_id === clientId);
      return [rows, []] as any;
    }
    if (/DELETE FROM megadesk_crm_prospecting_searches/i.test(sql)) {
      const [clientId, id] = values;
      const row = savedSearches.get(String(id));
      if (row && row.client_id === clientId) {
        savedSearches.delete(String(id));
        return [{ affectedRows: 1 }, []] as any;
      }
      return [{ affectedRows: 0 }, []] as any;
    }

    // AI Profiles
    if (/FROM megadesk_crm_prospecting_ai_profiles/i.test(sql)) {
      const [clientId] = values;
      const row = aiProfiles.get(String(clientId));
      if (!row) return [[], []] as any;
      return [
        [
          {
            companyPresentation: row.company_presentation,
            outreachObjective: row.outreach_objective,
            toneAndRules: row.tone_and_rules,
            qualificationCriteria: row.qualification_criteria,
            handoffMessage: row.handoff_message,
            updatedAt: row.updated_at,
          },
        ],
        [],
      ] as any;
    }
    if (/INSERT INTO megadesk_crm_prospecting_ai_profiles/i.test(sql)) {
      const [id, clientId, pres, obj, tone, crit, handoff] = values;
      aiProfiles.set(String(clientId), {
        id: String(id),
        client_id: String(clientId),
        company_presentation: String(pres),
        outreach_objective: String(obj),
        tone_and_rules: String(tone),
        qualification_criteria: String(crit),
        handoff_message: String(handoff ?? ""),
        updated_at: new Date(),
      });
      return [{ affectedRows: 1 }, []] as any;
    }

    // Queue cancel
    if (/UPDATE megadesk_crm_prospecting_queue/i.test(sql)) {
      const [id, clientId] = values;
      const item = queueItems.get(String(id));
      if (item && item.client_id === clientId && item.status === "pending") {
        item.status = "cancelled";
        return [{ affectedRows: 1 }, []] as any;
      }
      return [{ affectedRows: 0 }, []] as any;
    }

    // Lead/queue index queries inside getSavedProspectingSearch
    if (/FROM megadesk_crm_clients/i.test(sql) || /FROM megadesk_crm_prospecting_queue/i.test(sql)) {
      return [[], []] as any;
    }

    return [[], []] as any;
  });

  return {
    savedSearches,
    aiProfiles,
    queueItems,
    pool: { execute, query: execute },
  };
}

describe("Multi-tenant Isolation — Prospecção B2B (Buscas + IA Comercial + Fila)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("isola buscas salvas: busca do Tenant A (FaYerS) nunca aparece nem pode ser lida/excluída pelo Tenant B (JC BoxTruss)", async () => {
    const store = createMultiTenantProspectingPool();
    store.savedSearches.set("search-fayers-1", {
      id: "search-fayers-1",
      client_id: TENANT_FAYERS,
      user_id: "user-fayers",
      niche: "Produtoras de Eventos",
      searched_terms_json: JSON.stringify(["Produtoras de Eventos"]),
      city: "Curitiba",
      state: "PR",
      results_json: JSON.stringify([
        {
          placeId: "place-1",
          name: "Produtora Alpha",
          category: "Eventos",
          phone: "5541999990001",
          formattedPhone: "(41) 99999-0001",
          address: "Curitiba/PR",
          city: "Curitiba",
          state: "PR",
          leadScore: 80,
          matchedTerm: "Produtoras de Eventos",
        },
      ]),
      results_count: 1,
      credits_used: 1,
      created_at: new Date(),
      updated_at: new Date(),
    });

    vi.spyOn(dbMod, "getPool").mockReturnValue(store.pool as any);

    // Tenant A enxerga sua própria busca
    const fayersList = await listSavedProspectingSearches(TENANT_FAYERS);
    expect(fayersList).toHaveLength(1);
    expect(fayersList[0].id).toBe("search-fayers-1");

    const fayersDetail = await getSavedProspectingSearch(TENANT_FAYERS, "search-fayers-1");
    expect(fayersDetail?.items[0].name).toBe("Produtora Alpha");

    // Tenant B recebe lista 100% vazia e não consegue ler nem excluir busca do Tenant A
    const jcList = await listSavedProspectingSearches(TENANT_JC_BOXTRUSS);
    expect(jcList).toEqual([]);

    const jcLatest = await getSavedProspectingSearch(TENANT_JC_BOXTRUSS);
    expect(jcLatest).toBeNull();

    const jcCrossRead = await getSavedProspectingSearch(TENANT_JC_BOXTRUSS, "search-fayers-1");
    expect(jcCrossRead).toBeNull();

    const jcCrossDelete = await deleteSavedProspectingSearch(TENANT_JC_BOXTRUSS, "search-fayers-1");
    expect(jcCrossDelete).toEqual({ deleted: false });
    expect(store.savedSearches.has("search-fayers-1")).toBe(true);
  });

  it("isola Personalidade da IA B2B (Campos 1 a 5): salvar no Tenant A não sobrescreve nem vaza para o Tenant B e vice-versa", async () => {
    const store = createMultiTenantProspectingPool();
    vi.spyOn(dbMod, "getPool").mockReturnValue(store.pool as any);

    await saveProspectingAiProfile(TENANT_FAYERS, {
      companyPresentation: "Somos a FaYerS Company LTDA, soluções corporativas.",
      outreachObjective: "Qualificar empresas para software de atendimento.",
      toneAndRules: "Objetivo e técnico.",
      qualificationCriteria: "Interesse em demonstração.",
      handoffMessage: "Perfeito, {contato}! Time FaYerS acionado.",
    });

    // Tenant B ainda não configurou: recebe default genérico e ZERO dados da FaYerS
    const jcBeforeSave = await getProspectingAiProfile(TENANT_JC_BOXTRUSS);
    expect(jcBeforeSave.configured).toBe(false);
    expect(jcBeforeSave.companyPresentation).not.toContain("FaYerS");

    // Tenant B salva sua própria personalidade (Campos 1 a 5)
    await saveProspectingAiProfile(TENANT_JC_BOXTRUSS, {
      companyPresentation: "Somos a JC BoxTruss, locação de estruturas para eventos.",
      outreachObjective: "Orçar BoxTruss e organizadores de fila.",
      toneAndRules: "Cordial e rápido.",
      qualificationCriteria: "Informar equipamento, medida e data.",
      handoffMessage: "",
    });

    const fayersAfter = await getProspectingAiProfile(TENANT_FAYERS);
    const jcAfter = await getProspectingAiProfile(TENANT_JC_BOXTRUSS);

    expect(fayersAfter.companyPresentation).toContain("FaYerS Company LTDA");
    expect(fayersAfter.handoffMessage).toBe("Perfeito, {contato}! Time FaYerS acionado.");
    expect(jcAfter.companyPresentation).toContain("JC BoxTruss");
    expect(jcAfter.handoffMessage).toBe("");
  });

  it("rejeita clientId vazio e bloqueia cancelamento cross-tenant na fila de disparo", async () => {
    const store = createMultiTenantProspectingPool();
    store.queueItems.set("q-fayers-1", {
      id: "q-fayers-1",
      client_id: TENANT_FAYERS,
      status: "pending",
    });
    vi.spyOn(dbMod, "getPool").mockReturnValue(store.pool as any);

    expect(() => assertValidProspectingTenantId("")).toThrowError(/Tenant inválido/i);
    await expect(getProspectingAiProfile("")).rejects.toThrowError(/Tenant inválido/i);

    const crossCancel = await cancelProspectingQueueItem(TENANT_JC_BOXTRUSS, "q-fayers-1");
    expect(crossCancel).toEqual({ cancelled: false });
    expect(store.queueItems.get("q-fayers-1")?.status).toBe("pending");
  });
});

