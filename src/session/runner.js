// The practice session state machine: plain async JS, no React, no browser APIs.
// Every side effect (speaking, playing, recording, scoring, listening) comes in
// through `deps`, so the whole flow runs under node:test with mocks.
// The rules implemented here are SPEC.md "Rules for feedback".

import { band as scoreBand } from '../audio/score.js';

export const RULES = {
  wordsPerSession: 5,
  maxTries: 3, // scored tries per word
  hardMaxTries: 5, // "again" can add tries, but never beyond this
  micDelayMs: 300, // mic opens this long after the model finishes
  noiseDb: -35, // above this the room is too loud
  noiseMeasureMs: 1000,
  noiseRecheckMs: 5000,
  noiseRechecks: 3,
  commandMs: 4000,
  commandMaxWords: 3,
  maxOverlapsPerWord: 3, // parent keeps talking over the child: move on kindly
  oddSoundsToEnd: 2,
  undoMs: 5000, // after "correct": how long the parent can take it back
};

export const SESSION_COMMANDS = ['next', 'again', 'correct', 'pause'];

const ABORT = Symbol('aborted');

const hasRefs = (w) => Array.isArray(w.refs) && w.refs.length > 0;

/**
 * Joins the two ways a parent gives a command: speech (`recognise`, e.g.
 * listenForCommand) and the on-screen buttons (`tap`). UI-agnostic.
 *  - listen(allowed, { ms }) opens a window that always lasts `ms`, even when the
 *    recogniser gives up at once (no Web Speech, or it errors); a tap inside the
 *    window answers it.
 *  - tap(cmd) outside a window: `pause`/`next` are kept for take(); `again`/`correct`
 *    are dropped, so they can never land on a later attempt.
 * @param recognise (allowed, opts) => Promise<{ command, heard }>
 * @param opts.stopRecognising called when a tap ends a window early
 */
export function createCommandChannel(recognise, { stopRecognising } = {}) {
  let open = null; // settle() of the open window
  let pending = null; // 'pause' | 'next' tapped outside a window
  const empty = () => ({ command: null, heard: '' });
  return {
    listen(allowed, { ms = RULES.commandMs, ...rest } = {}) {
      if (pending && allowed.includes(pending)) {
        const command = pending;
        pending = null;
        return Promise.resolve({ command, heard: '' });
      }
      return new Promise((resolve) => {
        const t0 = Date.now();
        let timer = null;
        let done = false;
        const settle = (r) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (open === settle) open = null;
          resolve(r);
        };
        open = settle;
        Promise.resolve()
          .then(() => recognise(allowed, { ms, ...rest }))
          .catch(() => null)
          .then((r) => {
            if (done) return;
            const res = r || empty();
            if (res.command || String(res.heard || '').trim()) return settle(res);
            // Nothing recognised (or no recogniser): keep the tap path open for the rest of the window.
            const left = ms - (Date.now() - t0);
            if (left <= 0) return settle(res);
            timer = setTimeout(() => settle(res), left);
          });
      });
    },
    /** Returns true when an open window took the tap. */
    tap(cmd) {
      if (open) {
        const settle = open;
        open = null;
        try {
          stopRecognising?.();
        } catch {
          /* ignore */
        }
        settle({ command: cmd, heard: '' });
        return true;
      }
      if (cmd === 'pause' || cmd === 'next') pending = cmd; // again/correct outside a window: dropped
      return false;
    },
    /** A pending pause/next (consumed), or null. */
    take() {
      const c = pending;
      pending = null;
      return c;
    },
    /** Ends an open window with no command and forgets any pending tap. */
    close() {
      pending = null;
      const settle = open;
      open = null;
      settle?.(empty());
    },
    get isOpen() {
      return open != null;
    },
  };
}

function median(values) {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return 0;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Picks the session's words. First and last come from the easiest level (start
 * and end on something the child can do); the ones in between are those with
 * the lowest best score from earlier sessions. Never-practised words come before
 * practised ones of the same level. Fewer recorded words than `n` → use them all.
 * When more than one category is recorded (sounds, words, sentences), the
 * session keeps each category together: picture words first, then sounds, then
 * little sentences, each block chosen by the same rule.
 * @param words word objects with `refs` (only recorded words are eligible)
 * @param bests Map wordId → previous best score or null
 */
