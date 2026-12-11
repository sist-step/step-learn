import {
  AGENT_BODY_HINT,
  AgentEditPanel,
  AgentInstructionsField,
  AgentModelCard,
  AgentOpen,
  AgentPeriodCard,
} from '../agent/components/agent'
import { BundleEditPanel, BundleOpen, type BundleView } from '../bundle/components/bundle'
import {
  CodeAiHelp,
  CodeFinalizedCard,
  CodeGradingCard,
  CodeOpen,
  CodePeriodCard,
  CodeSolutionCard,
  CodeStageCard,
  CodeStarterCard,
  type ConstraintRow,
  type GradeView,
} from '../code/components/code'
import {
  CompletionField,
  CompletionStatus,
  CourseLiveSync,
  ITEM_FORM,
  ITEM_ICONS,
  ItemBar,
  ItemEditActions,
  FileOpenField,
  ItemFileField,
  ItemIcon,
  LinkEmbed,
  LinkTargetField,
  linkOpenAttrs,
  OutlineToggle,
} from '../../components/course'
import { cx } from '../../components/cx'
import { Icon } from '../../components/icons'
import { AppShell } from '../../components/layout'
import { Styles } from '../../components/style'
import { Button } from '../../components/button'
import { SegmentedControl, SelectField, TextField, validateWith } from '../../components/form'
import { Markdown, MarkdownEditor } from '../../components/markdown'
import { Card, LinkCard } from '../../components/card'
import { PdfBar, PdfStage } from '../../components/pdf'
import { ImageViewer, VideoPlayer } from '../../components/media'
import { PresentationBar, PresentationEditNote, PresentationStage, type PresentationSummary } from '../presentation/components/presentation'
import { QuizEditor, QuizGradingCard, QuizLookCard } from '../quiz/components/quiz'
import { QuizPanel } from '../quiz/components/quiz-panel'
import { CollabPanel, CollabSettingsCard } from '../collab/components/collab'
import { PublicationPanel, PublicationSettingsCard } from '../publication/components/publication'
import { FolderFilesCard, FolderPanel, FolderSettingsCard } from '../folder/components/folder'
import { Alert, Breadcrumbs, Chip } from '../../components/ui'
import type { CollabSettings, CollabView } from '../collab/collab'
import { agentBase, type AgentView } from '../agent/agent'
import type { OpenRouterModelInfo } from '../ai/ai-models'
import { bundleBase } from '../bundle/bundle'
import { isFinalized, type CodeFiles, type CodeLanguage, type CodeStage, type Goal, type Judge } from '../code/code'
import { unixToDateTimeInput } from '../../lib/course-period'
import { coursePath, type CourseRef } from '../../lib/course-path'
import type { CourseAccess } from '../../lib/courses'
import type { FieldErrors } from '../../lib/forms'
import { presentationBase } from '../presentation/presentation'
import { publicationBase, type PublicationSettings, type PublicationView } from '../publication/publication'
import { DEFAULT_FOLDER_SETTINGS, folderBase, type FolderSettings, type FolderView } from '../folder/folder'
import { fileOpening } from '../../lib/preview'
import { DEFAULT_QUIZ_GAME, type QuizGame } from '../quiz/games'
import { DEFAULT_TIME_LIMIT, quizFormRows, type QuizFormRow, type QuizLook, type QuizSettings } from '../quiz/quiz'
import type { QuizView } from '../quiz/quiz-store'
import { SurveyEditor, SurveyPanel, SurveySettingsCard } from '../survey/components/survey'
import { surveyFormRows, type SurveyFormRow, type SurveySettings, type SurveyView } from '../survey/survey'
import { formatBytes } from '../../lib/bytes'
import { entryItems, sectionLabel, sectionOptions, sectionTree } from '../../lib/section-tree'
import type { CodeItem, Item, Section } from '../../lib/types'

