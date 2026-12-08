import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspace = readFileSync(resolve(process.cwd(), "client/src/pages/erp/ERPWorkspace.tsx"), "utf8");
const formDialog = readFileSync(resolve(process.cwd(), "client/src/pages/erp/ProductFormDialog.tsx"), "utf8");
const detailPanel = readFileSync(resolve(process.cwd(), "client/src/pages/erp/ProductDetailPanel.tsx"), "utf8");

describe("Produtos: contratos visuais e tema Claro/Escuro do workspace", () => {
  it("mantém cabeçalho executivo, seletor de visualização, 4 KPIs e paginação com suporte completo a claro e escuro", () => {
    const productsSection = workspace.slice(workspace.indexOf("function Products()"));

    expect(workspace).not.toContain("deepNavySurfaceStyle");
    expect(productsSection).toContain("Catálogo de Produtos");
    expect(productsSection).toContain('data-testid="view-mode-table"');
    expect(productsSection).toContain('data-testid="view-mode-cards"');
    expect(productsSection).toContain("Total Cadastrado");
    expect(productsSection).toContain("Em Estoque");
    expect(productsSection).toContain("Estoque Baixo / Zerado");
    expect(productsSection).toContain("Valor Potencial em Estoque");
    expect(workspace).toContain('data-testid="products-glow-pagination"');
    expect(workspace).toContain("rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800 px-3 py-3 text-xs text-slate-200 shadow-[0_18px_34px_-24px_rgba(15,23,42,0.9)] sm:px-4");
    expect(workspace).toContain("h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500");
  });

  it("garante contraste Claro/Escuro na tabela desktop e na vitrine em grade sem texto preso em branco", () => {
    const catalogStart = workspace.indexOf("/* 5. Catálogo Visual (Vitrine em Grade) */");
    const tableStart = workspace.indexOf("/* 4. Visualização em Lista (Tabela Premium) */");
    const mobileStart = workspace.indexOf("{/* Cards Mobile Responsivos */}");
    const catalog = workspace.slice(catalogStart, tableStart);
    const table = workspace.slice(tableStart, mobileStart);

    expect(catalogStart).toBeGreaterThanOrEqual(0);
    expect(tableStart).toBeGreaterThan(catalogStart);
    expect(catalog).toContain('data-testid="catalog-visual-grid"');
    expect(catalog).toContain("grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4");
    expect(catalog).toContain("h-44 w-full overflow-hidden");
    expect(catalog).toContain("text-slate-900 transition-colors group-hover:text-blue-600 dark:text-slate-100");
    expect(catalog).not.toContain("bg-[#070d19]");

    expect(table).toContain("min-w-[320px] align-middle px-4 py-3.5");
    expect(table).toContain("text-slate-900 transition-colors group-hover/row:text-blue-600 dark:text-slate-100");
    expect(table).toContain("bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300");
    expect(table).not.toContain("!bg-[#060d1a]");
  });

  it("mantém ProductFormDialog e ProductDetailPanel com superfícies adaptáveis a claro e escuro e delega rolagem do ERP ao main", () => {
    expect(formDialog).toContain("bg-white p-0 text-slate-900 shadow-2xl sm:!max-w-3xl dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100");
    expect(formDialog).not.toContain("bg-[#070d19]");
    expect(detailPanel).toContain("bg-white p-5 text-slate-900 shadow-xs dark:border-slate-800 dark:bg-[#0B1120] dark:text-slate-100");
    expect(detailPanel).toContain("bg-slate-50 font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300");

    const root = workspace.match(/return <div className="([^"]+)" data-testid="erp-workspace"/);
    expect(root?.[1]).toContain("w-full min-h-full bg-background text-foreground flex flex-col");
    expect(root?.[1]).not.toMatch(/(?:^|\s)(?:h-screen|max-h-screen|overflow-y-auto)(?:\s|$)/);
  });
});
