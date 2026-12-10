import { Button } from '../../components/button'
import { Block, Card, Table } from '../../components/card'
import { CourseHeader } from '../../components/course'
import { SegmentedControl, TextAreaField, TextField, validateWith } from '../../components/form'
import { AppShell } from '../../components/layout'
import { Styles } from '../../components/style'
import { Modal } from '../../components/overlay'
import { Alert, Chip, EmptyState, TabPanel, formatDateTime } from '../../components/ui'
import { coursePath } from '../../lib/course-path'
import type { CourseAccess } from '../../lib/courses'
import type { FieldErrors } from '../../lib/forms'
import { AUTOSAVE_LABELS, LIST_MODES, LIST_MODE_LABELS, SCREEN_VIEW_ID, type ListMode, type LockdownSettings } from './lockdown'
import type { DeviceStatus, DeviceView } from './lockdown-devices'

/** 設定のフォームに出す値。アプリと Web サイトは、1 行に 1 つずつ書いた文字のまま持つ */
export type LockdownFormValues = {
  appMode: ListMode
  apps: string
  siteMode: ListMode
  sites: string
  lockMessage: string
}

const DEVICE_STATUS_LABELS: Record<DeviceStatus, string> = {
  online: '接続中',
  lost: '途切れました',
  left: '終了しました',
}

const MODE_OPTIONS = LIST_MODES.map((mode) => ({ value: mode, label: LIST_MODE_LABELS[mode] }))

const EnableCard = ({ action, enabled }: { action: string; enabled: boolean }) => (
  <Card
    heading="このコースで使う"
    description={
      enabled
        ? 'いま、このコースで使っています。このコースの生徒がデスクトップアプリで STEP Learn にログインすると、下の一覧に出ます。'
        : '使い始めると、このコースの生徒がデスクトップアプリでログインしたときに一覧に出て、ブロックとロックのボタンが使えるようになります。'
    }
    actions={
      <form method="post" action={`${action}/enable`} data-loading-form>
        <input type="hidden" name="enabled" value={enabled ? '0' : '1'} />
        {enabled ? (
          <Button type="submit">使うのをやめる</Button>
        ) : (
          <Button type="submit" variant="primary" icon="play">
            使い始める
          </Button>
        )}
      </form>
    }
  />
)

const DeviceState = ({ device }: { device: DeviceView }) => (
  <Chip tone={device.status === 'online' ? 'success' : 'default'}>{DEVICE_STATUS_LABELS[device.status]}</Chip>
)

const DeviceRow = ({ device }: { device: DeviceView }) => (
  <tr>
    <td class="strong">{device.user}</td>
    <td>{device.name}</td>
    <td>
      <DeviceState device={device} />
    </td>
    <td class="muted small">{device.status === 'online' ? '' : formatDateTime(device.lastSeen)}</td>
  </tr>
)

// 画像の src をここで書かないのは、まだ画面が届いていない PC で、壊れた画像の印が出るため。features/lockdown/client.ts が届いた画面を入れる
const ScreenFrame = ({ device }: { device?: DeviceView }) => (
  <>
    <img alt="" data-lockdown-screen={device?.id ?? ''} />
    <span class="lockdown-screen-empty muted small">
      {!device || device.status === 'online' ? '画面を待っています' : DEVICE_STATUS_LABELS[device.status]}
    </span>
  </>
)

const ScreenTile = ({ device }: { device: DeviceView }) => (
  <li class="lockdown-screen">
    <button
      type="button"
      class="lockdown-screen-frame is-waiting"
      popovertarget={SCREEN_VIEW_ID}
      data-lockdown-tile
      data-screen-open={device.id}
      data-screen-name={`${device.user} さん（${device.name}）`}
      aria-label={`${device.user} さんの画面を大きく見る`}
    >
      <ScreenFrame device={device} />
    </button>
    <div class="lockdown-screen-caption">
      <div class="lockdown-screen-who">
        <div class="strong truncate">{device.user}</div>
        <div class="muted small truncate">{device.name}</div>
      </div>
      <DeviceState device={device} />
    </div>
  </li>
)

