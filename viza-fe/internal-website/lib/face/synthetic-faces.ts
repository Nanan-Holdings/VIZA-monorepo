/**
 * Synthetic, drawn faces for face-match tests. Every image is generated from
 * a few numbers, so no real person's photo is ever used or sent anywhere.
 *
 * A "person" is a set of fixed facial traits (face shape, eye spacing, nose,
 * hair, glasses...). A "pose" changes only what varies between two photos of
 * the same person: position, size, slight tilt, background, expression.
 */
import sharp from "sharp";

export interface SyntheticPerson {
  skin: string;
  hair: string;
  hairStyle: "short" | "long" | "bald" | "bun";
  faceRx: number;
  faceRy: number;
  eyeGap: number;
  eyeY: number;
  eyeSize: number;
  noseLength: number;
  mouthWidth: number;
  browTilt: number;
  glasses: boolean;
  beard: boolean;
  mole: boolean;
}

export interface SyntheticPose {
  dx?: number;
  dy?: number;
  scale?: number;
  rotate?: number;
  background?: string;
  smile?: number;
}

export const PERSON_A: SyntheticPerson = {
  skin: "#e9b98f",
  hair: "#2b1d14",
  hairStyle: "short",
  faceRx: 92,
  faceRy: 122,
  eyeGap: 74,
  eyeY: -18,
  eyeSize: 11,
  noseLength: 38,
  mouthWidth: 54,
  browTilt: 0,
  glasses: true,
  beard: false,
  mole: true,
};

export const PERSON_B: SyntheticPerson = {
  skin: "#8d5a3b",
  hair: "#b8b8b8",
  hairStyle: "bald",
  faceRx: 112,
  faceRy: 108,
  eyeGap: 56,
  eyeY: -6,
  eyeSize: 7,
  noseLength: 52,
  mouthWidth: 78,
  browTilt: 9,
  glasses: false,
  beard: true,
  mole: false,
};

export const PERSON_C: SyntheticPerson = {
  skin: "#f6d7c3",
  hair: "#c8642a",
  hairStyle: "long",
  faceRx: 82,
  faceRy: 116,
  eyeGap: 66,
  eyeY: -26,
  eyeSize: 14,
  noseLength: 30,
  mouthWidth: 44,
  browTilt: -7,
  glasses: false,
  beard: false,
  mole: false,
};

function hairSvg(p: SyntheticPerson): string {
  const top = -p.faceRy;
  if (p.hairStyle === "bald") {
    return `<path d="M ${-p.faceRx} ${-10} q -8 -30 6 -48" stroke="${p.hair}" stroke-width="12" fill="none"/>` +
      `<path d="M ${p.faceRx} ${-10} q 8 -30 -6 -48" stroke="${p.hair}" stroke-width="12" fill="none"/>`;
  }
  if (p.hairStyle === "long") {
    // Only the fringe sits over the face; the rest is drawn behind it.
    return `<path d="M ${-p.faceRx - 6} ${top + 70} Q 0 ${top - 40} ${p.faceRx + 6} ${top + 70} Q 0 ${top + 30} ${-p.faceRx - 6} ${top + 70} Z" fill="${p.hair}"/>`;
  }
  if (p.hairStyle === "bun") {
    return `<circle cx="0" cy="${top - 30}" r="34" fill="${p.hair}"/>` +
      `<ellipse cx="0" cy="${top + 18}" rx="${p.faceRx + 4}" ry="40" fill="${p.hair}"/>`;
  }
  return `<ellipse cx="0" cy="${top + 22}" rx="${p.faceRx + 8}" ry="46" fill="${p.hair}"/>`;
}

