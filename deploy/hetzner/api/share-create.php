<?php
// ifc.geobim.app — create a review link. Owner only.
//
// POST {models: [{id, name?}], label?, expiresAt?: ISO date|null,
//       camera?: {position:{x,y,z}, target:{x,y,z}}}
//   → {token, path: "/s/<token>", share: <public info>}
// Every model must have been uploaded first (model-upload.php). The models
// load in the given order (the first one anchors the federation).
require __DIR__ . '/_common.php';
ifcg_json_headers();

if ($_SERVER['REQUEST_METHOD'] !== 'POST') ifcg_fail('POST only', 405);
$user = ifcg_require_owner();

$raw = (string)file_get_contents('php://input');
if (strlen($raw) > 65536) ifcg_fail('Request too large', 413);
$req = json_decode($raw, true);
if (!is_array($req)) ifcg_fail('JSON body required');

$label = trim((string)($req['label'] ?? ''));
if (ifcg_utf8_len($label) > 120) ifcg_fail('Label too long (max 120) or not UTF-8');

$expiresAt = null;
if (!empty($req['expiresAt'])) {
    $ts = strtotime((string)$req['expiresAt']);
    if ($ts === false) ifcg_fail('Invalid expiresAt');
    if ($ts <= time()) ifcg_fail('expiresAt must be in the future');
    if ($ts > time() + 2 * 365 * 86400) ifcg_fail('expiresAt at most 2 years ahead');
    $expiresAt = gmdate('Y-m-d\TH:i:s\Z', $ts);
}

$models = [];
foreach (is_array($req['models'] ?? null) ? $req['models'] : [] as $m) {
    $id = is_array($m) ? ($m['id'] ?? '') : '';
    $meta = ifcg_model_meta($id);
    if (!$meta) ifcg_fail('Model not uploaded: ' . (is_string($id) ? substr($id, 0, 12) : '?'), 404);
    foreach ($models as $x) if ($x['id'] === $id) continue 2;
    $models[] = ['id' => $id, 'name' => ifcg_model_name_clean($m['name'] ?? $meta['name'] ?? '')];
}
if (!$models) ifcg_fail('models required');
if (count($models) > 20) ifcg_fail('At most 20 models per link');

function ifcg_vec($v) {
    if (!is_array($v)) return null;
    $out = [];
    foreach (['x', 'y', 'z'] as $k) {
        $n = $v[$k] ?? null;
        if (!(is_int($n) || is_float($n)) || !is_finite((float)$n)) return null;
        $out[$k] = (float)$n;
    }
    return $out;
}
$camera = null;
if (is_array($req['camera'] ?? null)) {
    $p = ifcg_vec($req['camera']['position'] ?? null);
    $t = ifcg_vec($req['camera']['target'] ?? null);
    if ($p && $t) $camera = ['position' => $p, 'target' => $t];
}

$dir = ifcg_dir('shares', true);
if (!is_dir($dir) || !is_writable($dir)) ifcg_fail('Share store not writable', 500);
$token = null;
for ($i = 0; $i < 5 && $token === null; $i++) {
    $t = ifcg_share_new_token();
    $fh = @fopen(ifcg_share_path($t), 'x');   // never overwrite an existing link
    if ($fh) { fclose($fh); $token = $t; }
}
if ($token === null) ifcg_fail('Could not create a link', 500);

$rec = [
    'v' => 1,
    'token' => $token,
    'label' => $label,
    'createdAt' => ifcg_now_iso(),
    'createdBy' => $user['email'],
    'expiresAt' => $expiresAt,
    'revokedAt' => null,
    'models' => $models,
    'camera' => $camera,
];
if (!ifcg_write_json_atomic(ifcg_share_path($token), $rec)) {
    @unlink(ifcg_share_path($token));
    ifcg_fail('Write failed', 500);
}

echo json_encode([
    'token' => $token,
    'path' => '/s/' . $token,
    'share' => ifcg_share_public_info($rec),
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
