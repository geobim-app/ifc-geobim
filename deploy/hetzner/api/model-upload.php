<?php
// ifc.geobim.app — upload an IFC file for review links. Owner only.
//
// Content-addressed: the id is the file's SHA-256 (hex), computed by the
// client and checked here, so the same file is stored once. Chunked so large
// IFCs stay under PHP's request limits:
//
//   GET  ?id=<sha256>                → {exists, received}   (resume / dedupe)
//   PUT  ?id=<sha256>&offset=<n>     raw chunk body (≤ 16 MiB)
//                                    → {received}; 409 {received} on a gap
//   POST ?id=<sha256>&action=finish  {name} → {id, name, size}
//                                    hash mismatch → 422 and the partial is dropped
require __DIR__ . '/_common.php';
ifcg_json_headers();
ifcg_require_owner();

const IFCG_MAX_CHUNK = 16 * 1024 * 1024;
const IFCG_MAX_MODEL = 2 * 1024 * 1024 * 1024;   // 2 GiB

$id = $_GET['id'] ?? '';
if (!ifcg_model_id_valid($id)) ifcg_fail('Invalid id (lower-case SHA-256 hex)');

$modelsDir = ifcg_dir('models', true);
$partialDir = ifcg_dir('models/.partial', true);
if (!is_dir($partialDir) || !is_writable($partialDir)) ifcg_fail('Model store not writable', 500);
$final = ifcg_model_path($id);
$partial = $partialDir . '/' . $id . '.part';
$method = $_SERVER['REQUEST_METHOD'];

if ($method === 'GET') {
    clearstatcache();
    echo json_encode([
        'exists' => is_file($final),
        'received' => is_file($partial) ? filesize($partial) : 0,
    ]);
    exit;
}

if ($method === 'PUT') {
    if (is_file($final)) { echo json_encode(['received' => filesize($final), 'exists' => true]); exit; }
    $offset = $_GET['offset'] ?? '';
    if (!ctype_digit((string)$offset)) ifcg_fail('offset required');
    $offset = (int)$offset;
    $fh = fopen($partial, 'c');
    if (!$fh || !flock($fh, LOCK_EX)) ifcg_fail('Could not open upload', 500);
    clearstatcache();
    $have = filesize($partial);
    if ($offset !== $have) {
        flock($fh, LOCK_UN); fclose($fh);
        http_response_code(409);
        echo json_encode(['error' => 'offset mismatch', 'received' => $have]);
        exit;
    }
    $in = fopen('php://input', 'rb');
    fseek($fh, $have);
    $n = 0;
    while (!feof($in)) {
        $buf = fread($in, 1 << 20);
        if ($buf === false) break;
        $n += strlen($buf);
        if ($n > IFCG_MAX_CHUNK || $have + $n > IFCG_MAX_MODEL) {
            ftruncate($fh, $have);
            flock($fh, LOCK_UN); fclose($fh);
            ifcg_fail('Chunk or file too large', 413);
        }
        fwrite($fh, $buf);
    }
    fflush($fh);
    flock($fh, LOCK_UN); fclose($fh);
    echo json_encode(['received' => $have + $n]);
    exit;
}

if ($method === 'POST' && ($_GET['action'] ?? '') === 'finish') {
    $req = json_decode((string)file_get_contents('php://input'), true);
    $name = ifcg_model_name_clean(is_array($req) ? ($req['name'] ?? '') : '');
    if (!is_file($final)) {
        if (!is_file($partial)) ifcg_fail('Nothing uploaded', 404);
        if (hash_file('sha256', $partial) !== $id) {
            @unlink($partial);
            ifcg_fail('Checksum mismatch, upload discarded', 422);
        }
        if (!rename($partial, $final)) ifcg_fail('Could not store model', 500);
    } else {
        @unlink($partial);
    }
    $meta = ['name' => $name, 'size' => filesize($final), 'uploadedAt' => ifcg_now_iso()];
    ifcg_write_json_atomic($modelsDir . '/' . $id . '.json', $meta);
    echo json_encode(['id' => $id] + $meta, JSON_UNESCAPED_UNICODE);
    exit;
}

ifcg_fail('GET, PUT or POST ?action=finish', 405);
