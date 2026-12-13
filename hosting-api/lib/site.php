<?php
/**
 * MedTran — dữ liệu trang web trên MySQL (v11.14). Chỉ máy chủ Vercel gọi được (header X-Purge-Secret).
 * Quyền quản trị (Level 4/5) do Vercel kiểm tra trước khi gọi; ở đây chỉ lưu trữ.
 *
 *   site.export        { comments?: bool }               → { posts, pages, meta, comments? }   (build trang + trang quản trị)
 *   site.docGet        { col, id }                       → { doc | null }
 *   site.docSet        { col, id, data, merge? }         → { ok }
 *   site.commentsList  { slug?, status?, limit? }        → { comments }  (mới nhất trước)
 *   site.commentAdd    { slug, name, content }           → { id }
 *   site.commentUpdate { id, status, reply?, moderatedBy } → { ok }  (ok=false nếu không có)
 *   site.commentDelete { id }                            → { ok }
 *   site.messagesList  { limit? }                        → { messages }
 *   site.messageAdd    { name, email, phone, topic, message } → { id }
 *   site.messageUpdate { id, read }  /  site.messageDelete { id } → { ok }
 *   site.rateHit       { key, max }                      → { ok }   (đếm theo giờ)
 *   site.import        { docs, comments, messages }      → { docs, comments, messages } (chép từ Firebase, không ghi đè)
 *
 * Thời gian trả về dạng ISO UTC (2026-12-13T07:00:00.000Z).
 */
declare(strict_types=1);

const SITE_COLS = ['posts', 'pages', 'meta'];
const SITE_MAX_DOC_BYTES = 2_000_000;

function site_iso(?string $dt): ?string {
  if ($dt === null || $dt === '') return null;
  $d = DateTime::createFromFormat('Y-m-d H:i:s.u', strlen($dt) === 19 ? "$dt.000" : $dt, new DateTimeZone('UTC'));
  return $d ? $d->format('Y-m-d\TH:i:s.v\Z') : null;
}
/** ISO (hoặc rỗng = bây giờ) → DATETIME(3) UTC */
function site_dt($v): string {
  if (is_string($v) && $v !== '') {
    try { $d = new DateTime($v); $d->setTimezone(new DateTimeZone('UTC')); return $d->format('Y-m-d H:i:s.v'); } catch (Throwable $e) {}
  }
  return (new DateTime('now', new DateTimeZone('UTC')))->format('Y-m-d H:i:s.v');
}
function site_col(array $b): string {
  $c = $b['col'] ?? '';
  if (!is_string($c) || !in_array($c, SITE_COLS, true)) throw new ApiError(400, 'Sai tham số col.');
  return $c;
}
function site_doc_id(array $b, string $k = 'id'): string {
  return str_arg($b, $k, 128, '/^[A-Za-z0-9_\-]+$/');
}
function site_num_id(array $b): int {
  $v = $b['id'] ?? null;
  if (!(is_int($v) || (is_string($v) && ctype_digit($v))) || (int)$v < 1) throw new ApiError(400, 'Sai mã.');
  return (int)$v;
}
function site_text(array $b, string $k, int $maxChars, bool $required = true): string {
  $v = $b[$k] ?? '';
  if (!is_string($v)) $v = '';
  if (!mb_check_encoding($v, 'UTF-8')) throw new ApiError(400, "Sai mã hoá $k.");
  if ($required && trim($v) === '') throw new ApiError(400, "Thiếu $k.");
  return mb_substr($v, 0, $maxChars);
}
function site_limit(array $b, int $def, int $max): int {
  $n = (int)($b['limit'] ?? $def);
  return max(1, min($max, $n));
}
function site_json_obj($v): array {
  if (!is_array($v) || ($v !== [] && array_is_list($v))) throw new ApiError(400, 'data phải là đối tượng JSON.');
  return $v;
}
function site_comment_row(array $r): array {
  return [
    'id' => (string)$r['id'], 'slug' => $r['slug'], 'name' => $r['name'], 'content' => $r['content'],
    'status' => $r['status'], 'reply' => (string)($r['reply'] ?? ''), 'createdAt' => site_iso($r['created_at']),
  ];
}
function site_message_row(array $r): array {
  return [
    'id' => (string)$r['id'], 'name' => $r['name'], 'email' => $r['email'], 'phone' => $r['phone'], 'topic' => $r['topic'],
    'message' => $r['message'], 'read' => (int)$r['is_read'] === 1, 'createdAt' => site_iso($r['created_at']),
  ];
}
function site_load_docs(PDO $db): array {
  $out = ['posts' => [], 'pages' => [], 'meta' => new stdClass()];
  foreach ($db->query('SELECT col, id, data FROM mt_site_docs ORDER BY col, id') as $r) {
    $data = json_decode($r['data'], true);
    if (!is_array($data)) continue;
    if ($r['col'] === 'meta') $out['meta']->{$r['id']} = $data;
    else $out[$r['col']][] = ['id' => $r['id']] + $data;
  }
  return $out;
}

