export const MAX_UNPACKED_BYTES = 200 * 1024;

export interface SizeCheck {
  ok: boolean;
  reason?: string;
}

/**
 * Guard the 200 KB unpacked-size limit. The boundary is inclusive:
 * exactly MAX_UNPACKED_BYTES passes, one byte over fails.
 */
export function checkUnpackedSize(unpackedSize: number): SizeCheck {
  if (unpackedSize < 0) {
    return { ok: false, reason: 'negative size reported' };
  }
  if (unpackedSize <= MAX_UNPACKED_BYTES) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: `unpacked size ${Math.round(unpackedSize / 1024)} KB exceeds the 200 KB limit`,
  };
}

export function totalExtractedSize(fileSizes: number[]): number {
  return fileSizes.reduce((sum, n) => sum + n, 0);
}
