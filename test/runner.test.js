// Practice state machine, fully mocked: no browser, no audio, no scoring engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSession, selectWords, createCommandChannel, SESSION_COMMANDS } from '../src/session/runner.js';

const ref = { pitch: 220, duration: 0.5 };
const word = (id, level = 1, extra = {}) => ({ id, label: id, emoji: '🙂', level, refs: [ref], ...extra });

/**
 * Builds mocked deps. `records` and `scores` are queues; a score entry is a number
 * (→ ok) or a full scoreAttempt-like object. `commands` queues listenForCommand results.
 */
function mock({ records = [], scores = [], commands = [], noise = [], prev = {}, parentAt = null } = {}) {
  const log = [];
  let ri = 0;
  let si = 0;
  let ci = 0;
  let ni = 0;
  const deps = {
    say: async (id) => void log.push(`say:${id}`),
    playRef: async (w, { mode }) => void log.push(`play:${w.id}:${mode}`),
    beep: async () => {},
    measureNoise: async () => {
      const v = noise[ni++] ?? -60;
      log.push(`noise:${v}`);
      return v;
    },
    record: async () => {
      const status = records[ri++] ?? 'ok';
      log.push(`rec:${status}`);
      return { status, pcm: new Float32Array(160) };
    },
    score: (pcm) => {
      const s = scores[si++] ?? 0;
      log.push(`score:${typeof s === 'number' ? s : s.status}`);
      return typeof s === 'number' ? { status: 'ok', score: s, pitch: 300, pcm } : { pitch: 300, ...s };
    },
    listenForCommand: async (allowed, opts) => {
      log.push(`listen:${allowed.join(',')}:${opts.ms}`);
      return commands[ci++] ?? { command: null, heard: '' };
    },
    looksLikeParent: (pitch) => parentAt != null && pitch === parentAt,
    prevBest: async (id) => prev[id] ?? null,
    sleep: async () => {},
  };
  return { deps, log, says: () => log.filter((l) => l.startsWith('say:')).map((l) => l.slice(4)) };
}

const run = (words, m, settings = { pitchCheck: true, skipIntro: true }, extra = {}) =>
  runSession({ words, deps: m.deps, settings, ...extra });

test('great on the first try moves to the next word', async () => {
  const m = mock({ scores: [90, 88] });
  const out = await run([word('a'), word('b')], m);
  assert.equal(out.status, 'done');
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries, r.best]), [['a', 1, 90], ['b', 1, 88]]);
  assert.deepEqual(m.says(), ['great', 'great', 'done_session']);
  assert.equal(m.log.filter((l) => l.startsWith('play:a')).length, 1);
  assert.ok(out.bestClips.a instanceof Float32Array);
});

test('better vs good depends on the best from earlier sessions', async () => {
  const cases = [
    { prev: 55, score: 60, said: 'better', stars: 2 }, // above earlier best
    { prev: 70, score: 60, said: 'good', stars: 1 }, // below earlier best
    { prev: 60, score: 60, said: 'good', stars: 1 }, // equal is not better
    { prev: null, score: 60, said: 'good', stars: 1 }, // never practised
  ];
  for (const c of cases) {
    const states = [];
    const m = mock({ scores: [c.score, 90], prev: { a: c.prev } });
    const out = await run([word('a')], m, undefined, { onState: (s) => states.push(s) });
    assert.deepEqual(m.says(), [c.said, 'great', 'done_session'], `prev ${c.prev}`);
    const fb = states.find((s) => s.phase === 'feedback' && s.band);
    assert.deepEqual([fb.band, fb.stars], [c.said, c.stars]);
    assert.deepEqual(out.results[0].scores, [c.score, 90], 'next try on the same word');
    assert.deepEqual(m.log.filter((l) => l.startsWith('play:')), ['play:a:full', 'play:a:full']);
  }
});

test('cue order: slow before try 2, first sound before try 3, then tried with no cue', async () => {
  const m = mock({ scores: [20, 30, 40] });
  const out = await run([word('a')], m);
  const plays = m.log.filter((l) => l.startsWith('play:'));
  assert.deepEqual(plays, ['play:a:full', 'play:a:slow', 'play:a:first']);
  assert.deepEqual(m.says(), ['listen', 'listen', 'tried', 'done_session']);
  assert.deepEqual(out.results[0].scores, [20, 30, 40]);
  assert.equal(out.results[0].tries, 3);
  assert.equal(out.results[0].best, 40);
  // `listen` is spoken straight after the low score, so the child isn't left in silence
  const iScore = m.log.indexOf('score:20');
  assert.equal(m.log[iScore + 1], 'say:listen');
});

test('a 50-74 try replays the full word, a later <50 try gets the first-sound cue', async () => {
  const m = mock({ scores: [60, 30, 30] });
  await run([word('a')], m);
  assert.deepEqual(m.log.filter((l) => l.startsWith('play:')), ['play:a:full', 'play:a:full', 'play:a:first']);
});

