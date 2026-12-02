import { describe, expect, test } from "vitest";
import {
  acceptFormatLabels,
  fileMatchesAccept,
  formatAcceptHint,
  formatRejectedFileTypeMessage,
  formatUploadSizeLimit,
} from "./upload-accept";

const MB = 1024 * 1024;

describe("acceptFormatLabels", () => {
  test("merges extensions and MIME types into one label each, in accept order", () => {
    expect(acceptFormatLabels(".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp")).toEqual(["JPG", "PNG", "WebP"]);
    expect(acceptFormatLabels("application/pdf,image/jpeg,image/png")).toEqual(["PDF", "JPG", "PNG"]);
    expect(acceptFormatLabels(".pdf,.doc,.docx")).toEqual(["PDF", "DOC", "DOCX"]);
  });

  test("returns nothing for an empty accept list", () => {
    expect(acceptFormatLabels("")).toEqual([]);
    expect(acceptFormatLabels(undefined)).toEqual([]);
  });
});

describe("formatAcceptHint", () => {
  test("photo lists images only", () => {
    const accept = ".jpg,.jpeg,.png,.webp";
    expect(formatAcceptHint({ accept, maxBytes: 50 * MB, isZh: true })).toBe("支持 JPG、PNG、WebP · 不超过 50 MB");
    expect(formatAcceptHint({ accept, maxBytes: 50 * MB, isZh: false })).toBe("JPG, PNG or WebP · Up to 50 MB");
  });

  test("PDF-only upload says PDF", () => {
    expect(formatAcceptHint({ accept: ".pdf,application/pdf", maxBytes: 2 * MB, isZh: true })).toBe("支持 PDF · 不超过 2 MB");
    expect(formatAcceptHint({ accept: ".pdf,application/pdf", maxBytes: 2 * MB, isZh: false })).toBe("PDF · Up to 2 MB");
  });

  test("omits the size when none is given", () => {
    expect(formatAcceptHint({ accept: ".pdf,.docx", isZh: false })).toBe("PDF or DOCX");
  });
});

describe("formatUploadSizeLimit", () => {
  test("formats MB and KB", () => {
    expect(formatUploadSizeLimit(50 * MB)).toBe("50 MB");
    expect(formatUploadSizeLimit(240 * 1024)).toBe("240 KB");
    expect(formatUploadSizeLimit(1.5 * MB)).toBe("1.5 MB");
  });
});

describe("fileMatchesAccept", () => {
  test("matches by extension, case-insensitively, including jpg/jpeg aliases", () => {
    expect(fileMatchesAccept({ name: "photo.JPEG", type: "" }, ".jpg,.png")).toBe(true);
    expect(fileMatchesAccept({ name: "scan.pdf", type: "" }, ".jpg,.png")).toBe(false);
  });

  test("matches by MIME type and MIME wildcard", () => {
    expect(fileMatchesAccept({ name: "blob", type: "application/pdf" }, "application/pdf")).toBe(true);
    expect(fileMatchesAccept({ name: "x", type: "image/png" }, "image/*")).toBe(true);
    expect(fileMatchesAccept({ name: "x.doc", type: "application/msword" }, "image/*")).toBe(false);
  });

  test("allows anything when accept is empty", () => {
    expect(fileMatchesAccept({ name: "notes.txt", type: "text/plain" }, "")).toBe(true);
  });
});

describe("formatRejectedFileTypeMessage", () => {
  test("names the accepted formats", () => {
    expect(formatRejectedFileTypeMessage(".jpg,.png", true)).toBe("不支持该文件格式。此处仅接受 JPG、PNG。");
    expect(formatRejectedFileTypeMessage(".jpg,.png", false)).toBe("This file type isn't supported here. Please upload JPG or PNG.");
  });
});
