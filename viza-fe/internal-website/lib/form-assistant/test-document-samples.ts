/**
 * Test-only synthetic supporting documents. Every name, number and booking
 * reference is invented; no real person's document is used. Each sample comes
 * in the form an applicant would really upload:
 * - flight ticket: a PDF with a text layer (airline e-ticket)
 * - hotel booking: a PNG screenshot
 * - bank statement: a scanned PDF (image only, no text layer)
 * - employment certificate (Chinese): a scanned PDF of a printed letter
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Renders lines of text onto a white page image, like a photo or scan. */
async function textImage(lines: string[], width = 1240): Promise<Buffer> {
  const lineHeight = 46;
  const height = 120 + lines.length * lineHeight;
  const text = lines.map((line, index) =>
    `<text x="60" y="${90 + index * lineHeight}" font-size="30" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, Arial, sans-serif">${escapeXml(line)}</text>`,
  ).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/>${text}</svg>`;
  return await sharp(Buffer.from(svg)).png().toBuffer();
}

async function scannedPdf(image: Buffer): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const png = await pdf.embedPng(image);
  const page = pdf.addPage([png.width / 2, png.height / 2]);
  page.drawImage(png, { x: 0, y: 0, width: png.width / 2, height: png.height / 2 });
  return await pdf.save();
}

export async function flightTicketPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const lines = [
    "ELECTRONIC TICKET ITINERARY / RECEIPT",
    "Passenger: TESTER/ALEX MR      Booking reference: QX7TST",
    "Ticket number: 999-0000000001",
    "",
    "Flight   From                      To                        Date          Dep    Arr",
    "SQ322    Singapore (SIN) T3        London Heathrow (LHR) T2  20 JAN 2027   23:35  06:10+1",
    "SQ317    London Heathrow (LHR) T2  Singapore (SIN) T3        03 FEB 2027   11:55  07:45+1",
    "",
    "Class: Economy    Baggage: 30kg",
  ];
  lines.forEach((line, index) => page.drawText(line, { x: 36, y: 790 - index * 18, size: 9, font }));
  return await pdf.save();
}

export async function hotelBookingPng(): Promise<Buffer> {
  return await textImage([
    "Booking confirmation",
    "Confirmation number: 4127-TEST-889",
    "Hotel: The Testwell Kensington",
    "Address: 12 Example Gardens, London SW7 4XX, United Kingdom",
    "Phone: +44 20 7946 0000",
    "Check-in: Thursday 21 January 2027",
    "Check-out: Wednesday 3 February 2027",
    "Guest: Alex Tester     1 room, 13 nights",
  ]);
}

export async function bankStatementScanPdf(): Promise<Uint8Array> {
  return await scannedPdf(await textImage([
    "EXAMPLE BANK PLC — ACCOUNT STATEMENT",
    "Account holder: ALEX TESTER",
    "Account number: **** **** 4821",
    "Statement date: 30 November 2026",
    "Currency: SGD",
    "",
    "Opening balance            32,150.00",
    "Salary credit 25 Nov        8,600.00",
    "Closing balance            38,412.57",
  ]));
}

export async function employmentCertificateScanPdf(): Promise<Uint8Array> {
  return await scannedPdf(await textImage([
    "在职证明",
    "",
    "兹证明 测试员（护照号 略）为我公司正式员工，",
    "自 2021 年 3 月 1 日起在我公司任职，现任高级软件工程师。",
    "月薪人民币 28,000 元。",
    "",
    "单位名称：示例科技（上海）有限公司",
    "单位地址：上海市浦东新区示例路 100 号",
    "联系电话：021-5555 0100",
    "2026 年 12 月 1 日",
  ]));
}
