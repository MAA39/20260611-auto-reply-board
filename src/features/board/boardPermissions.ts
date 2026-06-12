import type { BoardPost, BoardThread } from './types'

export function canManageThread(thread: BoardThread): boolean {
  void thread
  return true
}

export function canManagePost(post: BoardPost): boolean {
  return post.authorType === 'human'
}
