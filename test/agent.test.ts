import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractCustomer, type Customer } from '../src/agent.ts'
import type { Llm } from '../src/llm.ts'

const acme: Customer = {
  companyName: 'Acme Logistics',
  contactName: 'Jane Doe',
  email: 'jane@acme.test',
  country: 'AR',
  taxId: '30-71234567-8',
}

// Returns the scripted answers in order and records what it was asked.
function scripted(...answers: string[]): Llm & { prompts: string[] } {
  const prompts: string[] = []
  return {
    prompts,
    async complete(_system, user) {
      prompts.push(user)
      const next = answers.shift()
      if (next === undefined) throw new Error('no more scripted answers')
      return next
    },
  }
}

const answer = (customer: unknown, confidence: number, notes = '') =>
  JSON.stringify({ customer, confidence, notes })

test('high confidence goes straight through', async () => {
  const llm = scripted(answer(acme, 0.95))
  const r = await extractCustomer('New customer: Acme Logistics, Jane Doe ...', llm)
  assert.deepEqual(r.customer, acme)
  assert.equal(r.needsReview, false)
  assert.deepEqual(r.reviewReasons, [])
  assert.equal(r.attempts, 1)
})

test('low confidence is sent to human review with the model notes', async () => {
  const llm = scripted(answer({ ...acme, taxId: null }, 0.55, 'tax id not in text'))
  const r = await extractCustomer('Jane from Acme wants an account', llm)
  assert.equal(r.needsReview, true)
  assert.match(r.reviewReasons[0], /confidence 0.55 < 0.8/)
  assert.match(r.reviewReasons[1], /tax id not in text/)
})

test('a code fence around the JSON is tolerated', async () => {
  const llm = scripted('```json\n' + answer(acme, 0.9) + '\n```')
  const r = await extractCustomer('text', llm)
  assert.deepEqual(r.customer, acme)
})

test('schema errors get one repair round with the error in the prompt', async () => {
  const llm = scripted(answer({ ...acme, email: 'not-an-email' }, 0.9), answer(acme, 0.9))
  const r = await extractCustomer('text', llm)
  assert.equal(r.attempts, 2)
  assert.deepEqual(r.customer, acme)
  assert.match(llm.prompts[1], /did not match the schema/)
  assert.match(llm.prompts[1], /email/)
})

test('two bad answers end in review with no customer', async () => {
  const llm = scripted('sorry, I cannot help', 'still not json')
  const r = await extractCustomer('text', llm)
  assert.equal(r.customer, null)
  assert.equal(r.needsReview, true)
  assert.match(r.reviewReasons[0], /invalid model output after 2 attempts/)
})

test('long input is truncated before the call and flagged for review', async () => {
  const llm = scripted(answer(acme, 0.99))
  const text = 'Acme Logistics, Jane Doe. ' + 'x'.repeat(10_000)
  const r = await extractCustomer(text, llm, { maxInputChars: 500 })
  assert.ok(llm.prompts[0].length < 600, `prompt was ${llm.prompts[0].length} chars`)
  assert.match(llm.prompts[0], /truncated to 500 chars/)
  assert.equal(r.needsReview, true)
  assert.ok(r.reviewReasons.includes('input was truncated'))
})
