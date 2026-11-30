/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import trashSvg from 'heroicons/24/outline/trash.svg?raw'
import { $$, reducedMotion } from '../../client/dom'
import { arrivalScrollY, easeScrollTo, textStart, textStyle, type TextStyle } from '../../client/flight'

type Prepare = () => (() => void) | null
type Box = { left: number; top: number; width: number; height: number }

const ITEM_ROWS = 'main li.item-row[data-item]'

let pendingMotion: ((doc: Document) => Prepare | null) | null = null

document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement
  pendingMotion = null
  if (e.defaultPrevented || reducedMotion()) return
  const entry = form.matches('[action$="/delete"]') ? form.closest<HTMLElement>('main .items > li') : null
  if (form.matches('[data-item-steps]')) pendingMotion = (doc) => measureArrival(form, doc)
  else if (entry) pendingMotion = (doc) => measureRemoval(entry, doc)
})

export function takeItemMotion(doc: Document) {
  // 送信したときに測らないのは、応答を待つ間にスクロールしたり、モーダルを閉じたりできるため
  const prepare = pendingMotion?.(doc) ?? null
  pendingMotion = null
  return prepare
}

// --- 勢いと弾み
const SNAP = 'cubic-bezier(0.6, 0, 0.1, 1)'
const LAUNCH = 'cubic-bezier(0.6, -0.14, 0.2, 1)'
const RISE = 'cubic-bezier(0.2, 0.8, 0.4, 1)'
const FALL = 'cubic-bezier(0.6, 0, 1, 0.6)'

function spring(damping: number, cycles: number) {
  // linear() をそのまま渡さないのは、読めないブラウザでは animate が例外を投げ、ページの差し替えごと失敗するため
  if (!CSS.supports('animation-timing-function', 'linear(0, 1)')) return 'cubic-bezier(0.3, 1.5, 0.6, 1)'
  const values = Array.from({ length: 41 }, (_, i) => {
    const x = i / 40
    // 減衰だけで終わらせないのは、残った揺れの分だけ、最後に位置が跳んで見えるため
    const rest = 1 - x ** 3
    return (1 - Math.exp(-damping * x) * Math.cos(cycles * 2 * Math.PI * x) * rest).toFixed(4)
  })
  return `linear(${values.join()})`
}
const SPRING_SOFT = spring(6, 1.2)
const SPRING_BOUNCY = spring(4.5, 2)

type Step = Keyframe & { ms: number }
function animateSteps(el: Element, steps: Step[]) {
  const total = steps[steps.length - 1].ms
  const frames = steps.map(({ ms, ...frame }): Keyframe => ({ ...frame, offset: ms / total }))
  return el.animate(frames, { duration: total, fill: 'both' })
}

const RIPPLE_ROWS = 4
const RIPPLE_PX = 7

function ripple(row: HTMLElement) {
  if (getComputedStyle(row.parentElement ?? row).display === 'grid') return
  for (const [dir, step] of [
    [-1, 'previousElementSibling'],
    [1, 'nextElementSibling'],
  ] as const) {
    let el = row[step]
    for (let i = 0; el && i < RIPPLE_ROWS; i++, el = el[step]) {
      el.animate(
        [
          { translate: '0 0', easing: RISE },
          { translate: `0 ${(dir * RIPPLE_PX) / (i + 1)}px`, offset: 0.14, easing: SPRING_BOUNCY },
          { translate: '0 0' },
        ],
        {
          duration: 620,
          delay: i * 26,
        },
      )
    }
  }
}

// --- 行が入る・抜ける隙間
type Gap = { zoneId: string; anchor: string; offset: number }

const entrySelector = (li: HTMLElement) => (li.id ? `#${CSS.escape(li.id)}` : `${ITEM_ROWS}[data-item="${li.dataset.item}"]`)
const isShown = (el: Element) => el.getClientRects().length > 0
const offsetIn = (zone: Element, el: Element) => el.getBoundingClientRect().top - zone.getBoundingClientRect().top

function measureGap(entry: HTMLElement): Gap | null {
  const zoneId = entry.parentElement?.closest('[data-item-drop]')?.id
  const zone = zoneId && document.getElementById(zoneId)
  if (!zone) return null
  const anchors: string[] = []
  for (let li = entry.nextElementSibling; li instanceof HTMLElement; li = li.nextElementSibling) anchors.push(entrySelector(li))
  anchors.push(`#${CSS.escape(zoneId)} > :is(.section-adds, .add-item)`)
  for (const anchor of anchors) {
    const el = document.querySelector(anchor)
    if (el && isShown(el)) return { zoneId, anchor, offset: offsetIn(zone, el) }
  }
  return null
}

