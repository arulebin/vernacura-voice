// A short spoken intake screening for the children's speech-delay pack, asked once in the
// first-run setup (Onboarding.jsx → Intake.jsx). Ported from the team's Android intake
// (version vernacura-intake-2026-11-06, see the clinician review sheet): only the child
// items and the general red flags. It is a screening, not a diagnosis: it picks a starting
// point in the practice content and says when a doctor or a hearing test should come first.
//
// Everything here is pure data plus pure functions, safe to import in Node:
//   QUESTIONS     the questions, in order: Tamil (spoken, everyday) and English, the
//                 answer options, when each is asked, and how a spoken yes/no maps to an answer
//   FLAG_RULES    red flags, as data: { flag, any: [{ q, in, minAge? }] }
//   LEVEL_RULES   the start level (1 sounds, 2 words, 3 short sentences), as data
//   STARTS        the app's starting points (a category and level from words.js)
//   routeIntake(answers) → { flags, level: { category, level }, start, message, advice }
//   getIntake() / saveIntake() read and write localStorage 'vernacura.intake'
//
// `answers` holds one value per question id, plus `ageYears` (a number) when the child's age
// is known from the name step (the age question is then not asked). Tamil lines marked
// `// check` need a native speaker's review.

import { PHRASES } from './phrases.js';

export const INTAKE_VERSION = 1;
export const INTAKE_KEY = 'vernacura.intake';
/** The source questionnaire this is ported from. */
export const INTAKE_SOURCE = 'vernacura-intake-2026-11-06';

const opt = (value, ta, en) => ({ value, ta, en });
// The question as spoken: its phrase id and text (one source, phrases.js, which the MP3s come from).
const spoken = (phrase) => ({ phrase, ta: PHRASES[phrase].ta, en: PHRASES[phrase].en });
const UNSURE = opt('unsure', 'தெரியல', 'Not sure');

/**
 * askWhen: { ageUnknown: true } asks only when no age is known; { maxAge: n } asks only when
 * the child may be n or younger (or the age is unknown). voice: how a spoken yes / no maps to
 * an answer value (questions without it take taps only).
 */
export const QUESTIONS = [
  {
    id: 'c_age',
    ...spoken('intake_age'),
    askWhen: { ageUnknown: true },
    options: [
      opt('2', '2 வயசு, இல்லன்னா அதுக்கும் கம்மி', '2 or younger'), // check
      opt('3to4', '3 இல்லன்னா 4 வயசு', '3 or 4 years'),
      opt('5to7', '5 ல இருந்து 7 வயசு', '5 to 7 years'),
      opt('8plus', '8 வயசுக்கு மேல', '8 or older'),
    ],
  },
  {
    id: 'c_first_words',
    ...spoken('intake_first_words'),
    options: [
      opt('by18m', 'ஒன்றரை வயசுக்கு முன்னாடி', 'Before 1½ years'),
      opt('18to24m', 'ஒன்றரைக்கும் ரெண்டு வயசுக்கும் நடுவுல', 'Between 1½ and 2 years'), // check
      opt('after2y', 'ரெண்டு வயசுக்கு அப்புறம்', 'After 2 years'),
      opt('notyet', 'இன்னும் இல்ல', 'Not yet'),
      UNSURE,
    ],
  },
  {
    id: 'c_phrases',
    ...spoken('intake_phrases'),
    // As in the source: asked up to age 5 (open question 2 on the review sheet).
    askWhen: { maxAge: 5 },
    voice: { yes: 'often', no: 'notyet' },
    options: [
      opt('often', 'ஆமா, அடிக்கடி', 'Yes, often'),
      opt('sometimes', 'சில நேரம்', 'Sometimes'),
      opt('notyet', 'இன்னும் இல்ல', 'Not yet'),
      UNSURE,
    ],
  },
  {
    id: 'c_understand',
    ...spoken('intake_understand'),
    voice: { yes: 'yes', no: 'no' },
    options: [
      opt('yes', 'ஆமா', 'Yes'),
      opt('sometimes', 'சில நேரம்', 'Sometimes'),
      opt('no', 'இல்ல', 'No'),
      UNSURE,
    ],
  },
  {
    // One question for the source's two ICS-style items (family, strangers), to keep the
    // screening short. Each option stands for a family / stranger pair from the source.
    id: 'c_who',
    ...spoken('intake_who'),
    options: [
      opt('everyone', 'எல்லாருக்கும், தெரியாதவங்களுக்கும் கூட', "Everyone, even people who don't know them"),
      opt('family', 'வீட்டுல புரியும், வெளியாளுக்கு பாதி தான்', 'Family does; others understand about half'), // check
      opt('family_only', 'வீட்டுல மட்டும் தான் புரியும்', 'Only family understands'),
      opt('few', 'வீட்டுலயும் கொஞ்சம் தான் புரியும்', 'Even family understands only a little'),
      UNSURE,
    ],
  },
  {
    // Responds to name and to sounds (CDC, LEST), plus any hearing worry: "not sure, or we
    // worry about hearing" counts as a hearing concern (the safer reading).
    id: 'c_hearing',
    ...spoken('intake_hearing'),
    voice: { yes: 'yes', no: 'no' },
    options: [
      opt('yes', 'ஆமா, பெரும்பாலும்', 'Yes, usually'),
      opt('sometimes', 'சில நேரம் மட்டும்', 'Only sometimes'),
      opt('no', 'அரிதா தான், இல்லன்னா இல்லவே இல்ல', 'Rarely or never'), // check
      opt('worry', 'தெரியல, காது பத்தி கவலையா இருக்கு', "Not sure, or we're worried about hearing"), // check
    ],
  },
  {
    id: 'c_lost',
    ...spoken('intake_lost'),
    voice: { yes: 'yes', no: 'no' },
    options: [opt('no', 'இல்ல', 'No'), opt('yes', 'ஆமா', 'Yes'), UNSURE],
  },
];

