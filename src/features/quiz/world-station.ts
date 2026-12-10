/// <reference lib="dom" />

import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  Object3D,
  Path,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  Shape,
  TorusGeometry,
  Vector3,
  type Material,
  type MeshStandardMaterialParameters,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  BULK,
  DOORWAY,
  DOOR_HEIGHT,
  EAVE,
  HALF,
  HALL,
  HEIGHT,
  LOFT,
  ROOF,
  loftSide,
  perchesOf,
  slabsOf,
  worldOf,
  yawOf,
  type Place,
  type Room,
  type Stage,
  type Tube,
  type TubeLook,
  type Wall,
} from './world-layout'
import {
  brushed,
  crate,
  door,
  enamel,
  grate,
  hazard,
  keys,
  lamp,
  planet,
  plating,
  seeded,
  sheet,
  stars,
  textureOf,
  tread,
  type Surface,
} from './world-textures'

// 宇宙ステーションの形。間取り（world-layout.ts）のとおりに、通路・部屋・ゲートと、いちばん奥のメインコアの部屋を作る。長さの単位は m

type Triple = [number, number, number]
type Point = [number, number]
type Paper = CanvasRenderingContext2D

const DOOR_WIDTH = 1.42
const DOOR_SLIDE = 1.3

const SIDES = [-1, 1] as const

/** 歩いて通り抜けられないもの（円で近似する）。top があれば、その高さの上に乗れる（木箱と筒） */
export type Solid = { x: number; z: number; r: number; top?: number }

// ---------------------------------------------------------------- 材質

type Kit = {
  wall: Material
  dado: Material
  hull: Material
  ceiling: Material
  floor: Material
  deck: Material
  steel: Material
  frame: Material
  pipe: Material
  pipeWhite: Material
  rubber: Material
  hazard: Material
  grate: Material
  door: Material
  crates: Material[]
  canister: Material
  glass: Material
  lamp: Material
  strip: Material
  cool: Material
  keys: Material
  red: MeshStandardMaterial
  green: MeshStandardMaterial
  amber: Material
  arrow: Material
  stencil: Material
  space: Material
  planet: Material
  moon: Material
  gold: Material
  dull: Material
  textures: Texture[]
}

function wornText(width: number, height: number, seed: number, draw: (paper: Paper) => void) {
  const paper = sheet(width, height)
  draw(paper)
  // 塗料がところどころ はげたように、小さな穴をあける
  const rand = seeded(seed)
  paper.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 900; i++) {
    paper.fillStyle = `rgb(0 0 0 / ${0.3 + rand() * 0.7})`
    paper.beginPath()
    paper.ellipse(rand() * width, rand() * height, 0.6 + rand() * rand() * 7, 0.6 + rand() * 2.4, rand() * 3, 0, Math.PI * 2)
    paper.fill()
  }
  return textureOf(paper, true, false)
}

export function createKit(): Kit {
  const textures: Texture[] = []
  const keep = <T extends Texture>(texture: T) => {
    textures.push(texture)
    return texture
  }
  const solid = (surface: Surface, color: number, extra: MeshStandardMaterialParameters = {}) => {
    keep(surface.map)
    keep(surface.normalMap)
    keep(surface.orm)
    return new MeshStandardMaterial({
      map: surface.map,
      normalMap: surface.normalMap,
      roughnessMap: surface.orm,
      metalnessMap: surface.orm,
      aoMap: surface.orm,
      roughness: 1,
      metalness: 1,
      color,
      ...extra,
    })
  }
  const lit = (color: number, intensity: number, extra: MeshStandardMaterialParameters = {}) =>
    new MeshStandardMaterial({ color: 0x050608, roughness: 0.35, emissive: color, emissiveIntensity: intensity, ...extra })
  const decal = (map: Texture) =>
    new MeshStandardMaterial({
      map: keep(map),
      transparent: true,
      roughness: 0.62,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })

  const light = plating({ seed: 11, cols: 2, rows: 2, base: [158, 163, 164], grime: 0.6 })
  const dark = plating({ seed: 23, cols: 2, rows: 2, base: [92, 104, 116], chips: 0.7, grime: 0.8 })
  const heavy = plating({ seed: 37, cols: 2, rows: 2, base: [84, 90, 98], bolt: 7, chips: 0.8, grime: 0.9, detail: false })
  const roof = plating({ seed: 41, cols: 2, rows: 2, base: [70, 76, 84], bolt: 3, chips: 0.3, grime: 0.5 })
  const plain = enamel(53)
  const steel = brushed(61)
  const box = crate(71)
  // 星空は筒の内側に、左右を折り返しながら 2 回貼る。1 回だと横に伸び、折り返さないと継ぎ目に線が出るため
  const sky = stars(149)
  sky.wrapS = MirroredRepeatWrapping
  sky.repeat.set(2, 1)
  const globe = keep(planet(151))
  return {
    wall: solid(light, 0xffffff),
    dado: solid(dark, 0xffffff),
    hull: solid(heavy, 0xffffff),
    ceiling: solid(roof, 0xffffff),
    floor: solid(tread(83), 0xffffff),
    deck: solid(heavy, 0x8d949c),
    steel: solid(steel, 0xffffff),
    frame: solid(plain, 0x3a444f),
    pipe: solid(plain, 0xb4602c),
    pipeWhite: solid(plain, 0xc9ced2),
    rubber: new MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.72 }),
    hazard: solid(hazard(97), 0xffffff),
    grate: solid(grate(101), 0xffffff),
    door: solid(door(113), 0xffffff),
    crates: [solid(box, 0x76845a), solid(box, 0xb9692e), solid(box, 0x7f8a94)],
    canister: solid(plain, 0xc1702a),
    glass: new MeshPhysicalMaterial({
      color: 0xa8cde0,
      roughness: 0.05,
      metalness: 0,
      transparent: true,
      opacity: 0.14,
      envMapIntensity: 1.6,
      side: DoubleSide,
      depthWrite: false,
    }),
    lamp: lit(0xfff0dc, 2.6, { emissiveMap: keep(lamp()) }),
    strip: lit(0xf6f0e4, 2.1),
    cool: lit(0x58d6ee, 2.4),
    keys: lit(0xffffff, 1.1, { emissiveMap: keep(keys(127)) }),
    red: lit(0xff2a1c, 3.4),
    green: lit(0x38ff7a, 3),
    amber: lit(0xffa630, 2.4),
    arrow: decal(
      wornText(512, 256, 131, (paper) => {
        paper.fillStyle = 'rgb(222 226 228 / 0.9)'
        for (let k = 0; k < 3; k++) {
          const y = 14 + k * 40
          paper.beginPath()
          paper.moveTo(256, y)
          paper.lineTo(356, y + 52)
          paper.lineTo(356, y + 84)
          paper.lineTo(256, y + 32)
          paper.lineTo(156, y + 84)
          paper.lineTo(156, y + 52)
          paper.closePath()
          paper.fill()
        }
        paper.font = '800 64px system-ui, sans-serif'
        paper.textAlign = 'center'
        paper.fillText('GATE', 256, 244)
      }),
    ),
    stencil: decal(
      wornText(1024, 256, 137, (paper) => {
        paper.fillStyle = 'rgb(32 38 46 / 0.86)'
        paper.font = '800 120px system-ui, sans-serif'
        paper.textBaseline = 'middle'
        paper.fillText('STEP STATION', 24, 96)
        paper.font = '600 44px system-ui, sans-serif'
        paper.fillText('ORBITAL LEARNING LAB ／ 軌道学習ラボ', 28, 210)
        paper.fillStyle = 'rgb(176 44 36 / 0.9)'
        paper.fillRect(24, 168, 880, 8)
      }),
    ),
    space: new MeshBasicMaterial({ map: keep(sky), fog: false, side: BackSide }),
    planet: new MeshBasicMaterial({ map: globe, transparent: true, fog: false }),
    moon: new MeshBasicMaterial({ map: globe, color: 0xcdb9a2, transparent: true, fog: false }),
    gold: new MeshStandardMaterial({
      color: 0xffc247,
      metalness: 1,
      roughness: 0.2,
      envMapIntensity: 2.4,
      emissive: 0xff8a14,
      emissiveIntensity: 0.16,
      normalMap: steel.normalMap,
    }),
    dull: new MeshStandardMaterial({ color: 0x262b32, metalness: 1, roughness: 0.55, normalMap: steel.normalMap }),
    textures,
  }
}

/** 金属に映りこむ、まわりの明かり。通路の照明と同じ並びの光る板を、暗い箱の中に置いて写す */
export function createEnvironment(renderer: WebGLRenderer) {
  const room = new Scene()
  const walls = new Mesh(new BoxGeometry(12, 6, 24), new MeshBasicMaterial({ color: 0x0b0f14, side: BackSide }))
  room.add(walls)
  const panel = (color: Color, w: number, h: number, at: Triple, turn: Triple) => {
    const mesh = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color, side: DoubleSide }))
    mesh.position.set(...at)
    mesh.rotation.set(...turn)
    room.add(mesh)
  }
  for (const z of [-8, -2.6, 2.6, 8]) panel(new Color(9, 8.4, 7.6), 2.2, 0.8, [0, 2.95, z], [Math.PI / 2, 0, 0])
  for (const s of SIDES) {
    panel(new Color(3.4, 3.3, 3.1), 0.3, 22, [s * 3.6, 2.4, 0], [Math.PI / 2, 0, 0])
    panel(new Color(0.3, 1.4, 1.8), 0.2, 22, [s * 2, -2.9, 0], [Math.PI / 2, 0, 0])
  }
  panel(new Color(0.5, 0.56, 0.62), 12, 6, [0, 0, -11.9], [0, 0, 0])
  const maker = new PMREMGenerator(renderer)
  const target = maker.fromScene(room, 0.03)
  maker.dispose()
  room.traverse((node) => {
    if (!(node instanceof Mesh)) return
    ;(node.geometry as BufferGeometry).dispose()
    ;(node.material as Material).dispose()
  })
  return target
}

// ---------------------------------------------------------------- 形を作る道具

const helper = new Object3D()
const A = new Vector3()
const B = new Vector3()
const C = new Vector3()
const N = new Vector3()
const U = new Vector3()
const V = new Vector3()
const UP = new Vector3(0, 1, 0)
const AHEAD = new Vector3(0, 0, -1)

