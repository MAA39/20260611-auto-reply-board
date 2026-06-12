import { describe, expect, test } from 'vitest'
import { appendSseChunk, parseSseEvents } from './aiReplyStream'

describe('parseSseEvents', () => {
  test('parses complete SSE events and keeps an incomplete tail', () => {
    const result = parseSseEvents(
      ['event: chunk', 'data: {"text":"一番"}', '', 'event: done', 'data: {"replies":["一番"]}'].join('\n'),
    )

    expect(result.events).toEqual([{ event: 'chunk', data: '{"text":"一番"}' }])
    expect(result.rest).toBe('event: done\ndata: {"replies":["一番"]}')
  })

  test('appends streamed text chunks to the current preview', () => {
    expect(appendSseChunk('一番', { text: '、点呼' })).toBe('一番、点呼')
  })
})
