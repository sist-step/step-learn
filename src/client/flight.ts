/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

export type TextStyle = Pick<CSSStyleDeclaration, 'fontSize' | 'fontWeight' | 'color' | 'letterSpacing'>

export const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)'
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

export const textStyle = (el: Element): TextStyle => {
  const s = getComputedStyle(el)
  return { fontSize: s.fontSize, fontWeight: s.fontWeight, color: s.color, letterSpacing: s.letterSpacing }
}

/** 入力欄の文字が始まる位置と、その上下の中央 */
export function textStart(input: HTMLInputElement) {
  const r = input.getBoundingClientRect()
  const s = getComputedStyle(input)
  return { left: r.left + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft) - input.scrollLeft, centerY: r.top + r.height / 2 }
}

export function arrivalScrollY(el: Element) {
  const r = el.getBoundingClientRect()
  const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0
  if (r.top >= top && r.bottom <= innerHeight) return scrollY
  const offset = Math.max(16, (innerHeight - top - r.height) / 2)
  return Math.min(document.documentElement.scrollHeight - innerHeight, Math.max(0, scrollY + r.top - top - offset))
}

// scrollTo の smooth に任せないのは、速さの曲線と終わる時刻を、名前やカードが飛ぶアニメーションと揃えられないため
export function easeScrollTo(y: number, duration: number) {
  const from = scrollY
  const start = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration)
    scrollTo(0, from + (y - from) * easeInOut(t))
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
