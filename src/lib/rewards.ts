// 만든 사람 보상: 유효 플레이 세기, 만든 사람 화면 요약, 운영자 정산
import { and, count, desc, eq, gte, sql } from 'drizzle-orm';
import { getDb, schema } from './db';
import { REWARD } from './config';
import type { Game } from './schema';

const { validPlays, payouts, plays, users, payoutAccounts } = schema;
const today = () => new Date().toLocaleDateString('sv');   // 이 서버 시간대의 YYYY-MM-DD
const monthStart = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; };

export type CreditResult = 'ok' | 'own' | 'not_public' | 'new_account' | 'no_start' | 'too_soon' | 'daily_max' | 'dup';

/** 게임이 '끝났다'고 알려 왔을 때 (nocent.end 또는 점수 제출). 로그인한 사람만 부른다 */
export async function creditPlay(g: Pick<Game, 'id' | 'ownerId' | 'status'>, playerId: string): Promise<CreditResult> {
  if (g.ownerId === playerId) return 'own';
  if (g.status !== 'public') return 'not_public';
  const db = await getDb();
  // 부계정 농사 막기: 막 만든 계정은 세지 않는다
  const [player] = await db.select({ at: users.createdAt }).from(users).where(eq(users.id, playerId));
  if (!player || Date.now() - player.at.getTime() < REWARD.minAccountHours * 3600_000) return 'new_account';
  // 같은 날 시작 버튼을 누른 기록(recordPlay)이 있어야 하고, 그 뒤로 최소 시간이 지나야 한다
  // (어제 밤 시작 하나로 자정 앞뒤에 두 번 받지 못하게 '오늘' 시작만 본다)
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const [start] = await db.select({ at: plays.createdAt }).from(plays)
    .where(and(eq(plays.gameId, g.id), eq(plays.userId, playerId), gte(plays.createdAt, dayStart)))
    .orderBy(desc(plays.createdAt)).limit(1);
  if (!start) return 'no_start';
  if (Date.now() - start.at.getTime() < REWARD.minPlaySeconds * 1000) return 'too_soon';
  // 한 사람이 하루에 올려 줄 수 있는 몫 (게임 합쳐서). ponytail: 동시에 여러 판이 끝나면 한두 개 넘칠 수 있다
  const [{ n }] = await db.select({ n: count() }).from(validPlays).where(and(eq(validPlays.playerId, playerId), eq(validPlays.day, today())));
  if (n >= REWARD.playerDailyMax) return 'daily_max';
  const added = await db.insert(validPlays).values({ gameId: g.id, playerId, day: today(), ownerId: g.ownerId }).onConflictDoNothing().returning();
  return added.length ? 'ok' : 'dup';
}

/** 운영 통계·내 게임에 보여 줄 '포인트가 안 된 이유' */
export const CREDIT_REASONS: Record<CreditResult | 'guest', string> = {
  ok: '포인트 됨', guest: '로그인 안 한 손님', own: '만든 사람 본인', not_public: '공개 전 게임',
  new_account: `가입 ${REWARD.minAccountHours}시간 안 된 계정`, no_start: '오늘 시작 기록 없음', too_soon: `시작 ${REWARD.minPlaySeconds}초 안에 끝`,
  daily_max: `그 사람 하루 ${REWARD.playerDailyMax}개 다 씀`, dup: '같은 사람이 오늘 이미 한 판',
};

const paidOf = async (userId: string) => {
  const db = await getDb();
  const [r] = await db.select({ n: sql<number>`coalesce(sum(${payouts.credits}), 0)::int` }).from(payouts).where(eq(payouts.userId, userId));
  return r.n;
};

/** '내 게임' 위쪽 요약 */
export async function creatorSummary(userId: string) {
  const db = await getDb();
  const [[{ total }], [{ month }], paid, perGame] = await Promise.all([
    db.select({ total: count() }).from(validPlays).where(eq(validPlays.ownerId, userId)),
    db.select({ month: count() }).from(validPlays).where(and(eq(validPlays.ownerId, userId), gte(validPlays.createdAt, monthStart()))),
    paidOf(userId),
    db.select({ gameId: validPlays.gameId, n: count() }).from(validPlays)
      .where(and(eq(validPlays.ownerId, userId), gte(validPlays.createdAt, monthStart()))).groupBy(validPlays.gameId),
  ]);
  const unpaid = total - paid;
  return { monthPlays: month, total, paid, unpaid, wonSoFar: Math.floor(unpaid / REWARD.creditsPerWon), perGame: new Map(perGame.map(r => [r.gameId, r.n])) };
}

