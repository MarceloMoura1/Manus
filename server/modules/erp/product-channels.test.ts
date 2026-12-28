import { beforeEach, describe, expect, it } from "vitest";
import {
  countPublishedActiveProductsByChannel,
  deletePublicationChannelsForProduct,
  listPublicationChannelsForProduct,
  listPublicationChannelsForProducts,
  replaceProductPublicationChannels,
  resetEnsureProductPublicationChannelsCacheForTests,
  type ChannelQueryExecutor,
} from "./product-channels";
import { normalizeProductPublicationChannels } from "../../../shared/integrations-catalog";

function createInMemoryChannelPool() {
  const channelRows: Array<{
    id: number;
    client_id: string;
    product_id: number;
    channel: string;
  }> = [];
  const products: Array<{ id: number; client_id: string; active: number }> = [];
  let seq = 1;

  const pool: ChannelQueryExecutor = {
    async execute(sql: string, params: any[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();

      if (normalized.startsWith("CREATE TABLE IF NOT EXISTS erp_product_publication_channels")) {
        return [[], []] as any;
      }

      if (normalized.startsWith("SELECT product_id, channel FROM erp_product_publication_channels")) {
        const [clientId, ...productIds] = params;
        const idSet = new Set(productIds.map(Number));
        const matched = channelRows
          .filter((r) => r.client_id === clientId && idSet.has(r.product_id))
          .map((r) => ({ product_id: r.product_id, channel: r.channel }));
        return [matched, []] as any;
      }

      if (normalized.startsWith("DELETE FROM erp_product_publication_channels")) {
        if (normalized.includes("AND channel NOT IN")) {
          const [clientId, productId, ...keep] = params;
          const keepSet = new Set(keep.map(String));
          for (let i = channelRows.length - 1; i >= 0; i -= 1) {
            const row = channelRows[i];
            if (
              row.client_id === clientId &&
              row.product_id === Number(productId) &&
              !keepSet.has(row.channel)
            ) {
              channelRows.splice(i, 1);
            }
          }
          return [{ affectedRows: 1 }, []] as any;
        }
        const [clientId, productId] = params;
        for (let i = channelRows.length - 1; i >= 0; i -= 1) {
          if (
            channelRows[i].client_id === clientId &&
            channelRows[i].product_id === Number(productId)
          ) {
            channelRows.splice(i, 1);
          }
        }
        return [{ affectedRows: 1 }, []] as any;
      }

      if (normalized.startsWith("INSERT IGNORE INTO erp_product_publication_channels")) {
        const [clientId, productId, channel] = params;
        const exists = channelRows.some(
          (r) =>
            r.client_id === clientId &&
            r.product_id === Number(productId) &&
            r.channel === channel
        );
        if (!exists) {
          channelRows.push({
            id: seq++,
            client_id: clientId,
            product_id: Number(productId),
            channel,
          });
        }
        return [{ affectedRows: exists ? 0 : 1 }, []] as any;
      }

      if (normalized.startsWith("SELECT epc.channel, COUNT(DISTINCT p.id) AS total")) {
        const [clientId] = params;
        const counts = new Map<string, Set<number>>();
        for (const row of channelRows) {
          if (row.client_id !== clientId) continue;
          const prod = products.find(
            (p) => p.client_id === clientId && p.id === row.product_id && p.active === 1
          );
          if (!prod) continue;
          const set = counts.get(row.channel) ?? new Set<number>();
          set.add(prod.id);
          counts.set(row.channel, set);
        }
        const out = Array.from(counts.entries()).map(([channel, set]) => ({
          channel,
          total: set.size,
        }));
        return [out, []] as any;
      }

      throw new Error(`Unhandled SQL in product-channels test mock: ${normalized}`);
    },
  };

  return { pool, channelRows, products };
}

describe("ERP Product Publication Channels — persistência e isolamento por client_id", () => {
  beforeEach(() => {
    resetEnsureProductPublicationChannelsCacheForTests();
  });

  it("normaliza, deduplica e descarta canais desconhecidos", () => {
    expect(
      normalizeProductPublicationChannels([
        "client_website",
        "MERCADO_LIVRE",
        "client_website",
        "canal_invalido",
        "shopee",
        "amazon",
      ])
    ).toEqual(["client_website", "mercado_livre", "shopee", "amazon"]);
  });

  it("persiste, atualiza, lista em lote e remove canais com isolamento estrito por client_id", async () => {
    const { pool, products } = createInMemoryChannelPool();
    products.push(
      { id: 10, client_id: "tenant-a", active: 1 },
      { id: 11, client_id: "tenant-a", active: 0 },
      { id: 10, client_id: "tenant-b", active: 1 }
    );

    await replaceProductPublicationChannels(
      "tenant-a",
      10,
      ["client_website", "mercado_livre"],
      pool
    );
    await replaceProductPublicationChannels(
      "tenant-a",
      11,
      ["client_website"],
      pool
    );
    await replaceProductPublicationChannels(
      "tenant-b",
      10,
      ["shopee", "amazon"],
      pool
    );

    expect(await listPublicationChannelsForProduct("tenant-a", 10, pool)).toEqual([
      "client_website",
      "mercado_livre",
    ]);
    expect(await listPublicationChannelsForProduct("tenant-b", 10, pool)).toEqual([
      "shopee",
      "amazon",
    ]);

    const batchA = await listPublicationChannelsForProducts("tenant-a", [10, 11], pool);
    expect(batchA.get(10)).toEqual(["client_website", "mercado_livre"]);
    expect(batchA.get(11)).toEqual(["client_website"]);

    // Contagem considera apenas produtos ativos do tenant
    const countsA = await countPublishedActiveProductsByChannel("tenant-a", pool);
    expect(countsA).toEqual({ client_website: 1, mercado_livre: 1 });

    const countsB = await countPublishedActiveProductsByChannel("tenant-b", pool);
    expect(countsB).toEqual({ shopee: 1, amazon: 1 });

    // Atualiza removendo mercado_livre e adicionando amazon
    await replaceProductPublicationChannels(
      "tenant-a",
      10,
      ["client_website", "amazon"],
      pool
    );
    expect(await listPublicationChannelsForProduct("tenant-a", 10, pool)).toEqual([
      "client_website",
      "amazon",
    ]);

    // Excluir canais do tenant-a não afeta tenant-b
    await deletePublicationChannelsForProduct("tenant-a", 10, pool);
    expect(await listPublicationChannelsForProduct("tenant-a", 10, pool)).toEqual([]);
    expect(await listPublicationChannelsForProduct("tenant-b", 10, pool)).toEqual([
      "shopee",
      "amazon",
    ]);
  });
});

