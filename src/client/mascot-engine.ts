/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import type { MascotLook, MascotMood, MascotMotion, MascotPace, MascotPose, MascotProp } from '../components/mascot'

import { $$, reducedMotion } from './dom'

// --- マスコットを動かすエンジン（components/mascot.tsx の Mascot）
// CSS のアニメーションで動かさないのは、決まった周期のくり返しと、状態が変わった瞬間の切り替わりが機械的に見えるため。
// 姿勢を数値で持ち、ばねで追わせ、ゆらぎと重さ（跳ねる・遅れてついてくる）を足して、毎フレーム絵に書く
const TAU = Math.PI * 2

export const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)
export const randomIn = (min: number, max: number) => min + Math.random() * (max - min)
export const pickFrom = <T>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)]
export const wave = (turns: number) => Math.sin(TAU * turns)
export const ease = (u: number) => {
  const c = clamp(u, 0, 1)
  return c * c * (3 - 2 * c)
}
const frac = (v: number) => v - Math.floor(v)
const plateau = (u: number, from: number, to: number, fade: number) => ease((u - from) / fade) * (1 - ease((u - to) / fade))
/** -1〜1 をゆっくりさまよう値 */
export const wander = (t: number, seed: number) => Math.sin(t + seed) * 0.6 + Math.sin(t * 2.3 + seed * 1.7) * 0.4

// --- 姿勢
// x・y・rot・squash・grow は体全体（絵の 200 単位の座標）、pivot は回す軸の高さ（0 が足もと、1 が頭）、spin は宙返り。
// 腕は外へ上げる向きが正、lid は 1 で目を閉じる
const CHANNELS = [
  'x',
  'y',
  'rot',
  'spin',
  'squash',
  'grow',
  'pivot',
  'armL',
  'armR',
  'legL',
  'legR',
  'kickL',
  'kickR',
  'tap',
  'gazeX',
  'gazeY',
  'lid',
  'mouth',
  'cheek',
  'earX',
  'earY',
  'book',
  'mug',
] as const
type Channel = (typeof CHANNELS)[number]
type MascotFrame = Record<Channel, number>

const blankFrame = () => Object.fromEntries(CHANNELS.map((channel) => [channel, 0])) as MascotFrame
export function clearFrame(frame: MascotFrame) {
  for (const channel of CHANNELS) frame[channel] = 0
}

type Spring = { x: number; v: number }
// 速さ（rad/s）と粘り（1 で行き過ぎない）。部位ごとに変えるのは、同じ速さで止まると 1 枚の板が動いているように見えるため
const SPRINGS: Record<Channel, readonly [number, number]> = {
  x: [14, 0.6],
  y: [14, 0.55],
  rot: [12, 0.5],
  spin: [20, 0.9],
  squash: [18, 0.45],
  grow: [15, 0.42],
  pivot: [20, 0.9],
  armL: [16, 0.45],
  armR: [16, 0.45],
  legL: [30, 0.7],
  legR: [30, 0.7],
  kickL: [12, 0.5],
  kickR: [12, 0.5],
  tap: [40, 0.7],
  gazeX: [28, 0.75],
  gazeY: [28, 0.75],
  lid: [60, 0.9],
  mouth: [42, 0.6],
  cheek: [8, 0.8],
  earX: [13, 0.3],
  earY: [13, 0.3],
  book: [10, 0.5],
  mug: [16, 0.6],
}

// 1 フレームずつ足し込む近似にしないのは、タブを戻した直後のような長い 1 フレームで、硬いばねが発散するため
export function stepSpring(spring: Spring, to: number, omega: number, zeta: number, dt: number) {
  const offset = spring.x - to
  const damped = omega * Math.sqrt(1 - zeta * zeta)
  const decay = Math.exp(-zeta * omega * dt)
  const cos = Math.cos(damped * dt)
  const sin = Math.sin(damped * dt)
  const b = (spring.v + zeta * omega * offset) / damped
  spring.x = to + decay * (offset * cos + b * sin)
  spring.v = decay * ((b * damped - zeta * omega * offset) * cos - (offset * damped + zeta * omega * b) * sin)
}

// --- 役者（マスコット 1 体）
type Wear = {
  mood: MascotMood
  pose: MascotPose
  motion: MascotMotion
  look: MascotLook
  prop: MascotProp
  pace: MascotPace
  steady: boolean
}
export type MascotWear = Partial<Omit<Wear, 'steady'>>

