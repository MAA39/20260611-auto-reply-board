import http from 'node:http'

const port = Number(process.env.AI_REPLY_PORT ?? 8789)
const ollamaBaseUrl = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434'
const model = process.env.OLLAMA_MODEL ?? 'qwen3.5-nothink:latest'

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

async function generateReply(prompt) {
  const ollamaResponse = await fetch(`${ollamaBaseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        {
          role: 'system',
          content:
            'あなたは匿名掲示板の短い返信を書く人です。質問や助言を避け、共感や相づちを一文だけ返します。相手を責めず、診断や説教はしません。',
        },
        { role: 'user', content: prompt },
      ],
      options: {
        temperature: 0.8,
        num_predict: 60,
      },
    }),
  })

  if (!ollamaResponse.ok) {
    const details = await ollamaResponse.text()
    throw new Error(`Ollama request failed: ${ollamaResponse.status} ${details}`)
  }

  const data = await ollamaResponse.json()
  const reply = cleanReply(data?.message?.content ?? '')
  if (!reply) throw new Error('Ollama returned an empty reply')
  return reply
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

    const reply = await generateReply(body.prompt)
    sendJson(response, 200, { reply, model })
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
