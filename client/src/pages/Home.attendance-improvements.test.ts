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
  IMAGE_ZOOM_WHEEL_STEP,
  clampImageZoom,
  computeFittedImageDimensions,
  computeScaledImageDimensions,
  resolveMediaDownloadFilename,
  resolveWheelImageZoom,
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
import {
  insertComposerLineBreak,
  resolveComposerKeyAction,
} from "@/lib/composer-keyboard";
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

    // Download de foto de perfil do contato foi removido (download existe só para imagens da conversa)
    const avatarSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/ContactAvatar.tsx"),
      "utf8"
    );
    expect(avatarSource).not.toContain("handleDownloadAvatar");
    expect(avatarSource).not.toContain("Baixar foto");
    expect(avatarSource).not.toContain("Download");
  });

  it("2) visualizador de imagem suporta zoom proporcional sem salto, scroll do mouse e download apenas na mídia da conversa", () => {
    expect(clampImageZoom(1)).toBe(1);
    expect(clampImageZoom(0.1)).toBe(IMAGE_ZOOM_MIN);
    expect(clampImageZoom(10)).toBe(IMAGE_ZOOM_MAX);
    expect(stepImageZoom(1, IMAGE_ZOOM_STEP)).toBe(1.25);
    expect(stepImageZoom(1, -IMAGE_ZOOM_STEP)).toBe(0.75);

    // Zoom via scroll do mouse (deltaY < 0 amplia, deltaY > 0 reduz)
    expect(resolveWheelImageZoom(1, -120)).toBe(
      clampImageZoom(1 + IMAGE_ZOOM_WHEEL_STEP)
    );
    expect(resolveWheelImageZoom(1, 120)).toBe(
      clampImageZoom(1 - IMAGE_ZOOM_WHEEL_STEP)
    );
    expect(resolveWheelImageZoom(1, 0)).toBe(1);

    // Escala proporcional real: 100% -> 125% aumenta exatamente 25% sem salto de largura
    const fitted = computeFittedImageDimensions({
      naturalWidth: 1200,
      naturalHeight: 1600,
      viewportWidth: 1000,
      viewportHeight: 700,
      padding: 24,
    });
    expect(fitted).toEqual({ width: 489, height: 652 });
    const at100 = computeScaledImageDimensions(fitted!, 1);
    const at125 = computeScaledImageDimensions(fitted!, 1.25);
    expect(at100).toEqual({ width: 489, height: 652 });
    expect(at125.width / at100.width).toBeCloseTo(1.25, 2);
    expect(at125.height / at100.height).toBeCloseTo(1.25, 2);

    expect(resolveMediaDownloadFilename("banner.png", "image/png")).toBe("banner.png");
    expect(resolveMediaDownloadFilename("foto-cliente", "image/webp")).toBe("foto-cliente.webp");
    expect(resolveMediaDownloadFilename(null, "image/jpeg")).toBe("imagem-conversa.jpg");

    const mediaSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/ConversationMedia.tsx"),
      "utf8"
    );
    expect(mediaSource).toContain('data-testid="conversation-image-lightbox"');
    expect(mediaSource).toContain('data-testid="image-lightbox-viewport"');
    expect(mediaSource).toContain("sm:max-w-none");
    expect(mediaSource).toContain("backdrop-blur-md");
    expect(mediaSource).toContain('addEventListener("wheel", handleWheel, { passive: false })');
    expect(mediaSource).toContain("event.preventDefault()");
    expect(mediaSource).toContain("resolveWheelImageZoom");
    expect(mediaSource).toContain("computeFittedImageDimensions");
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

  it("4) expõe seletor discreto e estilo sóbrio para Nota interna exclusivo para equipe sem envio ao WhatsApp", () => {
    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    const detailsSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/ConversationDetailsPanel.tsx"),
      "utf8"
    );

    // Controle discreto integrado ao compositor (sem tablist chamativo nem banner grande amarelo)
    expect(homeSource).toContain('data-testid="composer-mode-internal-note"');
    expect(homeSource).toContain('data-testid="composer-mode-message"');
    expect(homeSource).toContain('data-testid="internal-note-mode-hint"');
    expect(homeSource).not.toContain('data-testid="internal-note-mode-banner"');
    expect(homeSource).not.toContain('aria-label="Modo de envio no chat"');

    // Bolha da nota interna em tom neutro/slate sóbrio na conversa e no histórico
    expect(homeSource).toContain('data-testid="conversation-internal-note"');
    expect(homeSource).toContain("Nota interna · Apenas equipe");
    expect(homeSource).toContain("Não enviada ao WhatsApp");
    expect(homeSource).toContain("addInternalNote");
    expect(homeSource).toContain("listInternalNotes");

    const noteBubbleStart = homeSource.indexOf('data-testid="conversation-internal-note"');
    const noteBubbleChunk = homeSource.slice(noteBubbleStart, noteBubbleStart + 2200);
    expect(noteBubbleChunk).toContain("border-slate-200");
    expect(noteBubbleChunk).not.toMatch(/amber-|orange-/);

    const composerStart = homeSource.indexOf('data-testid="conversation-composer"');
    const composerEnd = homeSource.indexOf("</button>", homeSource.indexOf("save-internal-note-button"));
    const composerChunk = homeSource.slice(composerStart, composerEnd > composerStart ? composerEnd + 9 : composerStart + 9000);
    expect(composerChunk).not.toMatch(/amber-|orange-/);

    // Garante exatamente 1 ícone de nota interna (<Lock) em todo o compositor (sem ícones redundantes)
    const lockIconsInComposer = composerChunk.match(/<Lock\b/g) ?? [];
    expect(lockIconsInComposer).toHaveLength(1);

    // Garante que o botão de nota interna tem apenas o ícone de cadeado (sem texto visível "Nota"), no mesmo padrão h-11 w-11 dos botões vizinhos
    const noteToggleStart = composerChunk.indexOf('data-testid="composer-mode-internal-note"');
    const noteToggleEnd = composerChunk.indexOf("</button>", noteToggleStart);
    const noteToggleChunk = composerChunk.slice(noteToggleStart, noteToggleEnd);
    expect(noteToggleChunk.match(/<Lock\b/g) ?? []).toHaveLength(1);
    expect(noteToggleChunk).not.toContain("<X ");
    expect(noteToggleChunk).not.toContain(">Nota<");
    expect(noteToggleChunk).toContain("h-11 w-11");
    expect(noteToggleChunk).toContain("aria-label=");
    expect(noteToggleChunk).toContain("title=");

    const historyNoteStart = detailsSource.indexOf('data-testid="history-internal-note"');
    expect(historyNoteStart).toBeGreaterThan(-1);
    const historyNoteChunk = detailsSource.slice(historyNoteStart, historyNoteStart + 2200);
    expect(historyNoteChunk).toContain("Nota interna · Apenas equipe");
    expect(historyNoteChunk).toContain("Não enviada ao WhatsApp");
    expect(historyNoteChunk).toContain("border-slate-200");
    expect(historyNoteChunk).not.toMatch(/amber-|orange-/);
  });

  it("4b) Shift + Enter insere quebra de linha na posição do cursor sem enviar, enquanto Enter envia ou aplica atalho", () => {
    // Quebra de linha no meio do texto
    expect(insertComposerLineBreak("Olá mundo", 3, 3)).toEqual({
      nextText: "Olá\n mundo",
      nextCursorPosition: 4,
    });
    // Substituindo seleção
    expect(insertComposerLineBreak("Linha 1 XXX Linha 2", 8, 11)).toEqual({
      nextText: "Linha 1 \n Linha 2",
      nextCursorPosition: 9,
    });
    // No fim do texto quando seleção não informada
    expect(insertComposerLineBreak("Primeira linha", null, null)).toEqual({
      nextText: "Primeira linha\n",
      nextCursorPosition: 15,
    });

    // Shift + Enter sempre insere quebra de linha, mesmo com popover de atalhos aberto
    expect(
      resolveComposerKeyAction({
        key: "Enter",
        shiftKey: true,
        shortcutsPopoverOpen: true,
        hasMatchingShortcuts: true,
        isEditing: false,
      })
    ).toBe("insert_newline");

    // Enter sem Shift aplica atalho quando popover está aberto
    expect(
      resolveComposerKeyAction({
        key: "Enter",
        shiftKey: false,
        shortcutsPopoverOpen: true,
        hasMatchingShortcuts: true,
        isEditing: false,
      })
    ).toBe("shortcut_apply");

    // Enter sem Shift envia normalmente quando popover está fechado
    expect(
      resolveComposerKeyAction({
        key: "Enter",
        shiftKey: false,
        shortcutsPopoverOpen: false,
        hasMatchingShortcuts: false,
        isEditing: false,
      })
    ).toBe("submit");

    // Composição IME não dispara ação prematura
    expect(
      resolveComposerKeyAction({
        key: "Enter",
        shiftKey: false,
        isComposing: true,
        shortcutsPopoverOpen: false,
        hasMatchingShortcuts: false,
        isEditing: false,
      })
    ).toBe("noop");

    // Confirma que Home.tsx usa <textarea> multilinha com resolveComposerKeyAction e insertComposerLineBreak
    const homeSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(homeSource).toContain("<textarea");
    expect(homeSource).toContain('data-testid="conversation-message-input"');
    expect(homeSource).toContain("resolveComposerKeyAction");
    expect(homeSource).toContain("insertComposerLineBreak");
    expect(homeSource).toContain("action === 'insert_newline'");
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

