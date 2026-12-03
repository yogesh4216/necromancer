import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isValidJobId, publicStatus, toJobView } from './logic.js';

describe('publicStatus', () => {
  it('passes terminal statuses through and maps FAILED_EXHUME to FAILED', () => {
    expect(publicStatus('RESURRECTED')).toBe('RESURRECTED');
    expect(publicStatus('SOUL_CORRUPTED')).toBe('SOUL_CORRUPTED');
    expect(publicStatus('REJECTED_OVERSIZE')).toBe('REJECTED_OVERSIZE');
    expect(publicStatus('FAILED')).toBe('FAILED');
    expect(publicStatus('FAILED_EXHUME')).toBe('FAILED');
  });

  it('treats in-flight internal statuses (RUNNING, EXHUMED, unknown) as RUNNING', () => {
    for (const s of ['RUNNING', 'EXHUMED', undefined, 'SOMETHING_NEW']) {
      expect(publicStatus(s)).toBe('RUNNING');
    }
  });
});

describe('toJobView', () => {
  it('reports the recorded step while running', () => {
    expect(
      toJobView({ jobId: 'a', packageName: 'hoek', status: 'RUNNING', currentStep: 'resurrect' }),
    ).toEqual({ jobId: 'a', packageName: 'hoek', status: 'RUNNING', step: 'resurrect' });
  });

  it('falls back to the first step for unknown or missing steps', () => {
    expect(toJobView({ jobId: 'a', currentStep: 'bogus' }).step).toBe('exhume');
    expect(toJobView({ jobId: 'a' }).step).toBe('exhume');
  });

  it('includes the failure reason only for failed or rejected jobs', () => {
    expect(
      toJobView({ jobId: 'a', status: 'REJECTED_OVERSIZE', failureReason: '204 KB exceeds 200 KB' }),
    ).toMatchObject({ status: 'REJECTED_OVERSIZE', failureReason: '204 KB exceeds 200 KB' });
    expect(toJobView({ jobId: 'a', status: 'FAILED' })).toMatchObject({ failureReason: 'unknown' });
    expect(toJobView({ jobId: 'a', status: 'RESURRECTED' })).not.toHaveProperty('failureReason');
  });
});

describe('isValidJobId', () => {
  it('rejects anything that could address the quota rows or inject syntax', () => {
    for (const bad of ['quota#2026-03-04', '', '../x', 'a b', 'x'.repeat(65), 42, undefined, null]) {
      expect(isValidJobId(bad)).toBe(false);
    }
  });

  it('accepts generated hex ids', () => {
    fc.assert(fc.property(fc.stringMatching(/^[0-9a-f]{16}$/), (id) => isValidJobId(id)));
  });
});
