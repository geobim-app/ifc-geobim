<?php
// ifc.geobim.app — review links: shared helpers for api/*.php.
//
// Ported from geoBIM.app (geobim/api/_shares.php, _owner_auth.php). Differences:
//   - data lives OUTSIDE the web root (the viewer's dist/ is swapped on every
//     deploy): IFC_GEOBIM_DATA_DIR, default /var/lib/ifc-geobim, with
//       shares/<token>.json      one record per review link
//       models/<sha256>.ifc      uploaded IFC files (content-addressed)
//       models/<sha256>.json     {name, size, uploadedAt}
//       models/.partial/         chunked uploads in progress
//   - the owner allowlist is not in git: IFC_GEOBIM_OWNER_EMAILS (comma
//     separated) or /etc/ifc-geobim/owner-emails (one address per line)
//   - no owner session cookie: owner calls are fetch()es that carry the
//     Firebase ID token (Authorization: Bearer); the viewer loads a link's
//     models through the share cookie, also for the owner.
//
// Share record: {v, token, label, createdAt, createdBy, expiresAt|null,
//                revokedAt|null, models: [{id, name}], camera|null}
// The token (128 random bits, base64url, 22 chars) is the secret; opening a
// link (share-get.php) remembers it in the HttpOnly cookie ifc_share and
// model-file.php serves the models of every still valid token in it.

const IFCG_FIREBASE_PROJECT = 'publictwin-ad6c7';
const IFCG_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const IFCG_SHARE_COOKIE = 'ifc_share';
const IFCG_SHARE_COOKIE_MAX = 5;
const IFCG_SHARE_TTL = 43200;   // cookie lifetime, 12 h (refreshed on every open)

function ifcg_env($name) {
    $v = $_SERVER[$name] ?? $_SERVER['REDIRECT_' . $name] ?? getenv($name);
    return is_string($v) && $v !== '' ? $v : null;
}

function ifcg_json_headers() {
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    header('X-Robots-Tag: noindex');
}

function ifcg_fail($message, $code = 400) {
    http_response_code($code);
    echo json_encode(['error' => $message]);
    exit;
}

function ifcg_data_dir() {
    $d = ifcg_env('IFC_GEOBIM_DATA_DIR') ?? '/var/lib/ifc-geobim';
    return rtrim(str_replace('\\', '/', $d), '/');
}

function ifcg_dir($sub, $create = false) {
    $dir = ifcg_data_dir() . '/' . $sub;
    if ($create && !is_dir($dir)) @mkdir($dir, 0750, true);
    return $dir;
}

function ifcg_write_json_atomic($path, $data) {
    $tmp = $path . '.tmp-' . getmypid();
    $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false || file_put_contents($tmp, $json) === false) return false;
    return rename($tmp, $path);
}

function ifcg_now_iso() {
    return gmdate('Y-m-d\TH:i:s\Z');
}

// ---------------------------------------------------------------------------
// Owner check: Firebase ID token verified like the Admin SDK does (RS256
// against Google's securetoken certificates, aud/iss = our project, not
// expired), email on the allowlist. Firebase allows one account per email.
// ---------------------------------------------------------------------------

function ifcg_owner_emails() {
    $raw = ifcg_env('IFC_GEOBIM_OWNER_EMAILS');
    if ($raw === null) $raw = (string)@file_get_contents('/etc/ifc-geobim/owner-emails');
    $out = [];
    foreach (preg_split('/[\s,]+/', strtolower($raw)) as $e) {
        if ($e !== '' && strpos($e, '@') !== false) $out[] = $e;
    }
    return $out;
}

function ifcg_b64url_decode($s) {
    return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4));
}

// Google rotates these keys; cache them for the max-age it announces.
function ifcg_firebase_certs() {
    $cache = sys_get_temp_dir() . '/ifcg_firebase_certs.json';
    if (is_file($cache)) {
        $c = json_decode((string)file_get_contents($cache), true);
        if (is_array($c) && ($c['expires'] ?? 0) > time()) return $c['certs'];
    }
    $ch = curl_init(IFCG_CERTS_URL);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_TIMEOUT => 10]);
    $resp = curl_exec($ch);
    $hsize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($resp === false || $code !== 200) return null;
    $headers = substr($resp, 0, $hsize);
    $certs = json_decode(substr($resp, $hsize), true);
    if (!is_array($certs)) return null;
    $maxAge = preg_match('/max-age=(\d+)/i', $headers, $m) ? (int)$m[1] : 3600;
    @file_put_contents($cache, json_encode(['expires' => time() + $maxAge, 'certs' => $certs]), LOCK_EX);
    return $certs;
}

// Returns the verified token payload, or null.
function ifcg_verify_firebase_token($jwt) {
    $parts = explode('.', $jwt);
    if (count($parts) !== 3) return null;
    [$h, $p, $sig] = $parts;
    $header = json_decode(ifcg_b64url_decode($h), true);
    $payload = json_decode(ifcg_b64url_decode($p), true);
    if (!is_array($header) || !is_array($payload)) return null;
    if (($header['alg'] ?? '') !== 'RS256' || empty($header['kid'])) return null;
    $certs = ifcg_firebase_certs();
    if (!$certs || empty($certs[$header['kid']])) return null;
    $key = openssl_pkey_get_public($certs[$header['kid']]);
    if (!$key || openssl_verify("$h.$p", ifcg_b64url_decode($sig), $key, OPENSSL_ALGO_SHA256) !== 1) return null;
    $now = time();
    if (($payload['aud'] ?? '') !== IFCG_FIREBASE_PROJECT) return null;
    if (($payload['iss'] ?? '') !== 'https://securetoken.google.com/' . IFCG_FIREBASE_PROJECT) return null;
    if (($payload['exp'] ?? 0) < $now || ($payload['iat'] ?? PHP_INT_MAX) > $now + 300) return null;
    if (empty($payload['sub'])) return null;
    return $payload;
}