type Hop = {
  y: number
  v: number
  phase: 'rest' | 'crouch' | 'air'
  at: number
  height: number
  readyAt: number
  rest: readonly [number, number]
}
type Life = {
  blinkAt: number
  blinkFrom: number
  glanceAt: number
  glanceUntil: number
  glanceX: number
  glanceY: number
  quirkAt: number
  moodAt: number
  moodBack: { mood: MascotMood; reaction: MascotMood; at: number } | null
}
type Wisp = { el: SVGElement; kind: WispKind; from: number; life: number; lean: number }

export type MascotActor = {
  el: HTMLElement
  parts: ReturnType<typeof findParts>
  seed: number
  t: number
  dt: number
  pace: number
  vigor: number
  still: boolean
  visible: boolean
  dirty: boolean
  wear: Wear
  poseAt: number
  springs: Record<Channel, Spring>
  /** ばねが追う先 */
  to: MascotFrame
  /** ばねを通さずに足す分。ばねより速い動きに使う */
  now: MascotFrame
  out: MascotFrame
  /** 居場所の動き（client/mascot-body.ts）が足す姿勢。lead はばねが追い、push はそのまま足す */
  lead: MascotFrame
  push: MascotFrame
  /** 居場所が動いている速さ（絵の単位／秒）。耳や腕が遅れてついてくる分に使う */
  carry: { vx: number; vy: number }
  /** 見つめる先。null なら気まぐれに目を動かす */
  gaze: { x: number; y: number } | null
  /** 歩く・跳ぶなどの最中。気まぐれな身ぶりを止める */
  busy: boolean
  phases: Record<string, number>
  hop: Hop
  gestures: { kind: MascotGesture; from: number }[]
  life: Life
  voice: { to: number; until: number }
  root: { x: number; y: number; rot: number }
  trail: { lift: number; side: number; earX: number; earY: number }
  wisps: Wisp[]
  written: string[]
  /** 毎フレーム、姿勢を作る前に呼ぶ。居場所を動かす処理を載せる */
  brain: ((dt: number, now: number) => void) | null
}

type Act = (a: MascotActor) => void
const rest: Act = () => undefined

function findParts(el: HTMLElement) {
  const one = (selector: string) => el.querySelector<SVGElement>(selector)
  return {
    actor: one('.mascot-actor'),
    armL: one('.mascot-arm-l'),
    armR: one('.mascot-arm-r'),
    legL: one('.mascot-leg-l'),
    legR: one('.mascot-leg-r'),
    footR: one('.mascot-foot-r'),
    gaze: one('.mascot-gaze'),
    blink: one('.mascot-blink'),
    mouths: one('.mascot-mouths'),
    ear: one('.mascot-bracket'),
    face: one('.mascot-face'),
    book: one('.mascot-prop-book'),
    mug: one('.mascot-prop-mug'),
    cheeks: $$<SVGElement>('.mascot-cheek', el),
  }
}

// 位相を時刻から計算しないのは、速さをゆらがせたり表情で変えたりした瞬間に、位置が跳ぶため
function turn(a: MascotActor, key: string, period: number) {
  const drift = 1 + 0.16 * wander(a.t * 0.37, a.seed + key.length * 1.3)
  const next = (a.phases[key] ?? 0) + (a.dt / (period * a.pace)) * drift
  a.phases[key] = next
  return next
}
const swell = (a: MascotActor, n: number) => a.vigor * (1 + 0.22 * wander(a.t * 0.23, a.seed * 1.9 + n))

// --- 小さく跳ぶ
// 高さを時間の式で描かないのは、踏み切りの速さと落ちる速さがそろわず、重さのない動きになるため
const HOP_GRAVITY = 800
const HOP_LANDING = 0.014

function startHop(a: MascotActor, height: number, crouch = 0.12, pause: readonly [number, number] = [0, 0]) {
  const hop = a.hop
  if (a.still || hop.phase !== 'rest' || a.t < hop.readyAt) return
  hop.phase = 'crouch'
  hop.at = a.t + crouch
  hop.height = height * randomIn(0.85, 1.15)
  hop.rest = pause
}

function stepHop(a: MascotActor) {
  const hop = a.hop
  if (hop.phase === 'crouch') {
    a.to.squash += 0.13
    a.to.armL -= 10
    a.to.armR -= 10
    if (a.t >= hop.at) {
      hop.phase = 'air'
      hop.v = -Math.sqrt(2 * HOP_GRAVITY * hop.height)
      a.springs.squash.v -= 1.6
    }
  } else if (hop.phase === 'air') {
    hop.v += HOP_GRAVITY * a.dt
    hop.y += hop.v * a.dt
    a.to.squash -= 0.04
    if (hop.y >= 0) {
      a.springs.squash.v += hop.v * HOP_LANDING
      hop.y = 0
      hop.v = 0
      hop.phase = 'rest'
      hop.readyAt = a.t + randomIn(hop.rest[0], hop.rest[1])
    }
  }
  a.now.y += hop.y
}

