import type { LibraryIntegrityScanStatus } from '@bookorbit/types'
import type { VerificationQueue, ProviderHealth, VerificationSchedule, VerificationBatchRun } from '@/features/tools/api/ai-tools'

type Diagnostic = { status: string; durationMs: number; checkedAt: string }
interface Snapshot {
  checkedAt: string | null
  queue: VerificationQueue | null
  providers: { ai: ProviderHealth; transcription: ProviderHealth } | null
  schedule: VerificationSchedule | null
  history: VerificationBatchRun[] | null
  diagnostics: Record<string, Diagnostic>
  scan: LibraryIntegrityScanStatus | null
}

function allowed(value: string, options: string[]) {
  return options.includes(value) ? value : 'unknown'
}
function timestamp(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}
function provider(value: ProviderHealth) {
  return { configured: value.configured, healthy: value.healthy }
}
function diagnostic(value: Diagnostic | undefined) {
  return value ? {
    status: allowed(value.status, ['passed', 'unexpected_result', 'timeout', 'failed', 'not_configured', 'sample_generation_failed', 'request_failed']),
    durationMs: value.durationMs,
    checkedAt: timestamp(value.checkedAt),
  } : null
}
function clock(value: string) {
  return /^\d{2}:\d{2}$/.test(value) ? value : null
}

export function buildDiagnosticReport(snapshot: Snapshot) {
  const { queue, providers, schedule, history, diagnostics, scan } = snapshot
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    checkedAt: timestamp(snapshot.checkedAt),
    verification: queue ? {
      status: allowed(queue.status, ['idle', 'running', 'waiting_for_provider']),
      paused: queue.paused,
      processed: queue.processed,
      queued: queue.queued,
      processing: queue.processing,
      pending: queue.pending,
      total: queue.total,
      errors: queue.errors,
      hasLastError: Boolean(queue.lastError),
    } : null,
    providers: providers ? { ai: provider(providers.ai), transcription: provider(providers.transcription) } : null,
    schedule: schedule ? {
      enabled: schedule.enabled, startTime: clock(schedule.startTime), endTime: clock(schedule.endTime), batchSize: schedule.batchSize,
    } : null,
    history: history?.slice(0, 50).map(run => ({
      startedAt: timestamp(run.startedAt), finishedAt: timestamp(run.finishedAt),
      manual: run.manual, status: allowed(run.status, ['completed', 'failed']),
    })) ?? null,
    diagnostics: { identity: diagnostic(diagnostics.identity), transcription: diagnostic(diagnostics.transcription) },
    scan: scan ? {
      status: allowed(scan.status, ['idle', 'running', 'completed', 'complete', 'failed', 'error']),
      summary: scan.summary ? {
        libraryCount: scan.summary.libraryCount,
        duplicateFormatGroups: scan.summary.duplicateFormatGroups,
        duplicateFormatFiles: scan.summary.duplicateFormatFiles,
        orphanedBookFolders: scan.summary.orphanedBookFolders,
        orphanedFiles: scan.summary.orphanedFiles,
        emptyBookFolders: scan.summary.emptyBookFolders,
        unreadableDirectories: scan.summary.unreadableDirectories,
      } : null,
    } : null,
  }
}
