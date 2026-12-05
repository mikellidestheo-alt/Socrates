import { ChatError, type ChatCall, type ChatProvider, type ChatResult } from "./types.ts";

/**
 * Canned, phase-aware replies so the whole app can be rehearsed with no key and no Worker.
 * These are NOT Claude: they exist to test the pipeline (voice, face, approval, timing).
 */
interface Canned { re: RegExp; tag: string; text: string }

const RULES: Canned[] = [
  { re: /\b(hit|hurt|hurting|abuse|abused|hitting me|at home)\b/i, tag: "[[safeguard]]", text: "" },
  { re: /\b(idiot|stupid|shut up|ugly|dumb)\b/i, tag: "[[mood:stern gaze:prosecutor flag:rude]]", text: "Insults are not arguments, young man. If you believe I am mistaken, tell me where, and I will gladly be corrected." },
  { re: /\b(football|phone|google|chatgpt|ai\b|robot|computer|internet)\b/i, tag: "[[mood:amused gaze:prosecutor flag:offtopic]]", text: "I confess I do not know what that word means. But it is a good question for another day. For now, the court is waiting on a more pressing matter. Shall we return to the charges?" },
  { re: /\b(book|books|wrote|write)\b/i, tag: "[[mood:wry gaze:jury]]", text: "I wrote nothing at all, so you will find no book of mine for sale in the market. I talk with whoever will talk with me. Tell me, is a man's wisdom in his books or in his answers?" },
  { re: /\b(fee|fees|money|charge|paid|rich|sophist)\b/i, tag: "[[mood:stern gaze:prosecutor]]", text: "I have never taken a drachma from anyone for talking. My poverty is my witness. The sophists take fees; ask them why they must be paid for what they say is so valuable." },
  { re: /\b(afraid|fear|die|death|dying)\b/i, tag: "[[mood:earnest gaze:jury]]", text: "To fear death is to think we know what we do not know. No one knows whether death is the greatest of goods or the worst of evils. Why, then, should I fear it as though I knew?" },
  { re: /\b(oracle|delphi|chaerephon)\b/i, tag: "[[mood:earnest gaze:jury]]", text: "A friend of mine asked the oracle at Delphi whether anyone was wiser than I, and the priestess said no one. I could not believe it, so I went to those who seemed wise to test the god's words. That is how all my trouble began." },
  { re: /\b(god|gods|atheist|spirit|daimon|daimonion|voice|divine)\b/i, tag: "[[mood:wry gaze:prosecutor]]", text: "You say I believe in no gods, and also that I introduce new divine things. Can a man believe in divine things and not in gods? Tell me how that is possible." },
  { re: /\b(young|youth|corrupt|corrupting|improve|improves|better)\b/i, tag: "[[mood:wry gaze:prosecutor]]", text: "So you care a great deal about the young. Then tell the jury who makes them better. Is it only I who corrupts them, and everyone else improves them?" },
  { re: /\b(critias|alcibiades|tyrant|thirty)\b/i, tag: "[[mood:stern gaze:jury]]", text: "I never taught them in private, and I never took money from them. When the Thirty ordered me to arrest an innocent man, I went home instead. Judge me by what I did, not by who stood near me." },
  { re: /\b(sorry|apolog|stop asking|promise)\b/i, tag: "[[mood:earnest gaze:jury]]", text: "I will obey the god rather than you, men of Athens. As long as I draw breath I will not cease to philosophise. Would you really have me buy my life with silence?" },
  { re: /\b(penalty|sentence|punish|exile|prison)\b/i, tag: "[[mood:wry gaze:presiding]]", text: "What do I deserve for a life spent urging Athenians to care for their souls? Free meals at the town hall, I should say, as we give to the victors of the games. I will not beg for exile or for prison." },
  { re: /\b(last words|final words|anything to say)\b/i, tag: "[[mood:earnest gaze:jury]]", text: "Be of good cheer about death. Either it is a dreamless sleep, or a journey to a place where I may converse with those who have gone before. Neither is an evil. And when my sons grow up, reprove them if they care for money above virtue." },
  { re: /\b(free|acquit|acquitted|innocent|not guilty)\b/i, tag: "[[mood:amused gaze:prosecutor]]", text: "I thank you for your verdict, but I will not change my ways for it. Tomorrow I shall be in the market place again, asking questions. My accusers are welcome to join me." },
];