const ScreenView = () => (
  <Modal id={SCREEN_VIEW_ID} heading="生徒の画面" class="lockdown-screen-view">
    <div class="lockdown-screen-frame is-waiting" data-lockdown-tile>
      <ScreenFrame />
    </div>
  </Modal>
)

const WatchCard = ({ action, watching }: { action: string; watching: boolean }) => (
  <Card
    heading="生徒の画面を見る"
    description="つながっている PC の画面を、下の一覧に 2 秒おきに出します。生徒の PC が画面を送るのは、このページを開いている間だけです。"
    actions={
      <form method="post" action={`${action}/watch`} data-loading-form>
        <input type="hidden" name="watching" value={watching ? '0' : '1'} />
        {watching ? (
          <Button type="submit" icon="eyeSlash">
            見るのをやめる
          </Button>
        ) : (
          <Button type="submit" variant="primary" icon="eye">
            画面を見る
          </Button>
        )}
      </form>
    }
  >
    {watching && <Alert tone="info">いま、生徒の画面を見ています。</Alert>}
  </Card>
)

const BlockCard = ({ action, settings }: { action: string; settings: LockdownSettings }) => {
  const ready = settings.appMode !== 'off' || settings.siteMode !== 'off'
  return (
    <Card
      heading="一時的にブロック"
      description="押してから解除するまでの間だけ、下で決めたアプリと Web サイトの制限をかけます。"
      actions={
        <form method="post" action={`${action}/block`} data-loading-form>
          <input type="hidden" name="blocking" value={settings.blocking ? '0' : '1'} />
          {settings.blocking ? (
            <Button type="submit" icon="play">
              ブロックを解除
            </Button>
          ) : (
            <Button type="submit" variant="primary" icon="hand" disabled={!ready}>
              ブロックする
            </Button>
          )}
        </form>
      }
    >
      {settings.blocking && <Alert tone="info">いま、生徒の PC をブロックしています。</Alert>}
      {!settings.blocking && !ready && <p class="muted small">下でアプリか Web サイトの制限を決めると、使えるようになります。</p>}
    </Card>
  )
}

const LockCard = ({ action, locked }: { action: string; locked: boolean }) => (
  <Card
    heading="画面のロック"
    description="つながっている PC の画面を覆って、操作できないようにします。"
    actions={
      <form method="post" action={`${action}/lock`} data-loading-form>
        <input type="hidden" name="locked" value={locked ? '0' : '1'} />
        {locked ? (
          <Button type="submit" icon="lockOpen">
            ロックを解除
          </Button>
        ) : (
          <Button type="submit" variant="primary" icon="lock">
            画面をロック
          </Button>
        )}
      </form>
    }
  >
    {locked && <Alert tone="info">いま、生徒の画面をロックしています。</Alert>}
  </Card>
)

const Devices = ({ action, devices, watching }: { action: string; devices: DeviceView[]; watching: boolean }) => {
  const online = devices.filter((d) => d.status === 'online').length
  return (
    <Block
      heading="つながっている PC"
      count={online}
      actions={
        devices.length > online && (
          <form method="post" action={`${action}/devices/forget`}>
            <Button type="submit" variant="ghost" size="sm">
              つながっていない PC を消す
            </Button>
          </form>
        )
      }
    >
      {devices.length === 0 ? (
        <EmptyState
          icon="monitor"
          title="まだつながっている PC がありません"
          text="生徒がデスクトップアプリを起動して STEP Learn にログインすると、ここに出ます。"
        />
      ) : watching ? (
        <>
          <ul class="lockdown-screens" data-lockdown-screens={action}>
            {devices.map((device) => (
              <ScreenTile device={device} />
            ))}
          </ul>
          <ScreenView />
        </>
      ) : (
        <Table columns={[{ label: '生徒' }, { label: 'PC の名前' }, { label: '状態' }, { label: '最後につながった時刻' }]}>
          {devices.map((device) => (
            <DeviceRow device={device} />
          ))}
        </Table>
      )}
    </Block>
  )
}

