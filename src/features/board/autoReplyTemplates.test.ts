import { describe, expect, test } from 'vitest'
import { buildAutoReplies } from './autoReplyTemplates'

describe('buildAutoReplies', () => {
  test('creates three delayed bot posts with sequential numbers', () => {
    const replies = buildAutoReplies('上司に資料ミスを指摘されてへこんだ', 2)

    expect(replies).toHaveLength(3)
    expect(replies.map((reply) => reply.number)).toEqual([2, 3, 4])
    expect(replies.every((reply) => reply.authorType === 'bot')).toBe(true)
    expect(replies.every((reply) => reply.delayMs > 0)).toBe(true)
  })
})
