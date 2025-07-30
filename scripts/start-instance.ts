import { Camunda8 } from '@camunda8/sdk'
import { readFileSync } from 'node:fs'

// Usage: npm run start-instance -- path/to/request.txt
const file = process.argv[2]
if (!file) {
  console.error('usage: npm run start-instance -- <request.txt>')
  process.exit(1)
}
const zeebe = new Camunda8().getZeebeGrpcApiClient()
const res = await zeebe.createProcessInstance({
  bpmnProcessId: 'customer-intake',
  variables: { requestText: readFileSync(file, 'utf8') },
})
console.log(`started customer-intake instance ${res.processInstanceKey}`)
await zeebe.close()
