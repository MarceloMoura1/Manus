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
    if (Number.isNaN(d.getTime())) return new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
    return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
  } catch {
    return "";
  }
}

function formatQty(raw: string | number): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return String(raw ?? "");
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

function formatPhoneBr(raw: string | null | undefined): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "—";
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return String(raw || "—");
}

function formatOrderCode(orderNumber: string): string {
  const cleaned = String(orderNumber || "").replace(/^#?(ORC-|O\s*-\s*)?/i, "").trim();
  return `#O - ${cleaned || orderNumber}`;
}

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
    for (let i = 0; i < rest.length; i += 14) {
      groups.push(rest.slice(i, i + 14));
    }
  }

  const totalPages = groups.length;
  const cityUf = [input.quote.customerCity?.trim(), input.quote.customerState?.trim()]
    .filter(Boolean)
    .join("/");

  const logoBlock = input.company.logoUrl
    ? `<img src="${escapeHtml(input.company.logoUrl)}" alt="JC Eventos" style="width:52px;height:52px;object-fit:contain;border-radius:10px;border:1.5px solid #CBD5E1;background:#0F1114;padding:3px;" />`
    : `<div style="width:54px;height:54px;border-radius:10px;border:1.5px solid #CBD5E1;background:#0D0F12;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;box-shadow:inset 0 0 0 1px rgba(148,163,184,0.25);flex-shrink:0;">
         <div style="flex:1;display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:900;font-size:17px;letter-spacing:0.06em;">JC</div>
         <div style="border-top:1px solid #94A3B8;background:#FFFFFF;color:#0D0F12;text-align:center;font-weight:800;font-size:7px;letter-spacing:0.14em;padding:2px 0;">EVENTOS</div>
       </div>`;

  return groups.map((pageItems, idx) => {
    const pageNumber = idx + 1;
    const isFirstPage = pageNumber === 1;
    const isLastPage = pageNumber === totalPages;

    const headerHtml = isFirstPage
      ? `
      <div style="position:relative;overflow:hidden;border-radius:12px;background:linear-gradient(135deg,#141619 0%,#23272E 100%);border:1px solid #94A3B8;padding:18px 20px;color:#F8FAFC;margin-bottom:14px;">
        <div style="position:absolute;top:-20px;right:155px;width:2px;height:180px;background:rgba(203,213,225,0.14);transform:skewX(-18deg);"></div>
        <div style="position:absolute;top:-20px;right:144px;width:6px;height:180px;background:rgba(148,163,184,0.12);transform:skewX(-18deg);"></div>
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;position:relative;z-index:1;">
          <div style="display:flex;align-items:center;gap:14px;min-width:0;">
            ${logoBlock}
            <div style="min-width:0;">
              <div style="font-size:14.5px;font-weight:800;letter-spacing:0.01em;color:#FFFFFF;">${escapeHtml(brandTitle)}</div>
              <div style="font-size:10px;color:#E2E8F0;margin-top:3px;">Razão social: ${escapeHtml(legalName)}</div>
              <div style="font-size:10px;color:#CBD5E1;margin-top:1px;">CNPJ: ${escapeHtml(cnpj)}</div>
              <div style="font-size:9.5px;color:#94A3B8;margin-top:1px;">${escapeHtml(address)}</div>
            </div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="font-size:9.5px;font-weight:700;letter-spacing:0.14em;color:#CBD5E1;text-transform:uppercase;">ORÇAMENTO DE LOCAÇÃO</div>
            <div style="font-size:20px;font-weight:800;color:#FFFFFF;margin-top:4px;letter-spacing:0.02em;">${escapeHtml(formatOrderCode(input.quote.orderNumber))}</div>
            <div style="font-size:10px;color:#CBD5E1;margin-top:4px;">Emissão: ${escapeHtml(formatBrDate(input.quote.commercialDate))}</div>
          </div>
        </div>
      </div>`
      : `
      <div style="border-radius:10px;background:linear-gradient(135deg,#141619 0%,#23272E 100%);border:1px solid #94A3B8;padding:10px 16px;color:#F8FAFC;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;">
        <div style="font-size:12px;font-weight:700;color:#FFFFFF;">${escapeHtml(brandTitle)}</div>
        <div style="font-size:11px;font-weight:700;color:#CBD5E1;">ORÇAMENTO DE LOCAÇÃO ${escapeHtml(formatOrderCode(input.quote.orderNumber))} • Continuação</div>
      </div>`;

    const infoCardsHtml = isFirstPage
      ? `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px;">
        <div style="border:1px solid #CBD5E1;border-radius:12px;padding:12px 14px;background:#F8FAFC;">
          <div style="font-size:9.5px;font-weight:800;letter-spacing:0.1em;color:#334155;text-transform:uppercase;border-bottom:1px solid #E2E8F0;padding-bottom:6px;margin-bottom:8px;">DADOS DO CLIENTE</div>
          <div style="font-size:12px;font-weight:700;color:#0F172A;margin-bottom:4px;">${escapeHtml(input.quote.customerName)}</div>
          <div style="font-size:10.5px;color:#334155;margin-bottom:2px;"><strong>Telefone:</strong> ${escapeHtml(formatPhoneBr(input.quote.customerPhone))}</div>
          ${input.quote.customerCpfCnpj ? `<div style="font-size:10.5px;color:#334155;margin-bottom:2px;"><strong>CPF/CNPJ:</strong> ${escapeHtml(input.quote.customerCpfCnpj)}</div>` : ""}
          ${cityUf ? `<div style="font-size:10.5px;color:#334155;"><strong>Cidade/UF:</strong> ${escapeHtml(cityUf)}</div>` : ""}
        </div>
        <div style="border:1px solid #CBD5E1;border-radius:12px;padding:12px 14px;background:#F8FAFC;">
          <div style="font-size:9.5px;font-weight:800;letter-spacing:0.1em;color:#334155;text-transform:uppercase;border-bottom:1px solid #E2E8F0;padding-bottom:6px;margin-bottom:8px;">DADOS DA LOCAÇÃO</div>
          <div style="font-size:11px;color:#1E293B;margin-bottom:6px;">
            <span style="color:#475569;">Data Prevista para Locação:</span><br/>
            <strong style="font-size:12px;color:#0F172A;">${escapeHtml(formatBrDate(input.quote.rentalStartDate))}</strong>
          </div>
          <div style="font-size:11px;color:#1E293B;">
            <span style="color:#475569;">Data de Retirada:</span><br/>
            <strong style="font-size:12px;color:#0F172A;">${escapeHtml(formatBrDate(input.quote.rentalEndDate))}</strong>
          </div>
        </div>
      </div>`
      : "";

    const rowsHtml = pageItems
      .map((item, i) => {
        const bg = i % 2 === 1 ? "#F8FAFC" : "#FFFFFF";
        return `
          <tr style="background:${bg};border-bottom:1px solid #E2E8F0;">
            <td style="padding:8px 8px;text-align:center;font-weight:700;color:#0F172A;vertical-align:top;">${escapeHtml(formatQty(item.quantity))}</td>
            <td style="padding:8px 8px;font-weight:600;color:#0F172A;vertical-align:top;">${escapeHtml(item.productName)}</td>
            <td style="padding:8px 8px;color:#334155;vertical-align:top;">${escapeHtml(item.technicalSpecs?.trim() || "—")}</td>
            <td style="padding:8px 8px;text-align:center;color:#334155;vertical-align:top;">${escapeHtml(item.dimensions?.trim() || "—")}</td>
            <td style="padding:8px 10px;text-align:right;font-weight:700;color:#0F172A;white-space:nowrap;vertical-align:top;">${escapeHtml(money(item.lineTotalCents))}</td>
          </tr>`;
      })
      .join("");

    const footerBlockHtml = isLastPage
      ? `
      <div style="display:grid;grid-template-columns:1.25fr 0.9fr;gap:14px;margin-top:16px;align-items:stretch;">
        <div style="border:1px solid #CBD5E1;border-radius:12px;padding:12px 14px;background:#F8FAFC;display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <div style="font-size:9.5px;font-weight:800;letter-spacing:0.1em;color:#334155;text-transform:uppercase;border-bottom:1px solid #E2E8F0;padding-bottom:5px;margin-bottom:7px;">CONDIÇÕES COMERCIAIS</div>
            ${input.quote.paymentMethod ? `<div style="font-size:10.5px;color:#1E293B;margin-bottom:3px;"><strong>Forma de Pagamento:</strong> ${escapeHtml(input.quote.paymentMethod)}</div>` : ""}
            <div style="font-size:10.5px;color:#1E293B;margin-bottom:3px;"><strong>Condições de Pagamento:</strong> ${escapeHtml(input.quote.paymentTerms?.trim() || "A combinar")}</div>
            ${input.quote.notes ? `<div style="font-size:10px;color:#475569;margin-top:4px;"><strong>Observações:</strong> ${escapeHtml(input.quote.notes)}</div>` : ""}
          </div>
          <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:14px;margin-top:24px;padding-top:8px;">
            <div style="flex:1;border-top:1px solid #475569;padding-top:4px;text-align:center;font-size:9.5px;color:#334155;">Assinatura do Cliente</div>
            <div style="width:110px;border-top:1px solid #475569;padding-top:4px;text-align:center;font-size:9.5px;color:#334155;">Data: ___/___/_____</div>
          </div>
        </div>

        <div style="border:1px solid #CBD5E1;border-radius:12px;overflow:hidden;background:#F8FAFC;display:flex;flex-direction:column;justify-content:space-between;">
          <div style="padding:12px 14px;space-y:6px;">
            <div style="display:flex;justify-content:space-between;font-size:11px;color:#334155;margin-bottom:6px;">
              <span>Subtotal</span>
              <strong style="color:#0F172A;">${escapeHtml(money(input.quote.subtotalCents))}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:11px;color:#334155;margin-bottom:6px;">
              <span>Frete</span>
              <strong style="color:#0F172A;">${escapeHtml(money(input.quote.freightCents))}</strong>
            </div>
            ${
              input.quote.discountCents > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;color:#0F766E;margin-bottom:6px;">
                     <span>Desconto</span>
                     <strong>-${escapeHtml(money(input.quote.discountCents))}</strong>
                   </div>`
                : ""
            }
          </div>
          <div style="background:#181B20;color:#FFFFFF;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:11px;font-weight:700;letter-spacing:0.06em;color:#CBD5E1;">TOTAL GERAL:</span>
            <span style="font-size:16px;font-weight:800;color:#FFFFFF;">${escapeHtml(money(input.quote.totalCents))}</span>
          </div>
        </div>
      </div>`
      : "";

    return {
      pageNumber,
      html: `
      <div class="a4-page" style="width:210mm;min-height:297mm;padding:12mm 12mm 10mm;box-sizing:border-box;background:#FFFFFF;color:#0F172A;font-family:'Inter',Arial,sans-serif;display:flex;flex-direction:column;justify-content:space-between;page-break-after:always;">
        <div>
          ${headerHtml}
          ${infoCardsHtml}
          <div style="border:1px solid #CBD5E1;border-radius:12px;overflow:hidden;">
            <div style="background:#1E2229;color:#FFFFFF;padding:8px 12px;font-size:10px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;">DETALHAMENTO DOS EQUIPAMENTOS</div>
            <table style="width:100%;border-collapse:collapse;font-size:10.5px;">
              <thead>
                <tr style="background:#1E2229;color:#F8FAFC;border-top:1px solid rgba(203,213,225,0.2);">
                  <th style="padding:7px 8px;text-align:center;width:54px;font-size:9.5px;font-weight:700;letter-spacing:0.06em;">QTD</th>
                  <th style="padding:7px 8px;text-align:left;width:27%;font-size:9.5px;font-weight:700;letter-spacing:0.06em;">EQUIPAMENTO</th>
                  <th style="padding:7px 8px;text-align:left;font-size:9.5px;font-weight:700;letter-spacing:0.06em;">INFORMAÇÃO TÉCNICA</th>
                  <th style="padding:7px 8px;text-align:center;width:95px;font-size:9.5px;font-weight:700;letter-spacing:0.06em;">MEDIDAS</th>
                  <th style="padding:7px 10px;text-align:right;width:95px;font-size:9.5px;font-weight:700;letter-spacing:0.06em;">VALOR</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </div>
          ${footerBlockHtml}
        </div>
        <div style="border-top:1px solid #CBD5E1;padding-top:7px;margin-top:12px;display:flex;justify-content:space-between;align-items:center;font-size:9.5px;color:#64748B;">
          <span>${escapeHtml(city)}, ${escapeHtml(formatLongDate(input.quote.commercialDate))} • Documento emitido via MegaDesk</span>
          <span>Página ${pageNumber} de ${totalPages}</span>
        </div>
      </div>`,
    };
  });
}