// --- 動きの定義（data-mood / data-pose / data-motion / data-look / data-prop / data-pace）
const MOODS: Record<MascotMood, { pace: number; vigor: number; act: Act }> = {
  normal: { pace: 1, vigor: 1, act: rest },
  happy: { pace: 0.88, vigor: 1.15, act: rest },
  sad: {
    pace: 1.35,
    vigor: 0.65,
    act: (a) => {
      a.to.y += 3
      a.to.squash += 0.03
      a.to.armL -= 6
      a.to.armR -= 6
      a.to.gazeY += 1.5
    },
  },
  surprised: {
    pace: 0.9,
    vigor: 1,
    act: (a) => {
      a.to.squash -= 0.035
      a.to.armL += 6
      a.to.armR += 6
    },
  },
  thinking: { pace: 1.2, vigor: 0.85, act: rest },
  sleepy: {
    pace: 1.6,
    vigor: 0.6,
    act: (a) => {
      const u = frac(turn(a, 'doze', 3.6))
      const sink = ease(u / 0.78) * (1 - ease((u - 0.82) / 0.07))
      a.to.y += 5 * sink
      a.to.rot += 5 * sink
      a.to.squash += 0.03 * sink
    },
  },
}

const PACES: Record<MascotPace, number> = { slow: 1.5, normal: 1, fast: 0.6 }

const LOOKS: Record<MascotLook, readonly [number, number]> = {
  front: [0, 0],
  left: [-4, 0],
  right: [4, 0],
  up: [0, -4],
  down: [0, 4],
}

const POSES: Record<MascotPose, Act> = {
  idle: rest,
  wave: (a) => {
    a.to.armR += 110 + 15 * wave(turn(a, 'wave', 0.9))
  },
  greet: (a) => {
    const waving = plateau(a.t - a.poseAt, 0.3, 1.9, 0.25)
    a.to.armR += waving * (110 + 15 * wave(turn(a, 'wave', 0.8)))
  },
  cheer: (a) => {
    const p = turn(a, 'cheer', 1)
    a.to.armL += 106 + 9 * wave(p)
    a.to.armR += 106 + 9 * wave(p + 0.08)
  },
  point: (a) => {
    a.to.armR += 70
  },
  raise: (a) => {
    a.to.armR += 120
  },
  open: (a) => {
    a.to.armL += 55
    a.to.armR += 55
  },
  // 同じ速さで打ち続けないのは、手が止まる間がないと機械が打っているように見えるため
  type: (a) => {
    const p = turn(a, 'type', 0.32)
    const keys = ease((wander(a.t * 1.1, a.seed + 7) + 0.55) / 0.2)
    a.to.armL += -58 + 6 * keys * wave(p)
    a.to.armR += -58 + 6 * keys * wave(p + 0.5)
    if (a.wear.pace === 'fast') a.to.squash += 0.02 * wave(turn(a, 'pump', 1.5))
  },
  hold: (a) => {
    a.to.armL -= 50
    a.to.armR -= 50
  },
  sip: (a) => {
    const u = frac(turn(a, 'sip', 4.2))
    const lifted = plateau(u, 0.3, 0.7, 0.14)
    const tipped = plateau(u, 0.46, 0.64, 0.08)
    a.to.armR -= 112 * lifted
    a.to.mug -= 18 * tipped
    a.to.rot -= 3 * tipped
    a.to.gazeY += 2 * lifted
  },
}

