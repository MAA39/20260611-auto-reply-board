import { describe, expect, test } from 'vitest'
import type { BoardPost } from './types'
import {
  applyReplyAnchors,
  assignReplyAnchors,
  buildFallbackAiReplies,
  buildAiReplyPrompt,
  getAiReplyTargetCount,
  isQueuedHumanPost,
} from './aiReply'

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
      replyAnchors: [1, null, 2],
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
    expect(prompt).toContain('30文字以上、90文字以内')
    expect(prompt).toContain('返信文だけを 3 行で返す')
    expect(prompt).toContain('1行目: >>1への返事')
    expect(prompt).toContain('2行目: アンカーなし、話題への感想')
    expect(prompt).toContain('3行目: >>2のAIレスへの返事')
    expect(prompt).toContain('本文のみ返す。>>記号は書かない')
    expect(prompt).toContain('説教や注意喚起ばかりにしない')
    expect(prompt).toContain('大げさな社会論を連発しない')
    expect(prompt).toContain('中国語や簡体字を混ぜない')
    expect(prompt).toContain('正論で締めない')
    expect(prompt).toContain('指定件数ぴったり')
    expect(prompt).toContain('助言ではなく反応')
    expect(prompt).toContain('良いノリの例')
    expect(prompt).toContain('未来予測ではなく')
    expect(prompt).toContain('投稿本文の具体語')
    expect(prompt).toContain('3〜10件')
    expect(prompt).toContain('2chふう')
    expect(prompt).toContain('入力内容に応じて返す')
    expect(prompt).toContain('名前付け、挨拶、確認、依頼には短く応じる')
    expect(prompt).toContain('返信対象への返事を最優先する')
    expect(prompt).toContain('「〜して」「〜と言って」のような依頼は実行する')
    expect(prompt).toContain('依頼には逆張りせず素直に応じる')
    expect(prompt).toContain('名前を考えてと言われたら具体的な名前を入れる')
    expect(prompt).toContain('「こんにちはと言って」のような依頼では指定された言葉を返信に含める')
    expect(prompt).toContain('点呼、番号と言われたら一番、二番、三番のように応じる')
    expect(prompt).toContain('依頼を「面倒」「どうでもいい」「時間の無駄」と拒否しない')
    expect(prompt).toContain('「〜に対して返信する」のようなメタ説明は禁止')
    expect(prompt).toContain('良いノリの例')
  })
})

describe('assignReplyAnchors', () => {
  test('assigns anchors with target bias, no-anchor replies, and no long chains', () => {
    const existingPostNumbers = [1, 2, 3, 4, 5]
    const anchors = assignReplyAnchors(1, existingPostNumbers, 8, 'fixed-seed')
    const basePostNumber = Math.max(...existingPostNumbers)

    expect(anchors).toHaveLength(8)
    expect(anchors.filter((anchor) => anchor === 1).length).toBeGreaterThanOrEqual(4)
    expect(anchors.filter((anchor) => anchor === null).length).toBeGreaterThanOrEqual(2)

    for (let index = 1; index < anchors.length; index += 1) {
      const previousGeneratedNumber = basePostNumber + index
      expect(anchors[index]).not.toBe(previousGeneratedNumber)
    }

    let chainLength = 0
    for (let index = 1; index < anchors.length; index += 1) {
      const previous = anchors[index - 1]
      const current = anchors[index]

      if (typeof previous === 'number' && current === previous + 1) {
        chainLength += 1
      } else {
        chainLength = 0
      }

      expect(chainLength).toBeLessThanOrEqual(1)
    }
  })

  test('reserves some anchors for previous AI replies in longer batches', () => {
    const anchors = assignReplyAnchors(1, [1], 9, 'fixed-seed')

    expect(anchors.filter((anchor) => typeof anchor === 'number' && anchor > 1).length).toBeGreaterThanOrEqual(2)
  })

  test('describes generated AI anchors as replies to earlier generated lines', () => {
    const anchors = assignReplyAnchors(1, [1], 9, 'fixed-seed')
    const prompt = buildAiReplyPrompt({
      threadTitle: 'AI同士の会話',
      targetPost: basePost,
      recentPosts: [basePost],
      replyCount: 9,
      replyAnchors: anchors,
    })

    expect(prompt).toContain('この回答内の1行目')
    expect(prompt).toContain('この回答内の2行目')
  })
})

describe('applyReplyAnchors', () => {
  test('adds code-assigned anchors and removes model-generated anchors', () => {
    const replies = applyReplyAnchors(
      ['>>2 これはモデルが勝手に付けたアンカー', 'アンカーなしの本文', '>9 別の勝手なアンカー'],
      [1, null, 4],
    )

    expect(replies).toEqual([
      '>>1 これはモデルが勝手に付けたアンカー',
      'アンカーなしの本文',
      '>>4 別の勝手なアンカー',
    ])
  })
})

describe('buildFallbackAiReplies', () => {
  test('returns simple bulletin-board replies when the local LLM is unavailable', () => {
    const replies = buildFallbackAiReplies(basePost, 4)

    expect(replies).toHaveLength(4)
    expect(replies.every((reply) => reply.length > 0)).toBe(true)
    expect(replies[0]).toContain('エンジニア')
    expect(replies.some((reply) => reply.includes('ローカルAI'))).toBe(false)
  })
})

describe('getAiReplyTargetCount', () => {
  test('returns a stable reply count between 3 and 10 for each post', () => {
    const count = getAiReplyTargetCount(basePost)

    expect(count).toBeGreaterThanOrEqual(3)
    expect(count).toBeLessThanOrEqual(10)
    expect(getAiReplyTargetCount(basePost)).toBe(count)
    expect(getAiReplyTargetCount({ ...basePost, id: 'another-post' })).toBeGreaterThanOrEqual(3)
  })
})
