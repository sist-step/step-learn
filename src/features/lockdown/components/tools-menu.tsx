import { Button } from '../../../components/button'
import { Modal } from '../../../components/overlay'
import { useStyle } from '../../../components/style'
import { EmptyState } from '../../../components/ui'
import { TOOLS_MENU_ID } from '../lockdown'

/**
 * ログイン画面に置く、ツールのメニュー。開くボタンは置かず、決まった文字を打つと ../client.ts が開く。
 * ログインの前に置くのは、デスクトップアプリを、ふつうのブラウザでログインする前に受け取れるようにするため
 */
export const ToolsMenu = ({ lockdownReady }: { lockdownReady: boolean }) => {
  useStyle('/src/features/lockdown/lockdown.css')
  return (
    <Modal id={TOOLS_MENU_ID} heading="ツール" description="授業で使うアプリをダウンロードできます。">
      {lockdownReady ? (
        <div class="tools-menu-item">
          <div>
            <div class="strong">STEP Learn デスクトップアプリ（Windows）</div>
            <p class="muted small">ダウンロードして起動し、STEP Learn にログインします。</p>
          </div>
          <Button href="/api/lockdown/download" variant="primary" icon="download" download data-no-prefetch>
            ダウンロード
          </Button>
        </div>
      ) : (
        <EmptyState
          icon="download"
          title="ダウンロードできるツールがありません"
          text="このサーバーには、配布するアプリが置かれていません。"
        />
      )}
    </Modal>
  )
}
