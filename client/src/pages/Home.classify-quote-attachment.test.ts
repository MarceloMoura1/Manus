import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Detalhes da conversa (Classificar lead), citação na bolha e preview de anexo", () => {
  it("posiciona o atalho 'Classificar lead' abaixo de 'Chamados' e navega para crm-pipeline", () => {
    const panelSource = readFileSync(
      resolve(process.cwd(), "client/src/components/ConversationDetailsPanel.tsx"),
      "utf8",
    );

    const ticketsIdx = panelSource.indexOf('<Section id="tickets" title="Chamados"');
    const classifyIdx = panelSource.indexOf('data-testid="classify-lead-shortcut"');
    const historyIdx = panelSource.indexOf('<Section id="history" title="Histórico de conversas"');

    expect(ticketsIdx).toBeGreaterThan(-1);
    expect(classifyIdx).toBeGreaterThan(ticketsIdx);
    expect(historyIdx).toBeGreaterThan(classifyIdx);
    expect(panelSource).toContain("Classificar lead");
    expect(panelSource).toContain("trpc.crm.opportunities.classifyFromConversation.useMutation()");
    expect(panelSource).toContain('navigate("crm-pipeline"');
  });

  it("usa fundo translúcido escuro na citação da bolha e tema escuro no preview de anexo do composer", () => {
    const homeSource = readFileSync(
      resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8",
    );

    expect(homeSource).toContain('data-testid="conversation-message-quote"');
    expect(homeSource).toContain("bg-slate-900/35 text-slate-100");
    expect(homeSource).not.toContain("bg-white/15 text-blue-50");
    expect(homeSource).toContain("group-data-[theme=dark]:bg-slate-900/40");

    expect(homeSource).toContain('data-testid="conversation-composer-attachment"');
    expect(homeSource).toContain("dark:bg-slate-800/90");
    expect(homeSource).toContain("group-data-[theme=dark]:bg-slate-800/90");
    expect(homeSource).toContain("dark:border-slate-700");
    expect(homeSource).toContain("dark:text-slate-100");
  });
});

