# Nocent 핵심 코드 발췌

https://nocent.app 의 코드 중 일부만 골라 공개한 저장소입니다. 전체 저장소는 비공개이고, 여기 파일은 서로 가져다 쓰는 다른 파일이 빠져 있어서 이대로는 실행되지 않습니다. 코드를 읽는 용도입니다.

| 파일 | 하는 일 |
|---|---|
| `src/lib/upload.ts` | 게임 zip을 올릴 때 서버 파일 덮어쓰기(zip slip)와 용량 초과를 막고 풀어 저장합니다 |
| `src/lib/rewards.ts` | 제작자 포인트 규칙. 끝낸 판이 포인트가 되거나 안 되는 이유를 정하고 기록합니다 |
| `src/lib/visitors.ts`, `src/lib/stats.ts` | 방문을 사람과 로봇·AI 수집기로 나눠 세고 운영 통계를 모읍니다 |
| `src/lib/ratelimit.ts` | 요청 횟수 제한 |
| `src/lib/schema.ts` | DB 테이블 정의(Drizzle ORM) |
| `host/server.ts`, `host/sdk-v1.js` | 올린 게임을 따로 분리된 주소에서 돌리는 게임 서버와, 게임이 쓰는 SDK |
| `deploy/` | Caddy 설정, 자동 배포(`update.sh`), 매일 백업(`backup.sh`) |

기술: Next.js, React, PostgreSQL, Drizzle ORM, Caddy, AWS Lightsail, GitHub Actions

## 이 저장소에 대해

- 서비스: https://nocent.app
- 전체 코드는 비공개 저장소(`ahnjamin/nocent`)에 있고, 여기에는 읽을 만한 부분만 골라 두었습니다.

## 파일마다 볼 만한 곳

- `src/lib/upload.ts`: zip을 풀 때 경로 탈출(zip slip)과 용량 초과를 막는 부분
- `src/lib/rewards.ts`: 끝낸 판이 포인트가 되거나 안 되는 이유를 정하고 기록하는 규칙
- `src/lib/visitors.ts`, `src/lib/stats.ts`: 방문을 사람과 로봇·AI 수집기로 나눠 세는 방식
- `host/server.ts`: 올린 게임을 사이트와 분리된 주소에서 돌리는 서버
- `deploy/`: 자동 배포와 매일 백업 스크립트

## 참고

- 코드 안의 서버 경로(`/srv/library` 등)는 제 운영 서버 기준 예시입니다.
- 라이선스는 따로 두지 않았습니다. 읽는 용도로만 공개합니다.