export const questionById = (id) => QUESTIONS.find((q) => q.id === id);

// ---------- age ----------

const BANDS = { 2: [0, 2], '3to4': [3, 4], '5to7': [5, 7], '8plus': [8, 18] };

/** Age band for a whole number of years from the name step (where 7 means "7 or older"). */
export function ageBandOf(years) {
  const n = Number(years);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n <= 2) return '2';
  if (n <= 4) return '3to4';
  if (n <= 7) return '5to7';
  return '8plus';
}

/** { min, max } years, or null when the age is unknown. */
export function ageRange(answers = {}) {
  const n = Number(answers.ageYears);
  if (answers.ageYears != null && Number.isFinite(n) && n > 0) {
    return { min: n, max: n >= 7 ? 18 : n }; // the name step's 7 is "7+"
  }
  const band = BANDS[answers.c_age];
  return band ? { min: band[0], max: band[1] } : null;
}

/**
 * Could the child be at least `n` years old? An unknown age, or a band that reaches `n`,
 * counts as yes: an age cut-off on a red flag then refers rather than reassures (safer).
 */
export function mayBeAtLeast(answers, n) {
  const r = ageRange(answers);
  return !r || r.max >= n;
}

function asked(q, answers) {
  const w = q.askWhen;
  if (!w) return true;
  if (w.ageUnknown) return answers.ageYears == null || ageRange({ ageYears: answers.ageYears }) == null;
  if (w.maxAge != null) {
    const r = ageRange(answers);
    return !r || r.min <= w.maxAge;
  }
  return true;
}

/** The questions to ask, in order, given the answers so far (5 to 7 of them). */
export function visibleQuestions(answers = {}) {
  return QUESTIONS.filter((q) => asked(q, answers));
}

/** Drops answers to questions that are no longer asked (e.g. after the age changed). */
export function pruneAnswers(answers = {}) {
  const out = {};
  if (answers.ageYears != null) out.ageYears = answers.ageYears;
  for (const q of visibleQuestions(answers)) {
    if (answers[q.id] != null) out[q.id] = answers[q.id];
  }
  return out;
}

/** The answer a spoken yes / no gives for a question, or null. */
export function answerFromCommand(q, command) {
  return (q && q.voice && q.voice[command]) || null;
}

