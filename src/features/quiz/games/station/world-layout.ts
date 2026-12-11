import { seeded } from './world-textures'

// 宇宙ステーションの間取り。1 問が 1 区画で、区画は通路と部屋をつないで作り、突き当たりにゲートを置く。
// ここでは床の形（どこを歩けるか・どこにゲートと端末があるか）だけを決め、3D の形は world-station.ts が作る。
// 同じ小テストを開いている人どうしで同じ間取りになるように、種（seed）から決まる乱数だけを使う。長さの単位は m

/** 通路の幅の半分・隔壁の厚み・扉の開口の幅の半分 */
export const HALF = 2.8
export const BULK = 0.7
export const DOORWAY = 1.3
/** メインコアの部屋の大きさと、コア・制御盤の位置（部屋の入口から見た z） */
export const HALL = { half: 7, depth: 17, height: 7.6, core: -10.2, desk: -5 }
/** 体の半径と、壁の板の厚み */
export const BODY = 0.34
/** ジャンプの踏み切りの速さ（m/s）と、落ちる速さの増え方（m/s²）。自分の動き（world-game.ts）と、ほかの人の姿（world-crew.ts）で同じにする */
export const HOP = { speed: 5, gravity: 16 }
/** 通路の天井の高さ・壁が斜めに折れる高さ・平らな天井の幅の半分 */
export const HEIGHT = 3.4
export const EAVE = 2.5
export const ROOF = 2
/** 扉の開口の高さ */
export const DOOR_HEIGHT = 2.84
/** 歩いたまま上がれる段の高さ。ジャンプで乗るときも、足がここまで届いていれば上に立てる */
export const STEP_UP = 0.2
/** 集めるもの（クリスタル）が浮いている高さ（足もとから） */
export const FLOAT = 0.9
const WALL = 0.14

/** 向き。0 は北（−z）で、1 つ増えるごとに左へ 90° 回る（1 は西、3 は東）。2（南）へは進まない */
export type Quarter = 0 | 1 | 2 | 3
/** 部品を置く場所。部品は入口を原点に、奥（−z）へ向けて作り、q だけ回して置く */
export type Place = { x: number; z: number; q: Quarter }
export type Rect = { x0: number; x1: number; z0: number; z1: number }
export type Spot = { x: number; z: number }

const COS = [1, 0, -1, 0] as const
const SIN = [0, 1, 0, -1] as const
const quarter = (q: number) => (((q % 4) + 4) % 4) as Quarter

export const yawOf = (q: Quarter) => (q * Math.PI) / 2

/** 部品の中の位置を、世界の位置に直す */
export const worldOf = (at: Place, x: number, z: number): Spot => ({
  x: at.x + x * COS[at.q] + z * SIN[at.q],
  z: at.z - x * SIN[at.q] + z * COS[at.q],
})

/** 世界の位置を、部品の中の位置に直す */
export const localOf = (at: Place, x: number, z: number): Spot => {
  const dx = x - at.x
  const dz = z - at.z
  return { x: dx * COS[at.q] - dz * SIN[at.q], z: dx * SIN[at.q] + dz * COS[at.q] }
}

const placeAt = (at: Place, x: number, z: number, turn = 0): Place => ({ ...worldOf(at, x, z), q: quarter(at.q + turn) })

function rectOf(at: Place, x0: number, x1: number, z0: number, z1: number): Rect {
  const a = worldOf(at, x0, z0)
  const b = worldOf(at, x1, z1)
  return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) }
}

const grown = (r: Rect, by: number): Rect => ({ x0: r.x0 - by, x1: r.x1 + by, z0: r.z0 - by, z1: r.z1 + by })
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1
export const inside = (r: Rect, x: number, z: number) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1

// ---------------------------------------------------------------- 部品

/** 通路の端。bulk は隔壁（ゲートの壁）に付き、arch は部屋の壁の穴につながる */
export type TubeEnd = 'bulk' | 'arch'
export const TUBE_LOOKS = ['plain', 'window', 'gallery', 'store'] as const
export type TubeLook = (typeof TUBE_LOOKS)[number]

/** まっすぐな通路。長さは、骨組みの間隔（4.2 m）に合わせた TUBE のどれか */
export type Tube = {
  kind: 'tube'
  at: Place
  length: number
  ends: [TubeEnd, TubeEnd]
  look: TubeLook
  /** 窓のある側（−1 は左） */
  side: -1 | 1
  /** 突き当たりがゲートか（床に、ゲートへの矢印を書く） */
  toGate: boolean
}

