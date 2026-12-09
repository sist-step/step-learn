/// <reference lib="dom" />

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  FogExp2,
  HemisphereLight,
  PerspectiveCamera,
  PointLight,
  Points,
  PointsMaterial,
  Scene,
  SpotLight,
  Vector3,
  type Material,
  type Mesh,
  type MeshStandardMaterial,
  type WebGLRenderer,
} from 'three'
import { $$ } from '../../client/dom'
import {
  BULK,
  DOORWAY,
  HALF,
  HALL,
  LAMPS,
  SPAN,
  createEndcap,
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
  key?: (code: string, down: boolean) => boolean
  /** キャンバスからフォーカスが外れたとき */
  release?: () => void
  stop: () => void
}

export const coarse = matchMedia('(hover: none), (pointer: coarse)')

/** 目の高さ・体の半径・歩く速さ・走る速さ（m、m/秒） */
const EYE = 1.62
const BODY = 0.34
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
const DUST = 150

const MOVES: Partial<Record<string, [forward: number, strafe: number]>> = {
  KeyW: [1, 0],
  KeyS: [-1, 0],
  KeyA: [0, -1],
  KeyD: [0, 1],
  ArrowUp: [1, 0],
  ArrowDown: [-1, 0],
}
const TURNS: Partial<Record<string, number>> = { ArrowLeft: 1, ArrowRight: -1 }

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

type Gate = {
  passed: boolean
  /** 扉の開き具合（0〜1） */
  open: number
  /** まちがえたあと、画面を赤くしておく残り時間（秒） */
  denied: number
  sector: Sector | null
  /** 端末の画面と扉の上の表示。近くにいる間だけ持つ */
  display: { paper: CanvasRenderingContext2D; screen: MeshStandardMaterial; sign: MeshStandardMaterial; shown: LockState } | null
}

