import * as z from 'zod/mini'
import { READABLE_EXTENSIONS, readableMediaType } from '../ai/ai-file-kinds'
import { defineTool, failure, id, success, type AiFileReader, type AiToolResult } from '../ai/ai-tool-kit'
import { formatBytes } from '../../lib/bytes'
import { loadPdfjs } from '../../lib/pdfjs'

const MAX_PDF_SIZE = 20 * 1024 * 1024
// PDF より小さくするのは、Anthropic の API が 1 枚 5MB を超える画像を受け付けないため（AI パネルの read_file と同じ）
const MAX_IMAGE_SIZE = 5 * 1024 * 1024
// 1 回で全ページを返さないのは、MCP のクライアントがツールの結果の長さに上限を設けていて（Claude Code は約 25,000 トークン）、超えると切り捨てられるため
/** 1 回の read_file で返す PDF の文字数の目安。1 ページ目はこれを超えても返す */
const MAX_PDF_CHARS = 20_000

type PdfPage = { page: number; text: string }

// 制御文字を残さないのは、PDF によっては単語の間の空白が制御文字で書かれていて、そのままでは語がつながって見えるため
// 取り出した字をそのまま返さないのは、PDF の日本語に「⼊」「⽂」のような康熙部首の字が混じり、AI が別の字として読むため（NFKC で直す）
const pageText = (items: readonly object[]) =>
  items
    .map((item) => ('str' in item ? `${String(item.str).replace(/\p{Cc}/gu, ' ')}${'hasEOL' in item && item.hasEOL ? '\n' : ''}` : ''))
    .join('')
    .normalize('NFKC')
    .trim()

/** from から、文字数の目安に収まるまでのページの文字。読み取れない PDF は例外になる */
async function readPdfPages(data: Uint8Array, from: number) {
  const { getDocument } = await loadPdfjs()
  // 包み直すのは、ストレージが返す Node の Buffer を pdf.js が受け付けないため
  const loading = getDocument({ data: new Uint8Array(data), verbosity: 0 })
  try {
    const doc = await loading.promise
    const pages: PdfPage[] = []
    let chars = 0
    for (let page = from; page <= doc.numPages; page++) {
      const text = pageText((await (await doc.getPage(page)).getTextContent()).items)
      if (pages.length > 0 && chars + text.length > MAX_PDF_CHARS) break
      pages.push({ page, text })
      chars += text.length
      // 続けて処理しないのは、ページの多い PDF を読んでいるあいだ、ほかの人の要求を待たせないため
      await new Promise((resolve) => setImmediate(resolve))
    }
    return { total: doc.numPages, pages }
  } finally {
    await loading.destroy()
  }
}

// AI パネルの read_file と分けるのは、パネルは PDF をそのまま Claude に渡せるが、MCP には PDF を渡す形がなく、文字を取り出して返すため
/** ファイルのアイテムの中身を、MCP のクライアントの AI に見せるツール。PDF は文字、画像はそのまま返す */
export const readFileTool = (readFile: AiFileReader) =>
  defineTool(
    'read_file',
    [
      `ファイルのアイテムの中身を読む。読めるのは PDF と画像（${READABLE_EXTENSIONS.join(' / ')}）だけで、Word・PowerPoint などほかの種類は読めない。`,
      'PDF はページごとの文字だけを返し、図や写真は見えない。長い PDF は一度に全部は返らないので、結果に next_page があれば from_page に渡して続きを読む。',
      '教材の内容について答えるときや、資料の内容から問題やページを作るときなど、中身が必要なときだけ呼ぶ。',
    ].join(''),
    z.object({
      item_id: id('ファイルのアイテムの ID'),
      course_id: z.optional(id('アイテムのあるコースの ID（分かっていれば）')),
      from_page: z.optional(id('PDF の読み始めるページ（1 から）。省くと 1 ページ目から')),
    }),
    async (c, { item_id, course_id, from_page = 1 }): Promise<AiToolResult> => {
      const found = await readFile(c, item_id, course_id)
      if (!('read' in found)) return found
      const label = `「${found.title}」のファイルを読みました`
      const cannot = (message: string) => failure(message, `「${found.title}」のファイルを読めませんでした`)
      const mediaType = readableMediaType(found.name)
      if (!mediaType) return cannot(`読めるのは PDF と画像（${READABLE_EXTENSIONS.join(' / ')}）のファイルだけです。`)
      const pdf = mediaType === 'application/pdf'
      const max = pdf ? MAX_PDF_SIZE : MAX_IMAGE_SIZE
      const tooLarge = (size: number) =>
        cannot(`ファイルが大きすぎて読めません（${formatBytes(size)}。${pdf ? 'PDF' : '画像'}は ${formatBytes(max)} まで）。`)
      if (found.size > max) return tooLarge(found.size)
      const bytes = await found.read()
      if (!bytes) return cannot('ファイルを取り出せませんでした。')
      // 先に確かめた大きさを信じないのは、アイテムに記録した大きさと、実際に取り出したファイルの大きさが食い違うことがあるため
      if (bytes.length > max) return tooLarge(bytes.length)
      const about = { title: found.title, file_name: found.name }
      if (!pdf) return { ...success(about, label), files: [{ mediaType, data: Buffer.from(bytes).toString('base64') }] }
      let read
      try {
        read = await readPdfPages(bytes, from_page)
      } catch (e) {
        console.error('[mcp] read_file', e)
        return cannot('PDF を読み取れませんでした。壊れているか、パスワードがかかっています。')
      }
      if (read.pages.length === 0) return cannot(`from_page が大きすぎます。この PDF は ${read.total} ページです。`)
      const last = read.pages.at(-1)!.page
      return success(
        {
          ...about,
          total_pages: read.total,
          pages: read.pages,
          next_page: last < read.total ? last + 1 : undefined,
          note: read.pages.every((p) => !p.text) ? '文字を取り出せませんでした。スキャンした画像だけの PDF かもしれません。' : undefined,
        },
        label,
      )
    },
  )
