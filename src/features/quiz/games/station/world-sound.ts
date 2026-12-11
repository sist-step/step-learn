/// <reference lib="dom" />

import { getSetting, setSetting, type QuizSound } from '../../../../lib/settings'

// ゲームの効果音。音のファイルを持たずに、その場で波を作って鳴らす（WebAudio）。
// ファイルにしないのは、短い音が 10 種類ほどあるだけで、読み込みを待つ間に鳴らせない音を作りたくないため

export type SoundName = 'step' | 'jump' | 'land' | 'gate' | 'right' | 'wrong' | 'tick' | 'timeup' | 'start' | 'pick' | 'emote' | 'open'

/** 音 1 つ。at 秒後から length 秒、高さ hz（to があれば、そこまで動かす）で鳴らす */
type Note = { at: number; hz: number; to?: number; length: number; wave: OscillatorType; gain: number }

const note = (at: number, hz: number, length: number, wave: OscillatorType, gain: number, to?: number): Note => ({
  at,
  hz,
  to,
  length,
  wave,
  gain,
})

const SCORES: Record<SoundName, Note[]> = {
  step: [note(0, 96, 0.07, 'triangle', 0.22, 58)],
  jump: [note(0, 250, 0.14, 'sine', 0.2, 430)],
  land: [note(0, 130, 0.13, 'triangle', 0.4, 48)],
  gate: [note(0, 70, 0.9, 'sawtooth', 0.12, 150), note(0, 880, 0.09, 'sine', 0.16), note(0.14, 1175, 0.14, 'sine', 0.16)],
  right: [note(0, 659, 0.1, 'triangle', 0.26), note(0.1, 880, 0.1, 'triangle', 0.26), note(0.2, 1319, 0.26, 'triangle', 0.26)],
  wrong: [note(0, 233, 0.16, 'square', 0.1, 196), note(0.17, 175, 0.26, 'square', 0.1, 147)],
  tick: [note(0, 1000, 0.045, 'square', 0.07)],
  timeup: [note(0, 880, 0.12, 'triangle', 0.24), note(0.14, 659, 0.12, 'triangle', 0.24), note(0.28, 440, 0.3, 'triangle', 0.24)],
  start: [note(0, 440, 0.1, 'triangle', 0.24), note(0.11, 659, 0.1, 'triangle', 0.24), note(0.22, 880, 0.24, 'triangle', 0.24)],
  pick: [note(0, 1319, 0.08, 'sine', 0.22), note(0.07, 1760, 0.08, 'sine', 0.22), note(0.14, 2637, 0.22, 'sine', 0.18)],
  emote: [note(0, 700, 0.07, 'sine', 0.16, 940)],
  open: [note(0, 520, 0.06, 'sine', 0.14, 700)],
}

const LEVELS: Record<QuizSound, number> = { off: 0, low: 0.35, high: 1 }
const NEXT: Record<QuizSound, QuizSound> = { off: 'low', low: 'high', high: 'off' }
export const SOUND_LABELS: Record<QuizSound, string> = { off: '音: 切', low: '音: 小', high: '音: 大' }

export function createSound() {
  let context: AudioContext | null = null
  let master: GainNode | null = null
  let level = getSetting('quizSound')

  return {
    level: () => level,
    /** 切 → 小 → 大 と切り替えて、端末に覚える */
    cycle() {
      level = NEXT[level]
      setSetting('quizSound', level)
      if (master) master.gain.value = LEVELS[level]
      return level
    },
    /** 利用者の操作（スタートのボタン）の中で呼ぶ。操作の外で作ると、ブラウザが音を止めたままにするため */
    unlock() {
      if (level === 'off') return
      try {
        context ??= new AudioContext()
        if (!master) {
          master = context.createGain()
          master.connect(context.destination)
        }
        master.gain.value = LEVELS[level]
        if (context.state === 'suspended') void context.resume().catch(() => {})
      } catch {
        // 音を出せない環境では、鳴らさないだけにする（遊ぶのには困らない）
        context = master = null
      }
    },
    play(name: SoundName) {
      if (!context || !master || level === 'off' || context.state !== 'running') return
      const now = context.currentTime
      for (const { at, hz, to, length, wave, gain } of SCORES[name]) {
        const from = now + at
        const voice = context.createOscillator()
        const envelope = context.createGain()
        voice.type = wave
        voice.frequency.setValueAtTime(hz, from)
        if (to) voice.frequency.exponentialRampToValueAtTime(to, from + length)
        // 急に鳴らしたり止めたりすると、ぷつっと鳴るので、立ち上がりと終わりをなだらかにする
        envelope.gain.setValueAtTime(0, from)
        envelope.gain.linearRampToValueAtTime(gain, from + 0.008)
        envelope.gain.exponentialRampToValueAtTime(0.0005, from + length)
        voice.connect(envelope).connect(master)
        voice.start(from)
        voice.stop(from + length + 0.02)
      }
    },
    dispose() {
      void context?.close().catch(() => {})
      context = master = null
    },
  }
}
