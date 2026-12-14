import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeRescheduledQueueTimestamps,
  executeRescheduleProspectingQueue,
  formatBrasiliaHHMM,
  getProspectingQueueSchedule,
} from "./prospecting-schedule-service";
import { createHermesTools } from "../../../hermes-tools";
import { beginPendingHermesAction, completePendingHermesAction } from "../../../gemini-client";

describe("Fila de Prospecção B2B — Consulta e Reagendamento via Assistente IA (HITL)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("consulta agenda da fila isolada estritamente por client_id com primeiro/último horário e lotes", async () => {
    const executeMock = vi.fn().mockResolvedValue([
      [
        {
          id: "q-1",
          userId: "usr-1",
          status: "pending",
          windowStart: "08:30",
          windowEnd: "18:30",
          scheduledFor: "2026-12-14 11:30:00", // 08:30 Brasília
        },
        {
          id: "q-2",
          userId: "usr-1",
          status: "pending",
          windowStart: "08:30",
          windowEnd: "18:30",
          scheduledFor: "2026-12-14 11:45:00", // 08:45 Brasília
        },
        {
          id: "q-3",
          userId: "usr-1",
          status: "pending",
          windowStart: "08:30",
          windowEnd: "18:30",
          scheduledFor: "2026-12-14 12:00:00", // 09:00 Brasília
        },
      ],
      [],
    ]);

    const summary = await getProspectingQueueSchedule("tenant-boxtruss", {
      date: "2026-12-14",
      status: "pending",
      pool: { execute: executeMock },
    });

    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(executeMock.mock.calls[0][1][0]).toBe("tenant-boxtruss");
    expect(String(executeMock.mock.calls[0][0])).toContain("client_id = ?");
    expect(summary.totalCount).toBe(3);
    expect(summary.firstTimeBrasilia).toBe("08:30");
    expect(summary.lastTimeBrasilia).toBe("09:00");
    expect(summary.averageIntervalMinutes).toBe(15);
    expect(summary.batches).toHaveLength(1);
    expect(summary.batches[0]).toMatchObject({
      batchKey: "08:30-18:30",
      count: 3,
      firstTimeBrasilia: "08:30",
      lastTimeBrasilia: "09:00",
    });
  });

  it("redistribui 48 mensagens entre 08:30 e 16:00 respeitando intervalo [7, 18] min e encerrando até 16:00", () => {
    const plan = computeRescheduledQueueTimestamps({
      count: 48,
      targetDate: "2026-12-14",
      startTime: "08:30",
      endTime: "16:00",
      minIntervalMinutes: 7,
      maxIntervalMinutes: 18,
    });

    expect(plan.timestamps).toHaveLength(48);
    expect(plan.firstTimeBrasilia).toBe("08:30");
    expect(plan.lastTimeBrasilia).not.toBeNull();

    // Verifica que todas ficam dentro de [08:30, 16:00] e cada intervalo fica entre 7 e 18 min
    const endLimitMs = plan.timestamps[0].getTime() + (16 * 60 - (8 * 60 + 30)) * 60 * 1000;
    expect(plan.timestamps[47].getTime()).toBeLessThanOrEqual(endLimitMs);
    for (let i = 1; i < plan.timestamps.length; i++) {
      const gapMin = (plan.timestamps[i].getTime() - plan.timestamps[i - 1].getTime()) / 60000;
      expect(gapMin).toBeGreaterThanOrEqual(7);
      expect(gapMin).toBeLessThanOrEqual(18);
    }
    expect(plan.averageIntervalMinutes).toBeCloseTo(9.6, 1);
    expect(plan.compressed).toBe(true);
    expect(plan.warning).toContain("48 mensagens");
  });

  it("comprime proporcionalmente com piso seguro >= 1 min quando quantidade * minInterval ultrapassa endTime", () => {
    const plan = computeRescheduledQueueTimestamps({
      count: 100,
      targetDate: "2026-12-14",
      startTime: "08:30",
      endTime: "16:00",
      minIntervalMinutes: 7,
      maxIntervalMinutes: 18,
    });

    expect(plan.timestamps).toHaveLength(100);
    expect(plan.firstTimeBrasilia).toBe("08:30");
    const endLimitMs = plan.timestamps[0].getTime() + 450 * 60 * 1000;
    expect(plan.timestamps[99].getTime()).toBeLessThanOrEqual(endLimitMs);
    for (let i = 1; i < plan.timestamps.length; i++) {
      const gapSec = (plan.timestamps[i].getTime() - plan.timestamps[i - 1].getTime()) / 1000;
      expect(gapSec).toBeGreaterThanOrEqual(60);
    }
    expect(plan.compressed).toBe(true);
    expect(plan.warning).toContain("comprimido proporcionalmente");
  });

  it("gera card HITL via tool reschedule_prospecting_queue sem alterar banco e executa atualização transacional somente em pending do tenant após aprovação", async () => {
    const pendingRows = Array.from({ length: 48 }, (_, idx) => ({ id: `q-${idx + 1}` }));
    const executeMock = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT id")) {
        return [pendingRows, []];
      }
      return [{ affectedRows: 1 }, []];
    });
    const fakeConn = {
      beginTransaction: vi.fn(),
      commit: vi.fn(),
      rollback: vi.fn(),
      release: vi.fn(),
      execute: executeMock,
    };
    const fakePool = {
      execute: executeMock,
      getConnection: vi.fn().mockResolvedValue(fakeConn),
    };

    const tools = createHermesTools({
      clientId: "tenant-alpha",
      userId: "operador@alpha.com",
      userEmail: "operador@alpha.com",
      pool: fakePool,
      userPermissions: ["crm", "sales", "conversations"],
      hitlRequired: true,
    });

    expect(tools.get_prospecting_queue_schedule).toBeDefined();
    expect(tools.reschedule_prospecting_queue).toBeDefined();

    // 1. Chamar tool gera apenas prévia + card HITL (nenhum UPDATE no banco!)
    const toolOut = await (tools.reschedule_prospecting_queue as any).execute({
      targetDate: "2026-12-14",
      startTime: "08:30",
      endTime: "16:00",
      minIntervalMinutes: 7,
      maxIntervalMinutes: 18,
    });

    expect(toolOut.status).toBe("aguardando_aprovacao");
    expect(toolOut.totalPending).toBe(48);
    expect(toolOut.pendingActionRequest).toBeDefined();
    expect(toolOut.pendingActionRequest.actionType).toBe("RESCHEDULE_PROSPECTING_QUEUE");
    expect(toolOut.pendingActionRequest.status).toBe("PENDING_APPROVAL");
    expect(
      executeMock.mock.calls.some(([sql]) => String(sql).includes("UPDATE megadesk_crm_prospecting_queue"))
    ).toBe(false);

    // 2. Validar claim HITL do mesmo tenant/usuário
    const claimed = beginPendingHermesAction({
      actionId: toolOut.pendingActionRequest.id,
      actionType: "RESCHEDULE_PROSPECTING_QUEUE",
      payload: toolOut.pendingActionRequest.args,
      clientId: "tenant-alpha",
      userId: "operador@alpha.com",
    });
    expect(claimed.args.targetDate).toBe("2026-12-14");

    // 3. Executar aprovação no serviço
    const emitted: Array<{ tenantId: string; event: string; payload: Record<string, unknown> }> = [];
    const execResult = await executeRescheduleProspectingQueue(
      "tenant-alpha",
      {
        targetDate: String(claimed.args.targetDate),
        startTime: String(claimed.args.startTime),
        endTime: String(claimed.args.endTime),
        minIntervalMinutes: Number(claimed.args.minIntervalMinutes),
        maxIntervalMinutes: Number(claimed.args.maxIntervalMinutes),
      },
      {
        pool: fakePool,
        emitEvent: async (tenantId, event, payload) => {
          emitted.push({ tenantId, event, payload });
        },
      }
    );
    completePendingHermesAction(toolOut.pendingActionRequest.id);

    expect(fakeConn.beginTransaction).toHaveBeenCalledTimes(1);
    expect(fakeConn.commit).toHaveBeenCalledTimes(1);
    expect(execResult.updatedCount).toBe(48);
    expect(execResult.firstTimeBrasilia).toBe("08:30");
    expect(formatBrasiliaHHMM(new Date("2026-12-14T19:00:00Z"))).toBe("16:00");

    const updateCalls = executeMock.mock.calls.filter(([sql]) =>
      String(sql).includes("UPDATE megadesk_crm_prospecting_queue")
    );
    expect(updateCalls).toHaveLength(48);
    for (const [sql, params] of updateCalls) {
      expect(String(sql)).toContain("WHERE client_id = ? AND id = ? AND status = 'pending'");
      expect(params[3]).toBe("tenant-alpha");
    }
    expect(emitted).toEqual([
      expect.objectContaining({
        tenantId: "tenant-alpha",
        event: "crm:prospecting_updated",
      }),
    ]);
  });
});
