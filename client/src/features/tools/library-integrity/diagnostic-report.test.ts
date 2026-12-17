import { describe, expect, it } from 'vitest'
import { buildDiagnosticReport } from './diagnostic-report'

describe('buildDiagnosticReport', () => {
  it('excludes free text errors, provider model strings and unexpected properties', () => {
    const queue = { status: 'idle', paused: false, processed: 2, queued: 0, processing: 0, pending: 0, total: 2, errors: 1, lastError: 'secret /books/private', token: 'secret-token' }
    const provider = { configured: true, healthy: true, model: 'secret-model', url: 'secret-url' }
    const report = buildDiagnosticReport({
      checkedAt: '2026-12-10T00:00:00Z', queue,
      providers: { ai: provider, transcription: provider },
      schedule: null, history: null, scan: null,
      diagnostics: { identity: { status: 'secret-status', durationMs: 12, checkedAt: 'secret-date' } },
    })
    expect(JSON.stringify(report)).not.toContain('secret')
    expect(report.verification?.hasLastError).toBe(true)
    expect(report.diagnostics.identity?.status).toBe('unknown')
    expect(report.diagnostics.identity?.checkedAt).toBeNull()
  })

  it('preserves unavailable sections rather than reporting zero activity', () => {
    const report = buildDiagnosticReport({
      checkedAt: null, queue: null, providers: null, schedule: null, history: null, diagnostics: {}, scan: null,
    })
    expect(report.verification).toBeNull()
    expect(report.history).toBeNull()
    expect(report.diagnostics.transcription).toBeNull()
  })
})
