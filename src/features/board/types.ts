export type AutoReplyStatus = 'idle' | 'running' | 'done'
export type AuthorType = 'human' | 'bot'
export type ReplyStatus = 'none' | 'queued' | 'processing' | 'done' | 'failed'

export type BoardThread = {
  id: string
  title: string
  bodyPreview: string
  postCount: number
  autoReplyStatus: AutoReplyStatus
  createdAt: Date | null
  updatedAt: Date | null
}

export type BoardPost = {
  id: string
  threadId: string
  number: number
  authorType: AuthorType
  authorName: string
  body: string
  createdAt: Date | null
  replyStatus: ReplyStatus
  sourcePostId?: string
}

export type CreateThreadInput = {
  title: string
  body: string
}
