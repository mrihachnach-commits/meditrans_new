<?php
/**
 * MedTran — hạn mức dùng key AI hệ thống (v11.18). Chỉ máy chủ Vercel gọi (khoá bí mật máy chủ).
 * Cùng quy tắc với api/_aiQuota.ts: tần suất/phút, số yêu cầu đồng thời, token/ngày (giờ Việt Nam), token/tháng.
 *
 *   site.aiAcquire { uid, est, maxConcurrent, ratePerMin, dailyLimit, monthlyLimit } → { ok:true } | { deny, retryAfter, used?, limit? }
 *   site.aiRelease { uid, reserved, used, input, output }                             → { ok:true }
 *   site.aiUsage   { uid? }                                                          → { rows }   (xem lượng dùng)
 */
declare(strict_types=1);

const AIQ_WINDOW_MS = 60000;
const AIQ_STALE_MS = 180000;

function aiq_int(array $b, string $k, int $min, int $max, int $def = 0): int {
  $v = $b[$k] ?? $def;
  if (!is_int($v) && !(is_float($v) && floor($v) == $v) && !(is_string($v) && is_numeric($v))) $v = $def;
  return max($min, min($max, (int)$v));
}
function aiq_uid(array $b): string {
  $u = $b['uid'] ?? '';
  if (!is_string($u) || !preg_match('/^[A-Za-z0-9_\-]{1,128}$/', $u)) throw new ApiError(400, 'Sai uid.');
  return $u;
}

function aiquota_handle(PDO $db, string $action, array $b): void {
  $now = (int)round(microtime(true) * 1000);
  $vn = $now + 7 * 3600 * 1000;
  $today = gmdate('Y-m-d', intdiv($vn, 1000));
  $month = substr($today, 0, 7);

  if ($action === 'site.aiUsage') {
    $sql = 'SELECT uid, day, day_requests, day_tokens, day_input, day_output, month, month_tokens, inflight FROM mt_ai_usage';
    if (isset($b['uid'])) { $st = $db->prepare("$sql WHERE uid = ?"); $st->execute([aiq_uid($b)]); }
    else $st = $db->query("$sql ORDER BY month_tokens DESC LIMIT 500");
    respond(200, ['rows' => $st->fetchAll(PDO::FETCH_ASSOC), 'today' => $today, 'month' => $month]);
  }

  $uid = aiq_uid($b);

  if ($action === 'site.aiRelease') {
    $reserved = aiq_int($b, 'reserved', 0, PHP_INT_MAX);
    $used = aiq_int($b, 'used', 0, PHP_INT_MAX);
    $in = aiq_int($b, 'input', 0, PHP_INT_MAX);
    $out = aiq_int($b, 'output', 0, PHP_INT_MAX);
    $delta = $used - $reserved;
    // Chỉ điều chỉnh token nếu vẫn cùng ngày/tháng với lúc đặt chỗ (qua 0 giờ thì bộ đếm đã sang ngày mới)
    $db->prepare('UPDATE mt_ai_usage SET inflight = GREATEST(0, inflight - 1),
        day_tokens   = IF(day = ?, GREATEST(0, day_tokens + ?), day_tokens),
        day_input    = IF(day = ?, day_input + ?, day_input),
        day_output   = IF(day = ?, day_output + ?, day_output),
        month_tokens = IF(month = ?, GREATEST(0, month_tokens + ?), month_tokens)
      WHERE uid = ?')->execute([$today, $delta, $today, $in, $today, $out, $month, $delta, $uid]);
    respond(200, ['ok' => true]);
  }

  // ---- site.aiAcquire ----
  $est = aiq_int($b, 'est', 0, 50000000);
  $maxConc = aiq_int($b, 'maxConcurrent', 1, 1000, 6);
  $rate = aiq_int($b, 'ratePerMin', 1, 100000, 120);
  $dailyLimit = aiq_int($b, 'dailyLimit', 0, PHP_INT_MAX);    // 0 = không giới hạn
  $monthlyLimit = aiq_int($b, 'monthlyLimit', 0, PHP_INT_MAX); // 0 = không giới hạn

  $db->beginTransaction();
  try {
    $db->prepare('INSERT IGNORE INTO mt_ai_usage (uid) VALUES (?)')->execute([$uid]);
    $st = $db->prepare('SELECT * FROM mt_ai_usage WHERE uid = ? FOR UPDATE');
    $st->execute([$uid]);
    $d = $st->fetch(PDO::FETCH_ASSOC);
    $minuteStart = (int)$d['minute_start']; $minuteCount = (int)$d['minute_count'];
    if ($now - $minuteStart >= AIQ_WINDOW_MS) { $minuteStart = $now; $minuteCount = 0; }
    $sameDay = $d['day'] === $today; $sameMonth = $d['month'] === $month;
    $dayTokens = $sameDay ? (int)$d['day_tokens'] : 0;
    $monthTokens = $sameMonth ? (int)$d['month_tokens'] : 0;
    $inflight = (int)$d['inflight'];
    if ($inflight > 0 && $now - (int)$d['inflight_at'] > AIQ_STALE_MS) $inflight = 0; // yêu cầu treo / instance chết

    $deny = null;
    if ($minuteCount >= $rate) $deny = ['deny' => 'rate', 'retryAfter' => (int)ceil(($minuteStart + AIQ_WINDOW_MS - $now) / 1000)];
    elseif ($inflight >= $maxConc) $deny = ['deny' => 'concurrency', 'retryAfter' => 3];
    elseif ($dailyLimit > 0 && $dayTokens + $est > $dailyLimit) {
      $next = (intdiv($vn, 86400000) + 1) * 86400000;
      $deny = ['deny' => 'daily', 'retryAfter' => max(1, (int)ceil(($next - $vn) / 1000)), 'used' => $dayTokens, 'limit' => $dailyLimit];
    } elseif ($monthlyLimit > 0 && $monthTokens + $est > $monthlyLimit) {
      $deny = ['deny' => 'monthly', 'retryAfter' => 3600, 'used' => $monthTokens, 'limit' => $monthlyLimit];
    }
    if ($deny) { $db->commit(); respond(200, $deny); }

    $db->prepare('UPDATE mt_ai_usage SET minute_start = ?, minute_count = ?, inflight = ?, inflight_at = ?,
        day = ?, day_requests = ?, day_tokens = ?, day_input = ?, day_output = ?, month = ?, month_tokens = ? WHERE uid = ?')
       ->execute([$minuteStart, $minuteCount + 1, $inflight + 1, $now,
         $today, ($sameDay ? (int)$d['day_requests'] : 0) + 1, $dayTokens + $est,
         $sameDay ? (int)$d['day_input'] : 0, $sameDay ? (int)$d['day_output'] : 0,
         $month, $monthTokens + $est, $uid]);
    $db->commit();
  } catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
  respond(200, ['ok' => true]);
}
