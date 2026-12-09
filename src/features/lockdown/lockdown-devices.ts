import { LOCKDOWN_POLL_INTERVAL, LOCKDOWN_SCREEN_INTERVAL } from './lockdown'

// DB に置かないのは、数秒おきに届く知らせのたびに書き込むことになり、再起動で忘れても次の知らせで元に戻るため

/** 知らせがこの秒数届かなければ、途切れたとみなす。1 回の遅れでは途切れたことにしない長さ */
const ONLINE_WITHIN = LOCKDOWN_POLL_INTERVAL * 4
/** 授業が終わったあとも一覧に残り続けないよう、途切れた PC を忘れるまでの秒数 */
const FORGET_AFTER = 12 * 60 * 60
/** 1 つのコースで覚える PC の数 */
const MAX_DEVICES = 500
/** 1 人の生徒について覚える PC の数。PC の ID はアプリが決めて送るので、でたらめな ID を送り続けて一覧を埋められないようにする */
const MAX_USER_DEVICES = 3
/** 画面がこの秒数届かなければ、古い画面を見せない。アプリは、画面が変わらなくてもこれより短い間隔で送り直す */
const SCREEN_FRESH_FOR = LOCKDOWN_SCREEN_INTERVAL * 8
/** 1 つのコースで覚える画面の合計の大きさ */
const MAX_COURSE_SCREEN_BYTES = 32_000_000
/** 教師の画面がこの秒数読みに来なければ、だれも見ていないとみなす。一覧の画面は LOCKDOWN_SCREEN_INTERVAL ごとに読みに来る */
const VIEWED_WITHIN = LOCKDOWN_SCREEN_INTERVAL * 6

type Device = {
  /** アプリでログインしている生徒 */
  userId: number
  user: string
  /** PC の名前 */
  name: string
  version: string
  firstSeen: number
  lastSeen: number
  /** アプリを終了すると知らせてきた */
  left: boolean
  /** 最後に届いた画面（JPEG）。ディスクにも DB にも置かないのは、教師がその場で見るためだけのもので、残さないため */
  screen?: Screen
}

type Screen = {
  jpeg: Uint8Array<ArrayBuffer>
  receivedAt: number
  /** 届くたびに変わる値。教師の画面が、これが変わった PC の画像だけを読み直す */
  version: number
}

export type DeviceStatus = 'online' | 'lost' | 'left'

export type DeviceView = Pick<Device, 'user' | 'name' | 'version' | 'lastSeen'> & { id: string; status: DeviceStatus }

const courses = new Map<number, Map<string, Device>>()

const statusOf = (device: Device, now: number): DeviceStatus =>
  device.left ? 'left' : now - device.lastSeen <= ONLINE_WITHIN ? 'online' : 'lost'

function devicesIn(courseId: number, now: number) {
  const devices = courses.get(courseId)
  if (!devices) return new Map<string, Device>()
  for (const [id, device] of devices) if (now - device.lastSeen > FORGET_AFTER) devices.delete(id)
  return devices
}

/** PC からの知らせを覚える。コースの PC が多すぎて覚えられなければ false */
export function reportDevice(
  courseId: number,
  id: string,
  report: Pick<Device, 'userId' | 'user' | 'name' | 'version'>,
  now: number,
): boolean {
  const devices = devicesIn(courseId, now)
  const known = devices.get(id)
  if (!known) {
    const own = [...devices].filter(([, device]) => device.userId === report.userId).sort(([, a], [, b]) => a.lastSeen - b.lastSeen)
    for (const [old] of own.slice(0, Math.max(0, own.length - MAX_USER_DEVICES + 1))) devices.delete(old)
    if (devices.size >= MAX_DEVICES) return false
  }
  devices.set(id, { ...report, firstSeen: known?.firstSeen ?? now, lastSeen: now, left: false, screen: known?.screen })
  courses.set(courseId, devices)
  return true
}

/** userId の生徒が、アプリを終了した */
export function leaveDevice(userId: number, id: string) {
  for (const devices of courses.values()) {
    const device = devices.get(id)
    if (device?.userId !== userId) continue
    device.left = true
    device.screen = undefined
  }
}