function moved<T extends BufferGeometry>(geometry: T, at: Triple = [0, 0, 0], turn: Triple = [0, 0, 0]) {
  helper.position.set(...at)
  helper.rotation.set(...turn)
  helper.scale.set(1, 1, 1)
  helper.updateMatrix()
  geometry.applyMatrix4(helper.matrix)
  return geometry
}

const box = (w: number, h: number, d: number, at: Triple, turn?: Triple) => moved(new BoxGeometry(w, h, d), at, turn)

/** 4 つの角を結んだ面。toward の側を表にする */
function face(a: Triple, b: Triple, c: Triple, d: Triple, toward: Triple, own = false) {
  A.set(...a)
  N.crossVectors(B.set(...b).sub(A), C.set(...c).sub(A))
  const flip = N.dot(V.set(...toward)) < 0
  const [p, q, r, s] = flip ? [a, d, c, b] : [a, b, c, d]
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([...p, ...q, ...r, ...p, ...r, ...s]), 3))
  const uv = flip ? [0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0] : [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]
  geometry.setAttribute('uv', new BufferAttribute(own ? new Float32Array(uv) : new Float32Array(12), 2))
  geometry.computeVertexNormals()
  return geometry
}

/** 文字や矢印を貼る面。center を中心に、normal を表、up を文字の上にして置く */
function label(center: Triple, normal: Triple, up: Triple, w: number, h: number) {
  const n = new Vector3(...normal)
  const v = new Vector3(...up).multiplyScalar(h / 2)
  const u = new Vector3(...up).cross(n).multiplyScalar(w / 2)
  const at = (su: number, sv: number): Triple => [
    center[0] + u.x * su + v.x * sv,
    center[1] + u.y * su + v.y * sv,
    center[2] + u.z * su + v.z * sv,
  ]
  return face(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), normal, true)
}

/** 管。axis の向きに寝かせる。模様は、長さと太さに合わせて繰り返す */
function tube(r: number, length: number, at: Triple, axis: 'x' | 'y' | 'z' = 'z', sides = 14) {
  const geometry = new CylinderGeometry(r, r, length, sides, 1, true)
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(r * 2 * Math.PI)), uv.getY(i) * length)
  const turn: Record<typeof axis, Triple> = { x: [0, 0, Math.PI / 2], y: [0, 0, 0], z: [Math.PI / 2, 0, 0] }
  return moved(geometry, at, turn[axis])
}

function outline<T extends Path>(points: Point[], into: T) {
  points.forEach(([x, y], i) => (i ? into.lineTo(x, y) : into.moveTo(x, y)))
  into.closePath()
  return into
}

/** 断面（x・y）を z の向きへ押し出した形。holes の形の穴をあける。z0 から奥（−z）へ depth だけ伸びる */
function extrude(points: Point[], holes: Point[][], depth: number, z0: number, bevel = 0) {
  const shape = outline(points, new Shape())
  for (const hole of holes) shape.holes.push(outline(hole, new Path()))
  const geometry = new ExtrudeGeometry(shape, {
    depth: depth - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  })
  return geometry.translate(0, 0, z0 - depth + bevel)
}

/**
 * 面の向きから、模様の貼り方（UV）を決める。tile は模様 1 枚分の長さ、shift は模様をずらす長さ。
 * 形が持っている UV を使わないのは、箱や押し出しの UV は面ごとに 0〜1 で、大きさの違う面で模様の細かさがばらばらになるため
 */
function project(geometry: BufferGeometry, tile: number, shift: Point) {
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i < position.count; i += 3) {
    A.fromBufferAttribute(position, i)
    B.fromBufferAttribute(position, i + 1)
    C.fromBufferAttribute(position, i + 2)
    N.crossVectors(B.clone().sub(A), C.clone().sub(A)).normalize()
    // 模様の上を、床と天井では通路の奥、壁では上に向ける。文字の入った模様が、どの壁でも正しい向きで読めるようにするため
    const base = Math.abs(N.y) > 0.9 ? AHEAD : UP
    V.copy(base).addScaledVector(N, -base.dot(N)).normalize()
    U.crossVectors(V, N)
    for (const [k, p] of [A, B, C].entries()) uv.setXY(i + k, (p.dot(U) + shift[0]) / tile, (p.dot(V) + shift[1]) / tile)
  }
}

/** 同じ材質の形を 1 つにまとめる。区画ごとに何十もの部品を別々に描くと、描く回数が増えて重くなるため */
class Batch {
  private readonly parts = new Map<Material, BufferGeometry[]>()
  private frame = new Matrix4()

  /** build の中で足す形を、at へ動かし、y 軸のまわりに turn だけ回して置く。入れ子にできる */
  within(at: Triple, turn: number, build: () => void) {
    const outer = this.frame
    helper.position.set(...at)
    helper.rotation.set(0, turn, 0)
    helper.scale.set(1, 1, 1)
    helper.updateMatrix()
    this.frame = outer.clone().multiply(helper.matrix)
    build()
    this.frame = outer
  }

  /** tile が 0 なら、形が持っている UV をそのまま使う */
  add(material: Material, geometry: BufferGeometry, tile = 1, shift: Point = [0, 0]) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    if (flat !== geometry) geometry.dispose()
    if (tile > 0) project(flat, tile, shift)
    for (const name of Object.keys(flat.attributes))
      if (name !== 'position' && name !== 'normal' && name !== 'uv') flat.deleteAttribute(name)
    // 模様の向きを決めたあとで動かすのは、回して置いた部品でも、模様が部品の向きにそろうようにするため
    flat.applyMatrix4(this.frame)
    this.parts.set(material, [...(this.parts.get(material) ?? []), flat])
    return this
  }

  build(): Part[] {
    return [...this.parts].map(([material, list]) => {
      const geometry = mergeGeometries(list)
      for (const part of list) part.dispose()
      return { geometry, material }
    })
  }
}

type Part = { geometry: BufferGeometry; material: Material }

function meshes(parts: Part[], shadows = true) {
  const group = new Group()
  for (const { geometry, material } of parts) {
    const mesh = new Mesh(geometry, material)
    const glowing = material instanceof MeshStandardMaterial && material.emissiveIntensity > 1
    mesh.castShadow = shadows && !glowing && !material.transparent
    mesh.receiveShadow = shadows && !glowing
    group.add(mesh)
  }
  return group
}

// ---------------------------------------------------------------- 通路と部屋に共通の形

const section = (grow: number): Point[] => [
  [-HALF - grow, -grow],
  [HALF + grow, -grow],
  [HALF + grow, EAVE + grow * 0.4],
  [ROOF + grow * 0.4, HEIGHT + grow],
  [-ROOF - grow * 0.4, HEIGHT + grow],
  [-HALF - grow, EAVE + grow * 0.4],
]

const RIB_INNER: Point[] = [
  [-2.56, 0.035],
  [2.56, 0.035],
  [2.56, 2.41],
  [1.89, 3.16],
  [-1.89, 3.16],
  [-2.56, 2.41],
]

const DOOR_HOLE: Point[] = [
  [-DOORWAY, -0.05],
  [DOORWAY, -0.05],
  [DOORWAY, 2.5],
  [1, 2.8],
  [-1, 2.8],
  [-DOORWAY, 2.5],
]

const DOOR_FRAME: Point[] = [
  [-1.52, -0.08],
  [1.52, -0.08],
  [1.52, 2.6],
  [1.1, 3.02],
  [-1.1, 3.02],
  [-1.52, 2.6],
]

const shifted = (points: Point[], dx: number): Point[] => points.map(([x, y]) => [x + dx, y])

/** 天井の明かり。power は明るさ、reach は届く距離 */
export type Lamp = { x: number; y: number; z: number; power: number; reach: number }
/** 部品を作りながら集める、ぶつかるものと明かり。位置は、その部品の中の位置 */
type Extras = { solids: Solid[]; lamps: Lamp[] }

/** 隔壁（扉の開口つきの壁）と、扉の枠・足もとの板・表示灯の台。z は隔壁の真ん中の位置 */
function bulkhead(batch: Batch, kit: Kit, z: number) {
  batch.add(kit.hull, extrude(section(0.1), [DOOR_HOLE], BULK, z + BULK / 2), 1.5)
  batch.add(kit.steel, extrude(DOOR_FRAME, [DOOR_HOLE], BULK + 0.16, z + BULK / 2 + 0.08), 0.7)
  batch.add(kit.hazard, box(DOORWAY * 2, 0.05, BULK + 0.3, [0, 0, z]), 0.5)
  for (const front of SIDES) {
    const at = z + front * (BULK / 2 + 0.02)
    for (const s of SIDES) batch.add(kit.frame, box(0.2, 1.9, 0.05, [s * 1.76, 1.45, at]), 0.8)
    batch.add(kit.frame, box(1.7, 0.42, 0.07, [0, 3.12, at]), 0.8)
  }
}

/** 開かない扉。隔壁の真ん中を原点に、部屋の中を −z として作る */
function sealedInto(batch: Batch, kit: Kit) {
  bulkhead(batch, kit, 0)
  batch.add(kit.door, box(DOORWAY * 2, 2.84, 0.2, [0, 1.42, 0]), 1.42, [1.3, 0])
  batch.add(kit.hull, box(HALF * 2 + 0.2, HEIGHT + 0.2, 0.1, [0, HEIGHT / 2, BULK / 2 + 0.05]), 1.5)
  for (const s of SIDES) batch.add(kit.red, box(0.085, 1.7, 0.03, [s * 1.76, 1.45, -BULK / 2 - 0.05]), 0)
}