// Ends the request with 401/403 unless the caller is an owner.
function ifcg_require_owner() {
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^Bearer\s+(\S+)$/', $auth, $m)) ifcg_fail('Sign-in required', 401);
    $payload = ifcg_verify_firebase_token($m[1]);
    if (!$payload) ifcg_fail('Invalid or expired sign-in', 401);
    $email = strtolower($payload['email'] ?? '');
    if ($email === '' || !in_array($email, ifcg_owner_emails(), true)) ifcg_fail('Owner only', 403);
    return ['email' => $email];
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

function ifcg_model_id_valid($id) {
    return is_string($id) && preg_match('/^[0-9a-f]{64}$/', $id) === 1;
}

function ifcg_model_path($id) {
    return ifcg_dir('models') . '/' . $id . '.ifc';
}

function ifcg_model_meta($id) {
    if (!ifcg_model_id_valid($id) || !is_file(ifcg_model_path($id))) return null;
    $meta = json_decode((string)@file_get_contents(ifcg_dir('models') . '/' . $id . '.json'), true);
    return is_array($meta) ? $meta : ['name' => $id . '.ifc', 'size' => filesize(ifcg_model_path($id))];
}

// UTF-8 helpers without the mbstring extension
function ifcg_utf8_valid($s) {
    return is_string($s) && preg_match('//u', $s) === 1;
}

function ifcg_utf8_len($s) {
    return ifcg_utf8_valid($s) ? preg_match_all('/./su', $s) : PHP_INT_MAX;
}

function ifcg_utf8_cut($s, $max) {
    return preg_match('/^.{0,' . (int)$max . '}/su', $s, $m) ? $m[0] : '';
}

function ifcg_model_name_clean($name) {
    $name = trim((string)$name);
    if (!ifcg_utf8_valid($name)) return 'model.ifc';
    $name = preg_replace('#[\x00-\x1F\x7F/\\\\]+#u', '_', $name);
    $name = ifcg_utf8_cut($name, 200);
    return $name !== '' ? $name : 'model.ifc';
}

// ---------------------------------------------------------------------------
// Share links
// ---------------------------------------------------------------------------

function ifcg_share_token_valid($t) {
    return is_string($t) && preg_match('/^[A-Za-z0-9_-]{22}$/', $t) === 1;
}

function ifcg_share_new_token() {
    return rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
}

function ifcg_share_path($t) {
    return ifcg_dir('shares') . '/' . $t . '.json';
}

function ifcg_share_load($t) {
    static $cache = [];
    if (!ifcg_share_token_valid($t)) return null;
    if (array_key_exists($t, $cache)) return $cache[$t];
    $rec = json_decode((string)(@file_get_contents(ifcg_share_path($t)) ?: 'null'), true);
    return $cache[$t] = (is_array($rec) && ($rec['token'] ?? '') === $t) ? $rec : null;
}

// "active" | "expired" | "revoked"
function ifcg_share_state($rec) {
    if (!empty($rec['revokedAt'])) return 'revoked';
    if (!empty($rec['expiresAt']) && strtotime($rec['expiresAt']) <= time()) return 'expired';
    return 'active';
}

function ifcg_share_cookie_tokens() {
    $raw = $_COOKIE[IFCG_SHARE_COOKIE] ?? '';
    if (!is_string($raw) || $raw === '') return [];
    $out = [];
    foreach (explode('.', $raw) as $t) {
        if (ifcg_share_token_valid($t) && !in_array($t, $out, true)) $out[] = $t;
        if (count($out) >= IFCG_SHARE_COOKIE_MAX) break;
    }
    return $out;
}

function ifcg_share_remember($t) {
    $tokens = array_values(array_filter(ifcg_share_cookie_tokens(), function ($x) use ($t) { return $x !== $t; }));
    array_unshift($tokens, $t);
    $tokens = array_slice($tokens, 0, IFCG_SHARE_COOKIE_MAX);
    $https = ($_SERVER['HTTPS'] ?? '') !== '' && strtolower($_SERVER['HTTPS']) !== 'off';
    setcookie(IFCG_SHARE_COOKIE, implode('.', $tokens), [
        'expires' => time() + IFCG_SHARE_TTL, 'path' => '/',
        'secure' => $https, 'httponly' => true, 'samesite' => 'Lax',
    ]);
}

// Whether a still valid link in this browser's cookie includes model $id
function ifcg_share_may_read($id) {
    foreach (ifcg_share_cookie_tokens() as $t) {
        $rec = ifcg_share_load($t);
        if (!$rec || ifcg_share_state($rec) !== 'active') continue;
        foreach ($rec['models'] ?? [] as $m) {
            if (($m['id'] ?? null) === $id) return true;
        }
    }
    return false;
}

function ifcg_model_url($id) {
    return '/api/model-file.php?id=' . $id;
}

// Record as the owner's link list shows it
function ifcg_share_public_info($rec) {
    return [
        'token' => $rec['token'],
        'path' => '/s/' . $rec['token'],
        'label' => $rec['label'] ?? '',
        'createdAt' => $rec['createdAt'] ?? null,
        'expiresAt' => $rec['expiresAt'] ?? null,
        'revokedAt' => $rec['revokedAt'] ?? null,
        'state' => ifcg_share_state($rec),
        'models' => $rec['models'] ?? [],
    ];
}