test('silence replays the word once, second silence says okay_next without using a try', async () => {
  const m = mock({ records: ['silence', 'silence'] });
  const out = await run([word('a')], m);
  assert.deepEqual(m.log.filter((l) => l.startsWith('play:')), ['play:a:full', 'play:a:full']);
  assert.deepEqual(m.says(), ['okay_next', 'done_session']);
  assert.equal(out.results[0].tries, 0);
  assert.equal(out.attempts.length, 0);
  assert.equal(m.log.filter((l) => l.startsWith('score:')).length, 0);
});

test('one silence then a word: the try still counts as try 1', async () => {
  const m = mock({ records: ['silence', 'ok'], scores: [80] });
  const out = await run([word('a')], m);
  assert.equal(out.results[0].tries, 1);
  assert.deepEqual(m.says(), ['great', 'done_session']);
});

test('odd sound says okay and skips the word; two odd sounds end the session early', async () => {
  const m = mock({ scores: [{ status: 'too_long' }, { status: 'too_short' }, 90] });
  const out = await run([word('a'), word('b'), word('c')], m);
  assert.equal(out.status, 'ended_early');
  assert.deepEqual(m.says(), ['okay', 'okay', 'done_session']);
  assert.equal(out.results.length, 2);
  assert.ok(out.results.every((r) => r.tries === 0));
  assert.ok(!m.log.includes(`play:${out.selected[2]}:full`), 'third word never starts');
});

test('a single odd sound skips only that word', async () => {
  const m = mock({ scores: [{ status: 'too_short' }, 85] });
  const out = await run([word('a'), word('b')], m);
  assert.equal(out.status, 'done');
  assert.deepEqual(m.says(), ['okay', 'great', 'done_session']);
  assert.equal(m.log.filter((l) => l.startsWith('play:a')).length, 1, 'no retry asked');
});

test('parent overlap says child_speak, listens again, no try used', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 90, pitch: 150 }, 80], parentAt: 150 });
  const out = await run([word('a')], m);
  assert.deepEqual(m.says(), ['child_speak', 'great', 'done_session']);
  assert.equal(out.results[0].tries, 1);
  assert.deepEqual(out.results[0].scores, [80]);
  assert.equal(m.log.filter((l) => l.startsWith('play:')).length, 1, 'no model replay on relisten');
  assert.equal(m.log.filter((l) => l.startsWith('rec:')).length, 2);
});

test('pitch check off in settings: parent-like pitch is scored normally', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 90, pitch: 150 }], parentAt: 150 });
  const out = await run([word('a')], m, { pitchCheck: false, skipIntro: true });
  assert.deepEqual(m.says(), ['great', 'done_session']);
  assert.equal(out.results[0].best, 90);
});

test('noise above -35 dBFS: noisy, recheck every 5 s up to 3 times, then pause', async () => {
  const m = mock({ noise: [-20, -20, -30, -25] });
  const out = await run([word('a')], m);
  assert.equal(out.status, 'paused');
  assert.equal(m.log.filter((l) => l.startsWith('noise:')).length, 4);
  assert.deepEqual(m.says(), ['noisy', 'noisy', 'noisy', 'paused']);
  assert.ok(!m.log.some((l) => l.startsWith('play:')), 'nothing played into a noisy room');
  assert.equal(out.results.length, 0);
});

test('noise that settles on a recheck lets the turn continue', async () => {
  const m = mock({ noise: [-20, -50], scores: [90] });
  const out = await run([word('a')], m);
  assert.equal(out.status, 'done');
  assert.deepEqual(m.says(), ['noisy', 'great', 'done_session']);
});

test('command window: 4 s, only the four session commands', async () => {
  const m = mock({ scores: [90] });
  await run([word('a')], m);
  assert.ok(m.log.includes('listen:next,again,correct,pause:4000'));
});

test('command next skips the remaining tries', async () => {
  const m = mock({ scores: [30, 90], commands: [{ command: 'next', heard: 'அடுத்தது' }] });
  const out = await run([word('a'), word('b')], m);
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries]), [['a', 1], ['b', 1]]);
  assert.ok(!m.log.includes('play:a:slow'));
});

test('command again gives another full try, even after great', async () => {
  const m = mock({ scores: [90, 95], commands: [{ command: 'again', heard: 'again' }] });
  const out = await run([word('a')], m);
  assert.deepEqual(m.log.filter((l) => l.startsWith('play:')), ['play:a:full', 'play:a:full']);
  assert.deepEqual(out.results[0].scores, [90, 95]);
  assert.equal(out.results[0].best, 95);
});