export function selectWords(words, bests, n = RULES.wordsPerSession) {
  const recorded = words.filter(hasRefs);
  const present = CATEGORY_ORDER.filter((c) => recorded.some((w) => categoryOf(w) === c));
  if (present.length <= 1) return selectFrom(recorded, bests, n);

  // Several categories: one block each, never interleaved, picture words first.
  // Every category present gets one place; the rest go to words, then sounds,
  // then sentences, as far as each has recorded items.
  const byCat = new Map(present.map((c) => [c, recorded.filter((w) => categoryOf(w) === c)]));
  const quota = new Map(present.map((c) => [c, 0]));
  let left = Math.max(0, n);
  for (const c of present) {
    if (left === 0) break;
    quota.set(c, 1);
    left--;
  }
  for (const c of present) {
    const add = Math.min(left, byCat.get(c).length - quota.get(c));
    quota.set(c, quota.get(c) + add);
    left -= add;
  }
  return present.flatMap((c) => {
    const q = quota.get(c);
    if (q === 0) return [];
    // A single place goes to the least practised item (never practised first, then
    // the lowest best), so a lone sound or sentence rotates from session to session.
    if (q === 1) return [leastPractised(byCat.get(c), bests)];
    return selectFrom(byCat.get(c), bests, q);
  });
}

// Block order in a mixed session. A word without a (known) category is a picture word.
const CATEGORY_ORDER = ['words', 'sounds', 'sentences'];
const categoryOf = (w) => (CATEGORY_ORDER.includes(w.category) ? w.category : 'words');

function leastPractised(words, bests) {
  return words
    .map((w, i) => ({ w, i, level: w.level ?? 1, best: bests.get(w.id) ?? null }))
    .sort((a, b) => (a.best ?? -1) - (b.best ?? -1) || a.level - b.level || a.i - b.i)[0].w;
}

// One category: the first/middle/last rule described on selectWords.
function selectFrom(words, bests, n) {
  const pool = words.filter(hasRefs).map((w, i) => ({
    w,
    i,
    level: w.level ?? 1,
    best: bests.get(w.id) ?? null,
  }));
  if (pool.length === 0) return [];
  const practised = (p) => (p.best == null ? 0 : 1);
  const easiest = [...pool].sort(
    (a, b) => a.level - b.level || practised(a) - practised(b) || a.i - b.i,
  );
  const first = easiest[0];
  const last = pool.length > 1 ? easiest[1] : null;
  const middle = pool
    .filter((p) => p !== first && p !== last)
    .sort((a, b) => (a.best ?? -1) - (b.best ?? -1) || a.level - b.level || a.i - b.i)
    .slice(0, Math.max(0, n - 2));
  return [first, ...middle, ...(last ? [last] : [])].map((p) => p.w);
}

/**
 * Runs one practice session.
 * @param words recorded words: { id, label, emoji, level, refs:[prepareReference()], parentPitch?, sample? }
 *              `sample: true` = the references are the sample family's synthetic voice, not the
 *              parent's, so the parent-voice checks are skipped for that word: an adult trying
 *              the sample with their own voice is the intended use, not a parent talking over.
 * @param deps { say, playRef, beep, measureNoise, record, score, listenForCommand, looksLikeParent,
 *               prevBest, sleep, takeCommand?, prepareRef?, offerUndo? }
 *              offerUndo(ms) → Promise<boolean>: after a "correct", the parent may take it back
 *              within `ms` (true = undo). Without it a correct is final.
 *              onAttempt(attempt): called once per scored try as soon as it is final (after its
 *              command window, or after the Undo window of a "correct"), so the screen can store
 *              it at once and a reload loses at most the try in progress.
 * Each result also carries `matchedExtra: true` when its best score matched an approved child
 * attempt (scoreAttempt's bestRefExtra) rather than the parent's own recording, and
 * `sampleVoice: true` when the word's references are the sample voice.
 * @param settings { pitchCheck, skipIntro?, wordsPerSession? (default RULES.wordsPerSession) }
 * @param preselected true = use `words` as given (resume after a pause), skip selection
 * @param carry what a resumed session keeps from before the pause:
 *              { oddSounds, offset (words already done), total (words in the whole session) }
 */
