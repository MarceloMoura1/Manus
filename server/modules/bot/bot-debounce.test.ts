import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetBotDebounceQueues,
  enqueueDebouncedBotMessage,
  MIN_B2B_DEBOUNCE_SECONDS,
} from "./bot-debounce";
import { DEFAULT_BOT_SETTINGS } from "./bot-settings.service";

describe("Bot Debounce — B2B rapid message burst consolidation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetBotDebounceQueues();
  });

  afterEach(() => {
    __resetBotDebounceQueues();
    vi.useRealTimers();
  });

  it("consolidates 'Boa noite' + 'Tenho interesse' into a single B2B AI turn even when botResponseDelaySeconds is 0", async () => {
    const dispatch = vi.fn().mockResolvedValue(undefined);
    const getSettings = vi.fn().mockResolvedValue({
      ...DEFAULT_BOT_SETTINGS,
      botResponseDelaySeconds: 0,
    });

    await enqueueDebouncedBotMessage(
      {
        tenantId: "tenant-fayers",
        conversationId: "conv-b2b-1",
        phone: "5541999926530",
        text: "Boa noite",
        customerName: "Cris",
        isB2bProspecting: true,
      },
      { getSettings, dispatch }
    );

    // 2 segundos depois, cliente envia a segunda mensagem da rajada
    await vi.advanceTimersByTimeAsync(2_000);
    expect(dispatch).not.toHaveBeenCalled();

    await enqueueDebouncedBotMessage(
      {
        tenantId: "tenant-fayers",
        conversationId: "conv-b2b-1",
        phone: "5541999926530",
        text: "Tenho interesse",
        customerName: "Cris",
        isB2bProspecting: true,
      },
      { getSettings, dispatch }
    );

    // Ainda dentro da janela de 4s após a última mensagem: não disparou
    await vi.advanceTimersByTimeAsync(3_000);
    expect(dispatch).not.toHaveBeenCalled();

    // Completa a janela mínima de debounce B2B
    await vi.advanceTimersByTimeAsync(MIN_B2B_DEBOUNCE_SECONDS * 1_000);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "tenant-fayers",
        conversationId: "conv-b2b-1",
        isB2bProspecting: true,
        text: "Boa noite\nTenho interesse",
      })
    );
  });

  it("dispatches immediately for non-B2B messages when botResponseDelaySeconds is 0", async () => {
    const dispatch = vi.fn().mockResolvedValue(undefined);
    const getSettings = vi.fn().mockResolvedValue({
      ...DEFAULT_BOT_SETTINGS,
      botResponseDelaySeconds: 0,
    });

    await enqueueDebouncedBotMessage(
      {
        tenantId: "tenant-regular",
        conversationId: "conv-regular-1",
        phone: "5541999991111",
        text: "Olá",
      },
      { getSettings, dispatch }
    );

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "tenant-regular",
        text: "Olá",
      })
    );
  });
});