const MOTIONS: Record<MascotMotion, Act> = {
  none: rest,
  float: (a) => {
    const p = turn(a, 'float', 4.8)
    const amp = swell(a, 1)
    a.to.y -= (6 + 6 * wave(p)) * amp
    a.to.rot += 3 * wave(p - 0.12) * amp
  },
  bounce: (a) => startHop(a, 8 * a.vigor, 0.1, [0.02, 0.1]),
  hop: (a) => startHop(a, 21 * a.vigor, 0.13, [0.45, 1.1]),
  wiggle: (a) => {
    const p = turn(a, 'wiggle', 1)
    a.to.rot += 6 * wave(p) * swell(a, 2)
    a.to.x += 1.5 * wave(p + 0.2)
  },
  nod: (a) => {
    const u = frac(turn(a, 'nod', 1.8))
    const dip = plateau(u, 0.08, 0.2, 0.07) + plateau(u, 0.38, 0.5, 0.07)
    a.to.y += 6 * dip
    a.to.squash += 0.04 * dip
    a.to.gazeY += 1.5 * dip
  },
  tilt: (a) => {
    const p = turn(a, 'tilt', 4.4)
    a.to.rot -= 6.5 + 2.5 * wave(p)
    a.to.y -= 2 + 2 * wave(p)
  },
  // 体のばねに追わせないのは、首を振る速さにばねがついていけず、ほとんど揺れなくなるため
  shake: (a) => {
    const u = frac(turn(a, 'shake', 1.8))
    a.now.rot += 5 * wave(u / 0.17) * plateau(u, 0.02, 0.36, 0.05)
  },
  swing: (a) => {
    const p = turn(a, 'swing', 3.2)
    const amp = swell(a, 3)
    a.to.kickL += 1 + 19 * wave(p) * amp
    a.to.kickR += 1 + 19 * wave(p + 0.5) * amp
  },
  search: (a) => {
    const p = turn(a, 'search', 3.2)
    a.to.gazeX += 4 * wave(p)
    a.to.armR -= 13 * wave(p - 0.12)
    a.to.rot += 1.5 * wave(p - 0.08)
  },
  peek: (a) => {
    const lean = plateau(frac(turn(a, 'peek', 2)), 0.25, 0.68, 0.16)
    a.to.rot += 7 * lean
    a.to.x += 5 * lean
  },
  shuffle: (a) => {
    const p = turn(a, 'shuffle', 1.2)
    a.to.x += 4 * wave(p)
    a.to.rot += 2.5 * wave(p - 0.1)
    a.to.armL += 12 * wave(p)
    a.to.armR -= 12 * wave(p)
  },
}

const PROPS: Record<MascotProp, Act> = {
  none: rest,
  laptop: rest,
  book: (a) => {
    a.to.book += 2 * wave(turn(a, 'book', 3.2))
    const u = frac(turn(a, 'read', 1.6))
    a.to.gazeX += u < 0.75 ? -3 + 8 * u : 3 - 24 * (u - 0.75)
  },
  mug: rest,
  magnifier: rest,
  notes: rest,
}

// --- 一度きりの身ぶり
type MascotGesture = 'hop' | 'lean-l' | 'lean-r' | 'squish' | 'peek' | 'tap' | 'stretch' | 'startle'
type GestureDef = { s: number; start: Act; act: (a: MascotActor, u: number) => void }
const leaning = (side: -1 | 1) => (a: MascotActor, u: number) => {
  const held = plateau(u, 0.1, 0.62, 0.18)
  a.to.rot += side * 10 * held
  a.to.x += side * 3 * held
}
const GESTURES: Record<MascotGesture, GestureDef> = {
  hop: { s: 0.8, start: (a) => startHop(a, 18), act: rest },
  'lean-l': { s: 1.4, start: rest, act: leaning(-1) },
  'lean-r': { s: 1.4, start: rest, act: leaning(1) },
  squish: {
    s: 0.7,
    start: (a) => {
      a.springs.squash.v += 2.4
    },
    act: rest,
  },
  peek: {
    s: 1.7,
    start: rest,
    act: (a, u) => {
      const side = plateau(u, 0.06, 0.36, 0.1) - plateau(u, 0.5, 0.8, 0.1)
      a.to.x -= 6 * side
      a.to.rot -= 6 * side
      a.to.gazeX -= 3 * side
    },
  },
  tap: {
    s: 1.3,
    start: rest,
    act: (a, u) => {
      a.to.tap -= 16 * Math.max(0, wave(u * 3))
    },
  },
  stretch: {
    s: 1.6,
    start: rest,
    act: (a, u) => {
      const up = plateau(u, 0.08, 0.6, 0.2)
      a.to.armL += 125 * up
      a.to.armR += 125 * up
      a.to.squash -= 0.07 * up
      a.to.y -= 3 * up
      a.to.gazeY -= 2 * up
    },
  },
  startle: {
    s: 0.5,
    start: (a) => {
      a.springs.squash.v -= 2.2
      a.springs.y.v -= 40
    },
    act: rest,
  },
}
const QUIRKS = ['hop', 'lean-l', 'lean-r', 'squish', 'peek', 'tap'] as const satisfies readonly MascotGesture[]
const REACTIONS = [
  { mood: 'surprised', s: 0.9 },
  { mood: 'happy', s: 1.6 },
  { mood: 'thinking', s: 1.5 },
] as const satisfies readonly { mood: MascotMood; s: number }[]