export type ItemInput = {
  title: string
  body: string
  url: string
  linkTarget: string
  fileOpen: string
  file: File | null
  starter: CodeFiles
  stdin: string
  criteria: string
  constraints: ConstraintRow[]
  /** コードのアイテムの解答例と、提出の期間が終わったあと学生に見せるか */
  solution: CodeFiles
  solutionPublic: boolean
  /** 提出の期間（コード）・使える期間（コーディングエージェント）の、日時の入力欄の値 */
  opensAt: string
  closesAt: string
  /** コーディングエージェントの 1 人あたりの上限（入力欄の値） */
  userLimit: string
  /** コーディングエージェントの、教師が書く AI への指示 */
  instructions: string
  /** 小テストの問題・合格にする正解の割合（入力欄の値）・不正解の問題の正解を見せるか・学生に出す見た目・マルチプレイ（0 / 1）と 1 問の制限時間（秒） */
  questions: QuizFormRow[]
  passPercent: string
  showAnswers: number
  look: QuizLook
  game: QuizGame
  multi: number
  timeLimit: number
  autoClose: number
  ranking: number
  teams: number
  /** アンケートの問いと、匿名・集計を見せる・回答を直せる（0 / 1） */
  surveyQuestions: SurveyFormRow[]
  anonymous: number
  showResults: number
  allowEdit: number
  /** コーディングエージェントの、選んだモデルの ID */
  model: string
  /** 学生フォルダの、承認してから公開するか・上げた人の名前を見せるか */
  approval: number
  showNames: number
  /** フォルダーの見せ方 */
  folder: FolderSettings
}

/** コードのアイテムの言語と、見ている学生のいちばん新しい提出。goals は学生に見せるクリアの条件（制約のラベル） */
type CodeView = { language: CodeLanguage; goals: Goal[]; grade: GradeView | null; solution: CodeFiles | null; stage: CodeStage }

export type OutlineItem = Pick<
  Item,
  'id' | 'sectionId' | 'type' | 'title' | 'url' | 'linkTarget' | 'fileOpen' | 'fileName' | 'fileType' | 'hidden' | 'completion' | 'position'
>

export type OutlineSection = Pick<Section, 'id' | 'parentId' | 'position' | 'title' | 'hidden'>

/** 学生がアクセス制限でまだ開けないアイテムと、目次にも出さないアイテム・セクション */
export type RestrictedOutline = { locked: Set<number>; hidden: Set<number>; hiddenSections: Set<number> }

const NO_RESTRICTION: RestrictedOutline = { locked: new Set(), hidden: new Set(), hiddenSections: new Set() }

export const TEXT_PREVIEW_MAX = 200 * 1024

export const editUrl = (course: CourseRef, sectionId?: number) => `${coursePath(course)}${sectionId ? `#section-${sectionId}` : ''}`

const hostName = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

const JUDGE_FORM = 'code-judge-form'
const PREPARE_FORM = 'code-prepare-form'
const DUPLICATE_FORM = 'code-duplicate-form'

