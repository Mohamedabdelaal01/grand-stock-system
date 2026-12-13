/**
 * What a printed QR label encodes: GRAND:<serial>:<qr token>. It holds no URL, so labels already
 * stuck on furniture keep scanning after any change of domain. The scanner (parseScan) also
 * accepts the older URL labels (…/u/<token>).
 */
export function qrPayload(serial: string, qrToken: string): string {
  return `GRAND:${serial}:${qrToken}`;
}
