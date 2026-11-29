<?php
/**
 * What CalMind sends through lib/mail.php: the meeting replies (the password reset
 * is the suite's, sent by the site), against the disposable fake SMTP server of the shared mail harness.
 * The transport itself is tested by mail-test.php (canon).
 *
 *   php server/tools/mail-app-test.php
 */
require_once dirname(__DIR__) . '/lib/mail.php';
require_once dirname(__DIR__) . '/lib/app.php';
require_once __DIR__ . '/mail-harness.php';

area('mail-app');

t('meeting replies honor enabled, disabled, and refused delivery', function () {
    mt_with('ok', 'starttls', function ($cfg, $dir) {
        $off = $cfg; $off['mail_enabled'] = false;
        eq('log-only', mail_delivery_status($off, 'a@example.com', 'Your meeting request', "Accepted\n"));
        ok(!is_file("$dir/session.1"));
        eq('mailed', mail_delivery_status($cfg, 'a@example.com', 'Your meeting request', "Accepted\n"));
        has('Accepted', mt_session($dir));
    });
    mt_with('authfail', 'starttls', function ($cfg) {
        eq('MAIL REFUSED', mail_delivery_status($cfg, 'a@example.com', 'Your meeting request', "Accepted\n"));
    });
});

mt_run();
