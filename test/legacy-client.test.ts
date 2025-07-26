import { test, after, before } from 'node:test'
import assert from 'node:assert/strict'
import { buildLegacyMock } from '../src/legacy-mock.ts'
import { createCustomer } from '../src/legacy-client.ts'
import type { Customer } from '../src/agent.ts'

const acme: Customer = {
  companyName: 'Acme Logistics',
  contactName: 'Jane Doe',
  email: 'jane@acme.test',
  country: 'AR',
  taxId: null,
}

async function start(opts: Parameters<typeof buildLegacyMock>[0]) {
  const app = buildLegacyMock(opts)
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  return { app, url }
}

let healthy: Awaited<ReturnType<typeof start>>
before(async () => {
  healthy = await start({})
})
after(async () => {
  await healthy.app.close()
})

test('creates a customer and maps the legacy fields', async () => {
  const r = await createCustomer(acme, 'pi-1:crm-create', { baseUrl: healthy.url })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.match(r.customerNumber, /^\d{8}$/)
    assert.equal(r.duplicate, false)
  }
})

test('same idempotency key returns the same customer number', async () => {
  const a = await createCustomer(acme, 'pi-2:crm-create', { baseUrl: healthy.url })
  const b = await createCustomer(acme, 'pi-2:crm-create', { baseUrl: healthy.url })
  assert.ok(a.ok && b.ok)
  if (a.ok && b.ok) {
    assert.equal(b.customerNumber, a.customerNumber)
    assert.equal(b.duplicate, true)
  }
})

test('a 503 is retryable', async () => {
  const flaky = await start({ failRate: 1 })
  try {
    const r = await createCustomer(acme, 'pi-3:crm-create', { baseUrl: flaky.url })
    assert.deepEqual(r, { ok: false, retryable: true, error: 'HTTP 503' })
  } finally {
    await flaky.app.close()
  }
})

test('a slow answer becomes a retryable timeout', async () => {
  const slow = await start({ latencyMs: 300 })
  try {
    const r = await createCustomer(acme, 'pi-4:crm-create', { baseUrl: slow.url, timeoutMs: 50 })
    assert.deepEqual(r, { ok: false, retryable: true, error: 'timeout after 50ms' })
  } finally {
    await slow.app.close()
  }
})

test('a timed out request that went through is not created twice on retry', async () => {
  const slow = await start({ latencyMs: 150 })
  try {
    const first = await createCustomer(acme, 'pi-5:crm-create', { baseUrl: slow.url, timeoutMs: 50 })
    assert.equal(first.ok, false)
    await new Promise((r) => setTimeout(r, 200)) // the CRM finishes on its side
    const retry = await createCustomer(acme, 'pi-5:crm-create', { baseUrl: slow.url, timeoutMs: 1000 })
    assert.ok(retry.ok && retry.duplicate)
    const stats = await (await fetch(`${slow.url}/stats`)).json()
    assert.equal(stats.customers, 1)
  } finally {
    await slow.app.close()
  }
})

test('a business error from the CRM is not retryable', async () => {
  const r = await createCustomer({ ...acme, country: 'ARG' }, 'pi-6:crm-create', { baseUrl: healthy.url })
  assert.deepEqual(r, { ok: false, retryable: false, error: 'RC 14: INVALID COUNTRY CODE' })
})

test('connection refused is retryable', async () => {
  const r = await createCustomer(acme, 'pi-7:crm-create', { baseUrl: 'http://127.0.0.1:9', timeoutMs: 500 })
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.retryable, true)
})
