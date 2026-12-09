import {
  isRentalEventsQuoteEnabled,
  RENTAL_EVENTS_DEFAULT_FISCAL,
} from "../../../../shared/rental-events";
import {
  A4,
  QUOTE_GEOMETRY,
  QUOTE_COLUMNS,
  HEADER_BARS,
  HEADER_BAR_SLANT_MM,
  wrapDescription,
  rowHeightMm,
  itemKindLabel,
  formatQuantity,
  paginateQuoteRows,
  totalsTopMm,
  type QuotePage,
} from "./quote-layout";

const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const PAGE_MARGIN = 44;
const ITEMS_PER_PAGE = 13;

export type QuotePdfCompany = {
  name: string | null | undefined;
  email?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  address?: string | null;
};

export type QuotePdfItem = {
  description: string;
  sku: string;
  technicalSpecs?: string | null;
  dimensions?: string | null;
  quantity: string;
  unit: string;
  unitPriceCents: number;
  discountCents: number;
  lineTotalCents: number;
};

export type QuotePdfInput = {
  clientId?: string | null;
  company: QuotePdfCompany;
  template?: {
    name?: string | null;
    niche?: "automotive" | "services" | "general" | "locacao_eventos" | string | null;
    layoutConfig?: Record<string, unknown> | null;
    backgroundBytes?: Buffer | null;
    hasBackground?: boolean;
  } | null;
  quote: {
    number: string;
    issuedOn: string;
    customerName: string;
    customerPhone?: string | null;
    customerCpfCnpj?: string | null;
    customerCity?: string | null;
    customerState?: string | null;
    customerCep?: string | null;
    customerAddress?: string | null;
    customerAddressNumber?: string | null;
    commercialStatus: string;
    paymentMethod?: string | null;
    paymentTerms?: string | null;
    notes?: string | null;
    rentalStartDate?: string | null;
    rentalEndDate?: string | null;
    documentCustomName?: string | null;
    serviceMetadata?: {
      brandModel?: string | null;
      plate?: string | null;
      year?: string | null;
      color?: string | null;
      km?: string | null;
      entryDate?: string | null;
      exitDate?: string | null;
    } | null;
    items: QuotePdfItem[];
    subtotalCents: number;
    discountCents: number;
    freightCents: number;
    chargesCents: number;
    totalCents: number;
  };
};

function normalizeText(value: unknown, fallback = "—", limit = 160): string {
  if (typeof value !== "string") return fallback;
  const normalized = value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return fallback;
  return normalized.normalize("NFC").slice(0, limit);
}

const WIN_ANSI_EXTENDED: Record<string, string> = {
  "\u20AC": "\x80", // €
  "\u201A": "\x82", // ‚
  "\u0192": "\x83", // ƒ
  "\u201E": "\x84", // „
  "\u2026": "\x85", // …
  "\u2020": "\x86", // †
  "\u2021": "\x87", // ‡
  "\u02C6": "\x88", // ˆ
  "\u2030": "\x89", // ‰
  "\u0160": "\x8A", // Š
  "\u2039": "\x8B", // ‹
  "\u0152": "\x8C", // Œ
  "\u017D": "\x8E", // Ž
  "\u2018": "\x91", // ‘
  "\u2019": "\x92", // ’
  "\u201C": "\x93", // “
  "\u201D": "\x94", // ”
  "\u2022": "\x95", // •
  "\u2013": "\x96", // –
  "\u2014": "\x97", // —
  "\u02DC": "\x98", // ˜
  "\u2122": "\x99", // ™
  "\u0161": "\x9A", // š
  "\u203A": "\x9B", // ›
  "\u0153": "\x9C", // œ
  "\u017E": "\x9E", // ž
  "\u0178": "\x9F", // Ÿ
  "\u00A0": " ",    // NBSP
};

function pdfText(value: string): string {
  // Normalize to NFC and encode all Portuguese accents + WinAnsi symbols (•, —, –)
  // without ever emitting stray '?' placeholders.
  const nfc = value.normalize("NFC");
  let winAnsi = "";
  for (const ch of nfc) {
    const mapped = WIN_ANSI_EXTENDED[ch];
    if (mapped !== undefined) {
      winAnsi += mapped;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) {
      winAnsi += " ";
    } else if (code <= 0xff) {
      winAnsi += ch;
    }
  }
  return winAnsi.replace(/([\\()])/g, "\\$1");
}

