<?php
// ifc.geobim.app — serve an uploaded IFC to the holders of a review link.
// GET ?id=<sha256>  → the file, if a still valid link in this browser's
// ifc_share cookie (set by share-get.php) includes it; 404 otherwise (does
// not reveal what exists). The owner opens links too, so no owner path.
require __DIR__ . '/_common.php';

$id = $_GET['id'] ?? '';
if (!ifcg_model_id_valid($id) || !ifcg_share_may_read($id)) {
    http_response_code(404);
    exit;
}
$path = ifcg_model_path($id);
if (!is_file($path)) {
    http_response_code(404);
    exit;
}
$meta = ifcg_model_meta($id);
$name = $meta['name'] ?? ($id . '.ifc');
$size = filesize($path);
$etag = '"' . substr($id, 0, 32) . '"';   // content-addressed: never changes
header('Content-Type: application/x-step');
header('Cache-Control: private, max-age=86400');
header('ETag: ' . $etag);
header('X-Robots-Tag: noindex');
header("Content-Disposition: inline; filename*=UTF-8''" . rawurlencode($name));
if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) {
    http_response_code(304);
    exit;
}
header('Content-Length: ' . $size);
while (ob_get_level() > 0) ob_end_clean();
readfile($path);
