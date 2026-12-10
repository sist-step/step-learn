/// <reference lib="dom" />

import {
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  type BufferGeometry,
  type Material,
  type Scene,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Mate } from './play-link'
import { HOP } from './world-layout'
import { sheet, textureOf } from './world-textures'

// マルチプレイで見える、ほかの人の姿（宇宙服）。体の部品ごとに 1 回で全員分を描く（InstancedMesh）。
// 1 人ずつ別の Mesh にしないのは、クラス全員が同じゲートの前に集まると、描く回数が人数の 10 倍になって重くなるため

/** 同時に描く人数の上限 */
const MAX = 64
/** 宇宙服の色。番号（Mate の tone）は、サーバーが人ごとに決める */
const TONES = [0xff5d4a, 0xffa630, 0xffd84a, 0x5fe07a, 0x45d0ff, 0x5b8cff, 0xb07cff, 0xff7ac0]
const HOST_TONE = 0xffffff
/** 腰と肩の位置（足もとからの高さと、真ん中からの横の距離） */
const HIP = { y: 0.84, x: 0.11 }
const SHOULDER = { y: 1.38, x: 0.3 }
/** 名前の札を出す距離（m） */
const TAG_FAR = 24

const at = <T extends BufferGeometry>(geometry: T, x: number, y: number, z: number) => geometry.translate(x, y, z)

/** 形を 1 つにまとめる。groups なら、形ごとに別の材質を当てられるようにする */
function merged(list: BufferGeometry[], groups = false) {
  const flat = list.map((geometry) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry
    if (plain !== geometry) geometry.dispose()
    return plain
  })
  const geometry = mergeGeometries(flat, groups)
  for (const part of flat) part.dispose()
  return geometry
}

function tagOf(mate: Mate) {
  const paper = sheet(512, 128)
  const text = mate.host ? `${mate.name}（先生）` : mate.name
  paper.font = '700 54px system-ui, "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", sans-serif'
  const width = Math.min(480, paper.measureText(text).width + 56)
  paper.fillStyle = 'rgb(5 9 13 / 0.72)'
  paper.beginPath()
  paper.roundRect(256 - width / 2, 22, width, 84, 42)
  paper.fill()
  paper.fillStyle = `#${new Color(mate.host ? 0xffe9a8 : TONES[mate.tone % TONES.length]).getHexString()}`
  paper.textAlign = 'center'
  paper.textBaseline = 'middle'
  paper.fillText(text, 256, 66, 440)
  const sprite = new Sprite(new SpriteMaterial({ map: textureOf(paper, true, false), transparent: true, depthWrite: false }))
  sprite.scale.set(1.5, 0.375, 1)
  return sprite
}

type Figure = {
  x: number
  z: number
  yaw: number
  stride: number
  pace: number
  lift: number
  rise: number
  hops: number
  fresh: boolean
  tag: Sprite
}

