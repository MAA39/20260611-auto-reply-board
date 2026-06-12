import { describe, expect, test } from 'vitest'
import type { BoardPost } from './types'
import { buildAiReplyPrompt, isQueuedHumanPost } from './aiReply'

const basePost: BoardPost = {
  id: 'post-1',
  threadId: 'thread-1',
  number: 1,
  authorType: 'human',
  authorName: '投稿者',
  body: 'エンジニアの仕事が向いてない気がしてつらい',
  createdAt: null,
  replyStatus: 'queued',
}

describe('isQueuedHumanPost', () => {
  test('detects human posts waiting for an AI reply', () => {
    expect(isQueuedHumanPost(basePost)).toBe(true)
    expect(isQueuedHumanPost({ ...basePost, authorType: 'bot' })).toBe(false)
    expect(isQueuedHumanPost({ ...basePost, replyStatus: 'done' })).toBe(false)
  })
})

describe('buildAiReplyPrompt', () => {
  test('includes the thread title, latest post, and previous posts', () => {
    const prompt = buildAiReplyPrompt({
      threadTitle: 'AI強い技死んだ',
      targetPost: basePost,
      replyCount: 3,
      recentPosts: [
        basePost,
        {
          ...basePost,
          id: 'post-2',
          number: 2,
          authorType: 'bot',
          authorName: '名無しさん@AI',
          body: '前の返信',
          replyStatus: 'none',
        },
      ],
    })

    expect(prompt).toContain('AI強い技死んだ')
    expect(prompt).toContain('エンジニアの仕事が向いてない気がしてつらい')
    expect(prompt).toContain('前の返信')
    expect(prompt).toContain('100文字以内')
    expect(prompt).toContain('replies は必ず 3 件')
  })
})
