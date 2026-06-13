# 自動レス掲示板

Firebase / Cloud Firestore のリアルタイム購読とローカルLLMを使った匿名掲示板アプリです。

課題発表用の詳しい説明は [docs/app-explanation.md](docs/app-explanation.md) にまとめています。

ユーザーがスレッドやレスを投稿すると、`threads` コレクションと `posts` サブコレクションに保存されます。画面は Firestore の `onSnapshot` で投稿を検知し、人間の未処理投稿だけをローカルLLMへ送ります。ローカルAIサーバーはSSEで生成途中のテキストを返し、最後に3〜10件の返信本文をFirestoreのAI投稿として展開します。`>>1` のようなアンカーはAIに任せず、アプリ側で割り当てます。

## できること

- スレッド一覧を新着順で表示
- スレッド作成
- スレッド編集・削除
- スレッド詳細の番号付きレス表示
- 人間のレス投稿
- 人間の投稿編集・削除
- 人間の投稿を検知してローカルLLMが3〜10件ほど返信
- SSEによる生成中プレビュー
- アプリ側で `>>番号` の返信先を割り当て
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
ollama pull qwen3.6:latest
OLLAMA_MODEL=qwen3.6:latest npm run ai
```

別のOllamaモデルを使う場合は、`OLLAMA_MODEL` にモデル名を指定してください。

## GitHub Pages 版とローカルAIサーバー

GitHub Pages はReactアプリの静的ファイルを配信するだけです。Firestoreの読み書きはクラウド上のFirebaseへ接続しますが、AI返信の生成は `VITE_AI_REPLY_API_URL` に設定したローカルAI APIへブラウザからアクセスします。

現在の設定では、AI APIは次を見に行きます。

```txt
http://127.0.0.1:8789/api/ai-reply
```

`127.0.0.1` はGitHub Pagesのサーバーではなく、そのページを開いている人のPC自身です。そのため、GitHub Pages版でAI返信まで動かすには、利用者のPCでOllamaとローカルAIサーバーを起動しておく必要があります。

Firestoreの投稿保存とリアルタイム同期は、ローカルAIサーバーがなくても動きます。ただしAI返信は作られません。

ローカルAIサーバーやOllamaに接続できない場合、アプリは投稿保存を止めず、簡易的な2ch風テンプレ返信に切り替えます。これにより、Ollamaが未インストールの環境でもFirestoreの投稿保存と掲示板の流れは確認できます。

## Firestore エラー表示

Firestoreの購読や書き込みでエラーが起きた場合は、画面上に `Firestoreエラー` として表示します。発表中に画面が止まって見えるだけだと原因が分からないため、代表的な原因もメッセージに含めています。

- `resource-exhausted`: Firestoreのquotaや課金反映待ちで、読み書き上限に当たっています。
- `permission-denied`: Firestore Rulesで読み書きが許可されていません。テストモードのRulesや公開状態を確認します。
- `timed out`: Firestoreから一定時間応答がありません。ネットワーク、quota、Rulesを確認します。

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
7. 数秒後から `名無しさん@AI 1` 以降のAI返信が3〜10件追加される
8. 別タブで開くと更新が反映される
