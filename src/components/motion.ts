/** 動きの調子。spring は少し行き過ぎて戻る、smooth は行き過ぎずに止まる、none は動かさない */
export type Motion = 'spring' | 'smooth' | 'none'
/** 動きの速さ。slow は 1.5 倍、fast は 0.6 倍の時間で動く */
export type MotionSpeed = 'slow' | 'normal' | 'fast'

export type MotionProps = { motion?: Motion; speed?: MotionSpeed }

// 部品ごとに時間やイージングを受け取らないのは、既定（styles/base.css の --dur-* と --ease-*）から場所ごとに外れた値が増えて、画面ごとに動きがばらつくため
export const motionAttrs = ({ motion, speed }: MotionProps) => ({ 'data-motion': motion, 'data-speed': speed })
