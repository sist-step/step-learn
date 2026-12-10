/// <reference lib="dom" />

import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three'

// 画像のファイルを置かずに、その場で描いて作る。写真のテクスチャは 1 枚が数 MB あり、小テストを開くたびに取りに行くには重いため。
// 色だけでなく、凹凸（normalMap）と、すき間の影・粗さ・金属かどうか（orm）も同じ形から作って、光の当たり方で質感が出るようにする

/** 質感 1 つ分のテクスチャ。orm は R にすき間の影、G に粗さ、B に金属かどうかを入れる（three.js の aoMap・roughnessMap・metalnessMap が読むチャンネル） */
export type Surface = { map: CanvasTexture; normalMap: CanvasTexture; orm: CanvasTexture }

type Rgb = [number, number, number]
type Field = Float32Array
type Paper = CanvasRenderingContext2D

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (t: number) => t * t * (3 - 2 * t)
const step = (from: number, to: number, v: number) => smooth(clamp01((v - from) / (to - from)))
const css = ([r, g, b]: Rgb, alpha = 1) => `rgb(${r} ${g} ${b} / ${alpha})`

// Math.random を使わないのは、開くたびに模様が変わると、隣り合う面の継ぎ目の位置まで毎回変わってしまうため
export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}

export function sheet(width: number, height = width): Paper {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas.getContext('2d', { willReadFrequently: true })!
}

export function textureOf(paper: Paper, color: boolean, repeat = true) {
  const texture = new CanvasTexture(paper.canvas)
  if (color) texture.colorSpace = SRGBColorSpace
  if (repeat) texture.wrapS = texture.wrapT = RepeatWrapping
  // 床を浅い角度で見たときに、奥の模様がぼやけてつぶれないようにする
  texture.anisotropy = 8
  return texture
}

function fieldOf(paper: Paper): Field {
  const { width, height } = paper.canvas
  const { data } = paper.getImageData(0, 0, width, height)
  const out = new Float32Array(width * height)
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4] / 255
  return out
}

/** 端と端がつながる、なめらかな乱れ。px・py は、横と縦にいくつの山を置くか */
function noise(w: number, h: number, px: number, py: number, seed: number): Field {
  const rand = seeded(seed)
  const lattice = Float32Array.from({ length: px * py }, rand)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * py
    const y0 = Math.floor(fy)
    const y1 = (y0 + 1) % py
    const ty = smooth(fy - y0)
    for (let x = 0; x < w; x++) {
      const fx = (x / w) * px
      const x0 = Math.floor(fx)
      const x1 = (x0 + 1) % px
      const tx = smooth(fx - x0)
      const top = lattice[y0 * px + x0] + (lattice[y0 * px + x1] - lattice[y0 * px + x0]) * tx
      const bottom = lattice[y1 * px + x0] + (lattice[y1 * px + x1] - lattice[y1 * px + x0]) * tx
      out[y * w + x] = top + (bottom - top) * ty
    }
  }
  return out
}

/** 細かさの違う乱れを重ねたもの。0〜1 で、0.5 のまわりに集まる */
function fbm(w: number, h: number, px: number, py: number, octaves: number, seed: number): Field {
  const out = new Float32Array(w * h)
  let amp = 1
  let total = 0
  for (let o = 0; o < octaves; o++) {
    const layer = noise(w, h, Math.min(w, px << o), Math.min(h, py << o), seed + o * 101)
    for (let i = 0; i < out.length; i++) out[i] += layer[i] * amp
    total += amp
    amp *= 0.5
  }
  for (let i = 0; i < out.length; i++) out[i] /= total
  return out
}

/** 端をつないだまま、ぼかす */
function blur(src: Field, w: number, h: number, r: number): Field {
  const span = 2 * r + 1
  let from = src
  for (let pass = 0; pass < 2; pass++) {
    const across = new Float32Array(w * h)
    for (let y = 0; y < h; y++) {
      const row = y * w
      let sum = 0
      for (let k = -r; k <= r; k++) sum += from[row + ((k + w) % w)]
      for (let x = 0; x < w; x++) {
        across[row + x] = sum / span
        sum += from[row + ((x + r + 1) % w)] - from[row + ((x - r + w) % w)]
      }
    }
    const down = new Float32Array(w * h)
    for (let x = 0; x < w; x++) {
      let sum = 0
      for (let k = -r; k <= r; k++) sum += across[((k + h) % h) * w + x]
      for (let y = 0; y < h; y++) {
        down[y * w + x] = sum / span
        sum += across[((y + r + 1) % h) * w + x] - across[((y - r + h) % h) * w + x]
      }
    }
    from = down
  }
  return from
}

