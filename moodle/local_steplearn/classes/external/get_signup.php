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
 * 作成待ちのアカウントで、STEP Learn の作成画面に並べる項目と今の値を返す。
 *
 * @package    local_steplearn
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class get_signup extends external_api {
    /**
     * @return external_function_parameters
     */
    public static function execute_parameters(): external_function_parameters {
        return new external_function_parameters([]);
    }

    /**
     * @return array
     */
    public static function execute(): array {
        global $PAGE, $USER;
        // validate_context を使わないのは、中の require_login がプロフィールの足りない人を usernotfullysetup で止め、作成画面を出せなくなるため
        $PAGE->set_context(\context_system::instance());
        if (!signup::is_pending((int) $USER->id)) {
            throw new \moodle_exception('notpending', 'local_steplearn');
        }
        $user = \core_user::get_user($USER->id, '*', MUST_EXIST);
        return [
            'firstname' => $user->firstname,
            'lastname' => $user->lastname,
            'email' => $user->email,
            'fields' => array_map(fn(\profile_field_base $field) => [
                'shortname' => $field->field->shortname,
                'name' => format_string($field->field->name, true, ['context' => \context_system::instance()]),
                'datatype' => $field->field->datatype,
                'options' => $field instanceof \profile_field_menu ? signup::menu_options($field) : [],
                'maxlength' => $field->field->datatype === 'text' ? (int) $field->field->param2 : 0,
                'value' => (string) $field->data,
            ], signup::fields((int) $USER->id)),
        ];
    }

    /**
     * @return external_single_structure
     */
    public static function execute_returns(): external_single_structure {
        return new external_single_structure([
            'firstname' => new external_value(PARAM_TEXT, 'first name'),
            'lastname' => new external_value(PARAM_TEXT, 'last name'),
            'email' => new external_value(PARAM_RAW, 'email'),
            'fields' => new external_multiple_structure(new external_single_structure([
                'shortname' => new external_value(PARAM_ALPHANUMEXT, 'custom profile field short name'),
                'name' => new external_value(PARAM_TEXT, 'field name'),
                'datatype' => new external_value(PARAM_ALPHA, 'text, textarea, menu or checkbox'),
                'options' => new external_multiple_structure(new external_value(PARAM_RAW, 'menu option')),
                'maxlength' => new external_value(PARAM_INT, 'maximum length of a text field (0 = not a text field)'),
                'value' => new external_value(PARAM_RAW, 'current value'),
            ])),
        ]);
    }
}
