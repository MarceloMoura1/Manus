import { RENTAL_EVENTS_DEFAULT_FISCAL } from "../../../../shared/rental-events";

export type RentalQuoteHtmlInput = {
  company: {
    brandTitle?: string | null;
    legalName?: string | null;
    cnpj?: string | null;
    address?: string | null;
    city?: string | null;
    logoUrl?: string | null;
  };
  quote: {
    orderNumber: string;
    commercialDate: string;
    customerName: string;
    customerPhone?: string | null;
    customerCpfCnpj?: string | null;
    customerCity?: string | null;
    customerState?: string | null;
    customerCep?: string | null;
    customerAddress?: string | null;
    rentalStartDate?: string | null;
    rentalEndDate?: string | null;
    paymentMethod?: string | null;
    paymentTerms?: string | null;
    notes?: string | null;
    items: Array<{
      productName: string;
      technicalSpecs?: string | null;
      dimensions?: string | null;
      quantity: string;
      lineTotalCents: number;
    }>;
    subtotalCents: number;
    discountCents: number;
    freightCents: number;
    totalCents: number;
  };
};

function escapeHtml(str: unknown): string {
  if (typeof str !== "string") return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function money(cents: number): string {
  const safe = Number.isSafeInteger(cents) ? cents : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const intPart = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}R$ ${intPart},${String(abs % 100).padStart(2, "0")}`;
}

function formatBrDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "A definir";
  try {
    const raw = String(dateStr).trim();
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
    const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00` : raw);
    if (Number.isNaN(d.getTime())) return raw;
    return d.toLocaleDateString("pt-BR");
  } catch {
    return String(dateStr);
  }
}

