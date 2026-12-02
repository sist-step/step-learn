// DB を読み込まないのは、通常モードと Moodle モードの両方の /mcp をこの形で作るため
import { createMcpHandler, Server, type CallToolResult, type Tool } from '@modelcontextprotocol/server'
import { docsTools } from '../ai/ai-docs'
import {
  failure,
  isToolResult,
  type AiAgentTool,
  type AiRunTool,
  type AiToolContext,
  type AiToolResult,
  type AiTouched,
} from '../ai/ai-tool-kit'
import { parseJson } from '../../lib/json'
import { notifyLiveChange } from './mcp-live'

/** ツールがすること。read は読むだけ、add は足すだけ、change は今ある内容を書き換える */
type McpEffect = 'read' | 'add' | 'change'

/** MCP で出すツール */
export type McpTool = { tool: AiRunTool; title: string; effect: McpEffect }

const DOCS_TITLES: Record<string, string> = { search_docs: 'STEP Docs を検索', read_doc: 'STEP Docs のページを読む' }

/** STEP Docs を検索して読むツール。ledger は検索語の埋め込みの使用量を記録する先（モードごとの AI の使用量） */
export const docsMcpTools = (ledger: Parameters<typeof docsTools>[0]): McpTool[] =>
  docsTools(ledger).flatMap((tool) =>
    tool.kind === 'run' ? [{ tool, title: DOCS_TITLES[tool.tool.name] ?? tool.tool.name, effect: 'read' as const }] : [],
  )

const COURSE_TOOLS: Record<string, { title: string; effect: McpEffect }> = {
  get_current_context: { title: '見ている画面を確かめる', effect: 'read' },
  list_courses: { title: 'コースの一覧を見る', effect: 'read' },
  get_course: { title: 'コースの構成を読む', effect: 'read' },
  get_item: { title: 'アイテムの中身を読む', effect: 'read' },
  read_file: { title: 'ファイルを読む', effect: 'read' },
  create_section: { title: 'セクションを追加', effect: 'add' },
  create_item: { title: 'アイテムを追加', effect: 'add' },
  reorder_sections: { title: 'セクションを並べ替え', effect: 'change' },
  reorder_items: { title: 'アイテムを並べ替え', effect: 'change' },
  update_section: { title: 'セクションを変更', effect: 'change' },
  update_item: { title: 'アイテムを変更', effect: 'change' },
  set_visibility: { title: '学生への表示を切り替え', effect: 'change' },
}

// 確認カードを出さないのは、MCP のクライアント（Claude・ChatGPT など）が、ツールを呼ぶ前に利用者に許可を求めるため
/** 確認カードのツールを、提案の中身を確かめてすぐ実行するツールにする */
const withoutConfirm = (tool: AiAgentTool): AiRunTool =>
  tool.kind === 'run'
    ? tool
    : {
        kind: 'run',
        tool: tool.plain,
        run: async (c, args) => {
          const proposal = await tool.propose(c, args)
          return isToolResult(proposal) ? proposal : tool.apply(c, args, proposal.snapshot)
        },
      }

/** コースを読む・変えるツール（features/ai/ai-tools.ts、Moodle モードは moodle-mode/ai-tools.ts）を MCP で出す形にする */
export const courseMcpTools = (tools: readonly AiAgentTool[]): McpTool[] =>
  tools.map((tool) => ({
    tool: withoutConfirm(tool),
    // 一覧にないツールを「読むだけ」にしないのは、ツールを足して一覧に足し忘れたときに、クライアントが許可を求めずに呼ぶため
    ...(COURSE_TOOLS[tool.tool.name] ?? { title: tool.tool.name, effect: tool.kind === 'run' ? ('read' as const) : ('change' as const) }),
  }))

const SERVER_INFO = { name: 'step-learn', title: 'STEP Learn', version: '1.1.0' }

const toMcpTool = ({ tool, title, effect }: McpTool): Tool => ({
  name: tool.tool.name,
  title,
  description: tool.tool.description,
  inputSchema: tool.tool.parameters as Tool['inputSchema'],
  annotations: { title, readOnlyHint: effect === 'read', destructiveHint: effect === 'change', openWorldHint: false },
})

const textResult = (text: string, isError?: boolean): CallToolResult => ({ content: [{ type: 'text', text }], isError })

// PDF を添えないのは、MCP の結果には PDF を渡す形がなく、read_file（mcp-files.ts）は PDF の文字を本文に入れて返すため
/** ツールの結果に添えた画像を、MCP の画像の形で本文のあとに付ける */
const withImages = (result: CallToolResult, files: AiToolResult['files']): CallToolResult => ({
  ...result,
  content: [
    ...result.content,
    ...(files ?? []).flatMap((f) =>
      f.mediaType.startsWith('image/') ? [{ type: 'image' as const, data: f.data, mimeType: f.mediaType }] : [],
    ),
  ],
})

/** 結果に、変えたものを開く URL を足す。AI が利用者に、確かめる先として伝えられるようにする */
function withUrl(content: string, url: string) {
  const data = parseJson(content)
  return data && typeof data === 'object' && !Array.isArray(data) ? JSON.stringify({ ...data, url }) : content
}

export type McpServeOptions = {
  tools: McpTool[]
  instructions: string
  /** 外から見える、このサーバーのオリジン */
  origin: string
  /** ツールがコースの内容を変えたときに呼ぶ */
  onChange?: (c: AiToolContext, tool: string, touched: AiTouched) => void
}

/**
 * MCP の要求に答える。ツールは c の利用者として動く（c.var.user、Moodle モードでは c.var.token）。
 * 要求ごとにサーバーを作るのは、セッションを持たない（stateless）形にして、どの要求もトークンだけで利用者を決めるため
 */
export function serveMcp(c: AiToolContext, { tools, instructions, origin, onChange }: McpServeOptions) {
  const handler = createMcpHandler(
    () => {
      const server = new Server(SERVER_INFO, { capabilities: { tools: {} }, instructions })
      server.setRequestHandler('tools/list', () => ({ tools: tools.map(toMcpTool) }))
      server.setRequestHandler('tools/call', async ({ params }) => {
        const found = tools.find((t) => t.tool.tool.name === params.name)
        if (!found) return textResult(JSON.stringify({ error: `${params.name} というツールはありません。` }), true)
        const result = await found.tool.run(c, params.arguments ?? {}).catch((e: unknown) => {
          console.error('[mcp]', params.name, e)
          return failure('ツールの実行に失敗しました。', '')
        })
        const touched = result.isError ? undefined : result.touched
        if (!touched) return withImages(textResult(result.content, result.isError), result.files)
        onChange?.(c, params.name, touched)
        notifyLiveChange(c.var.user!.id, touched)
        return textResult(withUrl(result.content, `${origin}${touched.href}`))
      })
      return server
    },
    { responseMode: 'json', onerror: (e) => console.error('[mcp]', e) },
  )
  return handler.fetch(c.req.raw)
}
