import Fastify, { type FastifyInstance } from 'fastify'
import { randomInt } from 'node:crypto'

// A stand-in for an old CRM: fixed uppercase field names, a return code in
// the body instead of HTTP semantics for business errors, slow answers and
// random 503s. It does honour an idempotency header, which is the one thing
// we need from it to retry safely.
export interface LegacyMockOptions {
  failRate?: number // 0..1, chance of a 503
  latencyMs?: number // fixed delay before answering
  random?: () => number
}

export function buildLegacyMock(opts: LegacyMockOptions = {}): FastifyInstance {
  const app = Fastify()
  const failRate = opts.failRate ?? 0
  const latencyMs = opts.latencyMs ?? 0
  const random = opts.random ?? Math.random
  const byKey = new Map<string, string>()
  let calls = 0

  app.get('/stats', async () => ({ calls, customers: byKey.size }))

  app.post('/CUSTMAINT/CREATE', async (req, reply) => {
    calls++
    if (latencyMs > 0) await new Promise((r) => setTimeout(r, latencyMs))
    if (random() < failRate) return reply.code(503).send('SYSTEM BUSY')

    const body = req.body as Record<string, string | undefined>
    const key = req.headers['x-idempotency-key']
    if (typeof key === 'string' && byKey.has(key)) {
      return { RC: '00', CUSTNO: byKey.get(key), DUP: 'Y' }
    }
    if (!body?.CUST_NAME || !body?.CUST_EMAIL) {
      return { RC: '12', MSG: 'MANDATORY FIELD MISSING' }
    }
    if (body.CTRY_CD && body.CTRY_CD.length !== 2) {
      return { RC: '14', MSG: 'INVALID COUNTRY CODE' }
    }
    const custNo = String(randomInt(10_000_000, 99_999_999))
    if (typeof key === 'string') byKey.set(key, custNo)
    return { RC: '00', CUSTNO: custNo, DUP: 'N' }
  })

  return app
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const app = buildLegacyMock({
    failRate: Number(process.env.LEGACY_FAIL_RATE ?? 0.3),
    latencyMs: Number(process.env.LEGACY_LATENCY_MS ?? 300),
  })
  const port = Number(process.env.LEGACY_PORT ?? 8099)
  await app.listen({ port, host: '127.0.0.1' })
  console.log(`legacy CRM mock on http://127.0.0.1:${port}`)
}
