import { getPool } from "../../db";
import {
  ensureIntegrationTables,
  executeIntegrationSyncJob,
  type QueryExecutor,
} from "./service";

const WORKER_INTERVAL_MS = 30_000;

let workerTimer: ReturnType<typeof setInterval> | null = null;
let tickRunning = false;

/**
 * Processa um ciclo seguro de jobs pendentes na fila de sincronização de integrações.
 * Isola cada falha por job/tenant para nunca travar ou derrubar o servidor.
 */
export async function runIntegrationSyncQueueTick(
  pool: QueryExecutor = getPool(),
  options?: { allowInTest?: boolean; batchSize?: number }
): Promise<{ processed: number; failed: number }> {
  if (process.env.NODE_ENV === "test" && !options?.allowInTest) {
    return { processed: 0, failed: 0 };
  }

  await ensureIntegrationTables(pool);
  const batchSize = Math.max(1, Math.min(25, Math.round(options?.batchSize ?? 10)));

  const [pendingRows] = (await pool.execute(
    `SELECT job_id, client_id
     FROM megadesk_integration_sync_queue
     WHERE status = 'pending' AND scheduled_for <= CURRENT_TIMESTAMP
     ORDER BY scheduled_for ASC, id ASC
     LIMIT ${batchSize}`
  )) as any[];

  let processed = 0;
  let failed = 0;

  for (const row of pendingRows || []) {
    if (!row?.job_id || !row?.client_id) continue;
    try {
      const outcome = await executeIntegrationSyncJob(
        { jobId: String(row.job_id), clientId: String(row.client_id) },
        pool
      );
      if (outcome.job?.status === "failed") {
        failed += 1;
      } else {
        processed += 1;
      }
    } catch (error) {
      failed += 1;
      console.error("[IntegrationSyncWorker] Falha isolada no job:", row.job_id, error);
    }
  }

  return { processed, failed };
}

export function startIntegrationSyncQueueWorker(): void {
  if (process.env.NODE_ENV === "test") return;
  if (workerTimer) return;

  console.log("[IntegrationSyncWorker] Worker de fila de integrações iniciado (30s).");

  workerTimer = setInterval(() => {
    if (tickRunning) return;
    tickRunning = true;
    void runIntegrationSyncQueueTick()
      .catch((error) => {
        console.error("[IntegrationSyncWorker] Erro seguro no ciclo da fila:", error);
      })
      .finally(() => {
        tickRunning = false;
      });
  }, WORKER_INTERVAL_MS);

  if (typeof workerTimer.unref === "function") {
    workerTimer.unref();
  }
}

export function stopIntegrationSyncQueueWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  tickRunning = false;
}