/** 端末の、動かない部分（台・柱・キーボード・画面の枠）。端末の足もとを原点、手前を +z として作る */
function terminalParts(kit: Kit): [Material, BufferGeometry, number][] {
  const lean = -0.22
  const head: Triple = [0, 1.42, -0.02]
  return [
    [kit.steel, box(0.6, 0.08, 0.5, [0, 0.04, 0]), 0.6],
    [kit.frame, moved(new RoundedBoxGeometry(0.36, 0.9, 0.26, 2, 0.03), [0, 0.53, -0.02]), 0.8],
    [kit.cool, box(0.03, 0.56, 0.012, [0, 0.52, 0.112]), 0],
    [kit.frame, moved(new RoundedBoxGeometry(0.84, 0.06, 0.34, 2, 0.02), [0, 1, 0.14], [0.36, 0, 0]), 0.8],
    [kit.keys, moved(label([0, 0, 0], [0, 1, 0], [0, 0, -1], 0.74, 0.26), [0, 1.032, 0.151], [0.36, 0, 0]), 0],
    [kit.frame, moved(new RoundedBoxGeometry(0.94, 0.64, 0.1, 2, 0.025), head, [lean, 0, 0]), 0.8],
    [kit.steel, box(0.1, 0.34, 0.1, [0, 1.12, -0.1], [lean, 0, 0]), 0.6],
    [kit.amber, box(0.05, 0.016, 0.016, [0.4, 1.08, 0.06], [lean, 0, 0]), 0],
  ]
}

/** 天井にはめこんだ照明の板 */
function lampPanel(batch: Batch, kit: Kit, x: number, y: number, z: number) {
  batch.add(kit.frame, box(1.72, 0.07, 0.64, [x, y - 0.035, z]), 0.8)
  batch.add(kit.lamp, moved(new PlaneGeometry(1.5, 0.44), [x, y - 0.074, z], [Math.PI / 2, 0, 0]), 0)
}

/** 木箱。上に乗れる。積んだ木箱（at の高さが 1 以上）は、下の木箱からはみ出さないように、小さめの円にする */
function crateInto(batch: Batch, kit: Kit, out: Extras, size: Triple, at: Triple, turn: number, tone: number) {
  batch.add(kit.crates[tone], moved(new RoundedBoxGeometry(...size, 2, 0.022), at, [0, turn, 0]), 0)
  out.solids.push({ x: at[0], z: at[2], r: at[1] < 1 ? 0.62 : 0.45, top: at[1] + size[1] / 2 })
}

function canisterInto(batch: Batch, kit: Kit, out: Extras, x: number, z: number) {
  batch.add(kit.canister, moved(new CylinderGeometry(0.27, 0.27, 0.96, 22), [x, 0.5, z]), 0.9)
  batch.add(kit.steel, moved(new CylinderGeometry(0.285, 0.285, 0.05, 22), [x, 0.04, z]), 0.6)
  batch.add(kit.steel, moved(new CylinderGeometry(0.285, 0.285, 0.05, 22), [x, 0.97, z]), 0.6)
  batch.add(kit.hazard, moved(new CylinderGeometry(0.276, 0.276, 0.16, 22, 1, true), [x, 0.66, z]), 0.4)
  out.solids.push({ x, z, r: 0.42, top: 1 })
}

/** 貨物のひとかたまり（木箱を 1〜3 個と、ときどき筒）。x・z のまわり 1.2 m ほどに収まる */
function cargoInto(batch: Batch, kit: Kit, out: Extras, rand: () => number, x: number, z: number) {
  const tone = () => Math.floor(rand() * 3)
  const turn = () => (rand() - 0.5) * 0.5
  crateInto(batch, kit, out, [1, 0.8, 0.8], [x, 0.4, z], turn(), tone())
  if (rand() < 0.55) crateInto(batch, kit, out, [0.78, 0.6, 0.72], [x + 0.03, 1.1, z + 0.04], turn(), tone())
  const along = rand() < 0.5 ? -1 : 1
  if (rand() < 0.6) crateInto(batch, kit, out, [0.9, 0.7, 0.74], [x + 0.04, 0.35, z + along * 1.04], turn(), tone())
  else if (rand() < 0.7) canisterInto(batch, kit, out, x - 0.1, z + along * 0.92)
}

// ---------------------------------------------------------------- 通路

/** 左の壁の窓（window の通路）。z の範囲と、高さの範囲 */
const WINDOW = { z0: -6.95, z1: -10.45, y0: 1.32, y1: 2.38, deep: 0.34 }
/** 窓の縦の桟の間隔（m） */
const MULLION = 1.17

/** 通路の窓。side の壁の、z が a〜b の範囲 */
type Pane = { side: number; a: number; b: number }

function panesOf(look: TubeLook, side: number, length: number): Pane[] {
  switch (look) {
    case 'window':
      return [{ side, a: WINDOW.z0, b: WINDOW.z1 }]
    case 'gallery':
      // 両側の壁を、端から端まで窓にする
      return SIDES.map((s) => ({ side: s, a: -1.5, b: -length + 1.5 }))
    case 'plain':
    case 'store':
      return []
  }
}

/** 骨組みと照明の位置（入口からの z）。骨組みは 4.2 m おきに立て、照明はそのあいだに付ける */
function tubeMarks(length: number) {
  const bays = Math.round((length - 1.2) / 4.2)
  return {
    ribs: Array.from({ length: bays }, (_, k) => -2.4 - k * 4.2),
    lamps: bays > 1 ? Array.from({ length: bays - 1 }, (_, k) => -4.5 - k * 4.2) : [-3.9],
  }
}