export const devicesOf = (courseId: number, now: number): DeviceView[] =>
  [...devicesIn(courseId, now)]
    .map(([id, device]) => ({
      id,
      user: device.user,
      name: device.name,
      version: device.version,
      lastSeen: device.lastSeen,
      status: statusOf(device, now),
    }))
    .sort(
      (a, b) =>
        a.user.localeCompare(b.user, 'ja', { numeric: true }) ||
        a.name.localeCompare(b.name, 'ja', { numeric: true }) ||
        a.id.localeCompare(b.id),
    )

/** つながっていない PC を一覧から消す */
export function forgetGone(courseId: number, now: number) {
  const devices = devicesIn(courseId, now)
  for (const [id, device] of devices) if (statusOf(device, now) !== 'online') devices.delete(id)
}

/** 一覧の見た目が変わると変わる値。教師の画面が、これが変わったときだけ読み直す */
export const devicesRevision = (courseId: number, now: number) =>
  devicesOf(courseId, now)
    .map((d) => `${d.id}:${d.status}:${d.user}:${d.name}`)
    .join('|')

let screenVersion = 0

/** コースごとの、教師の画面が最後に画面の一覧を読みに来た時刻 */
const viewedAt = new Map<number, number>()

export function markViewed(courseId: number, now: number) {
  viewedAt.set(courseId, now)
}

/** 教師が、いま一覧の画面を開いて見ているか。開いていない間は、生徒の PC に画面を送らせない */
export const isViewed = (courseId: number, now: number) => now - (viewedAt.get(courseId) ?? -Infinity) <= VIEWED_WITHIN

const freshScreen = (device: Device | undefined, now: number) =>
  device?.screen && !device.left && now - device.screen.receivedAt <= SCREEN_FRESH_FOR ? device.screen : undefined

// 読まれたときに古い画面を見せないだけにしないのは、PC が画面を送らなくなると、最後の 1 枚が上書きされないままメモリに残り続けるため
setInterval(() => {
  const now = Math.floor(Date.now() / 1000)
  for (const devices of courses.values()) {
    for (const device of devices.values()) if (device.screen && now - device.screen.receivedAt > SCREEN_FRESH_FOR) device.screen = undefined
  }
}, LOCKDOWN_SCREEN_INTERVAL * 1000).unref()

/** PC から届いた画面を覚える。unknown は知らせの届いていない PC（ほかの生徒の PC も含む）、full はコースの画面が多すぎるとき */
export function saveScreen(
  courseId: number,
  userId: number,
  id: string,
  jpeg: Uint8Array<ArrayBuffer>,
  now: number,
): 'saved' | 'unknown' | 'full' {
  const devices = devicesIn(courseId, now)
  const device = devices.get(id)
  if (!device || device.left || device.userId !== userId) return 'unknown'
  const others = [...devices.values()].reduce((sum, d) => sum + (d === device ? 0 : (freshScreen(d, now)?.jpeg.byteLength ?? 0)), 0)
  if (others + jpeg.byteLength > MAX_COURSE_SCREEN_BYTES) return 'full'
  device.screen = { jpeg, receivedAt: now, version: ++screenVersion }
  return 'saved'
}

export const screenOf = (courseId: number, id: string, now: number) => freshScreen(devicesIn(courseId, now).get(id), now)?.jpeg

/** いま画面が届いている PC と、その画面の版 */
export const screenVersions = (courseId: number, now: number): Record<string, number> =>
  Object.fromEntries(
    [...devicesIn(courseId, now)].flatMap(([id, device]) => {
      const screen = freshScreen(device, now)
      return screen ? [[id, screen.version]] : []
    }),
  )

/** 教師が画面を見るのをやめたときに、覚えている画面を捨てる */
export function dropScreens(courseId: number) {
  viewedAt.delete(courseId)
  for (const device of courses.get(courseId)?.values() ?? []) device.screen = undefined
}