test('command correct stores override 100, keeps it out of best, adds a reference', async () => {
  const prepared = [];
  const m = mock({ scores: [60], commands: [{ command: 'correct', heard: 'correct' }] });
  m.deps.prepareRef = (pcm) => (prepared.push(pcm), { pitch: 220, duration: 0.5 });
  const out = await run([word('a')], m);
  const r = out.results[0];
  assert.equal(r.override, true);
  assert.deepEqual(r.scores, [100]);
  assert.equal(r.best, null, 'override is excluded from best');
  assert.equal(out.attempts[0].score, 100);
  assert.equal(out.attempts[0].override, true);
  assert.equal(out.attempts[0].rawScore, 60);
  assert.equal(out.newRefs.a.length, 1);
  assert.ok(out.newRefs.a[0] instanceof Float32Array);
  assert.equal(prepared.length, 1);
  assert.deepEqual(m.says(), ['good', 'great', 'done_session']);
});

test('command pause resolves with status paused and keeps the word tried so far', async () => {
  const m = mock({ scores: [40], commands: [{ command: 'pause', heard: 'நிறுத்து' }] });
  const out = await run([word('a'), word('b')], m);
  assert.equal(out.status, 'paused');
  assert.deepEqual(m.says(), ['listen', 'paused']); // a low score says "listen" before the command window
  assert.deepEqual(out.results.map((r) => r.wordId), ['a']);
});

test('a command inside a long utterance (> 3 words) is ignored', async () => {
  const m = mock({ scores: [90], commands: [{ command: 'pause', heard: 'one two three four pause' }] });
  const out = await run([word('a')], m);
  assert.equal(out.status, 'done');
});

test('a button press (takeCommand) between turns pauses the session', async () => {
  const m = mock({ scores: [30] });
  let pending = null;
  m.deps.takeCommand = () => {
    const c = pending;
    pending = null;
    return c;
  };
  const origRecord = m.deps.record;
  m.deps.record = async () => {
    pending = 'pause';
    return origRecord();
  };
  const out = await run([word('a')], m);
  assert.equal(out.status, 'paused');
});

test('abort signal ends the session early', async () => {
  const ctl = new AbortController();
  const m = mock({ scores: [30, 30, 30] });
  const origPlay = m.deps.playRef;
  m.deps.playRef = async (...a) => {
    ctl.abort();
    return origPlay(...a);
  };
  const out = await run([word('a')], m, undefined, { signal: ctl.signal });
  assert.equal(out.status, 'ended_early');
  assert.equal(out.attempts.length, 0);
});

test('intro: rules then start before the first word', async () => {
  const m = mock({ scores: [90] });
  await run([word('a')], m, { pitchCheck: true });
  assert.deepEqual(m.says().slice(0, 2), ['rules', 'start']);
});

test('word selection: easiest first and last, lowest best in between, new before practised', () => {
  const words = [
    word('l2a', 2),
    word('l1a', 1),
    word('l1b', 1),
    word('l2b', 2),
    word('l1c', 1),
    word('l2c', 2),
    word('l2d', 2),
    word('norec', 1, { refs: [] }),
  ];
  const bests = new Map([
    ['l1a', 80], // practised
    ['l1b', null], // never
    ['l1c', 40],
    ['l2a', 90],
    ['l2b', 30],
    ['l2c', null],
    ['l2d', 60],
  ]);
  const picked = selectWords(words, bests).map((w) => w.id);
  assert.equal(picked.length, 5);
  assert.equal(picked[0], 'l1b', 'easiest level, never practised first');
  assert.equal(picked[4], 'l1a', 'easiest level last');
  assert.deepEqual(picked.slice(1, 4), ['l2c', 'l2b', 'l1c'], 'never-practised, then lowest best');
  assert.ok(!picked.includes('norec'));
});

test('word selection: fewer than 5 recorded words uses them all', () => {
  const words = [word('x', 2), word('y', 1), word('z', 1, { refs: [] })];
  const picked = selectWords(words, new Map()).map((w) => w.id);
  assert.deepEqual(picked.sort(), ['x', 'y']);
  assert.equal(selectWords([word('only')], new Map()).length, 1);
  assert.equal(selectWords([], new Map()).length, 0);
});

test('runSession uses the selection order and prevBest from deps', async () => {
  const m = mock({ scores: [90, 90, 90], prev: { a: 50, b: null, c: 20 } });
  const out = await run([word('a', 1), word('b', 1), word('c', 2)], m);
  assert.deepEqual(out.selected, ['b', 'c', 'a']);
  assert.deepEqual(out.results.map((r) => r.wordId), ['b', 'c', 'a']);
});

// ---------- command window + taps (createCommandChannel) ----------

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const instantNoSpeech = async () => ({ command: null, heard: '' }); // Web Speech missing / erroring