/** 通路。入口を原点にして、奥（−z）へ作る */
function tubeInto(batch: Batch, kit: Kit, out: Extras, { length, ends, look, side, toGate }: Tube) {
  const z0 = ends[0] === 'bulk' ? -BULK / 2 : 0
  const z1 = -length + (ends[1] === 'bulk' ? BULK / 2 : 0)
  const mid = (z0 + z1) / 2
  const run = z0 - z1
  const marks = tubeMarks(length)
  const panes = panesOf(look, side, length)
  /** 通気口のある側。窓の向かいの壁にする */
  const far = -side

  // 床: 真ん中は縞鋼板の通路、両わきは鉄板。境目に、足もとを照らす細い明かりを通す
  batch.add(kit.floor, face([-1.3, 0, z0], [1.3, 0, z0], [1.3, 0, z1], [-1.3, 0, z1], [0, 1, 0]), 0.8)
  for (const s of SIDES) {
    batch.add(kit.deck, face([s * 1.42, 0, z0], [s * HALF, 0, z0], [s * HALF, 0, z1], [s * 1.42, 0, z1], [0, 1, 0]), 1.3)
    batch.add(kit.steel, box(0.13, 0.03, run, [s * 1.36, 0.004, mid]), 0.5)
    batch.add(kit.cool, box(0.04, 0.012, run, [s * 1.36, 0.02, mid]), 0)
    for (const z of [-3.4, -11.6]) if (z > -length + 1.6) batch.add(kit.grate, box(0.62, 0.02, 1.5, [s * 2.16, 0.006, z]), 0.4)
  }

  // 壁: 腰の高さまでは濃い色の板、その上は明るい板。上の角は斜めに落として、照明の線を通す
  for (const s of SIDES) {
    batch.add(kit.dado, box(0.12, 1.15, run, [s * (HALF - 0.06), 0.575, mid]), 1.15)
    batch.add(kit.steel, box(0.07, 0.085, run, [s * (HALF - 0.15), 1.19, mid]), 0.6)
    const wall = (a: number, b: number, y0: number, y1: number) =>
      batch.add(kit.wall, face([s * HALF, y0, a], [s * HALF, y0, b], [s * HALF, y1, b], [s * HALF, y1, a], [-s, 0, 0]), 2.7, [0, -1.15])
    const pane = panes.find((p) => p.side === s)
    if (pane) {
      wall(z0, pane.a, 1.15, EAVE)
      wall(pane.b, z1, 1.15, EAVE)
      wall(pane.a, pane.b, 1.15, WINDOW.y0)
      wall(pane.a, pane.b, WINDOW.y1, EAVE)
    } else wall(z0, z1, 1.15, EAVE)
    batch.add(
      kit.ceiling,
      face([s * HALF, EAVE, z0], [s * HALF, EAVE, z1], [s * ROOF, HEIGHT, z1], [s * ROOF, HEIGHT, z0], [-s, -1, 0]),
      2.4,
    )
    // 斜めの面の真ん中を通る照明の線。面から少し浮かせた台の上に、光る帯をのせる
    const along: Point = [-s * 0.664, 0.747]
    const inward: Point = [-s * 0.747, -0.664]
    const line = (halfWidth: number, lift: number, z: [number, number]) => {
      const cx = s * 2.4 + inward[0] * lift
      const cy = 2.95 + inward[1] * lift
      const p = (k: number, at: number): Triple => [cx + along[0] * halfWidth * k, cy + along[1] * halfWidth * k, at]
      return face(p(-1, z[0]), p(-1, z[1]), p(1, z[1]), p(1, z[0]), [inward[0], inward[1], 0])
    }
    batch.add(kit.steel, line(0.11, 0.008, [z0, z1]), 0.6)
    batch.add(kit.strip, line(0.045, 0.016, [z0, z1]), 0)
  }
  batch.add(kit.ceiling, face([-ROOF, HEIGHT, z0], [ROOF, HEIGHT, z0], [ROOF, HEIGHT, z1], [-ROOF, HEIGHT, z1], [0, -1, 0]), 2)

  marks.lamps.forEach((z, i) => {
    lampPanel(batch, kit, 0, HEIGHT, z)
    // 実際の明かりは 1 つおきに置く。明かりを増やすと、描くのが重くなるため
    if (i % 2 === 0) out.lamps.push({ x: 0, y: 3.02, z, power: 20, reach: 15 })
  })
  for (const z of marks.ribs) batch.add(kit.frame, extrude(section(0.06), [RIB_INNER], 0.28, z + 0.14), 0.9)

  // 天井の配管とケーブル
  batch.add(kit.pipe, tube(0.07, run, [-1.66, 3.26, mid]), 0)
  batch.add(kit.pipeWhite, tube(0.045, run, [-1.44, 3.3, mid]), 0)
  for (let z = -1.2; z > z1 + 0.5; z -= 2.8) {
    batch.add(kit.steel, tube(0.086, 0.09, [-1.66, 3.26, z]), 0)
    batch.add(kit.steel, tube(0.058, 0.07, [-1.44, 3.3, z - 0.4]), 0)
  }
  batch.add(kit.steel, box(0.42, 0.022, run, [1.6, 3.2, mid]), 0.6)
  for (const [x, r] of [
    [1.46, 0.03],
    [1.55, 0.024],
    [1.64, 0.034],
    [1.74, 0.026],
  ])
    batch.add(kit.rubber, tube(r, run, [x, 3.212 + r, mid], 'z', 8), 0)
  for (const z of marks.ribs) for (const x of [1.41, 1.79]) batch.add(kit.steel, box(0.018, 0.2, 0.018, [x, 3.3, z]), 0.6)

  // 壁の設備: 配電箱と、長い通路には通気口。両側が窓の通路には、付ける壁がない
  const walled = panes.length < 2
  if (walled) {
    batch.add(kit.pipeWhite, moved(new RoundedBoxGeometry(0.14, 0.62, 0.46, 2, 0.015), [-far * 2.73, 1.8, marks.lamps[0]]), 0.8)
    batch.add(kit.steel, tube(0.022, 0.42, [-far * 2.75, 2.3, marks.lamps[0]], 'y', 8), 0)
    batch.add(kit.green, box(0.012, 0.028, 0.028, [-far * 2.656, 1.99, marks.lamps[0] + 0.12]), 0)
    batch.add(kit.amber, box(0.012, 0.028, 0.028, [-far * 2.656, 1.99, marks.lamps[0] + 0.04]), 0)
  }
  if (walled && marks.lamps.length > 1) {
    batch.add(kit.frame, box(0.03, 0.74, 1.34, [far * 2.785, 1.85, marks.lamps[1]]), 0.8)
    batch.add(kit.grate, box(0.05, 0.6, 1.2, [far * 2.775, 1.85, marks.lamps[1]]), 0.4)
  }
  if (walled && marks.lamps.length > 2) {
    // 壁にじかに書かないのは、壁の板の通気口と文字が重なって読めなくなるため。名前の板を 1 枚はさむ
    batch.add(kit.pipeWhite, box(0.024, 0.82, 2.7, [far * (HALF - 0.012), 1.86, marks.lamps[2]]), 0.7)
    batch.add(kit.stencil, label([far * (HALF - 0.026), 1.86, marks.lamps[2]], [-far, 0, 0], [0, 1, 0], 2.4, 0.6), 0)
  }
  if (toGate) batch.add(kit.arrow, label([0, 0.012, -3.3], [0, 1, 0], [0, 0, -1], 1.5, 0.75), 0)

  for (const { side, a, b } of panes) {
    const { y0, y1, deep } = WINDOW
    const inner = side * HALF
    const outer = side * (HALF + deep)
    // 窓のまわりの奥行き（壁の厚み）と、内側の枠
    batch.add(kit.steel, face([inner, y0, a], [inner, y0, b], [outer, y0, b], [outer, y0, a], [0, 1, 0]), 0.6)
    batch.add(kit.steel, face([inner, y1, a], [inner, y1, b], [outer, y1, b], [outer, y1, a], [0, -1, 0]), 0.6)
    batch.add(kit.steel, face([inner, y0, a], [outer, y0, a], [outer, y1, a], [inner, y1, a], [0, 0, -1]), 0.6)
    batch.add(kit.steel, face([inner, y0, b], [outer, y0, b], [outer, y1, b], [inner, y1, b], [0, 0, 1]), 0.6)
    const middle = (a + b) / 2
    const high = (y0 + y1) / 2
    for (const y of [y0 - 0.04, y1 + 0.04]) batch.add(kit.frame, box(0.07, 0.08, a - b + 0.16, [side * (HALF - 0.03), y, middle]), 0.8)
    for (const z of [a + 0.04, b - 0.04]) batch.add(kit.frame, box(0.07, y1 - y0 + 0.16, 0.08, [side * (HALF - 0.03), high, z]), 0.8)
    const bars = Math.round((a - b) / MULLION)
    for (let k = 1; k < bars; k++)
      batch.add(kit.frame, box(deep, y1 - y0, 0.07, [side * (HALF + deep / 2), high, a - ((a - b) / bars) * k]), 0.8)
    const pane = outer - side * 0.05
    batch.add(kit.glass, face([pane, y0, a], [pane, y0, b], [pane, y1, b], [pane, y1, a], [-side, 0, 0]), 0)
  }

  switch (look) {
    case 'plain':
    case 'window':
      break
    case 'gallery':
      // 窓の下に、腰かけて外を見られる長いす
      for (const s of SIDES)
        for (const z of [-length / 2 - 2.4, -length / 2 + 2.4]) {
          batch.add(kit.frame, moved(new RoundedBoxGeometry(0.5, 0.1, 1.9, 2, 0.03), [s * 2.36, 0.46, z]), 0.8)
          for (const k of SIDES) batch.add(kit.steel, box(0.42, 0.41, 0.08, [s * 2.36, 0.205, z + k * 0.8]), 0.6)
        }
      break
    case 'store': {
      const crates: [size: Triple, at: Triple, turn: number, tone: number][] = [
        [[1, 0.8, 0.8], [-2.08, 0.4, -7.3], 0.04, 0],
        [[0.78, 0.6, 0.72], [-2.1, 1.1, -7.26], 0.22, 2],
        [[0.9, 0.7, 0.74], [-2.06, 0.35, -8.34], -0.12, 1],
        [[0.86, 0.7, 0.8], [2.1, 0.35, -11.4], 0.1, 2],
      ]
      for (const [size, at, turn, tone] of crates) crateInto(batch, kit, out, size, at, turn, tone)
      for (const z of [-5.1, -5.8]) canisterInto(batch, kit, out, 2.24 - (z + 5.1) * 0.1, z)
      break
    }
  }
}

// ---------------------------------------------------------------- 部屋

const WALLS = ['south', 'north', 'west', 'east'] as const satisfies readonly Wall[]
/** 壁を、内側の面が +z を向くように作ってから、この角度だけ回して置く */
const WALL_TURNS: Record<Wall, number> = { north: 0, south: Math.PI, west: Math.PI / 2, east: -Math.PI / 2 }

/** 壁の真ん中の足もと（部屋の中の位置）・壁の長さと、開口の位置（Opening の at）を、壁に沿った位置に直す式 */
function wallFrame({ w, d }: Room, wall: Wall): { at: Triple; length: number; along: (at: number) => number } {
  switch (wall) {
    case 'north':
      return { at: [0, 0, -d], length: w, along: (at) => at }
    case 'south':
      return { at: [0, 0, 0], length: w, along: (at) => -at }
    case 'west':
      return { at: [-w / 2, 0, -d / 2], length: d, along: (at) => at - d / 2 }
    case 'east':
      return { at: [w / 2, 0, -d / 2], length: d, along: (at) => d / 2 - at }
  }
}

/** 部屋の壁 1 枚。開口の穴をあけ、腰板と、開口の枠（通路につながる穴）か開かない扉を付ける */
function wallInto(batch: Batch, kit: Kit, room: Room, wall: Wall, skin: Material) {
  const frame = wallFrame(room, wall)
  const holes = room.openings.filter((o) => o.wall === wall).map((o) => ({ u: frame.along(o.at), type: o.type }))
  const half = frame.length / 2
  batch.within(frame.at, WALL_TURNS[wall], () => {
    // 床より下から作るのは、足もとまである穴が壁のふちに重なると、穴として抜けないため
    const outline: Point[] = [
      [-half, -0.3],
      [half, -0.3],
      [half, room.h + 0.3],
      [-half, room.h + 0.3],
    ]
    batch.add(
      skin,
      extrude(
        outline,
        holes.map((hole) => shifted(section(hole.type === 'arch' ? 0 : 0.08), hole.u)),
        0.3,
        0,
      ),
      2.7,
      [0, -1.15],
    )
    // 腰板は、開口をよけて張る
    const cuts = holes.map((hole) => [hole.u - HALF - 0.14, hole.u + HALF + 0.14]).sort((a, b) => a[0] - b[0])
    const edges = [-half, ...cuts.flat(), half]
    for (let i = 0; i < edges.length; i += 2) {
      const run = edges[i + 1] - edges[i]
      if (run < 0.1) continue
      const at = (edges[i] + edges[i + 1]) / 2
      batch.add(kit.dado, box(run, 1.15, 0.12, [at, 0.575, 0.06]), 1.15)
      batch.add(kit.steel, box(run, 0.085, 0.07, [at, 1.19, 0.15]), 0.6)
    }
    for (const hole of holes) {
      switch (hole.type) {
        case 'arch':
          batch.add(kit.frame, extrude(shifted(section(0.06), hole.u), [shifted(RIB_INNER, hole.u)], 0.28, 0.14), 0.9)
          break
        case 'sealed':
          batch.within([hole.u, 0, 0], Math.PI, () => sealedInto(batch, kit))
          break
        case 'gate':
          break
      }
    }
  })
}

/** 部屋の真ん中から見た、開口のある向き */
const TOWARD: Record<Wall, Triple> = { north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] }

