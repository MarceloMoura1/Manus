import { getPool } from "../../../db";
import { emitOperationalTenantEventAsync } from "../../whatsapp/socket/whatsapp.socket";
import {
  getBrasiliaParts,
  makeBrasiliaDate,
  parseWindowMinutes,
  toMysqlTimestamp,
} from "./prospecting-queue-worker";

export interface ProspectingQueueScheduleSummary {
  date: string;
  status: string;
  totalCount: number;
  firstScheduledAt: string | null;
  lastScheduledAt: string | null;
  firstTimeBrasilia: string | null;
  lastTimeBrasilia: string | null;
  averageIntervalMinutes: number | null;
  minIntervalMinutesObserved: number | null;
  maxIntervalMinutesObserved: number | null;
  batches: Array<{
    batchKey: string;
    windowStart: string;
    windowEnd: string;
    count: number;
    firstTimeBrasilia: string;
    lastTimeBrasilia: string;
  }>;
}

export interface RescheduleQueueInput {
  targetDate: string; // YYYY-MM-DD (America/Sao_Paulo)
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  minIntervalMinutes: number;
  maxIntervalMinutes: number;
  campaignId?: string;
}

export interface ComputedReschedulePlan {
  timestamps: Date[];
  firstTimeBrasilia: string | null;
  lastTimeBrasilia: string | null;
  appliedMinIntervalMinutes: number;
  appliedMaxIntervalMinutes: number;
  averageIntervalMinutes: number;
  compressed: boolean;
  warning: string | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function getTodayBrasiliaDateString(now: Date = new Date()): string {
  const parts = getBrasiliaParts(now);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

export function formatBrasiliaHHMM(date: Date): string {
  const parts = getBrasiliaParts(date);
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

export function parseDateYmd(dateStr: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  if (!match) {
    throw new Error("Data inválida. Utilize o formato AAAA-MM-DD.");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error("Data inválida. Informe um dia e mês válidos.");
  }
  return { year, month, day };
}

function parseSqlDateUtc(raw: unknown): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  const str = String(raw).trim();
  if (!str) return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)
    ? `${str.replace(" ", "T")}Z`
    : str;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Calcula timestamps determinísticos e seguros no fuso America/Sao_Paulo para N mensagens
 * dentro de [startTime, endTime] respeitando [minIntervalMinutes, maxIntervalMinutes]
 * ou comprimindo proporcionalmente (respeitando piso mínimo seguro >= 1 min) quando necessário.
 */
export function computeRescheduledQueueTimestamps(params: {
  count: number;
  targetDate: string;
  startTime: string;
  endTime: string;
  minIntervalMinutes: number;
  maxIntervalMinutes: number;
}): ComputedReschedulePlan {
  const { year, month, day } = parseDateYmd(params.targetDate);
  const startMin = parseWindowMinutes(params.startTime, -1);
  const endMin = parseWindowMinutes(params.endTime, -1);
  if (startMin < 0 || endMin < 0 || endMin <= startMin) {
    throw new Error("Janela de horários inválida: o horário final deve ser maior que o inicial (HH:mm).");
  }

  const startHour = Math.floor(startMin / 60);
  const startMinute = startMin % 60;
  const startDate = makeBrasiliaDate(year, month, day, startHour, startMinute, 0);
  const windowSeconds = (endMin - startMin) * 60;

  const count = Math.max(0, Math.floor(params.count));
  if (count === 0) {
    return {
      timestamps: [],
      firstTimeBrasilia: null,
      lastTimeBrasilia: null,
      appliedMinIntervalMinutes: params.minIntervalMinutes,
      appliedMaxIntervalMinutes: params.maxIntervalMinutes,
      averageIntervalMinutes: 0,
      compressed: false,
      warning: null,
    };
  }

  if (count === 1) {
    return {
      timestamps: [startDate],
      firstTimeBrasilia: formatBrasiliaHHMM(startDate),
      lastTimeBrasilia: formatBrasiliaHHMM(startDate),
      appliedMinIntervalMinutes: params.minIntervalMinutes,
      appliedMaxIntervalMinutes: params.maxIntervalMinutes,
      averageIntervalMinutes: 0,
      compressed: false,
      warning: null,
    };
  }

  const gaps = count - 1;
  const requestedMinSec = Math.max(60, Math.round(params.minIntervalMinutes * 60));
  const requestedMaxSec = Math.max(requestedMinSec, Math.round(params.maxIntervalMinutes * 60));
  const rng = createSeededRng(
    `${params.targetDate}|${params.startTime}|${params.endTime}|${count}|${requestedMinSec}|${requestedMaxSec}`
  );

  let gapSeconds: number[] = [];
  let compressed = false;
  let warning: string | null = null;

  if (gaps * requestedMaxSec <= windowSeconds) {
    // Caso 1: todos os intervalos aleatórios entre [min, max] cabem com folga na janela
    for (let i = 0; i < gaps; i++) {
      const span = requestedMaxSec - requestedMinSec;
      gapSeconds.push(requestedMinSec + Math.round(rng() * span));
    }
  } else if (gaps * requestedMinSec <= windowSeconds) {
    // Caso 2: o intervalo mínimo cabe na janela, mas a média [min, max] excederia endTime.
    // Mantemos TODOS os intervalos >= minIntervalMinutes e <= maxIntervalMinutes, distribuindo a folga para encerrar até endTime.
    const slackSec = windowSeconds - gaps * requestedMinSec;
    const weights = Array.from({ length: gaps }, () => 0.35 + rng() * 1.3);
    const weightSum = weights.reduce((acc, w) => acc + w, 0) || 1;
    gapSeconds = new Array(gaps).fill(requestedMinSec);

    let remainingSlack = slackSec;
    for (let pass = 0; pass < 4 && remainingSlack > 0; pass++) {
      const eligibleIndexes = gapSeconds
        .map((val, idx) => (val < requestedMaxSec ? idx : -1))
        .filter((idx) => idx >= 0);
      if (eligibleIndexes.length === 0) break;
      const eligibleWeightSum =
        eligibleIndexes.reduce((acc, idx) => acc + weights[idx], 0) || eligibleIndexes.length;
      let distributed = 0;
      for (const idx of eligibleIndexes) {
        const share = Math.floor((remainingSlack * weights[idx]) / eligibleWeightSum);
        const room = requestedMaxSec - gapSeconds[idx];
        const add = Math.min(room, share);
        gapSeconds[idx] += add;
        distributed += add;
      }
      remainingSlack -= distributed;
      if (distributed === 0) {
        // Distribui segundos restantes 1 a 1 nos primeiros gaps elegíveis
        for (const idx of eligibleIndexes) {
          if (remainingSlack <= 0) break;
          if (gapSeconds[idx] < requestedMaxSec) {
            gapSeconds[idx] += 1;
            remainingSlack -= 1;
          }
        }
        break;
      }
    }

    const avgMin = Math.round((windowSeconds / gaps / 60) * 10) / 10;
    compressed = true;
    warning = `Para encaixar todas as ${count} mensagens entre ${params.startTime} e ${params.endTime}, o ritmo foi calibrado em torno de ~${avgMin} min por envio (respeitando o mínimo de ${params.minIntervalMinutes} min e o teto de ${params.maxIntervalMinutes} min).`;
  } else {
    // Caso 3: mesmo com minIntervalMinutes excede a janela -> comprime proporcionalmente com piso seguro >= 1 min (60s)
    compressed = true;
    const rawPerGap = Math.floor(windowSeconds / gaps);
    if (rawPerGap >= 60) {
      const baseFloor = Math.max(60, Math.floor(rawPerGap * 0.85));
      const baseCeil = Math.max(baseFloor, Math.min(requestedMaxSec, Math.ceil(rawPerGap * 1.15)));
      gapSeconds = Array.from({ length: gaps }, () =>
        baseFloor + Math.round(rng() * (baseCeil - baseFloor))
      );
      const currentSum = gapSeconds.reduce((a, b) => a + b, 0);
      if (currentSum > windowSeconds) {
        const scale = windowSeconds / currentSum;
        gapSeconds = gapSeconds.map((g) => Math.max(60, Math.floor(g * scale)));
      }
      // Garante que a soma total nunca ultrapasse windowSeconds
      let excess = gapSeconds.reduce((a, b) => a + b, 0) - windowSeconds;
      for (let i = gaps - 1; i >= 0 && excess > 0; i--) {
        const reducible = Math.max(0, gapSeconds[i] - 60);
        const cut = Math.min(reducible, excess);
        gapSeconds[i] -= cut;
        excess -= cut;
      }
      const avgMin = Math.round((gapSeconds.reduce((a, b) => a + b, 0) / gaps / 60) * 10) / 10;
      warning = `A quantidade de ${count} mensagens com mínimo de ${params.minIntervalMinutes} min ultrapassaria ${params.endTime}. O intervalo foi comprimido proporcionalmente para média de ~${avgMin} min (piso seguro >= 1 min) para finalizar até ${params.endTime}.`;
    } else {
      gapSeconds = new Array(gaps).fill(60);
      warning = `A janela ${params.startTime}–${params.endTime} comporta menos de 1 min por envio para ${count} mensagens; aplicado espaçamento mínimo seguro de 1 min entre disparos.`;
    }
  }

  const timestamps: Date[] = [startDate];
  let cursorMs = startDate.getTime();
  for (const sec of gapSeconds) {
    cursorMs += sec * 1000;
    timestamps.push(new Date(cursorMs));
  }

  const minSecObserved = Math.min(...gapSeconds);
  const maxSecObserved = Math.max(...gapSeconds);
  const avgSecObserved = gapSeconds.reduce((a, b) => a + b, 0) / gaps;

  return {
    timestamps,
    firstTimeBrasilia: formatBrasiliaHHMM(timestamps[0]),
    lastTimeBrasilia: formatBrasiliaHHMM(timestamps[timestamps.length - 1]),
    appliedMinIntervalMinutes: Math.round((minSecObserved / 60) * 10) / 10,
    appliedMaxIntervalMinutes: Math.round((maxSecObserved / 60) * 10) / 10,
    averageIntervalMinutes: Math.round((avgSecObserved / 60) * 10) / 10,
    compressed,
    warning,
  };
}

function getBrasiliaDayUtcBounds(targetDate: string): { startUtc: string; endUtc: string } {
  const { year, month, day } = parseDateYmd(targetDate);
  const dayStart = makeBrasiliaDate(year, month, day, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  return {
    startUtc: toMysqlTimestamp(dayStart),
    endUtc: toMysqlTimestamp(dayEnd),
  };
}

export async function getProspectingQueueSchedule(
  clientId: string,
  options?: { date?: string; status?: "pending" | "sent" | "failed" | "cancelled" | "skipped" | "all"; pool?: any }
): Promise<ProspectingQueueScheduleSummary> {
  const tenantId = String(clientId || "").trim();
  if (!tenantId) {
    throw new Error("Sessão inválida para consultar a fila de prospecção.");
  }
  const targetDate = options?.date?.trim() || getTodayBrasiliaDateString();
  const statusFilter = options?.status || "pending";
  const { startUtc, endUtc } = getBrasiliaDayUtcBounds(targetDate);
  const pool = options?.pool ?? getPool();

  const whereParts = ["client_id = ?", "scheduled_for >= ?", "scheduled_for < ?"];
  const params: unknown[] = [tenantId, startUtc, endUtc];
  if (statusFilter !== "all") {
    whereParts.push("status = ?");
    params.push(statusFilter);
  }

  const [rows] = (await pool.execute(
    `SELECT id, user_id AS userId, status, window_start AS windowStart, window_end AS windowEnd, scheduled_for AS scheduledFor
     FROM megadesk_crm_prospecting_queue
     WHERE ${whereParts.join(" AND ")}
     ORDER BY scheduled_for ASC, created_at ASC`,
    params
  )) as [
    Array<{
      id: string;
      userId: string;
      status: string;
      windowStart: string;
      windowEnd: string;
      scheduledFor: string | Date;
    }>,
    unknown,
  ];

  const validRows = (rows || [])
    .map((r) => ({ ...r, dateObj: parseSqlDateUtc(r.scheduledFor) }))
    .filter((r): r is typeof r & { dateObj: Date } => Boolean(r.dateObj));

  if (validRows.length === 0) {
    return {
      date: targetDate,
      status: statusFilter,
      totalCount: 0,
      firstScheduledAt: null,
      lastScheduledAt: null,
      firstTimeBrasilia: null,
      lastTimeBrasilia: null,
      averageIntervalMinutes: null,
      minIntervalMinutesObserved: null,
      maxIntervalMinutesObserved: null,
      batches: [],
    };
  }

  const gapsMin: number[] = [];
  for (let i = 1; i < validRows.length; i++) {
    const diffMin = (validRows[i].dateObj.getTime() - validRows[i - 1].dateObj.getTime()) / 60000;
    gapsMin.push(Math.max(0, diffMin));
  }

  const avgMin =
    gapsMin.length > 0
      ? Math.round((gapsMin.reduce((a, b) => a + b, 0) / gapsMin.length) * 10) / 10
      : 0;
  const minObs = gapsMin.length > 0 ? Math.round(Math.min(...gapsMin) * 10) / 10 : 0;
  const maxObs = gapsMin.length > 0 ? Math.round(Math.max(...gapsMin) * 10) / 10 : 0;

  const batchMap = new Map<
    string,
    { windowStart: string; windowEnd: string; dates: Date[] }
  >();
  for (const row of validRows) {
    const ws = String(row.windowStart || "08:30");
    const we = String(row.windowEnd || "18:30");
    const key = `${ws}-${we}`;
    const existing = batchMap.get(key) ?? { windowStart: ws, windowEnd: we, dates: [] };
    existing.dates.push(row.dateObj);
    batchMap.set(key, existing);
  }

  const batches = Array.from(batchMap.entries()).map(([batchKey, info]) => ({
    batchKey,
    windowStart: info.windowStart,
    windowEnd: info.windowEnd,
    count: info.dates.length,
    firstTimeBrasilia: formatBrasiliaHHMM(info.dates[0]),
    lastTimeBrasilia: formatBrasiliaHHMM(info.dates[info.dates.length - 1]),
  }));

  const first = validRows[0].dateObj;
  const last = validRows[validRows.length - 1].dateObj;

  return {
    date: targetDate,
    status: statusFilter,
    totalCount: validRows.length,
    firstScheduledAt: first.toISOString(),
    lastScheduledAt: last.toISOString(),
    firstTimeBrasilia: formatBrasiliaHHMM(first),
    lastTimeBrasilia: formatBrasiliaHHMM(last),
    averageIntervalMinutes: avgMin,
    minIntervalMinutesObserved: minObs,
    maxIntervalMinutesObserved: maxObs,
    batches,
  };
}

async function listPendingQueueIdsForReschedule(
  executor: { execute: (sql: string, params?: unknown[]) => Promise<any> },
  clientId: string,
  input: RescheduleQueueInput
): Promise<Array<{ id: string }>> {
  const { startUtc, endUtc } = getBrasiliaDayUtcBounds(input.targetDate);
  const whereParts = [
    "client_id = ?",
    "status = 'pending'",
    "scheduled_for >= ?",
    "scheduled_for < ?",
  ];
  const params: unknown[] = [clientId, startUtc, endUtc];

  if (input.campaignId?.trim()) {
    const batch = input.campaignId.trim();
    if (/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(batch)) {
      const [ws, we] = batch.split("-");
      whereParts.push("window_start = ? AND window_end = ?");
      params.push(ws, we);
    } else {
      whereParts.push("(user_id = ? OR id = ?)");
      params.push(batch, batch);
    }
  }

  const [rows] = (await executor.execute(
    `SELECT id
     FROM megadesk_crm_prospecting_queue
     WHERE ${whereParts.join(" AND ")}
     ORDER BY scheduled_for ASC, created_at ASC`,
    params
  )) as [Array<{ id: string }>, unknown];

  return rows || [];
}

export async function previewRescheduleProspectingQueue(
  clientId: string,
  input: RescheduleQueueInput,
  deps?: { pool?: any }
): Promise<{
  totalPending: number;
  targetDate: string;
  startTime: string;
  endTime: string;
  plan: ComputedReschedulePlan;
}> {
  const tenantId = String(clientId || "").trim();
  if (!tenantId) {
    throw new Error("Sessão inválida para reagendar a fila de prospecção.");
  }
  const pool = deps?.pool ?? getPool();
  const rows = await listPendingQueueIdsForReschedule(pool, tenantId, input);
  const plan = computeRescheduledQueueTimestamps({
    count: rows.length,
    targetDate: input.targetDate,
    startTime: input.startTime,
    endTime: input.endTime,
    minIntervalMinutes: input.minIntervalMinutes,
    maxIntervalMinutes: input.maxIntervalMinutes,
  });

  return {
    totalPending: rows.length,
    targetDate: input.targetDate,
    startTime: input.startTime,
    endTime: input.endTime,
    plan,
  };
}

export async function executeRescheduleProspectingQueue(
  clientId: string,
  input: RescheduleQueueInput,
  deps?: {
    pool?: any;
    emitEvent?: (
      tenantId: string,
      event: string,
      payload: Record<string, unknown>
    ) => Promise<void> | void;
  }
): Promise<{
  updatedCount: number;
  targetDate: string;
  startTime: string;
  endTime: string;
  firstTimeBrasilia: string | null;
  lastTimeBrasilia: string | null;
  averageIntervalMinutes: number;
  warning: string | null;
}> {
  const tenantId = String(clientId || "").trim();
  if (!tenantId) {
    throw new Error("Sessão inválida para executar o reagendamento.");
  }

  const pool = deps?.pool ?? getPool();
  const emitEvent = deps?.emitEvent ?? emitOperationalTenantEventAsync;

  const hasTransactionSupport = typeof pool.getConnection === "function";
  const connection = hasTransactionSupport ? await pool.getConnection() : null;
  const executor = connection ?? pool;

  try {
    if (connection) {
      await connection.beginTransaction();
    }

    const rows = await listPendingQueueIdsForReschedule(executor, tenantId, input);
    if (rows.length === 0) {
      if (connection) await connection.commit();
      return {
        updatedCount: 0,
        targetDate: input.targetDate,
        startTime: input.startTime,
        endTime: input.endTime,
        firstTimeBrasilia: null,
        lastTimeBrasilia: null,
        averageIntervalMinutes: 0,
        warning: "Nenhuma mensagem pendente encontrada para reagendamento na data informada.",
      };
    }

    const plan = computeRescheduledQueueTimestamps({
      count: rows.length,
      targetDate: input.targetDate,
      startTime: input.startTime,
      endTime: input.endTime,
      minIntervalMinutes: input.minIntervalMinutes,
      maxIntervalMinutes: input.maxIntervalMinutes,
    });

    let updatedCount = 0;
    for (let i = 0; i < rows.length; i++) {
      const scheduledMysql = toMysqlTimestamp(plan.timestamps[i]);
      const [res] = (await executor.execute(
        `UPDATE megadesk_crm_prospecting_queue
         SET scheduled_for = ?, window_start = ?, window_end = ?
         WHERE client_id = ? AND id = ? AND status = 'pending'`,
        [scheduledMysql, input.startTime, input.endTime, tenantId, rows[i].id]
      )) as [{ affectedRows?: number }, unknown];
      updatedCount += Number(res?.affectedRows ?? 0);
    }

    if (connection) {
      await connection.commit();
    }

    await Promise.resolve(
      emitEvent(tenantId, "crm:prospecting_updated", {
        clientId: tenantId,
        action: "queue_rescheduled",
        updatedCount,
        targetDate: input.targetDate,
        startTime: input.startTime,
        endTime: input.endTime,
      })
    ).catch(() => {});

    return {
      updatedCount,
      targetDate: input.targetDate,
      startTime: input.startTime,
      endTime: input.endTime,
      firstTimeBrasilia: plan.firstTimeBrasilia,
      lastTimeBrasilia: plan.lastTimeBrasilia,
      averageIntervalMinutes: plan.averageIntervalMinutes,
      warning: plan.warning,
    };
  } catch (error) {
    if (connection) {
      await connection.rollback().catch(() => {});
    }
    throw error;
  } finally {
    if (connection) {
      connection.release();
    }
  }
}

