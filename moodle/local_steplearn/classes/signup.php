<?php
// This file is part of Moodle - https://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <https://www.gnu.org/licenses/>.

namespace local_steplearn;

/**
 * Microsoft などの OAuth 2 のログインで Moodle が作ったアカウントを、STEP Learn の作成画面で仕上げるまで「作成待ち」にする。
 *
 * @package    local_steplearn
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class signup {
    /** @var string 作成待ちの印（ユーザーの設定。値は作られた日時） */
    const PREFERENCE = 'local_steplearn_signup';

    /** @var int 作成画面を終えないまま、この秒数がたったアカウントは消す */
    const EXPIRY = 7 * DAYSECS;

    /** @var string[] 作成画面で入力できる独自のプロフィール項目の種類 */
    const DATATYPES = ['text', 'textarea', 'menu', 'checkbox'];

    /**
     * 作られたアカウントが、ログインしていない人が OAuth 2 のログインで作ったものなら、作成待ちにする。
     *
     * @param \core\event\user_created $event
     */
    public static function mark_if_self_created(\core\event\user_created $event): void {
        // 管理者が作ったアカウント（イベントの userid が管理者）を外すのは、作成画面を出すのは自分でログインして作られた人だけにするため。
        // ゲストを外さないのは、ゲストのまま Moodle を見ていた人が Microsoft でログインしても、作ったのはその人自身のため
        if ($event->userid && !isguestuser($event->userid)) {
            return;
        }
        $user = \core_user::get_user($event->objectid, 'id, auth');
        if ($user && $user->auth === 'oauth2') {
            set_user_preference(self::PREFERENCE, time(), $user->id);
        }
    }

    /**
     * @param int $userid
     * @return bool
     */
    public static function is_pending(int $userid): bool {
        return get_user_preferences(self::PREFERENCE, null, $userid) !== null;
    }

    /**
     * 作成画面で入力してもらう独自のプロフィール項目。Moodle がプロフィールの画面を出す条件（profile_has_required_custom_fields_set）と同じものを選ぶ。
     *
     * @param int $userid
     * @return \profile_field_base[]
     */
    public static function fields(int $userid): array {
        global $CFG;
        require_once($CFG->dirroot . '/user/profile/lib.php');
        // 日付やソーシャルなどの種類を外すのは、STEP Learn の作成画面に入力欄がないため。必須にしていれば、Moodle の画面を開いたときにプロフィールの画面が出る
        return array_values(array_filter(
            profile_get_user_fields_with_data($userid),
            fn(\profile_field_base $field) => $field->is_required() && !$field->is_locked()
                && $field->get_field_config_for_external()['visible'] && in_array($field->field->datatype, self::DATATYPES, true)
        ));
    }

    /**
     * 選択肢の項目の選択肢。保存される値と同じ文字列。
     *
     * @param \profile_field_menu $field
     * @return string[]
     */
    public static function menu_options(\profile_field_menu $field): array {
        // array_keys のまま返さないのは、数字だけの選択肢が整数のキーになり、送られてくる文字列の値と一致しなくなるため
        return array_values(array_filter(array_map('strval', array_keys($field->options)), fn(string $option) => $option !== ''));
    }

    /**
     * 作成待ちの人が Moodle の画面を開いたら、STEP Learn のログインを通して作成画面に移す。
     */
    public static function redirect_pending(): void {
        global $PAGE, $USER;

        if (!isloggedin() || isguestuser() || \core\session\manager::is_loggedinas() || !self::is_pending((int) $USER->id)) {
            return;
        }
        // ログイン画面とログアウトの確認画面で移さないのは、作成をやめた人が Moodle からログアウトできなくなるため
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET' || str_starts_with((string) $PAGE->pagetype, 'login-')) {
            return;
        }
        // app::url() を使わないのは、未設定のときに例外になり、Moodle の画面まで開けなくなるため
        $appurl = rtrim((string) get_config('local_steplearn', 'appurl'), '/');
        if ($appurl === '') {
            return;
        }
        redirect(new \moodle_url($appurl . '/auth/moodle/start'));
    }

    /**
     * 作成を終えた人が Moodle のプロフィールの画面に送られてきたら、セッションのユーザーを読み直して元の画面に戻す。
     * Moodle はログイン中のセッションのユーザー（$USER）を読み直さないので、Web サービスで保存した氏名がこのセッションでは空のまま残っている。
     */
    public static function refresh_finished(): void {
        global $CFG, $PAGE, $SESSION, $USER;

        if ($PAGE->pagetype !== 'user-edit' || ($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') {
            return;
        }
        if (!isloggedin() || isguestuser() || \core\session\manager::is_loggedinas() || !user_not_fully_set_up($USER, true)) {
            return;
        }
        $user = get_complete_user_data('id', $USER->id);
        if (!$user || user_not_fully_set_up($user, true)) {
            return;
        }
        // sesskey を引き継ぐのは、読み直したユーザーには含まれず、開いているほかのタブのフォームが送れなくなるため
        $user->sesskey = $USER->sesskey ?? null;
        \core\session\manager::set_user($user);
        $url = empty($SESSION->wantsurl) ? $CFG->wwwroot . '/' : $SESSION->wantsurl;
        unset($SESSION->wantsurl);
        redirect($url);
    }

    /**
     * 作成画面を終えないまま期限が過ぎたアカウントを消す。
     */
    public static function delete_expired(): void {
        global $DB;
        $userids = $DB->get_fieldset_select(
            'user_preferences',
            'userid',
            'name = ? AND ' . $DB->sql_cast_char2int('value') . ' < ?',
            [self::PREFERENCE, time() - self::EXPIRY]
        );
        foreach ($userids as $userid) {
            $user = $DB->get_record('user', ['id' => $userid, 'deleted' => 0]);
            if ($user && $user->auth === 'oauth2' && !is_siteadmin($user)) {
                delete_user($user);
                mtrace("local_steplearn: deleted unfinished signup {$user->username}");
            } else {
                unset_user_preference(self::PREFERENCE, $userid);
            }
        }
    }
}