/** 細いひっかき傷。端をまたぐ傷も、反対側へつながるように描く */
function scratches(w: number, h: number, count: number, seed: number, slant = 0.5): Field {
  const rand = seeded(seed)
  const paper = sheet(w, h)
  paper.fillStyle = '#000'
  paper.fillRect(0, 0, w, h)
  paper.lineWidth = 1
  for (let i = 0; i < count; i++) {
    const x = rand() * w
    const y = rand() * h
    const angle = (rand() - 0.5) * Math.PI * slant
    const length = 8 + rand() * rand() * 90
    paper.strokeStyle = `rgb(255 255 255 / ${0.25 + rand() * 0.6})`
    for (const ox of [-w, 0, w])
      for (const oy of [-h, 0, h]) {
        paper.beginPath()
        paper.moveTo(x + ox, y + oy)
        paper.lineTo(x + ox + Math.cos(angle) * length, y + oy + Math.sin(angle) * length)
        paper.stroke()
      }
  }
  return fieldOf(paper)
}

/** 色・高さ・粗さ・金属から、テクスチャの組を作る。高さから、凹凸と、へこんだ所の影を求める */
function pack(color: Paper, image: ImageData, height: Field, rough: Field, metal: Field, bump: number, repeat = true): Surface {
  const { width: w, height: h } = image
  const around = blur(height, w, h, 5)
  const ormPaper = sheet(w, h)
  const orm = ormPaper.createImageData(w, h)
  const normalPaper = sheet(w, h)
  const normal = normalPaper.createImageData(w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const at = i * 4
      const ao = clamp01(1 - Math.max(0, around[i] - height[i]) * 3.4)
      const shade = 0.5 + 0.5 * ao
      image.data[at] *= shade
      image.data[at + 1] *= shade
      image.data[at + 2] *= shade
      orm.data[at] = ao * 255
      orm.data[at + 1] = clamp01(rough[i]) * 255
      orm.data[at + 2] = clamp01(metal[i]) * 255
      orm.data[at + 3] = 255
      const dx = (height[y * w + ((x + 1) % w)] - height[y * w + ((x - 1 + w) % w)]) * bump
      const dy = (height[((y + 1) % h) * w + x] - height[((y - 1 + h) % h) * w + x]) * bump
      const length = Math.hypot(dx, dy, 1)
      // 縦の向きを反転しないのは、キャンバスは下向きが正で、テクスチャにすると上下が入れ替わり、そのままで上向きの凹凸になるため
      normal.data[at] = (-dx / length) * 127.5 + 127.5
      normal.data[at + 1] = (dy / length) * 127.5 + 127.5
      normal.data[at + 2] = (1 / length) * 127.5 + 127.5
      normal.data[at + 3] = 255
    }
  color.putImageData(image, 0, 0)
  ormPaper.putImageData(orm, 0, 0)
  normalPaper.putImageData(normal, 0, 0)
  return { map: textureOf(color, true, repeat), normalMap: textureOf(normalPaper, false, repeat), orm: textureOf(ormPaper, false, repeat) }
}

const mix = (data: Uint8ClampedArray, at: number, [r, g, b]: Rgb, amount: number) => {
  data[at] += (r - data[at]) * amount
  data[at + 1] += (g - data[at + 1]) * amount
  data[at + 2] += (b - data[at + 2]) * amount
}

const disc = (paper: Paper, x: number, y: number, r: number) => {
  paper.beginPath()
  paper.arc(x, y, r, 0, Math.PI * 2)
  paper.fill()
}

const gray = (v: number) => `rgb(${v} ${v} ${v})`

const BARE: Rgb = [124, 128, 134]
const DIRT: Rgb = [46, 39, 32]

// ---------------------------------------------------------------- 塗装した鉄板のパネル（壁・天井・隔壁）

type Plating = {
  seed: number
  cols: number
  rows: number
  base: Rgb
  /** ボルトの半径（px）。0 なら打たない */
  bolt?: number
  /** 塗装のはがれ（0〜1） */
  chips?: number
  /** 汚れ（0〜1） */
  grime?: number
  /** パネルごとの押し出し・通気口・注意書きを付けるか */
  detail?: boolean
}

function caution(paper: Paper, x: number, y: number, rand: () => number) {
  const kind = Math.floor(rand() * 3)
  if (kind === 0) {
    paper.fillStyle = css([206, 162, 34])
    paper.fillRect(x - 26, y - 17, 52, 34)
    paper.fillStyle = css([24, 24, 26])
    paper.beginPath()
    paper.moveTo(x - 14, y + 9)
    paper.lineTo(x - 3, y - 10)
    paper.lineTo(x + 8, y + 9)
    paper.closePath()
    paper.fill()
    for (let k = 0; k < 3; k++) paper.fillRect(x + 12, y - 8 + k * 7, 9, 3)
  } else if (kind === 1) {
    paper.fillStyle = css([26, 30, 36], 0.78)
    paper.font = '700 30px ui-monospace, Menlo, Consolas, monospace'
    paper.textAlign = 'center'
    paper.textBaseline = 'middle'
    paper.fillText(`${'ABCDEF'[Math.floor(rand() * 6)]}-${10 + Math.floor(rand() * 89)}`, x, y)
  } else {
    paper.fillStyle = css([164, 44, 36], 0.9)
    paper.fillRect(x - 40, y - 5, 80, 10)
    paper.fillStyle = css([26, 30, 36], 0.6)
    for (let k = 0; k < 4; k++) paper.fillRect(x - 40 + k * 22, y + 12, 16, 4)
  }
}

