/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import { reducedMotion } from './dom'
import { SQUASH_WIDTH, clamp, clearFrame, ease, mascotActor, stepSpring, wander, wave, type MascotActor } from './mascot-engine'

// --- マスコットの居場所の動き（歩く・跳ぶ・落ちる・つかまれる・押される）
// 行き先まで同じ速さで動かして着いた瞬間に止めないのは、重さのない物が滑っているように見えるため。
// 速さを持たせて加速と減速をさせ、その速さから体の傾き・歩幅・伸び縮みを決めて、エンジン（client/mascot-engine.ts）に渡す
const GRAVITY = 1500
const LANDING = 0.004
const BOUNCE_FROM = 520
const BOUNCE_KEPT = 0.28
const SIT_SINK = 23
const SIDE_REACH = 70
const PRESSED_SQUASH = -0.11
const SMOOTH_SHIFT = 12
const SPRINGY_SHIFT = 90

export type Box = { x: number; y: number; w: number; h: number }
export type Gait = { speed: number; accel: number }
type Drift = 'even' | 'early' | 'late'
type Flight = {
  fromX: number
  fromY: number
  toX: number
  toY: number
  t: number
  T: number
  lift: number
  drift: Drift
  spin: boolean
  bounce: boolean
  soft: boolean
}
type BodyMode = 'ground' | 'crouch' | 'air' | 'hover' | 'held'

export type MascotBody = {
  el: HTMLElement
  actor: MascotActor
  box: Box
  /** 絵の 1 単位が画面の何 px か */
  unit: number
  mode: BodyMode
  vx: number
  vy: number
  ax: number
  stride: number
  flight: Flight | null
  swing: { x: number; v: number }
  carriedAt: number
  sitting: boolean
  /** 壁に押されている側（-1 が左、1 が右） */
  pressed: -1 | 0 | 1
  /** 立ち止まっているあいだ見つめる先（絵の単位） */
  watch: { x: number; y: number } | null
}

export function createBody(el: HTMLElement, mascot: HTMLElement): MascotBody {
  const { width, height } = el.getBoundingClientRect()
  return {
    el,
    actor: mascotActor(mascot),
    box: { x: 0, y: 0, w: width, h: height },
    unit: width / 200,
    mode: 'ground',
    vx: 0,
    vy: 0,
    ax: 0,
    stride: 0,
    flight: null,
    swing: { x: 0, v: 0 },
    carriedAt: 0,
    sitting: false,
    pressed: 0,
    watch: null,
  }
}

