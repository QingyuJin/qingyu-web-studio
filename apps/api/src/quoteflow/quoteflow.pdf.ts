import { existsSync } from "node:fs";
import { resolve } from "node:path";
import PDFDocument from "pdfkit";
import type { PublicQuote } from "./quoteflow.types.js";

const money = (n: number) => new Intl.NumberFormat("zh-TW", { maximumFractionDigits: 2 }).format(n);
export async function buildQuotePdf(quote: PublicQuote): Promise<Buffer> {
  const font = [resolve("assets/NotoSansTC-Regular.otf"), resolve("apps/api/assets/NotoSansTC-Regular.otf")].find(existsSync);
  if (!font) throw new Error("QUOTEFLOW_PDF_FONT_MISSING");
  // Initialize with our bundled font so serverless tracing need not include PDFKit's dynamic standard fonts.
  const doc = new PDFDocument({ font, size: "A4", margin: 46, bufferPages: true, info: { Title: `${quote.quote_number} V${quote.version} ${quote.snapshot.title}`, Author: quote.snapshot.company.name } });
  doc.font(font);
  const chunks: Buffer[] = [];
  const completed = new Promise<Buffer>((resolveBuffer, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolveBuffer(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const s = quote.snapshot;
  const width = 503;
  let y = 46;
  const line = (text: string, x: number, top: number, size: number, w: number, align: "left" | "right" = "left") => {
    if (align === "right") while (size > 7 && doc.font(font).fontSize(size).widthOfString(text) > w) size -= 0.5;
    doc.font(font).fontSize(size).fillColor("#193b33").text(text, x, top, { width: w, align, lineGap: 3 });
  };
  const page = () => { doc.addPage(); doc.font(font); y = 50; const heading = `${s.company.name}  ${quote.quote_number} / V${quote.version}`; line(heading, 46, y, 10, width); y += doc.fontSize(10).heightOfString(heading, { width, lineGap: 3 }) + 20; };
  const room = (height: number) => { if (y + height > 748) page(); };
  const paragraph = (text: string, size = 10) => {
    // Split by measured line width; even a long unbroken description paginates.
    let current = "";
    for (const char of text) {
      if (char === "\n" || doc.font(font).fontSize(size).widthOfString(current + char) > width) {
        room(size + 9); line(current, 46, y, size, width); y += size + 9; current = char === "\n" ? "" : char;
      } else current += char;
    }
    if (current) { room(size + 9); line(current, 46, y, size, width); y += size + 9; }
  };
  doc.roundedRect(46, 43, 48, 48, 8).fill("#193b33");
  doc.fillColor("#ffffff").fontSize(s.company.logo_text.length > 4 ? 9 : 14).text(s.company.logo_text, 49, 51, { width: 42, align: "center" });
  const companySize = s.company.name.length > 13 ? 12 : s.company.name.length > 8 ? 16 : 22;
  const companyHeight = doc.font(font).fontSize(companySize).heightOfString(s.company.name, { width: 285, lineGap: 3 });
  line(s.company.name, 108, 44, companySize, 285);
  line("正式報價單", 407, 49, 15, 140, "right");
  line(s.company.phone, 108, 44 + companyHeight + 7, 9, 250);
  y = Math.max(116, 44 + companyHeight + 42);
  paragraph(s.title, 21); y += 12;
  paragraph(`${quote.quote_number}  /  V${quote.version}    報價日期 ${quote.created_at.slice(0, 10)}`);
  paragraph(`有效期限 ${s.valid_until}    金額幣別 TWD`);
  y += 12;
  paragraph(`客戶  ${s.customer.name}  ${s.customer.contact_name}`);
  if (s.customer.tax_id) paragraph(`統編  ${s.customer.tax_id}`);
  if (s.customer.address) paragraph(`地址  ${s.customer.address}`);
  y += 14;
  let section = "";
  const sections = [...new Set(s.items.map((item) => item.section))];
  for (const item of sections.flatMap((name) => s.items.filter((item) => item.section === name))) {
    if (item.section !== section) {
      const sectionHeight = doc.font(font).fontSize(10).heightOfString(item.section, { width: width - 16, lineGap: 3 }) + 14;
      room(sectionHeight + 65); section = item.section;
      doc.rect(46, y, width, sectionHeight).fill("#edf1ec"); line(section, 54, y + 6, 10, width - 16); y += sectionHeight + 12;
    }
    const nameHeight = doc.font(font).fontSize(11).heightOfString(item.name, { width: 270, lineGap: 3 });
    room(Math.max(65, nameHeight + 45));
    line(item.name, 46, y, 11, 270);
    line(money(item.subtotal), 420, y, 11, 129, "right"); y += Math.max(23, nameHeight + 6);
    paragraph(`${money(item.quantity)} ${item.unit} × NT$${money(item.unit_price)}${item.discount ? `  折扣 NT$${money(item.discount)}` : ""}  稅額 NT$${money(item.tax)}`, 9);
    if (item.description) paragraph(item.description, 9);
    doc.moveTo(46, y + 5).lineTo(549, y + 5).lineWidth(0.4).strokeColor("#dbe2dc").stroke(); y += 20;
  }
  room(130); y += 8;
  for (const [label, value] of [["未稅小計", s.subtotal], ["稅額", s.tax], ["含稅總價", s.total]] as const) {
    line(label, 270, y, label === "含稅總價" ? 14 : 10, 130);
    line(`NT$${money(value)}`, 398, y, label === "含稅總價" ? 18 : 11, 151, "right"); y += 31;
  }
  y += 16; room(65); paragraph("付款條件", 12); paragraph(s.payment_terms);
  if (s.notes) { y += 12; room(55); paragraph("備註", 12); paragraph(s.notes); }
  y += 16; paragraph(`${s.company.name}  ${s.company.tax_id ? `統編 ${s.company.tax_id}` : ""}`, 9);
  paragraph(s.company.address, 9);
  const count = doc.bufferedPageRange().count;
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    line(`${quote.quote_number} · V${quote.version}    ${i + 1} / ${count}`, 46, 777, 8, width, "right");
  }
  doc.end();
  return completed;
}
