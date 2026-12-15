<?php
/* Home Pros Group: Max's publisher.
   Upload this one file to public_html (next to index.html). It lets Max, Home Pros Group's
   marketing assistant, ADD blog articles and their images to homeprosgroup.com, and update
   blog.html and sitemap.xml (with a backup first). Since Dec 2026 it can also EDIT the site's
   existing pages for SEO (op "edit": titles, descriptions, headings, text, schema, links), always
   keeping a dated backup first, and put any page back the way it was (op "revert"). It cannot
   delete anything, cannot create pages other than blog articles, cannot write PHP or any other
   kind of file, and refuses an edit that would shrink a page by more than 40%.

   Security: every request must carry the header  X-Max-Key: <secret>.
   The first request within 3 days of uploading this file sets the secret (only its hash is
   kept, in .max-publish/key). After that, only that secret works. To reset: delete the
   .max-publish folder in File Manager and upload this file again.                        */

header('Content-Type: application/json');
header('X-Robots-Tag: noindex');
$DIR = __DIR__;
$STATE = $DIR . '/.max-publish';
$MAX_BYTES = 6 * 1024 * 1024;

function out($code, $data) { http_response_code($code); echo json_encode($data); exit; }

if (!is_dir($STATE)) { @mkdir($STATE, 0750, true); @file_put_contents($STATE . '/.htaccess', "Require all denied\nDeny from all\n"); }
if (!is_dir($STATE)) out(500, ['error' => 'cannot create .max-publish folder']);

$key = $_SERVER['HTTP_X_MAX_KEY'] ?? '';
if (strlen($key) < 16) out(401, ['error' => 'missing or short key']);
$keyFile = $STATE . '/key';
if (!file_exists($keyFile)) {
  if (time() - filemtime(__FILE__) > 3 * 86400) out(403, ['error' => 'setup window closed: upload the file again to set the key']);
  file_put_contents($keyFile, password_hash($key, PASSWORD_DEFAULT));
  out(200, ['ok' => true, 'setup' => 'key saved']);
}
if (!password_verify($key, trim(file_get_contents($keyFile)))) { usleep(800000); out(403, ['error' => 'wrong key']); }

if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(405, ['error' => 'POST only']);
$raw = file_get_contents('php://input');
if (strlen($raw) > $MAX_BYTES * 1.4) out(413, ['error' => 'too big']);
$req = json_decode($raw, true);
if (!is_array($req)) out(400, ['error' => 'bad JSON']);
$op = $req['op'] ?? '';

$ARTICLE = '#^(blog/[a-z0-9][a-z0-9-]{1,90}|blog-[a-z0-9][a-z0-9-]{2,90})\.html$#';   // new pages only: blog-<slug>.html like the site's own articles
$IMAGE = '#^img/blog/[a-z0-9][a-z0-9-]{1,90}\.(jpg|jpeg|png|webp)$#';
$SHARED = ['blog.html', 'sitemap.xml'];
$READABLE = '#^[a-z0-9][a-z0-9-]{0,90}\.(html|xml|txt)$|^css/[a-z0-9-]+\.css$|^blog/[a-z0-9-]+\.html$|^img/blog/[a-z0-9-]+\.(jpg|jpeg|png|webp)$#';
$ledgerFile = $STATE . '/ledger.json';
$ledger = file_exists($ledgerFile) ? (json_decode(file_get_contents($ledgerFile), true) ?: []) : [];
function log_it($line) { global $STATE; file_put_contents($STATE . '/log.txt', gmdate('c') . ' ' . $line . "\n", FILE_APPEND); }

if ($op === 'list') {
  $files = [];
  foreach (['blog', 'img/blog'] as $d) foreach (glob($DIR . '/' . $d . '/*') ?: [] as $f) $files[] = substr($f, strlen($DIR) + 1);
  foreach (glob($DIR . '/blog-*.html') ?: [] as $f) $files[] = substr($f, strlen($DIR) + 1);
  out(200, ['ok' => true, 'files' => $files, 'mine' => array_keys($ledger)]);
}

if ($op === 'get') {
  $p = $req['path'] ?? '';
  if (!preg_match($READABLE, $p) || !is_file($DIR . '/' . $p)) out(404, ['error' => 'not found or not readable']);
  out(200, ['ok' => true, 'path' => $p, 'content' => file_get_contents($DIR . '/' . $p)]);
}

if ($op === 'put') {
  $p = $req['path'] ?? '';
  $isShared = in_array($p, $SHARED, true);
  if (!$isShared && !preg_match($ARTICLE, $p) && !preg_match($IMAGE, $p)) out(400, ['error' => 'path not allowed']);
  $data = isset($req['base64']) ? base64_decode($req['base64'], true) : ($req['content'] ?? null);
  if ($data === false || $data === null || $data === '') out(400, ['error' => 'no content']);
  if (strlen($data) > $MAX_BYTES) out(413, ['error' => 'file too big']);
  if (preg_match($IMAGE, $p) && @getimagesizefromstring($data) === false) out(400, ['error' => 'not an image']);
  if (preg_match('/<\?php|<\?=|<script[^>]+src=["\']?(?!https?:\/\/(www\.)?(homeprosgroup\.com|fonts\.googleapis\.com|www\.googletagmanager\.com))/i', $data) && !preg_match($IMAGE, $p)) out(400, ['error' => 'content not allowed']);
  $full = $DIR . '/' . $p;
  if (file_exists($full)) {
    if ($isShared) {
      $bk = $STATE . '/backups'; @mkdir($bk, 0750, true);
      copy($full, $bk . '/' . str_replace('/', '_', $p) . '.' . gmdate('Ymd-His') . '.bak');
    } elseif (!isset($ledger[$p])) out(409, ['error' => 'a file with that name already exists and was not made by Max']);
  }
  @mkdir(dirname($full), 0755, true);
  if (file_put_contents($full, $data) === false) out(500, ['error' => 'write failed']);
  if (!$isShared) { $ledger[$p] = gmdate('c'); file_put_contents($ledgerFile, json_encode($ledger, JSON_PRETTY_PRINT)); }
  log_it("put $p " . strlen($data) . ' bytes');
  out(200, ['ok' => true, 'path' => $p, 'bytes' => strlen($data), 'url' => 'https://homeprosgroup.com/' . $p]);
}

