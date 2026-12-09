import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "../../db";

export type ProductRow = RowDataPacket & {
  id: number; public_id: string; client_id: string; name: string; sku: string; barcode: string | null;
  description: string | null; technical_specs?: string | null; dimensions?: string | null;
  category: string | null; category_id: number | null;
  category_public_id?: string | null; category_name?: string | null; category_slug?: string | null;
  brand_id: number | null; brand_public_id?: string | null; brand_name?: string | null; brand_slug?: string | null;
  unit: "unit" | "kg" | "liter" | "meter";
  cost_price_cents: number; sale_price_cents: number; minimum_stock: string; active: number;
  primary_media_id: number | null;
  created_by: string; updated_by: string | null; created_at: string; updated_at: string; quantity: string;
};

export type MovementRow = RowDataPacket & {
  id: number; public_id: string; client_id: string; product_id: number; product_public_id: string; product_name: string; sku: string;
  inventory_item_id: number | null; inventory_item_public_id?: string | null; inventory_item_kind?: "simple" | "variant" | "legacy_unallocated" | null;
  unit: "unit" | "kg" | "liter" | "meter";
  type: string; direction: "in" | "out"; quantity: string; previous_balance: string; resulting_balance: string;
  inventory_previous_balance: string | null; inventory_resulting_balance: string | null;
  reason: string; reference_type: string | null; reference_id: string | null; idempotency_key: string;
  payload_hash: string; reversal_of: number | null; created_by: string; responsible_name?: string | null; created_at: string; reversed?: number; reversal_public_id?: string | null;
};

export type ProductListOptions = {
  search: string; active?: boolean; category?: string;
  categoryId?: number; categoryPublicId?: string; brandId?: number; brandPublicId?: string;
  stock: "all" | "low" | "empty" | "available" | "normal";
  sort: "name" | "sku" | "createdAt" | "stock"; direction: "asc" | "desc"; page: number; pageSize: number;
};

export class ErpRepository {
  constructor(private pool?: Pool) {}
  private database(): Pool { this.pool ??= getPool(); return this.pool; }

  async listProducts(clientId: string, options: ProductListOptions) {
    const limit = Math.max(1, Math.min(100, Math.trunc(options.pageSize)));
    const offset = Math.max(0, (Math.max(1, Math.trunc(options.page)) - 1) * limit);
    const conditions = ["p.client_id = ?", "p.active <> -1"];
    const values: Array<string | number> = [clientId];
    if (options.search) { conditions.push("(p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)"); const value = `%${options.search}%`; values.push(value, value, value); }
    if (options.active !== undefined) { conditions.push("p.active = ?"); values.push(options.active ? 1 : 0); }
    if (options.category) { conditions.push("p.category = ?"); values.push(options.category); }
    if (options.categoryId) { conditions.push("p.category_id = ?"); values.push(options.categoryId); }
    if (options.categoryPublicId) { conditions.push("cat.public_id = ?"); values.push(options.categoryPublicId); }
    if (options.brandId) { conditions.push("p.brand_id = ?"); values.push(options.brandId); }
    if (options.brandPublicId) { conditions.push("br.public_id = ?"); values.push(options.brandPublicId); }
    if (options.stock === "empty") conditions.push("COALESCE(b.quantity, 0) = 0");
    if (options.stock === "low") conditions.push("COALESCE(b.quantity, 0) > 0 AND COALESCE(b.quantity, 0) <= p.minimum_stock");
    if (options.stock === "available") conditions.push("COALESCE(b.quantity, 0) > 0");
    if (options.stock === "normal") conditions.push("COALESCE(b.quantity, 0) > p.minimum_stock");
    const where = conditions.join(" AND ");
    const order = { name: "p.name", sku: "p.sku", createdAt: "p.created_at", stock: "quantity" }[options.sort];
    const [countRows] = await this.database().execute<RowDataPacket[]>(`SELECT COUNT(*) total FROM erp_products p LEFT JOIN erp_stock_balances b ON b.client_id=p.client_id AND b.product_id=p.id LEFT JOIN erp_product_categories cat ON cat.client_id=p.client_id AND cat.id=p.category_id LEFT JOIN erp_product_brands br ON br.client_id=p.client_id AND br.id=p.brand_id WHERE ${where}`, values);
    const [rows] = await this.database().execute<ProductRow[]>(`SELECT p.*, COALESCE(b.quantity, '0.000') quantity, cat.public_id AS category_public_id, cat.name AS category_name, cat.slug AS category_slug, br.public_id AS brand_public_id, br.name AS brand_name, br.slug AS brand_slug FROM erp_products p LEFT JOIN erp_stock_balances b ON b.client_id=p.client_id AND b.product_id=p.id LEFT JOIN erp_product_categories cat ON cat.client_id=p.client_id AND cat.id=p.category_id LEFT JOIN erp_product_brands br ON br.client_id=p.client_id AND br.id=p.brand_id WHERE ${where} ORDER BY ${order} ${options.direction === "desc" ? "DESC" : "ASC"} LIMIT ${limit} OFFSET ${offset}`, values);
    return { items: rows, total: Number(countRows[0]?.total ?? 0) };
  }

