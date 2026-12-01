/**
 * Copy text to the clipboard from a click handler. Returns true when it was
 * copied.
 *
 * The async Clipboard API is refused in some embedded and in-app browsers
 * (permission denied, or "Document is not focused"), so a refusal falls back
 * to the older select-and-copy command, which those browsers still allow
 * during a click.
 */
export async function copyText(value: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Refused: try the fallback below.
    }
  }
  return copyWithSelection(value);
}

function copyWithSelection(value: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  // Kept in the viewport (off-screen elements can scroll the page on focus).
  Object.assign(textarea.style, { position: "fixed", top: "0", left: "0", width: "1px", height: "1px", opacity: "0" });
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    textarea.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}