/** 一度きりの身ぶりをさせる。かかる秒数を返す */
export function playGesture(a: MascotActor, kind: MascotGesture) {
  if (a.still) return 0
  const gesture = GESTURES[kind]
  gesture.start(a)
  a.gestures.push({ kind, from: a.t })
  return gesture.s
}

function playGestures(a: MascotActor) {
  a.gestures = a.gestures.filter((g) => a.t - g.from < GESTURES[g.kind].s)
  for (const g of a.gestures) GESTURES[g.kind].act(a, (a.t - g.from) / GESTURES[g.kind].s)
}

// --- 生きている様子（息・まばたき・目移り・気まぐれ）
function live(a: MascotActor) {
  const { life, to, now } = a
  const breath = turn(a, 'breath', 3.4)
  to.squash += 0.012 * wave(breath)
  to.armL += 2.5 * wave(breath - 0.18)
  to.armR += 2.5 * wave(breath - 0.24)
  to.cheek += 0.09 + 0.09 * wave(turn(a, 'cheek', 6.2))
  to.earX += 1.1 * wander(a.t * 1.7, a.seed + 3)
  to.earY -= 1 + 1.1 * wander(a.t * 1.3, a.seed + 5)

  if (a.t >= life.blinkAt) {
    life.blinkFrom = a.t
    life.blinkAt = a.t + (Math.random() < 0.22 ? 0.3 : randomIn(1.6, 5.5))
  }
  // 閉じるより開くほうを遅くするのは、同じ速さだと目が点滅しているように見えるため
  const blink = a.t - life.blinkFrom
  now.lid += blink < 0.06 ? blink / 0.06 : blink < 0.09 ? 1 : Math.max(0, 1 - (blink - 0.09) / 0.13)

  if (a.gaze) {
    to.gazeX += a.gaze.x
    to.gazeY += a.gaze.y
  } else {
    if (a.t >= life.glanceAt) {
      const angle = randomIn(0, TAU)
      life.glanceX = Math.cos(angle) * 3.2
      life.glanceY = Math.sin(angle) * 2.2 - 0.4
      life.glanceUntil = a.t + randomIn(0.7, 2.2)
      life.glanceAt = life.glanceUntil + randomIn(1.2, 4)
      if (Math.random() < 0.4) life.blinkAt = Math.min(life.blinkAt, a.t + 0.04)
    }
    if (a.t < life.glanceUntil) {
      to.gazeX += life.glanceX
      to.gazeY += life.glanceY
      // 目だけを動かさないのは、体がついていかないと、目玉だけが滑っているように見えるため
      to.rot += life.glanceX * 0.5
      to.x += life.glanceX * 0.4
    }
  }

  // data-steady のあいだ気まぐれに動かさないのは、AI のパネルのマスコットが作業の様子を見せているときに、関係のない表情や動きが混ざるため
  const free = !a.wear.steady && !a.busy
  if (a.t >= life.quirkAt) life.quirkAt = a.t + randomIn(3.5, 9) + (free ? playGesture(a, pickFrom(QUIRKS)) : 0)
  if (a.t >= life.moodAt) {
    const reaction = pickFrom(REACTIONS)
    life.moodAt = a.t + randomIn(6, 14)
    if (free && a.wear.mood !== reaction.mood && a.wear.mood !== 'sleepy') {
      life.moodBack = { mood: a.wear.mood, reaction: reaction.mood, at: a.t + reaction.s }
      life.moodAt += reaction.s
      a.el.dataset.mood = reaction.mood
    }
  }
  if (life.moodBack && a.t >= life.moodBack.at) {
    const back = life.moodBack
    life.moodBack = null
    if (a.wear.mood === back.reaction && !a.wear.steady) a.el.dataset.mood = back.mood
  }

  if (a.t < a.voice.until) to.mouth += a.voice.to
}

/** 1 文字しゃべる。打つ文字に口を合わせる */
export function sayMascot(a: MascotActor) {
  a.voice.to = randomIn(-0.6, 0.2)
  a.voice.until = a.t + 0.16
}