export type Wall = 'south' | 'north' | 'west' | 'east'
/**
 * 部屋の壁の開口。at は、南北の壁では真ん中からの横の位置、東西の壁では南の壁からの距離。
 * arch は通路につながる穴、gate はゲートの隔壁がはまる穴、sealed は開かない扉（飾り）
 */
export type Opening = { wall: Wall; at: number; type: 'arch' | 'gate' | 'sealed' }
export const ROOM_THEMES = ['dock', 'junction', 'bay', 'reactor', 'loft', 'store'] as const
export type RoomTheme = (typeof ROOM_THEMES)[number]

/** 四角い部屋。南の壁の真ん中を原点にして、奥（−z）へ d だけ広がる */
export type Room = {
  kind: 'room'
  at: Place
  w: number
  d: number
  h: number
  theme: RoomTheme
  openings: Opening[]
  /** 置き物の並びを決める種 */
  seed: number
}

export type Piece = Tube | Room

/** ゲートの端末の場所。ゲートの真ん中を原点に、来た側を +z とする */
export type Terminal = { x: number; z: number; turn: number }
/** ゲート。at の向きは、通り抜ける向き */
export type GatePlan = { at: Place; terminals: Terminal[] }

/** 寄り道の部屋への道。from は、区画の道すじ（path）の何番目から分かれるか */
type Spur = { from: number; to: Spot }

/** 上に乗れる台（2 階の床と階段の段）。top は上の面の高さ */
type Deck = { rect: Rect; top: number }
/** 集めるもの（クリスタル）の場所 */
type Gem = { x: number; y: number; z: number }

export type Stage = {
  pieces: Piece[]
  gate: GatePlan
  /** 床の形（地図に描く） */
  floor: Rect[]
  /** 体の真ん中が入れる範囲 */
  walk: Rect[]
  /** 区画の入口からゲートの前までの道すじ。端末まで自動で歩くときにたどる */
  path: Spot[]
  spurs: Spur[]
  decks: Deck[]
  gems: Gem[]
}

export type Layout = {
  stages: Stage[]
  hall: Place
  hallFloor: Rect
  hallWalk: Rect
  /** ゲートの開口。gate 番目のゲートが開いている間だけ通れる */
  doors: { rect: Rect; gate: number }[]
  /** 出発する場所（ドックの床の印）と、そこで向く向き */
  spawns: Spot[]
  heading: Quarter
}

export const TUBE = { stub: 5.4, short: 9.6, mid: 13.8, long: 18 } as const

/** 部屋の開口の場所。向きは、部屋から出ていく向き */
export function openingPlace(room: Room, { wall, at }: Opening): Place {
  switch (wall) {
    case 'south':
      return placeAt(room.at, at, 0, 2)
    case 'north':
      return placeAt(room.at, at, -room.d, 0)
    case 'west':
      return placeAt(room.at, -room.w / 2, -at, 1)
    case 'east':
      return placeAt(room.at, room.w / 2, -at, -1)
  }
}

function floorOf(piece: Piece): Rect {
  switch (piece.kind) {
    case 'tube':
      return rectOf(piece.at, -HALF, HALF, 0, -piece.length)
    case 'room':
      return rectOf(piece.at, -piece.w / 2, piece.w / 2, 0, -piece.d)
  }
}

// ---------------------------------------------------------------- 台と、集めるもの

/**
 * 2 階のある部屋（loft）の 2 階。横の壁に沿った幅 width の帯で、手前から、階段（steps 段）・2 階の床・すき間（gap）・奥の床と並ぶ。
 * すき間を作るのは、奥の床へは跳ばないと渡れないようにするため
 */
export const LOFT = { top: 2.52, width: 2.6, start: -1.6, steps: 14, run: 0.3, near: 3.6, gap: 1.6, far: 3.6 }

/** 2 階のある側（−1 は西）。部屋の種から決める */
export const loftSide = (room: Room): -1 | 1 => (room.seed % 2 ? 1 : -1)

type Slab = { x0: number; x1: number; z0: number; z1: number; top: number }