/** 部屋。南の壁の真ん中を原点にして、奥（−z）へ作る */
function roomInto(batch: Batch, kit: Kit, out: Extras, room: Room) {
  const { w, d, h, theme, openings } = room
  const hw = w / 2
  const rand = seeded(room.seed)
  const industrial = theme === 'bay' || theme === 'reactor'
  batch.add(kit.deck, face([-hw, 0, 0], [hw, 0, 0], [hw, 0, -d], [-hw, 0, -d], [0, 1, 0]), 1.6)
  batch.add(kit.ceiling, face([-hw, h, 0], [hw, h, 0], [hw, h, -d], [-hw, h, -d], [0, -1, 0]), 2.4)
  for (const wall of WALLS) wallInto(batch, kit, room, wall, industrial ? kit.hull : kit.wall)

  // 開口から部屋の真ん中へ、縞鋼板の通り道を敷く。高さを少しずつ変えるのは、重なった所がちらつかないようにするため
  const ways = openings.filter((o) => o.type !== 'sealed')
  ways.forEach((o, i) => {
    const y = 0.006 + i * 0.0015
    const strip = (x0: number, x1: number, a: number, b: number) =>
      batch.add(kit.floor, face([x0, y, a], [x1, y, a], [x1, y, b], [x0, y, b], [0, 1, 0]), 0.8)
    switch (o.wall) {
      case 'south':
        strip(o.at - 1.3, o.at + 1.3, 0, -d / 2 - 1.3)
        break
      case 'north':
        strip(o.at - 1.3, o.at + 1.3, -d / 2 + 1.3, -d)
        break
      case 'west':
      case 'east': {
        const s = o.wall === 'west' ? -1 : 1
        strip(Math.min(s * hw, s * -1.3), Math.max(s * hw, s * -1.3), -o.at + 1.3, -o.at - 1.3)
        // 横の開口が真ん中より奥にあるときは、真ん中の通り道をそこまで伸ばす
        if (o.at > d / 2) strip(-1.3, 1.3, -d / 2, -o.at - 1.3)
        break
      }
    }
  })

  // 四すみの柱と、天井のふちの照明の線
  for (const s of SIDES) {
    for (const z of [-0.24, -d + 0.24]) batch.add(kit.frame, box(0.48, h, 0.48, [s * (hw - 0.24), h / 2, z]), 0.9)
    batch.add(kit.strip, box(0.05, 0.05, d - 1.2, [s * (hw - 0.9), h - 0.03, -d / 2]), 0)
  }

  /** 開口から離れた所か。貨物を、通り道や端末の前に置かないために使う */
  const free = (x: number, z: number) =>
    openings.every((o) => {
      const across = o.wall === 'north' || o.wall === 'south'
      const ox = across ? o.at : o.wall === 'west' ? -hw : hw
      const oz = across ? (o.wall === 'north' ? -d : 0) : -o.at
      return Math.hypot(x - ox, z - oz) > (o.type === 'gate' ? 6.2 : 3.6)
    })
  const cargo = (spots: Point[], chance: number) => {
    for (const [x, z] of spots) if (free(x, z) && rand() < chance) cargoInto(batch, kit, out, rand, x, z)
  }
  // 集めるものをのせる木箱。貨物とちがって、いつも置く（置く場所は、間取りが決める）
  for (const perch of perchesOf(room))
    if (perch.crate)
      crateInto(batch, kit, out, [1, perch.top, 0.8], [perch.x, perch.top / 2, perch.z], (rand() - 0.5) * 0.5, Math.floor(rand() * 3))
  const exit = ways.find((o) => o.wall !== 'south')

  switch (theme) {
    case 'dock': {
      // 出発する場所の印（world-layout.ts の spawns と同じ並び）
      for (const x of [-3.3, -1.1, 1.1, 3.3])
        for (const z of [-3.4, -6.2]) {
          batch.add(kit.floor, moved(new CylinderGeometry(0.6, 0.6, 0.02, 36), [x, 0.014, z]), 0.8)
          batch.add(kit.cool, moved(new CylinderGeometry(0.62, 0.62, 0.035, 36, 1, true), [x, 0.02, z]), 0)
        }
      // 壁ぎわのロッカー
      for (const s of SIDES)
        for (let z = -2.2; z > -8; z -= 1.1) {
          batch.add(kit.pipeWhite, moved(new RoundedBoxGeometry(0.36, 2.1, 0.94, 2, 0.02), [s * (hw - 0.3), 1.05, z]), 0.8)
          batch.add(kit.frame, box(0.02, 1.7, 0.04, [s * (hw - 0.49), 1.1, z - 0.3]), 0.8)
          batch.add(z < -5 ? kit.amber : kit.green, box(0.012, 0.03, 0.12, [s * (hw - 0.485), 1.86, z + 0.2]), 0)
        }
      batch.add(kit.pipeWhite, box(2.7, 0.82, 0.024, [4.45, 1.95, -d + 0.012]), 0.7)
      batch.add(kit.stencil, label([4.45, 1.95, -d + 0.026], [0, 0, 1], [0, 1, 0], 2.4, 0.6), 0)
      cargo(
        [
          [4.4, -8.7],
          [-4.4, -8.7],
        ],
        0.8,
      )
      for (const z of [-2.8, -7.2]) {
        for (const x of [-3, 3]) lampPanel(batch, kit, x, h, z)
        out.lamps.push({ x: 0, y: h - 0.6, z, power: 26, reach: 17 })
      }
      break
    }
    case 'junction': {
      const cx = 0
      const cz = -d / 2
      batch.add(kit.floor, moved(new CylinderGeometry(1.55, 1.55, 0.02, 44), [cx, 0.02, cz]), 0.8)
      batch.add(kit.hazard, moved(new CylinderGeometry(1.58, 1.58, 0.03, 44, 1, true), [cx, 0.016, cz]), 0.5)
      batch.add(kit.strip, moved(new TorusGeometry(1.5, 0.05, 10, 56), [cx, h - 0.07, cz], [Math.PI / 2, 0, 0]), 0)
      batch.add(kit.frame, moved(new TorusGeometry(1.5, 0.11, 10, 56), [cx, h - 0.02, cz], [Math.PI / 2, 0, 0]), 0.9)
      out.lamps.push({ x: cx, y: h - 0.5, z: cz, power: 24, reach: 15 })
      // 先へ進む向きの矢印
      if (exit) {
        const [dx, , dz] = TOWARD[exit.wall]
        batch.add(kit.arrow, label([dx * 2.5, 0.03, cz + dz * 2.5], [0, 1, 0], [dx, 0, dz], 1.5, 0.75), 0)
      }
      for (const s of SIDES)
        for (const z of [-1.15, -d + 1.15]) {
          const roll = rand()
          if (roll < 0.3) canisterInto(batch, kit, out, s * (hw - 1.1), z)
          else if (roll < 0.5)
            crateInto(batch, kit, out, [0.9, 0.7, 0.74], [s * (hw - 1.15), 0.35, z], (rand() - 0.5) * 0.5, Math.floor(rand() * 3))
        }
      break
    }
    case 'bay': {
      for (const s of SIDES)
        for (const z of [-4.4, -11.6]) {
          const x = s * 3.4
          batch.add(kit.frame, box(0.7, h, 0.7, [x, h / 2, z]), 0.9)
          batch.add(kit.hazard, box(0.74, 0.5, 0.74, [x, 0.25, z]), 0.5)
          for (const k of SIDES) batch.add(kit.cool, box(0.06, h - 2.4, 0.02, [x, h / 2 + 0.5, z + k * 0.36]), 0)
          out.solids.push({ x, z, r: 0.58 })
        }
      // 頭の上を渡る梁と、奥へ伸びる配管
      batch.add(kit.frame, box(w - 0.6, 0.34, 0.34, [0, h - 0.9, -d / 2]), 0.9)
      batch.add(kit.hazard, box(w - 0.6, 0.1, 0.36, [0, h - 1.1, -d / 2]), 0.5)
      for (const s of SIDES) {
        batch.add(kit.pipe, tube(0.09, d - 0.6, [s * 5.2, h - 0.35, -d / 2]), 0)
        batch.add(kit.pipeWhite, tube(0.055, d - 0.6, [s * 4.9, h - 0.3, -d / 2]), 0)
      }
      cargo(
        [
          [-5.4, -2],
          [5.4, -2],
          [-5.6, -7.6],
          [5.6, -7.6],
          [-5.4, -14],
          [5.4, -14],
          [-1.7, -7.4],
          [1.9, -9.2],
        ],
        0.75,
      )
      for (const z of [-3.5, -8, -12.5]) for (const x of [-3.5, 3.5]) lampPanel(batch, kit, x, h, z)
      for (const z of [-4.2, -11.8]) out.lamps.push({ x: 0, y: h - 0.7, z, power: 34, reach: 22 })
      break
    }
    case 'reactor': {
      const cz = -d / 2
      batch.add(kit.floor, moved(new CylinderGeometry(3, 3, 0.02, 48), [0, 0.02, cz]), 0.8)
      batch.add(kit.hazard, moved(new CylinderGeometry(3.03, 3.03, 0.03, 48, 1, true), [0, 0.016, cz]), 0.5)
      batch.add(kit.frame, moved(new CylinderGeometry(1.3, 1.5, 0.7, 36), [0, 0.35, cz]), 0.9)
      batch.add(kit.steel, moved(new CylinderGeometry(1.34, 1.34, 0.08, 36), [0, 0.74, cz]), 0.7)
      batch.add(kit.frame, moved(new CylinderGeometry(0.9, 0.9, 2.6, 32), [0, 2.08, cz]), 0.9)
      for (const y of [1.3, 2.1, 2.9]) batch.add(kit.cool, moved(new CylinderGeometry(0.915, 0.915, 0.07, 32, 1, true), [0, y, cz]), 0)
      batch.add(kit.frame, moved(new CylinderGeometry(1.25, 1, 0.5, 36), [0, 3.63, cz]), 0.9)
      batch.add(kit.frame, moved(new CylinderGeometry(0.5, 0.5, h - 3.88, 24), [0, (h + 3.88) / 2, cz]), 0.9)
      for (let k = 0; k < 4; k++) {
        const angle = (k / 4) * Math.PI * 2 + 0.6
        batch.add(
          k % 2 ? kit.pipe : kit.pipeWhite,
          tube(0.085, h - 0.74, [Math.cos(angle) * 1.14, (h + 0.74) / 2, cz + Math.sin(angle) * 1.14], 'y'),
          0,
        )
      }
      batch.add(kit.strip, moved(new TorusGeometry(3, 0.06, 10, 72), [0, h - 0.4, cz], [Math.PI / 2, 0, 0]), 0)
      batch.add(kit.frame, moved(new TorusGeometry(3, 0.13, 10, 72), [0, h - 0.32, cz], [Math.PI / 2, 0, 0]), 0.9)
      out.solids.push({ x: 0, z: cz, r: 1.75 })
      cargo(
        [
          [-5.4, -1.9],
          [5.4, -1.9],
          [-5.5, -7],
          [5.5, -7],
        ],
        0.6,
      )
      for (const s of SIDES) {
        for (const z of [-3.2, -10.8]) lampPanel(batch, kit, s * 4.2, h, z)
        out.lamps.push({ x: s * 4, y: h - 0.8, z: cz, power: 32, reach: 21 })
      }
      break
    }
    case 'loft': {
      const side = loftSide(room)
      for (const slab of slabsOf(room)) {
        const sw = slab.x1 - slab.x0
        const sd = slab.z0 - slab.z1
        const cx = (slab.x0 + slab.x1) / 2
        const cz = (slab.z0 + slab.z1) / 2
        const step = slab.top < LOFT.top
        batch.add(step ? kit.frame : kit.hull, box(sw, slab.top, sd, [cx, slab.top / 2, cz]), step ? 0.9 : 1.5)
        const y = slab.top + 0.004
        batch.add(
          kit.floor,
          face([slab.x0, y, slab.z0], [slab.x1, y, slab.z0], [slab.x1, y, slab.z1], [slab.x0, y, slab.z1], [0, 1, 0]),
          0.8,
        )
        // 段の先と、2 階の床のふちに、黄色と黒の帯を付ける（落ちる所がわかるように）
        if (step) batch.add(kit.hazard, box(sw, 0.012, 0.06, [cx, y + 0.006, slab.z0 - 0.03]), 0.5)
        else {
          batch.add(kit.hazard, box(0.12, 0.012, sd, [cx - side * (sw / 2 - 0.06), y + 0.006, cz]), 0.5)
          for (const z of [slab.z0 - 0.06, slab.z1 + 0.06]) batch.add(kit.hazard, box(sw, 0.012, 0.12, [cx, y + 0.006, z]), 0.5)
          batch.add(kit.cool, box(0.03, 0.05, sd - 0.4, [cx - side * (sw / 2 + 0.016), slab.top - 0.2, cz]), 0)
        }
      }
      batch.add(kit.strip, box(0.05, 0.05, d - 3, [side * (hw - 0.2), LOFT.top + 2.3, -d / 2]), 0)
      cargo(
        [
          [-side * 5.4, -2],
          [-side * 5.5, -9],
          [-side * 1.6, -6.4],
        ],
        0.7,
      )
      for (const z of [-4, -12]) {
        for (const x of [-3.5, 3.5]) lampPanel(batch, kit, x, h, z)
        out.lamps.push({ x: 0, y: h - 0.7, z, power: 34, reach: 22 })
      }
      break
    }
    case 'store': {
      cargo(
        [
          [-2.2, -5.5],
          [0.1, -5.6],
          [2.3, -5.4],
          [-2.3, -2.9],
          [2.3, -2.8],
        ],
        0.8,
      )
      lampPanel(batch, kit, 0, h, -d / 2)
      out.lamps.push({ x: 0, y: h - 0.5, z: -d / 2, power: 20, reach: 12 })
      break
    }
  }
}