// ---------- routing rules ----------

/**
 * Red flags. Every condition in `any` is { q, in, minAge? }; the flag is raised when one
 * matches. Order matters for the message: the first raised flag in this list speaks.
 *   urgent   lost words or skills (CDC "lost skills, act early"): see a doctor soon
 *   doctor   the other red flags: speech later than expected (the source's see_slp), not
 *            following simple instructions, or not sure about lost skills
 *   hearing  not turning to name or sounds, or a hearing worry: get a hearing test
 */
export const FLAG_RULES = [
  { flag: 'urgent', any: [{ q: 'c_lost', in: ['yes'] }] },
  {
    flag: 'doctor',
    any: [
      // Ambiguous in the source (it only flags "yes"); a parent who is not sure whether the
      // child lost words should still have it checked.
      { q: 'c_lost', in: ['unsure'] },
      { q: 'c_first_words', in: ['notyet'], minAge: 2 },
      { q: 'c_phrases', in: ['notyet'], minAge: 3 },
      // "Only family understands": strangers understand a little or hardly any (source, age 4+).
      { q: 'c_who', in: ['family_only'], minAge: 4 },
      // Family understands only a little: the source's see_slp at any age.
      { q: 'c_who', in: ['few'] },
      // Not in the source's red flags (it only shapes the focus there); not following a simple
      // instruction without pointing by age 2 is a CDC "act early" sign, so it refers too.
      { q: 'c_understand', in: ['no'], minAge: 2 },
    ],
  },
  {
    flag: 'hearing',
    // The source refers on "sometimes" and "rarely or never" (open question 1); "worry"
    // covers not sure and any hearing concern.
    any: [{ q: 'c_hearing', in: ['sometimes', 'no', 'worry'] }],
  },
];

/** Flags that put the "please see a doctor first" screen before the suggestion. */
export const DOCTOR_FLAGS = ['urgent', 'doctor'];

/**
 * Start level, first match wins, else 3. As in the source (child pack):
 *   1 (sounds and single words): no first words yet, no two-word phrases yet, or even the
 *     family understands only a little
 *   2 (words): two-word phrases only sometimes, or strangers understand about half or less
 */
export const LEVEL_RULES = [
  {
    level: 1,
    any: [
      { q: 'c_first_words', in: ['notyet'] },
      { q: 'c_phrases', in: ['notyet'] },
      { q: 'c_who', in: ['few'] },
    ],
  },
  {
    level: 2,
    any: [
      { q: 'c_phrases', in: ['sometimes'] },
      { q: 'c_who', in: ['family', 'family_only'] },
      // Not in the source's level rule: a child who does not follow a simple instruction
      // starts with words rather than sentences (the easier, safer start).
      { q: 'c_understand', in: ['no'] },
    ],
  },
];

/** The app's practice starting points (CATEGORIES and LEVELS in words.js). */
export const STARTS = {
  sounds1: { category: 'sounds', level: 1, ta: 'முதல் ஒலிகள்', en: 'early sounds' },
  words1: { category: 'words', level: 1, ta: 'முதல் வார்த்தைகள்', en: 'first words' },
  words2: { category: 'words', level: 2, ta: 'கொஞ்சம் கஷ்டமான வார்த்தைகள்', en: 'harder words' }, // check
  sentences1: { category: 'sentences', level: 1, ta: 'சின்ன வாக்கியங்கள்', en: 'little sentences' },
};

/**
 * Level 3 ("short sentences") goes to little sentences when the child already joins words
 * (or is past the age the two-word question is asked); when the parent is not sure, it goes
 * to harder single words first (the gentler of the two).
 */
function startFor(level, answers) {
  if (level === 1) return 'sounds1';
  if (level === 2) return 'words1';
  const p = answers.c_phrases;
  if (p === 'often' || p == null) return 'sentences1';
  return 'words2';
}

function matches(cond, answers) {
  if (!cond.in.includes(answers[cond.q])) return false;
  return cond.minAge == null || mayBeAtLeast(answers, cond.minAge);
}

// ---------- what the parent is told ----------

