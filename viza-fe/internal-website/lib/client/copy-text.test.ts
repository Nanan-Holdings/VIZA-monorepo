import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./copy-text";

function stubClipboard(writeText: ((value: string) => Promise<void>) | undefined) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: writeText ? { writeText } : undefined,
  });
}

function stubExecCommand(result: boolean) {
  const execCommand = vi.fn(() => result);
  Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
  return execCommand;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("copyText", () => {
  it("uses the Clipboard API when it is allowed", async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    const execCommand = stubExecCommand(true);
    await expect(copyText("hello")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("falls back to select-and-copy when the Clipboard API is refused", async () => {
    stubClipboard(async () => {
      throw new DOMException("Document is not focused.", "NotAllowedError");
    });
    const execCommand = stubExecCommand(true);
    await expect(copyText("secret-value")).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
    // The temporary text box is removed again.
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("falls back when there is no Clipboard API, and reports a failed copy", async () => {
    stubClipboard(undefined);
    stubExecCommand(false);
    await expect(copyText("x")).resolves.toBe(false);
  });
});