export const ItemEditPage = ({
  access,
  item,
  code,
  preparing = false,
  bundle,
  presentation,
  agent,
  quiz,
  collab,
  publication,
  folder,
  survey,
  surveyResponses = 0,
  agentModels = null,
  gradingEnabled,
  judge,
  sections,
  values,
  errors = {},
}: {
  access: CourseAccess
  item: Item
  code?: CodeItem
  /** コーディング問題の準備を、このプロセスで進めている */
  preparing?: boolean
  /** ファイル自動配布のアイテムで配るファイルと、同期の状態 */
  bundle?: BundleView
  /** 発表ファイルのアイテムの、今の PDF */
  presentation?: PresentationSummary
  /** コーディングエージェントのアイテムの設定と利用状況 */
  agent?: AgentView
  /** 小テストのアイテムの設定 */
  quiz?: QuizSettings
  /** 共同編集のアイテムの種類と分け方 */
  collab?: CollabSettings
  /** 学生フォルダのアイテムの設定 */
  publication?: PublicationSettings
  /** フォルダーのアイテムの設定と、置いたファイル */
  folder?: FolderView
  /** アンケートのアイテムの設定と、回答の数 */
  survey?: SurveySettings
  surveyResponses?: number
  /** コーディングエージェントのアイテムで選べる OpenRouter のモデル。一覧を取れなければ null */
  agentModels?: OpenRouterModelInfo[] | null
  /** AI が設定されていて、提出を自動で採点するか */
  gradingEnabled: boolean
  /** 制約ごとの判定をするもの。切り替えられる開発サーバーでだけ渡す */
  judge?: Judge
  sections: Section[]
  values?: Partial<ItemInput> & { hidden?: number; sectionId?: number; completion?: string }
  errors?: FieldErrors
}) => {
  const course = access.course
  const courseId = course.id
  const base = `${coursePath(course)}/items/${item.id}`
  const v = {
    title: item.title,
    body: item.body,
    url: item.url,
    linkTarget: item.linkTarget as string,
    fileOpen: item.fileOpen as string,
    hidden: item.hidden,
    sectionId: item.sectionId,
    completion: item.completion as string,
    starter: code?.starter ?? {},
    stdin: code?.stdin ?? '',
    criteria: code?.criteria ?? '',
    constraints: (code?.constraints ?? []).map((c) => ({ label: c.label, text: c.text, optional: !!c.optional })),
    solution: code?.solution ?? {},
    solutionPublic: code?.solutionPublic === 1,
    opensAt: unixToDateTimeInput(code?.opensAt ?? agent?.settings.opensAt ?? publication?.opensAt ?? survey?.opensAt ?? undefined),
    closesAt: unixToDateTimeInput(code?.closesAt ?? agent?.settings.closesAt ?? publication?.closesAt ?? survey?.closesAt ?? undefined),
    userLimit: agent ? String(agent.settings.userLimit) : '',
    instructions: agent?.settings.instructions ?? '',
    questions: quizFormRows(quiz?.questions ?? []),
    passPercent: quiz ? String(quiz.passPercent) : '',
    showAnswers: quiz?.showAnswers ?? 1,
    look: quiz?.look ?? 'plain',
    game: quiz?.game ?? DEFAULT_QUIZ_GAME,
    multi: quiz?.multi ?? 0,
    timeLimit: quiz?.timeLimit ?? DEFAULT_TIME_LIMIT,
    autoClose: quiz?.autoClose ?? 0,
    ranking: quiz?.ranking ?? 1,
    teams: quiz?.teams ?? 0,
    surveyQuestions: surveyFormRows(survey?.questions ?? []),
    anonymous: survey?.anonymous ?? 0,
    showResults: survey?.showResults ?? 0,
    allowEdit: survey?.allowEdit ?? 0,
    model: agent?.settings.model.id ?? '',
    approval: publication?.approval ?? 1,
    showNames: publication?.showNames ?? 1,
    folder: folder?.settings ?? DEFAULT_FOLDER_SETTINGS,
    ...values,
  }
  const finalized = !!code && isFinalized(code.stage)
  const section = sections.find((s) => s.id === item.sectionId)
  const crumbs = [
    { href: '/courses', label: 'コース一覧' },
    { href: coursePath(course), label: course.title },
    ...(section ? [{ href: editUrl(course, section.id), label: sectionLabel(sections, section.id) }] : []),
  ]
  const lost = `${bundle ? '配布するファイルと、' : presentation ? 'PDF と、' : folder ? '置いたファイルと、' : ''}学生の${code ? '提出と' : bundle ? '変更履歴と' : agent ? '利用状況と' : quiz ? '受験の記録と' : survey ? '回答と' : collab || publication ? 'ファイルと' : ''}完了記録も消え、元に戻せません。`
  return (
    <AppShell
      tone={access.course.color}
      topbar={
        <ItemBar type={item.type} crumbs={crumbs} title={item.title}>
          <ItemEditActions href={base} deleteAction={`${base}/delete`} deleteConfirm={`「${item.title}」を削除しますか？${lost}`} />
        </ItemBar>
      }
    >
      <Styles use={['/src/features/content/content.css']} />
      <div class="item-editor">
        <form
          id={ITEM_FORM}
          method="post"
          action={base}
          enctype="multipart/form-data"
          class="editor-form"
          data-loading-form
          data-ai-watch={`item:${item.id}`}
          {...validateWith('itemEdit')}
        >
          <input type="hidden" name="type" value={item.type} />
          <Card class="editor-main stack">
            <TextField label="タイトル" name="title" value={v.title} error={errors.title} class="editor-title" />
            {item.type === 'link' && (
              <div class="editor-link">
                <TextField label="URL" name="url" type="url" value={v.url} error={errors.url} placeholder="https://" />
                <LinkTargetField id="f-link-target" value={v.linkTarget} />
              </div>
            )}
            {item.type === 'file' && <ItemFileField name={item.fileName ?? ''} size={item.fileSize ?? 0} error={errors.file} />}
            {item.type === 'file' && <FileOpenField id="f-file-open" value={v.fileOpen} error={errors.file_open} />}
            {presentation && <PresentationEditNote summary={presentation} />}
            {finalized ? (
              <div class="field">
                <span class="strong small">問題文</span>
                <div class="reader-sheet">
                  <Markdown source={v.body || '（問題文はありません）'} />
                </div>
              </div>
            ) : (
              <MarkdownEditor
                label={item.type === 'page' ? '本文' : item.type === 'code' ? '問題文' : '説明（任意）'}
                name="body"
                value={v.body}
                error={errors.body}
                hint={agent ? AGENT_BODY_HINT : undefined}
                rows={item.type === 'page' ? 18 : item.type === 'code' ? 10 : 5}
                split
              />
            )}
            {agent && <AgentInstructionsField value={v.instructions} error={errors.instructions} />}
            {code && !finalized && (
              <CodeAiHelp
                suggest={gradingEnabled ? `${base}/code/suggest` : undefined}
                item={{ courseId, itemId: item.id, title: item.title }}
              />
            )}
          </Card>
          {code && finalized && (
            <CodeFinalizedCard
              code={{
                language: code.language,
                starter: code.starter,
                stdin: code.stdin,
                criteria: code.criteria,
                constraints: v.constraints,
                solution: code.solution,
                solutionPublic: v.solutionPublic,
                guides: code.guides,
              }}
            />
          )}
          {code && !finalized && <CodeStarterCard language={code.language} starter={v.starter} stdin={v.stdin} errors={errors} />}
          {code && !finalized && (
            <CodeSolutionCard
              language={code.language}
              solution={v.solution}
              solutionPublic={v.solutionPublic}
              trial={gradingEnabled ? `${base}/code/trial` : undefined}
              errors={errors}
            />
          )}
          {code && !finalized && (
            <CodeGradingCard
              gradingEnabled={gradingEnabled}
              criteria={v.criteria}
              constraints={v.constraints}
              suggest={gradingEnabled ? `${base}/code/constraints` : undefined}
              judge={judge && { current: judge, form: JUDGE_FORM }}
              errors={errors}
            />
          )}
          {quiz && <QuizEditor rows={v.questions} errors={errors} />}
          {survey && <SurveyEditor rows={v.surveyQuestions} errors={errors} responses={surveyResponses} />}

          <aside class="editor-side">
            {code && (
              <CodeStageCard
                stage={code.stage}
                running={preparing}
                forms={{ finalize: ITEM_FORM, prepare: PREPARE_FORM, duplicate: DUPLICATE_FORM }}
              />
            )}
            {code && <CodePeriodCard opensAt={v.opensAt} closesAt={v.closesAt} errors={errors} />}
            {quiz && <QuizGradingCard passPercent={v.passPercent} showAnswers={v.showAnswers} errors={errors} />}
            {quiz && (
              <QuizLookCard
                look={v.look}
                game={v.game}
                multi={v.multi}
                timeLimit={v.timeLimit}
                autoClose={v.autoClose}
                ranking={v.ranking}
                teams={v.teams}
              />
            )}
            {survey && (
              <SurveySettingsCard
                settings={{ anonymous: v.anonymous, showResults: v.showResults, allowEdit: v.allowEdit }}
                opensAt={v.opensAt}
                closesAt={v.closesAt}
                locked={survey.anonymous === 1 && surveyResponses > 0}
                errors={errors}
              />
            )}
            {collab && <CollabSettingsCard settings={collab} />}
            {folder && <FolderSettingsCard settings={v.folder} />}
            {publication && (
              <PublicationSettingsCard
                settings={{ approval: v.approval, showNames: v.showNames }}
                opensAt={v.opensAt}
                closesAt={v.closesAt}
                errors={errors}
              />
            )}
            {agent && <AgentModelCard value={v.model} saved={agent.settings.model} models={agentModels} error={errors.agent_model} />}
            {agent && (
              <AgentPeriodCard
                opensAt={v.opensAt}
                closesAt={v.closesAt}
                userLimit={v.userLimit}
                ended={agent.periodEnded}
                errors={errors}
              />
            )}
            <Card heading="公開と配置">
              <div class="stack">
                <fieldset class="field">
                  <legend>学生への表示</legend>
                  <SegmentedControl
                    name="hidden"
                    label="学生への表示"
                    options={[
                      { value: '0', label: '表示', icon: 'eye' },
                      { value: '1', label: '非表示', icon: 'eyeSlash' },
                    ]}
                    value={String(v.hidden)}
                  />
                </fieldset>
                <SelectField
                  label="セクション"
                  name="section_id"
                  id="f-section"
                  options={sectionOptions(sections)}
                  value={String(v.sectionId)}
                />
                {!!access.course.completionEnabled && (
                  <CompletionField type={item.type} id="f-completion" value={v.completion} error={errors.completion} />
                )}
              </div>
            </Card>
          </aside>
        </form>

        {bundle && <BundleEditPanel base={bundleBase(courseId, item.id)} {...bundle} class="editor-extra" />}
        {folder && <FolderFilesCard base={folderBase(courseId, item.id)} view={folder} class="editor-extra" />}
        {agent?.manage && (
          <AgentEditPanel base={agentBase(courseId, item.id)} settings={agent.settings} manage={agent.manage} class="editor-extra" />
        )}

        {judge && code && <form id={JUDGE_FORM} method="post" action={`${base}/judge`} hidden />}
        {code && <form id={PREPARE_FORM} method="post" action={`${base}/prepare`} hidden data-loading-form />}
        {code && <form id={DUPLICATE_FORM} method="post" action={`${base}/duplicate`} hidden data-loading-form />}
      </div>
    </AppShell>
  )
}

