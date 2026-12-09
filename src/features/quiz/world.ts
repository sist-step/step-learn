/// <reference lib="dom" />

import {
  ACESFilmicToneMapping,
  Color,
  FogExp2,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  PerspectiveCamera,
  PointLight,
  Scene,
  SpotLight,
  Vector2,
  WebGLRenderTarget,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { buildGame, coarse, type View } from './world-game'
import { HALL, createEnvironment, createHall, createKit, createOutside } from './world-station'

const still = matchMedia('(prefers-reduced-motion: reduce)')

// ---------------------------------------------------------------- 結果: メインコアの前に並ぶ星

/** 星が 1 つずつ灯る間隔と、灯るまでの時間（秒） */
const STAR_EVERY = 0.55
const STAR_POP = 0.6

/**
 * 結果の 3D。メインコアの前の台に星を 3 つ並べ、取れた数だけ金色に灯す。合格なら、コアが明るく動き出す。
 * 星の数は、画面の文字（features/quiz/components/quiz.tsx の GameResult）でも伝えている
 */
function buildResult(host: HTMLElement, renderer: WebGLRenderer, lite: boolean): View {
  const stars = Number(host.dataset.stars ?? 0)
  const passed = host.dataset.passed !== undefined
  const kit = createKit()
  const environment = createEnvironment(renderer)
  const scene = new Scene()
  scene.background = new Color(0x04070a)
  scene.fog = new FogExp2(0x070b10, 0.03)
  scene.environment = environment.texture
  scene.environmentIntensity = 0.7
  const camera = new PerspectiveCamera(36, 2, 0.1, 1400)
  const hall = createHall(kit, true)
  const outside = createOutside(kit)
  outside.group.rotation.y = -Math.PI / 2
  outside.group.position.set(0, 0, -HALL.depth)
  scene.add(hall.group, outside.group)

  const tone = passed ? 0x5fe2ff : 0xff7a2e
  hall.plasma.emissive.setHex(tone)
  scene.add(new HemisphereLight(0xa9bccd, 0x1a1512, 0.3))
  const core = new PointLight(tone, 0, 24, 1.6)
  core.position.set(0, 2.9, HALL.core)
  const fill = new PointLight(0xfff0dc, 30, 24, 1.8)
  fill.position.set(0, HALL.height - 1.2, -3)
  const key = new SpotLight(0xfff3e2, 60, 14, 0.7, 0.6, 1.6)
  key.position.set(1.8, 4.4, HALL.desk + 4.2)
  key.target.position.set(0, 1.4, HALL.desk)
  key.castShadow = !lite
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.bias = -0.0005
  scene.add(core, fill, key, key.target)

  let back = 3
  return {
    scene,
    camera,
    update(time) {
      hall.stars.forEach((star, i) => {
        const on = i < stars
        // 取れた星は、左から順に、ふくらんでから元の大きさに落ち着く
        const t = Math.min(1, Math.max(0, (time - 0.5 - i * STAR_EVERY) / STAR_POP))
        const lit = on && t > 0
        star.material = lit ? kit.gold : kit.dull
        star.scale.setScalar(lit ? 1 + Math.sin(t * Math.PI) * 0.28 : 0.9)
        star.rotation.y = lit ? (1 - t) ** 2 * Math.PI * 2 + Math.sin(time * 0.8 + i) * 0.16 : 0
      })
      const pulse = 0.75 + 0.25 * Math.sin(time * (passed ? 3.1 : 1.4)) ** 2
      core.intensity = (passed ? 20 : 12) * pulse
      hall.plasma.emissiveIntensity = (passed ? 2.4 : 1.2) * pulse
      hall.rings.forEach((ring, i) => {
        ring.rotation.z = time * (passed ? 0.9 + i * 0.35 : 0.1)
        ring.rotation.x = Math.PI / 2 + (i - 1) * 0.5 + (passed ? Math.sin(time * 0.6 + i * 2) * 0.35 : 0)
      })
      const sway = Math.sin(time * 0.22)
      camera.position.set(sway * 0.5, 1.62 + Math.sin(time * 0.31) * 0.04, HALL.desk + back)
      camera.lookAt(sway * 0.12, 1.5, HALL.desk)
    },
    frame(aspect) {
      // 3 つの星が、横にも縦にも収まる所までさがる
      const half = Math.tan((camera.fov * Math.PI) / 360)
      back = Math.min(4.4, Math.max(1.5 / (half * aspect), 0.82 / half) * 1.12)
    },
    stop() {
      hall.dispose()
      outside.dispose()
      for (const texture of kit.textures) texture.dispose()
      environment.dispose()
    },
  }
}

// ---------------------------------------------------------------- 描画

type World = { host: HTMLElement; destroy: () => void }
const worlds = new Set<World>()

function dispose(root: Object3D) {
  const materials = new Set<Material>()
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return
    ;(node.geometry as BufferGeometry).dispose()
    for (const material of [node.material].flat() as Material[]) materials.add(material)
  })
  for (const material of materials) material.dispose()
}

