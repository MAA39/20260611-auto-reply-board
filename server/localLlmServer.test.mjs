import { describe, expect, test } from 'vitest'
import { parseReplies } from './localLlmServer.mjs'

describe('parseReplies', () => {
  test('extracts replies from fenced JSON instead of treating JSON syntax as replies', () => {
    const replies = parseReplies(
      [
        '```json',
        '{',
        '  "replies": [',
        '    "その感じ、なんとなく伝わる。",',
        '    "言葉にすると少し整理される時あるよね。",',
        '    "今はそのまま置いておくのもありだと思う。"',
        '  ]',
        '}',
        '```',
      ].join('\n'),
      3,
    )

    expect(replies).toEqual([
      'その感じ、なんとなく伝わる。',
      '言葉にすると少し整理される時あるよね。',
      '今はそのまま置いておくのもありだと思う。',
    ])
  })

  test('does not use JSON fragments as fallback line replies', () => {
    const replies = parseReplies(['```json', '{', 'replies": ['].join('\n'), 3)

    expect(replies).toEqual([])
  })

  test('returns only generated replies and does not pad missing replies', () => {
    const replies = parseReplies(['1件目だけは返ってきた。', '2件目までは返ってきた。'].join('\n'), 3)

    expect(replies).toEqual(['1件目だけは返ってきた。', '2件目までは返ってきた。'])
  })

  test('filters meta explanation before selecting the requested replies', () => {
    const replies = parseReplies(
      [
        'ルール違反のため、JSON形式での出力は行えません。匿名掲示板の住民として、自然な日本語の返信を3件生成します。',
        '',
        '1. 一番、ログ取り係ここにおるで、まずはちゃんと動いてるっぽいな。',
        '2. 二番、バグ見張り民も点呼済みや、番号つきで確認していこうぜ。',
        '3. 三番、深夜デプロイ民もいるぞ、これで一応三人そろった感じやな。',
      ].join('\n'),
      3,
    )

    expect(replies).toEqual([
      '一番、ログ取り係ここにおるで、まずはちゃんと動いてるっぽいな。',
      '二番、バグ見張り民も点呼済みや、番号つきで確認していこうぜ。',
      '三番、深夜デプロイ民もいるぞ、これで一応三人そろった感じやな。',
    ])
  })
})
