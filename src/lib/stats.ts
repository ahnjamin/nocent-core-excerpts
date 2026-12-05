// 운영 통계 (/admin/stats). 날짜는 모두 한국 시간 자정 기준
import { sql } from 'drizzle-orm';
import { getDb } from './db';

const TODAY = sql`(now() at time zone 'Asia/Seoul')::date`;
const kstDay = (col: string) => sql.raw(`("${col}" at time zone 'Asia/Seoul')::date`);

export type Day = { day: string; visitors: number; idle: number; ai: number; bots: number; members: number; players: number; starts: number; ends: number; signups: number; valid: number };

/** 최근 days 일, 오늘이 맨 앞 */
export async function daily(days = 30): Promise<Day[]> {
  const db = await getDb();
  const from = sql`${TODAY} - ${days - 1}::int`;
  const r = await db.execute<Day>(sql`
    with d as (select (${from} + i)::date as day from generate_series(0, ${days - 1}::int) i),
    -- 방문자 = 실제로 움직인 사람 (+ 2026-10-15 전 구분 없던 기록). AI 수집기·검색/광고 로봇·열기만 한 브라우저는 따로
    v as (select day, (count(*) filter (where kind = 'human' and active) + count(*) filter (where kind is null))::int visitors,
            count(*) filter (where kind = 'human' and not active)::int idle, count(*) filter (where kind = 'ai')::int ai,
            count(*) filter (where kind = 'bot')::int bots, count("userId") filter (where kind is distinct from 'bot' and kind is distinct from 'ai')::int members
          from visits where day >= ${from} group by day),
    p as (select ${kstDay('at')} as day, count(distinct who) filter (where kind = 'start')::int players,
            count(*) filter (where kind = 'start')::int starts, count(*) filter (where kind = 'end')::int ends
          from play_log where ${kstDay('at')} >= ${from} group by 1),
    s as (select ${kstDay('createdAt')} as day, count(*)::int signups from users where ${kstDay('createdAt')} >= ${from} group by 1),
    c as (select day, count(*)::int valid from valid_plays where day >= ${from} group by day)
    select d.day::text as day, coalesce(visitors, 0) visitors, coalesce(idle, 0) idle, coalesce(ai, 0) ai, coalesce(bots, 0) bots, coalesce(members, 0) members, coalesce(players, 0) players,
      coalesce(starts, 0) starts, coalesce(ends, 0) ends, coalesce(signups, 0) signups, coalesce(valid, 0) valid
    from d left join v using (day) left join p using (day) left join s using (day) left join c using (day)
    order by d.day desc`);
  return r.rows;
}

export type GameRow = { id: string; title: string; slug: string; players: number; starts: number; ends: number; valid: number; likes: number };

/** 기간 베스트: 해 본 사람 수 순. days=1 이면 오늘 */
export async function gameRanking(days: number): Promise<GameRow[]> {
  const db = await getDb();
  const from = sql`${TODAY} - ${days - 1}::int`;
  const r = await db.execute<GameRow>(sql`
    select g.id, g.title, g.slug,
      count(distinct l.who) filter (where l.kind = 'start')::int players,
      count(*) filter (where l.kind = 'start')::int starts,
      count(*) filter (where l.kind = 'end')::int ends,
      (select count(*)::int from valid_plays vp where vp."gameId" = g.id and vp.day >= ${from}) valid,
      (select count(*)::int from likes lk where lk."gameId" = g.id and ${sql.raw(`(lk."createdAt" at time zone 'Asia/Seoul')::date`)} >= ${from}) likes
    from play_log l join games g on g.id = l."gameId"
    where ${sql.raw(`(l.at at time zone 'Asia/Seoul')::date`)} >= ${from}
    group by g.id order by players desc, starts desc limit 50`);
  return r.rows;
}

/** 끝낸 판이 포인트가 됐는지, 안 됐으면 왜 (result 를 남기기 시작한 뒤의 기록만) */
export async function endResults(days: number) {
  const db = await getDb();
  const r = await db.execute<{ result: string; n: number }>(sql`
    select result, count(*)::int n from play_log
    where kind = 'end' and result is not null and ${kstDay('at')} >= ${TODAY} - ${days - 1}::int
    group by result order by n desc`);
  return r.rows;
}

/** 끝 신호가 안 오는 게임: 최근 14일 시작은 3번 이상인데 끝낸 판이 0 (게임이 nocent.end 를 안 부른다) */
export async function noEndSignal(gameIds: string[]): Promise<Set<string>> {
  if (!gameIds.length) return new Set();
  const db = await getDb();
  const r = await db.execute<{ id: string }>(sql`
    select "gameId" id from play_log
    where "gameId" in (${sql.join(gameIds.map(id => sql`${id}`), sql`, `)}) and at > now() - interval '14 days'
    group by "gameId" having count(*) filter (where kind = 'start') >= 3 and count(*) filter (where kind = 'end') = 0`);
  return new Set(r.rows.map(x => x.id));
}

/** 어디서 들어왔나 (utm_source 또는 다른 사이트 주소) */
export async function referrers(days: number) {
  const db = await getDb();
  const r = await db.execute<{ ref: string; n: number }>(sql`
    select coalesce(ref, '') ref, count(*)::int n from visits where day >= ${TODAY} - ${days - 1}::int and (kind is null or kind = 'human') group by 1 order by n desc limit 15`);
  return r.rows;
}

/** 방문·다시 한 판 기록이 시작된 날 (이전 날짜는 하루 1인 첫 판만 있다) */
export async function trackingSince() {
  const db = await getDb();
  const r = await db.execute<{ d: string | null }>(sql`select min(day)::text d from visits`);
  return r.rows[0]?.d ?? null;
}
