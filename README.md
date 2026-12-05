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
