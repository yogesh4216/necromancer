import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  badgeText,
  BADGE_LABEL,
  escapeXml,
  generateBadge,
} from './badge.js';

describe('escapeXml (property-based)', () => {
  it('escapes every XML-special character and never emits a raw one', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 50 }),
        (s) => {
          const escaped = escapeXml(s);
          // no raw special chars remain outside entities
          expect(escaped).not.toMatch(/["'&<>](?!(amp|lt|gt|quot|apos);)/);
          // round-trips through unescaping
          const unescaped = escaped
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&amp;/g, '&');
          expect(unescaped).toBe(s);
        },
      ),
    );
  });
});

describe('generateBadge', () => {
  it('is a well-formed SVG containing the status text', () => {
    fc.assert(
      fc.property(fc.constantFrom('verified', 'corrupted') as fc.Arbitrary<'verified' | 'corrupted'>, fc.option(fc.stringMatching(/^[a-z0-9-]{0,20}$/)), (status, pkg) => {
        const label = pkg ?? BADGE_LABEL;
        const svg = generateBadge(status, pkg ?? undefined);
        expect(svg.startsWith('<svg')).toBe(true);
        expect(svg.trim().endsWith('</svg>')).toBe(true);
        expect(svg).toContain(escapeXml(label));
        // Status text is always present; check each branch independently.
        if (status === 'verified') {
          expect(svg).toContain('✅');
        } else {
          expect(svg).toContain('❌');
        }
        expect(svg).toContain(badgeText(status));
        // positive width/height attributes
        const w = Number(/width="(\d+)"/.exec(svg)?.[1]);
        expect(w).toBeGreaterThan(0);
      }),
    );
  });

  it('verified and corrupted badges differ in colour and text', () => {
    const v = generateBadge('verified');
    const c = generateBadge('corrupted');
    expect(v).toContain('#3fb950');
    expect(c).toContain('#9b2226');
    expect(v).toContain('soul verified ✅');
    expect(c).toContain('soul corrupted ❌');
  });

  it('embeds an XML-escaped package label', () => {
    const svg = generateBadge('verified', 'pkg<&>"');
    expect(svg).toContain('pkg&lt;&amp;&gt;&quot;');
    // no raw unescaped special sequence of the label survives
    expect(svg).not.toContain('pkg<');
    expect(svg).toContain('pkg&lt;');
  });
});
