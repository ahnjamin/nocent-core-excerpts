#!/usr/bin/env bash
# 매일 cron 이 부른다 (library 사용자). DB 를 떠서 data/backups 에 두고, R2 가 설정돼 있으면 DB 백업과 게임 파일을 서버 밖에도 올린다
set -euo pipefail
umask 077   # 백업에는 이메일·휴대폰 번호가 들어 있다: 이 사용자만 읽게
cd /srv/library
set -a; . ./.env.local; set +a
mkdir -p data/backups data/games && chmod 700 data/backups

echo "[$(date '+%F %T')] 백업 시작"
npm run -s db:backup
if [ -n "${RCLONE_CONFIG_R2_ACCESS_KEY_ID:-}" ]; then
  rclone copy data/backups "r2:$R2_BUCKET/db" --include 'db-*.dump'
  # 서버 밖 DB 사본은 30일만 (탈퇴한 사람의 정보가 끝없이 남지 않게)
  rclone delete "r2:$R2_BUCKET/db" --min-age 30d
  # 게임 파일은 바뀐 것만 올리고, 지운 게임은 서버 밖에서도 지운다 (지운 게 남아 있으면 탈퇴·삭제 약속을 어긴다).
  # 단, 서버 쪽 게임 파일이 서버 밖 사본의 절반도 안 되면 사고(디스크·마운트)로 보고 아무것도 지우지 않고 멈춘다
  here=$(find data/games -type f | wc -l)
  # 서버 밖 개수를 못 읽으면(연결·권한 문제) 지우는 sync 는 하지 않는다
  there=$(rclone size "r2:$R2_BUCKET/games" --json | grep -o '"count":[0-9]*' | cut -d: -f2) || { echo "[$(date '+%F %T')] 멈춤: 서버 밖 게임 사본 개수를 읽지 못했어요 (R2 설정 확인)"; exit 1; }
  if [ -z "$there" ]; then echo "[$(date '+%F %T')] 멈춤: 서버 밖 게임 사본 개수를 읽지 못했어요"; exit 1; fi
  if [ "$there" -gt 0 ] && [ $(( here * 2 )) -lt "$there" ]; then
    echo "[$(date '+%F %T')] 멈춤: 서버 게임 파일 ${here}개 < 서버 밖 ${there}개의 절반. data/games 를 확인하세요"; exit 1
  fi
  rclone sync data/games "r2:$R2_BUCKET/games"
  echo "[$(date '+%F %T')] 서버 밖(R2)에도 올렸어요"
else
  echo "[$(date '+%F %T')] R2 설정이 없어 서버 안에만 남겼어요"
fi
