import type { HtmlEscapedCallback } from 'hono/utils/html'
import { raw } from 'hono/html'
import { useRequestContext } from 'hono/jsx-renderer'
import { Link } from 'vite-ssr-components/hono'
import type { AppEnv } from '../lib/types'

// 並びはカスケードの順。同じ詳細度のルールがぶつかると後ろのファイルが勝つので、ページごとに読み込む組み合わせが変わってもこの順で出す
const STYLESHEETS = [
  '/src/styles/base.css',
  '/src/components/button.css',
  '/src/components/form.css',
  '/src/components/markdown.css',
  '/src/components/overlay.css',
  '/src/components/layout.css',
  '/src/components/toast.css',
  '/src/components/ui.css',
  '/src/components/mascot.css',
  '/src/components/card.css',
  '/src/components/course.css',
  '/src/components/pdf.css',
  '/src/components/media.css',
  '/src/components/file-tree.css',
  '/src/features/presentation/components/presentation.css',
  '/src/features/code/components/code.css',
  '/src/features/bundle/components/bundle.css',
  '/src/features/agent/components/agent.css',
  '/src/features/quiz/components/quiz.css',
  '/src/features/survey/components/survey.css',
  '/src/features/quiz/games/station/station.css',
  '/src/features/quiz/components/quiz-board.css',
  '/src/features/collab/components/collab.css',
  '/src/features/publication/components/publication.css',
  '/src/features/folder/components/folder.css',
  '/src/components/restriction.css',
  '/src/features/ai/components/ai-panel.css',
  '/src/components/auth.css',
  '/src/features/dashboard/dashboard.css',
  '/src/features/courses/courses.css',
  '/src/features/participants/participants.css',
  '/src/features/groups/groups.css',
  '/src/features/lockdown/lockdown.css',
  '/src/features/content/content.css',
  '/src/features/account/account.css',
  '/src/features/mcp/mcp.css',
  '/src/features/admin/admin.css',
  '/src/features/screen/screen.css',
  '/src/features/code/code.css',
  '/src/features/bundle/bundle.css',
  '/src/moodle-mode/moodle-mode.css',
] as const

type StyleSheet = (typeof STYLESHEETS)[number]

const BASE: StyleSheet = '/src/styles/base.css'
const PLACEHOLDER = '<!--stylesheets-->'

export function useStyle(...sheets: StyleSheet[]) {
  const c = useRequestContext<AppEnv>()
  const used = c.get('styles') ?? new Set()
  sheets.forEach((s) => used.add(s))
  c.set('styles', used)
}

export const Styles = ({ use }: { use: StyleSheet[] }) => {
  useStyle(...use)
  return null
}

// <head> を書く時点ではまだ本文を描いておらず、どの部品が使われるか分からないので、<head> には目印だけを置き、本文の後ろで <link> に置き換える
export const StyleLinks = () => raw(PLACEHOLDER)

// <head> の中で置き換えないのは、hono が <head> の中身を本文より先に文字列にして、そこに置いたコールバックをすぐに実行するため
// 置き換えを同期で行うのは、描き終えた文字列をコールバックの完了を待たずに確定させる経路があるため
export const StyleLinksResolver = () => {
  const c = useRequestContext<AppEnv>()
  const replace: HtmlEscapedCallback = ({ buffer }) => {
    if (!buffer) return
    const used = c.get('styles') ?? new Set()
    const links = STYLESHEETS.filter((href) => href === BASE || used.has(href))
      // oxlint-disable-next-line typescript/no-base-to-string -- Link は非同期の子を持たないので、Promise ではなく描画済みの文字列が返る
      .map((href) => String(Link({ href, rel: 'stylesheet', 'data-style-order': String(STYLESHEETS.indexOf(href)) })))
      .join('')
    buffer[0] = buffer[0].replace(PLACEHOLDER, links)
  }
  return raw('', [replace])
}
