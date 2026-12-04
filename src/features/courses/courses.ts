const DAY = 86_400

const LESSON_NUMBER = /第\s*(\d{1,3})\s*([回週章講課部])/
const LEADING_WORD_NUMBER = /^\s*(week|lesson|unit|chapter|lecture)\s*(\d{1,3})(?!\d)/i
const LEADING_NUMBER = /^\s*(\d{1,3})\s*[.．:：)）、]/

export type TitleNumber = { num: string; label: string }

/** セクションのタイトルが自分で持っている番号（「第3回」「Week 3」「3. 」）。なければ null */
export function titleNumber(title: string): TitleNumber | null {
  const lesson = title.match(LESSON_NUMBER)
  if (lesson) return { num: lesson[1]!, label: `第${lesson[1]}${lesson[2]}` }
  const word = title.match(LEADING_WORD_NUMBER)
  if (word) return { num: word[2]!, label: `${word[1]} ${word[2]}` }
  const leading = title.match(LEADING_NUMBER)
  return leading ? { num: leading[1]!, label: leading[1]! } : null
}

/** タイトルから、自分で持っている番号（titleNumber が読むもの）を除いた残り。除くと何も残らなければタイトルのまま */
export function titleWithoutNumber(title: string) {
  const pattern = [LESSON_NUMBER, LEADING_WORD_NUMBER, LEADING_NUMBER].find((p) => p.test(title))
  if (!pattern) return title
  const rest = title
    .replace(pattern, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:：・-]+|[\s:：・-]+$/g, '')
  return rest || title
}

export type ItemPeriod = { opensAt: number | null; closesAt: number | null }

export type PeriodState = { when: 'before'; at: number } | { when: 'open'; at: number; soon: boolean } | { when: 'closed' }

const SOON = 3 * DAY

/** 期間のあるアイテムの、コースページの行に出す状態。終わりが決まっていなければ、始まる前だけを出す */
export function periodState(period: ItemPeriod | undefined, now: number): PeriodState | null {
  if (!period) return null
  if (period.opensAt != null && now < period.opensAt) return { when: 'before', at: period.opensAt }
  if (period.closesAt == null) return null
  if (now >= period.closesAt) return { when: 'closed' }
  return { when: 'open', at: period.closesAt, soon: period.closesAt - now < SOON }
}