export function plating({ seed, cols, rows, base, bolt = 4, chips = 0.5, grime = 0.6, detail = true }: Plating): Surface {
  const size = 512
  const rand = seeded(seed)
  const high = sheet(size)
  const color = sheet(size)
  const edges = sheet(size)
  const gap = 3
  const cw = size / cols
  const ch = size / rows
  high.fillStyle = gray(36)
  high.fillRect(0, 0, size, size)
  color.fillStyle = css(base)
  color.fillRect(0, 0, size, size)
  edges.fillStyle = '#000'
  edges.fillRect(0, 0, size, size)
  edges.strokeStyle = '#fff'
  edges.lineWidth = 9
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = c * cw + gap / 2
      const y = r * ch + gap / 2
      const pw = cw - gap
      const ph = ch - gap
      const m = Math.min(pw, ph) * 0.15
      high.fillStyle = gray(128)
      high.fillRect(x, y, pw, ph)
      edges.strokeRect(x, y, pw, ph)
      const tint = rand()
      color.fillStyle = tint > 0.5 ? `rgb(255 255 255 / ${(tint - 0.5) * 0.14})` : `rgb(0 0 0 / ${(0.5 - tint) * 0.2})`
      color.fillRect(x, y, pw, ph)
      const kind = detail ? Math.floor(rand() * 6) : 0
      if (kind === 1) {
        high.fillStyle = gray(104)
        high.fillRect(x + m, y + m, pw - 2 * m, ph - 2 * m)
        high.fillStyle = gray(120)
        high.fillRect(x + m + 5, y + m + 5, pw - 2 * m - 10, ph - 2 * m - 10)
        edges.strokeRect(x + m, y + m, pw - 2 * m, ph - 2 * m)
      } else if (kind === 2) {
        high.fillStyle = gray(152)
        for (let k = 0; k < 4; k++) high.fillRect(x + m, y + ph * (0.28 + k * 0.13), pw - 2 * m, 8)
      } else if (kind === 3) {
        high.fillStyle = gray(20)
        color.fillStyle = 'rgb(4 5 6 / 0.82)'
        for (let k = 0; k < 6; k++) {
          high.fillRect(x + pw * 0.28, y + ph * 0.3 + k * 12, pw * 0.44, 6)
          color.fillRect(x + pw * 0.28, y + ph * 0.3 + k * 12, pw * 0.44, 6)
        }
      } else if (kind === 4) caution(color, x + pw / 2, y + ph * 0.6, rand)
      if (bolt > 0)
        for (const bx of [x + m * 0.55, x + pw - m * 0.55])
          for (const by of [y + m * 0.55, y + ph - m * 0.55]) {
            high.fillStyle = gray(196)
            disc(high, bx, by, bolt)
            high.fillStyle = gray(120)
            disc(high, bx, by, bolt * 0.42)
            color.fillStyle = 'rgb(0 0 0 / 0.22)'
            disc(color, bx, by, bolt + 1.5)
            edges.fillStyle = '#fff'
            disc(edges, bx, by, bolt + 2)
          }
    }
  const height = blur(fieldOf(high), size, size, 1)
  const edge = blur(fieldOf(edges), size, size, 3)
  const scratch = scratches(size, size, 70, seed + 7)
  const low = fbm(size, size, 3, 3, 4, seed + 1)
  const fine = fbm(size, size, 26, 26, 3, seed + 2)
  const streak = fbm(size, size, 56, 2, 2, seed + 3)
  const micro = noise(size, size, 128, 128, seed + 4)
  const rough = new Float32Array(size * size)
  const metal = new Float32Array(size * size)
  const image = color.getImageData(0, 0, size, size)
  for (let i = 0; i < rough.length; i++) {
    const at = i * 4
    const chip = step(0, 0.1, edge[i] * 0.75 + fine[i] * 0.9 + low[i] * 0.35 - (1.6 - chips * 0.3))
    const dirt = clamp01((low[i] * 0.7 + streak[i] * 0.6 - 0.55) * 2.2 + edge[i] * 0.3) * grime
    mix(image.data, at, DIRT, dirt * 0.5)
    const shine = 0.7 + micro[i] * 0.6
    mix(image.data, at, [BARE[0] * shine, BARE[1] * shine, BARE[2] * shine], chip)
    image.data[at] += scratch[i] * 38
    image.data[at + 1] += scratch[i] * 38
    image.data[at + 2] += scratch[i] * 40
    rough[i] = 0.5 + (fine[i] - 0.5) * 0.3 + dirt * 0.32 - scratch[i] * 0.2
    rough[i] += (0.34 + micro[i] * 0.16 - rough[i]) * chip
    metal[i] = chip
    height[i] += (low[i] - 0.5) * 0.06 + (micro[i] - 0.5) * 0.012 - chip * 0.035
  }
  return pack(color, image, height, rough, metal, 5)
}

