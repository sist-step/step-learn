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
 * English strings.
 *
 * @package    local_steplearn
 * @license    https://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

$string['pluginname'] = 'STEP Learn';
$string['appurl'] = 'STEP Learn URL';
$string['appurl_desc'] = 'Origin of STEP Learn, e.g. https://lms.example.com. Users are sent back here after logging in or out.';
$string['backchannelurl'] = 'Notification URL';
$string['backchannelurl_desc'] = 'Where Moodle notifies STEP Learn when a user logs out or a course\'s content changes. Leave empty to use the STEP Learn URL followed by /auth/moodle/backchannel-logout.';
$string['backchannelsecret'] = 'Notification secret';
$string['backchannelsecret_desc'] = 'Same value as MOODLE_BACKCHANNEL_SECRET in STEP Learn (32 characters or more). Used for notifications and to verify logouts coming from STEP Learn. Leave empty to disable notifications; logging out from STEP Learn then shows the Moodle logout confirmation, and changes made in Moodle take up to about 40 seconds to show in open STEP Learn pages.';
$string['tokeniprestriction'] = 'Token IP restriction';
$string['tokeniprestriction_desc'] = 'IP addresses of the STEP Learn server (comma separated). Tokens issued for STEP Learn can only be used from these addresses. Leave empty for no restriction.';
$string['banner'] = 'Promote the new STEP Learn';
$string['banner_desc'] = 'Show a button that takes users to the new STEP Learn on the login page and the dashboard. The text can be changed with bannermessage and bannerbutton in language customisation.';
$string['bannerbutton'] = 'Use the new STEP Learn';
$string['bannermessage'] = 'The new STEP Learn is here. Log in with the same account and enjoy a faster, easier experience.';
$string['deleteunfinishedsignups'] = 'Delete accounts that did not finish the STEP Learn signup';
$string['invalidcode'] = 'The login code is invalid or has expired.';
$string['invalidrequest'] = 'The login request from STEP Learn is invalid.';
$string['notconfigured'] = 'The STEP Learn URL is not configured.';
$string['notfound'] = 'Not found.';
$string['notpending'] = 'This account has already been set up.';
$string['privacy:metadata:codes'] = 'One-time codes that hand a login over to STEP Learn. They are deleted when used or after 60 seconds.';
$string['privacy:metadata:codes:userid'] = 'The user who logged in.';
$string['privacy:metadata:codes:timecreated'] = 'When the code was issued.';
$string['privacy:metadata:preference:signup'] = 'When an account created by an OAuth 2 login was created, until the user finishes the STEP Learn signup form.';
$string['privacy:metadata:steplearn'] = 'STEP Learn receives the user\'s identity and a web service token after login.';
$string['privacy:metadata:steplearn:userid'] = 'The user id.';
$string['privacy:metadata:steplearn:username'] = 'The username.';
$string['privacy:metadata:steplearn:fullname'] = 'The full name.';
$string['privacy:metadata:steplearn:email'] = 'The email address.';
$string['redirect'] = 'Send Moodle visitors to STEP Learn';
$string['redirect_desc'] = 'When users open the login page, site home, dashboard, My courses or a course page, take them to the same page in STEP Learn. Users who choose "Go to the old STEP Learn" in STEP Learn see Moodle until they log out. Activity pages and logins on the way to them are not redirected. If STEP Learn is down, Moodle can still be reached at /local/steplearn/classic.php.';
$string['steplearn:exchangecode'] = 'Exchange login codes for STEP Learn tokens';
