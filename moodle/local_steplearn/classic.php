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

/**
 * STEP Learn の「旧STEP Learnに移動」から来た人に、ログアウトするまで Moodle の画面を出す。
 *
 * @package    local_steplearn
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

require(__DIR__ . '/../../config.php');

$courseid = optional_param('course', 0, PARAM_INT);

$PAGE->set_url(new moodle_url('/local/steplearn/classic.php', $courseid ? ['course' => $courseid] : []));
$PAGE->set_context(context_system::instance());

// sesskey を確かめないのは、STEP Learn から移ってくるときには知る手段がなく、他のサイトから踏ませても Moodle の画面が出るだけのため
\local_steplearn\entry_redirect::choose_classic();
redirect($courseid > SITEID ? new moodle_url('/course/view.php', ['id' => $courseid]) : new moodle_url('/'));
