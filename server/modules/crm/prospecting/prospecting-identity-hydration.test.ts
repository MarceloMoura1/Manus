import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildB2bSystemInstruction,
  enforceB2bIdentityGuard,
  parseUserIdentitiesJson,
  resolveDynamicB2bSpeakerIdentity,
  sanitizeB2bSpeakerName,
} from "./b2b-prompt-builder";
import { loadB2bProspectingContext } from "./prospecting-triage";
import { interpolateOutreachTemplate } from "./prospecting-queue-worker";
import { shouldHydratePlaybookFromQuery } from "../../../../client/src/components/crm/ProspectingAiStudio";

describe("Prospecção B2B — Identidade dinâmica por usuário, isolamento e hidratação", () => {
  it("usa o nome e cargo do usuário que prospectou (Christyan) em vez do padrão Marcelo do playbook único", async () => {
    const resolved = resolveDynamicB2bSpeakerIdentity({
      profile: {
        attendantName: "Marcelo",
        attendantRole: "Diretor Comercial",
        userIdentities: [
          {
            userId: "user-christyan",
            displayName: "Christyan Camargo",
            roleTitle: "Consultor Comercial",
          },
        ],
      },
      speakerUser: {
        userId: "user-christyan",
        userName: "Christyan Camargo",
        email: "christyan@empresa.com.br",
      },
    });

    expect(resolved).toEqual({
      attendantName: "Christyan Camargo",
      attendantRole: "Consultor Comercial",
      source: "user_override",
    });

    // Sem override explícito de nome/cargo, ainda usa o nome do usuário real do cadastro e o cargo padrão do playbook
    const fromProfileOnly = resolveDynamicB2bSpeakerIdentity({
      profile: {
        attendantName: "Marcelo",
        attendantRole: "Consultor Comercial",
        userIdentities: [],
      },
      speakerUser: {
        userId: "user-christyan",
        userName: "Christyan Camargo",
        email: "christyan@empresa.com.br",
      },
    });
    expect(fromProfileOnly).toEqual({
      attendantName: "Christyan Camargo",
      attendantRole: "Consultor Comercial",
      source: "user_profile",
    });

    // Sem usuário vinculado, cai no padrão do playbook
    const fallback = resolveDynamicB2bSpeakerIdentity({
      profile: {
        attendantName: "Marcelo",
        attendantRole: "Diretor Comercial",
        userIdentities: [],
      },
      speakerUser: null,
    });
    expect(fallback).toEqual({
      attendantName: "Marcelo",
      attendantRole: "Diretor Comercial",
      source: "playbook_default",
    });
  });

  it("loadB2bProspectingContext resolve Christyan a partir do user_id da fila e isola consultas por client_id", async () => {
    const executedQueries: Array<{ sql: string; params: unknown[] }> = [];
    const fakePool = {
      async execute(sql: string, params: unknown[] = []) {
        executedQueries.push({ sql, params });
        if (sql.includes("FROM megadesk_domain_conversations c")) {
          return [
            [
              {
                origin: "prospeccao_b2b",
                crmClientId: "lead-100",
                phone: "5541999991111",
                company: "Produtora Alvo",
                customerName: "Produtora Alvo",
                assignedUserId: "bot_system",
                assignedUserName: "Prospecção B2B",
              },
            ],
            [],
          ];
        }
        if (sql.includes("FROM megadesk_crm_clients")) {
          return [
            [
              {
                crmClientId: "lead-100",
                companyName: "Produtora Alvo",
                city: "Curitiba",
                state: "PR",
                tags: "prospeccao:eventos",
                origin: "prospeccao_b2b",
              },
            ],
            [],
          ];
        }
        if (sql.includes("FROM megadesk_crm_prospecting_queue")) {
          return [
            [
              {
                leadId: "lead-100",
                companyName: "Produtora Alvo",
                messageText: "Boa tarde! Tudo bem?",
                userId: "user-christyan",
              },
            ],
            [],
          ];
        }
        if (sql.includes("FROM megadesk_domain_client_users")) {
          // Simula banco multi-tenant: só retorna Christyan para tenant-a
          if (params[0] === "tenant-a" && params[1] === "user-christyan") {
            return [
              [
                {
                  userId: "user-christyan",
                  name: "Christyan Camargo",
                  email: "christyan@tenant-a.com",
                },
              ],
              [],
            ];
          }
          return [[], []];
        }
        if (sql.includes("FROM megadesk_crm_prospecting_ai_profiles")) {
          return [
            [
              {
                companyPresentation: "Locação de estruturas",
                outreachObjective: "Apresentar solução",
                toneAndRules: "",
                qualificationCriteria: "",
                handoffMessage: "",
                attendantName: "Marcelo",
                attendantRole: "Diretor",
                userIdentitiesJson: JSON.stringify([
                  {
                    userId: "user-christyan",
                    displayName: "Christyan",
                    roleTitle: "Consultor de Eventos",
                  },
                ]),
              },
            ],
            [],
          ];
        }
        return [[], []];
      },
    };

    const ctx = await loadB2bProspectingContext("tenant-a", "conv-1", fakePool as any);
    expect(ctx.isB2bProspecting).toBe(true);
    expect(ctx.speakerUserId).toBe("user-christyan");
    expect(ctx.speakerUserName).toBe("Christyan Camargo");
    expect(ctx.aiProfile?.attendantName).toBe("Christyan");
    expect(ctx.aiProfile?.attendantRole).toBe("Consultor de Eventos");

    // Toda consulta ao banco recebeu estritamente client_id = "tenant-a"
    expect(executedQueries.length).toBeGreaterThanOrEqual(5);
    for (const q of executedQueries) {
      expect(q.params[0]).toBe("tenant-a");
    }

    // Prompt final do bot usa Christyan e não cita Marcelo
    const instruction = buildB2bSystemInstruction({
      profile: {
        companyName: "JC BoxTruss",
        ...(ctx.aiProfile ?? {}),
      },
      prospectName: ctx.companyName,
      prospectNiche: ctx.niche,
      prospectCityState: ctx.cityState,
      initialOutreachMessage: ctx.initialOutreachMessage,
      inboundText: "Qual é seu nome por gentileza?",
      portfolioAlreadySentRecently: false,
    });
    expect(instruction).toContain("Christyan, Consultor de Eventos da JC BoxTruss");
    expect(instruction).toContain("Me chamo Christyan");
    expect(instruction).not.toContain("Marcelo");
  });

  it("parseUserIdentitiesJson sanitiza payloads inválidos e interpolateOutreachTemplate suporta {consultor} e {cargo}", () => {
    expect(parseUserIdentitiesJson("json-invalido")).toEqual([]);
    expect(
      parseUserIdentitiesJson(
        JSON.stringify([
          { userId: "u-1", displayName: "Christyan", roleTitle: "Consultor" },
          { userId: "u-1", displayName: "Duplicado", roleTitle: "Outro" },
        ])
      )
    ).toEqual([{ userId: "u-1", displayName: "Christyan", roleTitle: "Consultor" }]);

    const msg = interpolateOutreachTemplate(
      "{saudacao}! Sou {consultor} ({cargo}) falando com a {empresa}.",
      {
        empresa: "Produtora Sul",
        consultor: "Christyan",
        cargo: "Consultor Comercial",
        scheduledAt: new Date("2026-12-22T17:00:00Z"),
      }
    );
    expect(msg).toBe("Boa tarde! Sou Christyan (Consultor Comercial) falando com a Produtora Sul.");
  });

  it("shouldHydratePlaybookFromQuery bloqueia cache cross-tenant e evita travar 0% pronto durante fetch inicial", () => {
    // 1. Cache residual de outra conta -> BLOQUEIA hidratação
    expect(
      shouldHydratePlaybookFromQuery({
        activeClientId: "tenant-b",
        profile: { clientId: "tenant-a", configured: true, updatedAt: "2026-12-22T10:00:00Z" },
        isFetching: false,
        hydratedSignature: null,
        dirty: false,
      })
    ).toEqual({ hydrate: false, signature: null });

    // 2. Primeiro acesso pós-login com fetch ainda rodando e payload vazio/unconfigured -> AGUARDA fetch
    expect(
      shouldHydratePlaybookFromQuery({
        activeClientId: "tenant-a",
        profile: { clientId: "tenant-a", configured: false, updatedAt: null },
        isFetching: true,
        hydratedSignature: null,
        dirty: false,
      })
    ).toEqual({ hydrate: false, signature: null });

    // 3. Resposta real do tenant chegou -> HIDRATA corretamente
    const hydrated = shouldHydratePlaybookFromQuery({
      activeClientId: "tenant-a",
      profile: { clientId: "tenant-a", configured: true, updatedAt: "2026-12-22T15:00:00Z" },
      isFetching: false,
      hydratedSignature: null,
      dirty: false,
    });
    expect(hydrated.hydrate).toBe(true);
    expect(hydrated.signature).toBe("tenant-a:2026-12-22T15:00:00Z:1");

    // 4. Usuário editando (dirty=true) -> NÃO sobrescreve rascunho em andamento
    expect(
      shouldHydratePlaybookFromQuery({
        activeClientId: "tenant-a",
        profile: { clientId: "tenant-a", configured: true, updatedAt: "2026-12-22T16:00:00Z" },
        isFetching: false,
        hydratedSignature: hydrated.signature,
        dirty: true,
      }).hydrate
    ).toBe(false);
  });

  it("ProspectingAiStudio não contém placeholders extensos de exemplo (Ex.: ...) nos campos de configuração", () => {
    const studioPath = path.resolve(
      process.cwd(),
      "client/src/components/crm/ProspectingAiStudio.tsx"
    );
    const source = readFileSync(studioPath, "utf8");

    expect(source).not.toMatch(/placeholder\s*=\s*["'{]\s*Ex\.?:/i);
    expect(source).not.toContain("Marcelo, Ana ou Equipe Comercial");
    expect(source).not.toContain("(41) 99756-5985");
    expect(source).not.toContain("comercial@suaempresa.com.br");
    expect(source).not.toContain("BoxTruss Q15 metálica para backdrops");
    expect(source).toContain('data-testid="prospecting-ai-studio-loading"');
    expect(source).toContain("simulatedUserId");
    expect(source).toContain("Identidade ativa neste teste:");
    expect(source).toContain("aiProfileQuery.data?.currentUserId");
    expect(source).toContain("Assinando como");
    expect(source).toContain("Identidade por Usuário da Equipe (quem enviou / prospectou / assumiu)");
    expect(source).toContain("Padrão Geral da Empresa (fallback opcional — sem usuário vinculado)");
    // A identidade por usuário deve aparecer antes do fallback geral da empresa no formulário
    expect(
      source.indexOf("Identidade por Usuário da Equipe (quem enviou / prospectou / assumiu)")
    ).toBeLessThan(
      source.indexOf("Padrão Geral da Empresa (fallback opcional — sem usuário vinculado)")
    );
  });

  it("prioriza quem enviou a última mensagem outbound (sender_user_id) sobre user_id antigo da fila e rejeita user_id cross-tenant", async () => {
    const buildFakePool = (opts: {
      latestOutboundSenderId: string | null;
      queueUserId: string | null;
      validTenantUsers: Record<string, { userId: string; name: string; email: string }>;
      attendantName?: string;
    }) => ({
      async execute(sql: string, params: unknown[] = []) {
        if (sql.includes("FROM megadesk_domain_conversations c")) {
          return [
            [
              {
                origin: "prospeccao_b2b",
                crmClientId: "lead-200",
                phone: "5541999992222",
                company: "Agência Beta",
                customerName: "Agência Beta",
                assignedUserId: "bot_system",
                assignedUserName: "Prospecção B2B",
              },
            ],
            [],
          ];
        }
        if (sql.includes("FROM megadesk_crm_clients")) {
          return [
            [
              {
                crmClientId: "lead-200",
                companyName: "Agência Beta",
                city: "Curitiba",
                state: "PR",
                tags: "prospeccao:eventos",
                origin: "prospeccao_b2b",
              },
            ],
            [],
          ];
        }
        if (sql.includes("FROM megadesk_domain_conversations_messages")) {
          return [
            opts.latestOutboundSenderId
              ? [{ senderUserId: opts.latestOutboundSenderId, senderNameSnapshot: "Prospecção B2B" }]
              : [],
            [],
          ];
        }
        if (sql.includes("FROM megadesk_crm_prospecting_queue")) {
          return [
            opts.queueUserId
              ? [
                  {
                    leadId: "lead-200",
                    companyName: "Agência Beta",
                    messageText: "Boa tarde!",
                    userId: opts.queueUserId,
                  },
                ]
              : [],
            [],
          ];
        }
        if (sql.includes("FROM megadesk_conversation_events")) {
          return [[], []];
        }
        if (sql.includes("FROM megadesk_domain_client_users")) {
          const tenantId = String(params[0] || "");
          const lookupKey = String(params[1] || "");
          if (tenantId === "tenant-a" && opts.validTenantUsers[lookupKey]) {
            return [[opts.validTenantUsers[lookupKey]], []];
          }
          return [[], []];
        }
        if (sql.includes("FROM megadesk_crm_prospecting_ai_profiles")) {
          return [
            [
              {
                companyPresentation: "Locação de estruturas",
                outreachObjective: "Apresentar solução",
                toneAndRules: "",
                qualificationCriteria: "",
                handoffMessage: "",
                attendantName: opts.attendantName ?? "",
                attendantRole: "Comercial",
                userIdentitiesJson: JSON.stringify([
                  { userId: "user-christyan", displayName: "Christyan", roleTitle: "Consultor" },
                  { userId: "user-marcelo", displayName: "Marcelo", roleTitle: "Diretor" },
                ]),
              },
            ],
            [],
          ];
        }
        return [[], []];
      },
    });

    const tenantUsers = {
      "user-christyan": { userId: "user-christyan", name: "Christyan Camargo", email: "c@a.com" },
      "user-marcelo": { userId: "user-marcelo", name: "Marcelo Anderson", email: "m@a.com" },
    };

    // 1. Fila era de Christyan, mas Marcelo enviou a última mensagem outbound -> bot responde como Marcelo
    const ctxMarcelo = await loadB2bProspectingContext(
      "tenant-a",
      "conv-200",
      buildFakePool({
        latestOutboundSenderId: "user-marcelo",
        queueUserId: "user-christyan",
        validTenantUsers: tenantUsers,
      }) as any
    );
    expect(ctxMarcelo.speakerUserId).toBe("user-marcelo");
    expect(ctxMarcelo.aiProfile?.attendantName).toBe("Marcelo");
    expect(ctxMarcelo.aiProfile?.attendantRole).toBe("Diretor");

    // 2. Conversa sem usuário humano vinculado e fallback vazio -> neutro (nunca pega Christyan ou Marcelo)
    const ctxNeutral = await loadB2bProspectingContext(
      "tenant-a",
      "conv-201",
      buildFakePool({
        latestOutboundSenderId: null,
        queueUserId: null,
        validTenantUsers: tenantUsers,
        attendantName: "",
      }) as any
    );
    expect(ctxNeutral.speakerUserId).toBeNull();
    expect(ctxNeutral.aiProfile?.attendantName).toBe("");

    // 3. user_id cross-tenant (não pertence ao tenant-a) -> rejeitado e cai para fallback seguro
    const ctxCrossTenant = await loadB2bProspectingContext(
      "tenant-a",
      "conv-202",
      buildFakePool({
        latestOutboundSenderId: "user-de-outro-tenant",
        queueUserId: null,
        validTenantUsers: tenantUsers,
        attendantName: "",
      }) as any
    );
    expect(ctxCrossTenant.speakerUserId).toBeNull();
    expect(ctxCrossTenant.speakerUserName).toBeNull();
    expect(ctxCrossTenant.aiProfile?.attendantName).toBe("");
  });

  it("nunca inventa nome próprio ('Matheus') quando fallback e usuário estão vazios, tanto no prompt quanto no guarda determinístico", () => {
    expect(sanitizeB2bSpeakerName("   ")).toBe("");
    expect(sanitizeB2bSpeakerName("12345")).toBe("");
    expect(sanitizeB2bSpeakerName("bot_system")).toBe("");
    expect(sanitizeB2bSpeakerName("Christyan Camargo")).toBe("Christyan Camargo");

    // Sem usuário e sem nome padrão -> modo neutro pela equipe
    const neutral = resolveDynamicB2bSpeakerIdentity({
      profile: { attendantName: "", attendantRole: "Consultor Comercial", userIdentities: [] },
      speakerUser: null,
    });
    expect(neutral).toEqual({
      attendantName: "",
      attendantRole: "Consultor Comercial",
      source: "neutral_team",
    });

    // Usuário vinculado sem nome válido -> cai para fallback padrão quando existe, ou neutro quando vazio
    const userWithoutNameWithFallback = resolveDynamicB2bSpeakerIdentity({
      profile: { attendantName: "Marcelo", attendantRole: "Gerente", userIdentities: [] },
      speakerUser: { userId: "u-sem-nome", userName: "" },
    });
    expect(userWithoutNameWithFallback).toEqual({
      attendantName: "Marcelo",
      attendantRole: "Gerente",
      source: "playbook_default",
    });

    const promptNeutral = buildB2bSystemInstruction({
      profile: {
        companyName: "JC BoxTruss",
        attendantName: "",
        attendantRole: "",
      },
      prospectName: "Produtora Alpha",
      inboundText: "Qual é seu nome por gentileza?",
      portfolioAlreadySentRecently: false,
    });
    expect(promptNeutral).toContain("PROIBIDO INVENTAR NOME");
    expect(promptNeutral).toContain("da equipe comercial da JC BoxTruss");

    // Guarda determinístico neutraliza eventual alucinação do LLM ("Me chamo Matheus", "Aqui é o Lucas")
    const guarded1 = enforceB2bIdentityGuard(
      "Boa tarde! Me chamo Matheus, da JC BoxTruss. Tudo bem?",
      { companyName: "JC BoxTruss", attendantName: "", attendantRole: "" }
    );
    expect(guarded1.strippedInventedName).toBe("Matheus");
    expect(guarded1.text).not.toContain("Matheus");
    expect(guarded1.text).toContain("equipe comercial");
    expect(guarded1.text).toContain("JC BoxTruss");

    const guarded2 = enforceB2bIdentityGuard(
      "Olá! Aqui é o Lucas, trabalhamos com locação de BoxTruss.",
      { companyName: "JC BoxTruss", attendantName: "", attendantRole: "" }
    );
    expect(guarded2.strippedInventedName).toBe("Lucas");
    expect(guarded2.text).not.toContain("Lucas");
    expect(guarded2.text).toContain("equipe comercial da JC BoxTruss");

    // Quando há nome real configurado, preserva intacto
    const preserved = enforceB2bIdentityGuard(
      "Boa tarde! Me chamo Christyan, da JC BoxTruss.",
      { companyName: "JC BoxTruss", attendantName: "Christyan", attendantRole: "Consultor" }
    );
    expect(preserved.strippedInventedName).toBeNull();
    expect(preserved.text).toBe("Boa tarde! Me chamo Christyan, da JC BoxTruss.");
  });
});