// ---------------------------------------------------------------- 縞鋼板（すべり止めの付いた鉄の床）

export function tread(seed: number): Surface {
  const size = 512
  const pitch = 32
  const high = sheet(size)
  high.fillStyle = gray(64)
  high.fillRect(0, 0, size, size)
  for (let gy = 0; gy < size / pitch; gy++)
    for (let gx = 0; gx < size / pitch; gx++) {
      high.save()
      high.translate(gx * pitch + pitch / 2, gy * pitch + pitch / 2)
      high.rotate(((gx + gy) % 2 ? 1 : -1) * (Math.PI / 4))
      high.fillStyle = gray(150)
      high.beginPath()
      high.ellipse(0, 0, 16.5, 4.8, 0, 0, Math.PI * 2)
      high.fill()
      high.fillStyle = gray(232)
      high.beginPath()
      high.ellipse(0, 0, 13.5, 2.6, 0, 0, Math.PI * 2)
      high.fill()
      high.restore()
    }
  const height = blur(fieldOf(high), size, size, 1)
  const low = fbm(size, size, 3, 3, 4, seed + 1)
  const worn = fbm(size, size, 5, 5, 3, seed + 2)
  const micro = noise(size, size, 160, 160, seed + 3)
  const scratch = scratches(size, size, 110, seed + 4, 2)
  const color = sheet(size)
  const image = color.createImageData(size, size)
  const rough = new Float32Array(size * size)
  const metal = new Float32Array(size * size)
  for (let i = 0; i < rough.length; i++) {
    const at = i * 4
    const top = step(0.42, 0.75, height[i])
    const dirt = clamp01((low[i] - 0.36) * 2.6) * (1 - top * 0.75)
    const polish = top * (0.45 + worn[i] * 0.7)
    const tone = 0.85 + micro[i] * 0.3
    image.data[at] = 52 * tone
    image.data[at + 1] = 56 * tone
    image.data[at + 2] = 62 * tone
    image.data[at + 3] = 255
    mix(image.data, at, [168, 172, 178], clamp01(polish) * 0.8)
    mix(image.data, at, DIRT, dirt * 0.6)
    image.data[at] += scratch[i] * 46
    image.data[at + 1] += scratch[i] * 46
    image.data[at + 2] += scratch[i] * 48
    rough[i] = 0.58 - polish * 0.32 + dirt * 0.3 - scratch[i] * 0.22 + (micro[i] - 0.5) * 0.1
    metal[i] = 1 - dirt * 0.7
    height[i] += (micro[i] - 0.5) * 0.02
  }
  return pack(color, image, height, rough, metal, 6)
}

// ---------------------------------------------------------------- ヘアラインの入った鋼（枠・手すり・配管の留め具）

export function brushed(seed: number): Surface {
  const size = 512
  const lines = fbm(size, size, 2, 128, 3, seed)
  const low = fbm(size, size, 4, 4, 3, seed + 1)
  const scratch = scratches(size, size, 50, seed + 2, 0.25)
  const color = sheet(size)
  const image = color.createImageData(size, size)
  const height = new Float32Array(size * size)
  const rough = new Float32Array(size * size)
  const metal = new Float32Array(size * size).fill(1)
  for (let i = 0; i < rough.length; i++) {
    const at = i * 4
    const tone = 0.8 + lines[i] * 0.32 + (low[i] - 0.5) * 0.16
    image.data[at] = 150 * tone
    image.data[at + 1] = 156 * tone
    image.data[at + 2] = 164 * tone
    image.data[at + 3] = 255
    image.data[at] += scratch[i] * 40
    image.data[at + 1] += scratch[i] * 40
    image.data[at + 2] += scratch[i] * 40
    height[i] = 0.5 + (lines[i] - 0.5) * 0.25
    rough[i] = 0.3 + lines[i] * 0.16 + clamp01((low[i] - 0.5) * 2) * 0.22 - scratch[i] * 0.12
  }
  return pack(color, image, height, rough, metal, 1.6)
}

// ---------------------------------------------------------------- 焼き付け塗装（配管・端末の箱）。白で作り、色は材質の color で付ける