// 行の高さを変えないのは、最初の 1 件を足す・最後の 1 件を消すときは一覧ごと現れたり消えたりして、行の外の余白まで変わるため
function slideGap(gap: Gap | null, options: KeyframeAnimationOptions) {
  const zone = gap && document.getElementById(gap.zoneId)
  const el = gap && document.querySelector<HTMLElement>(gap.anchor)
  if (!zone || !el || !isShown(el)) return null
  // タイルに並ぶ一覧で動かさないのは、余白を変えても隙間にならず、タイルの並びが崩れるため
  if (el.parentElement && getComputedStyle(el.parentElement).display === 'grid') return null
  const delta = gap.offset - offsetIn(zone, el)
  if (Math.abs(delta) < 1) return null
  const margin = parseFloat(getComputedStyle(el).marginTop)
  const slide = el.animate([{ marginTop: `${margin + delta}px` }, { marginTop: `${margin}px` }], { fill: 'backwards', ...options })
  slide.pause()
  return slide
}

// --- 行の形のカード
const boxFrame = ({ left, top, width, height }: Box) => ({
  left: `${left}px`,
  top: `${top}px`,
  width: `${width}px`,
  height: `${height}px`,
})
const place = (el: HTMLElement, box: Box) => Object.assign(el.style, boxFrame(box))
const within = (row: DOMRect, r: DOMRect): Box => ({ left: r.left - row.left, top: r.top - row.top, width: r.width, height: r.height })
const layer = (className: string, ...children: Node[]) => {
  const el = Object.assign(document.createElement('div'), { className })
  el.append(...children)
  return el
}

function copyPart(row: HTMLElement, selector: string) {
  const part = row.querySelector<HTMLElement>(selector)
  if (!part) return null
  const copy = part.cloneNode(true) as HTMLElement
  const box = within(row.getBoundingClientRect(), part.getBoundingClientRect())
  place(copy, box)
  return { el: copy, box }
}

function buildCard(row: HTMLElement) {
  const icon = copyPart(row, '.item-icon')
  const text = copyPart(row, '.item-text')
  const frame = layer('item-flight-frame')
  const ghost = layer('item-flight', frame, ...[icon, text].flatMap((part) => (part ? [part.el] : [])))
  ghost.classList.add(...[...(document.querySelector('main')?.classList ?? [])].filter((c) => c.startsWith('tone-')))
  ghost.classList.toggle('is-hidden', !!row.closest('.is-hidden:is(.item-row, .item-subsection)'))
  ghost.inert = true
  return { ghost, frame, icon, text }
}

// main の中に置かないのは、子が増えると CourseLiveSync の差分が取れず、画面を丸ごと描き直すことになるため
const show = (ghost: HTMLElement) => document.body.append(ghost)

// Promise.all にしないのは、途中で別の画面へ移ると取り消されて reject し、後片付けが動かないため
const whenDone = (animations: Animation[], done: () => void) => void Promise.allSettled(animations.map((a) => a.finished)).then(done)

// --- 追加したアイテムへ、モーダルを行の形のカードに変えて運び、行の間に隙間を空けて入れる
const MORPH_MS = 440
const MOVE_MS = 540
const SLAM_MS = 110
const SETTLE_MS = 480
const FLIGHT_MARGIN = 12
const CARD_MIN_WIDTH = 280
const CARD_PADDING = 28
const FLIGHT_NAME = 'item-flight'

type Arrival = {
  modal: HTMLElement
  box: DOMRect
  radius: string
  background: string
  scrollTop: number
  icon: DOMRect | null
  title: { left: number; centerY: number; style: TextStyle }
  selector: string
  path: string
  gap: Gap | null
}

function measureArrival(form: HTMLFormElement, doc: Document): Prepare | null {
  const modal = form.closest<HTMLElement>('[popover]')
  const input = form.querySelector<HTMLInputElement>('input[name=title]')
  if (!modal?.matches(':popover-open') || !input) return null
  const known = new Set($$<HTMLElement>(ITEM_ROWS).map((li) => li.dataset.item))
  // 最初に見つかった行にしないのは、ほかの人が同じころに追加した行も応答に入りうるため
  const [added] = $$<HTMLElement>(ITEM_ROWS, doc)
    .filter((li) => !known.has(li.dataset.item))
    .sort((a, b) => Number(b.dataset.item) - Number(a.dataset.item))
  if (!added) return null
  const style = getComputedStyle(modal)
  const icon = $$('.kind-summary .item-icon', form).find(isShown)
  const arrival: Arrival = {
    modal: copyModal(modal),
    box: modal.getBoundingClientRect(),
    radius: style.borderRadius,
    background: style.backgroundColor,
    scrollTop: modal.scrollTop,
    icon: icon?.getBoundingClientRect() ?? null,
    title: { ...textStart(input), style: textStyle(input) },
    selector: entrySelector(added),
    path: location.pathname,
    gap: measureGap(added),
  }
  // 名前を付けて別の層にするのは、ページの入れ替わりの間、モーダルと同じ位置に置いた複製がヘッダーの下に隠れるため
  modal.style.setProperty('view-transition-name', FLIGHT_NAME)
  return () => prepareArrival(arrival)
}

