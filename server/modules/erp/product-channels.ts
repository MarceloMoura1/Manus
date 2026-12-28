import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import {
  normalizeProductPublicationChannels,
  type ProductPublicationChannelId,
} from "../../../shared/integrations-catalog";

export type ChannelQueryExecutor = Pick<Pool, "execute"> | Pick<PoolConnection, "execute">;

let ensuredChannelExecutors = new WeakSet<ChannelQueryExecutor>();

export async function ensureProductPublicationChannelsTable(
  executor: ChannelQueryExecutor,
  force = false
): Promise<void> {
  if (ensuredChannelExecutors.has(executor) && !force) return;

  await executor.execute(`
    CREATE TABLE IF NOT EXISTS erp_product_publication_channels (
      id BIGINT AUTO_INCREMENT NOT NULL,
      client_id VARCHAR(80) NOT NULL,
      product_id BIGINT NOT NULL,
      channel VARCHAR(48) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_eppc_client_product_channel (client_id, product_id, channel),
      INDEX idx_eppc_client_channel (client_id, channel),
      INDEX idx_eppc_client_product (client_id, product_id)
    )
  `);

  ensuredChannelExecutors.add(executor);
}

export function resetEnsureProductPublicationChannelsCacheForTests(): void {
  ensuredChannelExecutors = new WeakSet<ChannelQueryExecutor>();
}

export async function listPublicationChannelsForProducts(
  clientId: string,
  productIds: ReadonlyArray<number>,
  executor: ChannelQueryExecutor
): Promise<Map<number, ProductPublicationChannelId[]>> {
  const result = new Map<number, ProductPublicationChannelId[]>();
  const uniqueIds = Array.from(
    new Set(productIds.filter((id) => Number.isInteger(id) && id > 0))
  );
  if (uniqueIds.length === 0) return result;

  await ensureProductPublicationChannelsTable(executor);
  const placeholders = uniqueIds.map(() => "?").join(", ");
  const [rows] = (await executor.execute(
    `SELECT product_id, channel
     FROM erp_product_publication_channels
     WHERE client_id = ? AND product_id IN (${placeholders})
     ORDER BY id ASC`,
    [clientId.trim(), ...uniqueIds]
  )) as [RowDataPacket[], unknown];

  const buckets = new Map<number, string[]>();
  for (const row of rows ?? []) {
    const productId = Number(row.product_id);
    const channel = typeof row.channel === "string" ? row.channel : "";
    if (!Number.isInteger(productId) || !channel) continue;
    const list = buckets.get(productId) ?? [];
    list.push(channel);
    buckets.set(productId, list);
  }

  for (const productId of uniqueIds) {
    result.set(
      productId,
      normalizeProductPublicationChannels(buckets.get(productId) ?? [])
    );
  }

  return result;
}

export async function listPublicationChannelsForProduct(
  clientId: string,
  productId: number,
  executor: ChannelQueryExecutor
): Promise<ProductPublicationChannelId[]> {
  const map = await listPublicationChannelsForProducts(clientId, [productId], executor);
  return map.get(productId) ?? [];
}

export async function replaceProductPublicationChannels(
  clientId: string,
  productId: number,
  channels: ReadonlyArray<string>,
  executor: ChannelQueryExecutor
): Promise<ProductPublicationChannelId[]> {
  const safeClientId = clientId.trim();
  const normalized = normalizeProductPublicationChannels(channels);
  await ensureProductPublicationChannelsTable(executor);

  if (normalized.length === 0) {
    await executor.execute(
      `DELETE FROM erp_product_publication_channels
       WHERE client_id = ? AND product_id = ?`,
      [safeClientId, productId]
    );
    return [];
  }

  const placeholders = normalized.map(() => "?").join(", ");
  await executor.execute(
    `DELETE FROM erp_product_publication_channels
     WHERE client_id = ? AND product_id = ? AND channel NOT IN (${placeholders})`,
    [safeClientId, productId, ...normalized]
  );

  for (const channel of normalized) {
    await executor.execute(
      `INSERT IGNORE INTO erp_product_publication_channels (client_id, product_id, channel)
       VALUES (?, ?, ?)`,
      [safeClientId, productId, channel]
    );
  }

  return normalized;
}

export async function deletePublicationChannelsForProduct(
  clientId: string,
  productId: number,
  executor: ChannelQueryExecutor
): Promise<void> {
  await ensureProductPublicationChannelsTable(executor);
  await executor.execute(
    `DELETE FROM erp_product_publication_channels
     WHERE client_id = ? AND product_id = ?`,
    [clientId.trim(), productId]
  );
}

export async function countPublishedActiveProductsByChannel(
  clientId: string,
  executor: ChannelQueryExecutor
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  await ensureProductPublicationChannelsTable(executor);
  const [rows] = (await executor.execute(
    `SELECT epc.channel, COUNT(DISTINCT p.id) AS total
     FROM erp_product_publication_channels epc
     INNER JOIN erp_products p
       ON p.client_id = epc.client_id AND p.id = epc.product_id
     WHERE epc.client_id = ? AND p.active = 1
     GROUP BY epc.channel`,
    [clientId.trim()]
  )) as [RowDataPacket[], unknown];

  for (const row of rows ?? []) {
    const channel = typeof row.channel === "string" ? row.channel.trim() : "";
    if (!channel) continue;
    counts[channel] = Math.max(0, Number(row.total ?? 0) || 0);
  }

  return counts;
}