export function enamel(seed: number): Surface {
  const size = 512
  const peel = fbm(size, size, 64, 64, 2, seed)
  const low = fbm(size, size, 3, 3, 4, seed + 1)
  const fine = fbm(size, size, 22, 22, 3, seed + 2)
  const micro = noise(size, size, 128, 128, seed + 3)
  const scratch = scratches(size, size, 40, seed + 4, 2)
  const color = sheet(size)
  const image = color.createImageData(size, size)
  const height = new Float32Array(size * size)
  const rough = new Float32Array(size * size)
  const metal = new Float32Array(size * size)
  for (let i = 0; i < rough.length; i++) {
    const at = i * 4
    const chip = step(0, 0.06, fine[i] * 0.9 + low[i] * 0.55 - 1.0)
    const dirt = clamp01((low[i] - 0.48) * 2.4)
    image.data[at] = image.data[at + 1] = image.data[at + 2] = 232
    image.data[at + 3] = 255
    mix(image.data, at, [120, 108, 96], dirt * 0.4)
    const shine = 0.7 + micro[i] * 0.6
    mix(image.data, at, [BARE[0] * shine, BARE[1] * shine, BARE[2] * shine], chip)
    image.data[at] += scratch[i] * 20
    image.data[at + 1] += scratch[i] * 20
    image.data[at + 2] += scratch[i] * 20
    height[i] = 0.5 + (peel[i] - 0.5) * 0.14 - chip * 0.08
    rough[i] = 0.42 + (fine[i] - 0.5) * 0.2 + dirt * 0.25 - scratch[i] * 0.15 - chip * 0.08
    metal[i] = chip
  }
  return pack(color, image, height, rough, metal, 2.2)
}

// ---------------------------------------------------------------- 黄と黒のしま模様（扉の枠・床の注意の線）

export function hazard(seed: number): Surface {
  const size = 256
  const low = fbm(size, size, 4, 4, 4, seed)
  const fine = fbm(size, size, 30, 30, 3, seed + 1)
  const scratch = scratches(size, size, 50, seed + 2, 2)
  const color = sheet(size)
  const image = color.createImageData(size, size)
  const height = new Float32Array(size * size)
  const rough = new Float32Array(size * size)
  const metal = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const at = i * 4
      const yellow = (x + y) % 64 < 32
      const chip = step(0, 0.08, fine[i] * 0.9 + low[i] * 0.6 - 0.93)
      const dirt = clamp01((low[i] - 0.4) * 2.2)
      image.data[at] = yellow ? 212 : 26
      image.data[at + 1] = yellow ? 160 : 26
      image.data[at + 2] = yellow ? 24 : 28
      image.data[at + 3] = 255
      mix(image.data, at, DIRT, dirt * 0.45)
      mix(image.data, at, [96, 98, 102], chip)
      height[i] = 0.5 - chip * 0.2 + (fine[i] - 0.5) * 0.05
      rough[i] = 0.5 + dirt * 0.3 - scratch[i] * 0.2 - chip * 0.1
      metal[i] = chip
    }
  return pack(color, image, height, rough, metal, 2)
}

// ---------------------------------------------------------------- 羽根板の格子（通気口・床の溝のふた）

export function grate(seed: number): Surface {
  const size = 256
  const row = 16
  const low = fbm(size, size, 4, 4, 3, seed)
  const micro = noise(size, size, 96, 96, seed + 1)
  const color = sheet(size)
  const image = color.createImageData(size, size)
  const height = new Float32Array(size * size)
  const rough = new Float32Array(size * size)
  const metal = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const at = i * 4
      const t = (y % row) / row
      const post = x % 128 < 9
      const bar = post || t < 0.56
      const lift = post ? 0.9 : bar ? 0.85 - t * 0.5 : 0.04
      const tone = bar ? 0.8 + micro[i] * 0.4 : 0.12
      const dust = clamp01((low[i] - 0.45) * 2.4) * (bar ? 1 : 0)
      image.data[at] = 58 * tone
      image.data[at + 1] = 62 * tone
      image.data[at + 2] = 68 * tone
      image.data[at + 3] = 255
      mix(image.data, at, DIRT, dust * 0.5)
      height[i] = lift
      rough[i] = bar ? 0.44 + dust * 0.3 + (micro[i] - 0.5) * 0.14 : 0.9
      metal[i] = bar ? 1 - dust * 0.6 : 0
    }
  return pack(color, image, blur(height, size, size, 1), rough, metal, 7)
}

// ---------------------------------------------------------------- 隔壁の扉（片側 1 枚分。繰り返さずに 1 枚をそのまま貼る）

