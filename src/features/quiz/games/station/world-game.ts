/// <reference lib="dom" />

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  FogExp2,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  PointLight,
  Points,
  PointsMaterial,
  Scene,
  SpotLight,
  Vector3,
  type Material,
  type WebGLRenderer,
} from 'three'
import { $$, flushStyle } from '../../../../client/dom'
import { PLAY_EMOTES } from '../../play'
import { playLinks } from '../../play-link'
import { createCrew } from './world-crew'
import { BODY, FLOAT, HALL, HOP, STEP_UP, ceilingOf, createLayout, inside, worldOf, yawOf, type Spot } from './world-layout'
import { SOUND_LABELS, createSound, type SoundName } from './world-sound'
import {
  createEnvironment,
  createHall,
  createKit,
  createOutside,
  createSectors,
  displayMaterial,
  drawDesk,
  drawScreen,
  drawSign,
  screenSheet,
  slideDoors,
  standBefore,
  type Hall,
  type Lamp,
  type LockState,
  type Sector,
  type Solid,
} from './world-station'
import { glow } from './world-textures'

export type View = {
  scene: Scene
  camera: PerspectiveCamera
  update: (time: number, dt: number) => void
  /** 枠の縦横比が変わったときに、カメラを決め直す */
  frame: (aspect: number) => void
  /** 画面を押したとき。touch は、指で押したか */
  tap?: (touch: boolean) => void
  /** マウスや指を動かして、視点を回したとき（動かした量は px） */
  look?: (dx: number, dy: number) => void
  /** キーを押した・離したとき。操作に使うキーなら true を返す */
  key?: (code: string, down: boolean, repeat: boolean) => boolean
  /** キャンバスからフォーカスが外れたとき */
  release?: () => void
  stop: () => void
}

export const coarse = matchMedia('(hover: none), (pointer: coarse)')

/** 目の高さ・歩く速さ・走る速さ（m、m/秒） */
const EYE = 1.62
const WALK = 3.4
const RUN = 5.6
const TURN = 2
const LOOK = 0.0022
/** 端末に手が届く距離と、端末の画面の前に立つときの距離 */
const REACH = 2.5
const STAND = 1.02
/** 端末の画面に問題を映すとき、寄った画面が枠の縦か横をどれだけ埋めるか */
const FILL = 0.8
/** これより横長の枠でだけ、問題を端末の画面に映す。縦長の枠では、画面に寄っても文字が小さすぎて読めないため */
const WIDE = 1.15
/** 問題を映しはじめる距離と、くっきり映しきる距離（m） */
const SHOW_FAR = 2.4
const SHOW_NEAR = 1.2
/** 扉が開ききるまでの時間と、まちがえたときに画面を赤くしておく時間（秒） */
const OPENING = 2.2
/** 正解したあと、開いていく扉を見るために立つ場所（ゲートの手前へ何 m か） */
const WATCH = 4.6
const DENIED = 1.8
/** 扉が開くのを見せるために下がらせるのは、ゲートの正面からこの距離（m）までにいるときだけ */
const WATCH_NEAR = 7
const DUST = 150
/** 実際に光らせる天井の明かりの数と、点けたり消したりするのにかける速さ（1 秒あたり） */
const LAMP_POOL = 8
const LAMP_FADE = 3
/** 端末まで自動で歩く速さ（m/秒）と、道すじの点に着いたとみなす距離（m） */
const GLIDE = 9
const ARRIVE = 0.45
/** 自分のいる場所を、ほかの人に知らせる間隔（秒）。動いていないときは、この何回かに 1 回だけ知らせる */
const TELL = 0.1
/** ジャンプを押してから、足が着くまで待つ時間（秒）と、着地でひざを曲げる深さ（m。落ちてきた速さ 1 m/s あたり） */
const HOP_WAIT = 0.14
const HOP_DIP = 0.02
/** 着地で目が沈む深さの上限（m）と、跳んだときに頭の上に残すすき間（m） */
const DIP_MAX = 0.3
const HEADROOM = 0.2
/** 台（2 階の床と階段）の横の面から、体の真ん中を離しておく距離。体の半径（BODY）より小さくするのは、階段で 2 つ先の段にぶつかって上がれなくなるため */
const DECK_PAD = 0.12
/** クリスタルに手が届く距離（m）と、区画ごとに振る番号の幅 */
const GEM_REACH = 0.75
const GEM_SLOTS = 8
/** マウスの固定を頼み直してから、だめだったとみなすまでの時間（ミリ秒） */
const REGRAB_WAIT = 400
/** 足音を鳴らす歩幅（stride の進み） */
const STEP_EVERY = Math.PI / 2
const TELL_STILL = 10
/** 地図に入れる範囲（m）と、描き直す間隔（フレーム） */
const MAP_SPAN = 64
const MAP_EVERY = 4

const MOVES: Partial<Record<string, [forward: number, strafe: number]>> = {
  KeyW: [1, 0],
  KeyS: [-1, 0],
  KeyA: [0, -1],
  KeyD: [0, 1],
  ArrowUp: [1, 0],
  ArrowDown: [-1, 0],
}
const TURNS: Partial<Record<string, number>> = { ArrowLeft: 1, ArrowRight: -1 }
const EMOTE_KEYS: Partial<Record<string, number>> = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 }

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
/** 端末の画面の四隅（左上・右上・右下・左下）。1 は右・下 */
const CORNERS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
] as const
const corner = new Vector3()
const quad: [number, number][] = CORNERS.map(() => [0, 0])
const boxOf = (mesh: Mesh) => {
  mesh.geometry.boundingBox ?? mesh.geometry.computeBoundingBox()
  return mesh.geometry.boundingBox!
}

/** 幅 w・高さ h の長方形を、四隅が quad（左上・右上・右下・左下）に来るように映す CSS の変形 */
function projection(w: number, h: number, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]: [number, number][]) {
  const dx1 = x1 - x2
  const dx2 = x3 - x2
  const dy1 = y1 - y2
  const dy2 = y3 - y2
  const sx = x0 - x1 + x2 - x3
  const sy = y0 - y1 + y2 - y3
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9
  const g = (sx * dy2 - dx2 * sy) / det
  const k = (dx1 * sy - sx * dy1) / det
  const a = (x1 - x0 + g * x1) / w
  const b = (x3 - x0 + k * x3) / h
  const d = (y1 - y0 + g * y1) / w
  const e = (y3 - y0 + k * y3) / h
  return `matrix3d(${[a, d, 0, g / w, b, e, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1].join(',')})`
}
const ease = (dt: number, speed: number) => 1 - Math.exp(-dt * speed)
const smooth = (t: number) => t * t * (3 - 2 * t)
const turnTo = (from: number, to: number, amount: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * amount

/** 小テストごとに決まる数（間取りの種）。同じ小テストを開いた人どうしで、同じ間取りにするために使う */
function seedOf(text: string) {
  let hash = 2_166_136_261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16_777_619)
  return hash >>> 0
}

type Gate = {
  passed: boolean
  /** 扉の開き具合（0〜1） */
  open: number
  /** まちがえたあと、画面を赤くしておく残り時間（秒） */
  denied: number
  /** 区画の形。近くにいる間だけ持つ */
  sector: Sector | null
  /** 端末の画面と扉の上の表示。近くにいる間だけ持つ */
  display: { paper: CanvasRenderingContext2D; screen: MeshStandardMaterial; sign: MeshStandardMaterial; shown: LockState } | null
}

/**
 * 解答の 3D のゲーム。宇宙ステーションの通路と部屋を歩き、ゲートごとの端末で問題に答えてロックを外しながら、いちばん奥のメインコアをめざす。
 * 間取りは world-layout.ts が小テストごとに決める。マルチプレイ（play-client.ts）では、全員が同じ間取りを歩き、ゲートは全員に同時に開く。
 * 問題に答える欄は、サーバーが描いた解答の欄（.qg-panel）を、端末の画面として重ねて使う。
 * 3D の中に答える仕掛けを作り直さないのは、出題の形式が 7 種類あり、日本語の入力や読み上げまで、解答の欄と同じにそろえるため
 */