test('channel: the window lasts the full ms even when the recogniser returns at once', async () => {
  const ch = createCommandChannel(instantNoSpeech);
  const t0 = Date.now();
  const r = await ch.listen(SESSION_COMMANDS, { ms: 120 });
  assert.equal(r.command, null);
  assert.ok(Date.now() - t0 >= 110, `window lasted ${Date.now() - t0} ms`);
});

test('channel: a tap inside a no-speech window answers it right away', async () => {
  const ch = createCommandChannel(instantNoSpeech);
  const p = ch.listen(SESSION_COMMANDS, { ms: 2000 });
  await pause(30); // the recogniser has already given up by now
  assert.equal(ch.isOpen, true);
  const t0 = Date.now();
  assert.equal(ch.tap('correct'), true);
  assert.equal((await p).command, 'correct');
  assert.ok(Date.now() - t0 < 500);
});

test('channel: again/correct tapped outside a window are dropped, pause/next are kept', async () => {
  const ch = createCommandChannel(instantNoSpeech);
  assert.equal(ch.tap('correct'), false);
  assert.equal(ch.take(), null, 'correct is not queued');
  const r = await ch.listen(SESSION_COMMANDS, { ms: 40 });
  assert.equal(r.command, null, 'a stale correct never lands on a later window');
  ch.tap('again');
  ch.tap('pause');
  ch.tap('again'); // does not clear the pending pause
  assert.equal(ch.take(), 'pause');
  assert.equal(ch.take(), null);
  ch.tap('next');
  assert.equal((await ch.listen(SESSION_COMMANDS, { ms: 40 })).command, 'next', 'pending next answers the next window');
});

test('channel: a spoken command ends the window early; close() ends it with no command', async () => {
  const ch = createCommandChannel(async () => ({ command: 'next', heard: 'அடுத்தது' }));
  const t0 = Date.now();
  assert.equal((await ch.listen(SESSION_COMMANDS, { ms: 5000 })).command, 'next');
  assert.ok(Date.now() - t0 < 1000);
  const ch2 = createCommandChannel(instantNoSpeech);
  const p = ch2.listen(SESSION_COMMANDS, { ms: 5000 });
  ch2.close();
  assert.equal((await p).command, null);
  ch2.tap('pause');
  ch2.close();
  assert.equal(ch2.take(), null, 'close forgets a pending tap');
});

test('without Web Speech, a "correct" tapped during recording is not applied to a later attempt', async () => {
  const m = mock({ scores: [30, 40, 45] });
  const ch = createCommandChannel(instantNoSpeech);
  m.deps.listenForCommand = (allowed, opts) => ch.listen(allowed, { ...opts, ms: 30 });
  m.deps.takeCommand = () => ch.take();
  const origRecord = m.deps.record;
  let n = 0;
  m.deps.record = async () => {
    if (n++ === 0) ch.tap('correct'); // outside any window
    return origRecord();
  };
  const out = await run([word('a')], m);
  assert.equal(out.results[0].override, false);
  assert.deepEqual(out.results[0].scores, [30, 40, 45]);
  assert.ok(out.attempts.every((a) => !a.override));
  assert.equal(out.newRefs.a, undefined, 'no reference poisoned');
});

test('a tap during a no-speech command window is honoured for the current attempt', async () => {
  const m = mock({ scores: [60] });
  const ch = createCommandChannel(instantNoSpeech);
  m.deps.listenForCommand = (allowed, opts) => {
    const p = ch.listen(allowed, { ...opts, ms: 1000 });
    setTimeout(() => ch.tap('correct'), 20);
    return p;
  };
  m.deps.takeCommand = () => ch.take();
  const out = await run([word('a')], m);
  assert.deepEqual(out.results[0].scores, [100]);
  assert.equal(out.attempts[0].rawScore, 60);
});

test('a stale next pending when a word starts does not skip that word', async () => {
  const m = mock({ scores: [90, 90] });
  let pending = null;
  m.deps.takeCommand = () => {
    const c = pending;
    pending = null;
    return c;
  };
  m.deps.listenForCommand = async () => {
    pending = 'next'; // tapped just after the window closed empty, as the word ends
    return { command: null, heard: '' };
  };
  const out = await run([word('a'), word('b')], m);
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries]), [['a', 1], ['b', 1]]);
  assert.ok(m.log.includes('play:b:full'), 'word b was played and tried');
});

// ---------- pause / next outside the command window act at once ----------

const tapQueue = (m) => {
  let pending = null;
  m.deps.takeCommand = () => {
    const c = pending;
    pending = null;
    return c;
  };
  return (c) => (pending = c);
};

test('pause tapped during the model playback pauses before the mic opens', async () => {
  const m = mock({ scores: [90] });
  const tap = tapQueue(m);
  const origPlay = m.deps.playRef;
  m.deps.playRef = async (...a) => {
    tap('pause');
    return origPlay(...a);
  };
  const out = await run([word('a'), word('b')], m);
  assert.equal(out.status, 'paused');
  assert.ok(!m.log.some((l) => l.startsWith('rec:')), 'no 6 s listen before the pause');
  assert.deepEqual(m.says(), ['paused']);
  assert.equal(out.results.length, 0, 'no try yet, so the word is replayed on resume');
});