// ---------------------------------------------------------------- 区画（通路と部屋をつないだものと、突き当たりのゲート）

export type Sector = {
  group: Group
  /** 左右の扉。開き具合（0〜1）に合わせて、横へ引きこむ */
  doors: [Mesh, Mesh]
  /** ロックの状態で色が変わる明かり（材質を kit.red / kit.green に差し替える） */
  status: Mesh[]
  /** 扉の上の表示と、端末の画面。材質は、近づいたときに作る */
  sign: Mesh
  screens: Mesh[]
  /** ぶつかるものと明かり。位置は、世界の位置 */
  solids: Solid[]
  lamps: Lamp[]
  dispose: () => void
}

const SCREEN_SIZE: Point = [0.82, 0.5125]

/** 区画を作る道具。扉や画面の形は 1 度だけ作り、区画どうしで使い回す */
export function createSectors(kit: Kit) {
  const doorParts = SIDES.map((s) => {
    const points: Point[] = [
      [0, 0],
      [s * DOOR_WIDTH, 0],
      [s * DOOR_WIDTH, DOOR_HEIGHT],
      [0, DOOR_HEIGHT],
    ]
    const leaf = extrude(points, [], 0.2, 0.1, 0.012)
    const position = leaf.getAttribute('position')
    const uv = leaf.getAttribute('uv')
    for (let i = 0; i < position.count; i++) uv.setXY(i, 1 - Math.abs(position.getX(i)) / DOOR_WIDTH, position.getY(i) / DOOR_HEIGHT)
    // 合わせ目のロックの板と、その上の表示灯。扉の表と裏の両方に付ける
    const plate = new Batch()
    const lock = new Batch()
    for (const front of SIDES) {
      plate.add(kit.steel, moved(new RoundedBoxGeometry(0.3, 0.56, 0.07, 2, 0.015), [s * 0.16, 1.4, front * 0.12]), 0.6)
      lock.add(kit.red, box(0.05, 0.38, 0.02, [s * 0.1, 1.4, front * 0.156]), 0)
    }
    return { leaf, plate: plate.build()[0].geometry, lock: lock.build()[0].geometry }
  })
  const bars = new Batch()
  for (const front of SIDES) for (const s of SIDES) bars.add(kit.red, box(0.085, 1.7, 0.03, [s * 1.76, 1.45, front * (BULK / 2 + 0.05)]), 0)
  const barGeometry = bars.build()[0].geometry
  const screenGeometry = new PlaneGeometry(...SCREEN_SIZE)
  const signGeometry = new PlaneGeometry(1.5, 0.3)
  const blank = new MeshStandardMaterial({ color: 0x030405, roughness: 0.3 })
  const shared = [...doorParts.flatMap((d) => [d.leaf, d.plate, d.lock]), barGeometry, screenGeometry, signGeometry]

  return {
    blank,
    /** 区画 1 つ分の形を作る。同じ材質の形は、区画ごとに 1 つにまとめる */
    create({ pieces, gate }: Stage): Sector {
      const batch = new Batch()
      const solids: Solid[] = []
      const lamps: Lamp[] = []
      const put = (at: Place, build: (out: Extras) => void) => {
        const out: Extras = { solids: [], lamps: [] }
        batch.within([at.x, 0, at.z], yawOf(at.q), () => build(out))
        solids.push(...out.solids.map((solid) => ({ ...solid, ...worldOf(at, solid.x, solid.z) })))
        lamps.push(...out.lamps.map((lamp) => ({ ...lamp, ...worldOf(at, lamp.x, lamp.z) })))
      }
      for (const piece of pieces) {
        switch (piece.kind) {
          case 'tube':
            put(piece.at, (out) => tubeInto(batch, kit, out, piece))
            break
          case 'room':
            put(piece.at, (out) => roomInto(batch, kit, out, piece))
            break
        }
      }
      // ゲート: 隔壁と、その手前の端末。来た側を +z として作る
      put(gate.at, (out) => {
        bulkhead(batch, kit, 0)
        batch.add(kit.hazard, label([0, 0.009, 1.15], [0, 1, 0], [0, 0, -1], 3.2, 0.32), 0.5)
        for (const terminal of gate.terminals) {
          batch.within([terminal.x, 0, terminal.z], terminal.turn, () => {
            for (const [material, geometry, tile] of terminalParts(kit)) batch.add(material, geometry, tile)
          })
          out.solids.push({ x: terminal.x, z: terminal.z, r: 0.52 })
        }
      })
      const parts = batch.build()
      const group = meshes(parts)

      const rig = new Group()
      rig.position.set(gate.at.x, 0, gate.at.z)
      rig.rotation.y = yawOf(gate.at.q)
      group.add(rig)
      const status: Mesh[] = []
      const hang = ({ leaf, plate, lock }: (typeof doorParts)[number]) => {
        const mesh: Mesh = new Mesh(leaf, kit.door)
        mesh.castShadow = mesh.receiveShadow = true
        mesh.add(new Mesh(plate, kit.steel))
        const light = new Mesh(lock, kit.red)
        mesh.add(light)
        status.push(light)
        rig.add(mesh)
        return mesh
      }
      const doors: [Mesh, Mesh] = [hang(doorParts[0]), hang(doorParts[1])]
      const bar = new Mesh(barGeometry, kit.red)
      rig.add(bar)
      status.push(bar)
      const sign = new Mesh(signGeometry, blank)
      sign.position.set(0, 3.12, BULK / 2 + 0.06)
      rig.add(sign)
      const screens = gate.terminals.map((terminal) => {
        const stand = new Group()
        stand.position.set(terminal.x, 0, terminal.z)
        stand.rotation.y = terminal.turn
        const screen = new Mesh(screenGeometry, blank)
        screen.position.set(0, 1.42, -0.02)
        screen.rotation.x = -0.22
        screen.translateZ(0.053)
        stand.add(screen)
        rig.add(stand)
        return screen
      })
      return { group, doors, status, sign, screens, solids, lamps, dispose: () => parts.forEach((part) => part.geometry.dispose()) }
    },
    dispose() {
      for (const geometry of shared) geometry.dispose()
      blank.dispose()
    },
  }
}

/** 扉を、開き具合（0〜1）に合わせて動かす */
export function slideDoors(sector: Sector, open: number) {
  sector.doors[0].position.x = -open * DOOR_SLIDE
  sector.doors[1].position.x = open * DOOR_SLIDE
}

// ---------------------------------------------------------------- メインコアの部屋

export type Hall = {
  group: Group
  /** 制御盤の画面（解答の画面にだけある）。材質は、近づいたときに作る */
  screen: Mesh | null
  /** コアのまわりを回る輪と、中の光の柱 */
  rings: Mesh[]
  plasma: MeshStandardMaterial
  /** 結果の画面の星（左から順） */
  stars: Mesh[]
  solids: Solid[]
  dispose: () => void
}

function starGeometry(size: number) {
  const points: Point[] = []
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? size * 0.42 : size
    const angle = (i / 10) * Math.PI * 2 + Math.PI / 2
    points.push([Math.cos(angle) * r, Math.sin(angle) * r])
  }
  return extrude(points, [], size * 0.3, size * 0.15, size * 0.06)
}