export const ADVICE = {
  urgent: {
    ta: 'முன்னாடி சொன்ன வார்த்தைகள குழந்தை நிறுத்திடுச்சுன்னா, அத எப்பவுமே டாக்டர் பாக்கணும். சீக்கிரமா ஒரு குழந்தை டாக்டர்கிட்ட காட்டுங்க.', // check
    en: 'When a child stops saying words or doing things they used to do, a doctor should always check. Please see a child doctor (paediatrician) soon.',
  },
  doctor: {
    ta: 'குழந்தையோட வயசுக்கு பேச்சு கொஞ்சம் லேட்டா வருது போல. நேர்ல ஒரு டாக்டர், இல்லன்னா பேச்சு தெரபிஸ்ட்கிட்ட காட்டுங்க. வீட்டு பயிற்சியும் கூடவே உதவும்.', // check
    en: 'Speech may be coming later than expected for this age. Please see a doctor or a speech therapist in person. Practice at home helps alongside.',
  },
  hearing: {
    ta: 'குழந்தை எல்லா நேரமும் சத்தத்துக்கு திரும்பி பாக்கல. ஒரு காது பரிசோதனை பண்ணுங்க; கேக்குறது பேச்சுக்கு ரொம்ப முக்கியம்.', // check
    en: "Your child doesn't always turn to sounds. Please get a hearing test: hearing matters a lot for speech.",
  },
};

const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

/** "Suggested start: early sounds", in both languages, for a start id. */
export function startLine(start) {
  const s = STARTS[start] || STARTS.words1;
  return {
    ta: fill('ஆரம்பிக்க நல்லது: {x}', { x: s.ta }), // check
    en: fill('Suggested start: {x}', { x: s.en }),
  };
}

/**
 * The route for a set of answers. Rules decide; nothing here is a diagnosis.
 *   flags    raised red flags, in FLAG_RULES order: 'urgent', 'doctor', 'hearing'
 *   level    the suggested starting point: { category, level } (words.js)
 *   start    its id in STARTS ('sounds1' | 'words1' | 'words2' | 'sentences1')
 *   stage    the source's start level, 1 to 3
 *   message  { ta, en }: the doctor advice, else the hearing advice, else the suggested start
 *   advice   [{ flag, ta, en }] for every raised flag
 *   doctorFirst  true when the "please see a doctor first" screen comes before practice
 */
export function routeIntake(raw = {}) {
  const answers = pruneAnswers(raw || {});
  const flags = FLAG_RULES.filter((r) => r.any.some((c) => matches(c, answers))).map((r) => r.flag);
  const stage = LEVEL_RULES.find((r) => r.any.some((c) => matches(c, answers)))?.level ?? 3;
  const start = startFor(stage, answers);
  const { category, level } = STARTS[start];
  const advice = flags.map((flag) => ({ flag, ...ADVICE[flag] }));
  return {
    flags,
    level: { category, level },
    start,
    stage,
    message: advice.length ? { ta: advice[0].ta, en: advice[0].en } : startLine(start),
    advice,
    doctorFirst: flags.some((f) => DOCTOR_FLAGS.includes(f)),
  };
}

// ---------- stored result ----------

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null; // storage blocked
  }
}

/** Saves { answers, route, at, version } to localStorage 'vernacura.intake'; returns it. */
export function saveIntake(answers, storage = defaultStorage(), now = new Date()) {
  const clean = pruneAnswers(answers);
  const record = { answers: clean, route: routeIntake(clean), at: now.toISOString(), version: INTAKE_VERSION };
  try {
    storage?.setItem(INTAKE_KEY, JSON.stringify(record));
  } catch {
    /* storage full or blocked: the result still shows on screen */
  }
  return record;
}

/**
 * The stored intake { answers, route, at, version } or null. The route is worked out again
 * from the answers, so a stored record always matches today's rules.
 */
