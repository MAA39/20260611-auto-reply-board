import type { BoardPost } from './types'

export type AutoReplyDraft = Pick<
  BoardPost,
  'number' | 'authorType' | 'authorName' | 'body'
> & {
  delayMs: number
}

const profiles = [
  {
    name: '名無しさん@共感派',
    lines: [
      'わかる。そういうの、頭では大したことないって思おうとしても地味に残るよね。',
      'そこまで言葉にできてる時点で、もう半分整理できてる感じする。',
    ],
  },
  {
    name: '名無しさん@俯瞰勢',
    lines: [
      '別角度で見ると、ちゃんと引っかかった理由を拾えてるのが大事そう。',
      '出来事そのものと、そこから浮かんだ解釈を分けて見られると少し楽になるかも。',
    ],
  },
  {
    name: '名無しさん@経験者',
    lines: [
      '自分も似た感じの時あった。あとから見ると、反応した自分にも理由はあったなって思った。',
      'すぐ結論を出さんで、今日はメモできただけで十分ちゃうかな。',
    ],
  },
  {
    name: '名無しさん@軽め',
    lines: [
      '掲示板的には「それは一回お茶飲も」案件。',
      '深刻にしすぎず、でも雑にもせず、ちょうど真ん中で置いとこ。',
    ],
  },
]

export function buildAutoReplies(seedText: string, startNumber: number): AutoReplyDraft[] {
  const normalized = seedText.trim()
  const offset = normalized.length % profiles.length
  const selectedProfiles = [...profiles.slice(offset), ...profiles.slice(0, offset)].slice(0, 3)

  return selectedProfiles.map((profile, index) => ({
    number: startNumber + index,
    authorType: 'bot',
    authorName: profile.name,
    body: profile.lines[(normalized.length + index) % profile.lines.length],
    delayMs: 900 + index * 1200,
  }))
}
