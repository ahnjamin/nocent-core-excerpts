import { POST_CATEGORIES } from './board-meta';
import { pgTable, text, integer, boolean, timestamp, jsonb, primaryKey, bigint, serial, date, index } from 'drizzle-orm/pg-core';

const now = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: text().primaryKey(),
  // 인증된 이메일만 넣는다. 카카오는 이메일을 안 줄 때가 많아서 비어 있을 수 있다
  email: text().unique(),
  name: text().notNull(),
  handle: text().notNull().unique(),
  image: text(),
  role: text({ enum: ['user', 'admin'] }).notNull().default('user'),
  // banned = 운영자가 정지, deleted = 탈퇴 (이름·이메일을 지우고 행만 남긴다)
  status: text({ enum: ['active', 'banned', 'deleted'] }).notNull().default('active'),
  createdAt: now(),
});

/** 로그인 방법 하나 = 한 줄. 사람은 이메일이 아니라 (방법, 그 방법의 고유 번호) 로 찾는다 */
export const accounts = pgTable('accounts', {
  provider: text({ enum: ['google', 'kakao', 'naver', 'dev'] }).notNull(),
  providerAccountId: text().notNull(),
  userId: text().notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: now(),
}, t => [primaryKey({ columns: [t.provider, t.providerAccountId] }), index().on(t.userId)]);

export const games = pgTable('games', {
  id: text().primaryKey(),
  slug: text().notNull().unique(),
  ownerId: text().notNull().references(() => users.id),
  kind: text({ enum: ['upload', 'external'] }).notNull().default('upload'),
  title: text().notNull(),
  description: text().notNull().default(''),
  // 조작법: 게임 화면 아래에 보여 준다. 한 줄에 하나 (예: '← → 이동')
  howToPlay: text().notNull().default(''),
  tags: text().array().notNull().default([]),
  controls: text().array().notNull().default(['keyboard']),
  players: text().notNull().default('1'),
  aspectRatio: text().notNull().default('fill'),
  madeWith: text().array().notNull().default([]),
  sdk: text().array().notNull().default([]),
  thumbnailPath: text(),
  status: text({ enum: ['draft', 'public', 'hidden'] }).notNull().default('draft'),
  featured: boolean().notNull().default(false),
  // 운영자가 신고 처리로 숨겼다. 켜져 있으면 주인이 다시 공개할 수 없고 운영자만 푼다
  hiddenByAdmin: boolean().notNull().default(false),
  currentVersionId: text(),
  externalUrl: text(),
  externalMode: text({ enum: ['embed', 'newtab'] }),
  externalNote: text(),
  playCount: integer().notNull().default(0),
  likeCount: integer().notNull().default(0),
  createdAt: now(),
  updatedAt: now(),
});

export const gameVersions = pgTable('game_versions', {
  id: text().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  number: integer().notNull(),
  storagePrefix: text().notNull(),
  sizeBytes: bigint({ mode: 'number' }).notNull(),
  fileCount: integer().notNull(),
  source: text({ enum: ['upload', 'github', 'ai'] }).notNull().default('upload'),
  // 소스를 받아 서버가 빌드했으면 그 기록 (마지막 부분만)
  buildLog: text(),
  sourceUrl: text(),
  // 올리는 사람에게 보여준 안내 (예: frontend/dist 를 게임으로 올렸어요)
  notes: text().array().notNull().default([]),
  // 말없이 고친 것. 원본은 games/{id}/_orig/{versionId}/ 에 남는다. 운영자만 본다
  repairs: jsonb().$type<{ file: string; what: string }[]>().notNull().default([]),
  // 자동 점검 결과. null = 아직. 운영자만 본다
  inspection: jsonb().$type<Inspection>(),
  createdAt: now(),
});

export type Inspection = { ok: boolean; blank: boolean; errors: string[]; ms: number; thumb: boolean; at: string };

