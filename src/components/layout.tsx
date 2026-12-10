import type { Child } from 'hono/jsx'
import { useRequestContext } from 'hono/jsx-renderer'
import { coursePath } from '../lib/course-path'
import { ROLE_LABELS, type AppEnv, type Flash } from '../lib/types'
import { hasEmail } from '../lib/username'
import { Icon, type IconName } from './icons'
import { AiPanelToggle } from '../features/ai/components/ai-panel'
import { IconButton } from './button'
import { cx } from './cx'
import { Switch } from './form'
import { ConfirmChip, MenuItem, Popover } from './overlay'
import { useStyle } from './style'
import { WalkingMascot } from './mascot'
import { CourseIcon } from './course'
import { Avatar, Person } from './ui'

type ToastType = Flash['type']

const TOAST_ICONS: Record<ToastType, IconName> = { success: 'checkCircle', info: 'info', error: 'alert' }
const TOAST_TITLES: Record<ToastType, string> = { success: '完了', info: 'お知らせ', error: 'エラー' }

const ToastItem = ({ type, message }: { type: ToastType; message?: string }) => (
  <div class={`toast toast-${type}`} role={type === 'error' ? 'alert' : 'status'} data-toast>
    <span class="toast-icon">
      <Icon name={TOAST_ICONS[type]} size={22} />
    </span>
    <div class="toast-body">
      <strong class="toast-title">{TOAST_TITLES[type]}</strong>
      <p class="toast-message" data-toast-message>
        {message}
      </p>
    </div>
    <button type="button" class="toast-close" data-toast-close aria-label="閉じる">
      <Icon name="x" size={16} />
    </button>
  </div>
)

// client.ts で同じ見た目を組み立て直さないのは、マークアップが 2 か所に分かれて見た目がずれていくため
const Toast = () => {
  useStyle('/src/components/toast.css')
  const c = useRequestContext<AppEnv>()
  const flash = c.var.flash
  return (
    <div class="toasts" aria-live="polite">
      {flash && <ToastItem type={flash.type} message={flash.message} />}
      {(['success', 'info', 'error'] as const).map((type) => (
        <template data-toast-template={type}>
          <ToastItem type={type} />
        </template>
      ))}
    </div>
  )
}

type NavItem = { href: string; icon: IconName; label: string; active: boolean }

const navCurrent = (path: string, l: NavItem) => (path === l.href ? 'page' : l.active ? 'location' : undefined)

const Brand = ({ mascotHome = false }: { mascotHome?: boolean }) => {
  const mark = <img src="/favicon.png" alt="" class="brand-mark" width={32} height={32} />
  return (
    <a href="/" class="brand">
      {mascotHome ? <span class="brand-home">{mark}</span> : mark}
      <span class="brand-name">STEP Learn</span>
    </a>
  )
}

const UserMenu = ({ editable }: { editable?: boolean }) => {
  const c = useRequestContext<AppEnv>()
  const user = c.var.user!
  return (
    <Popover
      class="user-menu"
      panelClass="user-menu-panel"
      trigger={
        <summary class="topbar-avatar" aria-label="ユーザーメニュー" title={user.name}>
          <Avatar name={user.name} size={36} />
        </summary>
      }
    >
      <Person
        class="user-menu-head"
        avatar={<Avatar name={user.name} size={40} />}
        name={user.name}
        meta={`${hasEmail(user.email) ? user.email : `@${user.username}`} · ${ROLE_LABELS[user.role]}`}
      />
      <div class="user-menu-group">
        <MenuItem href="/account" icon="user">
          アカウント設定
        </MenuItem>
        {c.var.mcpApps && (
          <MenuItem href="/account/apps" icon="link">
            AI アプリとの接続
          </MenuItem>
        )}
        <Switch class="menu-item" icon="moon" label="ダークモード" checked={false} data-theme-toggle />
        {editable && <Switch class="menu-item" icon="pencil" label="編集モード" checked={false} data-edit-mode-toggle />}
      </div>
      {/* 再読み込みなしの遷移にしないのは、Moodle モードではログアウトのあと Moodle（別オリジン）に移り、fetch では追えないため */}
      <form method="post" action="/logout" class="user-menu-group" data-reload>
        <MenuItem type="submit" icon="logout">
          ログアウト
        </MenuItem>
      </form>
    </Popover>
  )
}

