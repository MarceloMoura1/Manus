import type { Pool } from "mysql2/promise";
import { getPool } from "../../../db";
import { evoGetStatus, evoSendAttachment, evoSendPresence, evoSendText } from "../../../evolution/client";
import { instanceNameFor } from "../../../evolution/session-store";
import { computeHumanTypingDelayMs } from "../prospecting/prospecting-queue-worker";
import {
  ensureCampaignTables,
  isWithinCampaignWindow,
  nextCampaignWindowStart,
  type CampaignWindowOptions,
} from "./service";

const WORKER_INTERVAL_MS = 20_000;

let workerTimer: ReturnType<typeof setInterval> | null = null;
let tickRunning = false;

function toMysqlDateTime(date: Date): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function resolveCampaignWindowOptions(campaign: any): CampaignWindowOptions {
  let rawFilter: Record<string, unknown> = {};
  try {
    const parsed =
      typeof campaign.filters_json === "string"
        ? JSON.parse(campaign.filters_json)
        : campaign.filters_json;
    if (parsed && typeof parsed === "object") {
      rawFilter = parsed as Record<string, unknown>;
    }
  } catch {
    rawFilter = {};
  }
  const allowWeekends =
    typeof rawFilter.allowWeekends === "boolean"
      ? rawFilter.allowWeekends
      : Boolean(campaign.allow_saturday);
  return {
    windowStart: String(campaign.window_start || "08:30"),
    windowEnd: String(campaign.window_end || "18:30"),
    allowSaturday: Boolean(campaign.allow_saturday),
    allowWeekends,
    ignoreBusinessWindow: Boolean(rawFilter.ignoreBusinessWindow),
  };
}

/**
 * Processa um ciclo seguro de campanhas CRM (1 destinatário por campanha ativa por ciclo,
 * respeitando janela configurada, cadência, status running e conexão WhatsApp ativa).
 * Nunca envia mensagens quando NODE_ENV === 'test' sem injeção explícita.
 */