function money(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error("QUOTE_PDF_INVALID_MONEY");
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  const integer = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}R$ ${integer},${String(absolute % 100).padStart(2, "0")}`;
}

function splitText(value: string, max = 58): string[] {
  const words = normalizeText(value, "", 500).split(" ").filter(Boolean);
  if (!words.length) return ["—"];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (word.length > max) {
      if (current) lines.push(current);
      for (let offset = 0; offset < word.length; offset += max) lines.push(word.slice(offset, offset + max));
      current = "";
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > max) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function text(
  x: number,
  y: number,
  size: number,
  value: string,
  color = "0.10 0.15 0.23",
  bold = false
): string {
  const font = bold ? "/F2" : "/F1";
  return `BT ${font} ${size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${pdfText(value)}) Tj ET`;
}

function fillRect(x: number, y: number, width: number, height: number, color: string): string {
  return `${color} rg ${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f`;
}

function strokeLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color = "0.86 0.89 0.93",
  lineWidth = 0.6,
  dashed = false
): string {
  if (dashed) {
    return `q ${color} RG ${lineWidth} w [3.5 2] 0 d ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`;
  }
  return `${color} RG ${lineWidth} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`;
}

function mmToPt(mm: number): number {
  return mm * 2.83465;
}

function yFromTopMm(topMm: number, heightMm: number): number {
  return PAGE_HEIGHT - (topMm + heightMm) * 2.83465;
}

function yBaselineFromTopMm(topMm: number, fontSize: number): number {
  return PAGE_HEIGHT - (topMm * 2.83465) - (fontSize * 0.78);
}

function fillPolygon(points: Array<[number, number]>, color: string): string {
  if (points.length < 3) return "";
  const [first, ...rest] = points;
  const path = [`${first[0].toFixed(2)} ${first[1].toFixed(2)} m`, ...rest.map(p => `${p[0].toFixed(2)} ${p[1].toFixed(2)} l`), "h", "f"].join(" ");
  return `${color} rg ${path}`;
}

function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rad = Math.min(r, w / 2, h / 2);
  const k = rad * 0.55228475;
  const x0 = x;
  const y0 = y;
  const x1 = x + w;
  const y1 = y + h;
  return [
    `${(x0 + rad).toFixed(2)} ${y0.toFixed(2)} m`,
    `${(x1 - rad).toFixed(2)} ${y0.toFixed(2)} l`,
    `${(x1 - rad + k).toFixed(2)} ${y0.toFixed(2)} ${x1.toFixed(2)} ${(y0 + rad - k).toFixed(2)} ${x1.toFixed(2)} ${(y0 + rad).toFixed(2)} c`,
    `${x1.toFixed(2)} ${(y1 - rad).toFixed(2)} l`,
    `${x1.toFixed(2)} ${(y1 - rad + k).toFixed(2)} ${(x1 - rad + k).toFixed(2)} ${y1.toFixed(2)} ${(x1 - rad).toFixed(2)} ${y1.toFixed(2)} c`,
    `${(x0 + rad).toFixed(2)} ${y1.toFixed(2)} l`,
    `${(x0 + rad - k).toFixed(2)} ${y1.toFixed(2)} ${x0.toFixed(2)} ${(y1 - rad + k).toFixed(2)} ${x0.toFixed(2)} ${(y1 - rad).toFixed(2)} c`,
    `${x0.toFixed(2)} ${(y0 + rad).toFixed(2)} l`,
    `${x0.toFixed(2)} ${(y0 + rad - k).toFixed(2)} ${(x0 + rad - k).toFixed(2)} ${y0.toFixed(2)} ${(x0 + rad).toFixed(2)} ${y0.toFixed(2)} c`,
    "h",
  ].join(" ");
}

function bottomRoundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rad = Math.min(r, w / 2, h / 2);
  const k = rad * 0.55228475;
  const x0 = x;
  const y0 = y;
  const x1 = x + w;
  const y1 = y + h;
  return [
    `${x0.toFixed(2)} ${y1.toFixed(2)} m`,
    `${x1.toFixed(2)} ${y1.toFixed(2)} l`,
    `${x1.toFixed(2)} ${(y0 + rad).toFixed(2)} l`,
    `${x1.toFixed(2)} ${(y0 + rad - k).toFixed(2)} ${(x1 - rad + k).toFixed(2)} ${y0.toFixed(2)} ${(x1 - rad).toFixed(2)} ${y0.toFixed(2)} c`,
    `${(x0 + rad).toFixed(2)} ${y0.toFixed(2)} l`,
    `${(x0 + rad - k).toFixed(2)} ${y0.toFixed(2)} ${x0.toFixed(2)} ${(y0 + rad - k).toFixed(2)} ${x0.toFixed(2)} ${(y0 + rad).toFixed(2)} c`,
    "h",
  ].join(" ");
}

function fillRoundedRect(x: number, y: number, w: number, h: number, r: number, color: string): string {
  return `${color} rg ${roundedRectPath(x, y, w, h, r)} f`;
}

function strokeRoundedRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color = "0.80 0.84 0.88",
  lineWidth = 0.75
): string {
  return `${color} RG ${lineWidth} w ${roundedRectPath(x, y, w, h, r)} S`;
}

function fillHorizontalGradientRect(
  x: number,
  y: number,
  w: number,
  h: number,
  fromRgb: [number, number, number],
  toRgb: [number, number, number],
  steps = 24
): string[] {
  const out: string[] = [];
  const stepW = w / steps;
  for (let i = 0; i < steps; i++) {
    const t = steps === 1 ? 0 : i / (steps - 1);
    const r = (fromRgb[0] + (toRgb[0] - fromRgb[0]) * t).toFixed(3);
    const g = (fromRgb[1] + (toRgb[1] - fromRgb[1]) * t).toFixed(3);
    const b = (fromRgb[2] + (toRgb[2] - fromRgb[2]) * t).toFixed(3);
    const stripX = x + i * stepW;
    const stripW = i === steps - 1 ? w - i * stepW : stepW + 0.6;
    out.push(fillRect(stripX, y, stripW, h, `${r} ${g} ${b}`));
  }
  return out;
}

function fillBottomRoundedGradientRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fromRgb: [number, number, number],
  toRgb: [number, number, number],
  steps = 18
): string {
  const strips = fillHorizontalGradientRect(x, y, w, h, fromRgb, toRgb, steps).join("\n");
  return `q ${bottomRoundedRectPath(x, y, w, h, r)} W n\n${strips}\nQ`;
}

function drawTagIcon(leftX: number, bottomY: number, size: number, color = "0.18 0.22 0.28"): string[] {
  // Classic angled price-tag/label icon matching reference design
  const s = size;
  const poly = fillPolygon(
    [
      [leftX, bottomY + s * 0.95],
      [leftX + s * 0.48, bottomY + s * 0.95],
      [leftX + s * 0.98, bottomY + s * 0.45],
      [leftX + s * 0.50, bottomY],
      [leftX, bottomY + s * 0.50],
    ],
    color
  );
  // White pin hole inside upper-left corner of tag
  const holeR = s * 0.11;
  const cx = leftX + s * 0.28;
  const cy = bottomY + s * 0.68;
  const hole = fillRoundedRect(cx - holeR, cy - holeR, holeR * 2, holeR * 2, holeR, "1 1 1");
  return [poly, hole];
}

function strokeRect(x: number, y: number, width: number, height: number, color = "0.89 0.89 0.91", lineWidth = 0.6): string {
  return `${color} RG ${lineWidth} w ${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re S`;
}

function helveticaCharAdvance(ch: string): number {
  if (ch === " ") return 0.278;
  if ("ilI.,:;!'|".includes(ch)) return 0.278;
  if ("jtfr()[]/-•".includes(ch)) return 0.333;
  if (ch === "—") return 1.0;
  if (ch === "–") return 0.556;
  if ("mM".includes(ch)) return 0.833;
  if (ch === "w") return 0.722;
  if (ch === "W") return 0.944;
  if ("CDHNRUGOQCÇÃÕÁÂÀÉÊÍÓÔÚ".includes(ch)) return 0.722;
  if ("ABEFJKLPTVXYZ".includes(ch)) return 0.667;
  if (ch >= "A" && ch <= "Z") return 0.68;
  return 0.556;
}

function textWidth(value: string, size: number, bold = false): number {
  const nfc = value.normalize("NFC");
  let sum = 0;
  for (const ch of nfc) {
    sum += helveticaCharAdvance(ch);
  }
  return sum * size * (bold ? 1.015 : 1.0);
}

function wrapTextByWidth(value: string, maxWidthPt: number, size: number, bold = false): string[] {
  const normalized = normalizeText(value, "", 400);
  if (!normalized) return ["—"];
  const words = normalized.split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (textWidth(candidate, size, bold) <= maxWidthPt) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (textWidth(word, size, bold) > maxWidthPt) {
        let slice = "";
        for (const ch of word) {
          if (textWidth(slice + ch, size, bold) > maxWidthPt && slice) {
            lines.push(slice);
            slice = ch;
          } else {
            slice += ch;
          }
        }
        current = slice;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : ["—"];
}

function rightText(
  rightX: number,
  y: number,
  size: number,
  value: string,
  color = "0.10 0.15 0.23",
  bold = false
): string {
  const x = rightX - textWidth(value, size, bold);
  return text(x, y, size, value, color, bold);
}

function centerText(
  centerX: number,
  y: number,
  size: number,
  value: string,
  color = "0.10 0.15 0.23",
  bold = false
): string {
  const x = centerX - textWidth(value, size, bold) / 2;
  return text(x, y, size, value, color, bold);
}

function quoteStatusLabel(value: string): string {
  return ({
    draft: "Em elaboração",
    negotiation: "Em negociação",
    approved: "Aprovado",
    converted: "Convertido em venda",
    lost: "Recusado",
  } as Record<string, string>)[value] ?? "Em elaboração";
}

function assertInput(input: QuotePdfInput): void {
  if (!input.quote.items.length || input.quote.items.length > 500) throw new Error("QUOTE_PDF_INVALID_ITEMS");
  if (!normalizeText(input.quote.number, "")) throw new Error("QUOTE_PDF_INVALID_NUMBER");
  if (!normalizeText(input.quote.customerName, "")) throw new Error("QUOTE_PDF_INVALID_CUSTOMER");
  for (const amount of [input.quote.subtotalCents, input.quote.discountCents, input.quote.freightCents, input.quote.chargesCents, input.quote.totalCents]) {
    if (!Number.isSafeInteger(amount)) throw new Error("QUOTE_PDF_INVALID_MONEY");
  }
  for (const item of input.quote.items) {
    if (!normalizeText(item.description, "")) throw new Error("QUOTE_PDF_INVALID_ITEM");
    for (const amount of [item.unitPriceCents, item.discountCents, item.lineTotalCents]) {
      if (!Number.isSafeInteger(amount)) throw new Error("QUOTE_PDF_INVALID_MONEY");
    }
  }
}

function header(input: QuotePdfInput, page: number, pages: number): string[] {
  const company = input.company;
  const commands = [
    fillRect(0, PAGE_HEIGHT - 104, PAGE_WIDTH, 104, "0.06 0.21 0.40"),
    text(PAGE_MARGIN, PAGE_HEIGHT - 48, 19, normalizeText(company.name, "Empresa", 72), "1 1 1"),
    text(PAGE_MARGIN, PAGE_HEIGHT - 69, 9, "PROPOSTA COMERCIAL", "0.82 0.91 1"),
    text(PAGE_WIDTH - 184, PAGE_HEIGHT - 48, 11, input.quote.number, "1 1 1"),
    text(PAGE_WIDTH - 184, PAGE_HEIGHT - 69, 8, `Emitido em ${normalizeText(input.quote.issuedOn, "—", 20)}`, "0.82 0.91 1"),
    text(PAGE_WIDTH - 184, PAGE_HEIGHT - 84, 8, `Página ${page} de ${pages}`, "0.82 0.91 1"),
    text(PAGE_MARGIN, PAGE_HEIGHT - 132, 8, "CLIENTE", "0.33 0.39 0.48"),
    text(PAGE_MARGIN, PAGE_HEIGHT - 151, 12, normalizeText(input.quote.customerName, "Cliente", 88)),
    text(PAGE_WIDTH - 184, PAGE_HEIGHT - 132, 8, "SITUAÇÃO", "0.33 0.39 0.48"),
    text(PAGE_WIDTH - 184, PAGE_HEIGHT - 151, 10, quoteStatusLabel(input.quote.commercialStatus), "0.13 0.33 0.59"),
    strokeLine(PAGE_MARGIN, PAGE_HEIGHT - 164, PAGE_WIDTH - PAGE_MARGIN, PAGE_HEIGHT - 164),
  ];
  return commands;
}

function itemTable(items: QuotePdfItem[], startAt: number): { commands: string[]; endY: number } {
  let y = startAt;
  const commands = [
    fillRect(PAGE_MARGIN, y - 18, PAGE_WIDTH - PAGE_MARGIN * 2, 18, "0.93 0.96 0.99"),
    text(PAGE_MARGIN + 8, y - 12, 7, "ITEM", "0.18 0.31 0.49"),
    text(PAGE_MARGIN + 44, y - 12, 7, "DESCRIÇÃO", "0.18 0.31 0.49"),
    text(344, y - 12, 7, "QTD.", "0.18 0.31 0.49"),
    text(399, y - 12, 7, "VALOR UNIT.", "0.18 0.31 0.49"),
    text(493, y - 12, 7, "TOTAL", "0.18 0.31 0.49"),
  ];
  y -= 29;
  items.forEach((item, index) => {
    const description = splitText(`${normalizeText(item.description, "Produto", 130)}${item.sku ? ` (${normalizeText(item.sku, "", 36)})` : ""}`, 43);
    const rowHeight = Math.max(22, description.length * 11 + 7);
    commands.push(strokeLine(PAGE_MARGIN, y - rowHeight + 4, PAGE_WIDTH - PAGE_MARGIN, y - rowHeight + 4));
    commands.push(text(PAGE_MARGIN + 8, y - 10, 8, String(index + 1), "0.33 0.39 0.48"));
    description.forEach((line, lineIndex) => commands.push(text(PAGE_MARGIN + 44, y - 10 - lineIndex * 11, 8, line)));
    commands.push(text(344, y - 10, 8, `${normalizeText(item.quantity, "0", 18)} ${normalizeText(item.unit, "un", 12)}`, "0.20 0.25 0.32"));
    commands.push(text(399, y - 10, 8, money(item.unitPriceCents), "0.20 0.25 0.32"));
    commands.push(text(493, y - 10, 8, money(item.lineTotalCents), "0.10 0.15 0.23"));
    y -= rowHeight;
  });
  return { commands, endY: y };
}

function summary(input: QuotePdfInput, y: number): string[] {
  const rows: Array<[string, number]> = [
    ["Subtotal", input.quote.subtotalCents],
    ["Descontos", -Math.abs(input.quote.discountCents)],
    ["Frete", input.quote.freightCents],
    ["Acréscimos", input.quote.chargesCents],
  ];
  const commands = [strokeLine(348, y, PAGE_WIDTH - PAGE_MARGIN, y)];
  let cursor = y - 15;
  rows.forEach(([label, amount]) => {
    commands.push(text(356, cursor, 8, label, "0.33 0.39 0.48"));
    commands.push(text(480, cursor, 8, money(amount)));
    cursor -= 15;
  });
  commands.push(fillRect(348, cursor - 9, PAGE_WIDTH - PAGE_MARGIN - 348, 25, "0.06 0.21 0.40"));
  commands.push(text(356, cursor, 9, "TOTAL", "1 1 1"));
  commands.push(text(469, cursor, 10, money(input.quote.totalCents), "1 1 1"));
  cursor -= 32;
  const terms = normalizeText(input.quote.paymentTerms, "Condições a combinar", 180);
  commands.push(text(PAGE_MARGIN, cursor, 8, "CONDIÇÕES COMERCIAIS", "0.33 0.39 0.48"));
  splitText(terms, 75).forEach((line, index) => commands.push(text(PAGE_MARGIN, cursor - 15 - index * 11, 8, line)));
  const noteY = cursor - 15 - splitText(terms, 75).length * 11 - 13;
  const notes = normalizeText(input.quote.notes, "", 420);
  if (notes) {
    commands.push(text(PAGE_MARGIN, noteY, 8, "OBSERVAÇÕES", "0.33 0.39 0.48"));
    splitText(notes, 75).slice(0, 4).forEach((line, index) => commands.push(text(PAGE_MARGIN, noteY - 15 - index * 11, 8, line)));
  }
  return commands;
}

function footer(input: QuotePdfInput): string[] {
  const contact = [input.company.email, input.company.phone, input.company.whatsapp, input.company.address]
    .map(value => normalizeText(value, "", 90))
    .filter(Boolean)
    .join(" · ");
  return [
    strokeLine(PAGE_MARGIN, 43, PAGE_WIDTH - PAGE_MARGIN, 43),
    text(PAGE_MARGIN, 27, 7, contact || "Documento gerado pelo MegaDesk", "0.40 0.46 0.55"),
  ];
}

function getJpegDimensions(buf: Buffer): { width: number; height: number } {
  let offset = 2;
  while (offset < buf.length - 8) {
    if (buf[offset] !== 0xff) break;
    const marker = buf[offset + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    const len = buf.readUInt16BE(offset + 2);
    offset += 2 + len;
  }
  return { width: 1792, height: 2400 };
}

function letterheadOverlayPage(input: QuotePdfInput, items: QuotePdfItem[], page: number, totalPages: number): string[] {
  const commands: string[] = [];
  const meta = input.quote.serviceMetadata;

  // 1. Order Number: top right box
  commands.push(text(485, 816, 12, input.quote.number, "0.86 0.15 0.15"));

  // 2. Checkbox ORÇAMENTO marcado
  commands.push(text(91, 668, 12, "X", "0.10 0.15 0.23"));

  if (page === 1) {
    // 3. Customer & Vehicle data on dotted lines
    // Linha 1: Nome (top: 76.5mm -> y: 625, x: 108)
    commands.push(text(108, 625, 9, normalizeText(input.quote.customerName, "Cliente", 55)));
    // Linha 1: Fone (top: 76.5mm -> y: 625, x: 414)
    commands.push(text(414, 625, 9, normalizeText(input.quote.customerPhone, "—", 22)));
    // Linha 2: Endereço (top: 83.5mm -> y: 605, x: 128)
    commands.push(text(128, 605, 8, normalizeText(input.quote.customerAddress, "—", 60)));
    // Linha 2: N° (top: 83.5mm -> y: 605, x: 505)
    if (input.quote.customerAddressNumber) {
      commands.push(text(505, 605, 8, normalizeText(input.quote.customerAddressNumber, "", 8)));
    }
    // Linha 3: Marca / Modelo (top: 90.5mm -> y: 585, x: 159)
    commands.push(text(159, 585, 8.5, normalizeText(meta?.brandModel, "—", 35)));
    // Linha 3: Placa (top: 90.5mm -> y: 585, x: 414)
    commands.push(text(414, 585, 9, normalizeText(meta?.plate, "—", 12)));
    // Linha 3: Ano (top: 90.5mm -> y: 585, x: 524)
    commands.push(text(524, 585, 8.5, normalizeText(meta?.year, "—", 6)));
    // Linha 4: Cor (top: 97.5mm -> y: 565, x: 96)
    commands.push(text(96, 565, 8.5, normalizeText(meta?.color, "—", 30)));
    // Linha 4: KM (top: 97.5mm -> y: 565, x: 394)
    commands.push(text(394, 565, 8.5, normalizeText(meta?.km ? `${meta.km} km` : "—", "—", 15)));
    // Linha 5: Data Entrada (top: 104.5mm -> y: 545, x: 150)
    commands.push(text(150, 545, 8.5, normalizeText(meta?.entryDate || input.quote.issuedOn, "—", 15)));
    // Linha 5: Data Saída (top: 104.5mm -> y: 545, x: 434)
    commands.push(text(434, 545, 8.5, normalizeText(meta?.exitDate, "—", 15)));
  } else {
    commands.push(text(108, 625, 9, `Cliente: ${normalizeText(input.quote.customerName, "Cliente", 40)} · Pág ${page}/${totalPages}`));
  }

  // 4. 9-Row Items Table (DESCRIÇÃO DOS SERVIÇOS / PEÇAS)
  // Inicia exatamente abaixo da tarja preta de cabeçalho em top: 136mm (y: 456.5) com cada linha de 10.77mm (30.53 pt)
  const rowStartY = 456.5;
  const rowHeight = 30.53;
  for (let i = 0; i < 9; i++) {
    const item = items[i];
    if (!item) continue;
    const y = rowStartY - i * rowHeight - 16;
    const qtyUnit = item.quantity ? ` (${item.quantity} ${item.unit || "un"})` : "";
    const desc = normalizeText(`${item.description}${qtyUnit}`, "", 65);
    commands.push(text(48, y, 8, desc, "0.12 0.16 0.23"));
    commands.push(text(500, y, 8.5, money(item.lineTotalCents), "0.08 0.12 0.20"));
  }

  // 5. Totais do rodapé
  if (page === totalPages) {
    commands.push(text(495, 168, 8.5, money(input.quote.subtotalCents), "0.08 0.12 0.20"));
    commands.push(text(495, 148, 8.5, money(input.quote.chargesCents), "0.08 0.12 0.20"));
    commands.push(text(495, 129, 8.5, money(input.quote.freightCents), "0.08 0.12 0.20"));
    commands.push(text(488, 100, 10.5, money(input.quote.totalCents), "1 1 1"));

    // Condições Comerciais e Observações
    commands.push(text(48, 168, 7.5, "Condições: " + normalizeText(input.quote.paymentTerms, "A combinar", 65), "0.20 0.25 0.35"));
    if (input.quote.notes) {
      commands.push(text(48, 150, 7.5, "Obs: " + normalizeText(input.quote.notes, "", 65), "0.20 0.25 0.35"));
    }
  }

  return commands;
}

function buildPdf(pages: string[], backgroundImage?: Buffer | null): Buffer {
  const hasBg = Boolean(backgroundImage && backgroundImage.length > 0);
  const baseObj = hasBg ? 6 : 5;
  const pageReferences = pages.map((_, index) => ({ page: baseObj + index * 2, contents: baseObj + 1 + index * 2 }));
  const objects = new Map<number, Buffer>();
  objects.set(1, Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1"));
  objects.set(2, Buffer.from(`<< /Type /Pages /Kids [${pageReferences.map(ref => `${ref.page} 0 R`).join(" ")}] /Count ${pageReferences.length} >>`, "latin1"));
  objects.set(3, Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "latin1"));
  objects.set(4, Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>", "latin1"));

  if (hasBg && backgroundImage) {
    const { width, height } = getJpegDimensions(backgroundImage);
    objects.set(5, Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${backgroundImage.length} >>\nstream\n`, "latin1"),
      backgroundImage,
      Buffer.from("\nendstream", "latin1"),
    ]));
  }

  const resourcesStr = hasBg
    ? "<< /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /BgImg 5 0 R >> >>"
    : "<< /Font << /F1 3 0 R /F2 4 0 R >> >>";

  pageReferences.forEach((reference, index) => {
    objects.set(reference.page, Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources ${resourcesStr} /Contents ${reference.contents} 0 R >>`, "latin1"));
    const pageStreamContent = hasBg
      ? `q ${PAGE_WIDTH} 0 0 ${PAGE_HEIGHT} 0 0 cm /BgImg Do Q\n${pages[index]}`
      : pages[index];
    const stream = Buffer.from(pageStreamContent, "latin1");
    objects.set(reference.contents, Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, "latin1"),
      stream,
      Buffer.from("\nendstream", "latin1"),
    ]));
  });
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets = [0];
  for (let id = 1; id <= objects.size; id++) {
    offsets[id] = Buffer.concat(chunks).length;
    chunks.push(Buffer.from(`${id} 0 obj\n`, "latin1"), objects.get(id)!, Buffer.from("\nendobj\n", "latin1"));
  }
  const xrefOffset = Buffer.concat(chunks).length;
  chunks.push(Buffer.from(`xref\n0 ${objects.size + 1}\n0000000000 65535 f \n`, "latin1"));
  for (let id = 1; id <= objects.size; id++) chunks.push(Buffer.from(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`, "latin1"));
  chunks.push(Buffer.from(`trailer\n<< /Size ${objects.size + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`, "latin1"));
  return Buffer.concat(chunks);
}

