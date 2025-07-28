import type { RetryPolicy } from './handlers.ts'

// initialRetries must match retries= in bpmn/customer-intake.bpmn (tested).
export const EXTRACT_POLICY: RetryPolicy = { initialRetries: 3, baseMs: 2000, capMs: 30_000 }
export const CRM_POLICY: RetryPolicy = { initialRetries: 5, baseMs: 1000, capMs: 60_000 }
