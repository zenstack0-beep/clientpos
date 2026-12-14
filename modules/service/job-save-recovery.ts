export type JobSaveResult<T> = { state: 'saved'; job: T } | { state: 'pending' } | { state: 'rejected'; error?: string };

/** An ambiguous response must not turn a retry into a new job or update. */
export async function saveServiceJobWithRecovery<T extends { id: string }>(
  send: () => Promise<Response>, queueSameCommand: () => Promise<void>, jobId: string
): Promise<JobSaveResult<T>> {
  const response = await send().catch(() => null);
  const body = await response?.json().catch(() => null) as { job?: T; error?: string } | undefined | null;
  if (response?.ok && body?.job?.id === jobId) return { state: 'saved', job: body.job };
  if (response && !response.ok && response.status < 500 && response.status !== 408 && response.status !== 429) {
    return { state: 'rejected', error: typeof body?.error === 'string' ? body.error : undefined };
  }
  await queueSameCommand();
  return { state: 'pending' };
}
