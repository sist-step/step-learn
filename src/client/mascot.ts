/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import { $$, reducedMotion } from './dom'
import { mascotActor, playGesture, randomIn, sayMascot, type MascotActor } from './mascot-engine'

// --- マスコットの吹き出し（components/mascot.tsx の Mascot）。体の動きは client/mascot-engine.ts
// 同じ速さで打ち続けないのは、句読点でも息継ぎしないと機械が読み上げているように見えるため
const MASCOT_PAUSES: Record<string, number> = { '、': 220, '，': 220, '。': 420, '！': 420, '？': 420, '!': 420, '?': 420, '…': 380 }
const spoken = new WeakSet<HTMLElement>()

function splitIntoChars(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  return texts.flatMap((node) => {
    const chars = [...node.data].map((ch) => Object.assign(document.createElement('span'), { className: 'mascot-char', textContent: ch }))
    node.replaceWith(...chars)
    return chars
  })
}

function typeMascotSay(el: HTMLElement, actor: MascotActor) {
  const text = el.querySelector<HTMLElement>('.mascot-say-text')
  if (!text || el.dataset.typing !== '') return
  // 1 文字ずつの span を読み上げさせないのは、スクリーンリーダーが 1 文字ずつ区切って読んでしまうため
  text.after(Object.assign(document.createElement('span'), { className: 'sr-only', textContent: text.textContent }))
  text.setAttribute('aria-hidden', 'true')
  const chars = splitIntoChars(text)
  el.dataset.typing = 'on'
  let next = 0
  const typeNext = () => {
    if (!el.isConnected) return
    const ch = chars[next++]
    if (!ch) {
      el.removeAttribute('data-typing')
      if (/[！!]$/.test(chars.at(-1)?.textContent ?? '')) playGesture(actor, 'hop')
      return
    }
    ch.classList.add('is-shown')
    const pause = MASCOT_PAUSES[ch.textContent] ?? 0
    // 口を決まった周期で動かさないのは、打つ文字と口がずれて、息継ぎでも口が動き続けるため
    if (!pause) sayMascot(actor)
    setTimeout(typeNext, pause || randomIn(40, 90))
  }
  setTimeout(typeNext, 450)
}

export function initMascots() {
  const still = reducedMotion()
  $$<HTMLElement>('[data-mascot]').forEach((el) => {
    const actor = mascotActor(el)
    if (spoken.has(el)) return
    spoken.add(el)
    if (still) el.removeAttribute('data-typing')
    else typeMascotSay(el, actor)
  })
}