  async findProduct(clientId: string, publicId: string, connection: Pool | PoolConnection = this.database(), lock = false): Promise<ProductRow | null> {
    const [rows] = await connection.execute<ProductRow[]>(`SELECT p.*, COALESCE(b.quantity, '0.000') quantity, cat.public_id AS category_public_id, cat.name AS category_name, cat.slug AS category_slug, br.public_id AS brand_public_id, br.name AS brand_name, br.slug AS brand_slug FROM erp_products p LEFT JOIN erp_stock_balances b ON b.client_id=p.client_id AND b.product_id=p.id LEFT JOIN erp_product_categories cat ON cat.client_id=p.client_id AND cat.id=p.category_id LEFT JOIN erp_product_brands br ON br.client_id=p.client_id AND br.id=p.brand_id WHERE p.client_id=? AND p.public_id=? AND p.active <> -1 LIMIT 1${lock ? " FOR UPDATE" : ""}`, [clientId, publicId]);
    return rows[0] ?? null;
  }

  async findProductBySku(clientId: string, sku: string, excludePublicId?: string, connection: Pool | PoolConnection = this.database()): Promise<ProductRow | null> {
    const conditions = ["p.client_id = ?", "p.sku = ?"];
    const values: Array<string> = [clientId, sku];
    if (excludePublicId) {
      conditions.push("p.public_id <> ?");
      values.push(excludePublicId);
    }
    const [rows] = await connection.execute<ProductRow[]>(`SELECT p.*, COALESCE(b.quantity, '0.000') quantity, cat.public_id AS category_public_id, cat.name AS category_name, cat.slug AS category_slug, br.public_id AS brand_public_id, br.name AS brand_name, br.slug AS brand_slug FROM erp_products p LEFT JOIN erp_stock_balances b ON b.client_id=p.client_id AND b.product_id=p.id LEFT JOIN erp_product_categories cat ON cat.client_id=p.client_id AND cat.id=p.category_id LEFT JOIN erp_product_brands br ON br.client_id=p.client_id AND br.id=p.brand_id WHERE ${conditions.join(" AND ")} LIMIT 1`, values);
    return rows[0] ?? null;
  }