export const ItemPage = ({
  access,
  item,
  section,
  sections,
  outline,
  restricted = NO_RESTRICTION,
  done,
  prev,
  next,
  sharing,
  textPreview,
  code,
  bundle,
  agent,
  quiz,
  collab,
  publication,
  folder,
  survey,
  revision,
}: {
  access: CourseAccess
  item: Item
  section?: OutlineSection
  sections: OutlineSection[]
  outline: OutlineItem[]
  restricted?: RestrictedOutline
  done: Set<number>
  prev?: OutlineItem
  next?: OutlineItem
  sharing: boolean
  textPreview: string | null
  code?: CodeView
  bundle?: BundleView
  agent?: AgentView
  quiz?: QuizView
  collab?: CollabView
  publication?: PublicationView
  folder?: FolderView
  survey?: SurveyView
  revision: string
}) => {
  const id = access.course.id
  const isStudent = access.role === 'student'
  const isDone = done.has(item.id)
  const courseUrl = coursePath(access.course)
  const base = `${courseUrl}/items`
  const fileUrl = `${base}/${item.id}/file`
  const opening = item.type === 'file' ? fileOpening(item) : null
  const preview = opening?.preview ?? null
  const previewUrl = `${fileUrl}?inline=1`
  const html = !!opening?.html

  const isTracked = (o: OutlineItem) => !!access.course.completionEnabled && o.completion !== 'none'
  const completeUrl = (o: OutlineItem) => `${base}/${o.id}/complete`
  // 完了済みなら付けないのは、開くたびに送って、すでに付いている完了を書き直さないため
  const waitsFor = (o: OutlineItem, completion: 'view' | 'play') =>
    isStudent && isTracked(o) && o.completion === completion && !done.has(o.id)
  const onOpen = (o: OutlineItem) => (waitsFor(o, 'view') ? { 'data-complete-on-open': completeUrl(o) } : {})
  const embedded = item.type === 'link' && item.linkTarget === 'embed'
  const opensOnView =
    item.type === 'page' ||
    item.type === 'presentation' ||
    item.type === 'bundle' ||
    item.type === 'agent' ||
    item.type === 'quiz' ||
    item.type === 'collab' ||
    item.type === 'publication' ||
    item.type === 'folder' ||
    item.type === 'survey' ||
    embedded ||
    !!code ||
    (!!preview && (preview !== 'text' || textPreview !== null))
  const tracked = outline.filter(isTracked)

  const navHref = (o: OutlineItem) => `${base}/${o.id}`
  const opensNewTab = (o: OutlineItem) =>
    o.type === 'screen' || o.type === 'presentation' || (o.type === 'file' && fileOpening(o).preview === 'pdf')
  const hiddenParents = new Set(sections.filter((s) => s.hidden).map((s) => s.id))
  const hiddenSections = new Set(sections.filter((s) => s.hidden || (s.parentId && hiddenParents.has(s.parentId))).map((s) => s.id))
  const isHidden = (o: OutlineItem) => !!o.hidden || hiddenSections.has(o.sectionId)
  const listed = outline.filter((o) => !restricted.hidden.has(o.id))
  const siblings = listed.filter((o) => o.sectionId === item.sectionId)
  const position = siblings.findIndex((o) => o.id === item.id) + 1
  const sectionById = new Map(sections.map((s) => [s.id, s]))
  const outlineSections = sectionTree(sections, listed)
    .filter(({ section: s }) => !restricted.hiddenSections.has(s.id))
    .map(({ section: s, entries }) => ({
      section: s,
      items: entryItems(entries.filter((e) => e.kind === 'item' || !restricted.hiddenSections.has(e.section.id))),
    }))
    .filter((s) => access.canManage || s.items.length > 0)
  const startsSubsection = (list: OutlineItem[], i: number) =>
    list[i].sectionId !== list[i - 1]?.sectionId && !!sectionById.get(list[i].sectionId)?.parentId
  const sectionTitle = section ? sectionLabel(sections, section.id) : ''

  const pdf = preview === 'pdf'
  const presenting = item.type === 'presentation'
  const crumbs = (
    <Breadcrumbs
      items={[
        { href: '/courses', label: 'コース一覧' },
        { href: courseUrl, label: access.course.title },
      ]}
    />
  )
  const head = (
    <>
      <header class="reader-head">
        {section && position > 0 && (
          <span class="eyebrow">
            <a href={editUrl(access.course, section.id)}>{sectionTitle}</a> · {position} / {siblings.length}
          </span>
        )}
        <ItemIcon type={item.type} />
        <h1>{item.title}</h1>
        {access.canManage && (
          <Button href={`${base}/${item.id}/edit`} variant="ghost" size="sm" icon="pencil">
            編集
          </Button>
        )}
      </header>
      {access.canManage && isHidden(item) && (
        <Alert tone="info">
          {item.hidden ? 'このアイテム' : 'このアイテムのセクション'}は学生に非表示です。学生のコース画面には表示されず、URL
          を開いても見つかりません。
        </Alert>
      )}
    </>
  )

  const barCrumbs = [
    { href: '/courses', label: 'コース一覧' },
    { href: courseUrl, label: access.course.title },
    ...(section && position > 0
      ? [{ href: editUrl(access.course, section.id), label: `${sectionTitle} · ${position} / ${siblings.length}` }]
      : []),
  ]
  const hiddenNote =
    access.canManage && isHidden(item) ? `${item.hidden ? 'このアイテム' : 'このアイテムのセクション'}は学生に非表示です。` : undefined
  const editButton = access.canManage && (
    <Button href={`${base}/${item.id}/edit`} variant="ghost" size="sm" icon="pencil" aria-label="編集">
      <span class="hide-sm">編集</span>
    </Button>
  )

  const pdfBar = pdf ? (
    <PdfBar crumbs={barCrumbs} title={item.title} hiddenNote={hiddenNote} viewerOnly={!opening?.download}>
      {editButton}
      {opening?.download && (
        <Button href={fileUrl} size="sm" icon="download" aria-label="ダウンロード" data-no-prefetch download {...onOpen(item)}>
          <span class="hide-sm">ダウンロード</span>
        </Button>
      )}
    </PdfBar>
  ) : presenting ? (
    <PresentationBar
      crumbs={barCrumbs}
      title={item.title}
      hiddenNote={hiddenNote}
      base={presentationBase(id, item.id)}
      canManage={access.canManage}
    >
      {editButton}
    </PresentationBar>
  ) : undefined

  return (
    <AppShell tone={access.course.color} topbar={pdfBar}>
      <Styles
        use={['/src/features/content/content.css', ...(restricted.locked.size > 0 ? (['/src/components/restriction.css'] as const) : [])]}
      />
      {pdf ? (
        <PdfStage src={previewUrl} title={item.fileName ?? 'プレビュー'} viewerOnly={!opening?.download} />
      ) : presenting ? (
        <PresentationStage base={presentationBase(id, item.id)} title={item.title} canManage={access.canManage} />
      ) : (
        crumbs
      )}
      <div class="reader" data-outline-kind={item.type}>
        <article class="reader-main" data-ai-watch={`item:${item.id}`}>
          {!pdf && !presenting && head}

          {item.type === 'link' && embedded && <LinkEmbed url={item.url} title={item.title} />}

          {item.type === 'link' && !embedded && (
            <LinkCard
              icon="link"
              class={`link-card-lg kind-${item.type}`}
              {...linkOpenAttrs(item.url, item.linkTarget, navHref(item))}
              {...onOpen(item)}
            >
              <span class="file-name">
                <span class="strong">外部サイトを開く</span>
                <span class="muted small truncate">{hostName(item.url)}</span>
              </span>
              <Button as="span" variant="primary" iconEnd="external">
                開く
              </Button>
            </LinkCard>
          )}

          {code && (
            <CodeOpen
              base={`${base}/${item.id}/code`}
              language={code.language}
              goals={code.goals}
              grade={code.grade}
              solution={code.solution}
              canManage={access.canManage}
              stage={code.stage}
            />
          )}

          {bundle && (
            <BundleOpen base={bundleBase(id, item.id)} {...bundle} editHref={access.canManage ? `${base}/${item.id}/edit` : undefined} />
          )}

          {agent && (
            <AgentOpen base={agentBase(id, item.id)} {...agent} editHref={access.canManage ? `${base}/${item.id}/edit` : undefined} />
          )}

          {item.type === 'screen' && (
            <LinkCard
              href={`${base}/${item.id}/screen`}
              icon="monitor"
              class={`link-card-lg kind-${item.type}`}
              target="_blank"
              rel="noopener"
              data-no-prefetch
            >
              <span class="file-name">
                <span class="strong">画面共有を開く</span>
                <span class="muted small truncate">別のタブで開きます</span>
              </span>
              {sharing && (
                <Chip tone="live" icon="monitor">
                  配信中
                </Chip>
              )}
              <Button as="span" variant="primary" iconEnd="external">
                開く
              </Button>
            </LinkCard>
          )}

          {opening && !pdf && (
            <>
              {!opening.download && !html && (!preview || (preview === 'text' && textPreview === null)) && (
                <Alert tone="warning">このファイルは画面に表示できません。</Alert>
              )}
              {(opening.download || html) && (
                <LinkCard icon="file" class={`link-card-lg kind-${item.type}`}>
                  <span class="file-name">
                    <span class="strong">{html ? 'ページを開く' : 'ファイルをダウンロード'}</span>
                    <span class="file-meta muted small">
                      <span class="truncate">{item.fileName}</span>
                      <span>{formatBytes(item.fileSize ?? 0)}</span>
                    </span>
                  </span>
                  {html && (
                    <Button
                      href={`${fileUrl}?open=1`}
                      variant="primary"
                      iconEnd="external"
                      target="_blank"
                      rel="noopener"
                      data-no-prefetch
                      {...onOpen(item)}
                    >
                      開く
                    </Button>
                  )}
                  {opening.download && (
                    <Button
                      href={fileUrl}
                      variant={html ? 'default' : 'primary'}
                      icon="download"
                      data-no-prefetch
                      download
                      {...onOpen(item)}
                    >
                      ダウンロード
                    </Button>
                  )}
                </LinkCard>
              )}
              {textPreview !== null && (
                <div class="file-preview-text">
                  <pre>{textPreview}</pre>
                  {(item.fileSize ?? 0) > TEXT_PREVIEW_MAX && (
                    <p class="muted small">
                      先頭の {formatBytes(TEXT_PREVIEW_MAX)} だけを表示しています。
                      {opening.download && '全体はダウンロードして確認してください。'}
                    </p>
                  )}
                </div>
              )}
              {preview === 'image' && (
                <ImageViewer
                  id={`image-${item.id}`}
                  src={previewUrl}
                  alt={item.title}
                  name={item.fileName ?? item.title}
                  downloadHref={opening.download ? fileUrl : undefined}
                />
              )}
              {preview === 'video' && (
                <VideoPlayer
                  src={previewUrl}
                  title={item.title}
                  data-complete-on-ended={waitsFor(item, 'play') ? completeUrl(item) : undefined}
                />
              )}
              {preview === 'audio' && (
                <audio
                  class="file-preview-audio"
                  src={previewUrl}
                  controls
                  controlslist={opening.download ? undefined : 'nodownload'}
                  preload="metadata"
                  data-complete-on-ended={waitsFor(item, 'play') ? completeUrl(item) : undefined}
                />
              )}
            </>
          )}

          {(item.body || item.type === 'page') && (
            <div class="reader-sheet">{item.body ? <Markdown source={item.body} /> : <p class="muted">本文はまだありません。</p>}</div>
          )}

          {quiz && <QuizPanel quiz={quiz} editHref={access.canManage ? `${base}/${item.id}/edit` : undefined} />}

          {survey && <SurveyPanel survey={survey} editHref={access.canManage ? `${base}/${item.id}/edit` : undefined} />}

          {collab && <CollabPanel collab={collab} />}

          {publication && <PublicationPanel base={publicationBase(id, item.id)} view={publication} />}

          {folder && (
            <FolderPanel base={folderBase(id, item.id)} view={folder} editHref={access.canManage ? `${base}/${item.id}/edit` : undefined} />
          )}

          {waitsFor(item, 'view') && opensOnView && <span hidden data-complete-on-view={completeUrl(item)} />}

          {isStudent && isTracked(item) && item.completion !== 'manual' && (
            <div class="complete-bar">
              <CompletionStatus itemId={item.id} type={item.type} completion={item.completion} done={isDone} />
            </div>
          )}

          {isStudent && isTracked(item) && item.completion === 'manual' && (
            <form method="post" action={completeUrl(item)} class="complete-bar" data-complete>
              <Button
                type="submit"
                variant={isDone ? 'success' : next ? 'default' : 'primary'}
                size="lg"
                icon="check"
                aria-pressed={isDone ? 'true' : 'false'}
                data-complete-secondary={!isDone && next ? '' : undefined}
              >
                <span data-complete-label>{isDone ? '完了済み' : '完了にする'}</span>
              </Button>
              {!isDone && next && (
                <Button type="submit" variant="primary" size="lg" iconEnd="chevronRight" data-complete-then={navHref(next)}>
                  完了して次へ
                </Button>
              )}
            </form>
          )}

          <nav class="pager" aria-label="前後のアイテム">
            {prev && (
              <a href={navHref(prev)} class="pager-link pager-prev">
                <span class="pager-arrow">
                  <Icon name="chevronLeft" size={18} />
                </span>
                <span class="pager-text">
                  <span class="pager-label muted small">前へ</span>
                  <span class="pager-title truncate">{prev.title}</span>
                </span>
              </a>
            )}
            <a href={next ? navHref(next) : courseUrl} class="pager-link pager-next">
              <span class="pager-text">
                <span class="pager-label muted small">{next ? '次へ' : 'コースへ'}</span>
                <span class="pager-title truncate">{next ? next.title : access.course.title}</span>
              </span>
              <span class="pager-arrow">
                <Icon name="chevronRight" size={18} />
              </span>
            </a>
          </nav>
        </article>

        <aside class="reader-outline" aria-label="コースの目次">
          <div class="outline-head">
            <a href={courseUrl} class="strong truncate">
              {access.course.title}
            </a>
            {isStudent && tracked.length > 0 && (
              <span class="muted small">
                <span data-progress-done>{tracked.filter((o) => done.has(o.id)).length}</span> / {tracked.length} 完了
              </span>
            )}
            <OutlineToggle />
          </div>
          {outlineSections.map(({ section: s, items }) => (
            <div class={cx('outline-section', items.length === 0 && 'is-empty')}>
              <div class={cx('outline-title', !!s.hidden && 'is-hidden')}>
                {s.title}
                {!!s.hidden && <Icon name="eyeSlash" size={12} />}
                {items.length === 0 && <span class="outline-count">0</span>}
              </div>
              {items.length > 0 && (
                <ul>
                  {items.map((o, i) => (
                    <li class={o.sectionId !== s.id ? 'is-nested' : undefined}>
                      {startsSubsection(items, i) && (
                        <span class={cx('outline-sub', hiddenSections.has(o.sectionId) && 'is-hidden')}>
                          <Icon name="folder" size={12} />
                          <span class="truncate">{sectionById.get(o.sectionId)?.title}</span>
                        </span>
                      )}
                      {restricted.locked.has(o.id) ? (
                        <span class="outline-link is-locked" data-item={o.id}>
                          <Icon name="lock" size={14} class="outline-kind" />
                          <span class="truncate">{o.title}</span>
                        </span>
                      ) : (
                        <a
                          href={o.type === 'screen' ? `${navHref(o)}/screen` : navHref(o)}
                          class={cx('outline-link', o.id === item.id && 'active', isHidden(o) && 'is-hidden')}
                          data-item={o.id}
                          {...(opensNewTab(o) ? { target: '_blank', rel: 'noopener', 'data-no-prefetch': '' } : {})}
                          {...(o.type === 'link' ? linkOpenAttrs(o.url, o.linkTarget, navHref(o)) : {})}
                          aria-current={o.id === item.id ? 'page' : undefined}
                          {...(o.type === 'link' && o.linkTarget !== 'embed' ? onOpen(o) : {})}
                        >
                          {isTracked(o) ? (
                            <span class={cx('outline-dot', done.has(o.id) && 'done')} data-outline-dot={o.id}>
                              {done.has(o.id) && <Icon name="check" size={10} />}
                            </span>
                          ) : (
                            <Icon name={ITEM_ICONS[o.type]} size={14} class="outline-kind" />
                          )}
                          <span class="truncate">{o.title}</span>
                          {!!o.hidden && <Icon name="eyeSlash" size={12} class="outline-hidden" />}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </aside>
      </div>
      <CourseLiveSync courseId={id} revision={revision} />
    </AppShell>
  )
}