/** 1 画面ぶんの絵を描くのにかかってよい時間（秒）と、それを何フレーム続けて超えたら画質を下げるか */
const SLOW = 1 / 26
const SLOW_FRAMES = 70
/** 1 回の mousemove で動いた量（px）がこれ以上なら、マウスの動きではなく、カーソルが飛んだものとして捨てる */
const JUMP = 260
/** 画面の細かさ（端末の画素の何倍まで描くか）を、重いときに下げていく段 */
const SHARPNESS = [1.5, 1, 0.75] as const

/**
 * カメラのレンズを通したように、画面の四隅を少し暗くし、色をわずかにずらし、細かいざらつきを乗せる。
 * 色を画面用に直したあと（OutputPass のあと）に掛けるのは、暗い所でもざらつきが同じ強さで見えるようにするため
 */
const LENS = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float time;
    varying vec2 vUv;
    void main() {
      vec2 off = vUv - 0.5;
      float edge = dot(off, off);
      vec2 shift = off * edge * 0.007;
      vec3 color = vec3(texture2D(tDiffuse, vUv + shift).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - shift).b);
      color *= 1.0 - smoothstep(0.12, 0.62, edge) * 0.5;
      float grain = fract(sin(dot(gl_FragCoord.xy + fract(time) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      gl_FragColor = vec4(color + grain * 0.022, 1.0);
    }`,
}

function create(host: HTMLElement): World | null {
  const take = host.dataset.qgWorld === 'take'
  // タッチの端末では、はじめから影とにじみを付けない。スマホやタブレットでは、付けると歩く動きがかくつくため
  const lite = coarse.matches
  // 世界を組み立てる前に作るのは、WebGL を使えない端末で、組み立てた世界と画面の見張りを残したまま失敗しないようにするため
  const renderer = new WebGLRenderer({ antialias: lite })
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.92
  renderer.shadowMap.enabled = !lite
  let view: View | null = null
  try {
    view = take ? buildGame(host, renderer, lite) : buildResult(host, renderer, lite)
  } finally {
    if (!view) renderer.dispose()
  }
  if (!view) return null
  const canvas = renderer.domElement
  canvas.classList.add('qg-world-canvas')
  if (view.key) {
    canvas.tabIndex = 0
    canvas.setAttribute(
      'aria-label',
      'ゲームの画面。W A S D キーか矢印キーで歩きます。ゲートの端末の前で E キーを押すと、問題が開きます。N キーを押すと、離れていても、いま答える問題が開きます',
    )
  } else canvas.setAttribute('aria-hidden', 'true')
  host.append(canvas)
  const { scene, camera } = view

  // 明るい所のまわりに光をにじませる。にじませるのは、画面の明るさの上限を超えた所（照明・端末の画面・ロックの表示灯）だけ
  let composer: EffectComposer | null = null
  const lens = new ShaderPass(LENS)
  if (!lite) {
    composer = new EffectComposer(renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }))
    composer.addPass(new RenderPass(scene, camera))
    composer.addPass(new UnrealBloomPass(new Vector2(1, 1), 0.24, 0.55, 1))
    composer.addPass(new OutputPass())
    composer.addPass(lens)
  }
  let sharp = 0
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = host
    if (!w || !h) return
    const ratio = Math.min(devicePixelRatio, SHARPNESS[sharp])
    renderer.setPixelRatio(ratio)
    renderer.setSize(w, h, false)
    composer?.setPixelRatio(ratio)
    composer?.setSize(w, h)
    camera.aspect = w / h
    view.frame(camera.aspect)
    camera.updateProjectionMatrix()
  }
  let time = 0
  let last = performance.now()
  let slow = 0
  const loop = () => {
    const now = performance.now()
    const took = (now - last) / 1000
    const dt = Math.min(0.05, took)
    last = now
    time += dt
    view.update(time, dt)
    lens.uniforms.time.value = time
    if (composer) composer.render(dt)
    else renderer.render(scene, camera)
    // 重い端末では、画面の細かさを下げ、それでも重ければ、影とにじみをやめる。歩く動きがかくつくより、絵が粗いほうが遊びやすいため
    slow = took > SLOW ? slow + 1 : 0
    if (slow < SLOW_FRAMES) return
    slow = 0
    if (sharp < SHARPNESS.length - 1) sharp++
    else if (composer) {
      composer.dispose()
      composer = null
      renderer.shadowMap.enabled = false
      scene.traverse((node) => {
        if (node instanceof Mesh) for (const material of [node.material].flat() as Material[]) material.needsUpdate = true
      })
    } else return
    resize()
  }
  const sizes = new ResizeObserver(resize)
  sizes.observe(host)
  // 見えていない間は止めるのは、ふりかえりを読んでいる間も描き続けて、電池を減らさないようにするため
  const seen = new IntersectionObserver(([entry]) => {
    last = performance.now()
    slow = 0
    renderer.setAnimationLoop(entry.isIntersecting ? loop : null)
  })
  seen.observe(host)

  // 視点: マウスを画面に閉じ込めている間は、動かした分だけ回す。
  // 閉じ込めていないとき（タッチ端末や、Esc で外したあと）も見まわせるように、押したままなぞった分でも回す
  let drag: { id: number; x: number; y: number } | null = null
  /** 押してから離すまでに動かした量（px）。なぞったあとの click を、押したことにしないために使う */
  let dragged = 0
  /** 最後に押したのが指か。click からは分からないブラウザがあるので、pointerdown で覚える */
  let touch = false
  const locked = () => document.pointerLockElement === canvas
  canvas.addEventListener('click', () => {
    if (dragged <= 8) view.tap?.(touch)
  })
  // 固定した直後の mousemove は、固定する前のカーソルの位置との差を運んでくるブラウザがあり、そのまま回すと視点が天井まで飛ぶ。
  // pointerlockchange を待って捨てないのは、その差が pointerlockchange より先に届くことがあるため
  let fresh = true
  const onMouse = (e: MouseEvent) => {
    if (!locked()) fresh = true
    else if (fresh) fresh = false
    else if (Math.abs(e.movementX) < JUMP && Math.abs(e.movementY) < JUMP) view.look?.(e.movementX, e.movementY)
  }
  const onDrag = (e: PointerEvent) => {
    if (e.type === 'pointerdown') {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
      dragged = 0
      touch = e.pointerType === 'touch'
    } else if (drag && e.pointerId === drag.id) {
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (e.type === 'pointermove' && !locked()) {
        dragged += Math.abs(dx) + Math.abs(dy)
        view.look?.(dx * 1.6, dy * 1.6)
      }
      drag = e.type === 'pointermove' ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null
    }
  }
  if (view.look) {
    document.addEventListener('mousemove', onMouse)
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) canvas.addEventListener(type, onDrag)
  }
  // キャンバスにフォーカスがあるときだけにしないのは、ゲームの途中でボタンを押したあとなどに、画面をクリックし直さないと歩けなくなるため。
  // 端末を開いている間は、view.key が Esc のほかを受け取らないので、入力欄のキー操作は奪わない
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    const down = e.type === 'keydown'
    // ボタンにフォーカスがあるときの Enter とスペースは、そのボタンを押すために残す
    if (down && (e.code === 'Enter' || e.code === 'Space') && (e.target as Element).closest?.('button, a')) return
    if (view.key?.(e.code, down)) e.preventDefault()
  }
  const release = () => view.release?.()
  if (view.key) {
    document.addEventListener('keydown', onKey)
    document.addEventListener('keyup', onKey)
    addEventListener('blur', release)
  }

  resize()
  loop()
  host.dataset.ready = ''
  return {
    host,
    destroy() {
      renderer.setAnimationLoop(null)
      sizes.disconnect()
      seen.disconnect()
      view.stop()
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('keyup', onKey)
      removeEventListener('blur', release)
      document.removeEventListener('mousemove', onMouse)
      dispose(scene)
      composer?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      delete host.dataset.ready
    },
  }
}

/** 再読み込みなしの遷移で画面から消えた 3D の世界を片付ける */
export function releaseDetachedQuizWorlds() {
  for (const world of worlds) {
    if (world.host.isConnected) continue
    world.destroy()
    worlds.delete(world)
  }
}

/** 小テストのゲームの見た目の枠（[data-qg-world]）に、3D の世界を描く。WebGL を使えなければ、枠に data-flat を付けて、問題を一覧で出す（quiz-game.css） */
export function mountQuizWorld(host: HTMLElement) {
  // data-flat は、3D を描けなかった枠。もう一度 3D にはしない
  if (still.matches || host.dataset.ready !== undefined || host.dataset.flat !== undefined) return
  try {
    const world = create(host)
    if (world) worlds.add(world)
    else host.dataset.flat = ''
  } catch {
    host.querySelector('.qg-world-canvas')?.remove()
    host.dataset.flat = ''
  }
}