// --- 小物から立ちのぼるもの（コードの記号・湯気・音符・寝息）
type WispKind = 'code' | 'steam' | 'note' | 'zzz'
type WispDef = { selector: string; shown: (wear: Wear) => boolean; life: number; rise: number; sway: number; turn: number; peak: number }
const WISPS: Record<WispKind, WispDef> = {
  code: { selector: '.mascot-code text', shown: (wear) => wear.prop === 'laptop', life: 2.4, rise: 34, sway: 4, turn: 0, peak: 1 },
  steam: { selector: '.mascot-steam', shown: (wear) => wear.prop === 'mug', life: 2, rise: 10, sway: 2, turn: 0, peak: 0.6 },
  note: { selector: '.mascot-prop-notes text', shown: (wear) => wear.prop === 'notes', life: 1.8, rise: 18, sway: 5, turn: 20, peak: 1 },
  zzz: { selector: '.mascot-zzz text', shown: (wear) => wear.mood === 'sleepy', life: 2.6, rise: 8, sway: 2, turn: 0, peak: 1 },
}
const WISP_KINDS = Object.keys(WISPS) as WispKind[]

function findWisps(el: HTMLElement) {
  return WISP_KINDS.flatMap((kind) => {
    const found = $$<SVGElement>(WISPS[kind].selector, el)
    return found.map((part, i): Wisp => ({ el: part, kind, from: (i / found.length) * WISPS[kind].life, life: WISPS[kind].life, lean: 0 }))
  })
}

function drawWisps(a: MascotActor) {
  for (const wisp of a.wisps) {
    const def = WISPS[wisp.kind]
    if (!def.shown(a.wear)) continue
    let u = a.still ? 0.3 : (a.t - wisp.from) / wisp.life
    if (u >= 1) {
      wisp.from = a.t + randomIn(0, 0.25) * def.life
      wisp.life = def.life * randomIn(0.8, 1.25)
      wisp.lean = randomIn(-1, 1) * def.sway
      u = 0
    }
    const shown = Math.max(0, u)
    const x = wisp.lean * shown + def.sway * 0.5 * wave(shown * 1.4 + wisp.from)
    wisp.el.style.opacity = (def.peak * ease(shown / 0.22) * (1 - ease((shown - 0.45) / 0.55))).toFixed(2)
    wisp.el.style.translate = `${x.toFixed(1)}px ${(6 - (def.rise + 6) * shown).toFixed(1)}px`
    if (def.turn) wisp.el.style.rotate = `${(def.turn * (shown - 0.5) * Math.sign(wisp.lean || 1)).toFixed(1)}deg`
  }
  if (a.wear.prop === 'laptop') a.parts.face?.style.setProperty('--mascot-glow', (0.5 + 0.5 * wander(a.t * 2.1, a.seed)).toFixed(2))
}

// --- 着ているもの（data-*）を読む
const WEAR_ATTRIBUTES = ['data-mood', 'data-pose', 'data-motion', 'data-look', 'data-prop', 'data-pace', 'data-steady']
const keyOf = <T extends object>(table: T, key: string | undefined, fallback: keyof T) =>
  key !== undefined && Object.hasOwn(table, key) ? (key as keyof T) : fallback

function readWear(a: MascotActor) {
  const d = a.el.dataset
  const was = a.wear
  a.dirty = false
  a.wear = {
    mood: keyOf(MOODS, d.mood, 'normal'),
    pose: keyOf(POSES, d.pose, 'idle'),
    motion: keyOf(MOTIONS, d.motion, 'none'),
    look: keyOf(LOOKS, d.look, 'front'),
    prop: keyOf(PROPS, d.prop, 'none'),
    pace: keyOf(PACES, d.pace, 'normal'),
    steady: d.steady !== undefined,
  }
  if (a.wear.pose !== was.pose) a.poseAt = a.t
  if (a.wear.steady && !was.steady) a.gestures = []
  if (a.still) return
  if (a.wear.look !== was.look) a.life.blinkAt = Math.min(a.life.blinkAt, a.t + 0.05)
  if (a.wear.mood === was.mood) return
  // 表情だけを差し替えないのは、体が何も反応しないと、顔の絵が入れ替わっただけに見えるため
  if (a.wear.mood === 'surprised') playGesture(a, 'startle')
  if (a.wear.mood === 'happy') a.springs.squash.v += 1.3
}

/** 表情・ポーズ・動き・視線・小物を着せる。渡さなかったものは変えない（速さだけは、渡さなければふつうに戻す） */
export function wearMascot(el: HTMLElement, wear: MascotWear) {
  const { pace, ...others } = wear
  Object.assign(el.dataset, others)
  if (pace) el.dataset.pace = pace
  else delete el.dataset.pace
  const a = actors.get(el)
  if (a) a.life.moodBack = null
}

// --- 姿勢を作って絵に書く
const PIVOT_REACH = 128
/** 縦に 1 つぶれたとき、横に広がる割合 */
export const SQUASH_WIDTH = 0.8
const SPIN_CENTER = 78
const radians = (degrees: number) => (degrees * Math.PI) / 180

