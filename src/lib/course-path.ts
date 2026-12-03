export const COURSE_SLUG_MAX_LENGTH = 50

// 数字だけを許さないのは、URL の /courses/12 がコースの ID なのか URL の名前なのか見分けられなくなるため
export const isCourseSlug = (s: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && !/^\d+$/.test(s)

export type CourseRef = { id: number; slug: string | null }

/** コースのページの URL。URL の名前を決めていないコースは ID で開く */
export const coursePath = (course: CourseRef) => `/courses/${course.slug ?? course.id}`