// 位置を left / top ではなく translate で動かすのは、毎フレーム動かしてもレイアウトを計算し直させないため
function moveBody(b: MascotBody, x: number, y: number) {
  b.box.x = x
  b.box.y = y
  b.el.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`
}

/** その場所へ置く。勢いは消す */
export function placeBody(b: MascotBody, x: number, y: number) {
  moveBody(b, x, y)
  b.vx = 0
  b.vy = 0
  b.ax = 0
  b.flight = null
  if (b.mode !== 'held') b.mode = 'ground'
}

// 置き直すだけにしないのは、窓を一気に縮めたときに、瞬間移動したように見えるため。絵だけを元の場所に残して、ばねで追いつかせる
// 少しずつ動いた分まで残さないのは、押してくる壁に絵が遅れて、壁にめり込んで見えるため
/** その場所へ移す。一度に大きく動いた分だけ、絵はばねで追いつく */
export function shiftBody(b: MascotBody, x: number, y: number) {
  const dx = x - b.box.x
  const dy = y - b.box.y
  const distance = Math.hypot(dx, dy)
  moveBody(b, x, y)
  if (b.actor.still || distance <= SMOOTH_SHIFT || distance > SPRINGY_SHIFT) return
  const kept = (distance - SMOOTH_SHIFT) / distance / b.unit
  // 残す分に上限を置くのは、続けて置き直されると遅れが積もって、絵が居場所から大きく離れるため
  const reach = SPRINGY_SHIFT / b.unit
  const { x: sx, y: sy } = b.actor.springs
  sx.x = clamp(sx.x - dx * kept, -reach, reach)
  sy.x = clamp(sy.x - dy * kept, -reach, reach)
}

const approach = (v: number, to: number, step: number) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step))
const cruiseOf = (b: MascotBody, gait: Gait) => gait.speed * (1 + 0.1 * wander(b.actor.t * 0.8, b.actor.seed + 11))
const strideOf = (speed: number) => 40 + 0.22 * speed

/** 地面の上を x へ歩く。canStand が偽を返す場所へは進まず 'blocked' を返す */
export function walkBody(b: MascotBody, x: number, gait: Gait, dt: number, canStand: (x: number) => boolean) {
  const distance = x - b.box.x
  const direction = Math.sign(distance)
  b.mode = 'ground'
  if (Math.abs(distance) < 1 && Math.abs(b.vx) < 14) {
    placeBody(b, x, b.box.y)
    return 'arrived'
  }
  // 止まる手前から速さを落とすのは、着いた瞬間に止めると、壁に当たったように見えるため
  const wanted = direction * Math.min(cruiseOf(b, gait), Math.sqrt(2 * gait.accel * Math.abs(distance)) + 6)
  const v = approach(b.vx, wanted, gait.accel * 1.3 * dt)
  const next = b.box.x + v * dt
  if ((x - next) * direction < 0) {
    placeBody(b, x, b.box.y)
    return 'arrived'
  }
  if (!canStand(next)) return 'blocked'
  b.ax = dt > 0 ? (v - b.vx) / dt : 0
  b.vx = v
  b.vy = 0
  b.stride += Math.abs(next - b.box.x) / strideOf(Math.abs(v))
  moveBody(b, next, b.box.y)
  return 'moving'
}

/** 足場のない空きを (x, y) へ歩く */
export function roamBody(b: MascotBody, x: number, y: number, gait: Gait, dt: number) {
  const dx = x - b.box.x
  const dy = y - b.box.y
  const distance = Math.hypot(dx, dy)
  b.mode = 'ground'
  if (distance < 1.5 && Math.hypot(b.vx, b.vy) < 16) {
    placeBody(b, x, y)
    return 'arrived'
  }
  // 行き先へまっすぐ向けずに速さを少しずつ変えるのは、向きを変えるたびに折れ線で動いて見えるため
  const wanted = Math.min(cruiseOf(b, gait), Math.sqrt(2 * gait.accel * distance) + 6)
  const ex = (dx / distance) * wanted - b.vx
  const ey = (dy / distance) * wanted - b.vy
  const error = Math.hypot(ex, ey)
  const step = Math.min(error, gait.accel * 1.3 * dt)
  const vx = error > 0 ? b.vx + (ex / error) * step : b.vx
  const vy = error > 0 ? b.vy + (ey / error) * step : b.vy
  b.ax = dt > 0 ? (vx - b.vx) / dt : 0
  b.vx = vx
  b.vy = vy
  b.stride += (Math.hypot(vx, vy) * dt) / strideOf(Math.hypot(vx, vy))
  moveBody(b, b.box.x + vx * dt, b.box.y + vy * dt)
  return 'moving'
}

/** 歩くのをやめる。勢いが残っていれば、少し進んでから止まる */
export function restBody(b: MascotBody, dt: number, canStand: (x: number, y: number) => boolean) {
  if (b.mode !== 'ground' || (b.vx === 0 && b.vy === 0)) return
  const speed = Math.hypot(b.vx, b.vy)
  const kept = Math.max(0, speed - 520 * dt) / speed
  const vx = b.vx * kept
  const vy = b.vy * kept
  const x = b.box.x + vx * dt
  const y = b.box.y + vy * dt
  b.ax = dt > 0 ? (vx - b.vx) / dt : 0
  b.vx = vx
  b.vy = vy
  if (!canStand(x, y)) {
    b.vx = 0
    b.vy = 0
    return
  }
  b.stride += (speed * kept * dt) / strideOf(speed)
  moveBody(b, x, y)
}

/** 壁に当たって跳ね返る */
export function bumpBody(b: MascotBody) {
  const hit = b.vx
  b.vx = -hit * 0.3
  b.ax = 0
  b.actor.springs.squash.v -= Math.abs(hit) * 0.012
  b.actor.springs.rot.v -= hit * 0.35
}

/** 跳ぶ前に身をかがめる */
export function crouchBody(b: MascotBody) {
  b.mode = 'crouch'
  b.vx = 0
  b.vy = 0
}

/** 宙に止まる */
export function hoverBody(b: MascotBody) {
  b.mode = 'hover'
  b.vx = 0
  b.vy = 0
}

const DRIFTS: Record<Drift, (u: number) => number> = {
  even: (u) => u,
  early: (u) => 1 - (1 - Math.min(1, u / 0.3)) ** 2,
  late: (u) => (1 - Math.min(1, (1 - u) / 0.3)) ** 2,
}

export type Launch = { rise?: number; drift?: Drift; spin?: boolean; bounce?: boolean; soft?: boolean }

// 着くまでの時間を先に決めないのは、跳ぶ高さによって落ちる速さが変わり、跳ぶたびに重さが違って見えるため。高さから時間を決める
/** to へ跳ぶ（下なら落ちる）。rise は、高いほうの場所からさらに上がる高さ。かかるミリ秒を返す */
export function launchBody(
  b: MascotBody,
  to: { x: number; y: number },
  { rise = 0, drift = 'even', spin = false, bounce = false, soft = false }: Launch = {},
) {
  const apex = Math.min(b.box.y, to.y) - rise
  const up = Math.sqrt((2 * (b.box.y - apex)) / GRAVITY)
  const down = Math.sqrt((2 * (to.y - apex)) / GRAVITY)
  if (b.mode === 'held') {
    b.actor.springs.rot.x += b.swing.x
    b.actor.springs.rot.v += b.swing.v
    b.swing.x = 0
    b.swing.v = 0
  }
  b.mode = 'air'
  b.flight = { fromX: b.box.x, fromY: b.box.y, toX: to.x, toY: to.y, t: 0, T: up + down, lift: -GRAVITY * up, drift, spin, bounce, soft }
  return (up + down) * 1000
}

/** 宙を進める。着いたら true を返す */
export function flyBody(b: MascotBody, dt: number) {
  const f = b.flight
  if (!f) return true
  f.t = Math.min(f.T, f.t + dt)
  if (f.t < f.T) {
    const x = f.fromX + (f.toX - f.fromX) * DRIFTS[f.drift](f.t / f.T)
    b.vx = dt > 0 ? (x - b.box.x) / dt : 0
    b.vy = f.lift + GRAVITY * f.t
    moveBody(b, x, f.fromY + f.lift * f.t + (GRAVITY * f.t * f.t) / 2)
    return false
  }
  const impact = f.lift + GRAVITY * f.T
  placeBody(b, f.toX, f.toY)
  if (f.soft) return true
  b.actor.springs.squash.v += impact * LANDING
  // 落とされたときだけ弾ませるのは、自分で跳んだときは足で受け止めるほうが自然なため
  if (!f.bounce || impact < BOUNCE_FROM) return true
  launchBody(b, { x: f.toX, y: f.toY }, { rise: (impact * BOUNCE_KEPT) ** 2 / (2 * GRAVITY) })
  return false
}

/** つかまれて (x, y) へ運ばれる */
export function carryBody(b: MascotBody, x: number, y: number, now: number) {
  const dt = (now - b.carriedAt) / 1000
  if (b.mode === 'held' && dt > 0.001 && dt < 0.2) {
    b.vx += ((x - b.box.x) / dt - b.vx) * 0.5
    b.vy += ((y - b.box.y) / dt - b.vy) * 0.5
  }
  b.carriedAt = now
  b.flight = null
  b.mode = 'held'
  moveBody(b, x, y)
}

/** いまの動きに合わせた体の姿勢を、エンジンに渡す。毎フレーム呼ぶ */
export function poseBody(b: MascotBody, dt: number) {
  const a = b.actor
  const { lead, push } = a
  const t = a.t
  clearFrame(lead)
  clearFrame(push)
  a.carry.vx = b.vx / b.unit
  a.carry.vy = b.vy / b.unit
  a.gaze = b.watch
  a.busy = true
  switch (b.mode) {
    case 'ground': {
      const speed = Math.hypot(b.vx, b.vy)
      const going = clamp(speed / 30, 0, 1)
      const p = b.stride
      const lift = (7 + speed * 0.025) * going
      // 足を上げるだけで前後に振らないのは、正面向きの絵で足を回すと開脚して見えるため
      lead.legL = lift * Math.max(0, wave(p))
      lead.legR = lift * Math.max(0, wave(p + 0.5))
      lead.y = going * (-0.5 - 1.5 * Math.cos(4 * Math.PI * p))
      lead.rot = 5 * Math.tanh(b.vx / 70) + clamp(b.ax * 0.012, -5, 5) + 3.5 * going * wave(p)
      lead.armL = 9 * going * wave(p + 0.5)
      lead.armR = 9 * going * wave(p)
      if (going > 0.2) a.gaze = { x: 4 * Math.tanh(b.vx / 40), y: 3 * Math.tanh(b.vy / 40) }
      if (b.sitting) lead.y += SIT_SINK
      if (b.pressed !== 0) {
        // 壁の側へ寄せるのは、細くなった分だけ壁から離れると、押されているように見えないため
        lead.squash = PRESSED_SQUASH
        lead.rot = b.pressed * 6
        lead.x = b.pressed * -PRESSED_SQUASH * SQUASH_WIDTH * SIDE_REACH
      }
      a.busy = going > 0.1 || b.sitting || b.pressed !== 0
      break
    }
    case 'crouch':
      lead.squash = 0.13
      lead.y = 1
      lead.armL = -16
      lead.armR = -16
      break
    case 'air': {
      const f = b.flight
      const speed = Math.hypot(b.vx, b.vy)
      lead.squash = -clamp(speed / 6000, 0, 0.1)
      lead.rot = clamp(b.vx * 0.03, -14, 14)
      lead.armL = 72 + clamp(b.vy * 0.07, -45, 45)
      lead.armR = lead.armL
      lead.legL = 4
      lead.legR = 6
      lead.kickL = clamp(-b.vx * 0.04, -16, 16)
      lead.kickR = lead.kickL
      a.gaze = { x: 4 * Math.tanh(b.vx / 80), y: 4 * Math.tanh(b.vy / 200) }
      if (f?.spin) push.spin = 360 * ease(f.t / f.T) * Math.sign(f.toX - f.fromX || 1)
      break
    }
    case 'hover':
      lead.y = 3 * wave(t * 0.9)
      lead.kickL = 9 * wave(t * 2.3)
      lead.kickR = -9 * wave(t * 2.3 + 0.1)
      break
    case 'held': {
      // 体を止めたまま運ばないのは、つままれているのに体が揺れないと、絵を貼り付けて動かしているように見えるため
      stepSpring(b.swing, clamp(-b.vx * 0.06, -38, 38), 9, 0.22, dt)
      const calm = Math.exp(-dt * 8)
      b.vx *= calm
      b.vy *= calm
      push.rot = b.swing.x
      lead.pivot = 1
      lead.squash = -0.05 - clamp(Math.abs(b.vy) / 4000, 0, 0.06)
      lead.kickL = b.swing.x * 0.5 + 7 * wave(t * 1.3)
      lead.kickR = b.swing.x * 0.5 - 7 * wave(t * 1.3 + 0.2)
      a.gaze = null
      break
    }
  }
}

// --- 離れた場所から飛んでくる（AI のパネルのマスコット）
// 位置を変える要素そのものではなく見た目だけを動かすのは、ヘッダーとチャットの始まりの画面の並びを、飛んでいるあいだも崩さないため
/** el がいまの場所へ、from の位置と大きさから弧を描いて飛んでくる */
export function flyMascot(el: HTMLElement, from: DOMRect, seconds = 0.75) {
  const mascot = el.matches('[data-mascot]') ? el : el.querySelector<HTMLElement>('[data-mascot]')
  const end = el.getBoundingClientRect()
  if (!mascot || reducedMotion() || !from.width || !end.width) return
  const a = mascotActor(mascot)
  const dx = from.left - end.left
  const dy = from.top - end.top
  const scale = from.width / end.width
  const lift = Math.min(60, Math.abs(dy) / 3 + 20)
  const unit = mascot.getBoundingClientRect().width / 200
  let t = 0
  let was = { x: dx, y: dy }
  el.style.transformOrigin = '0 0'
  a.brain = (dt) => {
    t += dt
    const u = Math.min(1, t / seconds)
    const along = ease(u)
    const x = dx * (1 - along)
    const y = dy * (1 - along) - lift * 4 * u * (1 - u)
    el.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`
    el.style.scale = (scale + (1 - scale) * along).toFixed(3)
    clearFrame(a.lead)
    a.carry.vx = dt > 0 ? (x - was.x) / dt / unit : 0
    a.carry.vy = dt > 0 ? (y - was.y) / dt / unit : 0
    a.lead.squash = -0.1 * Math.sin(Math.PI * u)
    a.lead.rot = clamp(a.carry.vx * 0.012, -12, 12)
    was = { x, y }
    if (u < 1) return
    clearFrame(a.lead)
    el.style.translate = ''
    el.style.scale = ''
    el.style.transformOrigin = ''
    a.carry.vx = 0
    a.carry.vy = 0
    a.springs.squash.v += 2.6
    a.brain = null
  }
}
