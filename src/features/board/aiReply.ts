import type { BoardPost } from './types'

export function isQueuedHumanPost(post: BoardPost): boolean {
  return post.authorType === 'human' && post.replyStatus === 'queued'
}

export function buildAiReplyPrompt({
  threadTitle,
  targetPost,
  recentPosts,
  replyCount,
}: {
  threadTitle: string
  targetPost: BoardPost
  recentPosts: BoardPost[]
  replyCount: number
}): string {
  const history = recentPosts
    .slice(-8)
    .map((post) => `${post.number}. ${post.authorName}: ${post.body}`)
    .join('\n')

  return `
あなたは匿名掲示板の住民として、相手を攻撃せず短く返信します。
スレッド名: ${threadTitle}
必要な返信数: ${replyCount}件

直近の流れ:
${history}

返信対象:
${targetPost.number}. ${targetPost.authorName}: ${targetPost.body}

ルール:
- JSONだけを返す
- 形式は {"replies":["返信1","返信2","返信3"]}
- replies は必ず ${replyCount} 件
- 日本語で返信する
- 100文字以内
- 各返信は一文だけ
- 質問で終わらない
- 医療診断、断定的な人生助言、攻撃的な言葉は禁止
- アドバイスより、共感や相づちを優先する
- 「AIです」と名乗らない
- 掲示板のレスらしく、少し自然な口調にする
- 毎回少し違う角度で返す
`.trim()
}
