# bpmn-agent-worker

Job workers for a small BPMN customer intake process running on Zeebe. Two service tasks:

1. **`extract-request`**: an LLM (Claude, through `@anthropic-ai/sdk`) reads a free text request and returns customer data. The output is validated with zod. If it doesn't validate, the error goes back to the model once; if the confidence is low or the input had to be truncated, the process goes to a human review task instead of straight to the CRM.
2. **`crm-create-customer`**: a connector to a legacy CRM (uppercase field names, return codes in the body, slow, random 503s). Transient failures are retried with exponential backoff through Zeebe job retries; business errors raise an incident right away. Every retry sends the same idempotency key, so a request that timed out on our side but went through on theirs is not created twice.

```
Request received -> Extract customer data (LLM) -> Needs review? --yes--> Review extracted data --+
                                                         |                                         |
                                                         +--no----> Create customer in legacy CRM <-+-> Customer created
```

The diagram is `bpmn/customer-intake.bpmn`. `npm run viewer` serves it read-only with bpmn-js on http://127.0.0.1:8098.

## Run the tests

```sh
npm ci
npm run typecheck
npm test
```

No API key, broker or network needed: the model is a scripted fake and the legacy CRM is a Fastify mock started on a random port. 24 tests cover:

- the agent: validation, the repair round, low confidence and truncation going to review, code fences around the JSON;
- the connector: field mapping, 503 and timeouts as retryable, business errors as not retryable, idempotency after a timeout;
- the handlers: how many retries are left after each failure, the backoff, and when an incident is raised;
- the diagram: task types, retries and the gateway condition match what the workers expect, parsed with bpmn-moddle.

## Run it locally

```sh
docker compose up -d                 # single Zeebe broker + gateway on :26500
export ZEEBE_GRPC_ADDRESS=localhost:26500 CAMUNDA_AUTH_STRATEGY=NONE CAMUNDA_SECURE_CONNECTION=false

LEGACY_FAIL_RATE=0.5 npm run legacy  # legacy CRM mock on :8099, half the calls get a 503
npm run worker                       # deploys the process and starts both workers
npm run start-instance -- examples/vague-request.txt
npm run review                       # shows the open review with the extracted data and the reasons
npm run review -- examples/fixed-customer.json   # completes it with corrected data
```

Without `ANTHROPIC_API_KEY` the extract worker uses a canned answer with confidence 0.6, so every instance goes through review. With the key set it calls `claude-sonnet-4-20250514` (override with `ANTHROPIC_MODEL`).

The compose file has no Operate, Tasklist or Elasticsearch. That's why the review step is a job-based user task and `scripts/review.ts` picks it up like a job.

## Design notes

- **Handlers return a decision, the worker applies it.** `src/handlers.ts` returns `complete` or `fail` with retries and backoff; `src/worker.ts` only maps that to `job.complete` / `job.fail`. All the retry logic is tested without a broker.
- **Retries live in the engine.** The worker never sleeps or loops. It fails the job with `retries - 1` and a `retryBackOff`, and Zeebe hands the job back later. With `retries: 0` the engine raises an incident, which is where an operator fixes the data and resolves it.
- **Retryable vs not.** Timeouts, connection errors, 5xx and 429 are retryable. A 4xx or a CRM return code other than `00` means the same payload will fail again, so it goes to an incident without burning retries.
- **Bounded context.** The request text is cut at 4000 characters before it reaches the model, and a truncated input always goes to review.
- **Diagram and code are tested together.** Task types and retry counts are strings in the XML; `test/bpmn.test.ts` fails if one side changes and the other doesn't.

## What's missing

No end-to-end test against a real broker in CI (it was run by hand with the compose file), and no eval set run against the real model.

## License

MIT