export const likes = pgTable('likes', {
  userId: text().notNull().references(() => users.id),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  createdAt: now(),
}, t => [primaryKey({ columns: [t.userId, t.gameId] })]);

export const plays = pgTable('plays', {
  id: serial().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  userId: text(),
  createdAt: now(),
}, t => [index().on(t.gameId, t.createdAt)]);

/** 통계용: 시작(start)·끝(end) 을 판마다 다 남긴다. 위 plays 는 하루 1인 1번 (공개 플레이 수·보상용) 이라 다시 한 판은 안 남는다 */
export const playLog = pgTable('play_log', {
  id: serial().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  who: text().notNull(),               // 사용자 id 또는 v:브라우저쿠키
  kind: text({ enum: ['start', 'end'] }).notNull(),
  // 끝낸 판이 포인트가 됐는지: ok 또는 안 된 이유 (creditPlay 결과, 손님은 guest). 옛 기록은 비어 있다
  result: text(),
  at: now(),
}, t => [index().on(t.at), index().on(t.gameId, t.at)]);

/** 방문: 하루에 브라우저 하나 한 줄. ref = 그날 처음 들어온 곳 (utm_source 또는 다른 사이트 주소) */
export const visits = pgTable('visits', {
  day: date().notNull(),
  visitor: text().notNull(),
  userId: text(),
  ref: text(),
  // 사람·AI 수집기·검색/광고 로봇 (2026-10-15 부터. 그 전 기록은 비어 있다)
  kind: text({ enum: ['human', 'ai', 'bot'] }),
  // 사람 브라우저가 실제로 움직였나 (스크롤·터치·키·클릭, 또는 화면을 띄워 두고 15초)
  active: boolean().notNull().default(false),
  createdAt: now(),
}, t => [primaryKey({ columns: [t.day, t.visitor] })]);

