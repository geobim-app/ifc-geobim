<?php
// ifc.geobim.app — revoke a review link. Owner only; calling it again is harmless.
// POST {token} → {token, revokedAt}
// The record stays (for the link list); share-get.php answers 410 from now on
// and model-file.php no longer serves its models. The viewer also mirrors
// revoked=true to Firestore, which closes the comments (see firestore rules).
require __DIR__ . '/_common.php';
ifcg_json_headers();

if ($_SERVER['REQUEST_METHOD'] !== 'POST') ifcg_fail('POST only', 405);
ifcg_require_owner();

$req = json_decode((string)file_get_contents('php://input'), true);
$token = is_array($req) ? ($req['token'] ?? '') : '';
if (!ifcg_share_token_valid($token)) ifcg_fail('Invalid token');

$path = ifcg_share_path($token);
$fh = is_file($path) ? @fopen($path, 'r+') : false;
if (!$fh || !flock($fh, LOCK_EX)) ifcg_fail('Not found', 404);
$rec = json_decode(stream_get_contents($fh) ?: 'null', true);
if (!is_array($rec) || ($rec['token'] ?? '') !== $token) {
    flock($fh, LOCK_UN); fclose($fh);
    ifcg_fail('Not found', 404);
}
if (empty($rec['revokedAt'])) {
    $rec['revokedAt'] = ifcg_now_iso();
    ftruncate($fh, 0); rewind($fh);
    fwrite($fh, json_encode($rec, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    fflush($fh);
}
flock($fh, LOCK_UN); fclose($fh);
echo json_encode(['token' => $token, 'revokedAt' => $rec['revokedAt']]);
