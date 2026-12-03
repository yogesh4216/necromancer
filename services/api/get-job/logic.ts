export interface JobItem {
  jobId: string;
  packageName?: string;
  status?: string;
  currentStep?: string;
  failureReason?: string;
}

export type PublicStatus =
  | 'RUNNING'
  | 'RESURRECTED'
  | 'SOUL_CORRUPTED'
  | 'REJECTED_OVERSIZE'
  | 'FAILED';

/** Job ids are plain tokens; this also keeps `quota#...` rows unreadable. */
export function isValidJobId(jobId: unknown): jobId is string {
  return typeof jobId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(jobId);
}

/** Internal statuses (EXHUMED, FAILED_EXHUME, ...) collapse to what the UI understands. */
export function publicStatus(status: string | undefined): PublicStatus {
  switch (status) {
    case 'RESURRECTED':
    case 'SOUL_CORRUPTED':
    case 'REJECTED_OVERSIZE':
    case 'FAILED':
      return status;
    case 'FAILED_EXHUME':
      return 'FAILED';
    default:
      return 'RUNNING';
  }
}

const STEPS = ['exhume', 'inspect', 'bind-soul', 'resurrect', 'verify-soul', 'report'];

export function toJobView(item: JobItem) {
  const status = publicStatus(item.status);
  const step =
    item.currentStep !== undefined && STEPS.includes(item.currentStep) ? item.currentStep : 'exhume';
  return {
    jobId: item.jobId,
    packageName: item.packageName ?? '',
    status,
    step,
    ...(status === 'FAILED' || status === 'REJECTED_OVERSIZE'
      ? { failureReason: item.failureReason ?? 'unknown' }
      : {}),
  };
}
