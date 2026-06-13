# 自動レス掲示板 アプリ説明資料

このドキュメントは、課題発表で「このアプリが何をしているか」「どのファイルで何をしているか」「なぜボタンを押すとAIが動くのか」を説明できるようにまとめたものです。

## 1. アプリの概要

このアプリは、Firestoreのリアルタイム購読 `onSnapshot` とローカルLLMを組み合わせた匿名掲示板です。

ユーザーがスレッドやレスを投稿すると、Firestoreに人間の投稿として保存されます。画面側はFirestoreを `onSnapshot` で購読しているため、投稿の追加を自動で検知します。その中から `replyStatus: "queued"` の人間投稿だけを見つけ、ローカルAIサーバーへプロンプトを送ります。AIサーバーはOllamaのローカルLLMへ問い合わせ、返ってきた本文をアプリ側で整形して、FirestoreへAI投稿として保存します。

つまり、AIが勝手に画面を監視しているのではなく、Firestoreに保存された投稿の状態変化をReactアプリが検知し、その検知をきっかけにAI APIを呼び出しています。

## 2. 使っている技術

- Vite
- React
- TypeScript
- Firebase JavaScript SDK
- Cloud Firestore
- Firestore `onSnapshot`
- Node.js HTTP server
- Server-Sent Events, SSE
- Ollama
- ローカルLLM, 例: `qwen3.6:latest`

## 3. 画面でできること

### 左側

- スレタイと本文を入力してスレッドを作成する
- スレッド一覧を見る
- 自分が立てたスレッドを編集・削除する

### 右側

- 選択中スレッドの投稿一覧を見る
- 人間のレスを書く
- 自分の投稿を編集・削除する
- AI返信中の状態を見る
- AIの生成途中プレビューを見る

## 4. 主要ファイルの役割

### `src/App.tsx`

画面全体の中心です。

主に次のことをしています。

- React stateでスレッド一覧、投稿一覧、入力フォーム、編集中状態を管理する
- `subscribeThreads()` でスレッド一覧を購読する
- `subscribePosts()` で選択中スレッドの投稿一覧を購読する
- 「スレッドを立てる」ボタンの処理をする
- 「レスする」ボタンの処理をする
- Firestore上の人間投稿を見て、AI返信が必要か判定する
- AI返信が必要な投稿に対して `respondWithAi()` を実行する
- SSEで流れてくるAI生成途中のテキストを画面に出す
- AIの最終返信をFirestoreに保存する

重要な関数は以下です。

```txt
handleCreateThread
  「スレッドを立てる」ボタンの処理

handleAddReply
  「レスする」ボタンの処理

respondWithAi
  AI返信を作る中心処理

useEffect posts監視
  投稿一覧が更新された時に、AI返信が必要な投稿を探す
```

### `src/features/board/boardRepository.ts`

Firestoreとのやり取りをまとめたファイルです。

Reactコンポーネントから直接Firestore SDKを触らず、このファイルの関数を呼び出す形にしています。

主な関数は以下です。

```txt
subscribeThreads
  threadsコレクションを onSnapshot で購読する

subscribePosts
  threads/{threadId}/posts サブコレクションを onSnapshot で購読する

createThread
  スレッドと最初の投稿を作成する

addPost
  人間またはAIの投稿を追加する

claimPostForAiReply
  AI返信対象の投稿を processing に変更する

markPostReplyStatus
  AI返信が終わった投稿を done / failed にする
```

### `src/features/board/aiReply.ts`

AI返信の数、アンカー、プロンプトを作るファイルです。

主な役割は以下です。

```txt
getAiReplyTargetCount
  投稿ごとにAI返信数を3〜10件で決める

assignReplyAnchors
  >>1 や >>5 などの返信先をコード側で決める

buildAiReplyPrompt
  ローカルLLMへ送るプロンプトを作る

applyReplyAnchors
  AIが返した本文に、コード側で決めた >>番号 を付ける
```

重要なのは、`>>1` のようなアンカーをAIに自由に書かせていないことです。

AIには本文だけを返すように指示します。その後、アプリ側が `assignReplyAnchors()` で決めたアンカーを `applyReplyAnchors()` で先頭に付けます。これにより、「AIが勝手に全レスを直前に返信する」問題を避けています。

### `src/features/board/aiReplyStream.ts`

AIサーバーから返ってくるSSEを読むファイルです。

SSEは、サーバーからブラウザへ一方向にイベントを流す仕組みです。このアプリでは、AIが生成中のテキストを途中で画面に出すために使っています。

主な関数は以下です。

```txt
streamAiReplies
  /api/ai-reply-stream にPOSTし、SSEイベントを読み続ける

parseSseEvents
  event: chunk / event: done 形式の文字列をパースする

appendSseChunk
  chunkイベントの text を生成中プレビューへ足す
```

