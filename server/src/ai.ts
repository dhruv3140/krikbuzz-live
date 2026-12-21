import { config } from './config.js';
import { isGrounded } from './domain.js';
import type { BallEvent, MatchFacts } from './matchService.js';

const BLOCKLIST: RegExp[] = [
  /\b(idiot|stupid|dumb|moron|fool|bastard|asshole|arsehole|fuck|fucking|shit|bitch|slut|whore)\b/i,
  /\b(chutiya|madarchod|bhosdi|bhosdike|gandu|harami|kutta|kutte|saala|saali|randi)\b/i,
  /\b(kill|murder|rape|stab)\b/i,
  /https?:\/\/|www\./i,
];

export function quickBlock(text: string): boolean {
  return BLOCKLIST.some((pattern) => pattern.test(text));
}

function clean(text: string): string {
  return text.replace(/^["'\s]+|["'\s]+$/g, '').replace(/\s+/g, ' ').trim();
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function groq(system: string, user: string, model: string, maxTokens: number): Promise<string | null> {
  if (!config.llm.groqApiKey) return null;
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.llm.groqApiKey}`,
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0.6,
      // gpt-oss models spend tokens on reasoning first; low effort keeps them fast on a 3s ball clock.
      ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!response.ok) throw new Error(`groq ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const text = json.choices?.[0]?.message?.content;
  return text ? clean(text) : null;
}

async function gemini(system: string, user: string, model: string, maxTokens: number): Promise<string | null> {
  if (!config.llm.geminiApiKey) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-2.0-flash'}:generateContent?key=${config.llm.geminiApiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.6 },
    }),
  });
  if (!response.ok) throw new Error(`gemini ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const json = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = json.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('');
  return text ? clean(text) : null;
}

export function llmConfigured(): boolean {
  return config.llm.provider === 'groq'
    ? Boolean(config.llm.groqApiKey)
    : config.llm.provider === 'gemini'
      ? Boolean(config.llm.geminiApiKey)
      : false;
}

export async function llmText(
  system: string,
  user: string,
  options: { model: string; maxTokens: number; timeoutMs?: number },
): Promise<string | null> {
  if (!llmConfigured()) return null;
  const timeout = options.timeoutMs ?? config.llm.timeoutMs;
  const call = config.llm.provider === 'gemini'
    ? gemini(system, user, options.model, options.maxTokens)
    : groq(system, user, options.model, options.maxTokens);
  try {
    return await withTimeout(call, timeout);
  } catch (err) {
    console.error('[ai] provider error', (err as Error).message);
    return null;
  }
}

const COMMENTARY_SYSTEM =
  'You are a cricket commentator on a live text feed. Write exactly one sentence, at most 18 words. ' +
  'Use only the numbers in the facts you are given. No emojis, no hashtags, no quotes. ' +
  'The batter faces the bowler: the batter scores the runs, the bowler delivers the ball. Never swap them.';

export function templateCommentary(ball: BallEvent): string {
  if (ball.wicket) {
    return `Wicket! ${ball.batter} ${ball.wicketType ?? 'dismissed'} to ${ball.bowler}, ${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs}.`;
  }
  if (ball.extraType) {
    return `${ball.bowler} sends down a ${ball.extraType} to ${ball.batter}, ${ball.runs} added, ${ball.score.runs}/${ball.score.wickets}.`;
  }
  if (ball.batRuns === 6) return `Six! ${ball.batter} launches ${ball.bowler} over the ropes, ${ball.score.runs}/${ball.score.wickets}.`;
  if (ball.batRuns === 4) return `Four! ${ball.batter} finds the gap off ${ball.bowler}, ${ball.score.runs}/${ball.score.wickets}.`;
  if (ball.batRuns === 0) return `Dot ball, ${ball.bowler} keeps ${ball.batter} quiet, ${ball.score.overs} overs gone.`;
  return `${ball.batter} takes ${ball.batRuns} off ${ball.bowler}, ${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs}.`;
}

export async function generateCommentary(ball: BallEvent): Promise<string> {
  const facts =
    `Ball ${ball.over}.${ball.ballInOver}, innings ${ball.inningsOf}. ` +
    `Batter: ${ball.batter}. Bowler: ${ball.bowler}. ` +
    `Runs: ${ball.runs} (${ball.batRuns} off the bat${ball.extras ? `, ${ball.extras} ${ball.extraType}` : ''}). ` +
    `${ball.wicket ? `Wicket, ${ball.wicketType}.` : 'No wicket.'} ` +
    `Score ${ball.score.runs}/${ball.score.wickets} after ${ball.score.overs} overs.`;
  const llm = await llmText(COMMENTARY_SYSTEM, facts, {
    model: config.llm.commentaryModel,
    maxTokens: 300,
    timeoutMs: 3000,
  });
  if (llm && llm.length <= 160 && isGrounded(llm, facts)) return llm;
  return templateCommentary(ball);
}

const MODERATION_SYSTEM =
  'You moderate a cricket fan chat. Reply with exactly one word: ABUSE if the message is hateful, harassing, ' +
  'threatening, sexually explicit, spam or a slur; otherwise OK. No other output.';

export async function moderateMessage(text: string): Promise<{ blocked: boolean; reason?: string }> {
  if (quickBlock(text)) return { blocked: true, reason: 'abusive or spam content' };
  const verdict = await llmText(MODERATION_SYSTEM, text, {
    model: config.llm.moderationModel,
    maxTokens: 60,
    timeoutMs: 2500,
  });
  if (verdict && /\bABUSE\b/i.test(verdict)) return { blocked: true, reason: 'abusive or spam content' };
  return { blocked: false };
}

export function ruleAnswer(question: string, facts: MatchFacts): string | null {
  const q = question.toLowerCase();
  const { state, card, leaderboard } = facts;

  if (/top scorer|highest scorer|most runs|leading scorer|best batter|who scored/.test(q)) {
    if (!facts.topScorer || facts.topScorer.runs === 0) return 'No batter has scored yet in this innings.';
    const scorer = facts.topScorer;
    return `${scorer.name} is the top scorer with ${scorer.runs} runs off ${scorer.balls} balls (${scorer.fours} fours, ${scorer.sixes} sixes).`;
  }
  if (/score|scorecard|how many runs|current score/.test(q)) {
    return `${state.battingTeam} are ${state.runs}/${state.wickets} after ${state.overs} overs, run rate ${state.runRate}.`;
  }
  if (/wicket|how many out|who is out/.test(q)) {
    return `${state.wickets} wicket${state.wickets === 1 ? '' : 's'} have fallen, ${state.battingTeam} ${state.runs}/${state.wickets} after ${state.overs} overs.`;
  }
  if (/run rate|required rate|economy/.test(q)) {
    return `${state.battingTeam}'s run rate is ${state.runRate} after ${state.overs} overs.`;
  }
  if (/target|chase|to win|who is winning/.test(q)) {
    if (state.target === null) return `No target yet, this is the first innings and ${state.battingTeam} are ${state.runs}/${state.wickets}.`;
    const need = state.target - state.runs;
    return `${state.battingTeam} need ${need} more run${need === 1 ? '' : 's'} to reach the target of ${state.target}.`;
  }
  if (/leaderboard|who is leading|top of the table|most points|points/.test(q)) {
    if (!leaderboard.length) return 'Nobody has scored prediction points yet.';
    const top = leaderboard[0];
    return `${top.name} leads the prediction leaderboard with ${top.points} points from ${top.predictions} prediction${top.predictions === 1 ? '' : 's'}.`;
  }
  if (/predict|next over|bucket/.test(q)) {
    if (state.openOver === null) return 'Predictions are closed for this innings.';
    return `Predictions are open for over ${state.openOver}: pick 0-5, 6-10 or 11+ runs.`;
  }
  if (/last ball|recent|what happened|last over/.test(q)) {
    const recent = card.recent.slice(-3);
    if (!recent.length) return 'No balls have been bowled in this innings yet.';
    return recent
      .map((ball) => `Over ${ball.over}.${ball.ballInOver}: ${ball.bowler} to ${ball.batter}, ${ball.runs} run${ball.runs === 1 ? '' : 's'}${ball.wicket ? ' and a wicket' : ''}.`)
      .join(' ');
  }
  if (/bowler|bowling/.test(q)) {
    if (!facts.topBowler) return 'No bowling figures yet in this innings.';
    const bowler = facts.topBowler;
    return `${bowler.name} has ${bowler.wickets} wicket${bowler.wickets === 1 ? '' : 's'} for ${bowler.runs} runs in ${bowler.overs} overs.`;
  }
  if (/who is batting|batsman|at the crease/.test(q)) {
    const playing = card.batters.slice(0, 2);
    if (!playing.length) return 'No batter has faced a ball yet.';
    return `${playing.map((batter) => `${batter.name} ${batter.runs} off ${batter.balls}`).join(', ')}.`;
  }
  if (/innings|how many overs/.test(q)) {
    return `This is innings ${state.inningsOf} of 2, ${state.battingTeam} ${state.runs}/${state.wickets} after ${state.overs} of ${state.oversLimit} overs.`;
  }
  return null;
}

const ASK_SYSTEM =
  'You answer questions about one live cricket match for fans. Use ONLY the facts provided. ' +
  'Never invent a number, a player or an event that is not in the facts. ' +
  "If the facts cannot answer the question, reply exactly: I can only answer from this match's data, and that isn't in it. " +
  'Answer in at most two sentences, no markdown.';

export const REFUSAL = "I can only answer from this match's data, and that isn't in it.";

export async function answerQuestion(
  question: string,
  facts: MatchFacts,
): Promise<{ answer: string; source: 'llm' | 'rules' }> {
  const llm = await llmText(ASK_SYSTEM, `${facts.text}\n\nQUESTION: ${question}`, {
    model: config.llm.askModel,
    maxTokens: 500,
    timeoutMs: 5000,
  });
  if (llm && !llm.toLowerCase().startsWith('i can only answer') && isGrounded(llm, facts.text)) {
    return { answer: llm, source: 'llm' };
  }
  const ruled = ruleAnswer(question, facts);
  if (ruled) return { answer: ruled, source: 'rules' };
  return { answer: REFUSAL, source: 'rules' };
}
