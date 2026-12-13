#!/usr/bin/env bash
# Chạy kiểm thử API PHP trên máy (cần php 8.1+, MySQL/MariaDB, openssl, curl). KHÔNG chạy trên hosting thật.
#   MT_DB_NAME=mtapi MT_DB_USER=mt MT_DB_PASS=mtpass bash tests/hosting-api/run.sh
# Database thử phải là database RIÊNG, trống — kiểm thử sẽ xoá dữ liệu trong các bảng mt_*.
set -euo pipefail
cd "$(dirname "$0")"
DB_HOST="${MT_DB_HOST:-127.0.0.1}"; DB_NAME="${MT_DB_NAME:-mtapi}"; DB_USER="${MT_DB_USER:-mt}"; DB_PASS="${MT_DB_PASS:-mtpass}"
RUN=.run
mkdir -p "$RUN"
rm -rf "$RUN/api" "$RUN/appcheck.log" "$RUN/fs.log" "$RUN/uf_deny" && cp -r ../../hosting-api "$RUN/api"
# Khoá ký token giả (thay cho khoá của Google) + chứng chỉ tương ứng
if [ ! -f "$RUN/key.pem" ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$RUN/key.pem" -out "$RUN/cert.pem" -days 3650 -subj "/CN=test" 2>/dev/null
fi
php -r 'echo json_encode(["kid1" => file_get_contents($argv[1])]);' "$RUN/cert.pem" > "$RUN/certs.json"
cat > "$RUN/api/config.php" <<PHP
<?php
\$c = require __DIR__ . '/config.sample.php';
return array_merge(\$c, ['db_name' => '$DB_NAME', 'db_user' => '$DB_USER', 'db_pass' => '$DB_PASS', 'db_host' => '$DB_HOST',
  'certs_override' => '$(pwd)/$RUN/certs.json', 'firestore_base' => 'http://127.0.0.1:8091/v1', 'purge_secret' => str_repeat('s', 40), 'storage_quota_mb' => [1 => 1, 2 => 500, 3 => 2000, 4 => 0, 5 => 0], 'writes_per_minute' => 200]);
PHP
mysql -h"$DB_HOST" -u"$DB_USER" -p"$DB_PASS" "$DB_NAME" < ../../hosting-api/schema.sql
for t in mt_pages mt_summaries mt_cloud_slots mt_daily_usage mt_profile_cache mt_access_cache mt_site_docs mt_comments mt_contact_messages mt_rate_limits mt_documents mt_folders mt_doc_shares mt_settings mt_error_log mt_ai_usage mt_storage; do
  mysql -h"$DB_HOST" -u"$DB_USER" -p"$DB_PASS" "$DB_NAME" -e "DELETE FROM $t"
done
php -S 127.0.0.1:8090 -t "$RUN/api" > "$RUN/api.log" 2>&1 & API=$!
php -S 127.0.0.1:8091 fsstub.php > "$RUN/fs.srv.log" 2>&1 & FS=$!
trap 'kill $API $FS 2>/dev/null || true' EXIT
sleep 1
export MT_DB_HOST="$DB_HOST" MT_DB_NAME="$DB_NAME" MT_DB_USER="$DB_USER" MT_DB_PASS="$DB_PASS"
FAIL=0
for f in t.php t2.php t3.php t4.php t5.php; do
  echo "== $f"
  php "$f" | tee "$RUN/$f.out" | grep -v '^PASS' || true
  grep -q 'TẤT CẢ ĐẠT' "$RUN/$f.out" || FAIL=1
done
[ $FAIL = 0 ] && echo "API PHP: TẤT CẢ ĐẠT" || { echo "API PHP: CÓ LỖI"; exit 1; }
