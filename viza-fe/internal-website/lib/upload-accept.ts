/**
 * Upload format hints and drop filtering derived from an `accept` string.
 *
 * Every upload hint ("PDF, JPG or PNG · Up to 50 MB") must come from the same
 * `accept` list the file input uses, so the hint can never promise a format the
 * upload refuses. Drag-and-drop ignores `accept`, so drops are checked here too.
 */

/** Server-side cap in `uploadApplicationDocument` (Storage bucket limit). */
export const APPLICATION_DOCUMENT_MAX_BYTES = 50 * 1024 * 1024;

type UploadFormat = {
  label: string;
  extensions: readonly string[];
  mimeTypes: readonly string[];
};

const UPLOAD_FORMATS: readonly UploadFormat[] = [
  { label: "PDF", extensions: [".pdf"], mimeTypes: ["application/pdf"] },
  { label: "JPG", extensions: [".jpg", ".jpeg"], mimeTypes: ["image/jpeg", "image/jpg", "image/pjpeg"] },
  { label: "PNG", extensions: [".png"], mimeTypes: ["image/png"] },
  { label: "WebP", extensions: [".webp"], mimeTypes: ["image/webp"] },
  { label: "HEIC", extensions: [".heic", ".heif"], mimeTypes: ["image/heic", "image/heif"] },
  { label: "DOC", extensions: [".doc"], mimeTypes: ["application/msword"] },
  {
    label: "DOCX",
    extensions: [".docx"],
    mimeTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  },
  { label: "JSON", extensions: [".json"], mimeTypes: ["application/json"] },
];

function acceptTokens(accept: string | null | undefined): string[] {
  return (accept ?? "")
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

function formatForToken(token: string): UploadFormat | undefined {
  return UPLOAD_FORMATS.find(
    (format) => format.extensions.includes(token) || format.mimeTypes.includes(token)
  );
}

/** Display labels for an accept string, in the order they first appear. */
export function acceptFormatLabels(accept: string | null | undefined): string[] {
  const labels: string[] = [];
  for (const token of acceptTokens(accept)) {
    const label = formatForToken(token)?.label ?? (token.startsWith(".") ? token.slice(1).toUpperCase() : null);
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/**
 * Mirrors the browser's `accept` matching: a file passes when its extension or
 * MIME type matches any token. An empty accept list allows everything.
 */
export function fileMatchesAccept(
  file: { name: string; type: string },
  accept: string | null | undefined
): boolean {
  const tokens = acceptTokens(accept);
  if (tokens.length === 0) return true;
  const extension = fileExtension(file.name);
  const mimeType = file.type.trim().toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith(".")) {
      if (token === extension) return true;
      // ".jpg" also covers ".jpeg" files and vice versa.
      return Boolean(extension) && formatForToken(token)?.extensions.includes(extension) === true;
    }
    if (!mimeType) return false;
    if (token.endsWith("/*")) return mimeType.startsWith(token.slice(0, -1));
    return token === mimeType;
  });
}

function joinLabels(labels: string[], isZh: boolean): string {
  if (isZh) return labels.join("、");
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
}

/** "50 MB", "2 MB", "240 KB". */
export function formatUploadSizeLimit(maxBytes: number): string {
  if (maxBytes < 1024 * 1024) return `${Math.round(maxBytes / 1024)} KB`;
  const megabytes = maxBytes / (1024 * 1024);
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`;
}

/**
 * Hint shown under the drop label, e.g. "支持 JPG、PNG、WebP · 不超过 50 MB" or
 * "JPG, PNG or WebP · Up to 50 MB".
 */
export function formatAcceptHint(input: {
  accept: string | null | undefined;
  maxBytes?: number | null;
  isZh: boolean;
}): string {
  const labels = acceptFormatLabels(input.accept);
  const parts: string[] = [];
  if (labels.length > 0) {
    parts.push(input.isZh ? `支持 ${joinLabels(labels, true)}` : joinLabels(labels, false));
  }
  if (input.maxBytes && input.maxBytes > 0) {
    const size = formatUploadSizeLimit(input.maxBytes);
    parts.push(input.isZh ? `不超过 ${size}` : `Up to ${size}`);
  }
  return parts.join(" · ");
}

/** Message shown when a dropped file is outside the accept list. */
export function formatRejectedFileTypeMessage(
  accept: string | null | undefined,
  isZh: boolean
): string {
  const labels = acceptFormatLabels(accept);
  if (labels.length === 0) {
    return isZh ? "不支持该文件格式，请换一个文件。" : "This file type isn't supported. Please choose another file.";
  }
  return isZh
    ? `不支持该文件格式。此处仅接受 ${joinLabels(labels, true)}。`
    : `This file type isn't supported here. Please upload ${joinLabels(labels, false)}.`;
}
