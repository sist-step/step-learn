import type { Child, JSX } from 'hono/jsx'
import { cx } from './cx'
import { Icon, type IconName } from './icons'
import { motionAttrs, type MotionProps } from './motion'
import { useStyle } from './style'
import { hasEmail } from '../lib/username'

// 和文を 2 文字にしないのは、漢字やかなは 1 文字で欧文 2 文字分の幅があり、円の中で詰まって小さくなるため
const CJK_START = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

export const initials = (name: string) => {
  const t = name.trim()
  if (!t) return '?'
  if (CJK_START.test(t)) return [...t][0]
  const parts = t.split(/\s+/)
  return parts.length > 1 ? (parts[0][0] + parts[1][0]).toUpperCase() : [...t].slice(0, 2).join('').toUpperCase()
}

const hue = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7)

export const Avatar = ({ name, size = 32 }: { name: string; size?: number }) => {
  useStyle('/src/components/ui.css')
  const text = initials(name)
  const fontSize = Math.round(size * ([...text].length > 1 ? 0.36 : 0.44))
  return (
    <span class="avatar" style={`--h:${hue(name)};width:${size}px;height:${size}px;font-size:${fontSize}px`} aria-hidden="true">
      {text}
    </span>
  )
}

export const PageHeader = ({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: Child
  description?: Child
  actions?: Child
  eyebrow?: Child
}) => {
  useStyle('/src/components/ui.css')
  return (
    <header class="page-header">
      <div>
        {eyebrow && <div class="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p class="muted">{description}</p>}
      </div>
      {actions && <div class="page-actions">{actions}</div>}
    </header>
  )
}

export const EmptyState = ({
  icon,
  title,
  text,
  action,
  page,
}: {
  icon: IconName
  title: string
  text?: Child
  action?: Child
  page?: boolean
}) => {
  useStyle('/src/components/ui.css')
  return (
    <div class={cx('empty', page && 'empty-page')}>
      <div class="empty-icon">
        <Icon name={icon} size={24} />
      </div>
      <h3>{title}</h3>
      {text && <p class="muted">{text}</p>}
      {action && <div class="empty-action">{action}</div>}
    </div>
  )
}

/** Person の meta に出す「@ユーザー名」と「メールアドレス」。メールアドレスを見せない画面では email を渡さない */
export const userMeta = (u: { username: string | null; email?: string }) =>
  [u.username && `@${u.username}`, u.email && hasEmail(u.email) ? u.email : null].filter((m): m is string => !!m)

export const Person = ({
  avatar,
  name,
  meta,
  href,
  class: cls,
}: {
  avatar: Child
  name: Child
  meta?: Child | string[]
  href?: string
  class?: string
}) => {
  useStyle('/src/components/ui.css')
  const body = (
    <>
      {avatar}
      <span class="person-meta">
        <span class="strong truncate">{name}</span>
        {Array.isArray(meta)
          ? meta.length > 0 && (
              <span class="person-sub muted small">
                {meta.map((m) => (
                  <span class="truncate">{m}</span>
                ))}
              </span>
            )
          : meta && <span class="muted small truncate">{meta}</span>}
      </span>
    </>
  )
  return href ? (
    <a href={href} class={cx('person', cls)}>
      {body}
    </a>
  ) : (
    <div class={cx('person', cls)}>{body}</div>
  )
}

export type Crumb = { label: Child; href?: string }

export const Breadcrumbs = ({ items }: { items: readonly Crumb[] }) => {
  useStyle('/src/components/ui.css')
  return (
    <nav class="crumbs" aria-label="パンくず">
      {items.map((item, i) => (
        <>
          {i > 0 && <Icon name="chevronRight" size={14} />}
          {item.href ? <a href={item.href}>{item.label}</a> : <span>{item.label}</span>}
        </>
      ))}
    </nav>
  )
}

type AlertTone = 'error' | 'info' | 'success' | 'warning'

const ALERT_ICONS: Record<AlertTone, IconName> = { error: 'alert', info: 'info', success: 'check', warning: 'alert' }

export const Alert = ({ tone = 'error', children }: { tone?: AlertTone; children: Child }) => {
  useStyle('/src/components/ui.css')
  return (
    <div class={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name={ALERT_ICONS[tone]} size={16} />
      <div>{children}</div>
    </div>
  )
}

type ChipTone = 'default' | 'accent' | 'success' | 'live'

export const Chip = ({
  tone = 'default',
  icon,
  class: cls,
  children,
  ...rest
}: { tone?: ChipTone; icon?: IconName; class?: string; children: Child } & JSX.IntrinsicElements['span']) => {
  useStyle('/src/components/ui.css')
  return (
    <span class={cx('chip', tone !== 'default' && `chip-${tone}`, cls)} {...rest}>
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  )
}

export type TabItem = { href: string; label: Child; active: boolean }

export const Tabs = ({
  label,
  items,
  block,
  motion,
  speed,
}: { label: string; items: readonly TabItem[]; block?: boolean } & MotionProps) => {
  useStyle('/src/components/ui.css')
  return (
    <nav class={cx('tabs', block && 'tabs-block')} aria-label={label} data-tabs {...motionAttrs({ motion, speed })}>
      {items.map((t) => (
        <a href={t.href} class={t.active ? 'tab active' : 'tab'} aria-current={t.active ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  )
}

export const TabPanel = ({ children }: { children: Child }) => {
  useStyle('/src/components/ui.css')
  return <div class="tab-panel">{children}</div>
}

export const Progress = ({ done, total, label = true, motion, speed }: { done: number; total: number; label?: boolean } & MotionProps) => {
  useStyle('/src/components/ui.css')
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div class="progress" data-progress {...motionAttrs({ motion, speed })}>
      <div class="progress-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div class="progress-bar" style={`width:${pct}%`} />
      </div>
      {label && (
        <span class="progress-label">
          <span data-progress-pct>{pct}</span>%
        </span>
      )}
    </div>
  )
}

export const ProgressRing = ({ done, total }: { done: number; total: number }) => {
  useStyle('/src/components/ui.css')
  const pct = total ? Math.round((done / total) * 100) : 0
  return (
    <div class="ring-wrap">
      <span class="ring" style={`--p:${pct}`} data-ring aria-hidden="true" />
      <strong class="ring-value">
        <span data-progress-pct>{pct}</span>%
      </strong>
    </div>
  )
}

// Heroicons のチェックにしないのは、完了の印を先生が赤ペンで付ける花丸として描くため。中心の渦から花びらまでを 1 本の線にして、書き順どおりに線が伸びるようにしている
const HANAMARU_PATH =
  'M14.0 13.0 L14.2 12.9 L14.4 12.9 L14.6 12.9 L14.9 13.0 L15.1 13.1 L15.4 13.3 L15.6 13.5 L15.7 13.7 L15.8 14.0 L15.9 14.4 L15.9 14.7 L15.8 15.1 L15.6 15.5 L15.4 15.8 L15.1 16.1 L14.7 16.4 L14.3 16.5 L13.9 16.6 L13.4 16.7 L12.9 16.6 L12.4 16.4 L11.9 16.2 L11.5 15.8 L11.1 15.4 L10.8 14.9 L10.6 14.3 L10.5 13.7 L10.6 13.1 L10.7 12.5 L10.9 11.8 L11.3 11.3 L11.8 10.8 L12.4 10.3 L13.0 10.0 L13.7 9.8 L14.5 9.7 L15.2 9.8 L16.0 10.0 L16.7 10.3 L17.4 10.8 L18.0 11.4 L18.5 12.1 L18.8 12.9 L19.0 13.8 L19.1 14.7 L18.9 15.6 L21.4 16.4 L22.2 17.5 L22.5 18.5 L22.6 19.6 L22.4 20.6 L22.1 21.6 L21.6 22.4 L20.9 23.1 L20.0 23.6 L19.1 24.0 L18.1 24.1 L17.0 24.0 L16.1 23.7 L15.1 23.1 L14.3 22.3 L13.6 22.5 L12.7 23.2 L11.8 23.7 L10.7 24.0 L9.7 24.1 L8.7 23.9 L7.8 23.5 L7.0 23.0 L6.3 22.2 L5.8 21.4 L5.5 20.4 L5.4 19.4 L5.6 18.3 L5.9 17.3 L6.3 16.4 L5.2 15.9 L4.3 15.2 L3.7 14.4 L3.2 13.4 L3.0 12.5 L3.0 11.5 L3.2 10.5 L3.6 9.6 L4.2 8.8 L4.9 8.1 L5.9 7.6 L6.9 7.4 L8.0 7.3 L9.1 7.5 L9.4 6.6 L9.7 5.6 L10.2 4.6 L10.9 3.8 L11.7 3.2 L12.6 2.8 L13.6 2.6 L14.6 2.6 L15.6 2.9 L16.5 3.3 L17.3 4.0 L17.9 4.8 L18.4 5.8 L18.6 6.9 L19.1 7.5 L20.3 7.3 L21.3 7.4 L22.3 7.7 L23.2 8.2 L24.0 8.9 L24.5 9.7 L24.9 10.7 L25.1 11.7 L25.0 12.7 L24.7 13.6 L24.2 14.5 L23.5 15.3 L22.6 16.0 L21.4 16.4'

/** 完了の印の花丸。親の aria-pressed か data-done が true のときに描かれる */
export const Hanamaru = () => {
  useStyle('/src/components/ui.css')
  return (
    <svg class="hana" viewBox="0 0 28 28" aria-hidden="true">
      <path pathLength={1} d={HANAMARU_PATH} />
    </svg>
  )
}

/** まとまり（セクションなど）を終えたときに押す判 */
export const Stamp = ({ class: cls, children }: { class?: string; children: Child }) => {
  useStyle('/src/components/ui.css')
  return <span class={cx('stamp', cls)}>{children}</span>
}

export const formatDate = (unix: number) =>
  new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'short', day: 'numeric' }).format(
    new Date(unix * 1000),
  )

export const formatDateTime = (unix: number) =>
  new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(
    new Date(unix * 1000),
  )
