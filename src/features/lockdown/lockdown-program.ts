import { existsSync } from 'node:fs'
import path from 'node:path'

export const PROGRAM_NAME = 'step-learn.exe'
// 環境変数で場所を選べるようにしないのは、Docker のイメージでも手元でも、ビルドの出力をここに置くと決めておけば足りるため
export const PROGRAM_FILE = path.resolve('desktop/dist', PROGRAM_NAME)

/** 生徒の PC に配るデスクトップアプリが、このサーバーに置いてあるか */
export const programReady = () => existsSync(PROGRAM_FILE)