test('next tapped during the mic delay skips the word without recording', async () => {
  const m = mock({ scores: [90] });
  const tap = tapQueue(m);
  let first = true;
  m.deps.sleep = async () => {
    if (first) tap('next');
    first = false;
  };
  const out = await run([word('a'), word('b')], m);
  assert.equal(m.log.filter((l) => l.startsWith('rec:')).length, 1, 'only word b recorded');
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries]), [['a', 0], ['b', 1]]);
});

test('pause during a cue (after a scored try) keeps the word and acts before the next listen', async () => {
  const m = mock({ scores: [30] });
  const tap = tapQueue(m);
  const origPlay = m.deps.playRef;
  m.deps.playRef = async (w, o) => {
    if (o.mode === 'slow') tap('pause');
    return origPlay(w, o);
  };
  const out = await run([word('a')], m);
  assert.equal(out.status, 'paused');
  assert.equal(m.log.filter((l) => l.startsWith('rec:')).length, 1);
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries, r.best]), [['a', 1, 30]]);
});

// ---------- ending mid-word ----------

test('ending the session mid-word keeps that word when it has a scored try', async () => {
  const ctl = new AbortController();
  const m = mock({ scores: [30, 30, 30] });
  m.deps.listenForCommand = async () => {
    ctl.abort(); // parent taps End during the command window after try 1
    return { command: null, heard: '' };
  };
  const out = await run([word('a'), word('b')], m, undefined, { signal: ctl.signal });
  assert.equal(out.status, 'ended_early');
  assert.equal(out.attempts.length, 1);
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries, r.best]), [['a', 1, 30]]);
  assert.ok(out.bestClips.a instanceof Float32Array);
});

test('ending mid-word with no scored try adds no result', async () => {
  const ctl = new AbortController();
  const m = mock({ scores: [90] });
  m.deps.record = async () => {
    ctl.abort();
    return { status: 'ok', pcm: new Float32Array(160) };
  };
  const out = await run([word('a')], m, undefined, { signal: ctl.signal });
  assert.equal(out.status, 'ended_early');
  assert.equal(out.results.length, 0);
  assert.equal(out.attempts.length, 0);
});

test('a word finished before the abort is not pushed twice', async () => {
  const ctl = new AbortController();
  const m = mock({ scores: [90, 30] });
  let calls = 0;
  m.deps.listenForCommand = async () => {
    if (++calls === 2) ctl.abort();
    return { command: null, heard: '' };
  };
  const out = await run([word('a'), word('b')], m, undefined, { signal: ctl.signal });
  assert.deepEqual(out.results.map((r) => r.wordId), ['a', 'b']);
  assert.deepEqual(out.results.map((r) => r.tries), [1, 1]);
});

// ---------- resume after a pause ----------

test('odd sounds are reported and carried across a resume', async () => {
  const m1 = mock({ scores: [{ status: 'too_short' }] });
  const out1 = await run([word('a'), word('b')], m1);
  assert.equal(out1.oddSounds, 1);

  const states = [];
  const m2 = mock({ scores: [{ status: 'too_long' }, 90] });
  const out2 = await runSession({
    words: [word('c'), word('d')],
    deps: m2.deps,
    settings: { pitchCheck: true, skipIntro: true },
    preselected: true,
    carry: { oddSounds: out1.oddSounds, offset: 3, total: 5 },
    onState: (s) => states.push(s),
  });
  assert.equal(out2.status, 'ended_early', 'the second odd sound of the session ends it');
  assert.equal(out2.oddSounds, 2);
  assert.deepEqual(m2.says(), ['okay', 'done_session']);
  const first = states.find((s) => s.phase === 'word');
  assert.equal(first.index, 3, 'progress continues after the words already done');
  assert.equal(first.total, 5, 'progress keeps the whole session length');
});

test('a fresh session starts with no odd sounds and index 0', async () => {
  const states = [];
  const m = mock({ scores: [90, 90] });
  const out = await run([word('a'), word('b')], m, undefined, { onState: (s) => states.push(s) });
  assert.equal(out.oddSounds, 0);
  assert.deepEqual(states.filter((s) => s.phase === 'word').map((s) => [s.index, s.total]), [[0, 2], [1, 2]]);
});

test('the target word is passed to score() so the scorer can build a cohort', async () => {
  const m = mock({ scores: [90] });
  const seen = [];
  const score = m.deps.score;
  m.deps.score = (pcm, refs, w) => {
    seen.push(w?.id);
    return score(pcm, refs, w);
  };
  await run([word('a')], m);
  assert.deepEqual(seen, ['a']);
});

