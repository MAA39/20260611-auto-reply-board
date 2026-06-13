import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore'
import { db } from '../../lib/firebase/firebaseApp'
import type {
  AutoReplyStatus,
  BoardPost,
  BoardThread,
  CreateThreadInput,
  ReplyStatus,
} from './types'

type SubscribeErrorHandler = (error: Error) => void

type TimestampLike = {
  toDate: () => Date
}

function requireDb(): Firestore {
  if (!db) {
    throw new Error('Firebase設定がありません。.env.local を確認してください。')
  }
  return db
}

function toDate(value: unknown): Date | null {
  if (value && typeof value === 'object' && 'toDate' in value) {
    return (value as TimestampLike).toDate()
  }
  return null
}

export function subscribeThreads(
  onChange: (threads: BoardThread[]) => void,
  onError?: SubscribeErrorHandler,
): Unsubscribe {
  const threadsQuery = query(collection(requireDb(), 'threads'), orderBy('updatedAt', 'desc'))

  return onSnapshot(
    threadsQuery,
    (snapshot) => {
      onChange(
        snapshot.docs.map((threadDoc) => {
          const data = threadDoc.data()
          return {
            id: threadDoc.id,
            title: String(data.title ?? ''),
            bodyPreview: String(data.bodyPreview ?? ''),
            postCount: Number(data.postCount ?? 0),
            autoReplyStatus: (data.autoReplyStatus ?? 'idle') as AutoReplyStatus,
            createdAt: toDate(data.createdAt),
            updatedAt: toDate(data.updatedAt),
          }
        }),
      )
    },
    onError,
  )
}

export function subscribePosts(
  threadId: string,
  onChange: (posts: BoardPost[]) => void,
  onError?: SubscribeErrorHandler,
): Unsubscribe {
  const postsQuery = query(
    collection(requireDb(), 'threads', threadId, 'posts'),
    orderBy('number', 'asc'),
  )

  return onSnapshot(
    postsQuery,
    (snapshot) => {
      onChange(
        snapshot.docs.map((postDoc) => {
          const data = postDoc.data()
          return {
            id: postDoc.id,
            threadId: String(data.threadId ?? threadId),
            number: Number(data.number ?? 0),
            authorType: data.authorType === 'bot' ? 'bot' : 'human',
            authorName: String(data.authorName ?? '名無しさん'),
            body: String(data.body ?? ''),
            createdAt: toDate(data.createdAt),
            replyStatus: (data.replyStatus ?? 'none') as ReplyStatus,
            sourcePostId:
              typeof data.sourcePostId === 'string' ? String(data.sourcePostId) : undefined,
          }
        }),
      )
    },
    onError,
  )
}

export async function createThread(input: CreateThreadInput): Promise<string> {
  const firestore = requireDb()
  const title = input.title.trim()
  const body = input.body.trim()
  const threadRef = await addDoc(collection(firestore, 'threads'), {
    title,
    bodyPreview: body.slice(0, 90),
    postCount: 1,
    autoReplyStatus: 'running',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  await addDoc(collection(firestore, 'threads', threadRef.id, 'posts'), {
    threadId: threadRef.id,
    number: 1,
    authorType: 'human',
    authorName: '投稿者',
    body,
    replyStatus: 'queued',
    createdAt: serverTimestamp(),
  })

  return threadRef.id
}

export async function updateThread(
  threadId: string,
  input: CreateThreadInput,
): Promise<void> {
  const title = input.title.trim()
  const body = input.body.trim()
  await updateDoc(doc(requireDb(), 'threads', threadId), {
    title,
    bodyPreview: body.slice(0, 90),
    updatedAt: serverTimestamp(),
  })
}

export async function deleteThread(threadId: string): Promise<void> {
  const firestore = requireDb()
  const postsSnapshot = await getDocs(collection(firestore, 'threads', threadId, 'posts'))
  const batch = writeBatch(firestore)

  postsSnapshot.docs.forEach((postDoc) => batch.delete(postDoc.ref))
  batch.delete(doc(firestore, 'threads', threadId))
  await batch.commit()
}

export async function addPost(
  threadId: string,
  body: string,
  number: number,
  authorType: 'human' | 'bot' = 'human',
  authorName = authorType === 'human' ? '名無しさん' : '自動住民',
  sourcePostId?: string,
): Promise<void> {
  const firestore = requireDb()
  await addDoc(collection(firestore, 'threads', threadId, 'posts'), {
    threadId,
    number,
    authorType,
    authorName,
    body: body.trim(),
    replyStatus: authorType === 'human' ? 'queued' : 'none',
    ...(sourcePostId ? { sourcePostId } : {}),
    createdAt: serverTimestamp(),
  })
  await updateDoc(doc(firestore, 'threads', threadId), {
    postCount: increment(1),
    updatedAt: serverTimestamp(),
  })
}

export async function updatePost(threadId: string, postId: string, body: string): Promise<void> {
  await updateDoc(doc(requireDb(), 'threads', threadId, 'posts', postId), {
    body: body.trim(),
    updatedAt: serverTimestamp(),
  })
}

export async function deletePost(threadId: string, postId: string): Promise<void> {
  const firestore = requireDb()
  await deleteDoc(doc(firestore, 'threads', threadId, 'posts', postId))
  await updateDoc(doc(firestore, 'threads', threadId), {
    postCount: increment(-1),
    updatedAt: serverTimestamp(),
  })
}

export async function claimPostForAiReply(threadId: string, postId: string): Promise<boolean> {
  const firestore = requireDb()
  const postRef = doc(firestore, 'threads', threadId, 'posts', postId)

  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(postRef)
    if (!snapshot.exists()) return false

    const data = snapshot.data()
    if (data.authorType !== 'human' || data.replyStatus === 'processing') return false

    transaction.update(postRef, {
      replyStatus: 'processing',
      aiProcessingStartedAt: serverTimestamp(),
    })
    return true
  })
}

export async function markPostReplyStatus(
  threadId: string,
  postId: string,
  status: Extract<ReplyStatus, 'done' | 'failed'>,
): Promise<void> {
  await updateDoc(doc(requireDb(), 'threads', threadId, 'posts', postId), {
    replyStatus: status,
    aiProcessingFinishedAt: serverTimestamp(),
  })
}

export async function setThreadAutoReplyStatus(
  threadId: string,
  status: AutoReplyStatus,
): Promise<void> {
  await updateDoc(doc(requireDb(), 'threads', threadId), {
    autoReplyStatus: status,
    updatedAt: serverTimestamp(),
  })
}
