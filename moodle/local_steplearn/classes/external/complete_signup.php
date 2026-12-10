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

namespace local_steplearn\external;

use core_external\external_api;
use core_external\external_function_parameters;
use core_external\external_multiple_structure;
use core_external\external_single_structure;
use core_external\external_value;
use local_steplearn\signup;

/**
 * STEP Learn の作成画面で入力された氏名とプロフィール項目を保存し、作成待ちを終える。
 *
 * @package    local_steplearn
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class complete_signup extends external_api {
    /** @var int Moodle の姓・名の欄の長さ */
    const NAME_MAX = 100;

    /**
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([
            'firstname' => new external_value(PARAM_NOTAGS, 'first name'),
            'lastname' => new external_value(PARAM_NOTAGS, 'last name'),
            'fields' => new external_multiple_structure(new external_single_structure([
                'shortname' => new external_value(PARAM_ALPHANUMEXT, 'custom profile field short name'),
                'value' => new external_value(PARAM_RAW, 'value'),
            ]), 'custom profile fields', VALUE_DEFAULT, []),
        ]);
    }

    /**
     * @param string $firstname
     * @param string $lastname
     * @param array $fields
     * @return array{fullname: string}
     */
    public static function execute(string $firstname, string $lastname, array $fields = []): array {
        global $CFG, $PAGE, $USER;
        require_once($CFG->dirroot . '/user/lib.php');
        require_once($CFG->dirroot . '/user/profile/lib.php');

        $params = self::validate_parameters(
            self::execute_parameters(),
            ['firstname' => $firstname, 'lastname' => $lastname, 'fields' => $fields]
        );
        // validate_context を使わないのは、中の require_login がプロフィールの足りない人を usernotfullysetup で止め、作成を終えられなくなるため
        $PAGE->set_context(\context_system::instance());
        $userid = (int) $USER->id;
        if (!signup::is_pending($userid)) {
            throw new \moodle_exception('notpending', 'local_steplearn');
        }

        $user = (object) [
            'id' => $userid,
            'firstname' => self::name($params['firstname']),
            'lastname' => self::name($params['lastname']),
        ];
        $values = array_column($params['fields'], 'value', 'shortname');
        foreach (signup::fields($userid) as $field) {
            $user->{$field->inputname} = self::field_value($field, (string) ($values[$field->field->shortname] ?? ''));
        }

        user_update_user($user, false);
        profile_save_data($user);
        unset_user_preference(signup::PREFERENCE, $userid);
        return ['fullname' => fullname(\core_user::get_user($userid))];
    }

    /**
     * @param string $value
     * @return string
     */
    private static function name(string $value): string {
        $value = trim($value);
        if ($value === '' || \core_text::strlen($value) > self::NAME_MAX) {
            throw new \invalid_parameter_exception('name');
        }
        return $value;
    }

    /**
     * profile_save_data に渡す値。
     *
     * @param \profile_field_base $field
     * @param string $value
     * @return string|array
     */
    private static function field_value(\profile_field_base $field, string $value): string|array {
        $name = $field->field->shortname;
        switch ($field->field->datatype) {
            case 'text':
                $value = clean_param(trim($value), PARAM_NOTAGS);
                $max = (int) $field->field->param2;
                if ($value === '' || ($max && \core_text::strlen($value) > $max)) {
                    throw new \invalid_parameter_exception($name);
                }
                return $value;
            case 'textarea':
                $value = clean_param(trim($value), PARAM_NOTAGS);
                if ($value === '') {
                    throw new \invalid_parameter_exception($name);
                }
                return ['text' => $value, 'format' => FORMAT_PLAIN];
            case 'menu':
                // 前後の空白を除かないのは、Moodle が選択肢の文字列そのものを値として保存し、照らし合わせるため
                if (!in_array($value, signup::menu_options($field), true)) {
                    throw new \invalid_parameter_exception($name);
                }
                return $value;
            case 'checkbox':
                if ($value !== '1') {
                    throw new \invalid_parameter_exception($name);
                }
                return $value;
        }
        throw new \invalid_parameter_exception($name);
    }

    /**
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'fullname' => new external_value(PARAM_TEXT, 'full name in the site\'s name format'),
        ]);
    }
}