### `server/localLlmServer.mjs`

ローカルAIサーバーです。

ブラウザから直接Ollamaを呼ぶのではなく、このNode.jsサーバーを挟んでいます。

理由は以下です。

- ブラウザからOllama APIを直接扱うより、サーバー側でログを取りやすい
- Ollamaのレスポンスをアプリ用に整形できる
- SSEで生成途中のテキストをブラウザに流せる
- パース失敗や件数不足をサーバー側で検出できる

エンドポイントは2つあります。

```txt
POST /api/ai-reply
  通常のJSONレスポンス用

POST /api/ai-reply-stream
  SSEで生成途中のchunkと最終doneを返す用
```

このアプリの画面では主に `/api/ai-reply-stream` を使っています。

### `src/lib/firebase/firebaseApp.ts`

Firebaseの初期化ファイルです。

`.env.local` の値を `import.meta.env` から読み、Firebase AppとFirestoreを初期化します。

必要な環境変数が足りない場合は、アプリ画面に「Firebase設定がまだ入っていません」と表示されます。

### `src/features/board/types.ts`

スレッドや投稿の型定義です。

```txt
BoardThread
  スレッド一覧で使うデータ

BoardPost
  投稿一覧で使うデータ

ReplyStatus
  AI返信処理の状態
```

## 5. Firestoreのデータ構造

Firestoreには、スレッドと投稿を次のように保存します。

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

### `threads`

スレッド一覧に出す情報です。

- `title`: スレタイ
- `bodyPreview`: 最初の本文の短縮版
- `postCount`: 投稿数
- `createdAt`: 作成日時
- `updatedAt`: 更新日時

### `posts`

スレッド詳細に出す投稿です。

- `number`: 掲示板上のレス番号
- `authorType`: `human` または `bot`
- `authorName`: 投稿者名
- `body`: 投稿本文
- `replyStatus`: AI返信状態
- `sourcePostId`: AI投稿の場合、どの人間投稿への返信か

## 6. 「スレッドを立てる」ボタンを押した時の流れ

画面左側の「スレッドを立てる」ボタンを押すと、`src/App.tsx` の `handleCreateThread()` が動きます。

流れは次の通りです。

```txt
1. フォームの送信イベントを受け取る
2. スレタイと本文が空でないか確認する
3. createThread({ title, body }) を呼ぶ
4. Firestoreに threads/{threadId} を作る
5. Firestoreに threads/{threadId}/posts の1番投稿を作る
6. 1番投稿の replyStatus は queued になる
7. onSnapshot が投稿追加を検知する
8. React state の posts が更新される
9. useEffect が queued の人間投稿を見つける
10. respondWithAi() が呼ばれる
```

ポイントは、ボタンを押した瞬間に直接AIを呼んでいるのではなく、Firestoreに保存された投稿を `onSnapshot` が検知し、その後のReact側の処理でAIが動くことです。

## 7. 「レスする」ボタンを押した時の流れ

画面右下の「レスする」ボタンを押すと、`src/App.tsx` の `handleAddReply()` が動きます。

流れは次の通りです。

```txt
1. フォームの送信イベントを受け取る
2. 入力欄が空でないか確認する
3. addPost(selectedThreadId, replyBody, posts.length + 1) を呼ぶ
4. Firestoreに人間投稿を追加する
5. authorType は human になる
6. replyStatus は queued になる
7. onSnapshot が投稿追加を検知する
8. React state の posts が更新される
9. useEffect が queued の人間投稿を見つける
10. respondWithAi() が呼ばれる
```

スレッド作成時と同じく、AIが動くきっかけはFirestore上の `queued` 投稿です。

## 8. なぜAIが自動で返信するのか

AI返信のきっかけは、`src/App.tsx` の投稿監視処理です。

`subscribePosts()` によってFirestoreの投稿一覧が更新されるたびに、Reactの `posts` stateが更新されます。すると `useEffect` が動き、次の条件を満たす投稿を探します。

```txt
authorType === "human"
replyStatus !== "processing"
既存AI返信数 < 必要AI返信数
```

この条件を満たす投稿があれば、`respondWithAi()` を呼びます。

つまり、AI返信は次の流れで発生します。

```txt
人間が投稿する
  ↓
Firestoreに保存される
  ↓
onSnapshotが変更を検知する
  ↓
Reactのposts stateが更新される
  ↓
useEffectが未返信の人間投稿を見つける
  ↓
ローカルAIサーバーへプロンプトを送る
  ↓
AI返信をFirestoreに保存する
  ↓
onSnapshotがAI投稿の追加を検知する
  ↓
画面にAIレスが表示される
```

