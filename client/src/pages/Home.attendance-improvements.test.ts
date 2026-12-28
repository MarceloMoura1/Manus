import React, { createElement } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContactAvatar,
  canOpenContactAvatarLightbox,
} from "@/components/ContactAvatar";
import {
  IMAGE_ZOOM_MAX,
  IMAGE_ZOOM_MIN,
  IMAGE_ZOOM_STEP,
  clampImageZoom,
  resolveMediaDownloadFilename,
  stepImageZoom,
} from "@/components/ConversationMedia";
import {
  ConversationActivityEvent,
  formatActivityDateTime,
} from "@/components/ConversationActivityEvent";
import { resolveConversationBubbleTextColors } from "@/components/ConversationMessageBubble";
import {
  applyAttendanceShortcut,
  detectActiveSlashShortcutQuery,
  filterAttendanceShortcuts,
  normalizeShortcutKey,
  readLocalAttendanceShortcuts,
  writeLocalAttendanceShortcuts,
} from "@/lib/attendance-shortcuts";
import { DEFAULT_CONVERSATION_BACKGROUND } from "@shared/user-personalization";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("6 melhorias do Atendimento e Configurações", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: storage,
        dispatchEvent: vi.fn(),
      },
      configurable: true,
    });
  });

  it("1) habilita clique/lightbox na foto quando showAvatar=true e bloqueia quando desabilitado nas configurações", () => {
    const validPhoto = "https://pps.whatsapp.net/v/t61.24694-24/avatar.jpg";

    expect(canOpenContactAvatarLightbox(validPhoto, true)).toBe(true);
    expect(canOpenContactAvatarLightbox(validPhoto, false)).toBe(false);
    expect(canOpenContactAvatarLightbox(null, true)).toBe(false);
    expect(canOpenContactAvatarLightbox("javascript:alert(1)", true)).toBe(false);

    const clickableHtml = renderToStaticMarkup(
      createElement(ContactAvatar, {
        avatarUrl: validPhoto,
        showAvatar: true,
        clickable: true,
        contactName: "Maria Silva",
        initials: "MS",
        avatarColor: "bg-blue-500",
        alt: "Maria Silva",
      })
    );
    expect(clickableHtml).toContain('data-testid="contact-avatar-trigger"');
    expect(clickableHtml).toContain("<button");
    expect(clickableHtml).toContain(validPhoto);

    const hiddenByConfigHtml = renderToStaticMarkup(
      createElement(ContactAvatar, {
        avatarUrl: validPhoto,
        showAvatar: false,
        clickable: true,
        contactName: "Maria Silva",
        initials: "MS",
        avatarColor: "bg-blue-500",
        alt: "Maria Silva",
      })
    );
    expect(hiddenByConfigHtml).not.toContain('data-testid="contact-avatar-trigger"');
    expect(hiddenByConfigHtml).not.toContain("<button");
    expect(hiddenByConfigHtml).not.toContain(validPhoto);
    expect(hiddenByConfigHtml).toContain('data-testid="contact-avatar-initials"');
  });

  it("2) visualizador de imagem suporta zoom limitado, nome de download e card ampliado com blur", () => {
    expect(clampImageZoom(1)).toBe(1);
    expect(clampImageZoom(0.1)).toBe(IMAGE_ZOOM_MIN);
    expect(clampImageZoom(10)).toBe(IMAGE_ZOOM_MAX);
    expect(stepImageZoom(1, IMAGE_ZOOM_STEP)).toBe(1.25);
    expect(stepImageZoom(1, -IMAGE_ZOOM_STEP)).toBe(0.75);

    expect(resolveMediaDownloadFilename("banner.png", "image/png")).toBe("banner.png");
    expect(resolveMediaDownloadFilename("foto-cliente", "image/webp")).toBe("foto-cliente.webp");
    expect(resolveMediaDownloadFilename(null, "image/jpeg")).toBe("imagem-conversa.jpg");

    const mediaSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/ConversationMedia.tsx"),
      "utf8"
    );
    expect(mediaSource).toContain('data-testid="conversation-image-lightbox"');
    expect(mediaSource).toContain("sm:max-w-none");
    expect(mediaSource).toContain("backdrop-blur-md");
    expect(mediaSource).toContain('data-testid="image-lightbox-zoom-in"');
    expect(mediaSource).toContain('data-testid="image-lightbox-zoom-out"');
    expect(mediaSource).toContain('data-testid="image-lightbox-zoom-reset"');
    expect(mediaSource).toContain('data-testid="image-lightbox-download"');
    expect(mediaSource).toContain('data-testid="image-lightbox-close"');
  });

  it("3) atalhos de mensagem (/) normalizam, filtram, expandem no input e persistem localmente", () => {
    expect(normalizeShortcutKey("/Saudação Inicial")).toBe("saudacao_inicial");
    expect(normalizeShortcutKey("  pix  ")).toBe("pix");

    const shortcuts = [
      { key: "saudacao", message: "Olá! Tudo bem? Como posso ajudar?" },
      { key: "pix", message: "Nossa chave Pix é financeiro@empresa.com" },
      { key: "horario", message: "Atendemos de seg a sex das 08h às 18h." },
    ];
    writeLocalAttendanceShortcuts(shortcuts, "tenant-a::op@empresa.com");
    expect(readLocalAttendanceShortcuts("tenant-a::op@empresa.com")).toHaveLength(3);

    expect(detectActiveSlashShortcutQuery("/saud")).toEqual({
      query: "saud",
      startIndex: 0,
      endIndex: 5,
    });
    expect(detectActiveSlashShortcutQuery("Oi Maria! /pi")).toEqual({
      query: "pi",
      startIndex: 10,
      endIndex: 13,
    });
    expect(detectActiveSlashShortcutQuery("https://megadesk.online/test")).toBeNull();

    const filtered = filterAttendanceShortcuts(shortcuts, "pi");
    expect(filtered.map((s) => s.key)).toEqual(["pix"]);

    const match = detectActiveSlashShortcutQuery("Oi Maria! /pi")!;
    const applied = applyAttendanceShortcut("Oi Maria! /pi", match, filtered[0]);
    expect(applied.nextText).toBe("Oi Maria! Nossa chave Pix é financeiro@empresa.com");
  });

  it("4) expõe modo Nota interna exclusivo para equipe no chat sem usar envio ao WhatsApp", () => {
    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSource).toContain('data-testid="composer-mode-message"');
    expect(homeSource).toContain('data-testid="composer-mode-internal-note"');
    expect(homeSource).toContain('data-testid="internal-note-mode-banner"');
    expect(homeSource).toContain('data-testid="conversation-internal-note"');
    expect(homeSource).toContain("Nota interna · Visível só para a equipe");
    expect(homeSource).toContain("addInternalNote");
    expect(homeSource).toContain("listInternalNotes");
  });

  it("5) exibe data e hora (DD/MM/YYYY HH:mm) nos marcadores de início e encerramento do atendimento", () => {
    const isoUtc = "2026-12-28T17:23:00.000Z"; // 14:23 em America/Sao_Paulo
    expect(formatActivityDateTime(isoUtc)).toBe("28/12/2026 14:23");

    const startHtml = renderToStaticMarkup(
      createElement(ConversationActivityEvent, {
        event: {
          id: "ev-start",
          eventType: "created_outbound",
          actorName: "Marcelo Moura",
          timestamp: isoUtc,
        },
      })
    );
    expect(startHtml).toContain("Atendimento iniciado por Marcelo Moura.");
    expect(startHtml).toContain("28/12/2026 14:23");

    const closeHtml = renderToStaticMarkup(
      createElement(ConversationActivityEvent, {
        event: {
          id: "ev-close",
          eventType: "closed",
          actorName: "Marcelo Moura",
          timestamp: isoUtc,
        },
      })
    );
    expect(closeHtml).toContain("Atendimento encerrado por Marcelo Moura.");
    expect(closeHtml).toContain("28/12/2026 14:23");
  });

  it("6) garante contraste escuro para nome, horário, editada e ticks quando o balão é claro", () => {
    for (const lightHex of ["#FFFFFF", "#DBEAFE", "#DCFCE7", "#FEF3C7", "#E2E8F0"]) {
      const colors = resolveConversationBubbleTextColors("outgoing", {
        ...DEFAULT_CONVERSATION_BACKGROUND,
        outgoingBubbleColor: lightHex,
      });
      expect(colors.isLightSurface).toBe(true);
      expect(colors.senderNameClass).toBe("text-slate-900");
      expect(colors.metadataClass).toBe("text-slate-600");
      expect(colors.editedBadgeClass).toBe("text-slate-500");
      expect(colors.getReceiptTone("sent")).toBe("text-slate-600");
      expect(colors.getReceiptTone("read")).toBe("text-sky-600");
    }

    // Balões escuros (padrão ou personalizados escuros) mantêm texto branco nítido
    const defaultOutgoing = resolveConversationBubbleTextColors(
      "outgoing",
      DEFAULT_CONVERSATION_BACKGROUND
    );
    expect(defaultOutgoing.isLightSurface).toBe(false);
    expect(defaultOutgoing.senderNameClass).toBe("text-white");
    expect(defaultOutgoing.metadataClass).toBe("text-white/85");

    const darkCustomOutgoing = resolveConversationBubbleTextColors("outgoing", {
      ...DEFAULT_CONVERSATION_BACKGROUND,
      outgoingBubbleColor: "#1E293B",
    });
    expect(darkCustomOutgoing.isLightSurface).toBe(false);
    expect(darkCustomOutgoing.senderNameClass).toBe("text-white");
  });
});