test('a same-voice match (parent reading the word) is treated like parent overlap', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 98, sameVoice: true }, 80] });
  m.deps.looksLikeSameVoice = (sc) => Boolean(sc.sameVoice);
  const out = await run([word('a')], m);
  assert.deepEqual(m.says(), ['child_speak', 'great', 'done_session']);
  assert.deepEqual(out.results[0].scores, [80], 'the parent-voice attempt is not scored');
});

test('same-voice check is off when the parent check is switched off in settings', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 98, sameVoice: true }] });
  m.deps.looksLikeSameVoice = (sc) => Boolean(sc.sameVoice);
  const out = await run([word('a')], m, { pitchCheck: false, skipIntro: true });
  assert.equal(out.results[0].best, 98);
});

test('an uncertain low score gets encouragement, not a corrective cue, and is flagged', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 45, uncertain: true }, 90] });
  const out = await run([word('a')], m);
  assert.equal(m.says()[0], 'good', 'neutral encouragement instead of "listen" + cue');
  assert.ok(!m.log.some((l) => /play:a:(slow|first)/.test(l)), 'no cue replay');
  assert.equal(out.attempts[0].uncertain, true);
});

// ---- categories: sounds, picture words, little sentences ----

const inCat = (category) => (id, level = 1, extra = {}) => word(id, level, { category, ...extra });
const W = inCat('words');
const S = inCat('sounds');
const P = inCat('sentences');
const catOf = (w) => w.category || 'words';

test('word selection: one category behaves exactly as before', () => {
  const plain = [word('l2a', 2), word('l1a', 1), word('l1b', 1), word('l2b', 2), word('l1c', 1), word('l2c', 2)];
  const tagged = plain.map((w) => ({ ...w, category: 'sounds' }));
  const bests = new Map([['l1a', 80], ['l2a', 90], ['l2b', 30]]);
  assert.deepEqual(
    selectWords(tagged, bests).map((w) => w.id),
    selectWords(plain, bests).map((w) => w.id),
  );
});

test('word selection: mixed categories stay in blocks, picture words first', () => {
  const words = [S('s1'), P('p1'), W('w1'), S('s2'), W('w2'), P('p2'), W('w3'), W('w4'), S('s3')];
  const picked = selectWords(words, new Map());
  assert.equal(picked.length, 5);
  const cats = picked.map(catOf);
  assert.deepEqual(cats, ['words', 'words', 'words', 'sounds', 'sentences'], 'words first, one sound, one sentence');
  // never interleaved: each category appears as one run
  const runs = cats.filter((c, i) => c !== cats[i - 1]);
  assert.equal(new Set(runs).size, runs.length);
});

test('word selection: words without a category count as picture words in a mixed session', () => {
  const picked = selectWords([word('old1'), word('old2'), S('s1')], new Map()).map((w) => w.id);
  assert.deepEqual(picked.slice(-1), ['s1']);
  assert.deepEqual(picked.slice(0, 2).sort(), ['old1', 'old2']);
});

test('word selection: sounds and sentences fill the session when few words are recorded', () => {
  const words = [W('w1'), S('s1', 1), S('s2', 1), S('s3', 2), P('p1'), P('p2')];
  const picked = selectWords(words, new Map()).map((w) => w.id);
  assert.equal(picked.length, 5);
  assert.deepEqual(picked.map((id) => id[0]), ['w', 's', 's', 's', 'p'], 'spare places go to sounds before sentences');
  assert.equal(picked[1], 's1', 'the sound block starts on the easiest sound');
});

test('word selection: no picture words recorded, sounds come before sentences', () => {
  const picked = selectWords([P('p1'), S('s1'), P('p2'), S('s2')], new Map()).map((w) => w.id);
  assert.deepEqual(picked.map((id) => id[0]), ['s', 's', 'p', 'p']);
  assert.equal(picked.length, 4, 'fewer than 5 recorded: use them all');
});

test('word selection: a lone sound rotates to the least practised one', () => {
  const words = [W('w1'), W('w2'), W('w3'), W('w4'), S('s1'), S('s2'), S('s3'), P('p1')];
  const bests = new Map([['s1', 70], ['s2', 40], ['s3', 90]]);
  const picked = selectWords(words, bests).map((w) => w.id);
  assert.deepEqual(picked, ['w1', 'w3', 'w2', 's2', 'p1'], 'words: easiest first and last; then the lowest-best sound');
  const fresh = selectWords(words, new Map([['s1', 70]])).map((w) => w.id);
  assert.equal(fresh[3], 's2', 'never-practised before practised');
});

test('word selection: a short session still gives every category present a place, words first', () => {
  const words = [S('s1'), P('p1'), W('w1'), W('w2')];
  assert.deepEqual(selectWords(words, new Map(), 2).map(catOf), ['words', 'sounds']);
  assert.deepEqual(selectWords(words, new Map(), 3).map(catOf), ['words', 'sounds', 'sentences']);
  assert.deepEqual(selectWords(words, new Map(), 0), []);
});