## 9. 重複返信を防ぐ仕組み

`onSnapshot` は便利ですが、別タブで同じアプリを開いていると、複数の画面が同じ投稿を検知する可能性があります。

そのままだと、同じ人間投稿に対してAI返信が二重に作られる可能性があります。

この問題を避けるために、AI返信を始める前に `claimPostForAiReply()` を呼びます。

`claimPostForAiReply()` はFirestore transactionを使い、対象投稿を `processing` に変更します。

```txt
queued
  ↓ claim成功
processing
  ↓ AI返信成功
done

processing
  ↓ AI返信失敗
failed
```

別タブが同じ投稿を処理しようとしても、すでに `processing` ならclaimに失敗します。これにより、AI返信の重複を防いでいます。

## 10. AI返信の作られ方

`respondWithAi()` の中で、AI返信は次の順番で作られます。

```txt
1. claimPostForAiReply() で投稿を processing にする
2. getAiReplyTargetCount() で返信数を3〜10件に決める
3. assignReplyAnchors() で >>1 などの返信先を決める
4. buildAiReplyPrompt() でプロンプトを作る
5. streamAiReplies() でAIサーバーへ送る
6. SSE chunk を受け取り、生成中プレビューを表示する
7. doneイベントで最終的な replies 配列を受け取る
8. applyReplyAnchors() で本文に >>番号 を付ける
9. addPost() でAI投稿としてFirestoreへ保存する
10. markPostReplyStatus() で元投稿を done にする
```

## 11. `>>番号` はAIが書いているのか

基本的には、AIが書いているわけではありません。

AIには「本文のみ返す。`>>` 記号は書かない」と指示しています。`>>1` や `>>5` のようなアンカーは、アプリ側で決めて後から付けています。

理由は、AIに自由にアンカーを書かせると、全レスが直前レス宛になったり、存在しない番号へ返信したりすることがあるためです。

このアプリでは次のように分担しています。

```txt
AIの担当:
  返信本文を書く

アプリの担当:
  返信先番号を決める
  >>番号 を本文の先頭に付ける
```

`assignReplyAnchors()` は、次のような方針でアンカーを割り当てます。

- 約半分は人間の投稿宛
- 一部はアンカーなし
- 一部はスレ内の既存レスや同じbatch内のAIレス宛
- 直前レスへの数珠つなぎが続きすぎないようにする

さらに、もしAIが誤って `>>1` のような文字を返しても、`applyReplyAnchors()` が先頭の `>` 系アンカーを剥がしてから、コード側で正しいアンカーを付け直します。

## 12. SSEとは何か

SSEは Server-Sent Events の略です。

ブラウザとサーバーの間で、サーバーからブラウザへ一方向にイベントを流す仕組みです。

このアプリでは、AIが返答を生成している途中のテキストを画面に出すために使っています。

WebSocketのような双方向通信ではありません。今回必要なのは「AIサーバーからブラウザへ、生成途中の文字を流すこと」なので、SSEで十分です。

## 13. このアプリでのSSEの流れ

### ブラウザ側

`src/features/board/aiReplyStream.ts` の `streamAiReplies()` が `/api/ai-reply-stream` にPOSTします。

受け取るイベントは主に3種類です。

```txt
start
  AIサーバーが処理を開始した

chunk
  AIが生成した途中テキスト

done
  最終的なreplies配列

error
  生成やパースに失敗した
```

### サーバー側

`server/localLlmServer.mjs` の `streamReplies()` がOllamaへ `stream: true` で問い合わせます。

Ollamaから少しずつ返ってくる文字を受け取り、ブラウザへSSE形式で流します。

```txt
Ollama stream
  ↓
localLlmServer.mjs
  ↓ event: chunk
browser
  ↓
生成中プレビュー
```

最後まで生成が終わると、サーバー側で本文を行ごとにパースし、`done` イベントで `replies` を返します。

## 14. なぜSSEを入れたのか

ローカルLLMは返答に時間がかかることがあります。

何も表示されないと、ユーザーは「止まったのか」「失敗したのか」が分かりません。

そこで、SSEで途中出力を受け取り、画面に「生成中」のAI投稿として表示しています。

このおかげで、AI返信が遅くても「今動いている」ことが分かります。

## 15. Ollamaが動いていない場合

GitHub Pages版では、AI返信APIの向き先が `http://127.0.0.1:8789/api/ai-reply` です。

これはGitHub Pagesのサーバーではなく、ページを開いている人のPC自身を指します。

そのため、OllamaやローカルAIサーバーが動いていない環境では、通常のAI生成はできません。

ただし、このアプリではAI生成に失敗しても投稿保存を止めません。ローカルAIサーバーに接続できない場合は、簡易的な2ch風テンプレ返信に切り替えてFirestoreへ保存します。

