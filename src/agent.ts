import { z } from 'zod'
import type { Llm } from './llm.ts'

export const CustomerSchema = z.object({
  companyName: z.string().min(1),
  contactName: z.string().min(1),
  email: z.email(),
  country: z.string().length(2),
  taxId: z.string().nullable(),
})
export type Customer = z.infer<typeof CustomerSchema>

const ExtractionSchema = z.object({
  customer: CustomerSchema,
  confidence: z.number().min(0).max(1),
  notes: z.string().default(''),
})

export interface ExtractOptions {
  // Requests come from email bodies with long signatures and quoted threads.
  // We only send the first N characters to keep context and cost bounded.
  maxInputChars?: number
  reviewThreshold?: number
}

export interface ExtractResult {
  customer: Customer | null
  confidence: number
  needsReview: boolean
  reviewReasons: string[]
  attempts: number
}

export const SYSTEM_PROMPT = `You extract new customer data from a free text request.
Answer with one JSON object and nothing else, with this shape:
{"customer":{"companyName":string,"contactName":string,"email":string,"country":"ISO 3166-1 alpha-2","taxId":string|null},"confidence":number between 0 and 1,"notes":string}
Do not guess. If a field is not in the text, lower the confidence and say which field in notes.`

export function buildUserPrompt(text: string, maxInputChars: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= maxInputChars) return `Request:\n${trimmed}`
  return `Request (truncated to ${maxInputChars} chars):\n${trimmed.slice(0, maxInputChars)}`
}

function parseJson(raw: string): unknown {
  // Models sometimes wrap the object in a code fence even when told not to.
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('no JSON object in model output')
  return JSON.parse(raw.slice(start, end + 1))
}

export async function extractCustomer(
  text: string,
  llm: Llm,
  opts: ExtractOptions = {},
): Promise<ExtractResult> {
  const maxInputChars = opts.maxInputChars ?? 4000
  const reviewThreshold = opts.reviewThreshold ?? 0.8
  let user = buildUserPrompt(text, maxInputChars)
  let lastError = ''

  // One repair round: if the output does not parse or validate, send the
  // error back once. After that a human looks at it.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const raw = await llm.complete(SYSTEM_PROMPT, user)
    let parsed
    try {
      parsed = ExtractionSchema.safeParse(parseJson(raw))
    } catch (err) {
      lastError = (err as Error).message
      user = `${user}\n\nYour previous answer was not valid JSON (${lastError}). Answer again with only the JSON object.`
      continue
    }
    if (!parsed.success) {
      lastError = z.prettifyError(parsed.error)
      user = `${user}\n\nYour previous answer did not match the schema:\n${lastError}\nAnswer again with only the JSON object.`
      continue
    }

    const { customer, confidence, notes } = parsed.data
    const reviewReasons: string[] = []
    if (confidence < reviewThreshold) reviewReasons.push(`confidence ${confidence} < ${reviewThreshold}`)
    if (text.trim().length > maxInputChars) reviewReasons.push('input was truncated')
    const needsReview = reviewReasons.length > 0
    if (needsReview && notes) reviewReasons.push(`model notes: ${notes}`)
    return {
      customer,
      confidence,
      needsReview,
      reviewReasons,
      attempts: attempt,
    }
  }

  return {
    customer: null,
    confidence: 0,
    needsReview: true,
    reviewReasons: [`invalid model output after 2 attempts: ${lastError}`],
    attempts: 2,
  }
}