export const AppShell = ({ children, editable, tone, topbar }: { children: Child; editable?: boolean; tone?: string; topbar?: Child }) => {
  useStyle('/src/components/layout.css')
  const c = useRequestContext<AppEnv>()
  const user = c.var.user!
  const path = c.req.path
  const navCourses = c.var.navCourses
  const aiPanel = c.var.aiPanel?.()
  const courseMatch = path.match(/^\/courses\/(\d+)/)
  const currentCourse = courseMatch ? Number(courseMatch[1]) : null
  const links = (
    [
      { href: '/dashboard', icon: 'home', label: 'ダッシュボード', active: path === '/dashboard' },
      {
        href: '/courses',
        icon: 'book',
        label: 'コース一覧',
        active: path === '/courses' || (currentCourse !== null && !navCourses.some((nc) => nc.id === currentCourse)),
      },
      user.role === 'admin' && { href: '/admin', icon: 'shield', label: '管理', active: path.startsWith('/admin') },
    ] satisfies (NavItem | false)[]
  ).filter((l) => l !== false)

  return (
    <div class={cx('app', !!topbar && 'app-immersive')}>
      <a href="#main" class="skip-link">
        本文へ移動
      </a>
      <header class="topbar">
        <div class="topbar-start">
          <IconButton icon="menu" label="メニューを開く" iconSize={18} class="nav-open-btn" data-nav-toggle aria-controls="rail" />
          <Brand />
        </div>
        {topbar && <div class={cx('topbar-main', tone && `tone-${tone}`)}>{topbar}</div>}
        <div class="topbar-end">
          {editable && (
            <button
              type="button"
              role="switch"
              aria-checked="false"
              class="chip chip-accent topbar-edit-mode"
              data-edit-mode-toggle
              title="編集モードを終了"
            >
              <Icon name="pencil" size={14} />
              <span>編集モード</span>
              <Icon name="x" size={14} />
            </button>
          )}
          {aiPanel && <AiPanelToggle />}
          <UserMenu editable={editable} />
        </div>
      </header>

      <aside class="rail" id="rail" data-persist>
        <div class="rail-head">
          <Brand />
          <IconButton icon="x" label="メニューを閉じる" iconSize={18} data-nav-toggle />
        </div>

        <nav class="rail-nav" aria-label="メイン">
          {links.map((l) => (
            <a href={l.href} class={l.active ? 'rail-link active' : 'rail-link'} aria-current={navCurrent(path, l)}>
              <Icon name={l.icon} size={20} />
              <span class="rail-label">{l.label}</span>
            </a>
          ))}
        </nav>

        {navCourses.length > 0 && (
          <nav class="rail-nav rail-courses" aria-label="マイコース">
            <span class="rail-heading rail-label">マイコース</span>
            {navCourses.map((nc) => (
              <a
                href={coursePath(nc)}
                class={cx('rail-link rail-course', currentCourse === nc.id && 'active')}
                aria-current={currentCourse === nc.id ? (path === `/courses/${nc.id}` ? 'page' : 'location') : undefined}
                title={nc.title}
              >
                <CourseIcon course={nc} text={[...nc.title][0]} class={`dot tone-${nc.color}`} />
                <span class="rail-label truncate">{nc.title}</span>
              </a>
            ))}
          </nav>
        )}

        <div class="rail-foot">
          <form method="post" action="/logout" data-reload>
            <button type="submit" class="rail-link">
              <Icon name="logout" size={20} />
              <span class="rail-label">ログアウト</span>
            </button>
          </form>
        </div>
      </aside>
      <div class="backdrop" data-nav-toggle />

      <main id="main" tabindex={-1} class={cx('content', tone && `tone-${tone}`)}>
        {children}
      </main>
      {aiPanel}
      <Toast />
      <ConfirmChip />
      {c.var.mcpLive && <span hidden data-mcp-live />}
    </div>
  )
}

export const AuthShell = ({ children, mascot = false }: { children: Child; mascot?: boolean }) => {
  useStyle('/src/components/auth.css')
  return (
    <div class="auth">
      <div class="auth-frame">
        <main class="auth-main">
          <div class="auth-column">
            <Brand mascotHome={mascot} />
            {children}
          </div>
          {mascot && (
            <div class="auth-floor" aria-hidden="true">
              <WalkingMascot />
            </div>
          )}
        </main>
        <section class="auth-art" aria-hidden="true" data-auth-art />
      </div>
      <Toast />
    </div>
  )
}