/** メインコアの部屋。部屋の入口（最後の隔壁の真ん中）を原点にして作る。trophy なら、制御盤の代わりに星を飾る台を置く */
export function createHall(kit: Kit, trophy: boolean): Hall {
  const batch = new Batch()
  const { half, depth, height, core, desk } = HALL
  const near = -BULK / 2
  const far = -depth
  const solids: Solid[] = []

  batch.add(kit.deck, face([-half, 0, near], [half, 0, near], [half, 0, far], [-half, 0, far], [0, 1, 0]), 1.6)
  batch.add(kit.floor, face([-1.3, 0.006, near], [1.3, 0.006, near], [1.3, 0.006, core + 3.2], [-1.3, 0.006, core + 3.2], [0, 1, 0]), 0.8)
  batch.add(kit.ceiling, face([-half, height, near], [half, height, near], [half, height, far], [-half, height, far], [0, -1, 0]), 2.4)
  // 入口の壁。通路の形に穴をあけて、最後の隔壁につなぐ
  const front: Point[] = [
    [-half, 0],
    [half, 0],
    [half, height],
    [-half, height],
  ]
  batch.add(kit.hull, extrude(front, [section(-0.02)], 0.3, near), 2)
  for (const s of SIDES) {
    batch.add(kit.hull, face([s * half, 0, near], [s * half, 0, far], [s * half, height, far], [s * half, height, near], [-s, 0, 0]), 2)
    batch.add(kit.dado, box(0.14, 1.2, depth, [s * (half - 0.07), 0.6, -depth / 2]), 1.2)
    for (let z = -2.4; z > far; z -= 3.6) {
      batch.add(kit.frame, box(0.4, height, 0.5, [s * (half - 0.2), height / 2, z]), 0.9)
      batch.add(kit.cool, box(0.02, height - 2.2, 0.06, [s * (half - 0.41), height / 2 + 0.5, z]), 0)
    }
    batch.add(kit.strip, box(0.05, 0.05, depth - 1, [s * (half - 1.2), height - 0.03, -depth / 2]), 0)
  }
  // 奥の壁は、大きな窓。外に惑星が見える
  const view = { x: 5.2, y0: 1.3, y1: 6.3 }
  const back: Point[] = [
    [-view.x, view.y0],
    [view.x, view.y0],
    [view.x, view.y1],
    [-view.x, view.y1],
  ]
  batch.add(kit.hull, extrude(front, [back], 0.5, far), 2)
  batch.add(
    kit.steel,
    extrude(
      back.map(([x, y]): Point => [x * 1.03, y + Math.sign(y - 3) * 0.14]),
      [back],
      0.62,
      far + 0.06,
    ),
    0.7,
  )
  for (const x of [-2.6, 0, 2.6]) batch.add(kit.frame, box(0.12, view.y1 - view.y0, 0.4, [x, (view.y0 + view.y1) / 2, far - 0.2]), 0.8)
  batch.add(kit.frame, box(view.x * 2, 0.1, 0.4, [0, 4.4, far - 0.2]), 0.8)
  batch.add(
    kit.glass,
    face(
      [-view.x, view.y0, far - 0.4],
      [view.x, view.y0, far - 0.4],
      [view.x, view.y1, far - 0.4],
      [-view.x, view.y1, far - 0.4],
      [0, 0, 1],
    ),
    0,
  )

  // コア: 台座・ガラスの筒・上のふたと、天井へ伸びる導管
  batch.add(kit.floor, moved(new CylinderGeometry(3.2, 3.2, 0.16, 48), [0, 0.08, core]), 0.8)
  batch.add(kit.hazard, moved(new CylinderGeometry(3.22, 3.22, 0.1, 48, 1, true), [0, 0.09, core]), 0.5)
  batch.add(kit.frame, moved(new CylinderGeometry(1.5, 1.72, 0.84, 40), [0, 0.58, core]), 0.9)
  batch.add(kit.steel, moved(new CylinderGeometry(1.56, 1.56, 0.1, 40), [0, 1.04, core]), 0.7)
  batch.add(kit.steel, moved(new CylinderGeometry(1.05, 1.05, 0.14, 40), [0, 1.15, core]), 0.7)
  batch.add(kit.steel, moved(new CylinderGeometry(1.05, 1.05, 0.14, 40), [0, 4.62, core]), 0.7)
  batch.add(kit.frame, moved(new CylinderGeometry(1.6, 1.3, 0.8, 40), [0, 5.08, core]), 0.9)
  batch.add(kit.frame, moved(new CylinderGeometry(0.62, 0.62, height - 5.4, 28), [0, (height + 5.4) / 2, core]), 0.9)
  for (let k = 0; k < 6; k++) {
    const angle = (k / 6) * Math.PI * 2 + 0.3
    const x = Math.cos(angle) * 0.98
    const z = core + Math.sin(angle) * 0.98
    batch.add(k % 2 ? kit.pipe : kit.pipeWhite, tube(0.075, height - 5.4, [x, (height + 5.4) / 2, z], 'y'), 0)
    batch.add(kit.steel, box(0.09, 3.36, 0.09, [Math.cos(angle) * 1.02, 2.88, core + Math.sin(angle) * 1.02], [0, -angle, 0]), 0.6)
  }
  batch.add(kit.glass, moved(new CylinderGeometry(0.96, 0.96, 3.34, 48, 1, true), [0, 2.88, core]), 0)
  batch.add(kit.strip, moved(new TorusGeometry(3.3, 0.06, 10, 72), [0, height - 0.5, core], [Math.PI / 2, 0, 0]), 0)
  batch.add(kit.frame, moved(new TorusGeometry(3.3, 0.13, 10, 72), [0, height - 0.42, core], [Math.PI / 2, 0, 0]), 0.9)
  solids.push({ x: 0, z: core, r: 2 })

  // 四すみの機械と貨物
  for (const s of SIDES)
    for (const z of [-4.2, far + 2.4]) {
      const x = s * (half - 1.5)
      batch.add(kit.frame, moved(new CylinderGeometry(0.5, 0.62, 2.6, 24), [x, 1.3, z]), 0.9)
      batch.add(kit.steel, moved(new CylinderGeometry(0.54, 0.54, 0.08, 24), [x, 2.64, z]), 0.7)
      batch.add(kit.cool, moved(new CylinderGeometry(0.515, 0.515, 0.06, 24, 1, true), [x, 2.1, z]), 0)
      batch.add(kit.pipe, tube(0.1, height - 2.68, [x, (height + 2.68) / 2, z], 'y'), 0)
      solids.push({ x, z, r: 0.95 })
    }
  batch.add(kit.crates[1], moved(new RoundedBoxGeometry(1, 0.8, 0.8, 2, 0.022), [-4.6, 0.4, -8.6], [0, 0.5, 0]), 0)
  batch.add(kit.crates[0], moved(new RoundedBoxGeometry(0.9, 0.7, 0.74, 2, 0.022), [4.5, 0.35, -9.4], [0, -0.3, 0]), 0)
  solids.push({ x: -4.6, z: -8.6, r: 0.7 }, { x: 4.5, z: -9.4, r: 0.66 })

  const group = new Group()
  const stars: Mesh[] = []
  let screen: Mesh | null = null
  const own: BufferGeometry[] = []
  if (trophy) {
    batch.add(kit.frame, moved(new RoundedBoxGeometry(2.8, 0.7, 0.7, 2, 0.03), [0, 0.35, desk]), 0.9)
    batch.add(kit.steel, box(2.9, 0.05, 0.8, [0, 0.72, desk]), 0.7)
    const shape = starGeometry(0.34)
    own.push(shape)
    for (const k of [-1, 0, 1]) {
      const y = 1.58 + (k === 0 ? 0.14 : 0)
      batch.add(kit.steel, tube(0.022, y - 0.74, [k * 0.92, (y + 0.74) / 2, desk - 0.06], 'y', 10), 0)
      batch.add(kit.cool, moved(new CylinderGeometry(0.2, 0.2, 0.02, 28), [k * 0.92, 0.756, desk]), 0)
      const star = new Mesh(shape, kit.dull)
      star.position.set(k * 0.92, y, desk)
      star.castShadow = true
      group.add(star)
      stars.push(star)
    }
  } else {
    // 制御盤: 机と、真ん中の大きな画面。画面はコアのほうを向いて立つ人に向ける
    batch.add(kit.frame, moved(new RoundedBoxGeometry(2.3, 0.86, 0.6, 2, 0.03), [0, 0.43, desk]), 0.9)
    batch.add(kit.steel, box(2.4, 0.05, 0.7, [0, 0.89, desk]), 0.7)
    batch.add(kit.frame, moved(new RoundedBoxGeometry(1.24, 0.8, 0.1, 2, 0.025), [0, 1.42, desk - 0.12], [-0.2, 0, 0]), 0.8)
    batch.add(kit.keys, moved(label([0, 0, 0], [0, 1, 0], [0, 0, -1], 0.9, 0.3), [0, 0.92, desk + 0.12]), 0)
    for (const s of SIDES) {
      batch.add(kit.frame, moved(new RoundedBoxGeometry(0.5, 0.4, 0.07, 2, 0.02), [s * 0.9, 1.2, desk - 0.06], [-0.2, -s * 0.5, 0]), 0.8)
      batch.add(kit.cool, box(0.34, 0.012, 0.012, [s * 0.9, 1.3, desk - 0.01], [-0.2, -s * 0.5, 0]), 0)
      batch.add(kit.amber, box(0.2, 0.012, 0.012, [s * 0.88, 1.2, desk - 0.02], [-0.2, -s * 0.5, 0]), 0)
    }
    const plane = new PlaneGeometry(1.12, 0.7)
    own.push(plane)
    screen = new Mesh(plane, kit.rubber)
    screen.position.set(0, 1.42, desk - 0.12)
    screen.rotation.x = -0.2
    screen.translateZ(0.053)
    group.add(screen)
    solids.push({ x: -0.7, z: desk, r: 0.62 }, { x: 0.7, z: desk, r: 0.62 }, { x: 0, z: desk, r: 0.62 })
  }
  const parts = batch.build()
  group.add(meshes(parts))

  // コアの中の光の柱と、まわりを回る輪。明るさと回る速さを変えるので、材質は部屋ごとに持つ
  const plasma = new MeshStandardMaterial({ color: 0x020406, emissive: 0x5fe2ff, emissiveIntensity: 1, roughness: 0.4 })
  const column = new CylinderGeometry(0.34, 0.34, 3.3, 28, 1, true)
  const heart = new CylinderGeometry(0.16, 0.16, 3.3, 16)
  const ring = new TorusGeometry(0.72, 0.045, 10, 48)
  own.push(column, heart, ring)
  for (const geometry of [column, heart]) {
    const mesh = new Mesh(geometry, plasma)
    mesh.position.set(0, 2.88, core)
    group.add(mesh)
  }
  const rings = [1.9, 2.88, 3.86].map((y, i) => {
    const mesh = new Mesh(ring, kit.steel)
    mesh.position.set(0, y, core)
    mesh.rotation.set(Math.PI / 2 + (i - 1) * 0.5, 0, i * 1.1)
    group.add(mesh)
    return mesh
  })
  return {
    group,
    screen,
    rings,
    plasma,
    stars,
    solids,
    dispose() {
      for (const part of parts) part.geometry.dispose()
      for (const geometry of own) geometry.dispose()
      plasma.dispose()
    },
  }
}

