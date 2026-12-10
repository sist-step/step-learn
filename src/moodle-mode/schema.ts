import { sql } from 'drizzle-orm'
import { blob, customType, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { CodeFiles, ConstraintResult, GradingStatus } from '../features/code/code'
import { LIST_MODES } from '../features/lockdown/lockdown'
import type { QuizAnswerRecord } from '../features/quiz/quiz'
import type { RunResult } from '../features/code/sandbox'

const now = sql`(unixepoch())`

// sqlite-core の text() には照合順序を指定する手段がないため、型名に含めて DDL に出す
const textNocase = customType<{ data: string }>({ dataType: () => 'text COLLATE NOCASE' })

/** Moodle のユーザーの写し。id は Moodle のユーザー ID */
export const users = sqliteTable('users', {
  id: integer('id').primaryKey(),
  username: text('username').notNull(),
  name: text('name').notNull(),
  email: text('email').notNull().default(''),
  siteAdmin: integer('site_admin').notNull().default(0),
  /** STEP Learn 用サービスのトークン（AES-GCM で暗号化） */
  token: text('token').notNull(),
  /** トークンの期限（UNIX 秒、0 は無期限） */
  tokenExpiresAt: integer('token_expires_at').notNull().default(0),
  createdAt: integer('created_at').notNull().default(now),
  updatedAt: integer('updated_at')
    .notNull()
    .default(now)
    .$onUpdate(() => now),
})

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** ログインした Moodle のセッション ID の SHA-256。Moodle でログアウトされたら、これで探して消す */
    moodleSid: text('moodle_sid').notNull(),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [index('sessions_user').on(t.userId), index('sessions_moodle_sid').on(t.moodleSid)],
)

/**
 * Moodle モードだけにある種類のアイテムの中身。Moodle には、この位置に /m/<key> へ移る URL の活動か、
 * 鍵を持つ専用の活動（ファイル自動配布の mod_stepbundle）を置く。完全移行では引き継がない
 */
export const extraItems = sqliteTable(
  'extra_items',
  {
    key: text('key').primaryKey(),
    /** 作ったコース。Moodle でコースをコピーすると、同じ key を指す活動がほかのコースにもできる */
    courseId: integer('course_id').notNull(),
    /** 作ったときの活動の cmid。ごみ箱から戻した活動は、同じ key のまま別の cmid になる */
    cmid: integer('cmid').notNull(),
    // CHECK を付けないのは、種類を足すたびに SQLite ではテーブルの作り直しになり、種類の一覧は extra.tsx で決まるため
    type: text('type').notNull(),
    // 種類ごとに列を足さないのは、完全移行で捨てる一時的なデータで、種類を足すたびにマイグレーションを作らずに済ませるため
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    createdAt: integer('created_at').notNull().default(now),
    updatedAt: integer('updated_at')
      .notNull()
      .default(now)
      .$onUpdate(() => now),
  },
  (t) => [index('extra_items_course').on(t.courseId)],
)

/** コードのアイテム（extra-kinds.tsx の code）の、書きかけのコード。利用者ごとに 1 つで、編集のたびに上書きする。完全移行では引き継がない */
export const codeDrafts = sqliteTable(
  'code_drafts',
  {
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    files: text('files', { mode: 'json' }).$type<CodeFiles>().notNull(),
    stdin: text('stdin').notNull().default(''),
    updatedAt: integer('updated_at')
      .notNull()
      .default(now)
      .$onUpdate(() => now),
  },
  (t) => [primaryKey({ columns: [t.key, t.userId] })],
)