/**
 * 解答の 3D のゲーム。宇宙ステーションの通路を歩き、ゲートごとの端末で問題に答えてロックを外しながら、いちばん奥のメインコアをめざす。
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

  const sectors = createSectors(kit)
  const endcap = createEndcap(kit)
  scene.add(endcap.group)
  const outside = createOutside(kit)
  scene.add(outside.group)
  const hallZ = -count * SPAN
  let hall: Hall | null = null
  let desk: { paper: CanvasRenderingContext2D; material: MeshStandardMaterial; opened: number } | null = null
  const gates: Gate[] = questions.map(() => ({ passed: false, open: 0, denied: 0, sector: null, display: null }))

  // 明かり。数を増やしたり減らしたりしないのは、three.js が明かりの数ごとに描画のプログラムを作り直し、そのたびに画面が止まるため。
  // 天井の明かりは 3 区画分だけ持ち、いまいる区画とその前後へ移して使い回す
  scene.add(new HemisphereLight(0xa9bccd, 0x1a1512, 0.32))
  const lamps = Array.from({ length: 6 }, () => {
    const light = new PointLight(0xfff0dc, 0, 15, 1.8)
    scene.add(light)
    return light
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

  // ---------------------------------------------------------------- 状態

  let playing = false
  let paused = false
  let open = false
  let explaining = false
  /** 自分でマウスを放したとき（端末を開いたときなど）に、止まったことにしないための印 */
  let quiet = false
  /** マウスの固定を頼んで、答えを待っている間 */
  let asking = false
  /** 解説を閉じたあとに、マウスを固定し直すか */
  let relock = false
  let dirty = true
  /** 端末を開いているゲート（count ならメインコアの制御盤） */
  let shown = -1
  /** 問題を、画面の真ん中に重ねず、3D の端末の画面に映すか（横長の枠のとき） */
  let onScreen = false
  /** 正解したあと、解説を読み終えるまで開いておく端末（ゲートの番号） */
  let hold = -1
  /** 端末の前へ自動で歩いていく先 */
  let glide: { eye: Vector3; yaw: number; pitch: number } | null = null
  /** 正解したあと、開いていく扉を見せるために立たせる場所。自分で動かすか、扉が開ききったら、やめる */
  let watch: { gate: Gate; z: number } | null = null
  let flash: { text: string; left: number } | null = null
  let yaw = 0
  let pitch = 0
  let eye = EYE
  let stride = 0
  let pace = 0
  let usable = -1
  const pos = new Vector3(0, 0, -1.8)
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
  const hint = () => (coarse.matches ? 'タップして こたえる' : 'E キー か クリックで こたえる')

  /** まだロックを外していない、いちばん手前のゲート。すべて外していれば count（メインコアの制御盤） */
  const live = () => {
    const at = gates.findIndex((gate) => !gate.passed)
    return at < 0 ? count : at
  }
  /** いまいる区画。count は、メインコアの部屋 */
  const here = () => clamp(Math.floor(-pos.z / SPAN), 0, count)

  // ---------------------------------------------------------------- 区画を出す・しまう

  function wake(n: number) {
    const gate = gates[n]
    if (!gate.sector) {
      gate.sector = sectors.create(n)
      gate.sector.group.position.z = -n * SPAN
      scene.add(gate.sector.group)
      slideDoors(gate.sector, smooth(gate.open))
      for (const mesh of gate.sector.status) mesh.material = gate.passed ? kit.green : kit.red
    }
    if (!gate.display) {
      const paper = screenSheet()
      const screen = displayMaterial(paper)
      const sign = displayMaterial(drawSign(`GATE ${String(n + 1).padStart(2, '0')}`), 2.6)
      gate.display = { paper, screen, sign, shown: 'locked' }
      gate.sector.screen.material = screen
      gate.sector.sign.material = sign
      paint(n, true)
    }
    gate.sector.group.visible = true
  }

  function sleep(n: number) {
    const gate = gates[n]
    if (gate.sector) gate.sector.group.visible = false
    if (!gate.display || !gate.sector) return
    // 画面の絵は 1 枚ずつ大きいので、離れた区画の分は手放す。50 問の小テストで、50 枚を持ち続けないようにするため
    gate.sector.screen.material = sectors.blank
    gate.sector.sign.material = sectors.blank
    for (const material of [gate.display.screen, gate.display.sign]) {
      material.emissiveMap?.dispose()
      material.dispose()
    }
    gate.display = null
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
      hint: hint(),
    })
    if (gate.display.screen.emissiveMap) gate.display.screen.emissiveMap.needsUpdate = true
  }

  function wakeHall() {
    if (!hall) {
      hall = createHall(kit, false)
      hall.group.position.z = hallZ
      scene.add(hall.group)
    }
    hall.group.visible = true
    const opened = gates.filter((gate) => gate.passed).length
    if (!hall.screen || desk?.opened === opened) return
    const paper = desk?.paper ?? screenSheet()
    drawDesk(paper, { opened, count, hint: opened < count ? 'すべてのゲートを解除しよう' : hint() })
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

  const screenOf = (n: number) => (n < count ? gates[n]?.sector?.screen : hall?.screen) ?? null

  /** 端末の画面の前の、立つ場所。問題を画面に映すときは、画面が枠いっぱいになるまで寄り、映す問題の欄の大きさも決める */
  function dock(screen: Mesh | null) {
    if (!screen) return null
    if (!onScreen) return standBefore(screen, STAND)
    const size = boxOf(screen).getSize(corner)
    const view = 2 * Math.tan((camera.fov * Math.PI) / 360)
    const away = Math.max(size.y / FILL / view, size.x / FILL / (view * camera.aspect))
    // 寄ったときに、問題の欄が等倍で映る大きさにする。小さく作って引き伸ばすと、文字がにじむため
    const scale = host.clientHeight / (away * view)
    panel.style.width = `${Math.round(size.x * scale)}px`
    panel.style.height = `${Math.round(size.y * scale)}px`
    return standBefore(screen, away)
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
      glide = dock(screenOf(n))
    } else glide = null
    if (open === value) return
    open = value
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
    if (n < count) wake(n)
    else wakeHall()
    setOpen(n)
  }

  function setPlay(value: boolean) {
    root.toggleAttribute('data-play', value)
    // 次のフレームの sync を待たずに覚えるのは、始めた直後に押した移動のキーを、まだ始めていないものとして捨ててしまうため
    playing = value
    release()
    if (value) {
      start()
      canvas()?.focus()
      grab()
    } else {
      setOpen(null)
      setPaused(false)
      letGo()
    }
  }

  /** 答え終えたゲートの先の区画に立たせる。途中でやめて、もう一度始めたときに、最初の区画から歩き直させないため */
  function start() {
    const n = live()
    pos.set(0, 0, -n * SPAN - 1.9)
    speed.x = speed.z = 0
    yaw = pitch = 0
    eye = EYE
    for (const gate of gates) gate.open = gate.passed ? 1 : 0
  }

  function sync() {
    dirty = false
    gates.forEach((gate, n) => {
      const passed = questions[n].hasAttribute('data-qg-passed')
      if (passed === gate.passed) return
      gate.passed = passed
      gate.denied = 0
      for (const mesh of gate.sector?.status ?? []) mesh.material = passed ? kit.green : kit.red
      paint(n)
      // 解説が出るときは、読み終えるまで端末を開いておく。解説も、端末の画面に映すため
      if (passed && playing) {
        if (root.hasAttribute('data-qg-explaining')) hold = n
        else unlocked(n)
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
      if (relock && playing && !locked()) setPaused(true)
      relock = false
    }
  }

  /** ロックを外したあと: 端末を閉じ、開いていく扉が見える所まで下がる */
  function unlocked(n: number) {
    setOpen(null)
    watch = { gate: gates[n], z: -(n + 1) * SPAN + WATCH }
    announce(`ゲート ${n + 1} のロックを解除した！`)
  }

  // client.ts から直接呼ばせないのは、three.js を読み込む前の解答を、読み込んだあとで取りこぼさないため
  const watcher = new MutationObserver(() => (dirty = true))
  watcher.observe(panel, { subtree: true, attributes: true, attributeFilter: ['data-qg-passed'] })
  watcher.observe(root, { attributes: true, attributeFilter: ['data-qg-explaining'] })

  const onClick = (e: Event) => {
    const target = e.target as Element
    if (target.closest('[data-qg-start]')) setPlay(true)
    else if (target.closest('[data-qg-exit]')) setPlay(false)
    else if (target.closest('[data-qg-resume]')) setPaused(false)
    else if (target.closest('[data-qg-note]')) open ? setOpen(null) : openLive()
    else if (target.closest('[data-qg-close]')) setOpen(null)
    else if (target.closest('[data-qg-use]')) use()
    else if (target.closest('[data-qg-explain-close]')) {
      // マウスの固定は、押したその場でしか頼めないので、client.ts が解説を閉じるのを待たずにここで頼む
      relock = false
      canvas()?.focus()
      if (playing) grab(true)
    }
  }
  root.addEventListener('click', onClick)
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
    paint(n)
    if (message) message.textContent = 'ロックは外れなかった。答えを見直して、もう一度ためそう。'
    panel.classList.remove('is-denied')
    // 続けてまちがえたときにも、もう一度ゆらす
    void panel.offsetWidth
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

  // ---------------------------------------------------------------- 歩く

  /** 手が届く端末（ゲートの番号。制御盤は count）。なければ -1 */
  function reachable() {
    const n = live()
    if (n !== here()) return -1
    const screen = n < count ? gates[n].sector?.screen : hall?.screen
    if (!screen) return -1
    const at = standBefore(screen, 0)
    const dx = at.eye.x - pos.x
    const dz = at.eye.z - pos.z
    const far = Math.hypot(dx, dz)
    // 背を向けているときは出さない。通りすぎたあとに、見えていない端末の案内が出続けるため
    const facing = (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / (far || 1)
    return far < REACH && facing > 0.35 ? n : -1
  }

  function use() {
    if (!playing || paused || open || explaining) return
    if (usable >= 0) setOpen(usable)
  }

  /** 壁・隔壁・閉じた扉・置き物にぶつからない位置へ直す。from は動く前の位置 */
  function settle(from: Vector3, to: Vector3) {
    // いちばん近い隔壁。0 は出発する区画のうしろの壁、n はゲート n − 1
    const wall = clamp(Math.round(-to.z / SPAN), 0, count)
    const wallZ = -wall * SPAN
    const off = to.z - wallZ
    const gate = gates[wall - 1]
    const passable = !!gate && gate.open > 0.86
    const within = Math.abs(off) < BULK / 2 + BODY
    if (within && (!passable || Math.abs(to.x) > DOORWAY - BODY)) {
      // 開口の中にいたのなら横の壁で止め、手前にいたのなら隔壁の面で止める
      if (passable && Math.abs(from.x) <= DOORWAY - BODY) to.x = clamp(to.x, -DOORWAY + BODY, DOORWAY - BODY)
      else to.z = wallZ + (from.z >= wallZ ? 1 : -1) * (BULK / 2 + BODY)
    }
    const inHall = to.z < hallZ - BULK / 2
    const half = (inHall ? HALL.half : HALF) - 0.14 - BODY
    if (!within || !passable) to.x = clamp(to.x, -half, half)
    if (inHall) to.z = Math.max(to.z, hallZ - HALL.depth + BODY + 0.1)
    const n = clamp(Math.floor(-to.z / SPAN), 0, count)
    const solids: Solid[] = n < count ? (gates[n].sector?.solids ?? []) : (hall?.solids ?? [])
    const baseZ = n < count ? -n * SPAN : hallZ
    for (const solid of solids) {
      const dx = to.x - solid.x
      const dz = to.z - (baseZ + solid.z)
      const far = Math.hypot(dx, dz)
      const need = solid.r + BODY
      if (far >= need || far === 0) continue
      to.x = solid.x + (dx / far) * need
      to.z = baseZ + solid.z + (dz / far) * need
    }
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
    pace += (Math.min(1, moved / dt / WALK || 0) - pace) * ease(dt, 8)
    stride += moved * 1.75
  }

  /** 端末の前へ、通路の真ん中を通って歩いていく */
  function follow(dt: number, to: NonNullable<typeof glide>) {
    const dz = to.eye.z - pos.z
    // 離れているうちは、先に通路の真ん中へ寄る。まっすぐ向かうと、扉の横の壁を突き抜けるため
    const aimX = Math.abs(dz) > 3 ? 0 : to.eye.x
    const aimZ = Math.abs(dz) > 3 ? to.eye.z + Math.sign(-dz) * 3 : to.eye.z
    const dx = aimX - pos.x
    const az = aimZ - pos.z
    const far = Math.hypot(dx, az)
    const step = Math.min(far, Math.max(far * ease(dt, 6), Math.min(far, 9 * dt)))
    if (far > 0.001) {
      pos.x += (dx / far) * step
      pos.z += (az / far) * step
    }
    const near = Math.abs(dz) <= 3
    const k = ease(dt, 6)
    yaw = turnTo(yaw, near ? to.yaw : Math.atan2(-dx, -az), k)
    pitch += ((near ? to.pitch : 0) - pitch) * k
    eye += ((near ? to.eye.y : EYE) - eye) * k
    // 着いたら、ぴたりと止める。近づき続けると、映した問題の欄が毎フレームわずかに動いて、文字がにじむため
    if (
      near &&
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
    const screen = open && onScreen ? screenOf(shown) : null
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

  /** 開いていく扉が見えるように、端末の前から通路の真ん中へ下がって、ゲートのほうを向く */
  function regard(dt: number, z: number) {
    const k = ease(dt, 3.2)
    pos.x += (0 - pos.x) * k
    pos.z += (z - pos.z) * k
    yaw = turnTo(yaw, 0, k)
    pitch += (0 - pitch) * k
  }

  // ---------------------------------------------------------------- 毎フレーム

  function light(time: number, dt: number, c: number) {
    for (let j = -1; j <= 1; j++) {
      const n = c + j
      const pool = (((n % 3) + 3) % 3) * 2
      const [a, b] = [lamps[pool], lamps[pool + 1]]
      if (n === count) {
        a.position.set(0, HALL.height - 1.2, hallZ - 3.4)
        b.position.set(0, HALL.height - 1.2, hallZ - HALL.depth + 3)
        a.intensity = b.intensity = 34
        a.distance = b.distance = 24
      } else {
        const lit = n >= 0 && n < count
        a.position.set(0, 3.02, -n * SPAN + LAMPS[0])
        b.position.set(0, 3.02, -n * SPAN + LAMPS[2])
        a.intensity = b.intensity = lit ? 20 : 0
        a.distance = b.distance = 15
      }
    }
    const gate = gates[Math.min(c, count - 1)]
    const gateZ = -(Math.min(c, count - 1) + 1) * SPAN
    // まちがえたときは、赤い明かりを点滅させる
    const alarm = gate.denied > 0 ? 0.5 + 0.5 * Math.sin(time * 22) : 0
    gateLight.position.set(0, 2.5, gateZ + (c >= count ? -1.3 : 1.3))
    gateLight.color.lerp(gate.passed ? GREEN : RED, ease(dt, 5))
    gateLight.intensity = 7 + alarm * 16
    kit.red.emissiveIntensity = 3.4 + alarm * 5
    if (c >= count) {
      spot.position.set(1.6, HALL.height - 0.6, hallZ + HALL.desk + 3.4)
      spot.target.position.set(0, 0.9, hallZ + HALL.desk)
      spot.intensity = 90
      spot.distance = 16
    } else {
      spot.position.set(-0.9, 3.2, gateZ + 3.9)
      spot.target.position.set(0.9, 0.7, gateZ + 0.5)
      spot.intensity = 70
      spot.distance = 13
    }
    // メインコアは止まっているので、弱く明滅させるだけにする。明るく回るのは、こたえあわせのあとの結果の画面
    const pulse = 0.6 + 0.4 * Math.sin(time * 1.7) ** 2
    coreLight.position.set(0, 2.9, hallZ + HALL.core)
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
      else sleep(n)
    })
    if (c >= count || (c === count - 1 && gates[count - 1].open > 0)) wakeHall()
    else if (hall) hall.group.visible = false
    // 窓の外の星と惑星は、いちばん近い窓のある区画（区画の種類は 3 つで一巡し、2 つ目が窓）か、メインコアの奥の窓に合わせて置く
    if (c >= count - 1 && hall?.group.visible) {
      outside.group.rotation.y = -Math.PI / 2
      outside.group.position.set(0, 0, hallZ - HALL.depth)
    } else {
      const window = clamp(Math.round((c - 1) / 3) * 3 + 1, 1, Math.max(1, count - 1))
      outside.group.rotation.y = 0
      outside.group.position.set(0, 0, -window * SPAN - 8.7)
    }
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
    const passedBehind = n > 0 && here() < n && gates[n - 1].open > 0.5
    const text =
      flash?.text ??
      (n === count
        ? here() === count
          ? 'メインコアの制御盤で、こたえあわせをしよう'
          : 'すべてのゲートがひらいた。奥のメインコアへ進もう'
        : passedBehind
          ? 'ゲートがひらいた。先へ進もう'
          : `ゲート ${n + 1} の端末で問題に答えて、ロックを解除しよう`)
    if (quest && quest.textContent !== text) quest.textContent = text
  }

  function drift(time: number) {
    for (let i = 0; i < DUST; i++) {
      const at = i * 3
      // カメラのまわりの箱の中を、ゆっくり流れ続けるようにする。箱から出た粒は、反対側から入り直す
      const x = (dustSeed[at] * 6 + time * 0.03 * (dustSeed[at + 1] - 0.5)) % 6
      const y = (dustSeed[at + 1] * 3 + time * 0.02 * (dustSeed[at + 2] - 0.3)) % 3
      const z = dustSeed[at + 2] * 12 + time * 0.04 * (dustSeed[at] - 0.5)
      dustAt[at] = ((x + 6) % 6) - 3
      dustAt[at + 1] = ((y + 3) % 3) + 0.2
      dustAt[at + 2] = camera.position.z + ((((z - camera.position.z) % 12) + 12) % 12) - 6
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
        if (watch) regard(dt, watch.z)
        walk(dt, control)
        eye += (EYE - eye) * ease(dt, 6)
      }
      const c = here()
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
      camera.position.set(pos.x + Math.cos(stride) * 0.018 * pace, eye + bob + idle * Math.sin(time * 0.6) * 0.02, pos.z)
      camera.rotation.set(pitch + idle * Math.sin(time * 0.23) * 0.02, yaw + idle * Math.sin(time * 0.17) * 0.07, 0)
      place()
      drift(time)
    },
    frame(aspect) {
      // 縦長の画面では、左右が狭くなって端末が見切れるので、画角を広げる
      camera.fov = aspect < 1 ? 82 : aspect < 1.4 ? 72 : 64
      onScreen = aspect >= WIDE
      root.toggleAttribute('data-qg-onscreen', onScreen)
      if (!onScreen) for (const name of ['width', 'height']) panel.style.removeProperty(name)
      if (open) glide = dock(screenOf(shown))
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
    key(code, down) {
      if (!playing) return false
      if (code === 'Escape') {
        if (!down || explaining) return false
        if (open) setOpen(null)
        // マウスを固定している間の Esc は、ブラウザが固定を外すのに使う（onLock が止まった画面を出す）
        else if (!locked()) setPaused(!paused)
        return true
      }
      if (paused || open || explaining) return false
      if (code === 'KeyE' || code === 'Enter') {
        if (down) use()
        return true
      }
      if (code === 'KeyN') {
        if (down) openLive()
        return true
      }
      if (!MOVES[code] && !TURNS[code] && code !== 'ShiftLeft' && code !== 'ShiftRight') return false
      if (down) keys.add(code)
      else keys.delete(code)
      return true
    },
    release,
    stop() {
      watcher.disconnect()
      root.removeEventListener('click', onClick)
      root.removeEventListener('qg:wrong', onWrong)
      panel.removeEventListener('input', onInput)
      document.removeEventListener('pointerlockchange', onLock)
      for (const type of STICK_EVENTS) removeEventListener(type, onStick)
      letGo()
      for (const name of ['data-play', 'data-qg-paused', 'data-qg-open', 'data-qg-aim', 'data-qg-onscreen']) root.removeAttribute(name)
      panel.removeAttribute('style')
      stages.forEach((stage) => (stage.hidden = false))
      gates.forEach((_, n) => sleep(n))
      desk?.material.emissiveMap?.dispose()
      desk?.material.dispose()
      sectors.dispose()
      endcap.dispose()
      outside.dispose()
      hall?.dispose()
      dustGeometry.dispose()
      dustMap.dispose()
      for (const texture of kit.textures) texture.dispose()
      environment.dispose()
    },
  }
}
