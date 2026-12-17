/**
 * Synthetic passport images for OCR tests. The holder is invented and the
 * face is drawn, so no real document or person is used. The MRZ check digits
 * are computed here, so a test can also print a deliberately wrong one.
 *
 * Not the ICAO specimen on purpose: that specimen is widely published, so a
 * model could "complete" a cut-off MRZ from memory instead of reading it.
 */
import sharp from "sharp";
import { PERSON_C, portraitPng } from "@/lib/face/synthetic-faces";

export const HOLDER = {
  surname: "TESTERWALD",
  givenNames: "MAYA LIN",
  passportNumber: "X47Q20915",
  nationality: "UTO",
  dateOfBirth: "1991-03-07",
  expiryDate: "2033-11-20",
  issueDate: "2023-11-21",
  sex: "F",
} as const;

function charValue(character: string): number {
  if (/[0-9]/.test(character)) return Number(character);
  if (/[A-Z]/.test(character)) return character.charCodeAt(0) - 55;
  return 0;
}

export function checkDigit(value: string): string {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let index = 0; index < value.length; index += 1) sum += charValue(value[index]) * weights[index % 3];
  return String(sum % 10);
}

function yymmdd(iso: string): string {
  return iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
}

/** The two TD3 MRZ lines; `wrongPassportCheckDigit` prints a bad digit after the number. */
export function holderMrz(options: { wrongPassportCheckDigit?: boolean } = {}): [string, string] {
  const line1 = `P<${HOLDER.nationality}${HOLDER.surname}<<${HOLDER.givenNames.replace(/ /g, "<")}`.padEnd(44, "<");
  const number = HOLDER.passportNumber;
  const numberDigit = options.wrongPassportCheckDigit
    ? String((Number(checkDigit(number)) + 3) % 10)
    : checkDigit(number);
  const dob = yymmdd(HOLDER.dateOfBirth);
  const expiry = yymmdd(HOLDER.expiryDate);
  const personal = "<".repeat(14);
  const body = `${number}${numberDigit}${HOLDER.nationality}${dob}${checkDigit(dob)}${HOLDER.sex}${expiry}${checkDigit(expiry)}${personal}${checkDigit(personal)}`;
  const composite = checkDigit(body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43));
  return [line1, `${body}${composite}`];
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A 1100x640 passport data page. */
export async function passportPage(options: { wrongPassportCheckDigit?: boolean } = {}): Promise<Buffer> {
  const printed = [
    ["Type / Type", "P", "Code / Code", HOLDER.nationality, "Passport No. / No.", HOLDER.passportNumber],
    ["Surname / Nom", HOLDER.surname],
    ["Given names / Prénoms", HOLDER.givenNames],
    ["Nationality / Nationalité", "UTOPIAN"],
    ["Date of birth / Date de naissance", "07 MAR 1991", "Sex / Sexe", HOLDER.sex],
    ["Place of birth / Lieu de naissance", "ZENITH"],
    ["Date of issue / Date de délivrance", "21 NOV 2023"],
    ["Date of expiry / Date d'expiration", "20 NOV 2033"],
  ];
  const text = printed
    .map((row, index) => {
      const y = 92 + index * 46;
      const parts: string[] = [];
      for (let column = 0; column < row.length; column += 2) {
        const x = 360 + column * 120;
        parts.push(`<text x="${x}" y="${y - 16}" font-family="Arial, sans-serif" font-size="13" fill="#555">${escapeXml(row[column])}</text>`);
        parts.push(`<text x="${x}" y="${y + 4}" font-family="Arial, sans-serif" font-size="21" font-weight="bold">${escapeXml(row[column + 1])}</text>`);
      }
      return parts.join("");
    })
    .join("");
  const mrz = holderMrz(options)
    .map((line, index) => `<text x="40" y="${560 + index * 44}" font-family="Consolas, 'Courier New', monospace" font-size="31" letter-spacing="1">${escapeXml(line)}</text>`)
    .join("");
  const header = `<text x="40" y="42" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#3a4a6b">REPUBLIC OF UTOPIA · PASSPORT · PASSEPORT</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="640"><rect width="100%" height="100%" fill="#efe9dc"/><rect x="10" y="10" width="1080" height="620" fill="none" stroke="#c9bfa8" stroke-width="3"/>${header}${text}${mrz}</svg>`;
  const photo = await sharp(await portraitPng(PERSON_C, { background: "#e9edf1" })).resize(280, 350).png().toBuffer();
  return sharp(Buffer.from(svg)).composite([{ input: photo, left: 50, top: 70 }]).png().toBuffer();
}

/** The page photographed at an angle. */
export async function tilted(page: Buffer): Promise<Buffer> {
  return sharp(page).rotate(9, { background: "#5a5a5a" }).png().toBuffer();
}

/** A bright glare patch over the printed fields (the MRZ stays clear). */
export async function glare(page: Buffer): Promise<Buffer> {
  const patch = `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="640"><defs><radialGradient id="g" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff" stop-opacity="0.97"/><stop offset="0.6" stop-color="#fff" stop-opacity="0.8"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><ellipse cx="620" cy="210" rx="260" ry="150" fill="url(#g)"/></svg>`;
  return sharp(page).composite([{ input: Buffer.from(patch) }]).png().toBuffer();
}

/** A small, soft photo: about a third of the size, then JPEG-compressed. */
export async function lowResolution(page: Buffer): Promise<Buffer> {
  return sharp(page).resize(400).blur(0.6).jpeg({ quality: 45 }).toBuffer();
}

/**
 * Only the left part of the page was photographed: the MRZ is cut after
 * about 22 characters, so the expiry date and its check digit are missing.
 */
export async function leftHalf(page: Buffer): Promise<Buffer> {
  return sharp(page).extract({ left: 0, top: 0, width: 470, height: 640 }).png().toBuffer();
}

/** Only the top half was photographed: no MRZ at all. */
export async function topHalf(page: Buffer): Promise<Buffer> {
  return sharp(page).extract({ left: 0, top: 0, width: 1100, height: 330 }).png().toBuffer();
}

/** Not a passport: a shop receipt. */
export async function receipt(): Promise<Buffer> {
  const lines = [
    "SUNNY CAFE",
    "12 Harbour Road",
    "--------------------------",
    "Flat white          4.50",
    "Croissant           3.20",
    "Orange juice        3.80",
    "--------------------------",
    "TOTAL              11.50",
    "CARD **** 4821",
    "Thank you!",
  ];
  const text = lines
    .map((line, index) => `<text x="40" y="${70 + index * 44}" font-family="Consolas, 'Courier New', monospace" font-size="26">${escapeXml(line)}</text>`)
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="560"><rect width="100%" height="100%" fill="#fbfbf6"/>${text}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
