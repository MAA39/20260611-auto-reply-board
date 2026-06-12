export type SseEvent = {
  event: string
  data: string
}

type StreamAiRepliesParams = {
  url: string
  prompt: string
  count: number
  onChunk: (text: string) => void
}

export function parseSseEvents(buffer: string): { events: SseEvent[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n')
  const parts = normalized.split('\n\n')
  const rest = parts.pop() ?? ''

  const events = parts
    .map((part) => {
      const lines = part.split('\n')
      const event = lines.find((line) => line.startsWith('event: '))?.slice('event: '.length).trim() ?? 'message'
      const data = lines
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice('data: '.length))
        .join('\n')

      return { event, data }
    })
    .filter((event) => event.data.length > 0)

  return { events, rest }
}

export function appendSseChunk(current: string, payload: unknown): string {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'text' in payload &&
    typeof payload.text === 'string'
  ) {
    return `${current}${payload.text}`
  }

  return current
}

export async function streamAiReplies({
  url,
  prompt,
  count,
  onChunk,
}: StreamAiRepliesParams): Promise<string[]> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, count }),
  })

  if (!response.ok || !response.body) {
    let details
    try {
      details = await response.text()
    } catch {
      details = ''
    }
    throw new Error(details || 'AI返信ストリームの開始に失敗しました。')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const parsed = parseSseEvents(buffer)
    buffer = parsed.rest

    for (const event of parsed.events) {
      const payload = JSON.parse(event.data) as unknown

      if (event.event === 'chunk') {
        const next = appendSseChunk('', payload)
        if (next) onChunk(next)
      }

      if (event.event === 'done') {
        if (
          typeof payload === 'object' &&
          payload !== null &&
          'replies' in payload &&
          Array.isArray(payload.replies)
        ) {
          return payload.replies.filter((reply): reply is string => typeof reply === 'string')
        }

        throw new Error('AI返信ストリームの完了イベントが不正でした。')
      }

      if (event.event === 'error') {
        const message =
          typeof payload === 'object' &&
          payload !== null &&
          'error' in payload &&
          typeof payload.error === 'string'
            ? payload.error
            : 'AI返信ストリームでエラーが発生しました。'
        throw new Error(message)
      }
    }
  }

  throw new Error('AI返信ストリームが完了前に終了しました。')
}