export function getIntake(storage = defaultStorage()) {
  let rec;
  try {
    rec = JSON.parse(storage?.getItem(INTAKE_KEY) || 'null');
  } catch {
    return null;
  }
  if (!rec || rec.version !== INTAKE_VERSION || !rec.answers || typeof rec.answers !== 'object') return null;
  if (!rec.at || Number.isNaN(Date.parse(rec.at))) return null;
  return { answers: rec.answers, route: routeIntake(rec.answers), at: rec.at, version: rec.version };
}

export function clearIntake(storage = defaultStorage()) {
  try {
    storage?.removeItem(INTAKE_KEY);
  } catch {
    /* ignore */
  }
}

// ---------- on-screen text of the intake screens ----------
// Same shape as ui-text.js ({ ta, en }); rendered with Pair. Spoken lines are in phrases.js.

export const INTAKE_UI = {
  title: { ta: 'குழந்தையப் பத்தி கொஞ்சம்', en: 'A little about your child' }, // check
  intro: {
    ta: 'அஞ்சு ஆறு சின்ன கேள்வி தான், ரெண்டு நிமிஷம் ஆகும். எங்க இருந்து ஆரம்பிக்கலாம்னு பாக்க உதவும்.', // check
    en: 'Five or six short questions, about two minutes. They help choose where to start.',
  },
  notDiagnosis: {
    ta: 'இது ஒரு சின்ன சோதனை தான், நோய் கண்டுபிடிப்பு இல்ல. டாக்டரோ பேச்சு தெரபிஸ்டோ தான் உறுதியா சொல்ல முடியும்.', // check
    en: 'This is a screening, not a diagnosis. Only a doctor or speech therapist can diagnose.',
  },
  begin: { ta: 'கேள்விகள ஆரம்பிக்கலாம்', en: 'Start the questions' },
  skipQuestions: { ta: 'கேள்விகள் இப்போ வேண்டாம்', en: 'Skip the questions' }, // check
  question: { ta: 'கேள்வி {n}/{total}', en: 'Question {n} of {total}' },
  sayYesNo: { ta: '"ஆமா" இல்லன்னா "இல்ல"ன்னு சொல்லுங்க, இல்லன்னா தொடுங்க.', en: 'Say "yes" or "no", or tap an answer.' },
  doctorTitle: { ta: 'முதல்ல டாக்டர்கிட்ட காட்டுங்க', en: 'Please see a doctor first' },
  hearingTitle: { ta: 'காது பரிசோதனை பண்ணுங்க', en: 'Get a hearing test' },
  doneTitle: { ta: 'நன்றி!', en: 'Thank you!' },
  stillPractise: {
    ta: 'டாக்டர பாக்குற வரைக்கும் இங்க பயிற்சி பண்ணலாம்.', // check
    en: 'You can still practise here while you wait to see the doctor.',
  },
  alsoCheck: { ta: 'இதையும் பாருங்க', en: 'Please also check' },
  continue: { ta: 'சரி, அடுத்தது', en: 'Okay, continue' },
  practiseAnyway: { ta: 'புரிஞ்சுது, அடுத்தது', en: 'I understand, continue' }, // check
  seeDoctorLine: { ta: 'டாக்டர்கிட்ட காட்டுங்க', en: 'see a doctor' },
  hearingLine: { ta: 'காது பரிசோதனை', en: 'hearing test' },
};

/** Plain text of an INTAKE_UI entry in one language, with {name} placeholders filled. */
export function it(k, lang = 'ta', vars = {}) {
  const e = INTAKE_UI[k];
  if (!e) return k;
  return fill(lang === 'en' ? e.en : e.ta, vars);
}

/**
 * The one-line summary for the last setup screen, e.g. "Suggested start: early sounds ·
 * see a doctor", from a stored intake (getIntake()) or a route. null without one.
 */
export function intakeSummary(record) {
  const route = record?.route || record;
  if (!route || !route.start) return null;
  const line = startLine(route.start);
  const extra = [];
  if (route.doctorFirst) extra.push(INTAKE_UI.seeDoctorLine);
  if (route.flags?.includes('hearing')) extra.push(INTAKE_UI.hearingLine);
  return {
    ta: [line.ta, ...extra.map((e) => e.ta)].join(' · '),
    en: [line.en, ...extra.map((e) => e.en)].join(' · '),
  };
}
