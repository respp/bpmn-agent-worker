import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { backoffMs, handleCrmCreate, handleExtract, type RetryPolicy } from '../src/handlers.ts'
import { buildLegacyMock } from '../src/legacy-mock.ts'
import type { Llm } from '../src/llm.ts'

const policy: RetryPolicy = { initialRetries: 5, baseMs: 1000, capMs: 60_000 }
const customer = {
  companyName: 'Acme Logistics',
  contactName: 'Jane Doe',
  email: 'jane@acme.test',
  country: 'AR',
  taxId: null,
}

test('backoff doubles per used retry and stops at the cap', () => {
  assert.deepEqual(
    [5, 4, 3, 2, 1].map((left) => backoffMs(left, policy)),
    [1000, 2000, 4000, 8000, 16000],
  )
  assert.equal(backoffMs(1, { ...policy, initialRetries: 10 }), 60_000)
})

test('extract: LLM outage fails the job with one retry less and a backoff', async () => {
  const down: Llm = {
    async complete() {
      throw new Error('529 overloaded')
    },
  }
  const out = await handleExtract(
    { retries: 3, processInstanceKey: '1', variables: { requestText: 'hi' } },
    down,
    { ...policy, initialRetries: 3 },
  )
  assert.deepEqual(out, {
    kind: 'fail',
    retries: 2,
    retryBackOffMs: 1000,
    message: 'LLM call failed: 529 overloaded',
  })
})

test('extract: missing request text raises an incident right away', async () => {
  const never: Llm = {
    async complete() {
      throw new Error('should not be called')
    },
  }
  const out = await handleExtract({ retries: 3, processInstanceKey: '1', variables: {} }, never, policy)
  assert.equal(out.kind, 'fail')
  if (out.kind === 'fail') assert.equal(out.retries, 0)
})

test('extract: result variables drive the review gateway', async () => {
  const llm: Llm = {
    async complete() {
      return JSON.stringify({ customer, confidence: 0.4, notes: 'no tax id' })
    },
  }
  const out = await handleExtract(
    { retries: 3, processInstanceKey: '1', variables: { requestText: 'Jane from Acme' } },
    llm,
    policy,
  )
  assert.equal(out.kind, 'complete')
  if (out.kind === 'complete') {
    assert.equal(out.variables.needsReview, true)
    assert.equal(out.variables.confidence, 0.4)
  }
})

let flaky: ReturnType<typeof buildLegacyMock>
let flakyUrl: string
let healthy: ReturnType<typeof buildLegacyMock>
let healthyUrl: string
before(async () => {
  flaky = buildLegacyMock({ failRate: 1 })
  flakyUrl = await flaky.listen({ port: 0, host: '127.0.0.1' })
  healthy = buildLegacyMock({})
  healthyUrl = await healthy.listen({ port: 0, host: '127.0.0.1' })
})
after(async () => {
  await flaky.close()
  await healthy.close()
})

test('crm: 503 with retries left fails with backoff, last retry raises an incident', async () => {
  const first = await handleCrmCreate(
    { retries: 5, processInstanceKey: '42', variables: { customer } },
    { baseUrl: flakyUrl },
    policy,
  )
  assert.deepEqual(first, { kind: 'fail', retries: 4, retryBackOffMs: 1000, message: 'legacy CRM: HTTP 503' })

  const last = await handleCrmCreate(
    { retries: 1, processInstanceKey: '42', variables: { customer } },
    { baseUrl: flakyUrl },
    policy,
  )
  assert.deepEqual(last, { kind: 'fail', retries: 0, retryBackOffMs: 0, message: 'legacy CRM: HTTP 503' })
})

test('crm: an invalid customer variable raises an incident without calling the CRM', async () => {
  const out = await handleCrmCreate(
    { retries: 5, processInstanceKey: '43', variables: { customer: { ...customer, country: 'ARG' } } },
    { baseUrl: healthyUrl },
    policy,
  )
  assert.equal(out.kind, 'fail')
  if (out.kind === 'fail') {
    assert.equal(out.retries, 0)
    assert.match(out.message, /customer variable is missing or invalid/)
  }
})

test('crm: success completes with the customer number', async () => {
  const out = await handleCrmCreate(
    { retries: 5, processInstanceKey: '44', variables: { customer } },
    { baseUrl: healthyUrl },
    policy,
  )
  assert.equal(out.kind, 'complete')
  if (out.kind === 'complete') assert.match(String(out.variables.customerNumber), /^\d{8}$/)
})
