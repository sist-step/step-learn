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

use moodle_url;

/**
 * Moodle の入口の画面（ログイン・サイトホーム・ダッシュボード・マイコース・コース）を開いた人を STEP Learn に移す。
 *
 * @package    local_steplearn
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class entry_redirect {
    /** @var string STEP Learn の「旧STEP Learnに移動」を選んだ印（$SESSION のプロパティ名） */
    const CLASSIC = 'local_steplearn_classic';

    /**
     * このセッションでは Moodle の画面を移さずに出す。
     */
    public static function choose_classic(): void {
        global $SESSION;
        // ユーザーの設定に残さないのは、ログアウトしたら次からは新しい STEP Learn に案内したいため
        $SESSION->{self::CLASSIC} = true;
    }

    /**
     * 今の画面が入口なら、STEP Learn の同じ画面に移す。
     */
    public static function apply(): void {
        global $PAGE, $SESSION;

        if (!get_config('local_steplearn', 'redirect')) {
            return;
        }
        // POST で移さないのは、ログインに失敗したことを知らせる画面まで STEP Learn に移してしまうため
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET' || !empty($SESSION->{self::CLASSIC})) {
            return;
        }
        // 代理ログインで移さないのは、管理者が Moodle の画面でその人の見え方を確かめるため
        if (\core\session\manager::is_loggedinas()) {
            return;
        }
        // app::url() を使わないのは、未設定のときに例外になり、ログイン画面まで開けなくなるため
        $appurl = rtrim((string) get_config('local_steplearn', 'appurl'), '/');
        if ($appurl === '') {
            return;
        }

        $loggedin = isloggedin() && !isguestuser();
        if ($PAGE->pagetype === 'login-index') {
            if ($loggedin) {
                return;
            }
            // 活動などに向かう途中のログインを移さないのは、STEP Learn の「旧STEP Learnで開く」やメールのリンクから来た人を、
            // 目的の画面に届けるため（STEP Learn の「旧STEP Learnでログイン」から来た人もこれで移さない）
            $path = empty($SESSION->wantsurl) ? '/' : self::steplearn_path(new moodle_url($SESSION->wantsurl));
        } else {
            $path = self::steplearn_path($PAGE->url);
        }
        if ($path === null) {
            return;
        }

        if (!$loggedin) {
            // /auth/moodle/start に送らないのは、STEP Learn のログイン画面で「旧STEP Learnに移動」を選べるようにするため
            redirect(new moodle_url($appurl . '/login', $path === '/' ? [] : ['next' => $path]));
        }
        // rest:use がない人を移さないのは、STEP Learn がこの人のトークンで Moodle を呼べず、どの画面も開けないため
        if (!has_capability('webservice/rest:use', \context_system::instance())) {
            return;
        }
        redirect(new moodle_url($appurl . '/auth/moodle/start', ['next' => $path]));
    }

    /**
     * Moodle の入口の画面に当たる STEP Learn のパス。入口でなければ null。
     *
     * @param moodle_url $url
     * @return string|null
     */
    private static function steplearn_path(moodle_url $url): ?string {
        global $DB;
        try {
            $local = $url->out_as_local_url(false);
        } catch (\coding_exception) {
            return null;
        }
        return match ((string) parse_url($local, PHP_URL_PATH)) {
            '', '/', '/index.php', '/my/', '/my/index.php' => '/',
            '/my/courses.php' => '/courses',
            '/course/view.php' => self::course_path((int) $url->param('id')),
            '/course/section.php' => self::course_path((int) $DB->get_field('course_sections', 'course', ['id' => (int) $url->param('id')])),
            default => null,
        };
    }

    /**
     * @param int $courseid
     * @return string|null
     */
    private static function course_path(int $courseid): ?string {
        return $courseid > SITEID ? '/courses/' . $courseid : null;
    }
}