function site_handle(PDO $db, string $action, array $b): void {
  $db->exec("SET time_zone = '+00:00'");

  switch ($action) {
    case 'site.export': {
      $out = site_load_docs($db);
      if (!empty($b['comments'])) {
        $st = $db->query("SELECT * FROM mt_comments WHERE status = 'approved' ORDER BY created_at LIMIT 5000");
        $out['comments'] = array_map('site_comment_row', $st->fetchAll());
      }
      respond(200, $out);
    }

    case 'site.docGet': {
      $col = site_col($b); $id = site_doc_id($b);
      $st = $db->prepare('SELECT data FROM mt_site_docs WHERE col = ? AND id = ?');
      $st->execute([$col, $id]);
      $raw = $st->fetchColumn();
      respond(200, ['doc' => $raw === false ? null : json_decode((string)$raw, true)]);
    }

    case 'site.docSet': {
      $col = site_col($b); $id = site_doc_id($b);
      $data = site_json_obj($b['data'] ?? null);
      $db->beginTransaction();
      try {
        if (!empty($b['merge'])) {
          $st = $db->prepare('SELECT data FROM mt_site_docs WHERE col = ? AND id = ? FOR UPDATE');
          $st->execute([$col, $id]);
          $old = $st->fetchColumn();
          $prev = $old === false ? [] : (json_decode((string)$old, true) ?: []);
          $data = array_merge($prev, $data);
        }
        $json = json_encode($data, JSON_UNESCAPED_UNICODE);
        if ($json === false || strlen($json) > SITE_MAX_DOC_BYTES) throw new ApiError(413, 'Nội dung quá lớn.');
        $db->prepare('INSERT INTO mt_site_docs (col, id, data, updated_at) VALUES (?, ?, ?, ?)
                      ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at)')
           ->execute([$col, $id, $json, site_dt(null)]);
        $db->commit();
      } catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
      respond(200, ['ok' => true]);
    }

    case 'site.commentsList': {
      $where = []; $args = [];
      if (isset($b['slug']) && $b['slug'] !== '') { $where[] = 'slug = ?'; $args[] = str_arg($b, 'slug', 80, '/^[a-z0-9]+(?:-[a-z0-9]+)*$/'); }
      if (isset($b['status']) && $b['status'] !== '') {
        if (!in_array($b['status'], ['pending', 'approved', 'hidden'], true)) throw new ApiError(400, 'Sai trạng thái.');
        $where[] = 'status = ?'; $args[] = $b['status'];
      }
      $limit = site_limit($b, 200, 1000);
      $sql = 'SELECT * FROM mt_comments' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . " ORDER BY created_at DESC, id DESC LIMIT $limit";
      $st = $db->prepare($sql); $st->execute($args);
      respond(200, ['comments' => array_map('site_comment_row', $st->fetchAll())]);
    }

    case 'site.commentAdd': {
      $slug = str_arg($b, 'slug', 80, '/^[a-z0-9]+(?:-[a-z0-9]+)*$/');
      $db->prepare('INSERT INTO mt_comments (slug, name, content, status, created_at) VALUES (?, ?, ?, \'pending\', ?)')
         ->execute([$slug, site_text($b, 'name', 60), site_text($b, 'content', 2000), site_dt(null)]);
      respond(200, ['id' => (string)$db->lastInsertId()]);
    }

    case 'site.commentUpdate': {
      $id = site_num_id($b);
      $status = $b['status'] ?? '';
      if (!in_array($status, ['approved', 'hidden', 'pending'], true)) throw new ApiError(400, 'Sai trạng thái.');
      $by = site_text($b, 'moderatedBy', 254, false);
      if (isset($b['reply']) && is_string($b['reply'])) {
        $st = $db->prepare('UPDATE mt_comments SET status = ?, reply = ?, moderated_at = ?, moderated_by = ? WHERE id = ?');
        $st->execute([$status, site_text($b, 'reply', 2000, false), site_dt(null), $by, $id]);
      } else {
        $st = $db->prepare('UPDATE mt_comments SET status = ?, moderated_at = ?, moderated_by = ? WHERE id = ?');
        $st->execute([$status, site_dt(null), $by, $id]);
      }
      $chk = $db->prepare('SELECT 1 FROM mt_comments WHERE id = ?'); $chk->execute([$id]);
      respond(200, ['ok' => $chk->fetchColumn() !== false]);
    }

    case 'site.commentDelete': {
      $st = $db->prepare('DELETE FROM mt_comments WHERE id = ?'); $st->execute([site_num_id($b)]);
      respond(200, ['ok' => $st->rowCount() > 0]);
    }

    case 'site.messagesList': {
      $limit = site_limit($b, 200, 1000);
      $st = $db->query("SELECT * FROM mt_contact_messages ORDER BY created_at DESC, id DESC LIMIT $limit");
      respond(200, ['messages' => array_map('site_message_row', $st->fetchAll())]);
    }

    case 'site.messageAdd': {
      $email = site_text($b, 'email', 254);
      if (!filter_var($email, FILTER_VALIDATE_EMAIL)) throw new ApiError(400, 'Email không hợp lệ.');
      $db->prepare('INSERT INTO mt_contact_messages (name, email, phone, topic, message, created_at) VALUES (?, ?, ?, ?, ?, ?)')
         ->execute([site_text($b, 'name', 80), $email, site_text($b, 'phone', 30, false), site_text($b, 'topic', 60, false), site_text($b, 'message', 4000), site_dt(null)]);
      respond(200, ['id' => (string)$db->lastInsertId()]);
    }

    case 'site.messageUpdate': {
      $id = site_num_id($b);
      $db->prepare('UPDATE mt_contact_messages SET is_read = ? WHERE id = ?')->execute([empty($b['read']) ? 0 : 1, $id]);
      $chk = $db->prepare('SELECT 1 FROM mt_contact_messages WHERE id = ?'); $chk->execute([$id]);
      respond(200, ['ok' => $chk->fetchColumn() !== false]);
    }

    case 'site.messageDelete': {
      $st = $db->prepare('DELETE FROM mt_contact_messages WHERE id = ?'); $st->execute([site_num_id($b)]);
      respond(200, ['ok' => $st->rowCount() > 0]);
    }

    case 'site.rateHit': {
      $key = str_arg($b, 'key', 40, '/^[a-f0-9]{40}$/');
      $max = max(1, min(1000, (int)($b['max'] ?? 5)));
      if (random_int(1, 50) === 1) $db->exec('DELETE FROM mt_rate_limits WHERE expire_at < UTC_TIMESTAMP()');
      $db->prepare('INSERT INTO mt_rate_limits (k, n, expire_at) VALUES (?, 1, UTC_TIMESTAMP() + INTERVAL 2 HOUR)
                    ON DUPLICATE KEY UPDATE n = n + 1')->execute([$key]);
      $st = $db->prepare('SELECT n FROM mt_rate_limits WHERE k = ?'); $st->execute([$key]);
      respond(200, ['ok' => (int)$st->fetchColumn() <= $max]);
    }

    case 'site.import': {
      $res = ['docs' => 0, 'comments' => 0, 'messages' => 0];
      $db->beginTransaction();
      try {
        $ins = $db->prepare('INSERT IGNORE INTO mt_site_docs (col, id, data, updated_at) VALUES (?, ?, ?, ?)');
        foreach (array_slice(is_array($b['docs'] ?? null) ? $b['docs'] : [], 0, 2000) as $d) {
          if (!is_array($d)) continue;
          $col = site_col($d); $id = site_doc_id($d);
          $json = json_encode(site_json_obj($d['data'] ?? null), JSON_UNESCAPED_UNICODE);
          if ($json === false || strlen($json) > SITE_MAX_DOC_BYTES) continue;
          $ins->execute([$col, $id, $json, site_dt(null)]);
          $res['docs'] += $ins->rowCount();
        }
        $ins = $db->prepare('INSERT IGNORE INTO mt_comments (src_id, slug, name, content, status, reply, created_at, moderated_at, moderated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
        foreach (array_slice(is_array($b['comments'] ?? null) ? $b['comments'] : [], 0, 20000) as $c) {
          if (!is_array($c)) continue;
          $slug = (string)($c['slug'] ?? '');
          if (!preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) || strlen($slug) > 80) continue;
          $status = in_array($c['status'] ?? '', ['pending', 'approved', 'hidden'], true) ? $c['status'] : 'pending';
          $ins->execute([site_doc_id($c, 'srcId'), $slug, site_text($c, 'name', 60, false) ?: 'Ẩn danh', site_text($c, 'content', 2000, false),
            $status, site_text($c, 'reply', 2000, false), site_dt($c['createdAt'] ?? null),
            empty($c['moderatedAt']) ? null : site_dt($c['moderatedAt']), site_text($c, 'moderatedBy', 254, false)]);
          $res['comments'] += $ins->rowCount();
        }
        $ins = $db->prepare('INSERT IGNORE INTO mt_contact_messages (src_id, name, email, phone, topic, message, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        foreach (array_slice(is_array($b['messages'] ?? null) ? $b['messages'] : [], 0, 20000) as $m) {
          if (!is_array($m)) continue;
          $ins->execute([site_doc_id($m, 'srcId'), site_text($m, 'name', 80, false), site_text($m, 'email', 254, false), site_text($m, 'phone', 30, false),
            site_text($m, 'topic', 60, false), site_text($m, 'message', 4000, false), empty($m['read']) ? 0 : 1, site_dt($m['createdAt'] ?? null)]);
          $res['messages'] += $ins->rowCount();
        }
        $db->commit();
      } catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
      respond(200, $res);
    }
  }
  throw new ApiError(400, 'Thao tác không hợp lệ.');
}
