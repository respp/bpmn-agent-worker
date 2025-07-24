import Anthropic from '@anthropic-ai/sdk'

// The only thing the agent needs from a model. Tests pass a fake.
export interface Llm {
  complete(system: string, user: string): Promise<string>
}

export function anthropicLlm(
  client: Anthropic = new Anthropic(),
  model = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-20250514',
): Llm {
  return {
    async complete(system, user) {
      const res = await client.messages.create({
        model,
        max_tokens: 1024,
        temperature: 0,
        system,
        messages: [{ role: 'user', content: user }],
      })
      return res.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')
    },
  }
}
