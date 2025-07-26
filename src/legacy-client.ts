import type { Customer } from './agent.ts'

export interface CrmClientOptions {
  baseUrl: string
  timeoutMs?: number
}

export type CrmResult =
  | { ok: true; customerNumber: string; duplicate: boolean }
  // retryable: worth trying again later (timeouts, 5xx, 429, network).
  // Not retryable: the CRM said no; retrying the same payload will not help.
  | { ok: false; retryable: boolean; error: string }

// Maps our shape to the CRM's field names.
export function toLegacyPayload(c: Customer): Record<string, string> {
  return {
    CUST_NAME: c.companyName.toUpperCase(),
    CONTACT: c.contactName.toUpperCase(),
    CUST_EMAIL: c.email,
    CTRY_CD: c.country.toUpperCase(),
    TAX_ID: c.taxId ?? '',
  }
}

export async function createCustomer(
  customer: Customer,
  idempotencyKey: string,
  opts: CrmClientOptions,
): Promise<CrmResult> {
  let res: Response
  try {
    res = await fetch(`${opts.baseUrl}/CUSTMAINT/CREATE`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-idempotency-key': idempotencyKey },
      body: JSON.stringify(toLegacyPayload(customer)),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
    })
  } catch (err) {
    const e = err as Error
    const reason = e.name === 'TimeoutError' ? `timeout after ${opts.timeoutMs ?? 2000}ms` : e.message
    return { ok: false, retryable: true, error: reason }
  }

  if (res.status >= 500 || res.status === 429) {
    return { ok: false, retryable: true, error: `HTTP ${res.status}` }
  }
  if (!res.ok) {
    return { ok: false, retryable: false, error: `HTTP ${res.status}` }
  }

  const body = (await res.json()) as { RC?: string; CUSTNO?: string; DUP?: string; MSG?: string }
  if (body.RC === '00' && body.CUSTNO) {
    return { ok: true, customerNumber: body.CUSTNO, duplicate: body.DUP === 'Y' }
  }
  return { ok: false, retryable: false, error: `RC ${body.RC ?? '??'}: ${body.MSG ?? 'unknown'}` }
}