export function formatBrDateSafe(dateStr: string | null | undefined, fallback = "A definir"): string {
  if (!dateStr) return fallback;
  const raw = String(dateStr).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) return raw;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00` : raw);
  if (Number.isNaN(d.getTime())) return normalizeText(raw, fallback, 24);
  return d.toLocaleDateString("pt-BR");
}

function formatLongBrDate(dateStr: string | null | undefined): string {
  const raw = String(dateStr || "").trim();
  const d = raw ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00` : raw) : new Date();
  const target = Number.isNaN(d.getTime()) ? new Date() : d;
  return target.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
}

function formatRentalOrderCode(orderNumber: string): string {
  const cleaned = String(orderNumber || "").replace(/^#?(ORC-|O\s*-\s*)?/i, "").trim();
  return `#O - ${cleaned || orderNumber}`;
}

export function isRentalEventsQuote(input: QuotePdfInput): boolean {
  const tplNiche = String(input.template?.niche || "").toLowerCase();
  const tplLayout = String((input.template?.layoutConfig as any)?.layout || "").toLowerCase();
  const tplName = String(input.template?.name || "").toLowerCase();

  if (tplNiche === "locacao_eventos" || tplLayout === "locacao_eventos") {
    return true;
  }
  if (tplName.includes("locação") || tplName.includes("locacao")) {
    return true;
  }

  if (isRentalEventsQuoteEnabled(input.clientId)) {
    const hasCustomOverride =
      Boolean(input.template?.hasBackground) ||
      tplNiche === "automotive" ||
      tplNiche === "services";
    return !hasCustomOverride;
  }

  return false;
}

function yAtMm(mmFromTop: number): number {
  return PAGE_HEIGHT - mmToPt(mmFromTop);
}

function formatRentalQty(raw: string | number): string {
  const n = Number(String(raw ?? "").replace(",", "."));
  if (!Number.isFinite(n)) return normalizeText(String(raw ?? ""), "01", 10);
  if (Number.isInteger(n) && n >= 0 && n < 10) {
    return String(n).padStart(2, "0");
  }
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

function formatRentalPhone(raw: string | null | undefined): string {
  const cleaned = normalizeText(raw, "", 32);
  if (!cleaned) return "—";
  const digits = cleaned.replace(/\D/g, "");
  const local = digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return cleaned;
}

function rentalEventsQuotePages(input: QuotePdfInput): string[] {
  const padXMm = 12;
  const contentWidthMm = 186;
  const padX = mmToPt(padXMm);
  const contentWidth = mmToPt(contentWidthMm);
  const items = input.quote.items;

  const groups: QuotePdfItem[][] = [];
  if (items.length <= 9) {
    groups.push(items);
  } else {
    groups.push(items.slice(0, 9));
    const remaining = items.slice(9);
    for (let offset = 0; offset < remaining.length; offset += 12) {
      groups.push(remaining.slice(offset, offset + 12));
    }
  }

  const totalPages = groups.length;
  const layoutCfg = (input.template?.layoutConfig || {}) as Record<string, unknown>;
  const brandTitle =
    typeof layoutCfg.brandTitle === "string" && layoutCfg.brandTitle.trim()
      ? layoutCfg.brandTitle.trim()
      : RENTAL_EVENTS_DEFAULT_FISCAL.brandTitle;
  const legalName =
    typeof layoutCfg.legalName === "string" && layoutCfg.legalName.trim()
      ? layoutCfg.legalName.trim()
      : RENTAL_EVENTS_DEFAULT_FISCAL.legalName;
  const cnpj =
    typeof layoutCfg.cnpj === "string" && layoutCfg.cnpj.trim()
      ? layoutCfg.cnpj.trim()
      : RENTAL_EVENTS_DEFAULT_FISCAL.cnpj;
  const address =
    typeof layoutCfg.address === "string" && layoutCfg.address.trim()
      ? layoutCfg.address.trim()
      : RENTAL_EVENTS_DEFAULT_FISCAL.address;
  const city =
    typeof layoutCfg.city === "string" && layoutCfg.city.trim()
      ? layoutCfg.city.trim()
      : RENTAL_EVENTS_DEFAULT_FISCAL.city;

  const cityUf = [input.quote.customerCity?.trim(), input.quote.customerState?.trim()]
    .filter(Boolean)
    .join("/");

  const headerDarkLeft: [number, number, number] = [0.086, 0.094, 0.114];  // #16181D
  const headerDarkRight: [number, number, number] = [0.169, 0.180, 0.208]; // #2B2E35

  return groups.map((pageItems, pageIndex) => {
    const pageNumber = pageIndex + 1;
    const isFirstPage = pageNumber === 1;
    const isLastPage = pageNumber === totalPages;
    const commands: string[] = [];

    // 1. Full-Bleed Monochromatic Executive Header (#181A1F -> #2B2E35)
    if (isFirstPage) {
      const bannerH = 55;
      commands.push(
        ...fillHorizontalGradientRect(0, yFromTopMm(0, bannerH), PAGE_WIDTH, mmToPt(bannerH), headerDarkLeft, headerDarkRight, 28)
      );

      // Subtle geometric dark diagonal facets matching reference design
      commands.push(
        fillPolygon(
          [
            [mmToPt(94), yAtMm(0)],
            [mmToPt(144), yAtMm(0)],
            [mmToPt(118), yAtMm(26)],
          ],
          "0.145 0.157 0.184"
        )
      );
      commands.push(
        fillPolygon(
          [
            [mmToPt(118), yAtMm(26)],
            [mmToPt(144), yAtMm(0)],
            [mmToPt(210), yAtMm(0)],
            [mmToPt(210), yAtMm(55)],
            [mmToPt(112), yAtMm(55)],
          ],
          "0.157 0.169 0.196"
        )
      );
      commands.push(
        fillPolygon(
          [
            [mmToPt(136), yAtMm(55)],
            [mmToPt(210), yAtMm(55)],
            [mmToPt(210), yAtMm(18)],
          ],
          "0.180 0.192 0.220"
        )
      );

      // 2 crisp diagonal silver hairlines
      commands.push(
        strokeLine(mmToPt(143), yAtMm(0), mmToPt(115), yAtMm(28), "0.73 0.76 0.81", 1.15)
      );
      commands.push(
        strokeLine(mmToPt(124), yAtMm(40), mmToPt(109), yAtMm(55), "0.73 0.76 0.81", 1.15)
      );

      // Thin inset silver rectangular frame (#9CA3AF, 1px, ~10px / 3.5mm margin)
      commands.push(
        strokeRect(mmToPt(3.8), yFromTopMm(3.5, 48), mmToPt(202.4), mmToPt(48), "0.612 0.639 0.686", 0.85)
      );

      // Subtle metallic base shadow strip under dark banner
      commands.push(fillRect(0, yFromTopMm(55, 0.7), PAGE_WIDTH, mmToPt(0.7), "0.58 0.61 0.66"));
      commands.push(fillRect(0, yFromTopMm(55.7, 0.7), PAGE_WIDTH, mmToPt(0.7), "0.78 0.81 0.85"));
      commands.push(fillRect(0, yFromTopMm(56.4, 0.7), PAGE_WIDTH, mmToPt(0.7), "0.91 0.93 0.95"));

      // Left Block: Stacked JC Eventos Emblem + Company Fiscal Info below
      const badgeX = mmToPt(12);
      const badgeTop = 7.2;
      const badgeSizeMm = 21.5;
      const badgeSize = mmToPt(badgeSizeMm);
      commands.push(
        fillRoundedRect(badgeX, yFromTopMm(badgeTop, badgeSizeMm), badgeSize, badgeSize, mmToPt(2.0), "0.067 0.075 0.086")
      );
      // White EVENTOS pill inside bottom of emblem (no overflow)
      const pillInset = mmToPt(1.2);
      const pillTop = badgeTop + 15.0;
      const pillHMm = 5.2;
      commands.push(
        fillRoundedRect(badgeX + pillInset, yFromTopMm(pillTop, pillHMm), badgeSize - pillInset * 2, mmToPt(pillHMm), mmToPt(0.7), "1 1 1")
      );
      commands.push(
        strokeLine(badgeX + pillInset, yAtMm(pillTop - 0.35), badgeX + badgeSize - pillInset, yAtMm(pillTop - 0.35), "0.61 0.64 0.69", 0.55)
      );
      commands.push(
        strokeRoundedRect(badgeX, yFromTopMm(badgeTop, badgeSizeMm), badgeSize, badgeSize, mmToPt(2.0), "0.820 0.835 0.859", 1.1)
      );
      commands.push(
        centerText(badgeX + badgeSize / 2, yAtMm(badgeTop + 10.9), 28, "JC", "1 1 1", true)
      );
      commands.push(
        centerText(badgeX + badgeSize / 2, yAtMm(pillTop + 3.55), 7.3, "EVENTOS", "0.067 0.075 0.086", true)
      );

      // Company fiscal lines cleanly stacked BELOW logo (3.5mm breathing space)
      commands.push(text(padX, yAtMm(34.2), 10.2, brandTitle, "1 1 1", true));
      commands.push(text(padX, yAtMm(38.8), 8.4, `Razão social: ${legalName}`, "0.898 0.906 0.922", false));
      commands.push(text(padX, yAtMm(42.8), 8.4, `CNPJ: ${cnpj}`, "0.898 0.906 0.922", false));
      commands.push(text(padX, yAtMm(46.8), 8.4, address, "0.898 0.906 0.922", false));

      // Right Block: ORÇAMENTO DE LOCAÇÃO, #O - {numero}, Emissão (NO seller / NO payment terms)
      const rightEdge = padX + contentWidth;
      commands.push(rightText(rightEdge, yAtMm(20.0), 11.8, "ORÇAMENTO DE LOCAÇÃO", "0.722 0.753 0.800", true));
      commands.push(rightText(rightEdge, yAtMm(31.2), 23.5, formatRentalOrderCode(input.quote.number), "1 1 1", true));
      commands.push(rightText(rightEdge, yAtMm(38.4), 9.4, `Emissão: ${formatBrDateSafe(input.quote.issuedOn, "—")}`, "0.898 0.906 0.922", false));
    } else {
      const compactH = 20;
      commands.push(
        ...fillHorizontalGradientRect(0, yFromTopMm(0, compactH), PAGE_WIDTH, mmToPt(compactH), headerDarkLeft, headerDarkRight, 24)
      );
      commands.push(
        strokeRect(mmToPt(3.8), yFromTopMm(2.6, compactH - 5.2), mmToPt(202.4), mmToPt(compactH - 5.2), "0.612 0.639 0.686", 0.75)
      );
      commands.push(fillRect(0, yFromTopMm(compactH, 0.7), PAGE_WIDTH, mmToPt(0.7), "0.62 0.65 0.70"));
      commands.push(fillRect(0, yFromTopMm(compactH + 0.7, 0.7), PAGE_WIDTH, mmToPt(0.7), "0.85 0.87 0.90"));
      commands.push(text(padX, yAtMm(11.6), 9.8, brandTitle, "1 1 1", true));
      commands.push(
        rightText(
          padX + contentWidth,
          yAtMm(11.6),
          9.0,
          `ORÇAMENTO DE LOCAÇÃO ${formatRentalOrderCode(input.quote.number)}`,
          "0.80 0.84 0.88",
          true
        )
      );
    }

    // 2. Two Parallel Info Cards (DADOS DO CLIENTE & DADOS DA LOCAÇÃO)
    let cursorTopMm = isFirstPage ? 63.5 : 27.5;
    if (isFirstPage) {
      const cardWMm = 90;
      const cardW = mmToPt(cardWMm);
      const rightCardX = padX + mmToPt(96);
      const cardRadius = mmToPt(2.8);

      const clientLines: Array<{ text: string; bold?: boolean }> = [
        { text: normalizeText(input.quote.customerName, "Cliente", 48), bold: true },
        { text: `Telefone: ${formatRentalPhone(input.quote.customerPhone)}` },
      ];
      if (input.quote.customerCpfCnpj?.trim()) {
        clientLines.push({ text: `CPF/CNPJ: ${normalizeText(input.quote.customerCpfCnpj, "", 28)}` });
      }
      if (input.quote.customerAddress?.trim()) {
        const addrFull = input.quote.customerAddress.trim();
        const addrNum = input.quote.customerAddressNumber?.trim();
        const formattedAddr =
          addrNum && !addrFull.includes(addrNum) ? `${addrFull}, ${addrNum}` : addrFull;
        const wrappedAddr = wrapTextByWidth(
          `Endereço: ${formattedAddr}`,
          mmToPt(cardWMm - 9),
          8.8,
          false
        ).slice(0, 2);
        wrappedAddr.forEach(line => clientLines.push({ text: line }));
      }
      const cepClean = input.quote.customerCep?.trim() || "";
      const locationParts = [
        cityUf ? `Cidade/UF: ${normalizeText(cityUf, "", 36)}` : "",
        cepClean ? `CEP: ${normalizeText(cepClean, "", 16)}` : "",
      ].filter(Boolean);
      if (locationParts.length > 0) {
        clientLines.push({ text: locationParts.join(" • ") });
      }

      const clientLineStepMm = clientLines.length >= 5 ? 4.7 : 5.2;
      const cardHMm = Math.max(33, 15.5 + clientLines.length * clientLineStepMm + 3.5);
      const cardH = mmToPt(cardHMm);

      // Left Card: DADOS DO CLIENTE
      commands.push(fillRoundedRect(padX, yFromTopMm(cursorTopMm, cardHMm), cardW, cardH, cardRadius, "0.973 0.980 0.988"));
      commands.push(strokeRoundedRect(padX, yFromTopMm(cursorTopMm, cardHMm), cardW, cardH, cardRadius, "0.796 0.835 0.882", 0.8));
      commands.push(...drawTagIcon(padX + mmToPt(4.5), yAtMm(cursorTopMm + 8.6), mmToPt(4.2), "0.18 0.22 0.28"));
      commands.push(text(padX + mmToPt(10.5), yAtMm(cursorTopMm + 7.9), 10.6, "DADOS DO CLIENTE", "0.118 0.161 0.231", true));
      commands.push(strokeLine(padX + mmToPt(4.5), yAtMm(cursorTopMm + 11.2), padX + cardW - mmToPt(4.5), yAtMm(cursorTopMm + 11.2), "0.886 0.910 0.941", 0.7));

      clientLines.forEach((line, idx) => {
        commands.push(
          text(
            padX + mmToPt(4.5),
            yAtMm(cursorTopMm + 17.2 + idx * clientLineStepMm),
            line.bold ? 9.8 : 8.8,
            line.text,
            line.bold ? "0.059 0.090 0.165" : "0.118 0.161 0.231",
            Boolean(line.bold)
          )
        );
      });

      // Right Card: DADOS DA LOCAÇÃO
      commands.push(fillRoundedRect(rightCardX, yFromTopMm(cursorTopMm, cardHMm), cardW, cardH, cardRadius, "0.973 0.980 0.988"));
      commands.push(strokeRoundedRect(rightCardX, yFromTopMm(cursorTopMm, cardHMm), cardW, cardH, cardRadius, "0.796 0.835 0.882", 0.8));
      commands.push(...drawTagIcon(rightCardX + mmToPt(4.5), yAtMm(cursorTopMm + 8.6), mmToPt(4.2), "0.18 0.22 0.28"));
      commands.push(text(rightCardX + mmToPt(10.5), yAtMm(cursorTopMm + 7.9), 10.6, "DADOS DA LOCAÇÃO", "0.118 0.161 0.231", true));
      commands.push(strokeLine(rightCardX + mmToPt(4.5), yAtMm(cursorTopMm + 11.2), rightCardX + cardW - mmToPt(4.5), yAtMm(cursorTopMm + 11.2), "0.886 0.910 0.941", 0.7));
      commands.push(
        text(
          rightCardX + mmToPt(4.5),
          yAtMm(cursorTopMm + 17.8),
          9.1,
          `Data Prevista para Locação: ${formatBrDateSafe(input.quote.rentalStartDate)}`,
          "0.118 0.161 0.231",
          false
        )
      );
      commands.push(
        text(
          rightCardX + mmToPt(4.5),
          yAtMm(cursorTopMm + 23.6),
          9.1,
          `Data de Retirada: ${formatBrDateSafe(input.quote.rentalEndDate)}`,
          "0.118 0.161 0.231",
          false
        )
      );

      cursorTopMm += cardHMm + 9.5;
    }

    // 3. Title OUTSIDE & ABOVE the table + Equipment Table
    commands.push(text(padX, yAtMm(cursorTopMm + 1.0), 11.2, "DETALHAMENTO DOS EQUIPAMENTOS", "0.118 0.161 0.231", true));
    commands.push(strokeLine(padX, yAtMm(cursorTopMm + 3.6), padX + contentWidth, yAtMm(cursorTopMm + 3.6), "0.796 0.835 0.882", 0.75));
    cursorTopMm += 7.2;

    const tableStartMm = cursorTopMm;
    const headerHMm = 9.0;

    // Column proportions: 8% | 20% | 38% | 18% | 16% = 100% of 186mm
    const wQtd = contentWidthMm * 0.08;   // 14.88mm
    const wEquip = contentWidthMm * 0.20; // 37.20mm
    const wTech = contentWidthMm * 0.38;  // 70.68mm
    const wMeas = contentWidthMm * 0.18;  // 33.48mm
    const wVal = contentWidthMm * 0.16;   // 29.76mm

    const x0 = padX;
    const x1 = x0 + mmToPt(wQtd);
    const x2 = x1 + mmToPt(wEquip);
    const x3 = x2 + mmToPt(wTech);
    const x4 = x3 + mmToPt(wMeas);
    const x5 = x0 + contentWidth;

    // Dark solid header row (#1C1F24)
    commands.push(fillRect(x0, yFromTopMm(cursorTopMm, headerHMm), contentWidth, mmToPt(headerHMm), "0.110 0.122 0.141"));
    const headerBottomY = yAtMm(cursorTopMm + headerHMm);
    const headerTopY = yAtMm(cursorTopMm);
    for (const vx of [x1, x2, x3, x4]) {
      commands.push(strokeLine(vx, headerTopY, vx, headerBottomY, "0.392 0.455 0.545", 0.6));
    }

    const hdrBaselineY = yAtMm(cursorTopMm + headerHMm / 2 + 1.15);
    commands.push(centerText((x0 + x1) / 2, hdrBaselineY, 8.6, "QTD", "1 1 1", true));
    commands.push(text(x1 + mmToPt(2.8), hdrBaselineY, 8.6, "EQUIPAMENTO", "1 1 1", true));
    commands.push(text(x2 + mmToPt(2.8), hdrBaselineY, 8.6, "INFORMAÇÃO TÉCNICA", "1 1 1", true));
    commands.push(centerText((x3 + x4) / 2, hdrBaselineY, 8.6, "MEDIDAS", "1 1 1", true));
    commands.push(rightText(x5 - mmToPt(2.8), hdrBaselineY, 8.6, "VALOR", "1 1 1", true));
    cursorTopMm += headerHMm;

    const denseRows = pageItems.length >= 7;
    const maxLinesPerCell = denseRows ? 2 : 3;
    const lineStepMm = denseRows ? 3.2 : 4.4;
    const minRowHMm = denseRows ? 7.4 : 11.5;
    const cellFontSize = denseRows ? 8.1 : 9.0;
    const techFontSize = denseRows ? 7.9 : 8.8;

    pageItems.forEach((item, idx) => {
      const equipLines = wrapTextByWidth(item.description, mmToPt(wEquip - 5.6), cellFontSize, false).slice(0, maxLinesPerCell);
      const techText = normalizeText(item.technicalSpecs, "—", 240);
      const techLines = wrapTextByWidth(techText, mmToPt(wTech - 5.6), techFontSize, false).slice(0, maxLinesPerCell);
      const measText = normalizeText(item.dimensions, "—", 48);
      const measLines = wrapTextByWidth(measText, mmToPt(wMeas - 4.4), techFontSize, false).slice(0, 2);

      const lineCount = Math.max(1, equipLines.length, techLines.length, measLines.length);
      const rowHMm = Math.max(minRowHMm, lineCount * lineStepMm + (denseRows ? 2.4 : 5.4));

      const rowBg = idx % 2 === 1 ? "0.957 0.965 0.976" : "1 1 1"; // #F4F6F9 / #FFFFFF
      commands.push(fillRect(x0, yFromTopMm(cursorTopMm, rowHMm), contentWidth, mmToPt(rowHMm), rowBg));

      const rowTopY = yAtMm(cursorTopMm);
      const rowBotY = yAtMm(cursorTopMm + rowHMm);
      for (const vx of [x1, x2, x3, x4]) {
        commands.push(strokeLine(vx, rowTopY, vx, rowBotY, "0.796 0.835 0.882", 0.6));
      }
      commands.push(strokeLine(x0, rowBotY, x5, rowBotY, "0.796 0.835 0.882", 0.6));

      const rowMidMm = cursorTopMm + rowHMm / 2;
      const singleLineBaselineY = yAtMm(rowMidMm + (denseRows ? 0.95 : 1.15));

      // QTD (2-digit formatted)
      commands.push(centerText((x0 + x1) / 2, singleLineBaselineY, cellFontSize, formatRentalQty(item.quantity), "0.118 0.161 0.231", false));

      // EQUIPAMENTO (vertically centered block)
      const equipBlockH = (equipLines.length - 1) * lineStepMm;
      equipLines.forEach((ln, lIdx) => {
        const baselineMm = rowMidMm - equipBlockH / 2 + lIdx * lineStepMm + (denseRows ? 0.95 : 1.15);
        commands.push(text(x1 + mmToPt(2.8), yAtMm(baselineMm), cellFontSize, ln, "0.059 0.090 0.165", false));
      });

      // INFORMAÇÃO TÉCNICA (vertically centered block)
      const techBlockH = (techLines.length - 1) * lineStepMm;
      techLines.forEach((ln, lIdx) => {
        const baselineMm = rowMidMm - techBlockH / 2 + lIdx * lineStepMm + (denseRows ? 0.95 : 1.15);
        commands.push(text(x2 + mmToPt(2.8), yAtMm(baselineMm), techFontSize, ln, "0.118 0.161 0.231", false));
      });

      // MEDIDAS (vertically centered)
      const measBlockH = (measLines.length - 1) * lineStepMm;
      measLines.forEach((ln, lIdx) => {
        const baselineMm = rowMidMm - measBlockH / 2 + lIdx * lineStepMm + (denseRows ? 0.95 : 1.15);
        commands.push(centerText((x3 + x4) / 2, yAtMm(baselineMm), techFontSize, ln, "0.118 0.161 0.231", false));
      });

      // VALOR (right-aligned)
      commands.push(rightText(x5 - mmToPt(2.8), singleLineBaselineY, cellFontSize, money(item.lineTotalCents), "0.059 0.090 0.165", false));

      cursorTopMm += rowHMm;
    });

    // Crisp outer table border (#CBD5E1)
    commands.push(
      strokeRect(x0, yFromTopMm(tableStartMm, cursorTopMm - tableStartMm), contentWidth, mmToPt(cursorTopMm - tableStartMm), "0.796 0.835 0.882", 0.75)
    );

    // 4. Two-Column Footer (Last Page Only — Signature OUTSIDE Conditions Box)
    if (isLastPage) {
      const colWMm = 90;
      const colW = mmToPt(colWMm);
      const rightColX = padX + mmToPt(96);
      const cardRadius = mmToPt(2.8);

      const hasDiscount = input.quote.discountCents > 0;
      const finRowHMm = 11.2;
      const totalBarHMm = 13.0;
      const rightCardHMm = finRowHMm * (hasDiscount ? 3 : 2) + totalBarHMm;

      // Build commercial conditions lines
      const condLines: string[] = [];
      if (input.quote.paymentMethod?.trim()) {
        condLines.push(...wrapTextByWidth(`Forma de Pagamento: ${input.quote.paymentMethod.trim()}`, mmToPt(colWMm - 9), 8.9, false).slice(0, 2));
      }
      const termsVal = normalizeText(input.quote.paymentTerms, condLines.length ? "" : "A combinar", 160);
      if (termsVal) {
        condLines.push(...wrapTextByWidth(`Condições: ${termsVal}`, mmToPt(colWMm - 9), 8.9, false).slice(0, 2));
      }
      if (input.quote.notes?.trim()) {
        condLines.push(...wrapTextByWidth(`Observações: ${input.quote.notes.trim()}`, mmToPt(colWMm - 9), 8.5, false).slice(0, 3));
      }

      const leftCardHMm = Math.max(rightCardHMm, 16.5 + condLines.length * 5.0 + 4.5);
      const maxFootTop = 281 - leftCardHMm - 26;
      const footTop = Math.min(cursorTopMm + 9.0, maxFootTop);

      // Left Column: Compact CONDIÇÕES COMERCIAIS Card
      commands.push(fillRoundedRect(padX, yFromTopMm(footTop, leftCardHMm), colW, mmToPt(leftCardHMm), cardRadius, "0.973 0.980 0.988"));
      commands.push(strokeRoundedRect(padX, yFromTopMm(footTop, leftCardHMm), colW, mmToPt(leftCardHMm), cardRadius, "0.796 0.835 0.882", 0.8));
      commands.push(text(padX + mmToPt(4.5), yAtMm(footTop + 7.9), 10.6, "CONDIÇÕES COMERCIAIS", "0.118 0.161 0.231", true));
      commands.push(strokeLine(padX + mmToPt(4.5), yAtMm(footTop + 11.2), padX + colW - mmToPt(4.5), yAtMm(footTop + 11.2), "0.886 0.910 0.941", 0.7));

      condLines.forEach((line, idx) => {
        commands.push(
          text(padX + mmToPt(4.5), yAtMm(footTop + 17.5 + idx * 5.2), 8.9, line, "0.118 0.161 0.231", false)
        );
      });

      // Signature Block BELOW & OUTSIDE the Conditions Card
      const sigTopMm = footTop + leftCardHMm + 10.5;
      commands.push(strokeLine(padX, yAtMm(sigTopMm), padX + mmToPt(66), yAtMm(sigTopMm), "0.20 0.25 0.33", 0.85, true));
      commands.push(text(padX, yAtMm(sigTopMm + 4.8), 9.0, "Assinatura do Cliente", "0.118 0.161 0.231", false));
      commands.push(text(padX, yAtMm(sigTopMm + 12.6), 9.0, "Data: ____/____/______", "0.118 0.161 0.231", false));

      // Right Column: Financial Summary Card with integrated dark TOTAL GERAL bar
      commands.push(fillRoundedRect(rightColX, yFromTopMm(footTop, rightCardHMm), colW, mmToPt(rightCardHMm), cardRadius, "0.973 0.980 0.988"));

      // Subtotal Row
      commands.push(text(rightColX + mmToPt(4.8), yAtMm(footTop + 6.9), 9.5, "Subtotal:", "0.059 0.090 0.165", true));
      commands.push(rightText(rightColX + colW - mmToPt(4.8), yAtMm(footTop + 6.9), 9.5, money(input.quote.subtotalCents), "0.059 0.090 0.165", true));
      commands.push(strokeLine(rightColX + mmToPt(3.5), yAtMm(footTop + finRowHMm), rightColX + colW - mmToPt(3.5), yAtMm(footTop + finRowHMm), "0.886 0.910 0.941", 0.7));

      // Frete Row
      commands.push(text(rightColX + mmToPt(4.8), yAtMm(footTop + finRowHMm + 6.9), 9.5, "Frete:", "0.059 0.090 0.165", true));
      commands.push(rightText(rightColX + colW - mmToPt(4.8), yAtMm(footTop + finRowHMm + 6.9), 9.5, money(input.quote.freightCents), "0.059 0.090 0.165", true));

      // Optional Desconto Row
      if (hasDiscount) {
        commands.push(strokeLine(rightColX + mmToPt(3.5), yAtMm(footTop + finRowHMm * 2), rightColX + colW - mmToPt(3.5), yAtMm(footTop + finRowHMm * 2), "0.886 0.910 0.941", 0.7));
        commands.push(text(rightColX + mmToPt(4.8), yAtMm(footTop + finRowHMm * 2 + 6.9), 9.3, "Desconto:", "0.059 0.463 0.431", true));
        commands.push(rightText(rightColX + colW - mmToPt(4.8), yAtMm(footTop + finRowHMm * 2 + 6.9), 9.3, `- ${money(input.quote.discountCents)}`, "0.059 0.463 0.431", true));
      }

      // Integrated Dark TOTAL GERAL Strip (flush inside rounded bottom corners)
      const totalBarTop = footTop + rightCardHMm - totalBarHMm;
      commands.push(
        fillBottomRoundedGradientRect(
          rightColX,
          yFromTopMm(totalBarTop, totalBarHMm),
          colW,
          mmToPt(totalBarHMm),
          cardRadius,
          headerDarkLeft,
          headerDarkRight,
          18
        )
      );
      const totalBaselineY = yAtMm(totalBarTop + totalBarHMm / 2 + 1.55);
      commands.push(text(rightColX + mmToPt(4.8), totalBaselineY, 11.0, "TOTAL GERAL:", "1 1 1", true));
      commands.push(rightText(rightColX + colW - mmToPt(4.8), totalBaselineY, 13.0, money(input.quote.totalCents), "1 1 1", true));

      // Crisp outer border over entire financial card
      commands.push(strokeRoundedRect(rightColX, yFromTopMm(footTop, rightCardHMm), colW, mmToPt(rightCardHMm), cardRadius, "0.796 0.835 0.882", 0.8));
    }

    // 5. Bottom Page Footer (Every Page)
    commands.push(strokeLine(padX, yAtMm(281.5), padX + contentWidth, yAtMm(281.5), "0.886 0.910 0.941", 0.7));
    const footerLine = `${city}, ${formatLongBrDate(input.quote.issuedOn)} • Documento emitido via MegaDesk`;
    commands.push(centerText(PAGE_WIDTH / 2, yAtMm(288.5), 8.4, footerLine, "0.278 0.333 0.412", false));
    if (totalPages > 1) {
      commands.push(rightText(padX + contentWidth, yAtMm(288.5), 8.0, `Página ${pageNumber} de ${totalPages}`, "0.392 0.455 0.545", false));
    }

    return commands.join("\n");
  });
}

function isAutomotiveQuote(input: QuotePdfInput): boolean {
  if (input.template?.niche === "automotive") return true;
  if (input.template?.name?.toLowerCase().includes("garage")) return true;
  if (input.template?.name?.toLowerCase().includes("oficina")) return true;
  if (input.template?.name?.toLowerCase().includes("automotivo")) return true;
  if (Boolean(input.quote.serviceMetadata?.brandModel || input.quote.serviceMetadata?.plate || input.quote.serviceMetadata?.year || input.quote.serviceMetadata?.km)) return true;
  return false;
}

function automotiveQuotePages(input: QuotePdfInput): string[] {
  const pagesData = paginateQuoteRows(input.quote.items, item => item.description || "");
  const totalPages = pagesData.length;
  const meta = input.quote.serviceMetadata;

  const padX = mmToPt(10);
  const contentWidth = mmToPt(190);

  return pagesData.map((pageData, pageIndex) => {
    const pageNumber = pageIndex + 1;
    const isFirstPage = pageNumber === 1;
    const isLastPage = pageNumber === totalPages;
    const commands: string[] = [];

    // 1. Header
    if (isFirstPage) {
      // Dark Header Body (top: 10mm, height: 34mm)
      commands.push(fillRect(padX, yFromTopMm(10, 34), contentWidth, mmToPt(34), "0.09 0.09 0.11"));

      // Slanted Geometric Bars
      const yBottom = PAGE_HEIGHT - mmToPt(44);
      const yTop = PAGE_HEIGHT - mmToPt(10);
      const slantPt = mmToPt(HEADER_BAR_SLANT_MM);
      for (const bar of HEADER_BARS) {
        const xLeftBottom = padX + mmToPt(bar.xMm);
        const xRightBottom = xLeftBottom + mmToPt(bar.widthMm);
        const xLeftTop = xLeftBottom + slantPt;
        const xRightTop = xRightBottom + slantPt;
        const barColor = bar.color === "#dc2626" ? "0.86 0.15 0.15" : "0.32 0.32 0.36";
        commands.push(fillPolygon([[xLeftBottom, yBottom], [xRightBottom, yBottom], [xRightTop, yTop], [xLeftTop, yTop]], barColor));
      }

      // Red Stripe at bottom of header (top: 44mm, height: 2mm)
      commands.push(fillRect(padX, yFromTopMm(44, 2), contentWidth, mmToPt(2), "0.86 0.15 0.15"));

      // Monogram Badge
      commands.push(fillRect(padX + mmToPt(4), yFromTopMm(14, 12), mmToPt(12), mmToPt(12), "0.86 0.15 0.15"));
      commands.push(centerText(padX + mmToPt(10), yBaselineFromTopMm(22.5, 11), 11, "LG", "1 1 1"));

      // Company Info
      const companyName = normalizeText(input.company.name, "OFICINA AUTOMOTIVA", 40);
      commands.push(text(padX + mmToPt(19), yBaselineFromTopMm(20, 13), 13, companyName, "1 1 1"));

      const compAddr = normalizeText(input.company.address, "", 55);
      const compPhone = normalizeText(input.company.whatsapp || input.company.phone, "", 22);
      const compLine = [compAddr, compPhone ? `Tel: ${compPhone}` : ""].filter(Boolean).join(" · ");
      if (compLine) {
        commands.push(text(padX + mmToPt(19), yBaselineFromTopMm(27, 7.5), 7.5, compLine, "0.63 0.63 0.67"));
      }

      // Title Badge, Order Number & Emission Date (Right side)
      commands.push(rightText(padX + contentWidth - mmToPt(4), yBaselineFromTopMm(19, 7.5), 7.5, "ORÇAMENTO / ORDEM DE SERVIÇO", "0.98 0.65 0.65"));
      commands.push(rightText(padX + contentWidth - mmToPt(4), yBaselineFromTopMm(28, 14), 14, `#${input.quote.number}`, "1 1 1"));
      commands.push(rightText(padX + contentWidth - mmToPt(4), yBaselineFromTopMm(36, 7.5), 7.5, `Emissão: ${normalizeText(input.quote.issuedOn, "—", 15)}`, "0.83 0.83 0.85"));
    } else {
      // Compact Header for Page 2+ (top: 10mm, height: 16mm)
      commands.push(fillRect(padX, yFromTopMm(10, 16), contentWidth, mmToPt(16), "0.09 0.09 0.11"));
      commands.push(fillRect(padX, yFromTopMm(10, 16), mmToPt(3), mmToPt(16), "0.86 0.15 0.15"));
      const compSummary = `${normalizeText(input.company.name, "Oficina")} · Cliente: ${normalizeText(input.quote.customerName, "Cliente", 35)}`;
      commands.push(text(padX + mmToPt(6), yBaselineFromTopMm(20, 9), 9, compSummary, "1 1 1"));
      commands.push(rightText(padX + contentWidth - mmToPt(4), yBaselineFromTopMm(20, 8.5), 8.5, `Orçamento #${input.quote.number} · Pág ${pageNumber}/${totalPages}`, "0.83 0.83 0.85"));
    }

    // 2. Customer & Vehicle Grid (Page 1 Only)
    if (isFirstPage) {
      const colWidth = mmToPt(93.5);
      const col1X = padX;
      const col2X = padX + mmToPt(96.5);
      const gridTopMm = 48;
      const gridHeightMm = 40;

      // Col 1: Customer
      commands.push(fillRect(col1X, yFromTopMm(gridTopMm, gridHeightMm), colWidth, mmToPt(gridHeightMm), "0.98 0.98 0.98"));
      commands.push(strokeRect(col1X, yFromTopMm(gridTopMm, gridHeightMm), colWidth, mmToPt(gridHeightMm), "0.89 0.89 0.91"));
      commands.push(fillRect(col1X, yFromTopMm(gridTopMm, gridHeightMm), mmToPt(2), mmToPt(gridHeightMm), "0.09 0.09 0.11"));
      commands.push(text(col1X + mmToPt(4), yBaselineFromTopMm(54, 7), 7, "DADOS DO CLIENTE", "0.44 0.44 0.48"));
      commands.push(text(col1X + mmToPt(4), yBaselineFromTopMm(61, 9.5), 9.5, normalizeText(input.quote.customerName, "Cliente", 38), "0.04 0.04 0.04"));
      commands.push(text(col1X + mmToPt(4), yBaselineFromTopMm(68, 7.5), 7.5, `Telefone: ${normalizeText(input.quote.customerPhone, "—", 22)}`, "0.15 0.15 0.16"));
      const addr = normalizeText(input.quote.customerAddress, "—", 36);
      const num = input.quote.customerAddressNumber ? ` N° ${normalizeText(input.quote.customerAddressNumber, "", 8)}` : "";
      commands.push(text(col1X + mmToPt(4), yBaselineFromTopMm(75, 7.5), 7.5, `Endereço: ${addr}${num}`, "0.25 0.25 0.27"));

      // Col 2: Vehicle
      commands.push(fillRect(col2X, yFromTopMm(gridTopMm, gridHeightMm), colWidth, mmToPt(gridHeightMm), "0.98 0.98 0.98"));
      commands.push(strokeRect(col2X, yFromTopMm(gridTopMm, gridHeightMm), colWidth, mmToPt(gridHeightMm), "0.89 0.89 0.91"));
      commands.push(fillRect(col2X, yFromTopMm(gridTopMm, gridHeightMm), mmToPt(2), mmToPt(gridHeightMm), "0.86 0.15 0.15"));
      commands.push(text(col2X + mmToPt(4), yBaselineFromTopMm(54, 7), 7, "DADOS DO VEÍCULO / OBJETO", "0.86 0.15 0.15"));

      if (meta?.plate) {
        commands.push(fillRect(col2X + colWidth - mmToPt(26), yFromTopMm(50, 6), mmToPt(22), mmToPt(6), "0.09 0.09 0.11"));
        commands.push(centerText(col2X + colWidth - mmToPt(15), yBaselineFromTopMm(54.2, 6.8), 6.8, normalizeText(meta.plate, "", 10), "1 1 1"));
      }

      commands.push(text(col2X + mmToPt(4), yBaselineFromTopMm(61, 9.5), 9.5, normalizeText(meta?.brandModel, "Veículo não especificado", 38), "0.04 0.04 0.04"));
      const specs = [
        meta?.year ? `Ano: ${meta.year}` : "",
        meta?.color ? `Cor: ${meta.color}` : "",
        meta?.km ? `${meta.km} km` : "",
      ].filter(Boolean).join(" · ") || "—";
      commands.push(text(col2X + mmToPt(4), yBaselineFromTopMm(68, 7.5), 7.5, specs, "0.15 0.15 0.16"));

      const dates = `Entrada: ${normalizeText(meta?.entryDate || input.quote.issuedOn, "—", 12)} · Saída: ${normalizeText(meta?.exitDate, "—", 12)}`;
      commands.push(text(col2X + mmToPt(4), yBaselineFromTopMm(75, 7.5), 7.5, dates, "0.25 0.25 0.27"));
    }

    // 3. Items Table
    const tableTopMm = isFirstPage ? 92 : 30;
    // Table Header (8mm)
    commands.push(fillRect(padX, yFromTopMm(tableTopMm, 8), contentWidth, mmToPt(8), "0.09 0.09 0.11"));

    const c0 = padX;
    const c1 = c0 + mmToPt(10);
    const c2 = c1 + mmToPt(78);
    const c3 = c2 + mmToPt(16);
    const c4 = c3 + mmToPt(22);
    const c5 = c4 + mmToPt(32);
    const c6 = c5 + mmToPt(32);

    commands.push(centerText(c0 + mmToPt(5), yBaselineFromTopMm(tableTopMm + 5.5, 7), 7, "#", "1 1 1"));
    commands.push(text(c1 + mmToPt(2), yBaselineFromTopMm(tableTopMm + 5.5, 7), 7, "DESCRIÇÃO DOS SERVIÇOS / PEÇAS", "1 1 1"));
    commands.push(centerText(c2 + mmToPt(8), yBaselineFromTopMm(tableTopMm + 5.5, 7), 7, "QTD", "1 1 1"));
    commands.push(centerText(c3 + mmToPt(11), yBaselineFromTopMm(tableTopMm + 5.5, 7), 7, "TIPO", "1 1 1"));
    commands.push(rightText(c4 + mmToPt(30), yBaselineFromTopMm(tableTopMm + 5.5, 7), 7, "UNITÁRIO", "1 1 1"));
    commands.push(rightText(c5 + mmToPt(30), yBaselineFromTopMm(tableTopMm + 5.5, 7), 7, "TOTAL", "1 1 1"));

    let rowCursorMm = tableTopMm + 8;
    pageData.items.forEach((item, idx) => {
      const itemNumber = pageData.startIndex + idx + 1;
      const descLines = wrapDescription(item.description || "Item", 38);
      const rowH = rowHeightMm(descLines.length);

      const rowBg = idx % 2 === 1 ? "0.96 0.96 0.96" : "1 1 1";
      commands.push(fillRect(padX, yFromTopMm(rowCursorMm, rowH), contentWidth, mmToPt(rowH), rowBg));
      commands.push(strokeLine(padX, yFromTopMm(rowCursorMm, rowH), padX + contentWidth, yFromTopMm(rowCursorMm, rowH), "0.91 0.91 0.93"));

      commands.push(centerText(c0 + mmToPt(5), yBaselineFromTopMm(rowCursorMm + 5.5, 7.5), 7.5, String(itemNumber), "0.44 0.44 0.48"));

      descLines.forEach((line, lIdx) => {
        commands.push(text(c1 + mmToPt(2), yBaselineFromTopMm(rowCursorMm + 5.5 + lIdx * 4, 7.5), 7.5, line, "0.04 0.04 0.04"));
      });

      const qtyStr = `${formatQuantity(item.quantity)} ${normalizeText(item.unit, "un", 6)}`;
      commands.push(centerText(c2 + mmToPt(8), yBaselineFromTopMm(rowCursorMm + 5.5, 7.5), 7.5, qtyStr, "0.15 0.15 0.16"));

      const kind = itemKindLabel(item.unit);
      const kindBg = kind === "Serviço" ? "0.88 0.95 1.00" : "0.93 0.93 0.95";
      const kindColor = kind === "Serviço" ? "0.01 0.41 0.63" : "0.25 0.25 0.27";
      commands.push(fillRect(c3 + mmToPt(2), yFromTopMm(rowCursorMm + 1.8, 4.8), mmToPt(18), mmToPt(4.8), kindBg));
      commands.push(centerText(c3 + mmToPt(11), yBaselineFromTopMm(rowCursorMm + 5.2, 6.5), 6.5, kind, kindColor));

      commands.push(rightText(c4 + mmToPt(30), yBaselineFromTopMm(rowCursorMm + 5.5, 7.5), 7.5, money(item.unitPriceCents), "0.15 0.15 0.16"));
      commands.push(rightText(c5 + mmToPt(30), yBaselineFromTopMm(rowCursorMm + 5.5, 7.5), 7.5, money(item.lineTotalCents), "0.04 0.04 0.04"));

      rowCursorMm += rowH;
    });

    // 4. Financial Footer & Signature Block (Last Page Only)
    if (isLastPage) {
      const totalsTop = totalsTopMm();
      const leftColWidth = mmToPt(105);
      const rightColX = padX + mmToPt(108);
      const rightColWidth = mmToPt(82);

      // Conditions Box (top: totalsTop, height: 20mm)
      commands.push(fillRect(padX, yFromTopMm(totalsTop, 20), leftColWidth, mmToPt(20), "0.98 0.98 0.98"));
      commands.push(strokeRect(padX, yFromTopMm(totalsTop, 20), leftColWidth, mmToPt(20), "0.89 0.89 0.91"));
      commands.push(text(padX + mmToPt(3), yBaselineFromTopMm(totalsTop + 6, 7.5), 7.5, `Condições de Pagamento: ${normalizeText(input.quote.paymentTerms, "À vista / A combinar", 45)}`, "0.15 0.15 0.16"));
      if (input.quote.notes) {
        commands.push(text(padX + mmToPt(3), yBaselineFromTopMm(totalsTop + 13, 7), 7, `Obs: ${normalizeText(input.quote.notes, "", 50)}`, "0.32 0.32 0.36"));
      }

      // Authorization Box (top: totalsTop + 23mm, height: 39mm)
      const authTop = totalsTop + 23;
      commands.push(strokeRect(padX, yFromTopMm(authTop, 39), leftColWidth, mmToPt(39), "0.80 0.83 0.88"));
      commands.push(text(padX + mmToPt(3), yBaselineFromTopMm(authTop + 6, 6.8), 6.8, "Autorizo a execução dos serviços e o fornecimento das peças descritas", "0.32 0.32 0.36"));
      commands.push(text(padX + mmToPt(3), yBaselineFromTopMm(authTop + 11, 6.8), 6.8, "neste orçamento, de acordo com as condições acima estipuladas.", "0.32 0.32 0.36"));

      commands.push(strokeLine(padX + mmToPt(5), yFromTopMm(authTop + 30, 0), padX + mmToPt(65), yFromTopMm(authTop + 30, 0), "0.09 0.09 0.11"));
      commands.push(centerText(padX + mmToPt(35), yBaselineFromTopMm(authTop + 34, 7), 7, "Assinatura do Cliente", "0.04 0.04 0.04"));
      commands.push(strokeLine(padX + mmToPt(72), yFromTopMm(authTop + 30, 0), padX + mmToPt(100), yFromTopMm(authTop + 30, 0), "0.09 0.09 0.11"));
      commands.push(centerText(padX + mmToPt(86), yBaselineFromTopMm(authTop + 34, 7), 7, "Data: ___/___/____", "0.32 0.32 0.36"));

      const hasServiceItems = input.quote.items.some(i => itemKindLabel(i.unit) === "Serviço");
      const partsSubtotal = hasServiceItems
        ? input.quote.items
            .filter(i => itemKindLabel(i.unit) !== "Serviço")
            .reduce((sum, i) => sum + i.lineTotalCents, 0)
        : input.quote.subtotalCents;
      const laborSubtotal = hasServiceItems
        ? input.quote.items
            .filter(i => itemKindLabel(i.unit) === "Serviço")
            .reduce((sum, i) => sum + i.lineTotalCents, 0) + (input.quote.chargesCents || 0)
        : input.quote.chargesCents;

      // Right Column: Totals (height: 62mm)
      commands.push(fillRect(rightColX, yFromTopMm(totalsTop, 62), rightColWidth, mmToPt(62), "0.98 0.98 0.98"));
      commands.push(strokeRect(rightColX, yFromTopMm(totalsTop, 62), rightColWidth, mmToPt(62), "0.89 0.89 0.91"));

      commands.push(text(rightColX + mmToPt(4), yBaselineFromTopMm(totalsTop + 8, 7.5), 7.5, "Total Peças / Materiais:", "0.32 0.32 0.36"));
      commands.push(rightText(rightColX + rightColWidth - mmToPt(4), yBaselineFromTopMm(totalsTop + 8, 7.5), 7.5, money(partsSubtotal), "0.04 0.04 0.04"));

      commands.push(text(rightColX + mmToPt(4), yBaselineFromTopMm(totalsTop + 16, 7.5), 7.5, "Total Mão de Obra:", "0.32 0.32 0.36"));
      commands.push(rightText(rightColX + rightColWidth - mmToPt(4), yBaselineFromTopMm(totalsTop + 16, 7.5), 7.5, money(laborSubtotal), "0.04 0.04 0.04"));

      commands.push(text(rightColX + mmToPt(4), yBaselineFromTopMm(totalsTop + 24, 7.5), 7.5, "Serviços Terceiros / Frete:", "0.32 0.32 0.36"));
      commands.push(rightText(rightColX + rightColWidth - mmToPt(4), yBaselineFromTopMm(totalsTop + 24, 7.5), 7.5, money(input.quote.freightCents), "0.04 0.04 0.04"));

      if (input.quote.discountCents > 0) {
        commands.push(text(rightColX + mmToPt(4), yBaselineFromTopMm(totalsTop + 32, 7.5), 7.5, "Desconto Aplicado:", "0.09 0.64 0.29"));
        commands.push(rightText(rightColX + rightColWidth - mmToPt(4), yBaselineFromTopMm(totalsTop + 32, 7.5), 7.5, `-${money(input.quote.discountCents)}`, "0.09 0.64 0.29"));
      }

      // Red TOTAL GERAL Bar
      const redBarTop = totalsTop + 50;
      commands.push(fillRect(rightColX, yFromTopMm(redBarTop, 12), rightColWidth, mmToPt(12), "0.86 0.15 0.15"));
      commands.push(text(rightColX + mmToPt(4), yBaselineFromTopMm(redBarTop + 7.5, 9), 9, "TOTAL GERAL", "1 1 1"));
      commands.push(rightText(rightColX + rightColWidth - mmToPt(4), yBaselineFromTopMm(redBarTop + 8, 13), 13, money(input.quote.totalCents), "1 1 1"));
    }

    // 5. Discreet Footer (Every Page)
    commands.push(strokeLine(padX, yFromTopMm(288, 0), padX + contentWidth, yFromTopMm(288, 0), "0.91 0.91 0.93"));
    commands.push(text(padX, yBaselineFromTopMm(293, 7), 7, "Obrigado pela preferência! • Documento emitido via MegaDesk", "0.63 0.63 0.67"));
    commands.push(rightText(padX + contentWidth, yBaselineFromTopMm(293, 7), 7, `Página ${pageNumber} de ${totalPages}`, "0.63 0.63 0.67"));

    return commands.join("\n");
  });
}

/** Produces a self-contained, immutable PDF snapshot without fetching external assets. */
export function renderQuotePdf(input: QuotePdfInput): Buffer {
  assertInput(input);

  if (isRentalEventsQuote(input)) {
    const pages = rentalEventsQuotePages(input);
    return buildPdf(pages, null);
  }

  if (isAutomotiveQuote(input)) {
    const pages = automotiveQuotePages(input);
    return buildPdf(pages, null);
  }

  const isLetterhead = Boolean(input.template?.hasBackground && input.template?.backgroundBytes);
  const groups: QuotePdfItem[][] = [];
  if (input.quote.items.length <= 9) {
    groups.push(input.quote.items);
  } else {
    // Pagination rule: if > 9 items, break Page 1 (items 1 to 9) and Page 2 (subsequent items + totals)
    groups.push(input.quote.items.slice(0, 9));
    const remaining = input.quote.items.slice(9);
    const SUBSEQUENT_PAGE_SIZE = 14;
    for (let offset = 0; offset < remaining.length; offset += SUBSEQUENT_PAGE_SIZE) {
      groups.push(remaining.slice(offset, offset + SUBSEQUENT_PAGE_SIZE));
    }
  }

  const pages = groups.map((items, index) => {
    if (isLetterhead) {
      return letterheadOverlayPage(input, items, index + 1, groups.length).join("\n");
    }
    const commands = header(input, index + 1, groups.length);
    const table = itemTable(items, PAGE_HEIGHT - 190);
    commands.push(...table.commands);
    if (index === groups.length - 1) commands.push(...summary(input, Math.max(175, table.endY - 8)));
    commands.push(...footer(input));
    return commands.join("\n");
  });

  return buildPdf(pages, isLetterhead ? input.template?.backgroundBytes : null);
}