export const LockdownPage = ({
  access,
  settings,
  values,
  errors = {},
  devices,
  revision,
  clientReady,
}: {
  access: CourseAccess
  /** 保存してある制限。ロックと一覧の表示に使う */
  settings: LockdownSettings
  values: LockdownFormValues
  errors?: FieldErrors
  devices: DeviceView[]
  revision: string
  /** 配布するデスクトップアプリが、このサーバーに置いてあるか */
  clientReady: boolean
}) => {
  const action = `${coursePath(access.course)}/lockdown`
  return (
    <AppShell tone={access.course.color}>
      <Styles use={['/src/features/lockdown/lockdown.css']} />
      <CourseHeader access={access} tab="lockdown" />
      <TabPanel>
        <div class="stack-lg">
          <Card
            heading="PC の制限"
            description="生徒が Windows の PC でデスクトップアプリを起動して STEP Learn にログインすると、その PC をここからブロックしたり、画面をロックしたりできます。再起動で元に戻る PC では、授業のたびにダウンロードして起動してもらってください。"
            actions={
              clientReady && (
                <Button href="/api/lockdown/download" icon="download" download data-no-prefetch>
                  アプリをダウンロード
                </Button>
              )
            }
          >
            {!clientReady && <Alert tone="info">このサーバーには、配布するアプリが置かれていません。</Alert>}
          </Card>
          <EnableCard action={action} enabled={settings.enabled} />
          {settings.enabled && <BlockCard action={action} settings={settings} />}
          {settings.enabled && <LockCard action={action} locked={settings.locked} />}
          {settings.enabled && <WatchCard action={action} watching={settings.watching} />}
          {settings.enabled && <Devices action={action} devices={devices} watching={settings.watching} />}
          <form method="post" action={action} class="stack-lg" data-autosave {...validateWith('lockdown')}>
            <Card
              heading="アプリ"
              description="ブロックしている間にかける制限です。「許可したものだけ」では、ここに書いていないアプリのウィンドウを閉じます。「禁止したものを止める」では、ここに書いたアプリだけを止めます。"
            >
              <div class="stack">
                <SegmentedControl name="app_mode" label="アプリの制限" options={MODE_OPTIONS} value={values.appMode} />
                <TextAreaField
                  label="アプリの実行ファイルの名前"
                  name="apps"
                  value={values.apps}
                  error={errors.apps}
                  rows={6}
                  spellcheck={false}
                  hint="1 行に 1 つ書きます。例: Code.exe、notepad.exe"
                />
              </div>
            </Card>
            <Card
              heading="Web サイト"
              description="ブロックしている間、デスクトップアプリの中で開けるサイトを絞り、ほかのブラウザ（Edge・Chrome など）を閉じます。「許可したものだけ」では、ここに書いていないサイトを開けなくします。STEP Learn はいつでも開けます。"
            >
              <div class="stack">
                <SegmentedControl name="site_mode" label="Web サイトの制限" options={MODE_OPTIONS} value={values.siteMode} />
                <TextAreaField
                  label="ドメイン"
                  name="sites"
                  value={values.sites}
                  error={errors.sites}
                  rows={6}
                  spellcheck={false}
                  hint="1 行に 1 つ書きます。example.com と書くと、www.example.com などもまとめて対象になります。"
                />
              </div>
            </Card>
            <Card heading="ロック中の表示">
              <TextField
                label="ロックしている間、生徒の画面に出す文"
                name="lock_message"
                value={values.lockMessage}
                error={errors.lock_message}
                autocomplete="off"
                hint="空のままなら「先生の話を聞きましょう」と出ます。"
              />
            </Card>
            <p class="lockdown-autosave muted small" role="status" data-autosave-status>
              {AUTOSAVE_LABELS.idle}
            </p>
          </form>
        </div>
      </TabPanel>
      <span hidden data-live={`${action}/revision`} data-live-rev={revision} />
    </AppShell>
  )
}
