import { describe, expect, test } from 'vitest'
import type { BoardPost, BoardThread } from './types'
import { canManagePost, canManageThread } from './boardPermissions'

const thread: BoardThread = {
  id: 'thread-1',
  title: 'タイトル',
  bodyPreview: '本文',
  postCount: 1,
  autoReplyStatus: 'running',
  createdAt: null,
  updatedAt: null,
}

const post: BoardPost = {
  id: 'post-1',
  threadId: 'thread-1',
  number: 1,
  authorType: 'human',
  authorName: '投稿者',
  body: '本文',
  createdAt: null,
  replyStatus: 'done',
}

describe('board permissions', () => {
  test('allows thread management in this no-auth assignment app', () => {
    expect(canManageThread(thread)).toBe(true)
  })

  test('allows human post management and protects bot posts', () => {
    expect(canManagePost(post)).toBe(true)
    expect(canManagePost({ ...post, authorType: 'bot' })).toBe(false)
  })
})