function formatLongDate(dateStr: string | null | undefined): string {
  try {
    const raw = String(dateStr || "").trim();
    const d = raw ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00` : raw) : new Date();
    if (Number.isNaN(d.getTime())) {
      return new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
    }
    return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
  } catch {
    return "";
  }
}

function formatQty(raw: string | number): string {
  const n = Number(String(raw ?? "").replace(",", "."));
  if (!Number.isFinite(n)) return String(raw ?? "01");
  if (Number.isInteger(n) && n >= 0 && n < 10) {
    return String(n).padStart(2, "0");
  }
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

function formatPhoneBr(raw: string | null | undefined): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "—";
  const digits = trimmed.replace(/\D/g, "");
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return trimmed;
}

function formatOrderCode(orderNumber: string): string {
  const cleaned = String(orderNumber || "").replace(/^#?(ORC-|O\s*-\s*)?/i, "").trim();
  return `#O - ${cleaned || orderNumber}`;
}

const TAG_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" style="flex-shrink:0;" aria-hidden="true"><path d="M3 4.5C3 3.67 3.67 3 4.5 3H11.2C11.6 3 11.98 3.16 12.26 3.44L20.56 11.74C21.15 12.33 21.15 13.28 20.56 13.86L13.86 20.56C13.28 21.15 12.33 21.15 11.74 20.56L3.44 12.26C3.16 11.98 3 11.6 3 11.2V4.5Z" fill="#2D3748"/><circle cx="7.8" cy="7.8" r="1.7" fill="#FFFFFF"/></svg>`;

export function renderRentalEventsQuotePages(
  input: RentalQuoteHtmlInput
): Array<{ pageNumber: number; html: string }> {
  const brandTitle = input.company.brandTitle?.trim() || RENTAL_EVENTS_DEFAULT_FISCAL.brandTitle;
  const legalName = input.company.legalName?.trim() || RENTAL_EVENTS_DEFAULT_FISCAL.legalName;
  const cnpj = input.company.cnpj?.trim() || RENTAL_EVENTS_DEFAULT_FISCAL.cnpj;
  const address = input.company.address?.trim() || RENTAL_EVENTS_DEFAULT_FISCAL.address;
  const city = input.company.city?.trim() || RENTAL_EVENTS_DEFAULT_FISCAL.city;

  const items = input.quote.items || [];
  const groups: Array<typeof items> = [];
  if (items.length <= 9) {
    groups.push(items);
  } else {
    groups.push(items.slice(0, 9));
    const rest = items.slice(9);
    for (let i = 0; i < rest.length; i += 12) {
      groups.push(rest.slice(i, i + 12));
    }
  }

  const totalPages = groups.length;
  const cityUf = [input.quote.customerCity?.trim(), input.quote.customerState?.trim()]
    .filter(Boolean)
    .join("/");

  const logoBlock = input.company.logoUrl
    ? `<img src="${escapeHtml(input.company.logoUrl)}" alt="JC Eventos" style="width:72px;height:72px;object-fit:contain;border-radius:6px;border:1.5px solid #D1D5DB;background:#111315;padding:3px;box-sizing:border-box;display:block;" />`
    : `<div style="width:72px;height:72px;border-radius:6px;border:1.5px solid #D1D5DB;background:#111315;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;box-sizing:border-box;padding:0 3px 3px 3px;">
         <div style="flex:1;display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:900;font-size:32px;letter-spacing:0.02em;line-height:1;padding-top:2px;">JC</div>
         <div style="height:20px;border-top:1px solid #9CA3AF;border-radius:2px;background:#FFFFFF;color:#111315;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:9.5px;letter-spacing:0.08em;line-height:1;box-sizing:border-box;">EVENTOS</div>
       </div>`;

  return groups.map((pageItems, idx) => {
    const pageNumber = idx + 1;
    const isFirstPage = pageNumber === 1;
    const isLastPage = pageNumber === totalPages;
    const denseRows = pageItems.length >= 7;

    const headerHtml = isFirstPage
      ? `
      <div style="position:relative;width:100%;background:linear-gradient(125deg,#181A1F 0%,#20232A 54%,#2B2E35 100%);color:#FFFFFF;overflow:hidden;box-sizing:border-box;">
        <svg viewBox="0 0 794 214" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;" aria-hidden="true">
          <polygon points="355,0 545,0 446,102" fill="#22252B"/>
          <polygon points="446,102 545,0 794,0 794,214 422,214" fill="#252830" opacity="0.72"/>
          <polygon points="512,214 794,214 794,70" fill="#2F333C" opacity="0.55"/>
          <line x1="540" y1="0" x2="434" y2="108" stroke="#CBD5E1" stroke-width="2" opacity="0.72"/>
          <line x1="468" y1="154" x2="412" y2="214" stroke="#CBD5E1" stroke-width="2" opacity="0.72"/>
          <rect x="10" y="10" width="774" height="194" fill="none" stroke="#9CA3AF" stroke-width="1"/>
        </svg>
        <div style="position:relative;z-index:1;display:flex;justify-content:space-between;align-items:center;padding:24px 40px 22px 40px;min-height:214px;box-sizing:border-box;gap:24px;">
          <div style="display:flex;flex-direction:column;align-items:flex-start;min-width:0;">
            ${logoBlock}
            <div style="margin-top:10px;">
              <div style="font-size:13.5px;font-weight:700;color:#FFFFFF;line-height:1.35;">${escapeHtml(brandTitle)}</div>
              <div style="font-size:11px;color:#E5E7EB;line-height:1.45;margin-top:2px;">Razão social: ${escapeHtml(legalName)}</div>
              <div style="font-size:11px;color:#E5E7EB;line-height:1.45;">CNPJ: ${escapeHtml(cnpj)}</div>
              <div style="font-size:11px;color:#E5E7EB;line-height:1.45;">${escapeHtml(address)}</div>
            </div>
          </div>
          <div style="text-align:right;flex-shrink:0;padding-bottom:14px;">
            <div style="font-size:15.5px;font-weight:700;letter-spacing:0.5px;color:#B8C0CC;text-transform:uppercase;">ORÇAMENTO DE LOCAÇÃO</div>
            <div style="font-size:32px;font-weight:800;color:#FFFFFF;line-height:1.15;margin-top:6px;">${escapeHtml(formatOrderCode(input.quote.orderNumber))}</div>
            <div style="font-size:12.5px;color:#E5E7EB;margin-top:8px;">Emissão: ${escapeHtml(formatBrDate(input.quote.commercialDate))}</div>
          </div>
        </div>
      </div>
      <div style="height:6px;width:100%;background:linear-gradient(180deg,#949BA4 0%,#CFD5DC 45%,#FFFFFF 100%);"></div>`
      : `
      <div style="position:relative;width:100%;background:linear-gradient(125deg,#181A1F 0%,#2B2E35 100%);color:#FFFFFF;padding:16px 40px;box-sizing:border-box;display:flex;justify-content:space-between;align-items:center;">
        <div style="position:absolute;inset:7px 10px;border:1px solid #9CA3AF;pointer-events:none;"></div>
        <div style="position:relative;z-index:1;font-size:13px;font-weight:700;color:#FFFFFF;">${escapeHtml(brandTitle)}</div>
        <div style="position:relative;z-index:1;font-size:12px;font-weight:700;color:#CBD5E1;letter-spacing:0.4px;">ORÇAMENTO DE LOCAÇÃO ${escapeHtml(formatOrderCode(input.quote.orderNumber))} • Continuação</div>
      </div>
      <div style="height:4px;width:100%;background:linear-gradient(180deg,#949BA4 0%,#FFFFFF 100%);"></div>`;

    const infoCardsHtml = isFirstPage
      ? `
      <div style="display:flex;justify-content:space-between;align-items:stretch;gap:3%;margin-bottom:24px;">
        <div style="width:48.5%;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:10px;padding:14px 16px;box-sizing:border-box;">
          <div style="display:flex;align-items:center;gap:8px;border-bottom:1px solid #E2E8F0;padding-bottom:8px;margin-bottom:10px;">
            ${TAG_ICON_SVG}
            <span style="font-size:14px;font-weight:700;color:#1E293B;letter-spacing:0.02em;text-transform:uppercase;">DADOS DO CLIENTE</span>
          </div>
          <div style="font-size:13px;font-weight:700;color:#0F172A;margin-bottom:4px;">${escapeHtml(input.quote.customerName)}</div>
          <div style="font-size:12px;color:#1E293B;line-height:1.55;">Telefone: ${escapeHtml(formatPhoneBr(input.quote.customerPhone))}</div>
          ${input.quote.customerCpfCnpj?.trim() ? `<div style="font-size:12px;color:#1E293B;line-height:1.55;">CPF/CNPJ: ${escapeHtml(input.quote.customerCpfCnpj.trim())}</div>` : ""}
          ${input.quote.customerAddress?.trim() ? `<div style="font-size:12px;color:#1E293B;line-height:1.55;">Endereço: ${escapeHtml(input.quote.customerAddress.trim())}</div>` : ""}
          ${
            cityUf || input.quote.customerCep?.trim()
              ? `<div style="font-size:12px;color:#1E293B;line-height:1.55;">${escapeHtml(
                  [
                    cityUf ? `Cidade/UF: ${cityUf}` : "",
                    input.quote.customerCep?.trim() ? `CEP: ${input.quote.customerCep.trim()}` : "",
                  ]
                    .filter(Boolean)
                    .join(" • ")
                )}</div>`
              : ""
          }
        </div>
        <div style="width:48.5%;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:10px;padding:14px 16px;box-sizing:border-box;">
          <div style="display:flex;align-items:center;gap:8px;border-bottom:1px solid #E2E8F0;padding-bottom:8px;margin-bottom:10px;">
            ${TAG_ICON_SVG}
            <span style="font-size:14px;font-weight:700;color:#1E293B;letter-spacing:0.02em;text-transform:uppercase;">DADOS DA LOCAÇÃO</span>
          </div>
          <div style="font-size:12px;color:#1E293B;line-height:1.7;">Data Prevista para Locação: ${escapeHtml(formatBrDate(input.quote.rentalStartDate))}</div>
          <div style="font-size:12px;color:#1E293B;line-height:1.7;">Data de Retirada: ${escapeHtml(formatBrDate(input.quote.rentalEndDate))}</div>
        </div>
      </div>`
      : "";

    const cellPad = denseRows ? "7px 8px" : "10px 8px";
    const rowFontSize = denseRows ? "11.5px" : "12.5px";

    const rowsHtml = pageItems
      .map((item, i) => {
        const bg = i % 2 === 1 ? "#F4F6F9" : "#FFFFFF";
        return `
          <tr style="background:${bg};border-bottom:1px solid #CBD5E1;">
            <td style="padding:${cellPad};text-align:center;color:#1E293B;vertical-align:middle;border-right:1px solid #CBD5E1;font-size:${rowFontSize};">${escapeHtml(formatQty(item.quantity))}</td>
            <td style="padding:${cellPad};text-align:left;color:#0F172A;vertical-align:middle;border-right:1px solid #CBD5E1;font-size:${rowFontSize};">${escapeHtml(item.productName)}</td>
            <td style="padding:${cellPad};text-align:left;color:#1E293B;vertical-align:middle;border-right:1px solid #CBD5E1;font-size:${rowFontSize};line-height:1.38;">${escapeHtml(item.technicalSpecs?.trim() || "—")}</td>
            <td style="padding:${cellPad};text-align:center;color:#1E293B;vertical-align:middle;border-right:1px solid #CBD5E1;font-size:${rowFontSize};">${escapeHtml(item.dimensions?.trim() || "—")}</td>
            <td style="padding:${cellPad};text-align:right;color:#0F172A;white-space:nowrap;vertical-align:middle;font-size:${rowFontSize};">${escapeHtml(money(item.lineTotalCents))}</td>
          </tr>`;
      })
      .join("");

    const hasTermsLine = Boolean(input.quote.paymentTerms?.trim()) || !input.quote.paymentMethod?.trim();
    const footerBlockHtml = isLastPage
      ? `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:3%;margin-top:auto;padding-top:24px;margin-bottom:18px;page-break-inside:avoid;break-inside:avoid;">
        <div style="width:48.5%;box-sizing:border-box;">
          <div style="background:#F8FAFC;border:1px solid #CBD5E1;border-radius:10px;padding:14px 16px;box-sizing:border-box;">
            <div style="font-size:14px;font-weight:700;color:#1E293B;letter-spacing:0.02em;text-transform:uppercase;border-bottom:1px solid #E2E8F0;padding-bottom:8px;margin-bottom:10px;">CONDIÇÕES COMERCIAIS</div>
            ${input.quote.paymentMethod?.trim() ? `<div style="font-size:12px;color:#1E293B;line-height:1.6;">Forma de Pagamento: ${escapeHtml(input.quote.paymentMethod.trim())}</div>` : ""}
            ${hasTermsLine ? `<div style="font-size:12px;color:#1E293B;line-height:1.6;">Condições: ${escapeHtml(input.quote.paymentTerms?.trim() || "A combinar")}</div>` : ""}
            ${input.quote.notes?.trim() ? `<div style="font-size:11.5px;color:#334155;line-height:1.5;margin-top:4px;">Observações: ${escapeHtml(input.quote.notes.trim())}</div>` : ""}
          </div>
          <div style="margin-top:24px;">
            <div style="width:220px;border-top:1.5px dashed #334155;margin-bottom:6px;"></div>
            <div style="font-size:12px;color:#1E293B;line-height:1.4;">Assinatura do Cliente</div>
            <div style="font-size:12px;color:#1E293B;margin-top:12px;line-height:1.4;">Data: ____/____/______</div>
          </div>
        </div>

        <div style="width:48.5%;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:10px;overflow:hidden;box-sizing:border-box;">
          <div style="padding:12px 16px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #E2E8F0;font-size:13px;font-weight:700;color:#0F172A;">
            <span>Subtotal:</span>
            <span>${escapeHtml(money(input.quote.subtotalCents))}</span>
          </div>
          <div style="padding:12px 16px;display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:700;color:#0F172A;">
            <span>Frete:</span>
            <span>${escapeHtml(money(input.quote.freightCents))}</span>
          </div>
          ${
            input.quote.discountCents > 0
              ? `<div style="padding:11px 16px;display:flex;justify-content:space-between;align-items:center;border-top:1px solid #E2E8F0;font-size:12.5px;font-weight:700;color:#0F766E;">
                   <span>Desconto:</span>
                   <span>- ${escapeHtml(money(input.quote.discountCents))}</span>
                 </div>`
              : ""
          }
          <div style="background:linear-gradient(125deg,#181A1F 0%,#2B2E35 100%);color:#FFFFFF;padding:13px 16px;display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:14.5px;font-weight:800;letter-spacing:0.02em;color:#FFFFFF;">TOTAL GERAL:</span>
            <span style="font-size:17px;font-weight:800;color:#FFFFFF;">${escapeHtml(money(input.quote.totalCents))}</span>
          </div>
        </div>
      </div>`
      : "";

    return {
      pageNumber,
      html: `
      <div class="a4-page" style="width:210mm;min-height:297mm;padding:0;box-sizing:border-box;background:#FFFFFF;color:#0F172A;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;display:flex;flex-direction:column;justify-content:space-between;page-break-after:always;">
        <div style="flex:1;display:flex;flex-direction:column;">
          ${headerHtml}
          <div style="flex:1;display:flex;flex-direction:column;padding:${isFirstPage ? "22px" : "20px"} 40px 0 40px;box-sizing:border-box;">
            ${infoCardsHtml}
            <div style="font-size:15px;font-weight:700;color:#1E293B;letter-spacing:0.02em;text-transform:uppercase;padding-bottom:7px;border-bottom:1px solid #CBD5E1;margin-bottom:12px;">DETALHAMENTO DOS EQUIPAMENTOS</div>
            <table style="width:100%;border-collapse:collapse;border:1px solid #CBD5E1;table-layout:fixed;">
              <thead>
                <tr style="background:#1C1F24;color:#FFFFFF;">
                  <th style="width:8%;padding:9px 6px;text-align:center;font-size:11.5px;font-weight:700;letter-spacing:0.03em;border-right:1px solid #64748B;">QTD</th>
                  <th style="width:20%;padding:9px 8px;text-align:left;font-size:11.5px;font-weight:700;letter-spacing:0.03em;border-right:1px solid #64748B;">EQUIPAMENTO</th>
                  <th style="width:38%;padding:9px 8px;text-align:left;font-size:11.5px;font-weight:700;letter-spacing:0.03em;border-right:1px solid #64748B;">INFORMAÇÃO TÉCNICA</th>
                  <th style="width:18%;padding:9px 8px;text-align:center;font-size:11.5px;font-weight:700;letter-spacing:0.03em;border-right:1px solid #64748B;">MEDIDAS</th>
                  <th style="width:16%;padding:9px 8px;text-align:right;font-size:11.5px;font-weight:700;letter-spacing:0.03em;">VALOR</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
            ${footerBlockHtml}
          </div>
        </div>
        <div style="padding:0 40px 20px 40px;box-sizing:border-box;">
          <div style="position:relative;border-top:1px solid #E2E8F0;padding-top:12px;text-align:center;font-size:11.5px;color:#334155;">
            <span>${escapeHtml(city)}, ${escapeHtml(formatLongDate(input.quote.commercialDate))}</span>
            ${totalPages > 1 ? `<span style="position:absolute;right:0;top:12px;font-size:11px;color:#64748B;">Página ${pageNumber} de ${totalPages}</span>` : ""}
          </div>
        </div>
      </div>`,
    };
  });
}