  async findProductByBarcode(clientId: string, barcode: string, excludePublicId?: string, connection: Pool | PoolConnection = this.database()): Promise<ProductRow | null> {
    const conditions = ["p.client_id = ?", "p.barcode = ?"];
    const values: Array<string> = [clientId, barcode];
    if (excludePublicId) {
      conditions.push("p.public_id <> ?");
      values.push(excludePublicId);
    }
    const [rows] = await connection.execute<ProductRow[]>(`SELECT p.*, COALESCE(b.quantity, '0.000') quantity, cat.public_id AS category_public_id, cat.name AS category_name, cat.slug AS category_slug, br.public_id AS brand_public_id, br.name AS brand_name, br.slug AS brand_slug FROM erp_products p LEFT JOIN erp_stock_balances b ON b.client_id=p.client_id AND b.product_id=p.id LEFT JOIN erp_product_categories cat ON cat.client_id=p.client_id AND cat.id=p.category_id LEFT JOIN erp_product_brands br ON br.client_id=p.client_id AND br.id=p.brand_id WHERE ${conditions.join(" AND ")} LIMIT 1`, values);
    return rows[0] ?? null;
  }


  async createProduct(
    clientId: string,
    userId: string,
    publicId: string,
    input: {
      name: string;
      sku: string;
      barcode: string | null;
      description: string | null;
      technicalSpecs?: string | null;
      dimensions?: string | null;
      category: string | null;
      categoryId: number | null;
      brandId: number | null;
      unit: string;
      costPriceCents: number;
      salePriceCents: number;
      minimumStock: string;
    },
    connection?: Pool | PoolConnection
  ) {
    if (connection) {
      const [result] = await connection.execute<ResultSetHeader>(
        "INSERT INTO erp_products (public_id,client_id,name,sku,barcode,description,technical_specs,dimensions,category,category_id,brand_id,unit,cost_price_cents,sale_price_cents,minimum_stock,active,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)",
        [
          publicId,
          clientId,
          input.name,
          input.sku,
          input.barcode,
          input.description,
          input.technicalSpecs ?? null,
          input.dimensions ?? null,
          input.category,
          input.categoryId,
          input.brandId,
          input.unit,
          input.costPriceCents,
          input.salePriceCents,
          input.minimumStock,
          userId,
        ]
      );
      await connection.execute(
        "INSERT INTO erp_stock_balances (client_id,product_id,quantity,version) VALUES (?,?,0,0)",
        [clientId, result.insertId]
      );
      return this.findProduct(clientId, publicId, connection);
    }

    const conn = await this.database().getConnection();
    try {
      await conn.beginTransaction();
      const [result] = await conn.execute<ResultSetHeader>(
        "INSERT INTO erp_products (public_id,client_id,name,sku,barcode,description,technical_specs,dimensions,category,category_id,brand_id,unit,cost_price_cents,sale_price_cents,minimum_stock,active,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)",
        [
          publicId,
          clientId,
          input.name,
          input.sku,
          input.barcode,
          input.description,
          input.technicalSpecs ?? null,
          input.dimensions ?? null,
          input.category,
          input.categoryId,
          input.brandId,
          input.unit,
          input.costPriceCents,
          input.salePriceCents,
          input.minimumStock,
          userId,
        ]
      );
      await conn.execute(
        "INSERT INTO erp_stock_balances (client_id,product_id,quantity,version) VALUES (?,?,0,0)",
        [clientId, result.insertId]
      );
      await conn.commit();
      return this.findProduct(clientId, publicId);
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }

  async updateProduct(
    clientId: string,
    publicId: string,
    userId: string,
    input: {
      name: string;
      sku: string;
      barcode: string | null;
      description: string | null;
      technicalSpecs?: string | null;
      dimensions?: string | null;
      category: string | null;
      categoryId: number | null;
      brandId: number | null;
      unit: string;
      costPriceCents: number;
      salePriceCents: number;
      minimumStock: string;
    },
    connection: Pool | PoolConnection = this.database()
  ) {
    const [result] = await connection.execute<ResultSetHeader>(
      "UPDATE erp_products SET name=?,sku=?,barcode=?,description=?,technical_specs=?,dimensions=?,category=?,category_id=?,brand_id=?,unit=?,cost_price_cents=?,sale_price_cents=?,minimum_stock=?,updated_by=? WHERE client_id=? AND public_id=? AND active <> -1",
      [
        input.name,
        input.sku,
        input.barcode,
        input.description,
        input.technicalSpecs ?? null,
        input.dimensions ?? null,
        input.category,
        input.categoryId,
        input.brandId,
        input.unit,
        input.costPriceCents,
        input.salePriceCents,
        input.minimumStock,
        userId,
        clientId,
        publicId,
      ]
    );
    return result.affectedRows > 0 ? this.findProduct(clientId, publicId, connection) : null;
  }

  async setProductActive(
    clientId: string,
    publicId: string,
    userId: string,
    active: boolean,
    connection: Pool | PoolConnection = this.database()
  ) {
    const [result] = await connection.execute<ResultSetHeader>(
      "UPDATE erp_products SET active=?,updated_by=? WHERE client_id=? AND public_id=? AND active <> -1",
      [active ? 1 : 0, userId, clientId, publicId]
    );
    return result.affectedRows > 0;
  }

  async purgeProduct(clientId: string, publicId: string, userId: string, connection: PoolConnection): Promise<boolean> {
    const [result] = await connection.execute<ResultSetHeader>(
      "UPDATE erp_products SET active=-1,updated_at=NOW(),updated_by=? WHERE client_id=? AND public_id=? AND active <> -1",
      [userId, clientId, publicId]
    );
    return result.affectedRows > 0;
  }

  async checkProductDependencies(clientId: string, publicId: string) {
    const product = await this.findProduct(clientId, publicId);
    if (!product) return null;

    let salesCount = 0;
    try {
      const [rows] = await this.database().execute<RowDataPacket[]>(
        `SELECT COUNT(*) total FROM erp_sale_order_items i
         INNER JOIN erp_sale_orders o ON o.id=i.sale_order_id
         WHERE o.client_id=? AND i.product_id=?`,
        [clientId, product.id]
      );
      salesCount += Number(rows[0]?.total ?? 0);
    } catch {
      // ignore table if missing
    }

    try {
      const [purchaseRows] = await this.database().execute<RowDataPacket[]>(
        `SELECT COUNT(*) total FROM erp_purchase_order_items poi
         INNER JOIN erp_purchase_orders po ON po.id=poi.purchase_order_id
         WHERE po.client_id=? AND poi.product_id=?`,
        [clientId, product.id]
      );
      salesCount += Number(purchaseRows[0]?.total ?? 0);
    } catch {
      // ignore table if missing
    }

    let stockCount = 0;
    try {
      const [stockRows] = await this.database().execute<RowDataPacket[]>(
        `SELECT COALESCE(SUM(quantity), 0) total FROM erp_stock_balances
         WHERE client_id=? AND product_id=?`,
        [clientId, product.id]
      );
      stockCount = Math.max(0, Math.round(Number(stockRows[0]?.total ?? 0)));
    } catch {
      // ignore
    }

    const hasDependencies = salesCount > 0 || stockCount > 0;
    return {
      hasDependencies,
      salesCount,
      stockCount,
    };
  }

  async listMovements(clientId: string, filters: { productPublicId?: string; type?: string; search: string; from?: string; to?: string; page: number; pageSize: number }) {
    const limit = Math.max(1, Math.min(100, Math.trunc(filters.pageSize)));
    const offset = Math.max(0, (Math.max(1, Math.trunc(filters.page)) - 1) * limit);
    const conditions = ["m.client_id=?"]; const values: Array<string | number> = [clientId];
    if (filters.productPublicId) { conditions.push("p.public_id=?"); values.push(filters.productPublicId); }
    if (filters.search) { conditions.push("(p.name LIKE ? OR p.sku LIKE ?)"); const value = `%${filters.search}%`; values.push(value, value); }
    if (filters.type) { conditions.push("m.type=?"); values.push(filters.type); }
    if (filters.from) { conditions.push("m.created_at>=?"); values.push(filters.from); }
    if (filters.to) { conditions.push("m.created_at<=?"); values.push(filters.to); }
    const where = conditions.join(" AND ");
    const [countRows] = await this.database().execute<RowDataPacket[]>(`SELECT COUNT(*) total FROM erp_stock_movements m INNER JOIN erp_products p ON p.id=m.product_id AND p.client_id=m.client_id WHERE ${where}`, values);
    const [rows] = await this.database().execute<MovementRow[]>(`SELECT m.*,p.public_id product_public_id,p.name product_name,p.sku,p.unit,ii.public_id inventory_item_public_id,ii.kind inventory_item_kind,u.name responsible_name,EXISTS(SELECT 1 FROM erp_stock_movements reversal WHERE reversal.client_id=m.client_id AND reversal.reversal_of=m.id) reversed,(SELECT reversal.public_id FROM erp_stock_movements reversal WHERE reversal.client_id=m.client_id AND reversal.reversal_of=m.id LIMIT 1) reversal_public_id FROM erp_stock_movements m INNER JOIN erp_products p ON p.id=m.product_id AND p.client_id=m.client_id LEFT JOIN erp_inventory_items ii ON ii.client_id=m.client_id AND ii.id=m.inventory_item_id LEFT JOIN megadesk_domain_client_users u ON u.client_id=m.client_id AND u.user_id=m.created_by WHERE ${where} ORDER BY m.created_at DESC,m.id DESC LIMIT ${limit} OFFSET ${offset}`, values);
    return { items: rows, total: Number(countRows[0]?.total ?? 0) };
  }

  async summary(clientId: string) {
    const [metrics] = await this.database().execute<RowDataPacket[]>("SELECT SUM(p.active=1) activeProducts,SUM(p.active=0) inactiveProducts,SUM(COALESCE(b.quantity,0)=0) emptyProducts,SUM(COALESCE(b.quantity,0)>0 AND COALESCE(b.quantity,0)<=p.minimum_stock) lowProducts,COALESCE(SUM(COALESCE(b.quantity,0)),0) totalQuantity,COALESCE(SUM(ROUND(COALESCE(b.quantity,0)*p.cost_price_cents)),0) costValueCents,COALESCE(SUM(ROUND(COALESCE(b.quantity,0)*p.sale_price_cents)),0) saleValueCents FROM erp_products p LEFT JOIN erp_stock_balances b ON b.client_id=p.client_id AND b.product_id=p.id WHERE p.client_id=? AND p.active <> -1", [clientId]);
    const [variantMetrics] = await this.database().execute<RowDataPacket[]>("SELECT COUNT(*) totalVariants, COALESCE(SUM(v.active = 1), 0) activeVariants, COALESCE(SUM(v.active = 0), 0) inactiveVariants FROM erp_product_variants v INNER JOIN erp_products p ON p.client_id=v.client_id AND p.id=v.product_id WHERE v.client_id = ? AND p.active <> -1", [clientId]);
    let monthOrdersCount = 0;
    let monthRevenueCents = 0;
    try {
      const [sales] = await this.database().execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total_cents), 0) AS totalCents
         FROM erp_sale_orders
         WHERE client_id = ? AND commercial_status IN ('approved', 'converted', 'active', 'completed')
           AND commercial_date >= DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')`,
        [clientId]
      );
      monthOrdersCount = Number(sales[0]?.count ?? 0);
      monthRevenueCents = Number(sales[0]?.totalCents ?? 0);
    } catch {
      // Se a tabela erp_sale_orders ainda não tiver registros do mês
    }
    const critical = await this.listProducts(clientId, { search: "", active: true, stock: "low", sort: "stock", direction: "asc", page: 1, pageSize: 6 });
    const recent = await this.listMovements(clientId, { search: "", page: 1, pageSize: 6 });
    return {
      metrics: {
        ...(metrics[0] ?? {}),
        ...(variantMetrics[0] ?? {}),
        monthOrdersCount,
        monthRevenueCents,
      },
      critical: critical.items,
      recent: recent.items,
    };
  }

  getPool(): Pool { return this.database(); }
}