/** 운영자 정산 목록: 남은 포인트가 최소 정산 금액 이상인 사람 */
export async function payoutQueue() {
  const db = await getDb();
  const minCredits = REWARD.minPayoutWon * REWARD.creditsPerWon;
  const { rows } = await db.execute<{ id: string; handle: string; name: string; email: string | null; earned: number; paid: number; phone: string | null; verifiedBy: string | null }>(sql`
    select u.id, u.handle, u.name, u.email, e.earned::int, coalesce(p.paid, 0)::int paid, a.phone, a."verifiedBy" "verifiedBy"
    from (select ${validPlays.ownerId} uid, count(*) earned from ${validPlays} group by 1) e
    join ${users} u on u.id = e.uid
    left join (select ${payouts.userId} uid, sum(${payouts.credits}) paid from ${payouts} group by 1) p on p.uid = e.uid
    left join ${payoutAccounts} a on a."userId" = e.uid
    where u.status = 'active' and e.earned - coalesce(p.paid, 0) >= ${minCredits}
    order by e.earned - coalesce(p.paid, 0) desc`);
  return rows.map(r => ({ ...r, unpaid: r.earned - r.paid, won: Math.floor((r.earned - r.paid) / REWARD.creditsPerWon) }));
}

export type FarmSignals = { players: number; newShare: number; loyalShare: number };

/**
 * 정산 전에 운영자가 볼 부계정 의심 신호 (만든 사람별, 지금까지 받은 유효 플레이 전체 기준)
 * - newShare: 가입하고 7일이 안 된 계정이 해 준 비율
 * - loyalShare: 이 사람 게임만 해 준 계정이 해 준 비율 (게임이 적은 초기에는 높게 나올 수 있다)
 */
export async function farmSignals(ownerIds: string[]): Promise<Map<string, FarmSignals>> {
  if (!ownerIds.length) return new Map();
  const db = await getDb();
  const { rows } = await db.execute<{ uid: string; players: number; new_share: number; loyal_share: number }>(sql`
    select v."ownerId" uid, count(distinct v."playerId")::int players,
      avg(case when pu."createdAt" > v."createdAt" - interval '7 days' then 1 else 0 end)::float new_share,
      avg(case when exists (select 1 from ${validPlays} o where o."playerId" = v."playerId" and o."ownerId" <> v."ownerId") then 0 else 1 end)::float loyal_share
    from ${validPlays} v left join ${users} pu on pu.id = v."playerId"
    where v."ownerId" in (${sql.join(ownerIds.map(id => sql`${id}`), sql`, `)})
    group by 1`);
  return new Map(rows.map(r => [r.uid, { players: r.players, newShare: r.new_share, loyalShare: r.loyal_share }]));
}

/**
 * 운영자가 보냈다고 표시: 운영자가 화면에서 보고 보낸 금액(amountWon)을 그대로 기록한다.
 * 정산 받을 번호가 연결된, 정지·탈퇴하지 않은 사람만. 금액은 최소 정산 금액 이상, 지금 남은 몫 이하
 */
export async function markPaid(userId: string, amountWon: number, note: string | null) {
  const db = await getDb();
  return db.transaction(async tx => {
    // 보냄 버튼을 두 번 눌러도 한 번만 기록되게 그 사람 행을 잠근다
    const [u] = await tx.select({ status: users.status }).from(users).where(eq(users.id, userId)).for('update');
    if (u?.status !== 'active') return null;
    // 번호 행도 잠근다: 정산 기록이 끝나기 전에 연결을 끊고 같은 번호를 부계정에 붙이지 못하게
    const [acct] = await tx.select({ phone: payoutAccounts.phone }).from(payoutAccounts).where(eq(payoutAccounts.userId, userId)).for('update');
    if (!acct) return null;
    const [{ earned }] = await tx.select({ earned: count() }).from(validPlays).where(eq(validPlays.ownerId, userId));
    const [{ paid }] = await tx.select({ paid: sql<number>`coalesce(sum(${payouts.credits}), 0)::int` }).from(payouts).where(eq(payouts.userId, userId));
    const payable = Math.floor((earned - paid) / REWARD.creditsPerWon);
    if (!Number.isInteger(amountWon) || amountWon < REWARD.minPayoutWon || amountWon > payable) return null;
    const [p] = await tx.insert(payouts).values({ userId, credits: amountWon * REWARD.creditsPerWon, amountWon, phone: acct.phone, note }).returning();
    return p;
  });
}

export async function recentPayouts(limit = 20) {
  const db = await getDb();
  return db.select({ p: payouts, handle: users.handle }).from(payouts).innerJoin(users, eq(users.id, payouts.userId)).orderBy(desc(payouts.createdAt)).limit(limit);
}