test('runSession practises a mixed session in category blocks', async () => {
  const m = mock({ scores: [90, 90, 90, 90] });
  const out = await run([S('s1'), W('w1'), P('p1'), W('w2')], m);
  assert.deepEqual(out.selected, ['w1', 'w2', 's1', 'p1']);
  assert.deepEqual(out.results.map((r) => r.wordId), ['w1', 'w2', 's1', 'p1']);
});

// ---- sample family: the references are a synthetic voice, not the parent ----

test('sample-voice word: parent-like pitch is scored, not treated as the parent talking', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 90, pitch: 150 }], parentAt: 150 });
  const out = await run([word('a', 1, { sample: true })], m);
  assert.deepEqual(m.says(), ['great', 'done_session']);
  assert.equal(out.results[0].best, 90);
});

test('sample-voice word: the same-voice check is skipped too', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 98, sameVoice: true }] });
  m.deps.looksLikeSameVoice = (sc) => Boolean(sc.sameVoice);
  const out = await run([word('a', 1, { sample: true })], m);
  assert.ok(!m.says().includes('child_speak'));
  assert.equal(out.results[0].best, 98);
});

test('the parent-voice checks still apply to the parent’s own words in a mixed session', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 90, pitch: 150 }, { status: 'ok', score: 90, pitch: 150 }, 85], parentAt: 150 });
  const out = await run([word('s', 1, { sample: true }), word('own', 1)], m);
  assert.deepEqual(m.says(), ['great', 'child_speak', 'great', 'done_session']);
  assert.deepEqual(out.results.map((r) => [r.wordId, r.best]), [['s', 90], ['own', 85]]);
});

test('settings.wordsPerSession shortens the session (sample family: 3 words)', async () => {
  const words = ['a', 'b', 'c', 'd', 'e'].map((id) => word(id, 1, { sample: true }));
  const m = mock({ scores: [90, 90, 90, 90, 90] });
  const out = await run(words, m, { pitchCheck: true, skipIntro: true, wordsPerSession: 3 });
  assert.equal(out.selected.length, 3);
  assert.equal(out.results.length, 3);
  const m5 = mock({ scores: [90, 90, 90, 90, 90] });
  const out5 = await run(words, m5);
  assert.equal(out5.selected.length, 5);
});

// ---------- correct can be undone; result flags for the therapist ----------

test('correct then undo: the try keeps its real score and the added reference is removed', async () => {
  const prepared = [];
  const states = [];
  const m = mock({ scores: [60, 90], commands: [{ command: 'correct', heard: 'correct' }] });
  m.deps.prepareRef = (pcm) => (prepared.push(pcm), { pitch: 220, duration: 0.5, extra: true });
  const refsSeen = [];
  const origScore = m.deps.score;
  m.deps.score = (pcm, refs, w) => (refsSeen.push(refs.length), origScore(pcm, refs, w));
  let offered = 0;
  m.deps.offerUndo = async (ms) => {
    offered = ms;
    return true;
  };
  const out = await run([word('a')], m, undefined, { onState: (s) => states.push(s) });
  assert.equal(offered, 5000, 'the Undo is on offer for 5 s');
  assert.ok(states.some((s) => s.undo === true), 'the screen is told to show Undo');
  assert.equal(states.at(-1).undo, false);
  const r = out.results[0];
  assert.equal(r.override, false);
  assert.deepEqual(r.scores, [60, 90], 'after the undo the word goes on to the next try');
  assert.equal(r.best, 90);
  assert.equal(out.attempts[0].score, 60);
  assert.equal(out.attempts[0].override, false);
  assert.equal('rawScore' in out.attempts[0], false);
  assert.equal(out.newRefs.a, undefined, 'no extra reference is saved');
  assert.deepEqual(refsSeen, [1, 1], 'the next try is scored without the undone reference');
  assert.deepEqual(m.says(), ['good', 'great', 'great', 'done_session']);
});

test('correct with the Undo not taken stays an override with its reference', async () => {
  const m = mock({ scores: [60], commands: [{ command: 'correct', heard: 'correct' }] });
  m.deps.prepareRef = () => ({ pitch: 220, duration: 0.5, extra: true });
  m.deps.offerUndo = async () => false;
  const out = await run([word('a')], m);
  assert.equal(out.results[0].override, true);
  assert.equal(out.attempts[0].score, 100);
  assert.equal(out.newRefs.a.length, 1);
});