function copyModal(modal: HTMLElement) {
  const copy = modal.cloneNode(true) as HTMLElement
  const selects = $$<HTMLSelectElement>('select', copy)
  // cloneNode に任せないのは、input と違って select の選んだ値が写されないため
  $$<HTMLSelectElement>('select', modal).forEach((select, i) => (selects[i].selectedIndex = select.selectedIndex))
  for (const el of [copy, ...$$('[id]', copy)]) el.removeAttribute('id')
  copy.removeAttribute('popover')
  copy.removeAttribute('role')
  return copy
}

// 行の幅のままにしないのは、広い画面ではモーダルより横に長くなり、縮んで見えないため
function cardWidth(row: DOMRect, text: Element) {
  const range = document.createRange()
  range.selectNodeContents(text)
  const right = Math.max(...[...range.getClientRects()].map((r) => r.right))
  return Math.min(row.width, Math.max(CARD_MIN_WIDTH, right - row.left + CARD_PADDING))
}

function prepareArrival(arrival: Arrival) {
  const row = location.pathname === arrival.path ? document.querySelector<HTMLElement>(arrival.selector) : null
  const section = row?.closest<HTMLDetailsElement>('details.section-card')
  if (section) section.open = true
  const title = row?.querySelector('.item-title')
  const text = row?.querySelector('.item-text')
  if (!row || !title || !text || !isShown(row)) return null

  const { box } = arrival
  const card = buildCard(row)
  const { ghost, frame } = card
  const rowBox = row.getBoundingClientRect()
  const width = cardWidth(rowBox, text)
  const titleAt = within(rowBox, title.getBoundingClientRect())
  const titleStyle = textStyle(title)
  const lineRatio = parseFloat(getComputedStyle(title).lineHeight) / parseFloat(titleStyle.fontSize) || 1
  const startLine = parseFloat(arrival.title.style.fontSize) * lineRatio
  const morph = { duration: MORPH_MS, easing: SNAP, fill: 'both' } as const

  ghost.insertBefore(layer('item-flight-modal', arrival.modal), frame.nextSibling)
  place(ghost, box)
  place(arrival.modal, { left: 0, top: 0, width: box.width, height: box.height })
  ghost.style.borderRadius = arrival.radius
  ghost.style.setProperty('view-transition-name', FLIGHT_NAME)
  show(ghost)
  arrival.modal.scrollTop = arrival.scrollTop

  // モーダルをスクロールして見えなくなっている部品から動かさないのは、カードの外から飛んでくるように見えるため
  const inModal = (y: number) => y > box.top && y < box.bottom
  const iconFrom = arrival.icon && inModal(arrival.icon.top) ? within(box, arrival.icon) : null
  const animations = [
    arrival.modal.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: MORPH_MS * 0.3,
      delay: MORPH_MS * 0.3,
      easing: 'ease-in',
      fill: 'both',
    }),
    frame.animate([{ backgroundColor: arrival.background }, { backgroundColor: getComputedStyle(frame).backgroundColor }], morph),
  ]
  if (card.text) {
    const x = arrival.title.left - box.left - titleAt.left
    const y = arrival.title.centerY - box.top - startLine / 2 - titleAt.top
    const from: Keyframe = inModal(arrival.title.centerY) ? { translate: `${x}px ${y}px` } : { opacity: 0 }
    animations.push(card.text.el.animate([from, { translate: '0 0', opacity: 1 }], morph))
    for (const part of card.text.el.children) {
      animations.push(
        part.matches('.item-title')
          ? part.animate(
              [
                { ...arrival.title.style, whiteSpace: 'nowrap' },
                { ...titleStyle, whiteSpace: 'normal' },
              ],
              morph,
            )
          : part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: MORPH_MS * 0.45, fill: 'both' }),
      )
    }
  }
  if (card.icon) {
    const from = iconFrom
      ? { translate: `${iconFrom.left - card.icon.box.left}px ${iconFrom.top - card.icon.box.top}px` }
      : { opacity: 0, scale: 0.6 }
    animations.push(card.icon.el.animate([from, { translate: '0 0', opacity: 1, scale: 1 }], morph))
  }
  animations.forEach((a) => a.pause())

  const gap = slideGap(arrival.gap, { delay: MORPH_MS + MOVE_MS * 0.25, duration: MOVE_MS * 0.75, easing: SPRING_SOFT })
  row.style.visibility = 'hidden'

  return () => {
    // 隙間を閉じたまま測らないのは、行き先と、スクロールできる範囲が、開いたあとと違うため
    if (gap) gap.currentTime = MORPH_MS + MOVE_MS
    const to = row.getBoundingClientRect()
    const scrollTarget = arrivalScrollY(row)
    if (gap) gap.currentTime = 0
    const scrolled = scrollTarget - scrollY
    const left = box.left + (box.width - width) / 2
    const hold: Box = {
      left: Math.max(FLIGHT_MARGIN, Math.min(left, innerWidth - width - FLIGHT_MARGIN)),
      top: box.top + (box.height - to.height) / 2,
      width,
      height: to.height,
    }
    const end = boxFrame({ left: to.left, top: to.top - scrolled, width: to.width, height: to.height })
    const radius = getComputedStyle(row).borderRadius
    const hover = MORPH_MS + MOVE_MS
    const impact = hover + SLAM_MS
    const landed = { ...end, borderRadius: radius }
    const flying = animateSteps(ghost, [
      { ms: 0, ...boxFrame(box), borderRadius: arrival.radius, easing: SNAP },
      { ms: MORPH_MS, ...boxFrame(hold), borderRadius: radius, easing: LAUNCH },
      { ms: hover, ...landed },
      { ms: impact + SETTLE_MS, ...landed },
    ])
    const tilt = to.left + to.width / 2 < hold.left + hold.width / 2 - 1 ? -1.4 : 1.4
    // 大きさや位置と同じアニメーションにしないのは、弾ませるところだけ別の速さの曲線で動かすため
    const pose = animateSteps(ghost, [
      { ms: 0, scale: '1 1', translate: '0 0', rotate: '0deg', easing: RISE },
      { ms: 80, scale: '1.02 1.02', translate: '0 0', rotate: '0deg', easing: SNAP },
      { ms: MORPH_MS * 0.72, scale: '0.93 0.93', translate: '0 0', rotate: '0deg', easing: RISE },
      { ms: MORPH_MS * 0.95, scale: '1.06 1.06', translate: '0 -4px', rotate: '0deg', easing: 'ease-in-out' },
      { ms: MORPH_MS + MOVE_MS * 0.2, scale: '0.97 0.95', translate: '0 8px', rotate: `${-tilt * 0.6}deg`, easing: RISE },
      { ms: MORPH_MS + MOVE_MS * 0.55, scale: '1.05 1.05', translate: '0 -30px', rotate: `${tilt}deg`, easing: 'ease-in-out' },
      { ms: hover, scale: '1.03 1.05', translate: '0 -24px', rotate: '0deg', easing: FALL },
      { ms: impact, scale: '1.012 0.84', translate: '0 2px', rotate: '0deg', easing: SPRING_BOUNCY },
      { ms: impact + SETTLE_MS, scale: '1 1', translate: '0 0', rotate: '0deg' },
    ])
    const landing = frame.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: SETTLE_MS * 0.7,
      delay: impact,
      easing: 'ease-in',
      fill: 'both',
    })
    // setTimeout にしないのは、着地の瞬間と押しのける動きがずれるため
    const impactMark = ghost.animate([], { duration: impact })
    impactMark.onfinish = () => {
      if (row.isConnected) ripple(row)
    }
    animations.forEach((a) => a.play())
    gap?.play()
    if (scrolled) setTimeout(() => row.isConnected && easeScrollTo(scrollTarget, MOVE_MS), MORPH_MS)
    whenDone([flying, pose, landing], () => {
      ghost.remove()
      row.style.removeProperty('visibility')
      row.animate([{ backgroundColor: 'var(--c-soft)' }, { backgroundColor: 'transparent' }], { duration: 900, easing: 'ease-out' })
      for (const part of $$(':scope > .row-actions, :scope > .item-link > :is(.chip, .item-ext)', row))
        part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' })
    })
  }
}