/** 部品の中の台。位置は、部品の中の位置 */
export function slabsOf(piece: Piece): Slab[] {
  if (piece.kind !== 'room' || piece.theme !== 'loft') return []
  const side = loftSide(piece)
  const [x0, x1] = side < 0 ? [-piece.w / 2, -piece.w / 2 + LOFT.width] : [piece.w / 2 - LOFT.width, piece.w / 2]
  const rise = LOFT.top / LOFT.steps
  const steps = Array.from({ length: LOFT.steps }, (_, i) => {
    const z0 = LOFT.start - i * LOFT.run
    return { x0, x1, z0, z1: z0 - LOFT.run, top: (i + 1) * rise }
  })
  const near = LOFT.start - LOFT.steps * LOFT.run
  const far = near - LOFT.near - LOFT.gap
  return [...steps, { x0, x1, z0: near, z1: near - LOFT.near, top: LOFT.top }, { x0, x1, z0: far, z1: far - LOFT.far, top: LOFT.top }]
}

/** 集めるものを置く場所。top は、足もとの高さ（0 は床）。crate なら、world-station.ts がそこに木箱を置く（跳ばないと届かない） */
type Perch = { x: number; z: number; top: number; crate?: boolean }

/** 部品の中の、集めるものの場所。位置は、部品の中の位置 */
export function perchesOf(piece: Piece): Perch[] {
  switch (piece.kind) {
    case 'tube':
      switch (piece.look) {
        case 'gallery':
          return [{ x: 0, z: -piece.length / 2, top: 0 }]
        case 'store':
          return [{ x: 2.1, z: -11.4, top: 0.7 }]
        case 'plain':
        case 'window':
          return []
      }
    // oxlint-disable-next-line no-fallthrough -- 上の switch は、すべての場合で return する
    case 'room':
      switch (piece.theme) {
        case 'store':
          return [{ x: 0, z: -piece.d / 2, top: 0 }]
        case 'bay': {
          // ゲートのない側に置く（端末の前をふさがない）
          const side = piece.openings.some((o) => o.wall === 'west' && o.type === 'gate') ? 1 : -1
          return [{ x: side * 5.6, z: -4.8, top: 0.8, crate: true }]
        }
        case 'reactor':
          return [{ x: 5.6, z: -10.6, top: 0.8, crate: true }]
        case 'loft': {
          const side = loftSide(piece)
          const far = LOFT.start - LOFT.steps * LOFT.run - LOFT.near - LOFT.gap
          return [
            { x: side * (piece.w / 2 - LOFT.width / 2), z: far - LOFT.far / 2, top: LOFT.top },
            { x: -side * 5.2, z: -5, top: 0.8, crate: true },
          ]
        }
        case 'dock':
        case 'junction':
          return []
      }
  }
}

/** 天井の高さ。通路は、壁ぎわで斜めに低くなる。どの部品の上でもなければ（ゲートの開口）、扉の高さ */
export function ceilingOf(stage: Stage, x: number, z: number) {
  for (const piece of stage.pieces) {
    if (!inside(floorOf(piece), x, z)) continue
    if (piece.kind === 'room') return piece.h
    const across = Math.abs(localOf(piece.at, x, z).x)
    return Math.min(HEIGHT, EAVE + ((HALF - across) / (HALF - ROOF)) * (HEIGHT - EAVE))
  }
  return DOOR_HEIGHT
}

/** 隔壁の前で止まる距離と、壁の前で止まる距離 */
const AT_BULK = BULK / 2 + BODY
const AT_WALL = WALL + BODY
/** 通路の歩ける範囲を、つながる部屋の中へどれだけ伸ばすか。部屋の歩ける範囲と重ねて、行き来できるようにする */
const INTO_ROOM = 1

function walkOf(piece: Piece): Rect {
  switch (piece.kind) {
    case 'tube': {
      const [from, to] = piece.ends.map((end) => (end === 'bulk' ? AT_BULK : -INTO_ROOM))
      return rectOf(piece.at, -HALF + AT_WALL, HALF - AT_WALL, -from, -piece.length + to)
    }
    case 'room': {
      // 隔壁は部屋の中へ出っぱるので、ゲートや開かない扉のある壁では、その分だけ手前で止める
      const pad = (wall: Wall) => (piece.openings.some((o) => o.wall === wall && o.type !== 'arch') ? AT_BULK : AT_WALL)
      return rectOf(piece.at, -piece.w / 2 + pad('west'), piece.w / 2 - pad('east'), -pad('south'), -piece.d + pad('north'))
    }
  }
}