test('correct then undo on the last try ends the word with the real score', async () => {
  const m = mock({ scores: [40, 40, 40], commands: [{}, {}, { command: 'correct', heard: 'correct' }] });
  m.deps.offerUndo = async () => true;
  const out = await run([word('a'), word('b')], m);
  assert.deepEqual(out.results[0].scores, [40, 40, 40]);
  assert.equal(out.results[0].override, false);
  assert.equal(out.results[0].best, 40);
  assert.equal(out.results[1].wordId, 'b');
});

test('ending the session during the Undo window keeps the word, still marked correct', async () => {
  const ctl = new AbortController();
  const m = mock({ scores: [60], commands: [{ command: 'correct', heard: 'correct' }] });
  m.deps.offerUndo = () => {
    ctl.abort(); // parent ends the session while Undo is showing
    return Promise.resolve(false);
  };
  const out = await run([word('a'), word('b')], m, undefined, { signal: ctl.signal });
  assert.equal(out.status, 'ended_early');
  assert.deepEqual(out.results.map((r) => [r.wordId, r.override]), [['a', true]]);
});

test('matchedExtra: the best try matched an approved child attempt', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 80, bestRefExtra: true }, { status: 'ok', score: 70 }] });
  const out = await run([word('a'), word('b')], m);
  assert.equal(out.results[0].matchedExtra, true);
  assert.equal('matchedExtra' in out.results[1], false);
});

test('matchedExtra only counts the try that gave the best score', async () => {
  const m = mock({ scores: [{ status: 'ok', score: 55, bestRefExtra: true }, { status: 'ok', score: 90 }] });
  const out = await run([word('a')], m);
  assert.equal(out.results[0].best, 90);
  assert.equal('matchedExtra' in out.results[0], false);
});

test('sampleVoice is set on results for sample-voice words only', async () => {
  const m = mock({ scores: [90, 90] });
  const out = await run([word('a', 1, { sample: true }), word('b')], m);
  assert.equal(out.results.find((r) => r.wordId === 'a').sampleVoice, true);
  assert.equal('sampleVoice' in out.results.find((r) => r.wordId === 'b'), false);
});

test('a partial session ended mid-word keeps the flags of the word in progress', async () => {
  const ctl = new AbortController();
  const m = mock({ scores: [{ status: 'ok', score: 45, bestRefExtra: true }] });
  m.deps.listenForCommand = async () => {
    ctl.abort();
    return { command: null, heard: '' };
  };
  const out = await run([word('a', 1, { sample: true }), word('b')], m, undefined, { signal: ctl.signal });
  assert.equal(out.status, 'ended_early');
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries, r.matchedExtra, r.sampleVoice]), [['a', 1, true, true]]);
});

// ---------- attempts are handed over as soon as they are final ----------

test('onAttempt: each scored try once, after its command window; a correct after its Undo window', async () => {
  const seen = [];
  const m = mock({ scores: [40, 60], commands: [{}, { command: 'correct', heard: 'correct' }] });
  let undoAsked = false;
  m.deps.offerUndo = async () => {
    undoAsked = true;
    assert.equal(seen.length, 1, 'the corrected try is not handed over before the Undo window ends');
    return false;
  };
  m.deps.onAttempt = (a) => seen.push({ ...a });
  const out = await run([word('a')], m);
  assert.ok(undoAsked);
  assert.deepEqual(seen.map((a) => [a.try, a.score, a.override]), [[1, 40, false], [2, 100, true]]);
  assert.equal(out.attempts.length, 2);
});

test('onAttempt after an undo hands over the real score', async () => {
  const seen = [];
  const m = mock({ scores: [60, 90], commands: [{ command: 'correct', heard: 'correct' }] });
  m.deps.offerUndo = async () => true;
  m.deps.onAttempt = (a) => seen.push({ ...a });
  await run([word('a')], m);
  assert.deepEqual(seen.map((a) => [a.try, a.score, a.override]), [[1, 60, false], [2, 90, false]]);
});

test('ending during a command window: that try is in out.attempts but was not handed over yet', async () => {
  const ctl = new AbortController();
  const seen = [];
  const m = mock({ scores: [30, 30] });
  let n = 0;
  m.deps.onAttempt = (a) => seen.push(a);
  m.deps.listenForCommand = async () => {
    if (++n === 2) ctl.abort();
    return { command: null, heard: '' };
  };
  const out = await run([word('a')], m, undefined, { signal: ctl.signal });
  assert.equal(out.status, 'ended_early');
  assert.equal(out.attempts.length, 2);
  assert.equal(seen.length, 1, 'the screen saves the rest when it saves the partial session');
  assert.deepEqual(out.results.map((r) => [r.wordId, r.tries]), [['a', 2]]);
});

test('an onAttempt that throws does not stop the session', async () => {
  const m = mock({ scores: [90, 90] });
  m.deps.onAttempt = () => {
    throw new Error('disk full');
  };
  const out = await run([word('a'), word('b')], m);
  assert.equal(out.status, 'done');
  assert.equal(out.results.length, 2);
});