function compose(a: MascotActor) {
  const { to, now } = a
  clearFrame(to)
  clearFrame(now)
  const mood = MOODS[a.wear.mood]
  a.pace = mood.pace * PACES[a.wear.pace]
  a.vigor = mood.vigor
  mood.act(a)
  POSES[a.wear.pose](a)
  MOTIONS[a.wear.motion](a)
  PROPS[a.wear.prop](a)
  to.gazeX += LOOKS[a.wear.look][0]
  to.gazeY += LOOKS[a.wear.look][1]
  if (!a.still) {
    live(a)
    playGestures(a)
    stepHop(a)
  }
  to.armL += a.trail.lift + a.trail.side
  to.armR += a.trail.lift - a.trail.side
  to.earX += a.trail.earX
  to.earY += a.trail.earY
  for (const channel of CHANNELS) {
    to[channel] += a.lead[channel]
    now[channel] += a.push[channel]
  }
}

function settle(a: MascotActor) {
  for (const channel of CHANNELS) {
    const spring = a.springs[channel]
    if (a.still) {
      spring.x = a.to[channel]
      spring.v = 0
    } else stepSpring(spring, a.to[channel], SPRINGS[channel][0], SPRINGS[channel][1], a.dt)
    a.out[channel] = spring.x + a.now[channel]
  }
  if (a.still || a.dt === 0) return
  // 耳と腕を体と一緒に止めないのは、先に体が止まり、軽いところが遅れて揺れ戻るほうが、重さがあるように見えるため
  const { out, root } = a
  const vx = (out.x - root.x) / a.dt + a.carry.vx
  const vy = (out.y - root.y) / a.dt + a.carry.vy
  const spun = (out.rot - root.rot) / a.dt
  root.x = out.x
  root.y = out.y
  root.rot = out.rot
  a.trail.earX = clamp(-vx * 0.03 - spun * 0.04, -5, 5)
  a.trail.earY = clamp(-vy * 0.03, -5, 5)
  a.trail.lift = clamp(vy * 0.09, -22, 26)
  a.trail.side = clamp(vx * 0.05, -12, 12)
}

function draw(a: MascotActor) {
  const { out: o, parts } = a
  let slot = 0
  const put = (el: SVGElement | null | undefined, property: 'translate' | 'rotate' | 'scale', value: string) => {
    if (el && a.written[slot] !== value) {
      a.written[slot] = value
      el.style[property] = value
    }
    slot++
  }
  // 回す軸を transform-origin で切り替えないのは、つかまれて頭を軸に揺れる動きと、足もとを軸に傾く動きを、途中で跳ばさずにつなぐため
  const reach = o.pivot * PIVOT_REACH
  const all = radians(o.rot + o.spin)
  const spin = radians(o.spin)
  const x = o.x - reach * Math.sin(all) - (SPIN_CENTER - reach) * Math.sin(spin)
  const y = o.y + reach * Math.cos(all) + (SPIN_CENTER - reach) * Math.cos(spin) - SPIN_CENTER
  const size = 1 + o.grow
  put(parts.actor, 'translate', `${x.toFixed(2)}px ${y.toFixed(2)}px`)
  put(parts.actor, 'rotate', `${(o.rot + o.spin).toFixed(2)}deg`)
  put(parts.actor, 'scale', `${(size * (1 + o.squash * SQUASH_WIDTH)).toFixed(3)} ${(size * (1 - o.squash)).toFixed(3)}`)
  put(parts.armL, 'rotate', `${o.armL.toFixed(1)}deg`)
  put(parts.armR, 'rotate', `${(-o.armR).toFixed(1)}deg`)
  put(parts.legL, 'translate', `0 ${(-Math.max(0, o.legL)).toFixed(1)}px`)
  put(parts.legL, 'rotate', `${o.kickL.toFixed(1)}deg`)
  put(parts.legR, 'translate', `0 ${(-Math.max(0, o.legR)).toFixed(1)}px`)
  put(parts.legR, 'rotate', `${o.kickR.toFixed(1)}deg`)
  put(parts.footR, 'rotate', `${o.tap.toFixed(1)}deg`)
  put(parts.gaze, 'translate', `${clamp(o.gazeX, -6.5, 6.5).toFixed(2)}px ${clamp(o.gazeY, -6, 6).toFixed(2)}px`)
  put(parts.blink, 'scale', `1 ${(1 - 0.9 * clamp(o.lid, 0, 1)).toFixed(2)}`)
  put(parts.mouths, 'scale', `1 ${clamp(1 + o.mouth, 0.3, 1.3).toFixed(2)}`)
  put(parts.ear, 'translate', `${o.earX.toFixed(2)}px ${o.earY.toFixed(2)}px`)
  put(parts.book, 'rotate', `${o.book.toFixed(1)}deg`)
  // 腕と逆に回すのは、マグカップが腕の中に描いてあり、口へ運ぶ間もまっすぐ立てておくため
  put(parts.mug, 'rotate', `${(o.armR + o.mug).toFixed(1)}deg`)
  for (const cheek of parts.cheeks) put(cheek, 'scale', (1 + o.cheek).toFixed(3))
  drawWisps(a)
}