// ---------------------------------------------------------------- 区画の形

type Draft = { pieces: Piece[]; gate: Place; wide: boolean; path: Spot[]; spurs: Spur[] }
type Side = -1 | 1
type Rand = () => number

const pick = <T>(rand: Rand, list: readonly T[]) => list[Math.floor(rand() * list.length)]
const sideWall = (side: Side): Wall => (side < 0 ? 'west' : 'east')

function tube(rand: Rand, at: Place, length: number, ends: [TubeEnd, TubeEnd], toGate = false): Tube {
  // 短い通路には、窓 1 つも貨物も収まらない。両側が窓の通路は、長さに合わせて窓を作るので、短くてもよい
  const looks: readonly TubeLook[] =
    length >= TUBE.mid
      ? ['plain', 'window', 'gallery', 'gallery', 'store']
      : length >= TUBE.short
        ? ['plain', 'plain', 'gallery']
        : ['plain']
  const look = pick(rand, looks)
  return { kind: 'tube', at, length, ends, look, side: rand() < 0.5 ? -1 : 1, toGate }
}

/** 通路の道すじ。ゲートで終わる通路では、端末の手前で止める */
function tubePath({ at, length, ends }: Tube): Spot[] {
  const last = length - (ends[1] === 'bulk' ? 2.6 : 1.2)
  return [worldOf(at, 0, -1.2), ...(length > 12 ? [worldOf(at, 0, -length / 2)] : []), worldOf(at, 0, -last)]
}

const room = (rand: Rand, at: Place, w: number, d: number, h: number, theme: RoomTheme, openings: Opening[]): Room => ({
  kind: 'room',
  at,
  w,
  d,
  h,
  theme,
  openings: [{ wall: 'south', at: 0, type: 'arch' }, ...openings],
  seed: Math.floor(rand() * 1e9),
})

const center = (r: Room) => worldOf(r.at, 0, -r.d / 2)
const beyond = (t: Tube) => placeAt(t.at, 0, -t.length)

/** 曲がり角の部屋。あいている壁には、ときどき開かない扉を付ける */
function junction(rand: Rand, at: Place, size: number, h: number, openings: Opening[]): Room {
  const used = new Set(openings.map((o) => o.wall))
  const spare = (['north', 'west', 'east'] as const).filter((wall) => !used.has(wall))
  const wall = spare.length && rand() < 0.45 ? pick(rand, spare) : null
  const sealed: Opening[] = wall ? [{ wall, at: wall === 'north' ? 0 : size / 2, type: 'sealed' }] : []
  return room(rand, at, size, size, h, 'junction', [...openings, ...sealed])
}

type Pattern = {
  name: string
  /** 出口の向きが、入口から何回 左へ回るか */
  turn: -1 | 0 | 1
  weight: number
  build: (rand: Rand, at: Place, end: TubeEnd) => Draft
}

/** まっすぐな通路 */
const straight: Pattern = {
  name: 'straight',
  turn: 0,
  weight: 3,
  build(rand, at, end) {
    const t = tube(rand, at, pick(rand, [TUBE.mid, TUBE.long, TUBE.long]), [end, 'bulk'], true)
    return { pieces: [t], gate: beyond(t), wide: false, path: tubePath(t), spurs: [] }
  },
}

/** 角を曲がってから、通路の先にゲート */
const bend = (side: Side): Pattern => ({
  name: 'bend',
  turn: side < 0 ? 1 : -1,
  weight: 2,
  build(rand, at, end) {
    const a = tube(rand, at, TUBE.short, [end, 'arch'])
    const exit: Opening = { wall: sideWall(side), at: 4, type: 'arch' }
    const j = junction(rand, beyond(a), 8, 3.9, [exit])
    const b = tube(rand, openingPlace(j, exit), pick(rand, [TUBE.short, TUBE.mid]), ['arch', 'bulk'], true)
    return { pieces: [a, j, b], gate: beyond(b), wide: false, path: [...tubePath(a), center(j), ...tubePath(b)], spurs: [] }
  },
})

/** 曲がり角の部屋の、横の壁にゲート */
const elbow = (side: Side): Pattern => ({
  name: 'elbow',
  turn: side < 0 ? 1 : -1,
  weight: 2,
  build(rand, at, end) {
    const a = tube(rand, at, pick(rand, [TUBE.short, TUBE.mid]), [end, 'arch'])
    const exit: Opening = { wall: sideWall(side), at: 4.5, type: 'gate' }
    const j = junction(rand, beyond(a), 9, 4.2, [exit])
    return { pieces: [a, j], gate: openingPlace(j, exit), wide: false, path: [...tubePath(a), center(j)], spurs: [] }
  },
})