export function createCrew(scene: Scene, lite: boolean) {
  const suit = new MeshStandardMaterial({ color: 0xe6eaed, roughness: 0.58, metalness: 0.08 })
  const trim = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.15 })
  const dark = new MeshStandardMaterial({ color: 0x15181c, roughness: 0.72 })
  const visor = new MeshStandardMaterial({ color: 0x0b111b, roughness: 0.1, metalness: 1, envMapIntensity: 2.2 })

  // 足もとを原点に、前を −z として作る
  const core = merged([
    at(new RoundedBoxGeometry(0.46, 0.58, 0.3, 2, 0.08), 0, 1.15, 0),
    at(new SphereGeometry(0.21, 24, 16), 0, 1.63, 0),
    at(new CylinderGeometry(0.13, 0.16, 0.1, 20), 0, 1.46, 0),
  ])
  const pack = merged([
    at(new RoundedBoxGeometry(0.36, 0.5, 0.17, 2, 0.04), 0, 1.2, 0.22),
    at(new RoundedBoxGeometry(0.48, 0.08, 0.32, 2, 0.02), 0, 0.92, 0),
    at(new RoundedBoxGeometry(0.12, 0.07, 0.32, 2, 0.02), -0.19, 1.42, 0),
    at(new RoundedBoxGeometry(0.12, 0.07, 0.32, 2, 0.02), 0.19, 1.42, 0),
  ])
  const glass = at(new SphereGeometry(0.17, 24, 16), 0, 1.63, -0.07)
  // 腕と脚は、付け根を原点にして作る（付け根のまわりに振る）
  const leg = merged(
    [at(new CapsuleGeometry(0.085, 0.5, 4, 12), 0, -0.335, 0), at(new RoundedBoxGeometry(0.16, 0.12, 0.26, 2, 0.03), 0, -0.74, -0.03)],
    true,
  )
  const arm = merged([at(new CapsuleGeometry(0.07, 0.42, 4, 12), 0, -0.28, 0), at(new SphereGeometry(0.08, 14, 10), 0, -0.56, 0)], true)

  const instanced = (geometry: BufferGeometry, material: Material | Material[], count: number) => {
    const mesh = new InstancedMesh(geometry, material, count)
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.count = 0
    // 人は歩き回るので、置いた場所から見える範囲を決め直さずに、いつも描く
    mesh.frustumCulled = false
    mesh.castShadow = !lite
    scene.add(mesh)
    return mesh
  }
  const bodies = instanced(core, suit, MAX)
  const packs = instanced(pack, trim, MAX)
  const visors = instanced(glass, visor, MAX)
  const legs = instanced(leg, [suit, dark], MAX * 2)
  const arms = instanced(arm, [suit, dark], MAX * 2)
  const all = [bodies, packs, visors, legs, arms]

  const figures = new Map<number, Figure>()
  const base = new Object3D()
  const limb = new Object3D()
  const matrix = new Matrix4()
  const color = new Color()

  const drop = (id: number, figure: Figure) => {
    scene.remove(figure.tag)
    figure.tag.material.map?.dispose()
    figure.tag.material.dispose()
    figures.delete(id)
  }

  return {
    /** ほかの人を、届いた場所へなめらかに動かして描く。shows は、その区画が見えているか。eye は自分の場所 */
    update(mates: Iterable<Mate>, dt: number, time: number, shows: (stage: number) => boolean, eye: { x: number; z: number }) {
      const alive = new Set<number>()
      let n = 0
      for (const mate of mates) {
        alive.add(mate.id)
        let figure = figures.get(mate.id)
        if (!figure) {
          figure = { x: 0, z: 0, yaw: 0, stride: 0, pace: 0, lift: 0, rise: 0, hops: 0, fresh: true, tag: tagOf(mate) }
          figures.set(mate.id, figure)
          scene.add(figure.tag)
        }
        if (!mate.at || !shows(mate.at.stage) || n >= MAX) {
          figure.tag.visible = false
          figure.fresh = true
          continue
        }
        const { x, z, yaw, busy, hops } = mate.at
        const k = figure.fresh ? 1 : 1 - Math.exp(-dt * 10)
        // 見えるようになった直後は跳ばせない。見えていない間に跳んだ分を、あとから跳ぶことになるため
        if (!figure.fresh && hops !== figure.hops && figure.lift === 0) figure.rise = HOP.speed
        figure.hops = hops
        figure.fresh = false
        if (figure.lift > 0 || figure.rise > 0) {
          figure.lift += figure.rise * dt
          figure.rise -= HOP.gravity * dt
          if (figure.lift <= 0) figure.lift = figure.rise = 0
        }
        /** どれだけ跳ぶ姿勢か（0〜1） */
        const air = Math.min(1, figure.lift / 0.25)
        const moved = Math.hypot((x - figure.x) * k, (z - figure.z) * k)
        figure.x += (x - figure.x) * k
        figure.z += (z - figure.z) * k
        figure.yaw += Math.atan2(Math.sin(yaw - figure.yaw), Math.cos(yaw - figure.yaw)) * k
        figure.pace += (Math.min(1, moved / Math.max(dt, 0.001) / 3.4) - figure.pace) * (1 - Math.exp(-dt * 8))
        if (figure.lift === 0) figure.stride += moved * 3.4
        const swing = Math.sin(figure.stride) * 0.75 * figure.pace * (1 - air)
        const bob = Math.abs(Math.cos(figure.stride)) * 0.035 * figure.pace + Math.sin(time * 1.6 + mate.id) * 0.006

        base.position.set(figure.x, bob + figure.lift, figure.z)
        base.rotation.set(0, figure.yaw, 0)
        base.updateMatrix()
        bodies.setMatrixAt(n, base.matrix)
        packs.setMatrixAt(n, base.matrix)
        packs.setColorAt(n, color.setHex(mate.host ? HOST_TONE : TONES[mate.tone % TONES.length]))
        visors.setMatrixAt(n, base.matrix)
        for (const side of [0, 1]) {
          const s = side ? 1 : -1
          limb.position.set(s * HIP.x, HIP.y, 0)
          // 跳んでいる間は、ひざを抱えるように、脚を前後に開く
          limb.rotation.set(s * swing + air * (side ? 0.55 : -0.35), 0, 0)
          limb.updateMatrix()
          legs.setMatrixAt(n * 2 + side, matrix.multiplyMatrices(base.matrix, limb.matrix))
          // 端末を使っている間は、腕を前に出して、キーを打つように小さく動かす
          const typing = busy ? -1.15 + Math.sin(time * 13 + mate.id + side * 2) * 0.07 : -s * swing * 0.8 - air * 0.5
          limb.position.set(s * SHOULDER.x, SHOULDER.y, 0)
          limb.rotation.set(typing, 0, s * (0.1 + air * 0.9))
          limb.updateMatrix()
          arms.setMatrixAt(n * 2 + side, matrix.multiplyMatrices(base.matrix, limb.matrix))
        }
        figure.tag.visible = Math.hypot(figure.x - eye.x, figure.z - eye.z) < TAG_FAR
        figure.tag.position.set(figure.x, 2.08 + bob + figure.lift, figure.z)
        n++
      }
      for (const [id, figure] of figures) if (!alive.has(id)) drop(id, figure)
      for (const mesh of all) {
        mesh.count = mesh === legs || mesh === arms ? n * 2 : n
        mesh.instanceMatrix.needsUpdate = true
      }
      if (packs.instanceColor) packs.instanceColor.needsUpdate = true
    },
    dispose() {
      for (const [id, figure] of figures) drop(id, figure)
      for (const mesh of all) {
        scene.remove(mesh)
        mesh.geometry.dispose()
        mesh.dispose()
      }
      for (const material of [suit, trim, dark, visor]) material.dispose()
    },
  }
}
