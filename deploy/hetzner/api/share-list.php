<?php
// ifc.geobim.app — all review links, newest first. Owner only.
// GET → [{token, path, label, createdAt, expiresAt, revokedAt, state, models}]
require __DIR__ . '/_common.php';
ifcg_json_headers();
ifcg_require_owner();

$out = [];
foreach (glob(ifcg_dir('shares') . '/*.json') ?: [] as $file) {
    $rec = ifcg_share_load(basename($file, '.json'));
    if ($rec) $out[] = ifcg_share_public_info($rec);
}
usort($out, function ($a, $b) { return strcmp((string)$b['createdAt'], (string)$a['createdAt']); });
echo json_encode($out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