export const saves = pgTable('saves', {
  userId: text().notNull(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  slot: text().notNull(),
  data: jsonb(),
  updatedAt: now(),
}, t => [primaryKey({ columns: [t.userId, t.gameId, t.slot] })]);

// ---------- 다른 사람과 주고받기 SDK (steam.mail·board·market). 모두 게임별로 나뉜다 ----------
/** 우편: 꺼내면(take) 지운다 */
export const mail = pgTable('mail', {
  id: serial().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  toUser: text().notNull(),
  fromUser: text(),            // null = 서버가 보냄 (경매 정산·페스티벌 상)
  data: jsonb(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
  createdAt: now(),
}, t => [index().on(t.gameId, t.toUser)]);

/** 게시판 글. take 하면 처음 가져간 사람만 data 를 받고 닫힌다 */
export const boardPosts = pgTable('board_posts', {
  id: serial().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  board: text().notNull(),
  userId: text().notNull(),
  data: jsonb(),
  likes: integer().notNull().default(0),
  takenBy: text(),
  closed: boolean().notNull().default(false),
  createdAt: now(),
}, t => [index().on(t.gameId, t.board, t.createdAt)]);

/** 좋아요: 한 사람이 한 글에 하루 한 번 */
export const boardLikes = pgTable('board_likes', {
  postId: integer().notNull().references(() => boardPosts.id, { onDelete: 'cascade' }),
  userId: text().notNull(),
  day: date().notNull(),
}, t => [primaryKey({ columns: [t.postId, t.userId, t.day] })]);

/** 페스티벌(fest: 게시판) 주간 결과. 한 주에 한 줄이라 두 번 정산되지 않는다 */
export const festResults = pgTable('fest_results', {
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  board: text().notNull(),
  week: text().notNull(),      // 그 주 월요일 (한국 시간) YYYY-MM-DD
  postId: integer(),
  createdAt: now(),
}, t => [primaryKey({ columns: [t.gameId, t.board, t.week] })]);

/** 경매. 끝난 다음 날 새벽 4시(한국 시간) 뒤 처음 누가 장터·우편을 열 때 정산해 우편으로 보낸다 */
export const market = pgTable('market', {
  id: serial().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  seller: text().notNull(),
  data: jsonb(),
  start: bigint({ mode: 'number' }).notNull(),
  bid: bigint({ mode: 'number' }),
  bidder: text(),
  endsAt: timestamp({ withTimezone: true }).notNull(),
  settleAt: timestamp({ withTimezone: true }).notNull(),
  settled: boolean().notNull().default(false),
  createdAt: now(),
}, t => [index().on(t.gameId, t.settled)]);

export const scores = pgTable('scores', {
  id: serial().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  board: text().notNull(),
  userId: text().notNull().references(() => users.id),
  value: integer().notNull(),
  createdAt: now(),
}, t => [index().on(t.gameId, t.board, t.value)]);

export const aiUsage = pgTable('ai_usage', {
  userId: text().notNull(),
  gameId: text().notNull(),
  day: date().notNull(),
  calls: integer().notNull().default(0),
  tokensIn: integer().notNull().default(0),
  tokensOut: integer().notNull().default(0),
}, t => [primaryKey({ columns: [t.userId, t.gameId, t.day] })]);

export const reports = pgTable('reports', {
  id: serial().primaryKey(),
  gameId: text().notNull().references(() => games.id, { onDelete: 'cascade' }),
  reporterId: text().notNull(),
  reason: text().notNull(),
  createdAt: now(),
  resolved: boolean().notNull().default(false),
});

/** 커뮤니티 게시판: 유저들이 떠드는 곳. 말머리 하나, 글은 그냥 글자(HTML 없음) */
export const posts = pgTable('posts', {
  id: serial().primaryKey(),
  userId: text().notNull().references(() => users.id),
  category: text({ enum: POST_CATEGORIES }).notNull().default('free'),
  // 게임 소개 글이 가리키는 내 게임 (게임이 지워지면 글은 남고 연결만 끊긴다)
  gameId: text().references(() => games.id, { onDelete: 'set null' }),
  title: text().notNull(),
  body: text().notNull(),
  commentCount: integer().notNull().default(0),
  createdAt: now(),
}, t => [index().on(t.createdAt), index().on(t.category, t.createdAt)]);

export const postComments = pgTable('post_comments', {
  id: serial().primaryKey(),
  postId: integer().notNull().references(() => posts.id, { onDelete: 'cascade' }),
  userId: text().notNull().references(() => users.id),
  body: text().notNull(),
  createdAt: now(),
}, t => [index().on(t.postId, t.createdAt)]);

/** 게시글·댓글 신고 (commentId 가 있으면 댓글) */
export const postReports = pgTable('post_reports', {
  id: serial().primaryKey(),
  postId: integer().notNull().references(() => posts.id, { onDelete: 'cascade' }),
  commentId: integer().references(() => postComments.id, { onDelete: 'cascade' }),
  reporterId: text().notNull(),
  reason: text().notNull(),
  resolved: boolean().notNull().default(false),
  createdAt: now(),
});

/** 올리기에 실패한 기록 (운영 페이지에서 본다). 저장 전에 거절된 것까지 남긴다. 점검 실패는 gameVersions.inspection 에 */
export const uploadFailures = pgTable('upload_failures', {
  id: serial().primaryKey(),
  userId: text().notNull(),
  source: text({ enum: ['upload', 'github'] }).notNull(),
  what: text().notNull(),              // 파일 이름 또는 GitHub 주소
  gameId: text(),                      // 새 버전을 올리던 게임 (새 게임이면 비어 있음)
  error: text().notNull(),
  createdAt: now(),
}, t => [index().on(t.createdAt)]);

// ---------- 돈 (지금은 꺼져 있음. BILLING_ENABLED=1 일 때만 쓴다) ----------
/** 크레딧 장부: 잔액 = delta 합. 충전은 +, 사용은 - */
export const creditLedger = pgTable('credit_ledger', {
  id: serial().primaryKey(),
  userId: text().notNull().references(() => users.id),
  delta: integer().notNull(),
  reason: text({ enum: ['purchase', 'signup_bonus', 'ai_create', 'ai_edit', 'ai_convert', 'refund', 'admin'] }).notNull(),
  ref: text(),
  createdAt: now(),
}, t => [index().on(t.userId)]);

export const payments = pgTable('payments', {
  id: text().primaryKey(),
  userId: text().notNull().references(() => users.id),
  provider: text({ enum: ['kakaopay'] }).notNull(),
  tid: text(),
  amount: integer().notNull(),
  credits: integer().notNull(),
  status: text({ enum: ['ready', 'approving', 'approved', 'canceled', 'failed'] }).notNull().default('ready'),
  createdAt: now(),
  approvedAt: timestamp({ withTimezone: true }),
});

// ---------- 만든 사람 보상 ----------
/**
 * 유효 플레이: 로그인한 다른 사람이 끝까지(nocent.end 또는 점수 제출) 한 판. (게임, 사람, 날짜) 하나에 한 줄 = 하루 1번.
 * 1줄 = 1 포인트. 사서 쓰는 credit_ledger 와 일부러 따로 둔다 (보상 포인트를 돈으로 바꾸는 구조가 되지 않게)
 */
export const validPlays = pgTable('valid_plays', {
  gameId: text().notNull(),           // 게임이 지워져도 이미 번 포인트는 남는다
  playerId: text().notNull(),
  day: date().notNull(),
  ownerId: text().notNull().references(() => users.id),
  createdAt: now(),
}, t => [primaryKey({ columns: [t.gameId, t.playerId, t.day] }), index().on(t.ownerId, t.createdAt), index().on(t.playerId, t.day)]);

/**
 * 정산 받을 곳. 한 사람 한 줄, 번호 하나에 한 사람 (부계정으로 여러 번 정산받지 못하게).
 * 국내는 카카오·네이버가 확인해 준 휴대폰 번호로 네이버페이 쿠폰을 보낸다. 해외 송금은 method 를 늘려서 같은 자리에
 */
export const payoutAccounts = pgTable('payout_accounts', {
  userId: text().primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  method: text({ enum: ['naver_pay_coupon'] }).notNull().default('naver_pay_coupon'),
  verifiedBy: text({ enum: ['naver', 'kakao', 'test'] }).notNull(),
  phone: text().notNull().unique(),   // +821012345678
  verifiedAt: now(),
});

/** 운영자가 보낸 정산 (네이버페이 쿠폰 등). 남은 포인트 = 유효 플레이 수 - 여기 credits 합 */
export const payouts = pgTable('payouts', {
  id: serial().primaryKey(),
  userId: text().notNull().references(() => users.id),
  credits: integer().notNull(),
  amountWon: integer().notNull(),
  // 보낸 번호. 연결을 끊고 다른 계정에 같은 번호를 붙여 또 받지 못하게 기록으로 남긴다
  phone: text(),
  note: text(),
  createdAt: now(),
}, t => [index().on(t.userId)]);

/** AI 로 만들기·고치기·서버 없애기 기록 */
export const aiJobs = pgTable('ai_jobs', {
  id: serial().primaryKey(),
  userId: text().notNull().references(() => users.id),
  gameId: text().references(() => games.id, { onDelete: 'set null' }),
  kind: text({ enum: ['create', 'edit', 'convert'] }).notNull(),
  prompt: text().notNull(),
  status: text({ enum: ['running', 'done', 'failed'] }).notNull().default('running'),
  versionId: text(),
  error: text(),
  tokensIn: integer().notNull().default(0),     // 하루 AI 예산 계산용 (ai/budget.ts)
  tokensOut: integer().notNull().default(0),
  createdAt: now(),
}, t => [index().on(t.userId, t.createdAt), index().on(t.gameId)]);

export type Game = typeof games.$inferSelect;
export type User = typeof users.$inferSelect;