function advance(a: MascotActor, dt: number) {
  a.dt = dt
  a.t += dt
  if (a.dirty) readWear(a)
  compose(a)
  settle(a)
  draw(a)
}

// --- 役者の出入りと、毎フレームの進行
// マスコットごとに requestAnimationFrame を回さないのは、同じ画面のマスコットを同じ刻みで進めて、処理をここ 1 か所にまとめるため
const actors = new WeakMap<HTMLElement, MascotActor>()
const cast = new Set<MascotActor>()
let running = false
let lastFrame = 0

const wearWatcher = new MutationObserver((records) => {
  for (const record of records) {
    const a = actors.get(record.target as HTMLElement)
    if (!a) continue
    a.dirty = true
    if (a.still) advance(a, 0)
  }
})
// 見えていないマスコットの絵を書かないのは、閉じた AI のパネルや画面の外のマスコットのために、毎フレーム計算し続けることになるため
const sightWatcher = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const a = actors.get(entry.target as HTMLElement)
    if (a) a.visible = entry.isIntersecting
  }
})

function frame(now: number) {
  const dt = Math.min((now - lastFrame) / 1000, 0.05)
  lastFrame = now
  for (const a of cast) {
    if (!a.el.isConnected) {
      cast.delete(a)
      sightWatcher.unobserve(a.el)
      continue
    }
    a.brain?.(dt, now)
    if (a.visible) advance(a, dt)
  }
  if (cast.size > 0) requestAnimationFrame(frame)
  else running = false
}

function enlist(a: MascotActor) {
  if (a.still) return advance(a, 0)
  if (cast.has(a)) return
  cast.add(a)
  sightWatcher.observe(a.el)
  if (running) return
  running = true
  lastFrame = performance.now()
  requestAnimationFrame(frame)
}

/** マスコットの役者を返す。まだいなければ作って動かし始める */
export function mascotActor(el: HTMLElement): MascotActor {
  const known = actors.get(el)
  if (known) {
    enlist(known)
    return known
  }
  const a: MascotActor = {
    el,
    parts: findParts(el),
    seed: randomIn(0, 100),
    t: 0,
    dt: 0,
    pace: 1,
    vigor: 1,
    still: reducedMotion(),
    visible: true,
    dirty: true,
    wear: { mood: 'normal', pose: 'idle', motion: 'none', look: 'front', prop: 'none', pace: 'normal', steady: false },
    poseAt: 0,
    springs: Object.fromEntries(CHANNELS.map((channel) => [channel, { x: 0, v: 0 }])) as Record<Channel, Spring>,
    to: blankFrame(),
    now: blankFrame(),
    out: blankFrame(),
    lead: blankFrame(),
    push: blankFrame(),
    carry: { vx: 0, vy: 0 },
    gaze: null,
    busy: false,
    phases: {},
    hop: { y: 0, v: 0, phase: 'rest', at: 0, height: 0, readyAt: 0, rest: [0, 0] },
    gestures: [],
    life: {
      blinkAt: randomIn(0.8, 4),
      blinkFrom: -1,
      glanceAt: randomIn(1.2, 4),
      glanceUntil: 0,
      glanceX: 0,
      glanceY: 0,
      quirkAt: randomIn(3.5, 9),
      moodAt: randomIn(6, 14),
      moodBack: null,
    },
    voice: { to: 0, until: 0 },
    root: { x: 0, y: 0, rot: 0 },
    trail: { lift: 0, side: 0, earX: 0, earY: 0 },
    wisps: findWisps(el),
    written: [],
    brain: null,
  }
  actors.set(el, a)
  wearWatcher.observe(el, { attributes: true, attributeFilter: WEAR_ATTRIBUTES })
  enlist(a)
  return a
}

/** その場に小さく現れて、元の大きさまではずむ */
export function popMascot(a: MascotActor) {
  if (a.still) return
  a.springs.grow.x = -0.8
  a.springs.grow.v = 0
}