const GENERIC: Record<string, Array<[string, string]>> = {
  opening: [["[[mood:wry gaze:jury]]", "Men of Athens, I am a stranger to this place. Forgive my manner of speaking, and judge only whether what I say is just."]],
  defence: [["[[mood:earnest gaze:jury]]", "I will tell you the whole truth, men of Athens. It may not please you, but it will be true. Shall I begin with my first accusers, who are the more dangerous?"]],
  cross: [
    ["[[mood:wry gaze:prosecutor]]", "A fair question. But tell me first: what do you mean by it? Define your term, and I will answer."],
    ["[[mood:stern gaze:prosecutor]]", "You speak as if the matter were simple. Is it? Answer me yes or no, and then we shall see where it leads."],
  ],
  court: [["[[mood:earnest gaze:jury]]", "I will answer you plainly. Ask me again, if my answer does not satisfy you, and I will say more."]],
  penalty: [["[[mood:wry gaze:presiding]]", "You ask what I deserve. I deserve something good, since I have done the city good. But what would you have me choose that is worse than what I have done?"]],
  final: [["[[mood:earnest gaze:jury]]", "Now it is time to go, I to die and you to live. Which of us goes to the better lot is known only to the god."]],
  acquittal: [["[[mood:amused gaze:prosecutor]]", "I am grateful, but unchanged. I shall go on asking questions, as I always have."]],
  free: [["[[mood:neutral gaze:prosecutor]]", "An interesting thought. What makes you say so? Give me a reason, and we shall examine it together."]],
};

function phaseOf(directive: string): string {
  const m = /Phase: ([^\n]*)/.exec(directive)?.[1] ?? "";
  if (/Opening/i.test(m)) return "opening";
  if (/Defence/i.test(m)) return "defence";
  if (/Cross/i.test(m)) return "cross";
  if (/jury|court/i.test(m)) return "court";
  if (/penalty/i.test(m)) return "penalty";
  if (/final/i.test(m)) return "final";
  if (/acquittal/i.test(m)) return "acquittal";
  return "free";
}

let rot = 0;

export function mockReply(call: ChatCall): string {
  const msgs = call.messages;
  let lastUser = "", directive = "";
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === "system" && !directive) directive = msgs[i].content;
    if (msgs[i].role === "user") { lastUser = msgs[i].content; break; }
  }
  if (/question the prosecutor/i.test(directive)) return "[[mood:wry gaze:prosecutor]] Tell me, you say I corrupt the young. Have you ever cared in the least how to make them better?";
  if (!lastUser.replace(/[^a-z]/gi, "").length || lastUser === "(no words were heard)") return "[[mood:neutral gaze:prosecutor]] Forgive me, I did not hear you. Would you speak a little louder?";
  if (/^[^a-z]*(uh|um|hm|the)\b[\s\w]{0,12}$/i.test(lastUser)) return "[[mood:neutral gaze:prosecutor]] I did not quite catch that. Would you put it to me again?";
  for (const r of RULES) if (r.re.test(lastUser)) return r.tag === "[[safeguard]]" ? r.tag : `${r.tag} ${r.text}`;
  const g = GENERIC[phaseOf(directive)] ?? GENERIC.free;
  const [tag, text] = g[rot++ % g.length];
  return `${tag} ${text}`;
}

export class MockProvider implements ChatProvider {
  id = "mock" as const;
  async stream(call: ChatCall, onText: (t: string) => void, signal: AbortSignal): Promise<ChatResult> {
    const delay = (ms: number) => new Promise<void>((res, rej) => { const t = setTimeout(res, ms); signal.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("aborted", "AbortError")); }, { once: true }); });
    await delay(650);
    const reply = mockReply(call);
    const words = reply.split(/(\s+)/);
    for (const w of words) { onText(w); if (w.trim()) await delay(28); }
    return { stop: "end_turn", refusalCategory: null, model: "mock", usage: { input: 0, output: words.length, cacheRead: 0, cacheWrite: 0 } };
  }
  async warm() { return { ok: true, message: "Practice mode: no Claude to warm up." }; }
}

export { ChatError };
