import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import './App.css'
import {
  applyReplyAnchors,
  assignReplyAnchors,
  buildAiReplyPrompt,
  getAiReplyTargetCount,
} from './features/board/aiReply'
import { streamAiReplies } from './features/board/aiReplyStream'
import { canManagePost, canManageThread } from './features/board/boardPermissions'
import {
  addPost,
  claimPostForAiReply,
  createThread,
  deletePost,
  deleteThread,
  markPostReplyStatus,
  subscribePosts,
  subscribeThreads,
  updatePost,
  updateThread,
} from './features/board/boardRepository'
import type { BoardPost, BoardThread } from './features/board/types'
import { firebaseConfigError } from './lib/firebase/firebaseApp'

const aiReplyApiUrl = import.meta.env.VITE_AI_REPLY_API_URL ?? 'http://127.0.0.1:8789/api/ai-reply'
const aiReplyStreamApiUrl =
  import.meta.env.VITE_AI_REPLY_STREAM_API_URL ??
  aiReplyApiUrl.replace(/\/api\/ai-reply$/, '/api/ai-reply-stream')
const aiReplyRetryLimit = 2

function formatDate(date: Date | null) {
  if (!date) return '同期中'
  return new Intl.DateTimeFormat('ja-JP', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function countAiRepliesForPost(posts: BoardPost[], postId: string): number {
  return posts.filter((post) => post.authorType === 'bot' && post.sourcePostId === postId).length
}

function App() {
  const [threads, setThreads] = useState<BoardThread[]>([])
  const [posts, setPosts] = useState<BoardPost[]>([])
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const [newBody, setNewBody] = useState('')
  const [replyBody, setReplyBody] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [isReplying, setIsReplying] = useState(false)
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null)
  const [editingThreadTitle, setEditingThreadTitle] = useState('')
  const [editingThreadBody, setEditingThreadBody] = useState('')
  const [editingPostId, setEditingPostId] = useState<string | null>(null)
  const [editingPostBody, setEditingPostBody] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aiReplyPreviews, setAiReplyPreviews] = useState<Record<string, string>>({})
  const localProcessingPostIds = useRef(new Set<string>())

  useEffect(() => {
    if (firebaseConfigError) return

    return subscribeThreads((nextThreads) => {
      setThreads(nextThreads)
      setSelectedThreadId((current) => current ?? nextThreads[0]?.id ?? null)
    })
  }, [])

  useEffect(() => {
    if (!selectedThreadId || firebaseConfigError) return

    return subscribePosts(selectedThreadId, setPosts)
  }, [selectedThreadId])

  const selectedThread = useMemo(
    () => threads.find((thread) => thread.id === selectedThreadId) ?? null,
    [selectedThreadId, threads],
  )

  const aiReplyState = useMemo(() => {
    const processing = posts.filter((post) => post.authorType === 'human' && post.replyStatus === 'processing')
    const queued = posts.filter((post) => post.authorType === 'human' && post.replyStatus === 'queued')
    const failed = posts.filter((post) => post.authorType === 'human' && post.replyStatus === 'failed')
    const incomplete = posts.filter(
      (post) => post.authorType === 'human' && countAiRepliesForPost(posts, post.id) < getAiReplyTargetCount(post),
    )

    return {
      processingCount: processing.length,
      queuedCount: queued.length,
      failedCount: failed.length,
      incompleteCount: incomplete.length,
      isActive: processing.length > 0 || queued.length > 0 || incomplete.length > 0,
    }
  }, [posts])

  const respondWithAi = useCallback(
    async (
      threadTitle: string,
      targetPost: BoardPost,
      recentPosts: BoardPost[],
      existingReplyCount: number,
    ) => {
      const claimed = await claimPostForAiReply(targetPost.threadId, targetPost.id)
      if (!claimed) return

      let successCount = 0
      try {
        const targetReplyCount = getAiReplyTargetCount(targetPost)
        const neededReplyCount = targetReplyCount - existingReplyCount
        const replyAnchors = assignReplyAnchors(
          targetPost.number,
          recentPosts.map((post) => post.number),
          neededReplyCount,
          `${targetPost.threadId}:${targetPost.id}:${existingReplyCount}:${neededReplyCount}`,
        )
        setAiReplyPreviews((current) => ({ ...current, [targetPost.id]: '' }))
        const prompt = buildAiReplyPrompt({
          threadTitle,
          targetPost,
          recentPosts,
          replyCount: neededReplyCount,
          replyAnchors,
        })
        let replies: string[] | null = null

        for (let attempt = 0; attempt <= aiReplyRetryLimit; attempt += 1) {
          try {
            const data = await streamAiReplies({
              url: aiReplyStreamApiUrl,
              prompt,
              count: neededReplyCount,
              onChunk: (text) => {
                setAiReplyPreviews((current) => ({
                  ...current,
                  [targetPost.id]: `${current[targetPost.id] ?? ''}${text}`,
                }))
              },
            })
            const parsedReplies = applyReplyAnchors(data, replyAnchors)
              .filter((reply: unknown): reply is string => typeof reply === 'string')
              .map((reply: string) => reply.trim())
              .filter(Boolean)
              .slice(0, neededReplyCount)
            if (parsedReplies.length === 0) throw new Error('AI返信が空でした。')
            replies = parsedReplies
            break
          } catch (caught) {
            if (attempt === aiReplyRetryLimit) {
              throw caught
            }
            setAiReplyPreviews((current) => ({ ...current, [targetPost.id]: '' }))
          }
        }

        if (replies === null || replies.length === 0) {
          throw new Error('AI返信が空でした。')
        }

        for (const [index, reply] of replies.entries()) {
          await addPost(
            targetPost.threadId,
            reply,
            recentPosts.length + existingReplyCount + index + 1,
            'bot',
            `名無しさん@AI ${existingReplyCount + index + 1}`,
            targetPost.id,
          )
          successCount += 1
        }
        setAiReplyPreviews((current) => {
          const next = { ...current }
          delete next[targetPost.id]
          return next
        })
        await markPostReplyStatus(targetPost.threadId, targetPost.id, 'done')
      } catch (caught) {
        await markPostReplyStatus(targetPost.threadId, targetPost.id, successCount > 0 ? 'done' : 'failed')
        const message = caught instanceof Error ? caught.message : 'AI返信に失敗しました。'
        setAiReplyPreviews((current) => ({
          ...current,
          [targetPost.id]: `${current[targetPost.id] ?? ''}\n[${message}]`.trim(),
        }))
        setError(message)
      }
    },
    [],
  )

  useEffect(() => {
      if (!selectedThread || posts.length === 0) return

    for (const post of posts) {
      const existingReplyCount = countAiRepliesForPost(posts, post.id)
      const targetReplyCount = getAiReplyTargetCount(post)
      const needsAiReplies =
        post.authorType === 'human' &&
        post.replyStatus !== 'processing' &&
        existingReplyCount < targetReplyCount
      if (!needsAiReplies || localProcessingPostIds.current.has(post.id)) continue

      localProcessingPostIds.current.add(post.id)
      void respondWithAi(selectedThread.title, post, posts, existingReplyCount).finally(() => {
        localProcessingPostIds.current.delete(post.id)
      })
      break
    }
  }, [posts, respondWithAi, selectedThread])

  async function handleCreateThread(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!newTitle.trim() || !newBody.trim() || isCreating) return

    setIsCreating(true)
    setError(null)
    try {
      const threadId = await createThread({ title: newTitle, body: newBody })
      setPosts([])
      setSelectedThreadId(threadId)
      setNewTitle('')
      setNewBody('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'スレッド作成に失敗しました。')
    } finally {
      setIsCreating(false)
    }
  }

  async function handleAddReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedThreadId || !replyBody.trim() || isReplying) return

    setIsReplying(true)
    setError(null)
    try {
      await addPost(selectedThreadId, replyBody, posts.length + 1)
      setReplyBody('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'レス投稿に失敗しました。')
    } finally {
      setIsReplying(false)
    }
  }

  function startEditThread(thread: BoardThread) {
    setEditingThreadId(thread.id)
    setEditingThreadTitle(thread.title)
    setEditingThreadBody(thread.bodyPreview)
  }

  async function handleUpdateThread(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingThreadId || !editingThreadTitle.trim() || !editingThreadBody.trim() || isSaving) {
      return
    }

    setIsSaving(true)
    setError(null)
    try {
      await updateThread(editingThreadId, {
        title: editingThreadTitle,
        body: editingThreadBody,
      })
      setEditingThreadId(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'スレッド更新に失敗しました。')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDeleteThread(threadId: string) {
    if (!window.confirm('このスレッドと投稿を削除しますか？')) return

    setError(null)
    try {
      await deleteThread(threadId)
      if (selectedThreadId === threadId) {
        setSelectedThreadId(null)
        setPosts([])
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'スレッド削除に失敗しました。')
    }
  }

  function startEditPost(post: BoardPost) {
    setEditingPostId(post.id)
    setEditingPostBody(post.body)
  }

  async function handleUpdatePost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedThreadId || !editingPostId || !editingPostBody.trim() || isSaving) return

    setIsSaving(true)
    setError(null)
    try {
      await updatePost(selectedThreadId, editingPostId, editingPostBody)
      setEditingPostId(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '投稿更新に失敗しました。')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDeletePost(post: BoardPost) {
    if (!window.confirm('この投稿を削除しますか？')) return

    setError(null)
    try {
      await deletePost(post.threadId, post.id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '投稿削除に失敗しました。')
    }
  }

  if (firebaseConfigError) {
    return (
      <main className="setup-shell">
        <section className="setup-panel">
          <p className="eyebrow">Firebase setup</p>
          <h1>自動レス掲示板</h1>
          <p>Firebase設定がまだ入っていません。</p>
          <pre>{firebaseConfigError}</pre>
          <p>.env.example をコピーして .env.local を作成してください。</p>
        </section>
      </main>
    )
  }

  return (
    <main className="board-shell">
      <aside className="control-column">
        <div className="control-top">
          <section className="sidebar">
            <div className="brand-block">
              <p className="eyebrow">Firestore onSnapshot demo</p>
              <h1>自動レス掲示板</h1>
              <p>
                スレを立てると人間の投稿を検知してローカルLLMが返信します。別タブで開くと更新が即時反映されます。
              </p>
            </div>

            <form className="thread-form" onSubmit={handleCreateThread}>
              <label>
                スレタイ
                <input
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  placeholder="例: 今日ちょっとへこんだ話"
                  maxLength={60}
                />
              </label>
              <label>
                本文
                <textarea
                  value={newBody}
                  onChange={(event) => setNewBody(event.target.value)}
                  placeholder="最初の投稿を書いてください"
                  rows={4}
                />
              </label>
              <button type="submit" disabled={isCreating || !newTitle.trim() || !newBody.trim()}>
                {isCreating ? '作成中...' : 'スレッドを立てる'}
              </button>
            </form>

            {error && <p className="error-message">{error}</p>}
          </section>

          <section className="learning-note">
            <h2>今回の学習ポイント</h2>
            <p>
              Firestoreの変更を <code>onSnapshot</code>{' '}
              で購読し、人間の投稿だけをローカルLLMへ送ります。返信もFirestoreに保存します。
            </p>
          </section>
        </div>

        <section className="thread-list" aria-label="スレッド一覧">
          <div className="section-header">
            <span>Threads</span>
            <strong>{threads.length}</strong>
          </div>
          {threads.length === 0 ? (
            <div className="empty-state">まだスレッドがありません。上のフォームから作成してください。</div>
          ) : (
            threads.map((thread) => (
              <article
                className={`thread-card ${thread.id === selectedThreadId ? 'is-active' : ''}`}
                key={thread.id}
              >
                {editingThreadId === thread.id ? (
                  <form className="inline-edit-form" onSubmit={handleUpdateThread}>
                    <input
                      value={editingThreadTitle}
                      onChange={(event) => setEditingThreadTitle(event.target.value)}
                      aria-label="スレッドタイトルを編集"
                    />
                    <textarea
                      value={editingThreadBody}
                      onChange={(event) => setEditingThreadBody(event.target.value)}
                      aria-label="スレッド本文を編集"
                      rows={3}
                    />
                    <div className="action-row">
                      <button type="submit" disabled={isSaving}>
                        保存
                      </button>
                      <button type="button" className="secondary-button" onClick={() => setEditingThreadId(null)}>
                        やめる
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <button
                      className="thread-select"
                      type="button"
                      onClick={() => {
                        setPosts([])
                        setSelectedThreadId(thread.id)
                      }}
                    >
                      <span className="thread-title">{thread.title}</span>
                      <span className="thread-preview">{thread.bodyPreview}</span>
                      <span className="thread-meta">
                        <span>{thread.postCount} posts</span>
                        <span>{thread.autoReplyStatus === 'running' ? 'AI返信あり' : '更新済み'}</span>
                        <span>{formatDate(thread.updatedAt)}</span>
                      </span>
                    </button>
                    {canManageThread(thread) && (
                      <div className="action-row">
                        <button type="button" className="secondary-button" onClick={() => startEditThread(thread)}>
                          編集
                        </button>
                        <button type="button" className="danger-button" onClick={() => handleDeleteThread(thread.id)}>
                          削除
                        </button>
                      </div>
                    )}
                  </>
                )}
              </article>
            ))
          )}
        </section>
      </aside>

      <section className="post-pane" aria-label="投稿一覧">
        {selectedThread ? (
          <>
            <header className="post-header">
              <div>
                <p className="eyebrow">Thread detail</p>
                <h2>{selectedThread.title}</h2>
              </div>
              <div className="header-status">
                {aiReplyState.isActive && (
                  <span className="ai-status-badge">
                    AI返信中
                    {aiReplyState.processingCount > 0 && ` ${aiReplyState.processingCount}`}
                    {aiReplyState.queuedCount > 0 && ` / 待ち ${aiReplyState.queuedCount}`}
                  </span>
                )}
                {aiReplyState.failedCount > 0 && (
                  <span className="ai-status-badge failed">失敗 {aiReplyState.failedCount}</span>
                )}
                <span className="live-badge">LIVE</span>
              </div>
            </header>

            <div className="post-list">
              {posts.map((post) => (
                <Fragment key={post.id}>
                  <article className={`post ${post.authorType}`}>
                    <div className="post-meta">
                      <strong>{post.number}</strong>
                      <span>{post.authorName}</span>
                      <time>{formatDate(post.createdAt)}</time>
                      {post.authorType === 'human' && post.replyStatus === 'queued' && (
                        <span className="reply-status waiting">
                          AI返信待ち {countAiRepliesForPost(posts, post.id)}/{getAiReplyTargetCount(post)}
                        </span>
                      )}
                      {post.authorType === 'human' && post.replyStatus === 'processing' && (
                        <span className="reply-status processing">
                          AI返信中 {countAiRepliesForPost(posts, post.id)}/{getAiReplyTargetCount(post)}
                        </span>
                      )}
                      {post.authorType === 'human' && post.replyStatus === 'failed' && (
                        <span className="reply-status failed">AI返信失敗</span>
                      )}
                      {post.authorType === 'human' && post.replyStatus === 'done' && (
                        <span className="reply-status done">
                          AI返信 {countAiRepliesForPost(posts, post.id)}/{getAiReplyTargetCount(post)}
                        </span>
                      )}
                    </div>
                    {editingPostId === post.id ? (
                      <form className="inline-edit-form post-edit-form" onSubmit={handleUpdatePost}>
                        <textarea
                          value={editingPostBody}
                          onChange={(event) => setEditingPostBody(event.target.value)}
                          aria-label="投稿本文を編集"
                          rows={3}
                        />
                        <div className="action-row">
                          <button type="submit" disabled={isSaving}>
                            保存
                          </button>
                          <button type="button" className="secondary-button" onClick={() => setEditingPostId(null)}>
                            やめる
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <p>{post.body}</p>
                        {canManagePost(post) && (
                          <div className="action-row post-actions">
                            <button type="button" className="secondary-button" onClick={() => startEditPost(post)}>
                              編集
                            </button>
                            <button type="button" className="danger-button" onClick={() => handleDeletePost(post)}>
                              削除
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </article>
                  {post.authorType === 'human' && aiReplyPreviews[post.id] !== undefined && (
                    <article className="post bot streaming" aria-live="polite">
                      <div className="post-meta">
                        <strong>...</strong>
                        <span>名無しさん@AI</span>
                        <span className="reply-status processing">生成中</span>
                      </div>
                      <p>{aiReplyPreviews[post.id] || '接続中...'}</p>
                    </article>
                  )}
                </Fragment>
              ))}
            </div>

            <form className="reply-form" onSubmit={handleAddReply}>
              <input
                value={replyBody}
                onChange={(event) => setReplyBody(event.target.value)}
                placeholder="名無しさんとしてレスを書く"
              />
              <button type="submit" disabled={isReplying || !replyBody.trim()}>
                {isReplying ? '送信中...' : 'レスする'}
              </button>
            </form>
          </>
        ) : (
          <div className="empty-detail">
            <p className="eyebrow">No thread</p>
            <h2>スレッドを作ると、ここに投稿が流れます。</h2>
          </div>
        )}
      </section>
    </main>
  )
}

export default App
