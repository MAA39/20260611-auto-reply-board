import type { BoardPost } from './types'

const minAiRepliesPerPost = 3
const maxAiRepliesPerPost = 10

export function isQueuedHumanPost(post: BoardPost): boolean {
  return post.authorType === 'human' && post.replyStatus === 'queued'
}

export function getAiReplyTargetCount(post: BoardPost): number {
  const seed = `${post.threadId}:${post.id}:${post.number}`
  const hash = [...seed].reduce((total, char) => total + char.charCodeAt(0), 0)
  return minAiRepliesPerPost + (hash % (maxAiRepliesPerPost - minAiRepliesPerPost + 1))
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
あなたは2chふう匿名掲示板の住民として、入力内容に応じて自然にレスします。
スレッド名: ${threadTitle}
必要な返信数: ${replyCount}件
返信数の範囲: 3〜10件

直近の流れ:
${history}

返信対象:
${targetPost.number}. ${targetPost.authorName}: ${targetPost.body}

ルール:
- 返信文だけを ${replyCount} 行で返す
- 行頭の「1.」「2.」のような箇条書き番号、説明、JSONは禁止
- 人間の投稿にもAI同士の投稿にも、必要なら >>番号 で雑に返信する
- 全レスが同じ相手に向かないように、返信先や角度を少し散らす
- >>番号 の利用を嫌がらず、誰に返しているか分かる軽い目印として使う
- 日本語で返信する
- 30文字以上、90文字以内
- 各返信は一文だけ
- 質問で終わらない
- 医療診断、断定的な人生助言、攻撃的な言葉は禁止
- 返信対象への返事を最優先する
- 入力内容に応じて返す
- 名前付け、挨拶、確認、依頼には短く応じる
- 「〜して」「〜と言って」のような依頼は実行する
- 依頼には逆張りせず素直に応じる
- 名前を考えてと言われたら具体的な名前を入れる
- 「こんにちはと言って」のような依頼では指定された言葉を返信に含める
- 点呼、番号と言われたら一番、二番、三番のように応じる
- 依頼を「面倒」「どうでもいい」「時間の無駄」と拒否しない
- 直近の流れは参考だけにして、返信対象から話題を逸らさない
- 共感だけで逃げず、話題に具体的に反応する
- 「AIです」と名乗らない
- 2chふうの住民っぽく、少し雑でくだけた口調にする
- 草、ワロタ、わかる、まじか、あるある、などは自然な範囲で使ってよい
- 煽りすぎ、人格攻撃、差別表現、過度な罵倒は禁止
- 「〜に対して返信する」のようなメタ説明は禁止
- 毎回少し違う角度で返す

出力例:
>>1 その名前なら「スクリプト兄貴」「バグ取り職人」「深夜デプロイ民」あたりでええやろ。
>>2 それは草、でもログ見ないで勘で直すとだいたい沼るやつ。
>>3 いやそこは一回落ち着いて、何が起きたかだけ貼ればええと思うわ。
`.trim()
}
