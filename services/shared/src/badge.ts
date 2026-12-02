export type BadgeStatus = 'verified' | 'corrupted';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/** XML-escape arbitrary text so it can be embedded in SVG safely. */
export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

const CHAR_WIDTH = 7.2; // approx per char at 11px font
const PADDING = 10;

function textWidth(text: string, extra = 0): number {
  return Math.max(30, Math.ceil(text.length * CHAR_WIDTH) + PADDING + extra);
}

export const BADGE_LABEL = 'resurrected by necromancer';

export function badgeText(status: BadgeStatus): string {
  return status === 'verified'
    ? 'soul verified ✅'
    : 'soul corrupted ❌';
}

const COLORS: Record<BadgeStatus, { left: string; right: string }> = {
  verified: { left: '#2d2d2d', right: '#3fb950' },
  corrupted: { left: '#2d2d2d', right: '#9b2226' },
};

/**
 * Pure flat SVG badge: a label block plus a status block.
 * Well-formed for any input text because every string is XML-escaped.
 */
export function generateBadge(status: BadgeStatus, packageLabel?: string): string {
  const label = packageLabel === undefined ? BADGE_LABEL : packageLabel;
  const value = badgeText(status);
  const lw = textWidth(label);
  const vw = textWidth(value, 4);
  const w = lw + vw;
  const h = 20;
  const { left, right } = COLORS[status];

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" role="img" aria-label="${escapeXml(`${label}: ${value}`)}">`,
    `  <title>${escapeXml(`${label}: ${value}`)}</title>`,
    `  <rect width="${lw}" height="${h}" rx="3" fill="${left}"/>`,
    `  <rect x="${lw}" width="${vw}" height="${h}" rx="3" fill="${right}"/>`,
    `  <g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">`,
    `    <text x="${lw / 2}" y="14">${escapeXml(label)}</text>`,
    `    <text x="${lw + vw / 2}" y="14">${escapeXml(value)}</text>`,
    '  </g>',
    '</svg>',
  ].join('\n');
}