// --- 削除したアイテムを、行の形のカードにして抜き出し、ごみ箱の丸に縮めて消し、行の間の隙間を閉じる
const LIFT_MS = 220
const SHRINK_MS = 320
const POP_MS = 140
const HOP_MS = 150
const DROP_MS = 260
const DOT_SIZE = 44

function measureRemoval(entry: HTMLElement, doc: Document): Prepare | null {
  const row = entry.matches('.item-row') ? entry : entry.querySelector<HTMLElement>(':scope > .item-row')
  // 送信しただけで消さないのは、削除できずに行が残った応答が返ることがあるため
  if (!row || !entry.isConnected || !isShown(row) || doc.querySelector(entrySelector(entry))) return null
  const box = row.getBoundingClientRect()
  const radius = getComputedStyle(row).borderRadius
  const card = buildCard(row)
  const path = location.pathname
  const gap = measureGap(entry)
  return () => (location.pathname === path ? prepareRemoval(card, box, radius, gap) : null)
}

function prepareRemoval({ ghost, frame, icon, text }: ReturnType<typeof buildCard>, box: DOMRect, radius: string, gap: Gap | null) {
  const trash = layer('item-flight-trash')
  trash.innerHTML = trashSvg.replace('<svg ', '<svg class="icon" width="18" height="18" ')
  ghost.append(trash)
  ghost.classList.add('is-removed')
  place(ghost, box)
  ghost.style.borderRadius = radius
  show(ghost)

  const shrunk = { duration: SHRINK_MS * 0.5, delay: LIFT_MS, easing: 'ease-out', fill: 'both' } as const
  const shrunkAt = LIFT_MS + SHRINK_MS
  const gone = shrunkAt + POP_MS + HOP_MS + DROP_MS
  // 行の左端のアイコンの位置に縮めるのは、行の中央や画面の外へ飛ばすと、どの行が消えたのかを見失うため
  const center = icon ? box.left + icon.box.left + icon.box.width / 2 : box.left + DOT_SIZE / 2
  const dot = boxFrame({ left: center - DOT_SIZE / 2, top: box.top + (box.height - DOT_SIZE) / 2, width: DOT_SIZE, height: DOT_SIZE })
  const round = `${DOT_SIZE / 2}px`
  const animations = [
    animateSteps(ghost, [
      { ms: 0, ...boxFrame(box), borderRadius: radius },
      { ms: LIFT_MS, ...boxFrame(box), borderRadius: radius, easing: SNAP },
      { ms: shrunkAt, ...dot, borderRadius: round },
      { ms: gone, ...dot, borderRadius: round },
    ]),
    animateSteps(ghost, [
      { ms: 0, scale: '1 1', translate: '0 0', rotate: '0deg', opacity: 1, easing: RISE },
      { ms: LIFT_MS * 0.35, scale: '0.99 0.92', translate: '0 2px', rotate: '0deg', opacity: 1, easing: RISE },
      { ms: LIFT_MS, scale: '1.02 1.06', translate: '0 -8px', rotate: '-0.8deg', opacity: 1, easing: SNAP },
      { ms: shrunkAt, scale: '0.78 0.78', translate: '0 0', rotate: '0deg', opacity: 1, easing: RISE },
      { ms: shrunkAt + POP_MS * 0.6, scale: '1.25 1.25', translate: '0 0', rotate: '0deg', opacity: 1, easing: 'ease-in-out' },
      { ms: shrunkAt + POP_MS, scale: '1.12 0.86', translate: '0 4px', rotate: '0deg', opacity: 1, easing: RISE },
      { ms: shrunkAt + POP_MS + HOP_MS, scale: '0.96 1.08', translate: '6px -26px', rotate: '12deg', opacity: 1, easing: FALL },
      { ms: gone - DROP_MS * 0.35, scale: '0.8 0.8', translate: '14px 14px', rotate: '50deg', opacity: 1, easing: 'linear' },
      { ms: gone, scale: '0.4 0.4', translate: '18px 52px', rotate: '80deg', opacity: 0 },
    ]),
    frame.animate([{ opacity: 0 }, { opacity: 1 }], { duration: LIFT_MS, easing: 'ease-out', fill: 'both' }),
    trash.animate(
      [
        { opacity: 0, scale: 0.5 },
        { opacity: 1, scale: 1 },
      ],
      { ...shrunk, delay: LIFT_MS + SHRINK_MS * 0.5 },
    ),
    ...[icon, text].flatMap((part) => (part ? [part.el.animate([{ opacity: 1 }, { opacity: 0 }], shrunk)] : [])),
  ]
  animations.forEach((a) => a.pause())
  const closing = slideGap(gap, { delay: shrunkAt + POP_MS, duration: 640, easing: SPRING_SOFT })

  return () => {
    animations.forEach((a) => a.play())
    closing?.play()
    whenDone(animations, () => ghost.remove())
  }
}