/** 広い貨物室。ゲートは奥か、横の壁 */
const bay = (wall: 'north' | 'west' | 'east'): Pattern => ({
  name: 'bay',
  turn: wall === 'north' ? 0 : wall === 'west' ? 1 : -1,
  weight: wall === 'north' ? 2 : 1,
  build(rand, at, end) {
    const a = tube(rand, at, TUBE.short, [end, 'arch'])
    const exit: Opening = { wall, at: wall === 'north' ? 0 : 11, type: 'gate' }
    const r = room(rand, beyond(a), 14, 16, 5.4, 'bay', [exit])
    const front = wall === 'north' ? worldOf(r.at, 0, -r.d + 3) : worldOf(r.at, (wall === 'west' ? -1 : 1) * (r.w / 2 - 3), -11)
    return { pieces: [a, r], gate: openingPlace(r, exit), wide: true, path: [...tubePath(a), center(r), front], spurs: [] }
  },
})

/** 真ん中に機械のある部屋。左右どちらからでも回りこめる */
const reactor: Pattern = {
  name: 'reactor',
  turn: 0,
  weight: 2,
  build(rand, at, end) {
    const a = tube(rand, at, TUBE.short, [end, 'arch'])
    const exit: Opening = { wall: 'north', at: 0, type: 'gate' }
    const r = room(rand, beyond(a), 14, 14, 6, 'reactor', [exit])
    const around = rand() < 0.5 ? -4.4 : 4.4
    const path = [...tubePath(a), worldOf(r.at, 0, -1.6), worldOf(r.at, around, -r.d / 2), worldOf(r.at, 0, -r.d + 3)]
    return { pieces: [a, r], gate: openingPlace(r, exit), wide: true, path, spurs: [] }
  },
}

/** 2 階のある部屋。横の壁に沿って、階段で上がる 2 階がある */
const loft: Pattern = {
  name: 'loft',
  turn: 0,
  weight: 2,
  build(rand, at, end) {
    const a = tube(rand, at, TUBE.short, [end, 'arch'])
    const exit: Opening = { wall: 'north', at: 0, type: 'gate' }
    const r = room(rand, beyond(a), 14, 16, 6.2, 'loft', [exit])
    return {
      pieces: [a, r],
      gate: openingPlace(r, exit),
      wide: false,
      path: [...tubePath(a), center(r), worldOf(r.at, 0, -r.d + 3)],
      spurs: [],
    }
  },
}

/** 十字路。横には、行き止まりの倉庫 */
const cross: Pattern = {
  name: 'cross',
  turn: 0,
  weight: 2,
  build(rand, at, end) {
    const a = tube(rand, at, TUBE.short, [end, 'arch'])
    const sides: Side[] = rand() < 0.35 ? [-1, 1] : [rand() < 0.5 ? -1 : 1]
    const ahead: Opening = { wall: 'north', at: 0, type: 'arch' }
    const exits = sides.map((side): Opening => ({ wall: sideWall(side), at: 4, type: 'arch' }))
    const j = room(rand, beyond(a), 8, 8, 3.9, 'junction', [ahead, ...exits])
    const b = tube(rand, openingPlace(j, ahead), pick(rand, [TUBE.short, TUBE.mid]), ['arch', 'bulk'], true)
    const path = [...tubePath(a), center(j)]
    const closets = exits.flatMap((exit) => {
      const stub = tube(rand, openingPlace(j, exit), TUBE.stub, ['arch', 'arch'])
      return [stub, room(rand, beyond(stub), 7, 7, 3.6, 'store', [])]
    })
    const spurs = closets.flatMap((piece) => (piece.kind === 'room' ? [{ from: path.length - 1, to: center(piece) }] : []))
    return { pieces: [a, j, b, ...closets], gate: beyond(b), wide: false, path: [...path, ...tubePath(b)], spurs }
  },
}