function faceSvg(p: SyntheticPerson, smile: number): string {
  const eyeX = p.eyeGap / 2;
  const browY = p.eyeY - p.eyeSize - 14;
  const mouthY = p.eyeY + p.noseLength + 42;
  const glasses = p.glasses
    ? `<g stroke="#222" stroke-width="5" fill="none"><circle cx="${-eyeX}" cy="${p.eyeY}" r="${p.eyeSize + 15}"/><circle cx="${eyeX}" cy="${p.eyeY}" r="${p.eyeSize + 15}"/><line x1="${-eyeX + p.eyeSize + 15}" y1="${p.eyeY}" x2="${eyeX - p.eyeSize - 15}" y2="${p.eyeY}"/></g>`
    : "";
  const beard = p.beard
    ? `<path d="M ${-p.faceRx * 0.8} ${mouthY - 30} Q 0 ${p.faceRy + 40} ${p.faceRx * 0.8} ${mouthY - 30} Q 0 ${mouthY + 10} ${-p.faceRx * 0.8} ${mouthY - 30} Z" fill="${p.hair}" opacity="0.92"/>`
    : "";
  const mole = p.mole ? `<circle cx="${eyeX + 18}" cy="${mouthY - 12}" r="4.5" fill="#4a2a1a"/>` : "";
  const backHair = p.hairStyle === "long"
    ? `<path d="M ${-p.faceRx - 24} ${p.faceRy + 30} L ${-p.faceRx - 22} ${-p.faceRy + 30} Q 0 ${-p.faceRy - 60} ${p.faceRx + 22} ${-p.faceRy + 30} L ${p.faceRx + 24} ${p.faceRy + 30} Z" fill="${p.hair}"/>`
    : "";
  return [
    backHair,
    `<ellipse cx="${-p.faceRx}" cy="${p.eyeY + 10}" rx="14" ry="24" fill="${p.skin}"/>`,
    `<ellipse cx="${p.faceRx}" cy="${p.eyeY + 10}" rx="14" ry="24" fill="${p.skin}"/>`,
    `<ellipse cx="0" cy="0" rx="${p.faceRx}" ry="${p.faceRy}" fill="${p.skin}"/>`,
    hairSvg(p),
    `<g fill="#fff"><ellipse cx="${-eyeX}" cy="${p.eyeY}" rx="${p.eyeSize + 6}" ry="${p.eyeSize}"/><ellipse cx="${eyeX}" cy="${p.eyeY}" rx="${p.eyeSize + 6}" ry="${p.eyeSize}"/></g>`,
    `<g fill="#3b2a20"><circle cx="${-eyeX}" cy="${p.eyeY}" r="${p.eyeSize * 0.6}"/><circle cx="${eyeX}" cy="${p.eyeY}" r="${p.eyeSize * 0.6}"/></g>`,
    `<g stroke="${p.hairStyle === "bald" ? "#555" : p.hair}" stroke-width="6" stroke-linecap="round"><line x1="${-eyeX - 16}" y1="${browY + p.browTilt}" x2="${-eyeX + 14}" y2="${browY - p.browTilt}"/><line x1="${eyeX - 14}" y1="${browY - p.browTilt}" x2="${eyeX + 16}" y2="${browY + p.browTilt}"/></g>`,
    `<path d="M 0 ${p.eyeY + 8} L -10 ${p.eyeY + p.noseLength} L 8 ${p.eyeY + p.noseLength}" stroke="#7a4a30" stroke-width="4" fill="none"/>`,
    beard,
    `<path d="M ${-p.mouthWidth / 2} ${mouthY} Q 0 ${mouthY + smile} ${p.mouthWidth / 2} ${mouthY}" stroke="#8a2f2f" stroke-width="6" fill="none" stroke-linecap="round"/>`,
    mole,
    glasses,
  ].join("");
}

function placedFace(p: SyntheticPerson, cx: number, cy: number, pose: SyntheticPose): string {
  const scale = pose.scale ?? 1;
  const rotate = pose.rotate ?? 0;
  return `<g transform="translate(${cx + (pose.dx ?? 0)} ${cy + (pose.dy ?? 0)}) rotate(${rotate}) scale(${scale})">` +
    `<path d="M -150 330 Q -150 170 0 165 Q 150 170 150 330 Z" fill="#41607a"/>` +
    `<rect x="-24" y="100" width="48" height="80" fill="${p.skin}"/>` +
    faceSvg(p, pose.smile ?? 14) +
    `</g>`;
}

/** A 480x600 head-and-shoulders portrait of one synthetic person. */
export async function portraitPng(person: SyntheticPerson, pose: SyntheticPose = {}): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600"><rect width="100%" height="100%" fill="${pose.background ?? "#f2f2f2"}"/>${placedFace(person, 240, 280, pose)}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** Two different synthetic people side by side in one photo. */
export async function groupPhotoPng(left: SyntheticPerson, right: SyntheticPerson): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="100%" height="100%" fill="#e8eef2"/>${placedFace(left, 230, 280, { scale: 0.85 })}${placedFace(right, 670, 280, { scale: 0.85 })}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** A picture with no face in it: a simple landscape. */
export async function noFacePng(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600"><rect width="100%" height="100%" fill="#a8d4f0"/><circle cx="380" cy="110" r="50" fill="#f7d34a"/><path d="M 0 420 L 140 250 L 260 400 L 360 290 L 480 420 Z" fill="#6b8f5a"/><rect y="420" width="480" height="180" fill="#4f7a3a"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * A passport data page (ICAO 9303 specimen text) with the given synthetic
 * person's face in the photo box, like the passport image face match reads.
 */
export async function passportPagePng(person: SyntheticPerson): Promise<Buffer> {
  const lines = [
    "PASSPORT   Type P   Code UTO   No. L898902C3",
    "Surname: ERIKSSON",
    "Given names: ANNA MARIA",
    "Nationality: UTOPIAN   Sex: F",
    "Date of birth: 12 AUG 1974",
    "Date of expiry: 15 APR 2032",
  ];
  const mrz = [
    "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
    "L898902C36UTO7408122F3204153ZE184226B<<<<<16",
  ];
  const text = lines
    .map((line, index) => `<text x="330" y="${70 + index * 40}" font-family="Arial, sans-serif" font-size="22">${escapeXml(line)}</text>`)
    .join("") + mrz
    .map((line, index) => `<text x="30" y="${470 + index * 40}" font-family="Consolas, 'Courier New', monospace" font-size="27">${escapeXml(line)}</text>`)
    .join("");
  const photo = `<svg x="30" y="40" width="270" height="340" viewBox="0 0 480 600"><rect width="480" height="600" fill="#eef1f4"/>${placedFace(person, 240, 280, {})}</svg>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="560"><rect width="100%" height="100%" fill="#f4f1e8"/>${photo}${text}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