export function door(seed: number): Surface {
  const w = 512
  const h = 1024
  const high = sheet(w, h)
  const color = sheet(w, h)
  const edges = sheet(w, h)
  high.fillStyle = gray(150)
  high.fillRect(0, 0, w, h)
  high.fillStyle = gray(122)
  high.fillRect(24, 24, w - 48, h - 48)
  color.fillStyle = css([70, 82, 94])
  color.fillRect(0, 0, w, h)
  edges.fillStyle = '#000'
  edges.fillRect(0, 0, w, h)
  edges.strokeStyle = '#fff'
  edges.lineWidth = 12
  edges.strokeRect(0, 0, w, h)
  edges.strokeRect(24, 24, w - 48, h - 48)
  const panels: [y: number, height: number][] = [
    [58, 250],
    [352, 270],
    [666, 150],
  ]
  for (const [y, height] of panels) {
    high.fillStyle = gray(92)
    high.fillRect(52, y, w - 104, height)
    high.fillStyle = gray(104)
    high.fillRect(60, y + 8, w - 120, height - 16)
    color.fillStyle = 'rgb(0 0 0 / 0.14)'
    color.fillRect(52, y, w - 104, height)
    edges.strokeRect(52, y, w - 104, height)
    high.fillStyle = gray(132)
    for (let k = 1; k < 4; k++) high.fillRect(76, y + (height * k) / 4 - 4, w - 152, 8)
  }
  for (const y of [322, 636]) {
    high.fillStyle = gray(186)
    high.fillRect(24, y, w - 48, 18)
    edges.strokeRect(24, y, w - 48, 18)
  }
  // 取っ手のくぼみ。扉の合わせ目の側（右端）に置く
  high.fillStyle = gray(40)
  high.fillRect(w - 96, 440, 30, 110)
  color.fillStyle = 'rgb(0 0 0 / 0.6)'
  color.fillRect(w - 96, 440, 30, 110)
  high.fillStyle = gray(204)
  for (let y = 40; y < h - 24; y += 52)
    for (const x of [12, w - 12]) {
      disc(high, x, y, 4.5)
      edges.fillStyle = '#fff'
      disc(edges, x, y, 7)
      high.fillStyle = gray(204)
    }
  // 足もとの注意のしま模様
  color.save()
  color.beginPath()
  color.rect(24, 846, w - 48, 138)
  color.clip()
  color.fillStyle = css([206, 156, 26])
  color.fillRect(0, 840, w, 150)
  color.fillStyle = css([24, 24, 26])
  for (let x = -200; x < w + 200; x += 96) {
    color.beginPath()
    color.moveTo(x, 990)
    color.lineTo(x + 48, 990)
    color.lineTo(x + 198, 840)
    color.lineTo(x + 150, 840)
    color.closePath()
    color.fill()
  }
  color.restore()
  // 合わせ目へ向かう白い矢印。文字にしないのは、もう片側の扉に左右を反転して貼るので、文字だと鏡文字になるため
  color.fillStyle = 'rgb(226 230 232 / 0.82)'
  for (let k = 0; k < 3; k++) {
    const x = 150 + k * 62
    color.beginPath()
    color.moveTo(x, 150)
    color.lineTo(x + 30, 150)
    color.lineTo(x + 58, 184)
    color.lineTo(x + 30, 218)
    color.lineTo(x, 218)
    color.lineTo(x + 28, 184)
    color.closePath()
    color.fill()
  }
  const height = blur(fieldOf(high), w, h, 1)
  const edge = blur(fieldOf(edges), w, h, 4)
  const scratch = scratches(w, h, 160, seed + 1, 0.8)
  const low = fbm(w, h, 3, 6, 4, seed + 2)
  const fine = fbm(w, h, 26, 52, 3, seed + 3)
  const streak = fbm(w, h, 60, 3, 2, seed + 4)
  const micro = noise(w, h, 128, 256, seed + 5)
  const rough = new Float32Array(w * h)
  const metal = new Float32Array(w * h)
  const image = color.getImageData(0, 0, w, h)
  for (let i = 0; i < rough.length; i++) {
    const at = i * 4
    const chip = step(0, 0.1, edge[i] * 0.8 + fine[i] * 0.9 + low[i] * 0.4 - 1.36)
    const dirt = clamp01((low[i] * 0.7 + streak[i] * 0.7 - 0.6) * 2.2 + edge[i] * 0.25)
    mix(image.data, at, DIRT, dirt * 0.5)
    const shine = 0.7 + micro[i] * 0.6
    mix(image.data, at, [BARE[0] * shine, BARE[1] * shine, BARE[2] * shine], chip)
    image.data[at] += scratch[i] * 34
    image.data[at + 1] += scratch[i] * 34
    image.data[at + 2] += scratch[i] * 36
    rough[i] = 0.46 + (fine[i] - 0.5) * 0.3 + dirt * 0.3 - scratch[i] * 0.2
    rough[i] += (0.32 + micro[i] * 0.16 - rough[i]) * chip
    metal[i] = chip
    height[i] += (low[i] - 0.5) * 0.04 + (micro[i] - 0.5) * 0.012 - chip * 0.035
  }
  return pack(color, image, height, rough, metal, 5, false)
}

// ---------------------------------------------------------------- 貨物の箱（1 面に 1 枚をそのまま貼る）。白っぽく作り、色は材質の color で付ける

