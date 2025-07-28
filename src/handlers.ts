import { CustomerSchema, extractCustomer, type ExtractOptions } from './agent.ts'
import type { Llm } from './llm.ts'
import { createCustomer, type CrmClientOptions } from './legacy-client.ts'

// What a handler decided. worker.ts turns this into job.complete / job.fail,
// so the decisions can be tested without a broker.
export type Outcome =
  | { kind: 'complete'; variables: Record<string, unknown> }
  | { kind: 'fail'; retries: number; retryBackOffMs: number; message: string }

export interface JobView {
  retries: number
  processInstanceKey: string
  variables: Record<string, unknown>
}

export interface RetryPolicy {
  initialRetries: number // must match retries= in the BPMN task definition
  baseMs: number
  capMs: number
}

// Exponential backoff from how many retries were already used.
export function backoffMs(retriesLeft: number, p: RetryPolicy): number {
  const used = Math.max(0, p.initialRetries - retriesLeft)
  return Math.min(p.capMs, p.baseMs * 2 ** used)
}

function retryOrIncident(job: JobView, p: RetryPolicy, message: string, retryable: boolean): Outcome {
  // retries: 0 makes the engine raise an incident. Someone fixes the cause
  // and resolves it from the ops UI, and the job runs again.
  const retries = retryable ? Math.max(0, job.retries - 1) : 0
  return {
    kind: 'fail',
    retries,
    retryBackOffMs: retries > 0 ? backoffMs(job.retries, p) : 0,
    message,
  }
}

export async function handleExtract(
  job: JobView,
  llm: Llm,
  policy: RetryPolicy,
  opts?: ExtractOptions,
): Promise<Outcome> {
  const text = job.variables.requestText
  if (typeof text !== 'string' || text.trim() === '') {
    return retryOrIncident(job, policy, 'requestText variable is missing or empty', false)
  }
  try {
    const r = await extractCustomer(text, llm, opts)
    return {
      kind: 'complete',
      variables: {
        customer: r.customer,
        confidence: r.confidence,
        needsReview: r.needsReview,
        reviewReasons: r.reviewReasons,
      },
    }
  } catch (err) {
    // The model API being down is a transient failure, not a bad request.
    return retryOrIncident(job, policy, `LLM call failed: ${(err as Error).message}`, true)
  }
}

export async function handleCrmCreate(
  job: JobView,
  crm: CrmClientOptions,
  policy: RetryPolicy,
): Promise<Outcome> {
  const parsed = CustomerSchema.safeParse(job.variables.customer)
  if (!parsed.success) {
    return retryOrIncident(job, policy, 'customer variable is missing or invalid', false)
  }
  // Same key for every retry of this process instance, so a request that
  // timed out on our side but went through on theirs is not created twice.
  const key = `${job.processInstanceKey}:crm-create`
  const res = await createCustomer(parsed.data, key, crm)
  if (res.ok) {
    return { kind: 'complete', variables: { customerNumber: res.customerNumber } }
  }
  return retryOrIncident(job, policy, `legacy CRM: ${res.error}`, res.retryable)
}
