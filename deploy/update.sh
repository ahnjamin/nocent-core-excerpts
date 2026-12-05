#!/usr/bin/env bash
# 새 코드 반영:            sudo bash /srv/library/deploy/update.sh
# .env.local 만 바꿨을 때: sudo bash /srv/library/deploy/update.sh --rebuild   (NEXT_PUBLIC_ 값은 빌드할 때 박힌다)
# 순서: .env.local 점검 → DB 백업 → 받기 → (1~3분 내림) 설치·빌드 → 켜기 → 확인. 안 켜지면 이전 코드로 되돌려 다시 켠다
# ssh 가 끊겨도 끝까지 돌게 tmux 안에서 돌리는 걸 권한다 (끊겨서 멈춰도 내려간 서비스는 아래 trap 이 다시 켠다)
set -euo pipefail
cd /srv/library
REBUILD=0
[ "${1:-}" = "--rebuild" ] && REBUILD=1
as() { sudo -u library "$@"; }

as node scripts/preflight.mjs .env.local || { echo "멈춤: 위 ✗ 를 .env.local 에서 고친 뒤 다시 하세요."; exit 1; }
as bash -c 'set -a; . ./.env.local; set +a; npm run -s db:backup'
BACKUP=$(ls -t data/backups/db-*.dump 2>/dev/null | head -1 || true)
PREV=$(as git rev-parse HEAD)
as git pull --ff-only
if [ "$(as git rev-parse HEAD)" = "$PREV" ] && [ "$REBUILD" = 0 ]; then
  echo "새 코드가 없어요. (.env.local 만 바꿨으면: sudo bash deploy/update.sh --rebuild)"; exit 0
fi

# 도중에 실패하거나 끊겨도 서비스가 내려간 채로 남지 않게 (이미 켜져 있으면 아무 일 없음)
trap 'systemctl start library-host library-site 2>/dev/null || true' EXIT

# 켜지는 동안 몇 번 실패하는 건 정상이라 curl 실패 문구는 안 찍는다 (2초마다 최대 30번 다시 본다)
healthy() {
  local _
  for _ in $(seq 1 30); do
    if curl -fs --max-time 3 -o /dev/null http://127.0.0.1:3000/healthz && curl -fs --max-time 3 -o /dev/null http://127.0.0.1:3100/sdk/v1.js; then return 0; fi
    sleep 2
  done
  return 1
}
# if 안에서 부르는 함수는 set -e 가 꺼진다: 줄마다 실패를 직접 돌려준다
build_and_start() {
  # 설치·빌드 중에는 돌고 있는 서버의 파일(node_modules·.next)이 바뀌므로 잠깐 내린다
  systemctl stop library-site library-host || return 1
  as npm ci || return 1
  as npm run build || return 1
  install -m 644 deploy/library-site.service deploy/library-host.service /etc/systemd/system/ || return 1
  systemctl daemon-reload || return 1
  systemctl start library-host library-site || return 1
}

if build_and_start && healthy; then
  # 게임 도메인 인증서가 있을 때만 Caddy 설정을 바꾼다 (없으면 Caddy 가 통째로 안 떠서 사이트까지 내려간다)
  if [ -f /etc/caddy/certs/games.pem ] && ! cmp -s deploy/Caddyfile /etc/caddy/Caddyfile; then
    cp deploy/Caddyfile /etc/caddy/Caddyfile && systemctl reload caddy
  fi
  echo "반영했어요: $(as git log --oneline -1)"
  # samples/ 가 바뀌었으면 그 게임들을 사이트에도 새 버전으로 (새 샘플 폴더는 새로 올린다). 실패해도 사이트는 그대로
  CHANGED=$(as git diff --name-only "$PREV" HEAD -- samples/ | cut -d/ -f2 | sort -u | tr -cd "a-z0-9\n-" | paste -sd, -)
  if [ -n "$CHANGED" ]; then
    echo "샘플 게임 반영: $CHANGED"
    # 새로 생긴 폴더만 새로 올린다 (운영자가 지운 샘플은 되살리지 않는다)
    NEW=$(for d in ${CHANGED//,/ }; do as git cat-file -e "$PREV:samples/$d" 2>/dev/null || echo "$d"; done | paste -sd, -)
    as bash -c "set -a; . ./.env.local; set +a; npm run -s samples -- --changed=$CHANGED --new=$NEW" || echo "주의: 샘플 게임 반영은 실패했어요 (사이트는 반영됨). 직접: npm run samples -- 메일 --update"
  fi
  # INNOCENT 를 같이 올린 서버면 innocent/ 폴더도 반영 (바뀐 게 없으면 바로 끝난다). 실패해도 도서관은 그대로
  if [ -f /srv/innocent/env ]; then
    bash deploy/innocent/update.sh || echo "주의: INNOCENT 반영은 실패했어요 (도서관은 반영됨). 위 메시지를 보세요."
  fi
  exit 0
fi

echo "새 코드로 켜지지 않아서 이전 코드($PREV)로 되돌려요. 로그: journalctl -u library-site -n 80"
as git reset --hard "$PREV"
if build_and_start && healthy; then
  echo "이전 코드로 다시 켰어요. 무엇이 문제였는지 로그를 보고 고친 뒤 다시 하세요."
else
  echo "이전 코드로도 안 켜져요. DB 표 바뀜(마이그레이션) 문제일 수 있어요. 방금 뜬 백업으로 되돌리려면:"
  echo "  sudo systemctl stop library-site"
  echo "  cd /srv/library && sudo -u library bash -c 'set -a; . ./.env.local; set +a; npm run db:restore -- ${BACKUP:-data/backups/(가장 최근 db-….dump)}'"
  echo "  sudo systemctl start library-site"
fi
exit 1