export function crate(seed: number): Surface {
  const size = 512
  const rand = seeded(seed)
  const high = sheet(size)
  const color = sheet(size)
  const edges = sheet(size)
  high.fillStyle = gray(168)
  high.fillRect(0, 0, size, size)
  high.fillStyle = gray(104)
  high.fillRect(44, 44, size - 88, size - 88)
  color.fillStyle = gray(214)
  color.fillRect(0, 0, size, size)
  color.fillStyle = 'rgb(0 0 0 / 0.16)'
  color.fillRect(44, 44, size - 88, size - 88)
  edges.fillStyle = '#000'
  edges.fillRect(0, 0, size, size)
  edges.strokeStyle = '#fff'
  edges.lineWidth = 14
  edges.strokeRect(0, 0, size, size)
  edges.strokeRect(44, 44, size - 88, size - 88)
  high.fillStyle = gray(140)
  for (let k = 0; k < 5; k++) high.fillRect(70, 86 + k * 76, size - 140, 30)
  for (const x of [0, size - 92])
    for (const y of [0, size - 92]) {
      high.fillStyle = gray(196)
      high.fillRect(x, y, 92, 92)
      edges.strokeRect(x, y, 92, 92)
      high.fillStyle = gray(236)
      disc(high, x + 46, y + 46, 9)
      high.fillStyle = gray(150)
      disc(high, x + 46, y + 46, 3.5)
    }
  color.fillStyle = 'rgb(244 244 240 / 0.92)'
  color.fillRect(150, 196, 212, 120)
  color.fillStyle = css([24, 26, 30], 0.86)
  color.font = '800 44px ui-monospace, Menlo, Consolas, monospace'
  color.textAlign = 'center'
  color.textBaseline = 'middle'
  color.fillText(`ST-${String(10 + Math.floor(rand() * 89))}`, 256, 236)
  for (let k = 0; k < 3; k++) color.fillRect(170, 270 + k * 12, 172 - k * 40, 5)
  const height = blur(fieldOf(high), size, size, 1)
  const edge = blur(fieldOf(edges), size, size, 4)
  const scratch = scratches(size, size, 120, seed + 1, 2)
  const low = fbm(size, size, 3, 3, 4, seed + 2)
  const fine = fbm(size, size, 26, 26, 3, seed + 3)
  const micro = noise(size, size, 128, 128, seed + 4)
  const rough = new Float32Array(size * size)
  const metal = new Float32Array(size * size)
  const image = color.getImageData(0, 0, size, size)
  for (let i = 0; i < rough.length; i++) {
    const at = i * 4
    const chip = step(0, 0.1, edge[i] * 0.85 + fine[i] * 0.9 + low[i] * 0.4 - 1.34)
    const dirt = clamp01((low[i] - 0.42) * 2.4 + edge[i] * 0.3)
    mix(image.data, at, [110, 98, 86], dirt * 0.45)
    const shine = 0.7 + micro[i] * 0.6
    mix(image.data, at, [BARE[0] * shine, BARE[1] * shine, BARE[2] * shine], chip)
    image.data[at] += scratch[i] * 24
    image.data[at + 1] += scratch[i] * 24
    image.data[at + 2] += scratch[i] * 24
    rough[i] = 0.5 + (fine[i] - 0.5) * 0.3 + dirt * 0.3 - scratch[i] * 0.2
    rough[i] += (0.34 + micro[i] * 0.16 - rough[i]) * chip
    metal[i] = chip
    height[i] += (micro[i] - 0.5) * 0.012 - chip * 0.04
  }
  return pack(color, image, height, rough, metal, 5, false)
}

// ---------------------------------------------------------------- 光るもの

/** 天井の照明のカバー。まっ白の板にしないのは、消えた蛍光灯のように平らに見えるため */
export function lamp() {
  const paper = sheet(256, 64)
  const glow = paper.createLinearGradient(0, 0, 0, 64)
  glow.addColorStop(0, '#8d949c')
  glow.addColorStop(0.18, '#ffffff')
  glow.addColorStop(0.82, '#ffffff')
  glow.addColorStop(1, '#8d949c')
  paper.fillStyle = glow
  paper.fillRect(0, 0, 256, 64)
  paper.fillStyle = 'rgb(0 0 0 / 0.16)'
  for (let x = 0; x < 256; x += 16) paper.fillRect(x, 0, 1.5, 64)
  paper.fillStyle = 'rgb(0 0 0 / 0.55)'
  paper.fillRect(0, 0, 4, 64)
  paper.fillRect(252, 0, 4, 64)
  return textureOf(paper, true, false)
}

/** 明かりのまわりのにじみ・空気中のほこりに使う、まるいぼかし */
export function glow() {
  const paper = sheet(128)
  const fade = paper.createRadialGradient(64, 64, 0, 64, 64, 64)
  fade.addColorStop(0, 'rgb(255 255 255 / 1)')
  fade.addColorStop(0.25, 'rgb(255 255 255 / 0.42)')
  fade.addColorStop(0.6, 'rgb(255 255 255 / 0.1)')
  fade.addColorStop(1, 'rgb(255 255 255 / 0)')
  paper.fillStyle = fade
  paper.fillRect(0, 0, 128, 128)
  return textureOf(paper, true, false)
}

