<?php
// ifc.geobim.app — open a review link. Public: the token is the secret.
// GET ?token=<22 chars>
//   200 {label, expiresAt, models: [{id, name, url}], camera}
//       + remembers the token in the ifc_share cookie, so model-file.php
//       serves the link's models
//   404 {error: "not found"}   unknown or malformed token
//   410 {error: "revoked" | "expired"}
// Never returns who created it or any other link's models.
require __DIR__ . '/_common.php';
ifcg_json_headers();

$token = $_GET['token'] ?? '';
$rec = ifcg_share_load($token);
if (!$rec) ifcg_fail('not found', 404);
$state = ifcg_share_state($rec);
if ($state !== 'active') ifcg_fail($state, 410);

ifcg_share_remember($token);
$models = [];
foreach ($rec['models'] ?? [] as $m) {
    $models[] = ['id' => $m['id'], 'name' => $m['name'] ?? 'model.ifc', 'url' => ifcg_model_url($m['id'])];
}
echo json_encode([
    'label' => $rec['label'] ?? '',
    'expiresAt' => $rec['expiresAt'] ?? null,
    'models' => $models,
    'camera' => $rec['camera'] ?? null,
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
