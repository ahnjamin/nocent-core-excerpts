// 방문 통계에서 사람과 AI·로봇을 나눈다. 브라우저 이름(User-Agent)은 나누는 데만 쓰고 저장하지 않는다
export type VisitKind = 'human' | 'ai' | 'bot';

// AI 회사의 수집기 (학습·검색·답변용으로 페이지를 읽어 간다)
const AI = /GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai|PerplexityBot|Perplexity-User|CCBot|Bytespider|Amazonbot|meta-externalagent|meta-externalfetcher|cohere-ai|Diffbot|YouBot|MistralAI-User|DuckAssistBot/i;
// 검색·광고·미리보기 로봇과 자동 브라우저 (구글·애드센스는 화면을 실제로 그려서 예전엔 사람으로 세어졌다)
const BOT = /Googlebot|Mediapartners-Google|AdsBot-Google|Google-InspectionTool|GoogleOther|Google-Read-Aloud|Storebot-Google|bingbot|BingPreview|Yeti|Daumoa|YandexBot|DuckDuckBot|Baiduspider|Applebot|facebookexternalhit|kakaotalk-scrap|Twitterbot|Slackbot|Discordbot|TelegramBot|WhatsApp|HeadlessChrome|Lighthouse|PageSpeed|bot[\/;)]|\bbot\b|spider|crawl/i;

export function classifyUA(ua: string | null | undefined): VisitKind {
  if (!ua) return 'bot';            // 이름이 없는 브라우저는 사람이 아니다
  if (AI.test(ua)) return 'ai';
  if (BOT.test(ua)) return 'bot';
  return 'human';
}