/** 端末のキーボード。キーの文字は読めない大きさなので、光るキーの並びだけを描く */
export function keys(seed: number) {
  const rand = seeded(seed)
  const paper = sheet(256, 96)
  paper.fillStyle = '#05080a'
  paper.fillRect(0, 0, 256, 96)
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 13; c++) {
      const lit = rand()
      paper.fillStyle = lit > 0.9 ? '#ffd27a' : `rgb(92 208 226 / ${0.35 + lit * 0.4})`
      paper.fillRect(10 + c * 18.4 + (r % 2) * 5, 10 + r * 20, 14, 14)
    }
  return textureOf(paper, true, false)
}

// ---------------------------------------------------------------- 窓の外: 星と惑星

/** 星空。遠くの板に貼るので、繰り返さない */
export function stars(seed: number) {
  const rand = seeded(seed)
  const w = 2048
  const h = 1024
  const paper = sheet(w, h)
  paper.fillStyle = '#010205'
  paper.fillRect(0, 0, w, h)
  // 天の川のような、うすい星雲の帯
  const cloud = fbm(256, 128, 3, 2, 5, seed + 1)
  const haze = sheet(256, 128)
  const image = haze.createImageData(256, 128)
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 256; x++) {
      const i = y * 256 + x
      const band = Math.exp(-(((y - 64 - (x - 128) * 0.18) / 26) ** 2))
      const v = clamp01((cloud[i] - 0.42) * 2.4) * band
      image.data[i * 4] = 70 * v
      image.data[i * 4 + 1] = 84 * v
      image.data[i * 4 + 2] = 132 * v
      image.data[i * 4 + 3] = 255
    }
  haze.putImageData(image, 0, 0)
  paper.globalCompositeOperation = 'lighter'
  paper.drawImage(haze.canvas, 0, 0, w, h)
  for (let i = 0; i < 2600; i++) {
    const bright = rand() ** 6
    const warm = rand()
    paper.fillStyle = `rgb(${200 + warm * 55} ${214 + (0.5 - Math.abs(warm - 0.5)) * 60} ${255 - warm * 70} / ${0.3 + bright * 0.7})`
    disc(paper, rand() * w, rand() * h, 0.5 + bright * 1.6)
  }
  paper.globalCompositeOperation = 'source-over'
  return textureOf(paper, true, false)
}

/** 惑星。海・陸・雲と、昼と夜の境目まで描きこむ。光を当てて描かないのは、船の中を照らす明かりの数を増やさないため */
export function planet(seed: number) {
  const size = 1024
  const land = fbm(size, size, 4, 4, 6, seed)
  const detail = fbm(size, size, 12, 12, 4, seed + 1)
  const cloud = fbm(size, size, 5, 5, 6, seed + 2)
  const wisps = fbm(size, size, 3, 9, 4, seed + 3)
  const paper = sheet(size)
  const image = paper.createImageData(size, size)
  // 太陽は左上の手前にある
  const sun = [-0.55, 0.45, 0.7]
  const sunLength = Math.hypot(sun[0], sun[1], sun[2])
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const at = i * 4
      const nx = (x / size) * 2 - 1
      const ny = 1 - (y / size) * 2
      const r2 = nx * nx + ny * ny
      if (r2 > 1) continue
      const nz = Math.sqrt(1 - r2)
      const lit = (nx * sun[0] + ny * sun[1] + nz * sun[2]) / sunLength
      const day = step(-0.12, 0.35, lit)
      const level = land[i] * 0.75 + detail[i] * 0.25
      const shore = step(0.5, 0.53, level)
      const high = step(0.56, 0.7, level)
      // 緯度が高いほど白く（氷）、低いほど緑に
      const cold = step(0.62, 0.9, Math.abs(ny) + (detail[i] - 0.5) * 0.3)
      let r = 12 + 20 * (1 - shore)
      let g = 44 + 46 * (1 - shore) * level
      let b = 92 + 60 * (1 - shore) * level
      if (shore > 0) {
        r += (64 + high * 70 - r) * shore
        g += (92 + high * 20 - g) * shore
        b += (48 + high * 20 - b) * shore
      }
      r += (226 - r) * cold
      g += (234 - g) * cold
      b += (240 - b) * cold
      const veil = clamp01((cloud[i] * 0.7 + wisps[i] * 0.5 - 0.6) * 3.2)
      r += (238 - r) * veil
      g += (242 - g) * veil
      b += (246 - b) * veil
      // ふちに向かって大気の青をのせる
      const rim = (1 - nz) ** 2.4
      r += (96 - r) * rim * 0.8
      g += (164 - g) * rim * 0.8
      b += (255 - b) * rim * 0.8
      const light = 0.02 + day * (0.35 + 0.75 * clamp01(lit))
      // 海の照り返し
      const glint = (1 - shore) * (1 - veil) * clamp01(lit) ** 18 * 120
      image.data[at] = r * light + glint
      image.data[at + 1] = g * light + glint
      image.data[at + 2] = b * light + glint
      image.data[at + 3] = step(1, 0.985, r2) * 255
    }
  paper.putImageData(image, 0, 0)
  return textureOf(paper, true, false)
}
