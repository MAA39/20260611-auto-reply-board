# 自動レス掲示板

Firebase / Cloud Firestore のリアルタイム購読とローカルLLMを使った匿名掲示板アプリです。

ユーザーがスレッドやレスを投稿すると、`threads` コレクションと `posts` サブコレクションに保存されます。画面は Firestore の `onSnapshot` で投稿を検知し、人間の未処理投稿だけをローカルLLMへ送ります。LLMには1回だけ問い合わせ、JSONの `replies` 配列として3件分を受け取り、それをFirestoreの投稿として展開します。

## できること

- スレッド一覧を新着順で表示
- スレッド作成
- スレッド編集・削除
- スレッド詳細の番号付きレス表示
- 人間のレス投稿
- 人間の投稿編集・削除
- 人間の投稿を検知してローカルLLMが3件ほど返信
- `onSnapshot` によるリアルタイム反映

## 使った技術

- Vite
- React
- TypeScript
- Firebase JavaScript SDK
- Cloud Firestore
- Ollama

## セットアップ

```bash
npm install
npm run dev
```

AI返信を使う場合は、別ターミナルでOllamaとローカルAI APIを起動します。

```bash
ollama serve
ollama pull gemma4
npm run ai
```

Firebase設定は `.env.local` に入れています。新しく作る場合は `.env.example` をコピーして、Firebase Console のWebアプリ設定を入れてください。

```bash
cp .env.example .env.local
```

`.env.local` はGitHubに上げないため、`.gitignore` に入れています。提出時は `.env.example` だけを含め、採点・確認する人は自分のFirebase設定を `.env.local` に入れて起動します。

## Firestore のデータ構造

```txt
threads/{threadId}
  title
  bodyPreview
  postCount
  autoReplyStatus
  createdAt
  updatedAt

threads/{threadId}/posts/{postId}
  threadId
  number
  authorType
  authorName
  body
  replyStatus
  sourcePostId
  createdAt
```

## onSnapshot を使った箇所

`src/features/board/boardRepository.ts` に Firestore 依存をまとめています。

- `subscribeThreads`: `threads` を `updatedAt desc` で購読
- `subscribePosts`: `threads/{threadId}/posts` を `number asc` で購読

UI側は `onSnapshot` の結果をReact stateに入れて描画します。さらに `replyStatus: "queued"` の人間投稿を検知したら、ローカルAI APIへプロンプトを送り、返ってきた `replies` 配列を `authorType: "bot"` の投稿としてFirestoreに追加します。

重複返信を避けるため、人間投稿は次の状態を持ちます。

```txt
queued -> processing -> done
                  \-> failed
```

AI処理を始める前にFirestore transactionで `queued` から `processing` へ変更します。別タブで同じ投稿を検知しても、先にclaimした1つだけが返信します。

## WebSocket / Durable Object との違い

Firestore の `onSnapshot` は、変更通知、再接続、初期ロードをFirebase SDK側が処理します。アプリ側はコレクションやクエリを購読するだけでリアルタイム更新を扱えます。

一方で WebSocket / Durable Object で同じものを作る場合は、接続中のブラウザ一覧、ブロードキャスト、切断、再接続、初期データ取得、永続化を自分で設計する必要があります。今回の課題ではFirebaseのリアルタイム購読を学ぶため、Firestoreを主役にしました。

## 動作確認

```bash
npm test
npm run build
```

ブラウザで確認すること:

1. `ollama serve` と `npm run ai` を起動する
2. スレッドを作成できる
3. 作成したスレッドが一覧に出る
4. スレッドを編集・削除できる
5. 詳細に1番目の投稿が出る
6. 人間の投稿を編集・削除できる
7. 数秒後から `名無しさん@AI 1` 〜 `名無しさん@AI 3` の返信が追加される
8. 別タブで開くと更新が反映される
