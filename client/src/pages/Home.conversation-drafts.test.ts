import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  clearConversationDraft,
  getConversationDraft,
  setConversationDraft,
} from "@/lib/conversationDrafts";

describe("Home ConversationsPage — isolamento de rascunho por conversa", () => {
  it("isola rascunho entre conversa A e conversa B sem vazar texto ao trocar de chat", () => {
    let drafts: Record<string, string> = {};

    // Digita "teste 123" na conversa A
    drafts = setConversationDraft(drafts, "conv-a", "teste 123");
    expect(getConversationDraft(drafts, "conv-a")).toBe("teste 123");

    // Troca para conversa B -> campo deve abrir limpo
    expect(getConversationDraft(drafts, "conv-b")).toBe("");

    // Digita rascunho próprio na conversa B -> conversa A permanece intacta
    drafts = setConversationDraft(drafts, "conv-b", "oi conversa B");
    expect(getConversationDraft(drafts, "conv-b")).toBe("oi conversa B");
    expect(getConversationDraft(drafts, "conv-a")).toBe("teste 123");

    // Envia/limpa conversa A -> remove apenas o rascunho de A, mantendo B
    drafts = clearConversationDraft(drafts, "conv-a");
    expect(getConversationDraft(drafts, "conv-a")).toBe("");
    expect(getConversationDraft(drafts, "conv-b")).toBe("oi conversa B");
    expect("conv-a" in drafts).toBe(false);
  });

  it("ignora conversationId nulo/indefinido com segurança", () => {
    const initial = { "conv-a": "rascunho" };
    expect(getConversationDraft(initial, null)).toBe("");
    expect(getConversationDraft(initial, undefined)).toBe("");
    expect(setConversationDraft(initial, null, "algo")).toBe(initial);
    expect(clearConversationDraft(initial, undefined)).toBe(initial);
  });

  it("usa draftsByConversation e limpa replyTarget/editTarget/attachment ao trocar de conversa em Home.tsx", () => {
    const homeSource = readFileSync(
      resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8",
    );

    expect(homeSource).toContain("const [draftsByConversation, setDraftsByConversation]");
    expect(homeSource).toContain("getConversationDraft(draftsByConversation, selectedConversation)");
    expect(homeSource).toContain("setMessageInputForConversation(targetConversationId, '')");
    expect(homeSource).toContain(
      "React.useEffect(() => { setReplyTarget(null); setEditTarget(null); setAttachment(null); }, [selectedConversation]);",
    );
  });
});