// ---------------------------------------------------------------- 窓の外

/**
 * 窓の外の星空と惑星。惑星は北（−z）の低い所、月は西に置く。
 * 見る人と同じ位置へ動かして使う。遠くにあるものなので、歩いても見える向きが変わらないようにするため
 */
export function createOutside(kit: Kit) {
  const group = new Group()
  const sky = new CylinderGeometry(700, 700, 1100, 48, 1, true)
  const globe = new PlaneGeometry(330, 330)
  const small = new PlaneGeometry(74, 74)
  const world = new Mesh(globe, kit.planet)
  world.position.set(70, -92, -400)
  world.renderOrder = 1
  const moon = new Mesh(small, kit.moon)
  moon.position.set(-520, 86, 150)
  moon.rotation.set(0, Math.PI / 2, 0.5)
  moon.renderOrder = 1
  group.add(new Mesh(sky, kit.space), world, moon)
  return {
    group,
    dispose() {
      sky.dispose()
      globe.dispose()
      small.dispose()
    },
  }
}

// ---------------------------------------------------------------- 画面に描く文字

const FONT = 'system-ui, "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", sans-serif'
const MONO = 'ui-monospace, Menlo, Consolas, monospace'

export type LockState = 'locked' | 'denied' | 'open'

const STATE_TONES: Record<LockState, { color: string; text: string }> = {
  locked: { color: '#ffb347', text: 'ロック中' },
  denied: { color: '#ff5546', text: 'エラー' },
  open: { color: '#4dff8f', text: 'ロック解除' },
}

function wrap(paper: Paper, text: string, width: number, lines: number) {
  const out: string[] = []
  let line = ''
  for (const char of text.replace(/\s+/g, ' ')) {
    if (paper.measureText(line + char).width <= width) {
      line += char
      continue
    }
    out.push(line)
    line = char
    if (out.length === lines) break
  }
  if (out.length < lines && line) out.push(line)
  else if (out.length === lines) out[lines - 1] = `${out[lines - 1].slice(0, -1)}…`
  return out
}

/** ブラウン管や液晶の画面らしく、横の走査線と、ふちの暗がりを重ねる */
function scan(paper: Paper) {
  const { width, height } = paper.canvas
  paper.fillStyle = 'rgb(0 0 0 / 0.2)'
  for (let y = 0; y < height; y += 4) paper.fillRect(0, y, width, 1.5)
  const shade = paper.createRadialGradient(width / 2, height / 2, height * 0.3, width / 2, height / 2, width * 0.72)
  shade.addColorStop(0, 'rgb(0 0 0 / 0)')
  shade.addColorStop(1, 'rgb(0 0 0 / 0.5)')
  paper.fillStyle = shade
  paper.fillRect(0, 0, width, height)
}

function backdrop(paper: Paper, tone: string) {
  const { width, height } = paper.canvas
  const fill = paper.createLinearGradient(0, 0, 0, height)
  fill.addColorStop(0, '#04141c')
  fill.addColorStop(1, '#0a2632')
  paper.fillStyle = fill
  paper.fillRect(0, 0, width, height)
  paper.strokeStyle = 'rgb(110 220 240 / 0.07)'
  paper.lineWidth = 1
  for (let x = 0; x < width; x += 32) paper.strokeRect(x + 0.5, -1, 0, height + 2)
  for (let y = 0; y < height; y += 32) paper.strokeRect(-1, y + 0.5, width + 2, 0)
  paper.fillStyle = tone
  paper.fillRect(0, 0, width, 6)
}

/** 端末の画面の絵を作る紙。大きさは画面の縦横比に合わせる */
export const screenSheet = () => sheet(768, 480)

/** 扉の端末の画面。ゲートの番号・ロックの状態・問題文の出だしを出す */
export function drawScreen(paper: Paper, gate: { no: number; kind: string; prompt: string; state: LockState; hint: string }) {
  const { width, height } = paper.canvas
  const tone = STATE_TONES[gate.state]
  backdrop(paper, tone.color)
  paper.textBaseline = 'middle'
  paper.textAlign = 'left'
  paper.fillStyle = '#8fe9ff'
  paper.font = `700 40px ${MONO}`
  paper.fillText(`GATE ${String(gate.no).padStart(2, '0')}`, 36, 56)
  paper.textAlign = 'right'
  paper.fillStyle = tone.color
  paper.font = `700 34px ${FONT}`
  paper.fillText(tone.text, width - 36, 56)
  paper.fillStyle = 'rgb(143 233 255 / 0.4)'
  paper.fillRect(36, 92, width - 72, 2)
  paper.textAlign = 'left'
  if (gate.state === 'open') {
    paper.strokeStyle = tone.color
    paper.lineWidth = 22
    paper.lineCap = 'round'
    paper.lineJoin = 'round'
    paper.beginPath()
    paper.moveTo(width / 2 - 96, 236)
    paper.lineTo(width / 2 - 26, 306)
    paper.lineTo(width / 2 + 104, 168)
    paper.stroke()
    paper.textAlign = 'center'
    paper.fillStyle = tone.color
    paper.font = `700 40px ${FONT}`
    paper.fillText('ゲートがひらいた', width / 2, 400)
  } else {
    paper.font = `700 26px ${FONT}`
    const chip = paper.measureText(gate.kind).width + 36
    paper.fillStyle = 'rgb(143 233 255 / 0.16)'
    paper.beginPath()
    paper.roundRect(36, 118, chip, 44, 22)
    paper.fill()
    paper.fillStyle = '#8fe9ff'
    paper.fillText(gate.kind, 54, 141)
    paper.fillStyle = '#eafcff'
    paper.font = `600 34px ${FONT}`
    wrap(paper, gate.prompt, width - 72, 4).forEach((line, i) => paper.fillText(line, 36, 206 + i * 48))
    paper.fillStyle = tone.color
    paper.font = `700 28px ${FONT}`
    paper.fillText(gate.state === 'denied' ? '答えがちがうみたい。もう一度ためそう' : gate.hint, 36, height - 44)
  }
  scan(paper)
}

/** メインコアの制御盤の画面 */
export function drawDesk(paper: Paper, state: { opened: number; count: number; hint: string }) {
  const { width, height } = paper.canvas
  const ready = state.opened >= state.count
  const tone = ready ? '#4dff8f' : '#ffb347'
  backdrop(paper, tone)
  paper.textBaseline = 'middle'
  paper.textAlign = 'left'
  paper.fillStyle = '#8fe9ff'
  paper.font = `700 40px ${MONO}`
  paper.fillText('MAIN CORE', 36, 56)
  paper.textAlign = 'right'
  paper.fillStyle = tone
  paper.font = `700 34px ${FONT}`
  paper.fillText(ready ? '再起動できます' : '停止中', width - 36, 56)
  paper.fillStyle = 'rgb(143 233 255 / 0.4)'
  paper.fillRect(36, 92, width - 72, 2)
  paper.textAlign = 'center'
  paper.fillStyle = '#eafcff'
  paper.font = `700 96px ${MONO}`
  paper.fillText(`${state.opened} / ${state.count}`, width / 2, 220)
  paper.font = `600 30px ${FONT}`
  paper.fillStyle = '#8fe9ff'
  paper.fillText('解除したゲート', width / 2, 300)
  // ゲートごとの小さな目盛り
  const cell = Math.min(34, (width - 120) / state.count)
  for (let i = 0; i < state.count; i++) {
    paper.fillStyle = i < state.opened ? '#4dff8f' : 'rgb(143 233 255 / 0.2)'
    paper.fillRect(width / 2 - (cell * state.count) / 2 + i * cell + 3, 336, cell - 6, 14)
  }
  paper.fillStyle = tone
  paper.font = `700 28px ${FONT}`
  paper.fillText(state.hint, width / 2, height - 44)
  scan(paper)
}

/** 扉の上の電光の表示 */
export function drawSign(text: string) {
  const paper = sheet(512, 104)
  paper.fillStyle = '#030405'
  paper.fillRect(0, 0, 512, 104)
  paper.fillStyle = '#ffb347'
  paper.font = `800 68px ${MONO}`
  paper.textAlign = 'center'
  paper.textBaseline = 'middle'
  paper.fillText(text, 256, 56)
  // 電球の粒に見えるように、細かい格子で文字を区切る
  paper.fillStyle = '#030405'
  for (let x = 0; x < 512; x += 5) paper.fillRect(x, 0, 1.6, 104)
  for (let y = 0; y < 104; y += 5) paper.fillRect(0, y, 512, 1.6)
  return paper
}

/** 画面や表示の材質。絵そのものが光って見えるように、絵を光の色として使う */
export function displayMaterial(paper: Paper, intensity = 1.3) {
  const map = textureOf(paper, true, false)
  return new MeshStandardMaterial({
    color: 0x040506,
    roughness: 0.5,
    envMapIntensity: 0.4,
    emissive: 0xffffff,
    emissiveMap: map,
    emissiveIntensity: intensity,
  })
}

/** 端末の画面の前に立ったときの、目の位置と向き。画面に書いた問題が、ちょうど正面に見える場所 */
export function standBefore(screen: Mesh, back: number) {
  screen.updateWorldMatrix(true, false)
  const center = new Vector3().setFromMatrixPosition(screen.matrixWorld)
  const normal = new Vector3().setFromMatrixColumn(screen.matrixWorld, 2).normalize()
  const eye = center.clone().addScaledVector(normal, back)
  return { eye, yaw: Math.atan2(normal.x, normal.z), pitch: Math.atan2(-normal.y, Math.hypot(normal.x, normal.z)) }
}
