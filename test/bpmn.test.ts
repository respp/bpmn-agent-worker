import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import BpmnModdle, { type ModdleElement } from 'bpmn-moddle'
import { CRM_POLICY, EXTRACT_POLICY } from '../src/policies.ts'

// The workers and the diagram are coupled by strings (task types, variable
// names, retries). These tests break if someone edits one side only.
const xml = readFileSync(new URL('../bpmn/customer-intake.bpmn', import.meta.url), 'utf8')
const { rootElement, warnings } = await new BpmnModdle().fromXML(xml)
const process = rootElement.rootElements.find((e: ModdleElement) => e.$type === 'bpmn:Process')
const byId = (id: string): ModdleElement => process.flowElements.find((e: ModdleElement) => e.id === id)
const taskDef = (id: string) =>
  byId(id).extensionElements.values.find((v: ModdleElement) => v.$type === 'zeebe:taskDefinition')

test('the diagram parses without warnings', () => {
  assert.deepEqual(warnings, [])
  assert.equal(process.id, 'customer-intake')
  assert.equal(process.isExecutable, true)
})

test('service tasks use the task types and retries the workers expect', () => {
  assert.equal(taskDef('extract').type, 'extract-request')
  assert.equal(taskDef('extract').retries, String(EXTRACT_POLICY.initialRetries))
  assert.equal(taskDef('crm_create').type, 'crm-create-customer')
  assert.equal(taskDef('crm_create').retries, String(CRM_POLICY.initialRetries))
})

test('the gateway sends needsReview to the user task and defaults to the CRM', () => {
  const gw = byId('needs_review_gw')
  assert.equal(gw.default.id, 'flow_gw_crm')
  const toReview = gw.outgoing.find((f: ModdleElement) => f.targetRef.id === 'review')
  assert.equal(toReview.conditionExpression.body, '=needsReview = true')
  assert.equal(byId('review').$type, 'bpmn:UserTask')
})

test('every path ends in the CRM task', () => {
  assert.deepEqual(byId('crm_create').incoming.map((f: ModdleElement) => f.sourceRef.id).sort(), [
    'needs_review_gw',
    'review',
  ])
})