// SEO edits to an existing page (Max's weekly SEO pass). The page must already exist; a backup is
// kept first; the new page must still be a full HTML page and not lose more than 40% of its size.
$EDITABLE = '#^[a-z0-9][a-z0-9-]{0,90}\.html$#';
if ($op === 'edit') {
  $p = $req['path'] ?? '';
  $data = $req['content'] ?? '';
  $why = substr(preg_replace('/[\r\n]+/', ' ', (string)($req['why'] ?? '')), 0, 300);
  $full = $DIR . '/' . $p;
  if (!preg_match($EDITABLE, $p) || !is_file($full)) out(404, ['error' => 'only an existing top-level .html page can be edited']);
  if (!is_string($data) || strlen($data) > $MAX_BYTES) out(400, ['error' => 'no content or too big']);
  if (!preg_match('#^\s*<!doctype html#i', $data) || stripos($data, '</html>') === false) out(400, ['error' => 'not a full HTML page']);
  if (preg_match('/<\?php|<\?=|<script[^>]+src=["\']?(?!https?:\/\/(www\.)?(homeprosgroup\.com|fonts\.googleapis\.com|www\.googletagmanager\.com))/i', $data)) out(400, ['error' => 'content not allowed']);
  $old = file_get_contents($full);
  if (strlen($data) < strlen($old) * 0.6) out(400, ['error' => 'edit would remove more than 40% of the page; refused']);
  if ($data === $old) out(200, ['ok' => true, 'path' => $p, 'unchanged' => true]);
  $bk = $STATE . '/backups'; @mkdir($bk, 0750, true);
  $stamp = gmdate('Ymd-His');
  copy($full, $bk . '/' . $p . '.' . $stamp . '.bak');
  if (file_put_contents($full, $data) === false) out(500, ['error' => 'write failed']);
  log_it("edit $p " . strlen($old) . ' -> ' . strlen($data) . " bytes; backup $stamp; $why");
  out(200, ['ok' => true, 'path' => $p, 'backup' => $stamp, 'bytes' => strlen($data), 'url' => 'https://homeprosgroup.com/' . $p]);
}

// Put a page back to a backup (the newest one, or a given stamp). The current version is backed up too.
if ($op === 'revert') {
  $p = $req['path'] ?? '';
  $full = $DIR . '/' . $p;
  if (!preg_match($EDITABLE, $p) && !in_array($p, $SHARED, true)) out(400, ['error' => 'path not allowed']);
  $bk = $STATE . '/backups';
  $name = in_array($p, $SHARED, true) ? str_replace('/', '_', $p) : $p;
  $list = glob($bk . '/' . $name . '.*.bak') ?: [];
  sort($list);
  $stamp = $req['backup'] ?? '';
  $pick = $stamp ? $bk . '/' . $name . '.' . preg_replace('/[^0-9-]/', '', $stamp) . '.bak' : end($list);
  if (!$pick || !is_file($pick)) out(404, ['error' => 'no such backup']);
  if (is_file($full)) copy($full, $bk . '/' . $name . '.' . gmdate('Ymd-His') . '.before-revert');
  copy($pick, $full);
  log_it("revert $p to " . basename($pick));
  out(200, ['ok' => true, 'path' => $p, 'restored' => basename($pick)]);
}

// What Max changed: the change log, and the backups kept for one page.
if ($op === 'history') {
  $p = $req['path'] ?? '';
  $log = is_file($STATE . '/log.txt') ? array_slice(file($STATE . '/log.txt', FILE_IGNORE_NEW_LINES), -200) : [];
  $baks = $p !== '' ? array_map('basename', glob($STATE . '/backups/' . str_replace('/', '_', basename($p)) . '.*') ?: []) : [];
  out(200, ['ok' => true, 'log' => $log, 'backups' => $baks]);
}

if ($op === 'unpublish') {
  // Max may take down only a page or image he made himself (e.g. the test page). Kept as a backup, never deleted.
  $p = $req['path'] ?? '';
  if (!isset($ledger[$p]) || !is_file($DIR . '/' . $p)) out(404, ['error' => 'not one of Max\'s files']);
  $bk = $STATE . '/backups'; @mkdir($bk, 0750, true);
  rename($DIR . '/' . $p, $bk . '/' . str_replace('/', '_', $p) . '.' . gmdate('Ymd-His') . '.removed');
  unset($ledger[$p]); file_put_contents($ledgerFile, json_encode($ledger, JSON_PRETTY_PRINT));
  log_it("unpublish $p");
  out(200, ['ok' => true, 'path' => $p]);
}

out(400, ['error' => 'unknown op']);
