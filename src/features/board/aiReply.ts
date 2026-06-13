import type { BoardPost } from './types'

const minAiRepliesPerPost = 3
const maxAiRepliesPerPost = 10

export type ReplyAnchor = number | null

export function isQueuedHumanPost(post: BoardPost): boolean {
  return post.authorType === 'human' && post.replyStatus === 'queued'
}

export function getAiReplyTargetCount(post: BoardPost): number {
  const seed = `${post.threadId}:${post.id}:${post.number}`
  const hash = [...seed].reduce((total, char) => total + char.charCodeAt(0), 0)
  return minAiRepliesPerPost + (hash % (maxAiRepliesPerPost - minAiRepliesPerPost + 1))
}

function createSeededRandom(seed: string): () => number {
  let state = [...seed].reduce((total, char) => (total * 31 + char.charCodeAt(0)) >>> 0, 2166136261)

  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function countTargetAnchors(anchors: ReplyAnchor[], targetPostNumber: number): number {
  return anchors.filter((anchor) => anchor === targetPostNumber).length
}

function countEmptyAnchors(anchors: ReplyAnchor[]): number {
  return anchors.filter((anchor) => anchor === null).length
}

function countGeneratedAnchors(anchors: ReplyAnchor[], basePostNumber: number): number {
  return anchors.filter((anchor) => typeof anchor === 'number' && anchor > basePostNumber).length
}

function wouldCreateLongChain(anchors: ReplyAnchor[], nextAnchor: ReplyAnchor): boolean {
  if (typeof nextAnchor !== 'number' || anchors.length < 2) return false

  const previous = anchors[anchors.length - 1]
  const beforePrevious = anchors[anchors.length - 2]

  return (
    typeof previous === 'number' &&
    typeof beforePrevious === 'number' &&
    previous === beforePrevious + 1 &&
    nextAnchor === previous + 1
  )
}

function pickGeneratedAnchorCandidate({
  previousGeneratedPostNumbers,
  generatedPostNumber,
  random,
}: {
  previousGeneratedPostNumbers: number[]
  generatedPostNumber: number
  random: () => number
}): ReplyAnchor {
  const candidates = previousGeneratedPostNumbers.filter((number) => number !== generatedPostNumber - 1)
  if (candidates.length === 0) return null

  return candidates[Math.floor(random() * candidates.length)]
}

function pickAnchorCandidate({
  targetPostNumber,
  existingPostNumbers,
  previousGeneratedPostNumbers,
  generatedPostNumber,
  random,
}: {
  targetPostNumber: number
  existingPostNumbers: number[]
  previousGeneratedPostNumbers: number[]
  generatedPostNumber: number
  random: () => number
}): ReplyAnchor {
  const roll = random()
  if (roll < 0.5) return targetPostNumber
  if (roll < 0.75) return null

  const candidates = [...new Set([...existingPostNumbers, ...previousGeneratedPostNumbers])].filter(
    (number) => number !== generatedPostNumber - 1,
  )
  if (candidates.length === 0) return targetPostNumber

  return candidates[Math.floor(random() * candidates.length)]
}

export function assignReplyAnchors(
  targetPostNumber: number,
  existingPostNumbers: number[],
  count: number,
  seed = `${targetPostNumber}:${existingPostNumbers.join(',')}:${count}`,
): ReplyAnchor[] {
  const random = createSeededRandom(seed)
  const anchors: ReplyAnchor[] = []
  const targetMinimum = Math.ceil(count * 0.5)
  const emptyMinimum = Math.max(1, Math.floor(count * 0.25))
  const basePostNumber = Math.max(...existingPostNumbers, targetPostNumber)
  const generatedMinimum = count >= 6 ? Math.max(1, Math.floor(count * 0.25)) : 0

  for (let index = 0; index < count; index += 1) {
    const remaining = count - index
    const generatedPostNumber = basePostNumber + index + 1
    const previousGeneratedPostNumbers = Array.from({ length: index }, (_, previousIndex) => {
      return basePostNumber + previousIndex + 1
    })
    const generatedCandidate = pickGeneratedAnchorCandidate({
      previousGeneratedPostNumbers,
      generatedPostNumber,
      random,
    })
    const targetDeficit = Math.max(0, targetMinimum - countTargetAnchors(anchors, targetPostNumber))
    const emptyDeficit = Math.max(0, emptyMinimum - countEmptyAnchors(anchors))
    const generatedDeficit = Math.max(0, generatedMinimum - countGeneratedAnchors(anchors, basePostNumber))
    const shouldFillRequiredSlot = targetDeficit + emptyDeficit + generatedDeficit >= remaining
    const needsGenerated = shouldFillRequiredSlot && generatedDeficit > 0 && generatedCandidate !== null
    const needsTarget = shouldFillRequiredSlot && targetDeficit > 0
    const needsEmpty = shouldFillRequiredSlot && emptyDeficit > 0
    let anchor = needsGenerated
      ? generatedCandidate
      : needsTarget
        ? targetPostNumber
        : needsEmpty
          ? null
        : pickAnchorCandidate({
            targetPostNumber,
            existingPostNumbers,
            previousGeneratedPostNumbers,
            generatedPostNumber,
            random,
          })

    if (anchor === generatedPostNumber - 1 || wouldCreateLongChain(anchors, anchor)) {
      anchor = anchor === targetPostNumber ? null : targetPostNumber
    }

    if (wouldCreateLongChain(anchors, anchor)) {
      anchor = null
    }

    anchors.push(anchor)
  }

  return anchors
}

export function applyReplyAnchors(replies: string[], anchors: ReplyAnchor[]): string[] {
  return replies.map((reply, index) => {
    const cleanReply = reply.replace(/^>+\d+\s*/, '').trim()
    const anchor = anchors[index]
    return typeof anchor === 'number' ? `>>${anchor} ${cleanReply}` : cleanReply
  })
}

export function buildFallbackAiReplies(targetPost: BoardPost, count: number): string[] {
  const topic = targetPost.body.trim().replace(/\s+/g, ' ').slice(0, 28) || 'それ'
  const templates = [
    `${topic}って話、雑に見えて地味にスレ伸びるやつだな`,
    `わかる、${topic}の時点でちょっと引っかかる感じあるわ`,
    `${topic}、これだけで何人か反応してくるの掲示板っぽい`,
    `それは草、${topic}だけ投げられても妙に気になるんだよな`,
    `まあ${topic}なら、とりあえず一回レス付けたくなる空気はある`,
    `なんか分からんけど、${topic}って文字面だけで少し強い`,
    `その話題、深掘りするほどでもないのに妙に残るタイプだわ`,
    `とりあえず置いとくにはちょうどいい話題でワロタ`,
    `名無しが集まって雑に拾うには、こういう投稿が一番やりやすい`,
    `スレの最初としては十分だろ、あとは流れでどうにかなるやつ`,
  ]

  return Array.from({ length: count }, (_, index) => templates[index % templates.length])
}

export function buildAiReplyPrompt({
  threadTitle,
  targetPost,
  recentPosts,
  replyCount,
  replyAnchors,
}: {
  threadTitle: string
  targetPost: BoardPost
  recentPosts: BoardPost[]
  replyCount: number
  replyAnchors: ReplyAnchor[]
}): string {
  const history = recentPosts
    .slice(-8)
    .map((post) => `${post.number}. ${post.authorName}: ${post.body}`)
    .join('\n')
  const latestExistingPostNumber = Math.max(...recentPosts.map((post) => post.number), targetPost.number)
  const postByNumber = new Map(recentPosts.map((post) => [post.number, post]))
  const lineRoles = replyAnchors
    .map((anchor, index) => {
      if (typeof anchor !== 'number') {
        return `${index + 1}行目: アンカーなし、話題への感想・横レス`
      }

      const referencedPost = postByNumber.get(anchor)
      const isGeneratedAiReply = anchor > latestExistingPostNumber
      const isAiReply = referencedPost?.authorType === 'bot' || isGeneratedAiReply
      if (isGeneratedAiReply) {
        return `${index + 1}行目: この回答内の${anchor - latestExistingPostNumber}行目（投稿番号>>${anchor}になるAIレス）への返事`
      }

      return isAiReply
        ? `${index + 1}行目: >>${anchor}のAIレスへの返事`
        : `${index + 1}行目: >>${anchor}への返事`
    })
    .join('\n')

  return `
あなたは2chふう匿名掲示板の住民として、入力内容に応じて自然にレスします。
あなたは相談員でも教師でもなく、助言ではなく反応を返す名無しです。
スレッド名: ${threadTitle}
必要な返信数: ${replyCount}件
返信数の範囲: 3〜10件

直近の流れ:
${history}

返信対象:
${targetPost.number}. ${targetPost.authorName}: ${targetPost.body}

行ごとの役割:
${lineRoles}

ルール:
- 返信文だけを ${replyCount} 行で返す
- 指定件数ぴったり返す。足りない場合は「それは草」「わかる」系の横レスで埋める
- 行頭の「1.」「2.」のような箇条書き番号、説明、JSONは禁止
- 本文のみ返す。>>記号は書かない
- 行ごとの役割に沿って、人間の投稿にもAI同士の投稿にも雑に反応する
- 日本語で返信する
- 30文字以上、90文字以内
- 各返信は一文だけ
- 質問で終わらない
- 医療診断、断定的な人生助言、攻撃的な言葉は禁止
- 返信対象への返事を最優先する
- 入力内容に応じて返す
- 未来予測ではなく、投稿本文の具体語や言い回しに反応する
- 説教や注意喚起ばかりにしない
- 助言役ではなく、同じスレにいる住民同士の雑談として返す
- 便利さへの軽い驚き、茶化し、あるある、横レスを優先する
- AIレス宛の行では、前のAIの発言に乗っかる、軽くツッコむ、別角度を足す
- 大げさな社会論を連発しない
- 最後を教訓や正論で締めない
- 中国語や簡体字を混ぜない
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

良いノリの例:
金払ったら助かるどころか、こっちの怠惰まで全力で加速してくるの草。
それな、困ってないのに助かりすぎて逆に落ち着かないやつ。
便利すぎて財布より先に判断力が軽くなる感じ、ちょっと分かるわ。
課金したら救世主じゃなくて生活破壊兵器が来たみたいでワロタ。
それ、困ってない顔しながら内心ちょっとニヤついてるやつだろ。
助かりすぎて「助けて」と言う前に終わってるの、普通にバグっぽい。
AI側も「また何か投げてきたわ」くらいの顔で待機してそう。
便利すぎる道具って、最初だけ丁寧に扱ってすぐ雑に呼び出すんよな。
困ってないのに呼びたくなる時点で、もう掲示板にスレ立てる案件。
`.trim()
}
