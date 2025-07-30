import { Camunda8 } from '@camunda8/sdk'
import { join } from 'node:path'
import { handleCrmCreate, handleExtract, type Outcome } from './handlers.ts'
import { anthropicLlm, type Llm } from './llm.ts'
import { CRM_POLICY, EXTRACT_POLICY } from './policies.ts'

interface Job<Ack> {
  key: string
  complete(variables?: Record<string, unknown>): Promise<Ack>
  fail(conf: { errorMessage: string; retries?: number; retryBackOff?: number }): Promise<Ack>
}

function apply<Ack>(job: Job<Ack>, outcome: Outcome): Promise<Ack> {
  if (outcome.kind === 'complete') return job.complete(outcome.variables)
  console.warn(`job ${job.key} failed (retries left ${outcome.retries}): ${outcome.message}`)
  return job.fail({
    errorMessage: outcome.message,
    retries: outcome.retries,
    retryBackOff: outcome.retryBackOffMs,
  })
}

// Without ANTHROPIC_API_KEY the worker uses a canned answer, so the whole
// process can run locally with no key.
function pickLlm(): Llm {
  if (process.env.ANTHROPIC_API_KEY) return anthropicLlm()
  console.warn('ANTHROPIC_API_KEY not set: using a canned extraction')
  return {
    async complete() {
      return JSON.stringify({
        customer: {
          companyName: 'Acme Logistics',
          contactName: 'Jane Doe',
          email: 'jane@acme.test',
          country: 'AR',
          taxId: null,
        },
        confidence: 0.6,
        notes: 'canned answer, no model was called',
      })
    },
  }
}

const c8 = new Camunda8()
const zeebe = c8.getZeebeGrpcApiClient()
const llm = pickLlm()
const crm = {
  baseUrl: process.env.LEGACY_CRM_URL ?? 'http://127.0.0.1:8099',
  timeoutMs: Number(process.env.LEGACY_TIMEOUT_MS ?? 2000),
}

const deployed = await zeebe.deployResource({
  processFilename: join(import.meta.dirname, '..', 'bpmn', 'customer-intake.bpmn'),
})
console.log(`deployed customer-intake, key ${deployed.deployments[0]?.process.processDefinitionKey}`)

zeebe.createWorker({
  taskType: 'extract-request',
  timeout: 60_000,
  taskHandler: async (job) => apply(job, await handleExtract(job, llm, EXTRACT_POLICY)),
})

zeebe.createWorker({
  taskType: 'crm-create-customer',
  timeout: 30_000,
  taskHandler: async (job) => apply(job, await handleCrmCreate(job, crm, CRM_POLICY)),
})

console.log('workers running: extract-request, crm-create-customer')
