import http from 'node:http'
import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const port = Number(process.env.AI_REPLY_PORT ?? 8789)
const ollamaBaseUrl = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434'
const model = process.env.OLLAMA_MODEL ?? 'gemma4:latest'
const defaultReplyCount = Number(process.env.AI_REPLY_COUNT ?? 3)
const logPath = process.env.AI_REPLY_LOG_PATH ?? path.resolve('logs/ai-reply.ndjson')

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

function isMetaReply(text) {
  return [
    /JSON形式/,
    /JSONだけ/,
    /ルール違反/,
    /出力.*できません/,
    /返信.*生成します/,
    /自然な日本語の返信/,
    /指定された形式/,
    /システム.*求める/,
    /プロンプト/,
    /ルール確認/,
    /出力例/,
  ].some((pattern) => pattern.test(text))
}

export function normalizeReplies(value, count) {
  const source = Array.isArray(value) ? value : []
  const replies = source
    .map(cleanReply)
    .filter((reply) => reply.length > 0)
    .filter((reply) => !isMetaReply(reply))

  return replies.slice(0, count)
}

function stripCodeFence(text) {
  return text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

function extractJsonObject(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return ''
  return text.slice(start, end + 1)
}

export function parseReplies(text, count) {
  const raw = String(text).trim()
  const withoutFence = stripCodeFence(raw)

  for (const candidate of [raw, withoutFence, extractJsonObject(withoutFence)]) {
    if (!candidate) continue

    try {
      const parsed = JSON.parse(candidate)
      if (Array.isArray(parsed?.replies)) return normalizeReplies(parsed.replies, count)
    } catch {
      // Try the next candidate, then fall through.
    }
  }

  const looksLikeStructuredJson =
    /^```(?:json)?/i.test(raw) || /^\s*\{/.test(withoutFence) || /"?replies"?\s*:/.test(raw)

  if (looksLikeStructuredJson) return []

  const lines = raw
    .split(/\n+/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-*>]\s*|\d+[.)、:：]\s*)/, '')
        .replace(/^["「]|["」]$/g, '')
        .trim(),
    )
    .filter(Boolean)

  return normalizeReplies(lines, count)
}

async function writeAiLog(entry) {
  const payload = {
    timestamp: new Date().toISOString(),
    model,
    ...entry,
  }

  await mkdir(path.dirname(logPath), { recursive: true })
  await appendFile(logPath, `${JSON.stringify(payload)}\n`, 'utf8')
}

async function generateReplies(prompt, count) {
  const startedAt = Date.now()
  let data = null

  const ollamaResponse = await fetch(`${ollamaBaseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      messages: [
        {
          role: 'system',
          content:
            'あなたは2chふう匿名掲示板の住民として、入力内容に応じて自然にレスします。返信文だけを指定件数の行数で返します。JSON、行頭の「1.」「2.」のような箇条書き番号、説明は禁止です。各返信は30文字以上90文字以内の一文にし、質問で終わらせません。返信対象への返事を最優先し、直近の流れは参考だけにします。共感だけで逃げず、名前付け、挨拶、確認、「〜して」「〜と言って」のような依頼には逆張りせず素直に応じます。点呼、番号と言われたら一番、二番、三番のように応じ、依頼を「面倒」「どうでもいい」「時間の無駄」と拒否しません。名前を考えてと言われたら具体的な名前を入れます。「こんにちはと言って」のような依頼では指定された言葉を返信に含めます。「〜に対して返信する」のようなメタ説明は禁止です。煽りすぎ、人格攻撃、差別表現、過度な罵倒は禁止です。',
        },
        { role: 'user', content: prompt },
      ],
      options: {
        temperature: 0.6,
        num_predict: 700,
      },
    }),
  })

  if (!ollamaResponse.ok) {
    const details = await ollamaResponse.text()
    await writeAiLog({
      ok: false,
      prompt,
      requestedCount: count,
      durationMs: Date.now() - startedAt,
      error: `Ollama request failed: ${ollamaResponse.status}`,
      details,
    })
    throw new Error(`Ollama request failed: ${ollamaResponse.status} ${details}`)
  }

  data = await ollamaResponse.json()
  const content = data?.message?.content ?? ''
  const thinking = data?.message?.thinking ?? ''
  const replies = parseReplies(content, count)

  await writeAiLog({
    ok: replies.length >= count,
    prompt,
    requestedCount: count,
    durationMs: Date.now() - startedAt,
    ollamaContent: content,
    ollamaThinking: thinking,
    parsedReplies: replies,
    rawOllamaResponse: data,
  })

  if (!content.trim()) {
    throw new Error('AI reply parse failed: Ollama returned thinking but no content')
  }

  if (replies.length < count) {
    throw new Error(`AI reply parse failed: expected ${count} replies, got ${replies.length}`)
  }

  return replies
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

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(port, '127.0.0.1', () => {
    console.log(`AI reply server: http://127.0.0.1:${port}/api/ai-reply`)
    console.log(`Ollama: ${ollamaBaseUrl} / model: ${model}`)
  })
}
