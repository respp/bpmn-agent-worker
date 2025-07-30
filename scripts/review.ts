import { Camunda8 } from '@camunda8/sdk'
import { readFileSync } from 'node:fs'
import { CustomerSchema } from '../src/agent.ts'

// A stand-in for a task list. The review step is a job-based user task, so
// it can be picked up like any job: show what the model extracted and why it
// needs a person, then complete it with the corrected customer.
//
//   npm run review                      -> list open reviews (does not complete)
//   npm run review -- fixed.json        -> complete the first open review with fixed.json
const fixedFile = process.argv[2]
const zeebe = new Camunda8().getZeebeGrpcApiClient()
const jobs = await zeebe.activateJobs({
  type: 'io.camunda.zeebe:userTask',
  worker: 'review-cli',
  maxJobsToActivate: fixedFile ? 1 : 10,
  timeout: fixedFile ? 30_000 : 1_000,
  requestTimeout: 2_000,
})
if (jobs.length === 0) console.log('no open reviews')
for (const job of jobs) {
  console.log(`instance ${job.processInstanceKey}`)
  console.log(JSON.stringify(job.variables, null, 2))
  if (fixedFile) {
    const customer = CustomerSchema.parse(JSON.parse(readFileSync(fixedFile, 'utf8')))
    // the SDK's JSON type does not accept null (taxId can be null)
    const variables: Record<string, any> = { customer, reviewedBy: 'review-cli' }
    await zeebe.completeJob({ jobKey: job.key, variables })
    console.log('review completed')
  }
}
await zeebe.close()