/** コードのアイテムに提出したコードと採点。出し直しても前の提出は残す。完全移行では引き継がない */
export const codeSubmissions = sqliteTable(
  'code_submissions',
  {
    id: integer('id').primaryKey(),
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    files: text('files', { mode: 'json' }).$type<CodeFiles>().notNull(),
    // CHECK を付けないのは、完全移行で捨てる一時的なデータで、状態を足すたびにテーブルを作り直すマイグレーションを作らずに済ませるため
    status: text('status').$type<GradingStatus>().notNull().default('none'),
    feedback: text('feedback').notNull().default(''),
    output: text('output', { mode: 'json' }).$type<RunResult>(),
    verdicts: text('verdicts', { mode: 'json' }).$type<ConstraintResult[]>(),
    teacherComment: text('teacher_comment').notNull().default(''),
    appealedAt: integer('appealed_at'),
    appealClosedAt: integer('appeal_closed_at'),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [index('code_submissions_key_user').on(t.key, t.userId, t.id)],
)

/** 小テストのアイテム（extra-kinds.tsx の quiz）の受験。通常モードの quiz_attempts と同じ形。完全移行では引き継がない */
export const quizAttempts = sqliteTable(
  'quiz_attempts',
  {
    id: integer('id').primaryKey(),
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    answers: text('answers', { mode: 'json' }).$type<QuizAnswerRecord[]>().notNull(),
    correct: integer('correct').notNull(),
    total: integer('total').notNull(),
    passed: integer('passed').notNull().default(0),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [index('quiz_attempts_key_user').on(t.key, t.userId, t.id)],
)

/** ファイル自動配布のアイテム（extra-kinds.tsx の bundle）で配るファイル。通常モードの bundle_files と同じ形。完全移行では引き継がない */
export const bundleFiles = sqliteTable(
  'bundle_files',
  {
    id: integer('id').primaryKey(),
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    // NOCASE にするのは、Windows と macOS では大文字と小文字だけが違う名前を同じファイルとして扱うため
    path: textNocase('path').notNull(),
    fileKey: text('file_key').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [uniqueIndex('bundle_files_key_path').on(t.key, t.path)],
)

/** ファイル自動配布のアイテムの設定。通常モードの bundle_items と同じ形。完全移行では引き継がない */
export const bundleItems = sqliteTable('bundle_items', {
  // extra_items の data に入れないのは、アイテムを保存するたびに種類の toData が data を作り直し、設定が消えるため
  key: text('key')
    .primaryKey()
    .references(() => extraItems.key, { onDelete: 'cascade' }),
  sync: integer('sync').notNull().default(0),
})

/** データを同期するアイテムで、学生が VS Code で保存したファイルの記録。通常モードの bundle_sync_versions と同じ形。完全移行では引き継がない */
export const bundleSyncVersions = sqliteTable(
  'bundle_sync_versions',
  {
    id: integer('id').primaryKey(),
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    deleted: integer('deleted').notNull().default(0),
    sha256: text('sha256').notNull().default(''),
    size: integer('size').notNull().default(0),
    added: integer('added').notNull().default(0),
    removed: integer('removed').notNull().default(0),
    content: blob('content', { mode: 'buffer' }),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [index('bundle_sync_versions_key_user').on(t.key, t.userId, t.id)],
)

/**
 * コーディングエージェントのアイテム（extra-kinds.tsx の agent）の、教師か管理者が入れる API キーとアイテム全体の上限。完全移行では引き継がない。
 * 使える期間と 1 人あたりの上限は、教師が編集画面で決めるので extra_items の data に置く
 */
export const agentItems = sqliteTable('agent_items', {
  // extra_items の data に入れないのは、教師がアイテムを保存するたびに種類の toData が data を作り直し、キーが消えるため
  key: text('key')
    .primaryKey()
    .references(() => extraItems.key, { onDelete: 'cascade' }),
  /** Anthropic の API キーを AES-256-GCM で暗号化したもの（features/agent/agent-secret.ts）。NULL は未設定 */
  apiKey: blob('api_key', { mode: 'buffer' }),
  apiKeyHint: text('api_key_hint').notNull().default(''),
  /** OpenRouter の API キー（api_key と同じく暗号化したもの）。教師が OpenRouter のモデルを選んだときに使う */
  openrouterApiKey: blob('openrouter_api_key', { mode: 'buffer' }),
  openrouterApiKeyHint: text('openrouter_api_key_hint').notNull().default(''),
  totalLimit: real('total_limit').notNull().default(10),
})

/** 拡張機能に渡した、コーディングエージェントを使うためのトークン。通常モードの agent_tokens と同じく、ハッシュを置く。完全移行では引き継がない */
export const agentTokens = sqliteTable(
  'agent_tokens',
  {
    id: integer('id').primaryKey(),
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: integer('created_at').notNull().default(now),
    lastUsedAt: integer('last_used_at'),
  },
  (t) => [uniqueIndex('agent_tokens_hash').on(t.tokenHash), index('agent_tokens_key_user').on(t.key, t.userId)],
)

/** コーディングエージェントが AI を呼ぶたびの使用量。アイテムの API キーに請求される分で、ai_usage とは分ける。完全移行では引き継がない */
export const agentUsage = sqliteTable(
  'agent_usage',
  {
    id: integer('id').primaryKey(),
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    // cascade にしないのは、利用者を消すとアイテムの使用額が減り、全体の上限に余裕ができてしまうため
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    cost: real('cost').notNull().default(0),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [index('agent_usage_key_user').on(t.key, t.userId)],
)

/**
 * AI の呼び出しごとの使用量。月の上限と週の枠の計算（features/ai/ai-ledger.ts）に使う。完全移行では引き継がない。
 * 通常モードの ai_usage（lib/schema.ts）と同じ形にしておく（ai-ledger.ts が両方のテーブルを同じ型で受け取る）
 */
export const aiUsage = sqliteTable(
  'ai_usage',
  {
    id: integer('id').primaryKey(),
    // cascade にしないのは、ユーザーを消すとその月の消費が減り、月の上限に余裕ができてしまうため
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    model: text('model').notNull(),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    // 整数（セント）にしないのは、1 回の呼び出しが 1 セントに満たず、丸めると 0 になるため
    cost: real('cost').notNull().default(0),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [index('ai_usage_created').on(t.createdAt), index('ai_usage_user').on(t.userId, t.createdAt)],
)

/**
 * AI エージェントのチャット（features/ai/ai-chat.ts）。完全移行では引き継がない。
 * 通常モードの ai_chats（lib/schema.ts）と同じ形にしておく（ai-chat.ts が両方のテーブルを同じ型で受け取る）
 */
export const aiChats = sqliteTable(
  'ai_chats',
  {
    id: integer('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // CHECK を付けないのは、モデルを入れ替えたときに、それまでに始めたチャットの行が制約に引っかかるため
    model: text('model').notNull(),
    /** AES-256-GCM で暗号化した会話 */
    content: blob('content', { mode: 'buffer' }).notNull(),
    createdAt: integer('created_at').notNull().default(now),
    updatedAt: integer('updated_at')
      .notNull()
      .default(now)
      .$onUpdate(() => now),
  },
  (t) => [index('ai_chats_user').on(t.userId), index('ai_chats_updated').on(t.updatedAt)],
)

/** AI が request_file で受け取り、Moodle の利用者の下書き領域に上げたファイル（moodle-mode/ai-uploads.ts）。完全移行では引き継がない */
export const aiUploads = sqliteTable(
  'ai_uploads',
  {
    id: integer('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    draftItemId: integer('draft_item_id').notNull(),
    fileName: text('file_name').notNull(),
    fileSize: integer('file_size').notNull(),
    fileType: text('file_type').notNull(),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [index('ai_uploads_user').on(t.userId), index('ai_uploads_created').on(t.createdAt)],
)

/** アプリ全体の設定（AI の月の上限など）。通常モードの app_settings と同じ形。完全移行では引き継がない */
export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
})

/** MCP の OAuth で登録したクライアント。通常モードの oauth_clients と同じ形。完全移行では引き継がない */
export const oauthClients = sqliteTable('oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull().default(''),
  redirectUris: text('redirect_uris', { mode: 'json' }).$type<string[]>().notNull(),
  createdAt: integer('created_at').notNull().default(now),
})

/** 認可コード。通常モードの oauth_codes と同じ形 */
export const oauthCodes = sqliteTable(
  'oauth_codes',
  {
    id: text('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    resource: text('resource').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('oauth_codes_expires').on(t.expiresAt)],
)

/** 利用者がクライアントに許可した接続。通常モードの oauth_grants と同じ形。完全移行では引き継がず、つなぎ直してもらう */
export const oauthGrants = sqliteTable(
  'oauth_grants',
  {
    id: integer('id').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    resource: text('resource').notNull(),
    accessHash: text('access_hash').notNull(),
    accessExpiresAt: integer('access_expires_at').notNull(),
    refreshHash: text('refresh_hash').notNull(),
    previousRefreshHash: text('previous_refresh_hash'),
    refreshExpiresAt: integer('refresh_expires_at').notNull(),
    createdAt: integer('created_at').notNull().default(now),
    lastUsedAt: integer('last_used_at').notNull().default(now),
  },
  (t) => [
    index('oauth_grants_user').on(t.userId),
    index('oauth_grants_client').on(t.clientId),
    uniqueIndex('oauth_grants_access_hash').on(t.accessHash),
    uniqueIndex('oauth_grants_refresh_hash').on(t.refreshHash),
    index('oauth_grants_previous_refresh_hash').on(t.previousRefreshHash),
  ],
)

/**
 * 共同編集のアイテム（extra-kinds.tsx の collab）のファイル。通常モードの collab_docs と同じ形で、key は extra_items の key。
 * 種類と持ち主の分け方は extra_items の data に置く。完全移行では引き継がない
 */
export const collabDocs = sqliteTable(
  'collab_docs',
  {
    id: integer('id').primaryKey(),
    key: text('key')
      .notNull()
      .references(() => extraItems.key, { onDelete: 'cascade' }),
    owner: text('owner').notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    state: blob('state', { mode: 'buffer' }).notNull(),
    updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: integer('updated_at')
      .notNull()
      .default(now)
      .$onUpdate(() => now),
  },
  (t) => [uniqueIndex('collab_docs_key_owner').on(t.key, t.owner)],
)

/**
 * 発表ファイルのアイテム（extra-kinds.tsx の presentation）の PDF と公開の状態。通常モードの presentation_items に、PDF の保存先を足した形。
 * 完全移行では引き継がない
 */
export const presentationItems = sqliteTable('presentation_items', {
  // extra_items の data に入れないのは、教師がアイテムを保存するたびに種類の toData が data を作り直し、PDF と公開の状態が消えるため
  key: text('key')
    .primaryKey()
    .references(() => extraItems.key, { onDelete: 'cascade' }),
  fileKey: text('file_key'),
  fileSize: integer('file_size').notNull().default(0),
  version: integer('version').notNull().default(0),
  slideIds: text('slide_ids', { mode: 'json' }).$type<number[]>().notNull().default([]),
  animatedPages: text('animated_pages', { mode: 'json' }).$type<number[]>().notNull().default([]),
  triggerPages: text('trigger_pages', { mode: 'json' }).$type<number[]>().notNull().default([]),
  sourceName: text('source_name').notNull().default(''),
  releasedSlideIds: text('released_slide_ids', { mode: 'json' }).$type<number[]>().notNull().default([]),
  releasedPage: integer('released_page').notNull().default(0),
  currentPage: integer('current_page'),
  allReleased: integer('all_released').notNull().default(0),
  syncedAt: integer('synced_at'),
  exportedAt: integer('exported_at'),
})

/** コースごとの PC の制限（features/lockdown）。通常モードの course_lockdowns と同じ形。完全移行では引き継がない */
export const courseLockdowns = sqliteTable('course_lockdowns', {
  /** Moodle のコース ID */
  courseId: integer('course_id').primaryKey(),
  enabled: integer('enabled').notNull().default(0),
  appMode: text('app_mode', { enum: LIST_MODES }).notNull().default('off'),
  apps: text('apps', { mode: 'json' }).$type<string[]>().notNull().default([]),
  siteMode: text('site_mode', { enum: LIST_MODES }).notNull().default('off'),
  sites: text('sites', { mode: 'json' }).$type<string[]>().notNull().default([]),
  blocking: integer('blocking').notNull().default(0),
  watching: integer('watching').notNull().default(0),
  locked: integer('locked').notNull().default(0),
  lockMessage: text('lock_message').notNull().default(''),
  updatedAt: integer('updated_at')
    .notNull()
    .default(now)
    .$onUpdate(() => now),
})