export async function runCampaignQueueTick(
  pool: Pick<Pool, "execute"> = getPool(),
  now: Date = new Date()
): Promise<{ processed: number; skipped: number; failed: number }> {
  if (process.env.NODE_ENV === "test") {
    return { processed: 0, skipped: 0, failed: 0 };
  }
  await ensureCampaignTables(pool);

  // 1. Promove campanhas agendadas cuja data já chegou para 'running'
  await pool.execute(
    `UPDATE megadesk_crm_campaigns
     SET status = 'running', started_at = COALESCE(started_at, CURRENT_TIMESTAMP)
     WHERE status = 'scheduled' AND scheduled_for IS NOT NULL AND scheduled_for <= ?`,
    [toMysqlDateTime(now)]
  );

  // 2. Seleciona campanhas em execução
  const [campaigns] = (await pool.execute(
    `SELECT * FROM megadesk_crm_campaigns WHERE status = 'running' ORDER BY id ASC LIMIT 20`
  )) as any[];

  let processed = 0;
  let skipped = 0;
  let failed = 0;

  for (const campaign of campaigns || []) {
    const winOpts = resolveCampaignWindowOptions(campaign);
    const withinWindow = isWithinCampaignWindow(now, winOpts);
    if (!withinWindow) {
      skipped += 1;
      continue;
    }

    const [dueRows] = (await pool.execute(
      `SELECT * FROM megadesk_crm_campaign_recipients
       WHERE client_id = ? AND campaign_id = ? AND status = 'pending'
         AND (scheduled_for IS NULL OR scheduled_for <= ?)
       ORDER BY scheduled_for ASC, id ASC
       LIMIT 1`,
      [campaign.client_id, campaign.id, toMysqlDateTime(now)]
    )) as any[];

    const recipient = dueRows?.[0];
    if (!recipient) {
      // Verifica se ainda restam pendentes futuros; se não restar nenhum, marca concluída
      const [remainingRows] = (await pool.execute(
        `SELECT COUNT(*) AS total FROM megadesk_crm_campaign_recipients
         WHERE client_id = ? AND campaign_id = ? AND status IN ('pending','sending')`,
        [campaign.client_id, campaign.id]
      )) as any[];
      if (Number(remainingRows?.[0]?.total || 0) === 0) {
        await pool.execute(
          `UPDATE megadesk_crm_campaigns
           SET status = 'completed', completed_at = CURRENT_TIMESTAMP
           WHERE client_id = ? AND id = ? AND status = 'running'`,
          [campaign.client_id, campaign.id]
        );
      }
      continue;
    }

    // Lock otimista para evitar envio duplicado
    const [claimRes] = (await pool.execute(
      `UPDATE megadesk_crm_campaign_recipients
       SET status = 'sending'
       WHERE client_id = ? AND id = ? AND status = 'pending'`,
      [campaign.client_id, recipient.id]
    )) as any[];
    if (Number(claimRes?.affectedRows || 0) === 0) continue;

    try {
      const instanceName = instanceNameFor(String(campaign.client_id));
      const waStatus = await evoGetStatus(instanceName).catch(() => null);
      if (waStatus !== "connected") {
        // Devolve para pendente reagendado +5min sem falhar o contato
        const retryAt = nextCampaignWindowStart(
          new Date(now.getTime() + 5 * 60 * 1000),
          winOpts
        );
        await pool.execute(
          `UPDATE megadesk_crm_campaign_recipients
           SET status = 'pending', scheduled_for = ?, last_error = 'WhatsApp desconectado'
           WHERE client_id = ? AND id = ?`,
          [toMysqlDateTime(retryAt), campaign.client_id, recipient.id]
        );
        console.warn(
          `[CampaignQueueWorker] WhatsApp desconectado para tenant=${campaign.client_id} campaign=${campaign.id} (status=${waStatus ?? "null"}). Reagendado.`
        );
        skipped += 1;
        continue;
      }

      const recipientPhone = String(recipient.phone_normalized || "").replace(/\D/g, "");
      const typingMs = computeHumanTypingDelayMs(String(recipient.rendered_message || ""));
      await evoSendPresence(instanceName, recipientPhone, "composing", typingMs).catch(() => {});

      let providerMsgId: string | null = null;
      if (campaign.media_url && campaign.media_mime_type) {
        const ref = await evoSendAttachment({
          instanceName,
          number: recipientPhone,
          kind: "image",
          dataUrl: String(campaign.media_url),
          mimeType: String(campaign.media_mime_type),
          fileName: campaign.media_file_name ? String(campaign.media_file_name) : "campanha.jpg",
          caption: String(recipient.rendered_message || ""),
        });
        providerMsgId = ref?.key?.id ?? null;
      } else {
        const ref = await evoSendText(instanceName, recipientPhone, String(recipient.rendered_message || ""));
        providerMsgId = ref?.key?.id ?? null;
      }

      await pool.execute(
        `UPDATE megadesk_crm_campaign_recipients
         SET status = 'sent', sent_at = CURRENT_TIMESTAMP, provider_message_id = ?, last_error = NULL
         WHERE client_id = ? AND id = ?`,
        [providerMsgId, campaign.client_id, recipient.id]
      );
      await pool.execute(
        `UPDATE megadesk_crm_campaigns
         SET sent_count = sent_count + 1
         WHERE client_id = ? AND id = ?`,
        [campaign.client_id, campaign.id]
      );
      console.log(
        `[CampaignQueueWorker] Enviado campaign=${campaign.id} recipient=${recipient.id} tenant=${campaign.client_id} media=${Boolean(campaign.media_url)}`
      );
      processed += 1;
    } catch (err: any) {
      const safeErr = String(err?.message || "Erro ao enviar mensagem").slice(0, 480);
      console.error(
        `[CampaignQueueWorker] Falha ao enviar campaign=${campaign.id} recipient=${recipient.id}: ${safeErr}`
      );
      await pool.execute(
        `UPDATE megadesk_crm_campaign_recipients
         SET status = 'failed', last_error = ?
         WHERE client_id = ? AND id = ?`,
        [safeErr, campaign.client_id, recipient.id]
      );
      await pool.execute(
        `UPDATE megadesk_crm_campaigns
         SET failed_count = failed_count + 1
         WHERE client_id = ? AND id = ?`,
        [campaign.client_id, campaign.id]
      );
      failed += 1;
    }
  }

  return { processed, skipped, failed };
}

export function startCampaignQueueWorker(): void {
  if (workerTimer || process.env.NODE_ENV === "test") return;
  workerTimer = setInterval(async () => {
    if (tickRunning) return;
    tickRunning = true;
    try {
      await runCampaignQueueTick();
    } catch (err: any) {
      console.error("[CampaignQueueWorker] Erro no ciclo:", err?.message || err);
    } finally {
      tickRunning = false;
    }
  }, WORKER_INTERVAL_MS);
  console.log("[CampaignQueueWorker] Worker de campanhas CRM iniciado (20s).");
}

export function stopCampaignQueueWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
    console.log("[CampaignQueueWorker] Worker de campanhas CRM encerrado.");
  }
}

