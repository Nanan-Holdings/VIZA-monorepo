import "server-only";

/**
 * Headers for calls to the agent-backend passport OCR endpoint. The backend
 * only spends OCR credit on calls that carry VIZA's service key
 * (PASSPORT_SCAN_SERVICE_KEY, server-side only; never NEXT_PUBLIC_).
 */
export function passportScanHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = process.env.PASSPORT_SCAN_SERVICE_KEY?.trim();
  if (key) headers["x-viza-service-key"] = key;
  return headers;
}
