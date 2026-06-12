import http from 'node:http'

const port = Number(process.env.AI_REPLY_PORT ?? 8789)
const ollamaBaseUrl = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434'
const model = process.env.OLLAMA_MODEL ?? 'gemma4:latest'
const defaultReplyCount = Number(process.env.AI_REPLY_COUNT ?? 3)
const fallbackReplies = [
  'わかる、それはしんどい時あるよね。',
  'そう感じるのも自然だと思う。',
  'いったん吐き出せてるだけでも大事だと思う。',
]

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

async function readJson(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

function cleanReply(text) {
  return String(text)
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/^["「]|["」]$/g, '')
    .trim()
    .slice(0, 100)
}

function normalizeReplies(value, count) {
  const source = Array.isArray(value) ? value : []
  const replies = source.map(cleanReply).filter((reply) => reply.length > 0)

  while (replies.length < count) {
    replies.push(fallbackReplies[replies.length % fallbackReplies.length])
  }

  return replies.slice(0, count)
}

function parseStructuredReplies(text, count) {
  try {
    const parsed = JSON.parse(text)
    return normalizeReplies(parsed?.replies, count)
  } catch {
    const lines = String(text)
      .split(/\n+/)
      .map((line) => line.replace(/^[-*\d.\s]+/, '').trim())
      .filter(Boolean)
    return normalizeReplies(lines, count)
  }
}

async function generateReplies(prompt, count) {
  const ollamaResponse = await fetch(`${ollamaBaseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      format: {
        type: 'object',
        properties: {
          replies: {
            type: 'array',
            minItems: count,
            maxItems: count,
            items: { type: 'string' },
          },
        },
        required: ['replies'],
        additionalProperties: false,
      },
      messages: [
        {
          role: 'system',
          content:
            'あなたは匿名掲示板の短い返信を書く人です。JSONだけを返します。質問や助言を避け、共感や相づちを一文だけ返します。相手を責めず、診断や説教はしません。',
        },
        { role: 'user', content: prompt },
      ],
      options: {
        temperature: 0.8,
        num_predict: 180,
      },
    }),
  })

  if (!ollamaResponse.ok) {
    const details = await ollamaResponse.text()
    throw new Error(`Ollama request failed: ${ollamaResponse.status} ${details}`)
  }

  const data = await ollamaResponse.json()
  return parseStructuredReplies(data?.message?.content ?? '', count)
}

const server = http.createServer(async (request, response) => {
  if (request.method === 'OPTIONS') {
    sendJson(response, 204, {})
    return
  }

  if (request.method !== 'POST' || request.url !== '/api/ai-reply') {
    sendJson(response, 404, { error: 'Not found' })
    return
  }

  try {
    const body = await readJson(request)
    if (typeof body.prompt !== 'string' || body.prompt.trim().length === 0) {
      sendJson(response, 400, { error: 'prompt is required' })
      return
    }

    const requestedCount = Number(body.count ?? defaultReplyCount)
    const count = Number.isFinite(requestedCount)
      ? Math.max(1, Math.min(5, Math.floor(requestedCount)))
      : defaultReplyCount
    const replies = await generateReplies(body.prompt, count)
    sendJson(response, 200, { replies, model })
  } catch (error) {
    sendJson(response, 502, {
      error: error instanceof Error ? error.message : 'AI reply failed',
    })
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`AI reply server: http://127.0.0.1:${port}/api/ai-reply`)
  console.log(`Ollama: ${ollamaBaseUrl} / model: ${model}`)
})