/** 横へ 1 本ずれる、S 字の通路 */
const zig = (side: Side): Pattern => ({
  name: 'zig',
  turn: 0,
  weight: 1,
  build(rand, at, end) {
    const a = tube(rand, at, TUBE.short, [end, 'arch'])
    const out: Opening = { wall: sideWall(side), at: 4, type: 'arch' }
    const j1 = junction(rand, beyond(a), 8, 3.9, [out])
    const b = tube(rand, openingPlace(j1, out), TUBE.short, ['arch', 'arch'])
    const back: Opening = { wall: sideWall(-side as Side), at: 4, type: 'arch' }
    const j2 = junction(rand, beyond(b), 8, 3.9, [back])
    const c = tube(rand, openingPlace(j2, back), TUBE.short, ['arch', 'bulk'], true)
    const path = [...tubePath(a), center(j1), ...tubePath(b), center(j2), ...tubePath(c)]
    return { pieces: [a, j1, b, j2, c], gate: beyond(c), wide: false, path, spurs: [] }
  },
})

const PATTERNS: Pattern[] = [
  straight,
  bend(-1),
  bend(1),
  elbow(-1),
  elbow(1),
  bay('north'),
  bay('west'),
  bay('east'),
  reactor,
  loft,
  cross,
  zig(-1),
  zig(1),
]

/** 最初の区画: みんなが出発するドックと、1 つ目のゲートが見える短い通路 */
function opening(rand: Rand, at: Place): Draft & { dock: Room } {
  const exit: Opening = { wall: 'north', at: 0, type: 'arch' }
  const dock: Room = { ...room(rand, at, 12, 10, 4.6, 'dock', [exit]), openings: [{ wall: 'south', at: 0, type: 'sealed' }, exit] }
  const t = tube(rand, openingPlace(dock, exit), TUBE.short, ['arch', 'bulk'], true)
  return { dock, pieces: [dock, t], gate: beyond(t), wide: false, path: [center(dock), ...tubePath(t)], spurs: [] }
}

const TERMINALS: Terminal[] = [
  { x: 1.95, z: 1.85, turn: -0.44 },
  { x: -1.95, z: 1.85, turn: 0.44 },
]
/** 広い部屋のゲートには、外側にもう 1 組。何人かで同時に答えても、端末の前が混まないようにするため */
const WIDE_TERMINALS: Terminal[] = [...TERMINALS, { x: 3.75, z: 1.45, turn: -0.62 }, { x: -3.75, z: 1.45, turn: 0.62 }]

/** ほかの部品とのあいだに空ける幅と、ゲートの先に空けておく長さ（次の区画を置けるようにする） */
const GAP = 0.9
const AHEAD = 24

const hallFloorAt = (at: Place) => rectOf(at, -HALL.half, HALL.half, 0, -HALL.depth)

/**
 * count 問の小テストの間取りを作る。seed が同じなら、同じ間取りになる。
 * 南へは進ませないのは、北へ進むか横へ折れるだけなら、前に置いた区画のほうへ戻らず、行き止まりで置けなくなることがないため
 */