これにより、Ollamaが未インストールの環境でも、Firestoreの投稿保存、`onSnapshot` のリアルタイム反映、AI返信風の投稿追加まで確認できます。

## 16. ローカルAIサーバーのログ

`server/localLlmServer.mjs` は、AIとのやり取りを `logs/ai-reply.ndjson` に保存します。

ログには次の情報が入ります。

```txt
timestamp
model
ok
prompt
requestedCount
durationMs
ollamaContent
ollamaThinking
parsedReplies
rawOllamaResponse
```

このログを見ると、次の切り分けができます。

- AIにどんなプロンプトを送ったか
- Ollamaが実際に何を返したか
- パース後に何件の返信になったか
- `>>番号` がAIの生出力なのか、アプリ側で付けたものなのか
- 失敗時に件数不足だったのか、空出力だったのか

## 17. 発表で説明しやすい処理フロー

次のように説明すると分かりやすいです。

```txt
このアプリは、Firestoreをデータの中心にしています。

ユーザーがスレッドやレスを投稿すると、まずFirestoreに保存されます。
ReactアプリはFirestoreを onSnapshot で購読しているので、投稿の追加を即座に検知します。

検知した投稿が人間の投稿で、まだAI返信されていない場合、
アプリはその投稿を processing にして、ローカルAIサーバーへプロンプトを送ります。

AIサーバーはOllamaに問い合わせ、SSEで生成途中の文字をブラウザへ返します。
画面には生成中プレビューが表示されます。

生成が終わると、AIの本文にアプリ側で >>番号 を付け、
AI投稿としてFirestoreに保存します。

FirestoreにAI投稿が追加されると、onSnapshotがまた検知し、
画面にAI返信がリアルタイムに表示されます。
```

## 18. 発表時に強調できる学習ポイント

### Firestore `onSnapshot`

単にデータを保存するだけではなく、変更を購読してUIへ即時反映しています。

### AI処理の状態管理

`queued -> processing -> done / failed` の状態を持たせることで、AI返信の重複や失敗を扱っています。

### ローカルLLM連携

外部APIではなく、OllamaでローカルLLMを動かし、Node.jsサーバー経由で呼び出しています。

### SSE

AI生成中のテキストをサーバーからブラウザへ流し、待ち時間の不安を減らしています。

### AI出力をアプリ側で制御

AIにすべて任せず、返信数や `>>番号` の構造はアプリ側で決めています。これにより、掲示板として破綻しにくくしています。

## 19. 起動方法

通常の開発サーバー:

```bash
npm install
npm run dev
```

AI返信を使う場合:

```bash
ollama serve
OLLAMA_MODEL=qwen3.6:latest npm run ai
```

ブラウザ:

```txt
http://127.0.0.1:5173/
```

Firebase設定は `.env.local` に入れます。GitHubには `.env.local` を上げず、代わりに `.env.example` を置きます。

## 20. Firestoreエラーの表示

Firestoreのエラーは、開発者コンソールだけに出ると発表中に原因が分かりません。

このアプリでは、`onSnapshot` の購読エラーやFirestoreへの書き込みエラーを画面上に `Firestoreエラー` として表示します。

代表的な原因は次の通りです。

```txt
resource-exhausted
  Firestoreのquota、無料枠、課金反映待ちなどで読み書き上限に当たっている

permission-denied
  Firestore Rulesで読み書きが許可されていない
  テストモードのRulesが保存されているか確認する

timed out
  Firestoreから一定時間応答がない
  ネットワーク、quota、Rulesのどれかで詰まっている可能性がある
```

スレッド作成、レス投稿、編集、削除、AI返信の保存は、一定時間応答がない場合にタイムアウトして画面へ理由を出します。

この表示があることで、単に「画面が固まった」ように見える状態を避け、Firebase側の設定問題なのか、AIサーバー側の問題なのかを切り分けやすくしています。

## 21. 注意点

- GitHub Pages上では、ローカルのOllamaサーバーが動いていない環境だと通常のAI生成は動かず、簡易テンプレ返信に切り替わります
- Firebase設定がないとFirestoreに接続できません
- ローカルLLMの出力品質はモデルに依存します
- Qwen系モデルはたまに真面目な説教口調に寄ります
- AIが指定件数を返さない場合があるため、アプリ側はリトライします

## 22. ひとことで言うと

このアプリは、Firestoreのリアルタイム更新を使って人間の投稿を検知し、ローカルLLMに返信を作らせ、それをまたFirestoreに保存する匿名掲示板です。

学習ポイントは、`onSnapshot`、Firestoreのデータ設計、AI処理の状態管理、SSEによる生成中表示、そしてAI出力をアプリ側で制御する設計です。