export async function runSession({
  words,
  deps,
  settings = {},
  signal,
  onState = () => {},
  preselected = false,
  carry = {},
}) {
  const d = deps;
  const out = {
    status: 'done',
    results: [],
    attempts: [],
    newRefs: {},
    bestClips: {},
    selected: [],
    oddSounds: 0,
  };

  let state = {
    phase: 'intro',
    word: null,
    tryNo: 0,
    stars: 0,
    band: null,
    phraseId: null,
    level: null,
    score: null,
    listening: false,
    index: 0,
    total: 0,
    undo: false, // the Undo for a "correct" is on offer
  };
  const emit = (patch) => {
    state = { ...state, ...patch };
    try {
      onState({ ...state });
    } catch {
      /* a UI error must not stop the session */
    }
  };
  const check = () => {
    if (signal?.aborted) throw ABORT;
  };
  const step = async (p) => {
    const v = await p;
    check();
    return v;
  };
  const say = async (id, patch = {}) => {
    emit({ ...patch, phraseId: id });
    await step(d.say(id));
  };
  const sleep = (ms) => step(d.sleep ? d.sleep(ms) : new Promise((r) => setTimeout(r, ms)));
  const takeCommand = () => (d.takeCommand ? d.takeCommand() : null);

  let oddSounds = Math.max(0, carry.oddSounds || 0);
  const offset = Math.max(0, carry.offset || 0);
  out.oddSounds = oddSounds;
  let bests = new Map();
  let current = null; // the word in progress: { flush() } pushes its result on abort
  const committed = new Set();
  const commit = (a) => {
    if (!d.onAttempt || committed.has(a)) return;
    committed.add(a);
    try {
      d.onAttempt(a);
    } catch {
      /* storage trouble must not stop the session */
    }
  };

  // 1 s noise check; while loud, say `noisy` and recheck every 5 s up to 3 times.
  async function noiseGate() {
    if (!d.measureNoise) return 'ok';
    emit({ phase: 'noise' });
    let db = await step(d.measureNoise(RULES.noiseMeasureMs));
    emit({ level: db });
    if (!(db > RULES.noiseDb)) return 'ok';
    for (let i = 0; i < RULES.noiseRechecks; i++) {
      await say('noisy', { phase: 'noisy' });
      await sleep(RULES.noiseRecheckMs);
      db = await step(d.measureNoise(RULES.noiseMeasureMs));
      emit({ level: db });
      if (!(db > RULES.noiseDb)) return 'ok';
    }
    return 'paused';
  }

  // The 4 s window after feedback. Whole utterance must be ≤ 3 words.
  async function commandWindow() {
    emit({ phase: 'command', listening: true });
    try {
      for (let round = 0; round < 2; round++) {
        const r = (await step(d.listenForCommand(SESSION_COMMANDS, { ms: RULES.commandMs }))) || {};
        const heard = String(r.heard || '').trim();
        const nWords = heard ? heard.split(/\s+/).length : 0;
        if (r.command && SESSION_COMMANDS.includes(r.command) && nWords <= RULES.commandMaxWords) {
          return r.command;
        }
        // Something short was said but not understood: ask once, listen once more.
        if (round === 0 && heard && nWords <= RULES.commandMaxWords) {
          emit({ listening: false });
          await say('didnt_get');
          emit({ listening: true });
          continue;
        }
        return null;
      }
      return null;
    } finally {
      emit({ listening: false });
    }
  }

  async function practiseWord(word, index) {
    const prev = bests.get(word.id) ?? null;
    const refs = [...word.refs];
    const parentPitch = word.parentPitch ?? median(refs.map((r) => r.pitch || 0));
    const res = {
      wordId: word.id,
      label: word.label ?? word.ta ?? word.id,
      emoji: word.emoji ?? '',
      tries: 0,
      scores: [],
      best: null,
      override: false,
    };
    const scored = []; // { score, override, pcm }
    let mode = 'full';
    let silences = 0;
    let overlaps = 0;
    let maxTries = RULES.maxTries;
    let relisten = false; // after `child_speak`: open the mic again, no model replay

    let finished = false;
    const finish = (outcome) => {
      finished = true;
      const real = scored.filter((a) => !a.override);
      res.best = real.length ? Math.max(...real.map((a) => a.score)) : null;
      // The best real try matched an approved child attempt, not the parent's recording.
      if (real.some((a) => a.extra && a.score === res.best)) res.matchedExtra = true;
      if (word.sample) res.sampleVoice = true;
      out.results.push(res);
      const top = [...scored].sort((a, b) => b.score - a.score)[0];
      if (top?.pcm) out.bestClips[word.id] = top.pcm;
      return outcome;
    };
    current = {
      flush: () => {
        if (!finished && res.tries > 0) finish();
      },
    };
    const pauseNow = async () => {
      if (res.tries > 0) finish();
      await say('paused', { phase: 'paused' });
      return 'paused';
    };
    // A pause/next tap (or a spoken one caught outside a window): act on it now.
    const honour = () => {
      const c = takeCommand();
      if (c === 'pause') return pauseNow();
      if (c === 'next') return finish('next');
      return null;
    };

    emit({
      phase: 'word',
      word: { id: word.id, label: res.label, emoji: res.emoji, ta: word.ta, en: word.en, roman: word.roman, glyph: word.glyph },
      index: offset + index,
      tryNo: 1,
      stars: 0,
      band: null,
      score: null,
      phraseId: null,
    });

    // A stale `next` tapped as the previous word ended must not skip this one; a pause still counts.
    if (takeCommand() === 'pause') return pauseNow();

    for (;;) {
      let acted = honour();
      if (acted) return acted;

      if (!relisten) {
        if ((await noiseGate()) === 'paused') return pauseNow();
        emit({ phase: mode === 'full' ? 'model' : 'cue', tryNo: res.tries + 1, stars: 0, band: null });
        await step(d.playRef(word, { mode }));
        if ((acted = honour())) return acted;
      }
      relisten = false;
      await sleep(RULES.micDelayMs);
      if ((acted = honour())) return acted;

      emit({ phase: 'listening', tryNo: res.tries + 1 });
      const rec = (await step(d.record())) || { status: 'silence' };
      if ((acted = honour())) return acted; // pause/next during recording stopped it early

      // Silence: replay once (no try used); second silence moves on.
      if (rec.status !== 'ok' || !rec.pcm) {
        silences++;
        if (silences >= 2) {
          await say('okay_next', { phase: 'feedback', stars: 0, band: null });
          return finish('next');
        }
        continue;
      }
      silences = 0;

      emit({ phase: 'scoring' });
      const sc = (await step(d.score(rec.pcm, refs, word))) || { status: 'too_short' };

      // Parent talking over the child: no try used, listen again.
      // Pitch close to the parent's, or a same-size voice matching the parent's own take almost exactly.
      // Skipped for sample-voice words: there the reference is not the parent's voice.
      const checkParent = settings.pitchCheck !== false && !word.sample;
      const parentVoice =
        checkParent && (d.looksLikeParent(sc.pitch, parentPitch) || Boolean(d.looksLikeSameVoice?.(sc)));
      if (parentVoice) {
        overlaps++;
        await say('child_speak', { phase: 'feedback', stars: 0, band: null });
        if (overlaps >= RULES.maxOverlapsPerWord) {
          await say('okay_next');
          return finish('next');
        }
        relisten = true;
        continue;
      }

      // Odd sound: never ask for a retry. Two in a session end it warmly.
      if (sc.status === 'too_short' || sc.status === 'too_long') {
        oddSounds++;
        out.oddSounds = oddSounds;
        await say('okay', { phase: 'feedback', stars: 0, band: null });
        finish();
        return oddSounds >= RULES.oddSoundsToEnd ? 'end' : 'next';
      }

      res.tries++;
      const tryNo = res.tries;
      const score = sc.score ?? 0;
      res.scores.push(score);
      const attempt = { wordId: word.id, try: tryNo, score, override: false, ts: Date.now() };
      if (sc.uncertain) attempt.uncertain = true; // near the 50 line: neutral feedback; kept in the device's attempt history
      out.attempts.push(attempt);
      const clip = { score, override: false, pcm: sc.pcm || rec.pcm, extra: Boolean(sc.bestRefExtra) };
      scored.push(clip);

      // Near the 50 line the scorer is unsure, so never give a corrective cue: encourage instead.
      const b = sc.uncertain && scoreBand(score, prev) === 'cue' ? 'good' : scoreBand(score, prev);
      const lastTry = tryNo >= maxTries;
      let phrase = null;
      let stars = 1;
      let endWord = false;
      let shown = b;
      if (b === 'great') {
        phrase = 'great';
        stars = 3;
        endWord = true;
      } else if (lastTry) {
        phrase = 'tried';
        shown = 'tried';
        endWord = true;
      } else if (b === 'better') {
        phrase = 'better';
        stars = 2;
      } else if (b === 'good') {
        phrase = 'good';
      } else if (b === 'cue') {
        // Say "listen" straight away so the child is not left in silence through the
        // command window; the cue itself plays at the start of the next turn.
        phrase = 'listen';
      }

      emit({ phase: 'feedback', band: shown, stars, score, tryNo });
      if (phrase) await say(phrase);

      const cmd = await commandWindow();
      if (cmd !== 'correct') commit(attempt);
      if (cmd === 'pause') return pauseNow();
      if (cmd === 'next') return finish('next');
      if (cmd === 'correct') {
        // Parent override: 100, flagged, kept out of "best", and the attempt
        // becomes an extra reference for this word.
        attempt.score = 100;
        attempt.override = true;
        attempt.rawScore = score;
        res.scores[res.scores.length - 1] = 100;
        res.override = true;
        clip.score = 100;
        clip.override = true;
        (out.newRefs[word.id] ||= []).push(rec.pcm);
        let added = null;
        if (d.prepareRef) {
          try {
            added = d.prepareRef(rec.pcm);
            refs.push(added);
          } catch {
            /* scoring keeps the old refs */
          }
        }
        emit({ phase: 'feedback', band: 'great', stars: 3, score: 100, undo: Boolean(d.offerUndo) });
        // The Undo is on offer from the tap, while "great" plays and a little after.
        const undoing = d.offerUndo
          ? Promise.resolve()
              .then(() => d.offerUndo(RULES.undoMs))
              .catch(() => false)
          : null;
        await say('great');
        const undone = undoing ? Boolean(await step(undoing)) : false;
        emit({ undo: false });
        if (!undone) {
          commit(attempt);
          return finish('next');
        }

        // Undo: the try counts as it was scored, and the added reference is gone.
        attempt.score = score;
        attempt.override = false;
        delete attempt.rawScore;
        res.scores[res.scores.length - 1] = score;
        res.override = false;
        clip.score = score;
        clip.override = false;
        const mine = out.newRefs[word.id] || [];
        if (mine.includes(rec.pcm)) mine.splice(mine.indexOf(rec.pcm), 1);
        if (!mine.length) delete out.newRefs[word.id];
        if (added && refs.includes(added)) refs.splice(refs.indexOf(added), 1);
        commit(attempt);
        emit({ phase: 'feedback', band: shown, stars, score, tryNo });
        if (endWord) return finish('next');
        mode = b === 'cue' ? (tryNo + 1 === 2 ? 'slow' : 'first') : 'full';
        continue;
      }
      if (cmd === 'again') {
        mode = 'full';
        if (res.tries >= maxTries) maxTries = Math.min(RULES.hardMaxTries, res.tries + 1);
        if (res.tries >= maxTries) return finish('next');
        continue;
      }
      if (endWord) return finish('next');
      mode = b === 'cue' ? (tryNo + 1 === 2 ? 'slow' : 'first') : 'full';
    }
  }

  try {
    check();
    const recorded = words.filter(hasRefs);
    const prevs = await step(Promise.all(recorded.map((w) => d.prevBest(w.id))));
    bests = new Map(recorded.map((w, i) => [w.id, prevs[i] ?? null]));
    const perSession = settings.wordsPerSession > 0 ? settings.wordsPerSession : RULES.wordsPerSession;
    const selected = preselected ? recorded : selectWords(recorded, bests, perSession);
    out.selected = selected.map((w) => w.id);
    emit({ total: Math.max(selected.length + offset, carry.total || 0) });
    if (selected.length === 0) {
      out.status = 'done';
      return out;
    }

    if (!settings.skipIntro) {
      await say('rules', { phase: 'intro' });
      await say('start', { phase: 'intro' });
    }

    for (let i = 0; i < selected.length; i++) {
      const outcome = await practiseWord(selected[i], i);
      current = null;
      if (outcome === 'paused') {
        out.status = 'paused';
        return out;
      }
      if (outcome === 'end') {
        out.status = 'ended_early';
        await say('done_session', { phase: 'done' });
        return out;
      }
    }
    out.status = 'done';
    await say('done_session', { phase: 'done' });
    return out;
  } catch (e) {
    if (e === ABORT) {
      // Ended mid-word: keep that word if it has a scored try, so its attempts are not orphans.
      current?.flush();
      out.status = 'ended_early';
      emit({ phase: 'done', listening: false });
      return out;
    }
    throw e;
  }
}