export function createLayout(count: number, seed: number): Layout {
  const rand = seeded(seed)
  const stages: Stage[] = []
  const taken: Rect[] = []
  let cursor: Place = { x: 0, z: 0, q: 0 }
  let end: TubeEnd = 'bulk'
  let previous = ''
  let spawns: Spot[] = []

  const fits = (draft: Draft, last: boolean) => {
    const turned = draft.gate
    // 直前の区画の最後の部品とは、ゲートで接しているので、重なりだけを見る
    const neighbor = taken.length - 1
    const clear = (rect: Rect) => taken.every((other, i) => !overlaps(i === neighbor ? grown(rect, -0.05) : grown(rect, GAP), other))
    const ahead = last ? grown(hallFloorAt(turned), 1) : rectOf(turned, -HALF - 1, HALF + 1, -0.5, -AHEAD)
    return draft.pieces.every((piece) => clear(floorOf(piece))) && clear(ahead)
  }

  for (let n = 0; n < count; n++) {
    const last = n === count - 1
    let draft: Draft | null = null
    if (n === 0) {
      const first = opening(rand, cursor)
      draft = first
      spawns = [-3.3, -1.1, 1.1, 3.3].flatMap((x) => [-3.4, -6.2].map((z) => worldOf(first.dock.at, x, z)))
    } else {
      // 同じ形を続けない。最後の区画は北向きで終える（メインコアの奥の窓を、惑星のある北へ向けるため）
      const usable = PATTERNS.filter((p) => {
        const q = quarter(cursor.q + p.turn)
        return q !== 2 && (!last || q === 0) && p.name !== previous
      })
      const order: Pattern[] = []
      const pool = [...usable]
      while (pool.length) {
        let roll = rand() * pool.reduce((sum, p) => sum + p.weight, 0)
        const at = pool.findIndex((p) => (roll -= p.weight) < 0)
        order.push(...pool.splice(Math.max(0, at), 1))
      }
      for (const pattern of order) {
        const tried = pattern.build(rand, cursor, end)
        if (!fits(tried, last)) continue
        draft = tried
        previous = pattern.name
        break
      }
      // どれも置けなければ、まっすぐ（横向きのまま最後になったら、北へ曲がる）
      if (!draft) {
        const fallback = !last || cursor.q === 0 ? straight : bend(cursor.q === 1 ? 1 : -1)
        draft = fallback.build(rand, cursor, end)
        previous = fallback.name
      }
    }
    const floor = draft.pieces.map(floorOf)
    // ゲートに接する部品を最後に積む（次の区画の fits が、接している相手として見る）
    const touching = draft.pieces.findIndex((piece) => overlaps(grown(floorOf(piece), 0.2), rectOf(draft.gate, -0.5, 0.5, 0.5, -0.5)))
    taken.push(...floor.filter((_, i) => i !== touching), floor[Math.max(0, touching)])
    stages.push({
      pieces: draft.pieces,
      gate: { at: draft.gate, terminals: draft.wide ? WIDE_TERMINALS : TERMINALS },
      floor,
      walk: draft.pieces.map(walkOf),
      path: draft.path,
      spurs: draft.spurs,
      decks: [],
      gems: [],
    })
    cursor = draft.gate
    end = 'bulk'
  }

  const hall = cursor
  const hallFloor = hallFloorAt(hall)
  const floors = [...stages.flatMap((stage) => stage.floor), hallFloor]
  // 窓は、外に何もない側にだけ付ける。ほかの区画が窓の外に浮かんで見えないようにするため
  for (const piece of stages.flatMap((stage) => stage.pieces)) {
    if (piece.kind !== 'tube' || (piece.look !== 'window' && piece.look !== 'gallery')) continue
    // まっすぐ外と、斜めに見える範囲。斜めの範囲を壁から離すのは、通路の両端の部屋（通路より幅が広い）を数えないため
    const open = (side: Side) => {
      const along = piece.look === 'gallery' ? piece.length : 13.5
      const views = [
        rectOf(piece.at, side * (HALF + 0.5), side * 80, -1.5, -along),
        rectOf(piece.at, side * (HALF + 4.3), side * 80, 6, -along - 10.5),
      ]
      return floors.every((other) => views.every((view) => !overlaps(view, other)))
    }
    // 北を向く側を先に試す（惑星が見える）
    const north: Side = SIN[piece.at.q] >= 0 ? 1 : -1
    const sides: Side[] = piece.at.q === 0 ? [piece.side, -piece.side as Side] : [north, -north as Side]
    const clear = sides.filter(open)
    // 両側が窓の通路（gallery）は、両側とも外に何もないときだけ。片側だけなら、窓 1 つの通路にする
    if (piece.look === 'gallery' && clear.length < 2) piece.look = piece.length >= TUBE.mid ? 'window' : 'plain'
    if (clear.length) piece.side = clear[0]
    else piece.look = 'plain'
  }
  // 窓を決めたあとで置く。集めるものの場所は、通路の見た目で変わるため
  for (const stage of stages)
    for (const piece of stage.pieces) {
      stage.decks.push(...slabsOf(piece).map(({ x0, x1, z0, z1, top }) => ({ rect: rectOf(piece.at, x0, x1, z0, z1), top })))
      stage.gems.push(...perchesOf(piece).map(({ x, z, top }) => ({ ...worldOf(piece.at, x, z), y: top + FLOAT })))
    }

  return {
    stages,
    hall,
    hallFloor,
    hallWalk: rectOf(hall, -HALL.half + AT_WALL, HALL.half - AT_WALL, -AT_BULK, -HALL.depth + BODY + 0.1),
    doors: stages.map((stage, gate) => ({
      rect: rectOf(stage.gate.at, -DOORWAY + BODY, DOORWAY - BODY, AT_BULK + 0.05, -AT_BULK - 0.05),
      gate,
    })),
    spawns,
    heading: 0,
  }
}