export function buildGame(host: HTMLElement, renderer: WebGLRenderer, lite: boolean): View | null {
  const game = host.closest<HTMLElement>('[data-quiz-game]')
  const board = game?.querySelector<HTMLElement>('.qg-panel')
  if (!game || !board) return null
  // 型を付けて置き直すのは、下の関数の中では「null ではない」という絞り込みが効かないため
  const root: HTMLElement = game
  const panel: HTMLElement = board
  const stages = $$<HTMLElement>('[data-qg-stage]', panel)
  const questions = stages.filter((stage) => stage.dataset.quizQ)
  const count = questions.length
  if (!count) return null

  const kit = createKit()
  const environment = createEnvironment(renderer)
  const scene = new Scene()
  scene.background = new Color(0x04070a)
  scene.fog = new FogExp2(0x070b10, 0.04)
  scene.environment = environment.texture
  scene.environmentIntensity = 0.55
  const camera = new PerspectiveCamera(64, 2, 0.06, 1400)
  camera.rotation.order = 'YXZ'

  const layout = createLayout(count, seedOf(root.dataset.qgCheck ?? ''))
  const sectors = createSectors(kit)
  const outside = createOutside(kit)
  scene.add(outside.group)
  const crew = createCrew(scene, lite)
  let hall: Hall | null = null
  let hallSolids: Solid[] = []
  const hallLamps: Lamp[] = [-3.4, -HALL.depth + 3].map((z) => ({
    ...worldOf(layout.hall, 0, z),
    y: HALL.height - 1.2,
    power: 34,
    reach: 24,
  }))
  let desk: { paper: CanvasRenderingContext2D; material: MeshStandardMaterial; opened: number } | null = null
  const gates: Gate[] = questions.map(() => ({ passed: false, open: 0, denied: 0, sector: null, display: null }))

  // 明かり。数を増やしたり減らしたりしないのは、three.js が明かりの数ごとに描画のプログラムを作り直し、そのたびに画面が止まるため。
  // 天井の明かりは決まった数だけ持ち、近くの照明へ移して使い回す
  scene.add(new HemisphereLight(0xa9bccd, 0x1a1512, 0.32))
  const lamps = Array.from({ length: LAMP_POOL }, () => {
    const light = new PointLight(0xfff0dc, 0, 15, 1.8)
    scene.add(light)
    return { light, lamp: null as Lamp | null, level: 0 }
  })
  const gateLight = new PointLight(0xff2a1c, 0, 9, 1.8)
  const coreLight = new PointLight(0xff8a3c, 0, 22, 1.6)
  const spot = new SpotLight(0xfff3e2, 0, 15, 0.95, 0.7, 1.6)
  spot.castShadow = !lite
  spot.shadow.mapSize.set(1024, 1024)
  spot.shadow.bias = -0.0005
  spot.shadow.normalBias = 0.03
  scene.add(gateLight, coreLight, spot, spot.target)
  const RED = new Color(0xff2a1c)
  const GREEN = new Color(0x38ff7a)

  // 空気中のほこり。明かりの下を通ると光って、空間の奥行きが分かる
  const dustAt = new Float32Array(DUST * 3)
  const dustSeed = Float32Array.from({ length: DUST * 3 }, Math.random)
  const dustGeometry = new BufferGeometry()
  dustGeometry.setAttribute('position', new BufferAttribute(dustAt, 3))
  const dustMap = glow()
  const dust = new Points(
    dustGeometry,
    new PointsMaterial({ map: dustMap, size: 0.03, transparent: true, opacity: 0.5, depthWrite: false, blending: AdditiveBlending }),
  )
  dust.frustumCulled = false
  scene.add(dust)

  // 集めるもの（クリスタル）。数が少ないので、1 つずつ別の Mesh にする
  const gemGeometry = new OctahedronGeometry(0.2)
  const gemMaterial = new MeshStandardMaterial({
    color: 0x9ff3ff,
    emissive: 0x35d6ff,
    emissiveIntensity: 2.4,
    roughness: 0.2,
    metalness: 0.1,
  })
  const gems = layout.stages.flatMap((stage, n) =>
    stage.gems.slice(0, GEM_SLOTS).map((gem, i) => {
      const mesh = new Mesh(gemGeometry, gemMaterial)
      mesh.scale.set(1, 1.5, 1)
      mesh.visible = false
      scene.add(mesh)
      return { id: n * GEM_SLOTS + i, stage: n, gem, mesh }
    }),
  )
  const sound = createSound()

  // ---------------------------------------------------------------- 状態

  let playing = false
  let paused = false
  let open = false
  let explaining = false
  /** 自分でマウスを放したとき（端末を開いたときなど）に、止まったことにしないための印 */
  let quiet = false
  /** マウスの固定を頼んで、答えを待っている間 */
  let asking = false
  /** 端末を閉じる・メニューを閉じるのに使った Esc を、まだ押している間 */
  let escaping = false
  /** 解説を閉じたあとに、マウスを固定し直すか */
  let relock = false
  let regrab = 0
  let dirty = true
  /** 端末を開いているゲート（count ならメインコアの制御盤） */
  let shown = -1
  /** 問題を、画面の真ん中に重ねず、3D の端末の画面に映すか（横長の枠のとき） */
  let onScreen = false
  /** 正解したあと、解説を読み終えるまで開いておく端末（ゲートの番号） */
  let hold = -1
  /** 端末の前へ自動で歩いていく先。route は、そこまでにたどる道すじ */
  let glide: { eye: Vector3; yaw: number; pitch: number; route: Spot[] } | null = null
  /** 開いている端末の画面 */
  let facing: Mesh | null = null
  /** 正解したあと、開いていく扉を見せるために立たせる場所。自分で動かすか、扉が開ききったら、やめる */
  let watch: { gate: Gate; at: Spot; yaw: number } | null = null
  let flash: { text: string; left: number } | null = null
  let yaw = 0
  let pitch = 0
  let eye = EYE
  let stride = 0
  let pace = 0
  /** 床から浮いている高さと、上がる速さ */
  let lift = 0
  let rise = 0
  /** ジャンプを押してからの残り時間。着地の少し前に押しても跳べるように、すぐには捨てない */
  let wish = 0
  /** ジャンプした回数（ほかの人に知らせる） */
  let hops = 0
  /** 足の下の台の高さ（床は 0）と、足が着いているか。lift は、床から足までの高さ */
  let ground = 0
  let footed = true
  let paces = 0
  /** 見つけたクリスタル（gems の id） */
  const found = new Set<number>()
  /** リアクションを送った回数と、最後に送った種類（ほかの人に知らせる） */
  let emotes = 0
  let emoteKind = 0
  let usable = -1
  /** 手が届く端末の画面 */
  let near: Mesh | null = null
  /** いまいる区画。count は、メインコアの部屋 */
  let at = 0
  /** これまでに見えた、いちばん奥の区画（地図に描く範囲） */
  let reached = 0
  // マルチプレイ（play-client.ts が、進み具合を data-qg-phase と data-qg-n に書く）
  const multi = root.hasAttribute('data-qg-multi')
  const leading = root.hasAttribute('data-qg-host')
  let phase = 'lobby'
  let turn = -1
  let told = 0
  let still = 0
  const last = { x: 0, z: 0, yaw: 0, busy: false, hops: 0, floor: 0, found: 0, emote: 0 }
  const pos = new Vector3()
  const speed = { x: 0, z: 0 }
  const keys = new Set<string>()
  const stick = { x: 0, z: 0 }

  const quest = host.querySelector<HTMLElement>('[data-qg-quest]')
  const act = host.querySelector<HTMLElement>('[data-qg-act]')
  const actText = host.querySelector<HTMLElement>('[data-qg-act-label]')
  const openedLabels = $$<HTMLElement>('[data-qg-opened]', root)
  const useButton = host.querySelector<HTMLButtonElement>('[data-qg-use]')
  const knob = host.querySelector<HTMLElement>('.qg-stick-knob')
  const title = panel.querySelector<HTMLElement>('[data-qg-title]')
  const message = panel.querySelector<HTMLElement>('[data-qg-msg]')
  const canvas = () => host.querySelector<HTMLElement>('.qg-world-canvas')
  const locked = () => !!document.pointerLockElement && document.pointerLockElement === canvas()
  const announce = (text: string) => (flash = { text, left: 3.2 })
  const chart = host.querySelector<HTMLCanvasElement>('[data-qg-map]')
  const gemBox = host.querySelector<HTMLElement>('[data-qg-gems]')
  const gemCount = host.querySelector<HTMLElement>('[data-qg-gem-count]')
  const gemTotal = host.querySelector<HTMLElement>('[data-qg-gem-total]')
  if (gemBox) gemBox.hidden = gems.length === 0
  if (gemTotal) gemTotal.textContent = String(gems.length)
  const soundLabels = $$<HTMLElement>('[data-qg-sound-label]', host)
  const showSound = () => soundLabels.forEach((label) => (label.textContent = SOUND_LABELS[sound.level()]))
  showSound()
  /** いま、n 番目のゲートの問題に答えられるか。マルチプレイでは、進行役がその問題を始めている間だけ */
  const ready = (n: number) => !multi || (n < count && phase === 'question' && turn === n)
  const waiting = () => (phase === 'lobby' ? 'スタートを待っています' : '次の問題を待っています')
  const hint = (n: number) => (!ready(n) ? waiting() : coarse.matches ? 'タップして こたえる' : 'E キー か クリックで こたえる')

  /** まだロックを外していない、いちばん手前のゲート。すべて外していれば count（メインコアの制御盤） */
  const live = () => {
    const first = gates.findIndex((gate) => !gate.passed)
    return first < 0 ? count : first
  }

  /** いまいる区画を、歩ける範囲から決め直す。ゲートの開口の中にいる間は、変えない */
  function locate() {
    for (const n of [at, at + 1, at - 1, at + 2, at - 2]) {
      if (n === count ? inside(layout.hallWalk, pos.x, pos.z) : layout.stages[n]?.walk.some((rect) => inside(rect, pos.x, pos.z))) {
        at = n
        return
      }
    }
  }

  // ---------------------------------------------------------------- 区画を出す・しまう

  function wake(n: number) {
    const gate = gates[n]
    if (!gate.sector) {
      gate.sector = sectors.create(layout.stages[n])
      scene.add(gate.sector.group)
      slideDoors(gate.sector, smooth(gate.open))
      for (const mesh of gate.sector.status) mesh.material = gate.passed ? kit.green : kit.red
    }
    if (!gate.display) {
      const paper = screenSheet()
      const screen = displayMaterial(paper)
      const sign = displayMaterial(drawSign(`GATE ${String(n + 1).padStart(2, '0')}`), 2.6)
      gate.display = { paper, screen, sign, shown: 'locked' }
      for (const mesh of gate.sector.screens) if (mesh !== dimmed?.mesh) mesh.material = screen
      if (dimmed && gate.sector.screens.includes(dimmed.mesh)) dimmed.material = screen
      gate.sector.sign.material = sign
      paint(n, true)
    }
    gate.sector.group.visible = true
    reached = Math.max(reached, n)
  }

  function sleep(n: number) {
    const gate = gates[n]
    if (gate.sector) gate.sector.group.visible = false
    if (!gate.display || !gate.sector) return
    // 画面の絵は 1 枚ずつ大きいので、離れた区画の分は手放す。50 問の小テストで、50 枚を持ち続けないようにするため
    for (const mesh of gate.sector.screens) mesh.material = sectors.blank
    if (dimmed && gate.sector.screens.includes(dimmed.mesh)) dimmed.material = sectors.blank
    gate.sector.sign.material = sectors.blank
    for (const material of [gate.display.screen, gate.display.sign]) {
      material.emissiveMap?.dispose()
      material.dispose()
    }
    gate.display = null
  }

  /** 遠く離れた区画の形を手放す。形は区画ごとに作るので、通りすぎた区画を持ち続けると、長い小テストでメモリが足りなくなるため */
  function drop(n: number) {
    const gate = gates[n]
    if (!gate.sector) return
    sleep(n)
    if (dimmed && gate.sector.screens.includes(dimmed.mesh)) dimmed = null
    scene.remove(gate.sector.group)
    gate.sector.dispose()
    gate.sector = null
  }

  function paint(n: number, force = false) {
    const gate = gates[n]
    const stage = questions[n]
    const state: LockState = gate.passed ? 'open' : gate.denied > 0 ? 'denied' : 'locked'
    if (!gate.display || (!force && gate.display.shown === state)) return
    gate.display.shown = state
    drawScreen(gate.display.paper, {
      no: n + 1,
      kind: stage.querySelector('.quiz-q-kind')?.textContent ?? '',
      prompt: stage.querySelector('.quiz-prompt')?.textContent ?? '',
      state,
      hint: hint(n),
    })
    if (gate.display.screen.emissiveMap) gate.display.screen.emissiveMap.needsUpdate = true
  }

  function wakeHall() {
    if (!hall) {
      hall = createHall(kit, false)
      hall.group.position.set(layout.hall.x, 0, layout.hall.z)
      hall.group.rotation.y = yawOf(layout.hall.q)
      scene.add(hall.group)
      hallSolids = hall.solids.map((solid) => ({ ...worldOf(layout.hall, solid.x, solid.z), r: solid.r }))
    }
    hall.group.visible = true
    reached = count
    const opened = gates.filter((gate) => gate.passed).length
    if (!hall.screen || desk?.opened === opened) return
    const paper = desk?.paper ?? screenSheet()
    const note = opened < count ? 'すべてのゲートを解除しよう' : multi ? '結果が出るのを待っています' : hint(count)
    drawDesk(paper, { opened, count, hint: note })
    if (desk) {
      desk.opened = opened
      if (desk.material.emissiveMap) desk.material.emissiveMap.needsUpdate = true
    } else {
      desk = { paper, material: displayMaterial(paper), opened }
      hall.screen.material = desk.material
    }
  }

  // ---------------------------------------------------------------- 画面に重ねる部品とのやりとり

  /** マウスを画面に閉じ込めて、動かした分だけ視点を回せるようにする。使えない端末（タッチなど）では、画面をなぞって回す */
  const grab = (closing = false) => {
    // タッチ端末でも固定できるブラウザがあるが、固定すると、タップした場所ではなく画面の真ん中を押したことになってしまう
    if (coarse.matches) return
    // 解説を出している間は、解説の「つづける」を押すまで固定しない
    if (!closing && root.hasAttribute('data-qg-explaining')) return
    // 頼んでいる最中に重ねて頼まない。重ねると、先の頼みが取り消されて、固定が外れたことになり、止まった画面が出るため
    if (locked() || asking) return
    // Esc を離すまで固定しない。ブラウザは、固定している間の Esc を、離したときにも「固定を外す」に使うので、
    // 押したときに固定すると、端末を閉じた Esc でそのまま固定が外れて、止まった画面まで出てしまう（離したときに key が頼み直す）
    if (escaping) return
    asking = true
    try {
      // 新しいブラウザは Promise を返す。Esc で外した直後などに断られても、画面をクリックすればやり直せるので、失敗は捨てる
      void Promise.resolve(canvas()?.requestPointerLock())
        .catch(() => {})
        .finally(() => (asking = false))
    } catch {
      // 対応していない端末
      asking = false
    }
  }
  const letGo = () => {
    if (document.pointerLockElement) document.exitPointerLock()
  }
  const release = () => {
    keys.clear()
    wish = 0
    stick.x = stick.z = 0
    if (knob) knob.style.translate = ''
  }
  const setPaused = (value: boolean) => {
    paused = value
    root.toggleAttribute('data-qg-paused', value)
    release()
    if (value) host.querySelector<HTMLElement>('[data-qg-resume]')?.focus()
    else if (playing) {
      canvas()?.focus()
      grab()
    }
  }

  /** n 番目のゲートの端末のうち、いちばん近い画面（count なら、メインコアの制御盤） */
  function screenOf(n: number) {
    if (n >= count) return hall?.screen ?? null
    let best: Mesh | null = null
    let least = Infinity
    for (const screen of gates[n]?.sector?.screens ?? []) {
      const spot = standBefore(screen, 0).eye
      const far = Math.hypot(spot.x - pos.x, spot.z - pos.z)
      if (far >= least) continue
      least = far
      best = screen
    }
    return best
  }

  /** いまいる所から、n 番目のゲートの前（count なら、メインコアの部屋の入口）までの道すじ */
  function routeTo(n: number, to: Vector3) {
    if (at >= n && Math.hypot(to.x - pos.x, to.z - pos.z) < 5) return []
    const route: Spot[] = []
    const stage = layout.stages[at]
    if (stage && at <= n) {
      const far = (spot: Spot) => Math.hypot(spot.x - pos.x, spot.z - pos.z)
      let from = 0
      for (let i = 1; i < stage.path.length; i++) if (far(stage.path[i]) < far(stage.path[from])) from = i
      // 寄り道の部屋にいるときは、分かれ道まで戻ってから進む
      const spur = stage.spurs.find((other) => far(other.to) < far(stage.path[from]))
      if (spur) from = spur.from
      // いちばん近い点を通りすぎているなら、その次の点から
      const next = stage.path[from + 1]
      if (!spur && next) {
        const first = stage.path[from]
        if ((pos.x - first.x) * (next.x - first.x) + (pos.z - first.z) * (next.z - first.z) > 0) from++
      }
      route.push(...stage.path.slice(from))
      for (let k = at + 1; k <= Math.min(n, count - 1); k++) route.push(...layout.stages[k].path)
    }
    if (n >= count && at < count) route.push(worldOf(layout.hall, 0, -1.6))
    return route
  }

  /** 端末の画面の前の、立つ場所。問題を画面に映すときは、画面が枠いっぱいになるまで寄り、映す問題の欄の大きさも決める */
  function dock(screen: Mesh | null, n: number) {
    if (!screen) return null
    let away = STAND
    if (onScreen) {
      const size = boxOf(screen).getSize(corner)
      const view = 2 * Math.tan((camera.fov * Math.PI) / 360)
      away = Math.max(size.y / FILL / view, size.x / FILL / (view * camera.aspect))
      // 寄ったときに、問題の欄が等倍で映る大きさにする。小さく作って引き伸ばすと、文字がにじむため
      const scale = host.clientHeight / (away * view)
      panel.style.width = `${Math.round(size.x * scale)}px`
      panel.style.height = `${Math.round(size.y * scale)}px`
    }
    const stand = standBefore(screen, away)
    return { ...stand, route: glide?.route ?? routeTo(n, stand.eye) }
  }

  /** 端末を開く・閉じる。n は開くゲート（count なら、メインコアの制御盤） */
  function setOpen(n: number | null) {
    const value = n !== null
    if (value) {
      watch = null
      shown = n
      stages.forEach((stage, i) => (stage.hidden = i !== n))
      if (title) title.textContent = n < count ? `ゲート ${n + 1} ／ ロック端末` : 'メインコア ／ 制御盤'
      if (message) message.textContent = ''
      if (n < count) wake(n)
      else wakeHall()
      glide = null
      facing = screenOf(n)
      glide = dock(facing, n)
    } else {
      glide = null
      facing = null
    }
    if (open === value) return
    open = value
    if (value) sound.play('open')
    root.toggleAttribute('data-qg-open', value)
    release()
    if (value) {
      // 端末の中を押せるようにマウスを放す。自分で外したので、止まったことにはしない
      quiet = locked()
      letGo()
      const first = stages[shown]?.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, select, button')
      ;(first ?? panel).focus({ preventScroll: true })
    } else {
      canvas()?.focus()
      if (playing) grab()
    }
  }

  /** いま答えるゲートの端末（すべて外していれば、制御盤）を開く。離れていても、端末の前まで自動で歩く。マウスを使えない人も先へ進めるようにするため */
  function openLive() {
    const n = live()
    if (ready(n)) setOpen(n)
    else announce(multi && n >= count ? 'メインコアで、結果が出るのを待とう' : multi ? waitText() : '')
  }

  function setPlay(value: boolean) {
    root.toggleAttribute('data-play', value)
    // 次のフレームの sync を待たずに覚えるのは、始めた直後に押した移動のキーを、まだ始めていないものとして捨ててしまうため
    playing = value
    escaping = false
    release()
    if (value) {
      // 音は、押したその場でしか鳴らせるようにできない（ブラウザが、操作の外で作った音を止めたままにする）
      sound.unlock()
      start()
      canvas()?.focus()
      grab()
    } else {
      setOpen(null)
      setPaused(false)
      letGo()
      playLinks.get(root)?.away()
    }
  }

  /** 答え終えたゲートの先の区画に立たせる。途中でやめて、もう一度始めたときに、最初の区画から歩き直させないため */
  function start() {
    const n = live()
    if (n === 0) {
      // 出発する場所は、ドックの印からでたらめに選ぶ。マルチプレイで、全員が同じ所に重ならないようにするため
      const spot = layout.spawns[Math.floor(Math.random() * layout.spawns.length)]
      pos.set(spot.x, 0, spot.z)
      yaw = yawOf(layout.heading)
    } else {
      const gate = layout.stages[n - 1].gate.at
      const spot = worldOf(gate, (Math.random() - 0.5) * 1.2, -1.9)
      pos.set(spot.x, 0, spot.z)
      yaw = yawOf(gate.q)
    }
    at = n
    speed.x = speed.z = 0
    pitch = 0
    eye = EYE
    lift = rise = wish = ground = 0
    footed = true
    for (const gate of gates) gate.open = gate.passed ? 1 : 0
  }

  const waitText = () =>
    phase === 'lobby'
      ? leading
        ? 'みんながそろったら、スタートしよう'
        : '先生がスタートするのを待っているよ'
      : leading
        ? '「次の問題」で、次のゲートの問題を始めよう'
        : '先生が次の問題を始めるのを待っているよ'

  function sync() {
    dirty = false
    const before = `${phase}:${turn}`
    phase = root.dataset.qgPhase ?? 'lobby'
    turn = Number(root.dataset.qgN ?? -1)
    if (multi && before !== `${phase}:${turn}`) {
      gates.forEach((_, n) => paint(n, true))
      if (desk) desk.opened = -1
      // 次の問題が始まったら、前の問題の端末を閉じる
      if (phase === 'question' && open && shown !== turn) setOpen(null)
    }
    gates.forEach((gate, n) => {
      const passed = questions[n].hasAttribute('data-qg-passed')
      if (passed === gate.passed) return
      gate.passed = passed
      gate.denied = 0
      for (const mesh of gate.sector?.status ?? []) mesh.material = passed ? kit.green : kit.red
      paint(n)
      // マルチプレイの正誤の音は、結果が届いたときに play-client.ts が鳴らす（開いても、正解とは限らない）
      if (passed && playing && !multi) sound.play('right')
      // 解説が出るときは、読み終えるまで端末を開いておく。解説も、端末の画面に映すため
      if (passed && playing) {
        if (root.hasAttribute('data-qg-explaining')) {
          hold = n
          // マルチプレイでは、端末を開いていない人にも結果を見せるので、端末の前まで連れていく
          if (!open) setOpen(n)
        } else unlocked(n)
      }
    })
    const opened = String(gates.filter((gate) => gate.passed).length)
    for (const label of openedLabels) label.textContent = opened
    const showing = root.hasAttribute('data-qg-explaining')
    if (showing === explaining) return
    explaining = showing
    release()
    if (showing) {
      // 解説の「つづける」を押せるようにマウスを放す。自分で外したので、止まったことにはしない
      relock = !coarse.matches
      quiet = locked()
      letGo()
    } else {
      const held = hold
      hold = -1
      if (held >= 0 && playing) unlocked(held)
      if (relock && playing && !locked()) {
        // 「つづける」を押さずに閉じた（次の問題が始まった）。すぐに止まった画面を出さないのは、進行役が G キーで進めるたびに止まってしまうため。
        // 自分で外した固定は、操作の外でも頼み直せるので、まず頼み、断られたときだけ止まった画面を出す
        grab(true)
        clearTimeout(regrab)
        regrab = window.setTimeout(() => {
          if (playing && !paused && !open && !explaining && !locked()) setPaused(true)
        }, REGRAB_WAIT)
      }
      relock = false
    }
  }

  /** ロックを外したあと: 端末を閉じ、開いていく扉が見える所まで下がる */
  function unlocked(n: number) {
    setOpen(null)
    const gate = layout.stages[n].gate.at
    const back = worldOf(gate, 0, WATCH)
    // ゲートの前にいるときだけ。通りすぎたあとや、遠くにいるときに、壁を越えて引き寄せないため
    if (at === n && Math.hypot(back.x - pos.x, back.z - pos.z) < WATCH_NEAR) watch = { gate: gates[n], at: back, yaw: yawOf(gate.q) }
    announce(multi ? `ゲート ${n + 1} がひらいた！` : `ゲート ${n + 1} のロックを解除した！`)
    sound.play('gate')
  }

  // client.ts から直接呼ばせないのは、three.js を読み込む前の解答を、読み込んだあとで取りこぼさないため
  const watcher = new MutationObserver(() => (dirty = true))
  watcher.observe(panel, { subtree: true, attributes: true, attributeFilter: ['data-qg-passed'] })
  watcher.observe(root, { attributes: true, attributeFilter: ['data-qg-explaining', 'data-qg-phase', 'data-qg-n'] })

  const onClick = (e: Event) => {
    const target = e.target as Element
    if (target.closest('[data-qg-start]')) setPlay(true)
    else if (target.closest('[data-qg-exit]')) setPlay(false)
    else if (target.closest('[data-qg-resume]')) setPaused(false)
    else if (target.closest('[data-qg-note]')) open ? setOpen(null) : openLive()
    else if (target.closest('[data-qg-close]')) setOpen(null)
    else if (target.closest('[data-qg-use]')) use()
    else if (target.closest('[data-qg-sound]')) cycleSound()
    else if (target.closest('[data-qg-emote]')) emote(Number(target.closest<HTMLElement>('[data-qg-emote]')?.dataset.qgEmote))
    else if (target.closest('[data-qg-explain-close]')) {
      // マウスの固定は、押したその場でしか頼めないので、client.ts が解説を閉じるのを待たずにここで頼む
      relock = false
      canvas()?.focus()
      if (playing) grab(true)
    }
  }
  root.addEventListener('click', onClick)
  // マルチプレイの合図（play-client.ts の ring）
  const onSound = (e: Event) => sound.play((e as CustomEvent<SoundName>).detail)
  root.addEventListener('qg:sound', onSound)
  // マウスが外れたら止める。止めずに続けると、Esc を押したあと、マウスを動かしても視点が回らない理由が分からないため
  const onLock = () => {
    asking = false
    if (document.pointerLockElement || !playing) return
    if (quiet) quiet = false
    else if (!open && !explaining) setPaused(true)
  }
  document.addEventListener('pointerlockchange', onLock)
  // まちがえたときは、トーストではなく、端末の画面と扉の明かりで知らせる（client.ts の qgCheck）
  const onWrong = (e: Event) => {
    const n = questions.indexOf(e.target as HTMLElement)
    if (n < 0 || !playing) return
    e.preventDefault()
    gates[n].denied = DENIED
    sound.play('wrong')
    paint(n)
    if (message) message.textContent = 'ロックは外れなかった。答えを見直して、もう一度ためそう。'
    panel.classList.remove('is-denied')
    // 続けてまちがえたときにも、もう一度ゆらす
    flushStyle(panel)
    panel.classList.add('is-denied')
  }
  root.addEventListener('qg:wrong', onWrong)
  const onInput = () => {
    if (message) message.textContent = ''
  }
  panel.addEventListener('input', onInput)

  /** スティックを倒している指。中心の位置と、端までの長さ（px）も覚えておく */
  let grip: { id: number; x: number; y: number; reach: number } | null = null
  const onStick = (e: PointerEvent) => {
    if (e.type === 'pointerdown') {
      const pad = (e.target as Element).closest<HTMLElement>('[data-qg-stick]')
      if (!pad) return
      const area = pad.getBoundingClientRect()
      grip = { id: e.pointerId, x: area.left + area.width / 2, y: area.top + area.height / 2, reach: area.width / 2 }
      e.preventDefault()
    }
    if (!grip || e.pointerId !== grip.id) return
    const down = e.type !== 'pointerup' && e.type !== 'pointercancel'
    const x = down ? (e.clientX - grip.x) / grip.reach : 0
    const z = down ? (e.clientY - grip.y) / grip.reach : 0
    const far = Math.max(1, Math.hypot(x, z))
    stick.x = x / far
    stick.z = z / far
    if (knob) knob.style.translate = `${stick.x * grip.reach * 0.6}px ${stick.z * grip.reach * 0.6}px`
    if (!down) grip = null
  }
  const STICK_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const
  // スティックの要素でだけ受け取らないのは、倒した指がスティックの外へはみ出すと、動きが届かなくなるため。
  // setPointerCapture を使わないのは、指を離したあとの pointerup が届かない端末で、歩き続けたままになるのを避けるため
  for (const type of STICK_EVENTS) addEventListener(type, onStick)
  // click で受けないのは、指を離すまで跳ばず、押してから遅れて感じるため
  const onJump = (e: PointerEvent) => {
    if (!(e.target as Element).closest('[data-qg-jump]')) return
    e.preventDefault()
    wish = HOP_WAIT
  }
  host.addEventListener('pointerdown', onJump)

  // ---------------------------------------------------------------- 歩く

  /** 手が届く端末（ゲートの番号。制御盤は count）。なければ -1。画面は near に覚える */
  function reachable() {
    near = null
    const n = live()
    if (n !== at || !ready(n)) return -1
    let least = REACH
    for (const screen of n < count ? (gates[n].sector?.screens ?? []) : hall?.screen ? [hall.screen] : []) {
      const spot = standBefore(screen, 0).eye
      const dx = spot.x - pos.x
      const dz = spot.z - pos.z
      const far = Math.hypot(dx, dz)
      // 背を向けているときは出さない。通りすぎたあとに、見えていない端末の案内が出続けるため
      const front = (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / (far || 1)
      if (far >= least || front <= 0.35) continue
      least = far
      near = screen
    }
    return near ? n : -1
  }

  function use() {
    if (!playing || paused || open || explaining) return
    if (usable >= 0) setOpen(usable)
  }

  /** 体の真ん中が入れる場所か。いまいる区画とその前後の歩ける範囲と、開いているゲートの開口 */
  function allowed(x: number, z: number) {
    for (let n = Math.max(0, at - 1); n <= Math.min(count - 1, at + 1); n++) {
      if (layout.stages[n].walk.some((rect) => inside(rect, x, z))) return true
      if (gates[n].open > 0.86 && inside(layout.doors[n].rect, x, z)) return true
    }
    return at >= count - 1 && inside(layout.hallWalk, x, z)
  }

  /** 壁・隔壁・閉じた扉・置き物にぶつからない位置へ直す。from は動く前の位置 */
  function settle(from: Vector3, to: Vector3) {
    // 壁はどれも東西か南北を向いているので、ぶつかったら、動ける向きにだけ動かす（壁に沿ってすべる）
    if (!allowed(to.x, to.z)) {
      if (allowed(to.x, from.z)) to.z = from.z
      else if (allowed(from.x, to.z)) to.x = from.x
      else to.copy(from)
    }
    const solids = at < count ? (gates[at].sector?.solids ?? []) : hallSolids
    for (const solid of solids) {
      // 足が上の面に届いていれば、ぶつからずに上へ乗れる
      if (solid.top !== undefined && lift >= solid.top - STEP_UP) continue
      const dx = to.x - solid.x
      const dz = to.z - solid.z
      const far = Math.hypot(dx, dz)
      const need = solid.r + BODY
      if (far >= need || far === 0) continue
      to.x = solid.x + (dx / far) * need
      to.z = solid.z + (dz / far) * need
    }
    for (const { rect, top } of layout.stages[at]?.decks ?? []) {
      if (lift >= top - STEP_UP) continue
      const [x0, x1, z0, z1] = [rect.x0 - DECK_PAD, rect.x1 + DECK_PAD, rect.z0 - DECK_PAD, rect.z1 + DECK_PAD]
      if (to.x <= x0 || to.x >= x1 || to.z <= z0 || to.z >= z1) continue
      // いちばん近いふちへ押し戻す（ふちに沿ってすべる）
      const near = Math.min(to.x - x0, x1 - to.x, to.z - z0, z1 - to.z)
      if (near === to.x - x0) to.x = x0
      else if (near === x1 - to.x) to.x = x1
      else if (near === to.z - z0) to.z = z0
      else to.z = z1
    }
    if (!allowed(to.x, to.z)) to.copy(from)
  }

  /** 足の高さ feet から乗れる、いちばん高い台（木箱・筒・2 階の床と階段）の高さ。なければ 0（床） */
  function groundAt(feet: number) {
    if (at >= count) return 0
    let top = 0
    for (const deck of layout.stages[at].decks)
      if (deck.top > top && feet >= deck.top - STEP_UP && inside(deck.rect, pos.x, pos.z)) top = deck.top
    for (const solid of gates[at].sector?.solids ?? [])
      if (
        solid.top !== undefined &&
        solid.top > top &&
        feet >= solid.top - STEP_UP &&
        Math.hypot(pos.x - solid.x, pos.z - solid.z) <= solid.r
      )
        top = solid.top
    return top
  }

  const next = new Vector3()

  function walk(dt: number, control: boolean) {
    let forward = control ? -stick.z : 0
    let strafe = control ? stick.x : 0
    let turning = 0
    if (control)
      for (const key of keys) {
        forward += MOVES[key]?.[0] ?? 0
        strafe += MOVES[key]?.[1] ?? 0
        turning += TURNS[key] ?? 0
      }
    yaw += turning * TURN * dt
    const far = Math.hypot(forward, strafe)
    const top = keys.has('ShiftLeft') || keys.has('ShiftRight') ? RUN : WALK
    const scale = far > 0 ? (top * Math.min(1, far)) / far : 0
    const wantX = (-Math.sin(yaw) * forward + Math.cos(yaw) * strafe) * scale
    const wantZ = (-Math.cos(yaw) * forward - Math.sin(yaw) * strafe) * scale
    // 急に動き出したり止まったりしないように、速さを少しずつ変える
    const k = ease(dt, far > 0 ? 9 : 12)
    speed.x += (wantX - speed.x) * k
    speed.z += (wantZ - speed.z) * k
    next.set(pos.x + speed.x * dt, 0, pos.z + speed.z * dt)
    settle(pos, next)
    const moved = Math.hypot(next.x - pos.x, next.z - pos.z)
    pos.copy(next)
    // 浮いている間は、歩くゆれを止める
    pace += ((footed ? Math.min(1, moved / dt / WALK || 0) : 0) - pace) * ease(dt, 8)
    if (!footed) return
    stride += moved * 1.75
    const steps = Math.floor(stride / STEP_EVERY)
    if (steps !== paces && pace > 0.3) sound.play('step')
    paces = steps
  }

  /** 跳んで、落ちる。端末を開いたあとも続けるのは、跳んでいる途中で開いたときに、宙に浮いたままにしないため */
  function hop(dt: number, control: boolean) {
    wish = control ? Math.max(0, wish - dt) : 0
    ground = groundAt(lift)
    // 段を上がった・下りた。目の高さは、すぐには動かさずに、あとから追いつかせる（1 段ごとに、がくがくしないように）
    if (lift < ground || (footed && rise === 0 && lift - ground <= STEP_UP)) {
      eye += lift - ground
      lift = ground
      rise = 0
    }
    footed = lift === ground && rise <= 0
    if (footed) rise = 0
    if (wish > 0 && footed) {
      wish = 0
      rise = HOP.speed
      hops = (hops + 1) % 256
      footed = false
      sound.play('jump')
    }
    if (footed) return
    lift += rise * dt
    rise -= HOP.gravity * dt
    // 頭が天井に当たったら、そこから落ちはじめる
    const roof = Math.max(ground, (at < count ? ceilingOf(layout.stages[at], pos.x, pos.z) : HALL.height) - EYE - HEADROOM)
    if (rise > 0 && lift > roof) {
      lift = roof
      rise = 0
    }
    const floor = groundAt(lift)
    if (lift > floor) return
    eye = Math.max(EYE - DIP_MAX, eye + rise * HOP_DIP)
    lift = ground = floor
    rise = 0
    footed = true
    sound.play('land')
  }

  /** クリスタルを回して浮かせ、手が届いたら拾う */
  function collect(time: number, control: boolean) {
    for (const { id, stage, gem, mesh } of gems) {
      mesh.visible = !found.has(id) && visible(stage)
      if (!mesh.visible) continue
      mesh.rotation.y = time * 1.6 + id
      mesh.position.set(gem.x, gem.y + Math.sin(time * 2.2 + id) * 0.06, gem.z)
      if (!control || stage !== at) continue
      if (Math.hypot(pos.x - gem.x, pos.z - gem.z) > GEM_REACH || Math.abs(lift + FLOAT - gem.y) > GEM_REACH) continue
      found.add(id)
      mesh.visible = false
      sound.play('pick')
      announce(
        found.size === gems.length
          ? `クリスタルをぜんぶ見つけた！（${gems.length} 個）`
          : `クリスタルを見つけた（${found.size} / ${gems.length}）`,
      )
      if (gemCount) gemCount.textContent = String(found.size)
    }
  }

  /** リアクションを送る。ほかの人には、頭の上にスタンプが出る */
  function emote(kind: number) {
    if (!multi || !playing || !PLAY_EMOTES[kind]) return
    emotes = (emotes + 1) % 32
    emoteKind = kind
    sound.play('emote')
    announce(`${PLAY_EMOTES[kind]} を送ったよ`)
  }

  function cycleSound() {
    sound.cycle()
    sound.unlock()
    showSound()
    sound.play('open')
  }

  /** 端末の前へ、道すじをたどって歩いていく */
  function follow(dt: number, to: NonNullable<typeof glide>) {
    const k = ease(dt, 6)
    const spot = to.route[0]
    if (spot) {
      // 道すじの点へ向かう。壁を突き抜けないように、通路と部屋の真ん中を通る
      const dx = spot.x - pos.x
      const dz = spot.z - pos.z
      const far = Math.hypot(dx, dz)
      const step = Math.min(far, GLIDE * dt)
      if (far > 0.001) {
        pos.x += (dx / far) * step
        pos.z += (dz / far) * step
        yaw = turnTo(yaw, Math.atan2(-dx, -dz), k)
      }
      pitch += (0 - pitch) * k
      eye += (EYE - eye) * k
      pace += (1 - pace) * k
      stride += step * 1.75
      if (far < ARRIVE) to.route.shift()
      return
    }
    const dx = to.eye.x - pos.x
    const dz = to.eye.z - pos.z
    const far = Math.hypot(dx, dz)
    const step = Math.min(far, Math.max(far * k, Math.min(far, GLIDE * dt)))
    if (far > 0.001) {
      pos.x += (dx / far) * step
      pos.z += (dz / far) * step
    }
    yaw = turnTo(yaw, to.yaw, k)
    pitch += (to.pitch - pitch) * k
    eye += (to.eye.y - eye) * k
    // 着いたら、ぴたりと止める。近づき続けると、映した問題の欄が毎フレームわずかに動いて、文字がにじむため
    if (
      far < 0.002 &&
      Math.abs(Math.sin(to.yaw - yaw)) < 0.0005 &&
      Math.abs(to.pitch - pitch) < 0.0005 &&
      Math.abs(to.eye.y - eye) < 0.001
    ) {
      pos.x = to.eye.x
      pos.z = to.eye.z
      yaw = to.yaw
      pitch = to.pitch
      eye = to.eye.y
      pace = 0
    }
    speed.x = speed.z = 0
    pace += (0 - pace) * k
  }

  /** 問題を映している間は、3D の画面の絵を消しておく。消さないと、映しはじめの薄いうちに、画面の絵が透けて二重に見えるため */
  let dimmed: { mesh: Mesh; material: Material } | null = null
  function dim(mesh: Mesh | null) {
    if (dimmed?.mesh === mesh) return
    if (dimmed) dimmed.mesh.material = dimmed.material
    dimmed = mesh ? { mesh, material: mesh.material as Material } : null
    if (mesh) mesh.material = sectors.blank
  }

  /** 問題の欄を、3D の端末の画面の四隅に合わせて射影する。離れているうちは薄くし、遠ければ隠す */
  function place() {
    const screen = open && onScreen ? facing : null
    dim(screen)
    if (!screen) {
      if (panel.style.transform) for (const name of ['transform', 'opacity', 'visibility']) panel.style.removeProperty(name)
      return
    }
    camera.updateMatrixWorld()
    const box = boxOf(screen)
    const { clientWidth: w, clientHeight: h } = host
    const far = camera.position.distanceTo(screen.getWorldPosition(corner))
    let seen = clamp((SHOW_FAR - far) / (SHOW_FAR - SHOW_NEAR), 0, 1)
    CORNERS.forEach(([x, y], i) => {
      corner
        .set(x ? box.max.x : box.min.x, y ? box.min.y : box.max.y, 0)
        .applyMatrix4(screen.matrixWorld)
        .applyMatrix4(camera.matrixWorldInverse)
      // カメラの後ろに回った角は、射影すると裏返るので、そのあいだは映さない
      if (corner.z > -camera.near) seen = 0
      corner.applyMatrix4(camera.projectionMatrix)
      quad[i][0] = ((corner.x + 1) / 2) * w
      quad[i][1] = ((1 - corner.y) / 2) * h
    })
    const transform = projection(panel.offsetWidth, panel.offsetHeight, quad)
    // 変わらないときは書かない。書くたびに、ブラウザが問題の欄を描き直すため
    if (panel.style.transform === transform && panel.style.opacity === String(seen)) return
    panel.style.opacity = String(seen)
    panel.style.visibility = seen > 0 ? '' : 'hidden'
    panel.style.transform = transform
  }

  /** 開いていく扉が見えるように、端末の前からゲートの正面へ下がって、ゲートのほうを向く */
  function regard(dt: number, to: NonNullable<typeof watch>) {
    const k = ease(dt, 3.2)
    pos.x += (to.at.x - pos.x) * k
    pos.z += (to.at.z - pos.z) * k
    yaw = turnTo(yaw, to.yaw, k)
    pitch += (0 - pitch) * k
  }

  // ---------------------------------------------------------------- 毎フレーム

  const visible = (n: number) => (n >= count ? !!hall?.group.visible : !!gates[n]?.sector?.group.visible)
  const nearby: Lamp[] = []

  function light(time: number, dt: number, c: number) {
    // 見えている区画の照明のうち、近いものから順に、実際の明かりを割り当てる
    nearby.length = 0
    gates.forEach((gate, n) => {
      if (gate.sector && visible(n)) nearby.push(...gate.sector.lamps)
    })
    if (visible(count)) nearby.push(...hallLamps)
    const far = (lamp: Lamp) => (lamp.x - pos.x) ** 2 + (lamp.z - pos.z) ** 2
    nearby.sort((a, b) => far(a) - far(b))
    nearby.length = Math.min(nearby.length, LAMP_POOL)
    for (const slot of lamps) {
      // 急に点けたり消したりしないのは、離れた照明へ移すときに、壁の明るさが飛んで見えるため
      const wanted = !!slot.lamp && nearby.includes(slot.lamp)
      slot.level = clamp(slot.level + (wanted ? dt : -dt) * LAMP_FADE, 0, 1)
      if (!wanted && slot.level === 0) slot.lamp = null
    }
    for (const lamp of nearby) {
      if (lamps.some((slot) => slot.lamp === lamp)) continue
      const slot = lamps.find((other) => !other.lamp)
      if (!slot) break
      slot.lamp = lamp
      slot.light.position.set(lamp.x, lamp.y, lamp.z)
      slot.light.distance = lamp.reach
    }
    for (const slot of lamps) slot.light.intensity = slot.lamp ? slot.lamp.power * smooth(slot.level) : 0

    const n = Math.min(c, count - 1)
    const gate = gates[n]
    const place = layout.stages[n].gate.at
    // まちがえたときは、赤い明かりを点滅させる
    const alarm = gate.denied > 0 ? 0.5 + 0.5 * Math.sin(time * 22) : 0
    const glowAt = worldOf(place, 0, c >= count ? -1.3 : 1.3)
    gateLight.position.set(glowAt.x, 2.5, glowAt.z)
    gateLight.color.lerp(gate.passed ? GREEN : RED, ease(dt, 5))
    gateLight.intensity = 7 + alarm * 16
    kit.red.emissiveIntensity = 3.4 + alarm * 5
    const [from, to] =
      c >= count
        ? [worldOf(layout.hall, 1.6, HALL.desk + 3.4), worldOf(layout.hall, 0, HALL.desk)]
        : [worldOf(place, -0.9, 3.9), worldOf(place, 0.9, 0.5)]
    spot.position.set(from.x, c >= count ? HALL.height - 0.6 : 3.2, from.z)
    spot.target.position.set(to.x, c >= count ? 0.9 : 0.7, to.z)
    spot.intensity = c >= count ? 90 : 70
    spot.distance = c >= count ? 16 : 13
    // メインコアは止まっているので、弱く明滅させるだけにする。明るく回るのは、こたえあわせのあとの結果の画面
    const pulse = 0.6 + 0.4 * Math.sin(time * 1.7) ** 2
    const core = worldOf(layout.hall, 0, HALL.core)
    coreLight.position.set(core.x, 2.9, core.z)
    coreLight.intensity = c >= count - 1 ? 24 * pulse : 0
    if (hall) {
      hall.plasma.emissive.setHex(0xff7a2e)
      hall.plasma.emissiveIntensity = 1.2 + pulse * 1.6
      hall.rings.forEach((ring, i) => (ring.rotation.z += dt * (0.12 + i * 0.05)))
    }
  }

  function showSectors(c: number) {
    gates.forEach((gate, n) => {
      // 扉の向こうの区画は、扉が開きはじめるまで出さない。見えないものを描かないため
      const ahead = n === c + 1 && (gates[c]?.open ?? 0) > 0
      if (n === c || ahead || (n >= c - 2 && n < c)) wake(n)
      else if (n < c - 3 || n > c + 2) drop(n)
      else sleep(n)
    })
    if (c >= count || (c === count - 1 && gates[count - 1].open > 0)) wakeHall()
    else if (hall) hall.group.visible = false
    // 端末で答えている間に、次の区画の形を作っておく。扉が開く瞬間に作ると、そこで画面が止まるため
    const coming = gates[c + 1]
    if (open && coming && !coming.sector) {
      coming.sector = sectors.create(layout.stages[c + 1])
      coming.sector.group.visible = false
      scene.add(coming.sector.group)
      for (const mesh of coming.sector.status) mesh.material = coming.passed ? kit.green : kit.red
    }
    outside.group.position.set(camera.position.x, 0, camera.position.z)
  }

  /** いま何をすればよいかの案内 */
  function questText(n: number) {
    if (multi && phase === 'lobby') return waitText()
    if (multi && phase === 'question' && turn < count) {
      if (leading) return `ゲート ${turn + 1} の問題に、みんなが答えているよ`
      if (questions[turn].hasAttribute('data-qg-sent')) return 'こたえを送ったよ。時間になるまでは、変えて送り直せるよ'
      return `ゲート ${turn + 1} の端末で、時間内に答えよう`
    }
    if (n === count) {
      if (at !== count) return 'すべてのゲートがひらいた。奥のメインコアへ進もう'
      return multi
        ? leading
          ? '「結果を出す」で、みんなの結果を出そう'
          : '先生が結果を出すのを待っているよ'
        : 'メインコアの制御盤で、こたえあわせをしよう'
    }
    if (n > 0 && at < n && gates[n - 1].open > 0.5)
      return multi ? `ゲートがひらいた。ゲート ${n + 1} の前へ進もう` : 'ゲートがひらいた。先へ進もう'
    return multi ? waitText() : `ゲート ${n + 1} の端末で問題に答えて、ロックを解除しよう`
  }

  function hud(dt: number, control: boolean) {
    usable = control ? reachable() : -1
    const n = live()
    if (act && actText) {
      act.hidden = usable < 0
      if (usable >= 0) actText.textContent = usable < count ? '端末をつかう' : '制御盤をつかう'
    }
    if (useButton) useButton.hidden = usable < 0
    root.toggleAttribute('data-qg-aim', usable >= 0)
    if (flash) {
      flash.left -= dt
      if (flash.left <= 0) flash = null
    }
    const text = flash?.text || questText(n)
    if (quest && quest.textContent !== text) quest.textContent = text
  }

  /** 自分のいる場所を、ほかの人に知らせる。動いていない間は、ときどきだけ送る */
  function tell(dt: number) {
    const link = playLinks.get(root)
    told += dt
    if (!link || !playing || told < TELL) return
    told = 0
    const sent = emotes * 8 + emoteKind
    const moved =
      Math.abs(pos.x - last.x) + Math.abs(pos.z - last.z) > 0.01 ||
      Math.abs(yaw - last.yaw) > 0.01 ||
      open !== last.busy ||
      hops !== last.hops ||
      ground !== last.floor ||
      found.size !== last.found ||
      sent !== last.emote
    still = moved ? 0 : still + 1
    if (!moved && still % TELL_STILL) return
    last.x = pos.x
    last.z = pos.z
    last.yaw = yaw
    last.busy = open
    last.hops = hops
    last.floor = ground
    last.found = found.size
    last.emote = sent
    link.move({ x: pos.x, z: pos.z, yaw, stage: at, busy: open, hops, floor: ground, found: found.size, emote: sent })
  }

  /** 右上の地図。自分を真ん中に、向いているほうを上にして、これまでに見えた区画と、ほかの人を描く */
  function draw() {
    const paper = chart?.getContext('2d')
    if (!chart || !paper || !chart.clientWidth) return
    const size = chart.clientWidth
    const ratio = Math.min(2, devicePixelRatio)
    if (chart.width !== Math.round(size * ratio)) chart.width = chart.height = Math.round(size * ratio)
    const scale = size / MAP_SPAN
    paper.setTransform(ratio, 0, 0, ratio, 0, 0)
    paper.clearRect(0, 0, size, size)
    paper.translate(size / 2, size / 2)
    paper.rotate(yaw)
    paper.scale(scale, scale)
    paper.translate(-pos.x, -pos.z)
    paper.fillStyle = 'rgb(88 214 238 / 0.3)'
    const floors = layout.stages.slice(0, reached + 1).flatMap((stage) => stage.floor)
    for (const rect of reached >= count ? [...floors, layout.hallFloor] : floors)
      paper.fillRect(rect.x0, rect.z0, rect.x1 - rect.x0, rect.z1 - rect.z0)
    layout.doors.forEach(({ rect, gate }) => {
      if (gate > reached) return
      paper.fillStyle = gates[gate].passed ? '#4dff8f' : '#ff5546'
      paper.fillRect(rect.x0 - 0.9, rect.z0 - 0.3, rect.x1 - rect.x0 + 1.8, rect.z1 - rect.z0 + 0.6)
    })
    for (const mate of playLinks.get(root)?.mates() ?? []) {
      if (!mate.at || mate.at.stage > reached) continue
      // 進行役の地図では、答えを送った人を緑にする（sent は、進行役にだけ届く）
      paper.fillStyle = mate.host ? '#ffe9a8' : mate.sent ? '#5fe07a' : '#eaf8fc'
      paper.beginPath()
      paper.arc(mate.at.x, mate.at.z, 1.1, 0, Math.PI * 2)
      paper.fill()
    }
    paper.setTransform(ratio, 0, 0, ratio, 0, 0)
    paper.fillStyle = '#ffb347'
    paper.beginPath()
    paper.moveTo(size / 2, size / 2 - 7)
    paper.lineTo(size / 2 + 5, size / 2 + 5)
    paper.lineTo(size / 2 - 5, size / 2 + 5)
    paper.closePath()
    paper.fill()
  }
  let frames = 0

  function drift(time: number) {
    for (let i = 0; i < DUST; i++) {
      const k = i * 3
      // カメラのまわりの箱の中を、ゆっくり流れ続けるようにする。箱から出た粒は、反対側から入り直す
      const x = dustSeed[k] * 10 + time * 0.03 * (dustSeed[k + 1] - 0.5)
      const y = (dustSeed[k + 1] * 3 + time * 0.02 * (dustSeed[k + 2] - 0.3)) % 3
      const z = dustSeed[k + 2] * 10 + time * 0.04 * (dustSeed[k] - 0.5)
      dustAt[k] = camera.position.x + ((((x - camera.position.x) % 10) + 10) % 10) - 5
      dustAt[k + 1] = ((y + 3) % 3) + 0.2
      dustAt[k + 2] = camera.position.z + ((((z - camera.position.z) % 10) + 10) % 10) - 5
    }
    dustGeometry.attributes.position.needsUpdate = true
  }

  sync()
  start()

  return {
    scene,
    camera,
    update(time, dt) {
      if (dirty) sync()
      const control = playing && !paused && !open && !explaining
      if (watch && (watch.gate.open >= 1 || (control && (keys.size > 0 || stick.x !== 0 || stick.z !== 0)))) watch = null
      if (open && glide) follow(dt, glide)
      else {
        if (watch) regard(dt, watch)
        walk(dt, control)
        eye += (EYE - eye) * ease(dt, 6)
      }
      hop(dt, control)
      locate()
      collect(time, control)
      const c = at
      showSectors(c)
      gates.forEach((gate, n) => {
        if (gate.denied > 0) {
          gate.denied -= dt
          if (gate.denied <= 0) paint(n)
        }
        // 解説を読んでいる間は開けない。読み終えてから、扉が開くところを見せるため
        if (!gate.passed || gate.open >= 1 || explaining) return
        gate.open = Math.min(1, gate.open + dt / OPENING)
        // 開きはじめは、ロックが外れる間だけ止めておく
        if (gate.sector) slideDoors(gate.sector, smooth(clamp((gate.open - 0.18) / 0.82, 0, 1)))
      })
      light(time, dt, c)
      hud(dt, control)
      // はじめる前は、通路の奥のゲートを眺めるように、ゆっくり首を振る
      const idle = playing ? 0 : 1
      const bob = Math.sin(stride * 2) * 0.028 * pace
      camera.position.set(pos.x + Math.cos(stride) * 0.018 * pace, eye + lift + bob + idle * Math.sin(time * 0.6) * 0.02, pos.z)
      camera.rotation.set(pitch + idle * Math.sin(time * 0.23) * 0.02, yaw + idle * Math.sin(time * 0.17) * 0.07, 0)
      place()
      drift(time)
      tell(dt)
      crew.update(playing ? (playLinks.get(root)?.mates() ?? []) : [], dt, time, visible, pos)
      if (playing && frames++ % MAP_EVERY === 0) draw()
    },
    frame(aspect) {
      // 縦長の画面では、左右が狭くなって端末が見切れるので、画角を広げる
      camera.fov = aspect < 1 ? 82 : aspect < 1.4 ? 72 : 64
      onScreen = aspect >= WIDE
      root.toggleAttribute('data-qg-onscreen', onScreen)
      if (!onScreen) for (const name of ['width', 'height']) panel.style.removeProperty(name)
      if (open) glide = dock(facing, shown)
    },
    tap(touch) {
      if (!playing || paused || open || explaining) return
      if (usable >= 0) use()
      else if (!touch && !locked()) grab()
    },
    look(dx, dy) {
      if (!playing || paused || open || explaining) return
      // 手がふれた程度の動きではやめない。マウスを置いているだけでも、少しは動くため
      if (Math.abs(dx) + Math.abs(dy) > 6) watch = null
      yaw -= dx * LOOK
      pitch = clamp(pitch - dy * LOOK, -1.2, 1.2)
    },
    key(code, down, repeat) {
      if (!playing) return false
      if (code === 'Escape') {
        if (!down) {
          if (!escaping) return false
          escaping = false
          if (!paused && !open && !explaining) grab()
          return true
        }
        if (explaining) return false
        // 押したままの繰り返しは受け取らない。端末を閉じた Esc を押し続けると、続けて止まった画面まで出てしまうため
        if (repeat) return true
        escaping = true
        if (open) setOpen(null)
        // マウスを固定している間の Esc は、ブラウザが固定を外すのに使う（onLock が止まった画面を出す）
        else if (!locked()) setPaused(!paused)
        return true
      }
      // 進行役は、歩いている間はマウスでボタンを押せないので、キーでも進められるようにする。結果のカードを出している間と、止まっている間も進められる
      if (code === 'KeyG' && leading) {
        if (down && !repeat) root.querySelector<HTMLButtonElement>('[data-qg-go]:not([hidden])')?.click()
        return true
      }
      if (code === 'KeyM') {
        if (down && !repeat) cycleSound()
        return true
      }
      if (paused || open || explaining) return false
      const kind = EMOTE_KEYS[code]
      if (multi && kind !== undefined) {
        if (down && !repeat) emote(kind)
        return true
      }
      if (code === 'KeyE' || code === 'Enter') {
        if (down) use()
        return true
      }
      if (code === 'KeyN') {
        if (down) openLive()
        return true
      }
      if (code === 'Space') {
        if (down) wish = HOP_WAIT
        return true
      }
      if (!MOVES[code] && !TURNS[code] && code !== 'ShiftLeft' && code !== 'ShiftRight') return false
      if (down) keys.add(code)
      else keys.delete(code)
      return true
    },
    release() {
      // Esc を押したまま別のウィンドウへ移ると、離したことが届かない
      escaping = false
      release()
    },
    stop() {
      watcher.disconnect()
      root.removeEventListener('click', onClick)
      root.removeEventListener('qg:sound', onSound)
      clearTimeout(regrab)
      sound.dispose()
      for (const { mesh } of gems) scene.remove(mesh)
      gemGeometry.dispose()
      gemMaterial.dispose()
      root.removeEventListener('qg:wrong', onWrong)
      panel.removeEventListener('input', onInput)
      document.removeEventListener('pointerlockchange', onLock)
      for (const type of STICK_EVENTS) removeEventListener(type, onStick)
      host.removeEventListener('pointerdown', onJump)
      letGo()
      for (const name of ['data-play', 'data-qg-paused', 'data-qg-open', 'data-qg-aim', 'data-qg-onscreen']) root.removeAttribute(name)
      panel.removeAttribute('style')
      stages.forEach((stage) => (stage.hidden = false))
      playLinks.get(root)?.away()
      gates.forEach((_, n) => drop(n))
      desk?.material.emissiveMap?.dispose()
      desk?.material.dispose()
      crew.dispose()
      sectors.dispose()
      outside.dispose()
      hall?.dispose()
      dustGeometry.dispose()
      dustMap.dispose()
      for (const texture of kit.textures) texture.dispose()
      environment.dispose()
    },
  }
}
