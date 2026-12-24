import React, { createElement } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { ConversationListItem } from "@/components/ConversationListItem";
import { ContactAvatar, resolveVisibleContactAvatarUrl } from "@/components/ContactAvatar";
import { WhatsAppAvatarPrivacyCardView } from "@/components/WhatsAppAvatarPrivacyCard";
import {
  getTenantShowContactAvatars,
  sanitizeContactAvatarUrl,
  saveTenantShowContactAvatars,
} from "../../../server/contact-avatar";

describe("Foto do contato + chave de privacidade (Sim/Não) por client_id", () => {
  beforeEach(() => {
    (globalThis as any).React = React;
    const store = new Map<string, string>();
    const storage = {
      get length() { return store.size; },
      clear() { store.clear(); },
      getItem(key: string) { return store.has(key) ? store.get(key)! : null; },
      key(index: number) { return Array.from(store.keys())[index] ?? null; },
      removeItem(key: string) { store.delete(key); },
      setItem(key: string, value: string) { store.set(key, value); },
    };
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
    Object.defineProperty(globalThis, "window", {
      value: { localStorage: storage, matchMedia: () => ({ matches: false }) },
      configurable: true,
    });
  });

  it("persiste a chave Sim/Não isolada por client_id valendo para todos os usuários daquele tenant", async () => {
    const dbByTenant = new Map<string, number>();
    const fakePool = {
      async execute(sql: string, params: unknown[] = []) {
        if (sql.includes("SELECT show_contact_avatars")) {
          const clientId = String(params[0]);
          if (!dbByTenant.has(clientId)) return [[], []];
          return [[{ showContactAvatars: dbByTenant.get(clientId) }], []];
        }
        if (sql.includes("SELECT setting_id")) {
          const clientId = String(params[0]);
          return [dbByTenant.has(clientId) ? [{ settingId: `set-${clientId}` }] : [], []];
        }
        if (sql.includes("UPDATE megadesk_company_settings")) {
          const flag = Number(params[0]);
          const clientId = String(params[1]);
          dbByTenant.set(clientId, flag);
          return [{ affectedRows: 1 }, []];
        }
        if (sql.includes("INSERT INTO megadesk_company_settings")) {
          const clientId = String(params[1]);
          const flag = Number(params[2]);
          dbByTenant.set(clientId, flag);
          return [{ affectedRows: 1 }, []];
        }
        return [[], []];
      },
    };

    // Default seguro antes de salvar: true
    expect(await getTenantShowContactAvatars("tenant-a", fakePool as any)).toBe(true);
    expect(await getTenantShowContactAvatars("tenant-b", fakePool as any)).toBe(true);

    // Admin do tenant-a desativa exibição de foto (Não) -> vale para todo o tenant-a, não afeta tenant-b
    await saveTenantShowContactAvatars("tenant-a", false, fakePool as any);
    expect(await getTenantShowContactAvatars("tenant-a", fakePool as any)).toBe(false);
    expect(await getTenantShowContactAvatars("tenant-b", fakePool as any)).toBe(true);

    // Sanitização no backend bloqueia URL quando showContactAvatars = false
    const photoUrl = "https://pps.whatsapp.net/v/t61.24694-24/avatar.jpg";
    expect(sanitizeContactAvatarUrl(photoUrl, false)).toBeNull();
    expect(sanitizeContactAvatarUrl(photoUrl, true)).toBe(photoUrl);
    expect(sanitizeContactAvatarUrl("javascript:alert(1)", true)).toBeNull();

    // Admin do tenant-a reativa (Sim)
    await saveTenantShowContactAvatars("tenant-a", true, fakePool as any);
    expect(await getTenantShowContactAvatars("tenant-a", fakePool as any)).toBe(true);
  });

  it("exibe foto quando habilitada e oculta/faz fallback para iniciais quando desabilitada ou sem imagem", () => {
    const validPhoto = "https://pps.whatsapp.net/v/t61.24694-24/contato.jpg";

    expect(resolveVisibleContactAvatarUrl(validPhoto, true)).toBe(validPhoto);
    expect(resolveVisibleContactAvatarUrl(validPhoto, false)).toBeNull();
    expect(resolveVisibleContactAvatarUrl("javascript:evil()", true)).toBeNull();

    // Habilitado + com foto -> renderiza <img>
    const htmlWithPhoto = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        null,
        createElement(ConversationListItem, {
          name: "Maria Silva",
          lastMessage: "Oi!",
          timestamp: "2026-12-23T12:00:00.000Z",
          unreadCount: 1,
          selected: false,
          avatarColor: "bg-blue-500",
          initials: "MS",
          avatarUrl: validPhoto,
          showAvatar: true,
          onSelect: () => undefined,
        })
      )
    );
    expect(htmlWithPhoto).toContain('data-testid="contact-avatar-image"');
    expect(htmlWithPhoto).toContain(validPhoto);

    // Desabilitado (chave de privacidade = Não) -> NÃO renderiza foto, exibe iniciais
    const htmlHiddenByPrivacy = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        null,
        createElement(ConversationListItem, {
          name: "Maria Silva",
          lastMessage: "Oi!",
          timestamp: "2026-12-23T12:00:00.000Z",
          unreadCount: 1,
          selected: false,
          avatarColor: "bg-blue-500",
          initials: "MS",
          avatarUrl: validPhoto,
          showAvatar: false,
          onSelect: () => undefined,
        })
      )
    );
    expect(htmlHiddenByPrivacy).not.toContain('data-testid="contact-avatar-image"');
    expect(htmlHiddenByPrivacy).not.toContain(validPhoto);
    expect(htmlHiddenByPrivacy).toContain('data-testid="contact-avatar-initials"');
    expect(htmlHiddenByPrivacy).toContain(">MS<");

    // Sem foto -> fallback limpo para iniciais
    const htmlNoPhoto = renderToStaticMarkup(
      createElement(ContactAvatar, {
        avatarUrl: null,
        showAvatar: true,
        initials: "JC",
        avatarColor: "bg-emerald-600",
        alt: "JC Eventos",
      })
    );
    expect(htmlNoPhoto).not.toContain('data-testid="contact-avatar-image"');
    expect(htmlNoPhoto).toContain(">JC<");
  });

  it("expõe o controle Sim/Não de privacidade na aba Geral de SettingsPage", () => {
    const settingsSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/SettingsPage.tsx"),
      "utf8"
    );
    expect(settingsSource).toContain('data-testid="privacy-contact-avatars-card"');
    expect(settingsSource).toContain('data-testid="privacy-contact-avatars-yes"');
    expect(settingsSource).toContain('data-testid="privacy-contact-avatars-no"');
    expect(settingsSource).toContain("savePrivacySettings");
  });

  it("expõe e sincroniza o controle de foto de perfil do WhatsApp em Administração > Conexão WhatsApp e Configurações > WhatsApp", () => {
    const adminHtml = renderToStaticMarkup(
      createElement(WhatsAppAvatarPrivacyCardView, {
        showContactAvatars: true,
        onChange: () => undefined,
        testIdPrefix: "admin-whatsapp-avatar-privacy",
      })
    );
    expect(adminHtml).toContain('data-testid="admin-whatsapp-avatar-privacy-card"');
    expect(adminHtml).toContain('data-testid="admin-whatsapp-avatar-privacy-yes"');
    expect(adminHtml).toContain('data-testid="admin-whatsapp-avatar-privacy-no"');
    expect(adminHtml).toContain("Privacidade — Foto de perfil do WhatsApp");
    expect(adminHtml).toContain("dark:bg-[#0B1120]");
    expect(adminHtml).not.toMatch(/evolution\s*api|meta\s*cloud\s*api/i);

    const settingsHtml = renderToStaticMarkup(
      createElement(WhatsAppAvatarPrivacyCardView, {
        showContactAvatars: false,
        onChange: () => undefined,
        testIdPrefix: "settings-whatsapp-avatar-privacy",
        adminBadge: true,
      })
    );
    expect(settingsHtml).toContain('data-testid="settings-whatsapp-avatar-privacy-card"');
    expect(settingsHtml).toContain("Somente Admin");
    expect(settingsHtml).toContain('aria-pressed="true"');

    const adminHubSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/AdminUnifiedHub.tsx"),
      "utf8"
    );
    const whatsappTabStart = adminHubSource.indexOf('subTab === "whatsapp"');
    expect(whatsappTabStart).toBeGreaterThan(-1);
    const whatsappTabEnd = adminHubSource.indexOf('subTab === "ia_knowledge"', whatsappTabStart);
    const whatsappTabBlock = adminHubSource.slice(whatsappTabStart, whatsappTabEnd);
    expect(whatsappTabBlock).toContain("<WhatsAppAvatarPrivacyCard");
    expect(whatsappTabBlock).toContain('testIdPrefix="admin-whatsapp-avatar-privacy"');

    const settingsSource = readFileSync(
      path.resolve(process.cwd(), "client/src/pages/SettingsPage.tsx"),
      "utf8"
    );
    const settingsWaStart = settingsSource.indexOf("activeTab === 'whatsapp'");
    expect(settingsWaStart).toBeGreaterThan(-1);
    const settingsWaEnd = settingsSource.indexOf("activeTab === 'account'", settingsWaStart);
    const settingsWaBlock = settingsSource.slice(settingsWaStart, settingsWaEnd);
    expect(settingsWaBlock).toContain("isAdmin");
    expect(settingsWaBlock).toContain("<WhatsAppAvatarPrivacyCard");
    expect(settingsWaBlock).toContain('testIdPrefix="settings-whatsapp-avatar-privacy"');

    const sharedCardSource = readFileSync(
      path.resolve(process.cwd(), "client/src/components/WhatsAppAvatarPrivacyCard.tsx"),
      "utf8"
    );
    expect(sharedCardSource).toContain("trpc.megadeskSettings.getPrivacySettings.useQuery");
    expect(sharedCardSource).toContain("trpc.megadeskSettings.savePrivacySettings.useMutation");
    expect(sharedCardSource).toContain("utils.megadeskSettings.getPrivacySettings.invalidate()");
    expect(sharedCardSource).toContain("utils.megadeskSettings.getCompanySettings.invalidate()");
    expect(sharedCardSource).toContain("utils.conversations.list.invalidate()");
  });
});

