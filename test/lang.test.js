// App language (Tamil / English): the pure helpers in src/data/lang.js, how the on-screen
// text helpers order the two languages, and how speak.js and commands.js pick a language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  normaliseLang,
  displayOrder,
  pickLines,
  recognitionLang,
  setAppLang,
  appLang,
  wordParts,
  wordLine,
  isTamil,
} from '../src/data/lang.js';
import { T, Pair, LangContext, t, label } from '../src/data/ui-text.js';
import { tc } from '../src/data/ui-text-content.js';
import { audioUrl, pickVoice, phraseText } from '../src/voice/speak.js';
import { listenLang, matchCommand } from '../src/voice/commands.js';
import { PHRASES } from '../src/data/phrases.js';
import { wordById } from '../src/data/words.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every test leaves the app language as it found it (Tamil, the default).
const inLang = (lang, fn) => {
  const before = appLang();
  setAppLang(lang);
  try {
    return fn();
  } finally {
    setAppLang(before);
  }
};

test('normaliseLang: only "en" is English; everything else is Tamil', () => {
  assert.equal(normaliseLang('en'), 'en');
  for (const v of ['ta', undefined, null, '', 'EN', 'fr', 1]) assert.equal(normaliseLang(v), 'ta');
  assert.equal(appLang(), 'ta');
});

test('displayOrder: Tamil mode keeps Tamil large; English mode puts English large and always shows Tamil', () => {
  assert.deepEqual(displayOrder('ta', true), { main: 'ta', sub: 'en' });
  assert.deepEqual(displayOrder('ta', false), { main: 'ta', sub: null });
  assert.deepEqual(displayOrder('en', false), { main: 'en', sub: 'ta' });
  assert.deepEqual(displayOrder('en', true), { main: 'en', sub: 'ta' });
  assert.deepEqual(displayOrder(undefined, true), { main: 'ta', sub: 'en' });
});

test('pickLines: texts in order; English mode with no English falls back to Tamil alone', () => {
  const pair = { ta: 'பால்', en: 'milk' };
  assert.deepEqual(pickLines(pair, 'ta', true), { main: { lang: 'ta', text: 'பால்' }, sub: { lang: 'en', text: 'milk' } });
  assert.deepEqual(pickLines(pair, 'ta', false), { main: { lang: 'ta', text: 'பால்' }, sub: null });
  assert.deepEqual(pickLines(pair, 'en', false), { main: { lang: 'en', text: 'milk' }, sub: { lang: 'ta', text: 'பால்' } });
  assert.deepEqual(pickLines({ ta: '…', en: '' }, 'en', true), { main: { lang: 'ta', text: '…' }, sub: null });
  // Tamil mode keeps today's markup, even for an empty English gloss.
  assert.deepEqual(pickLines({ ta: '…', en: '' }, 'ta', true).sub, { lang: 'en', text: '' });
});

test('T renders Tamil mode exactly as before, and flips the order in English mode', () => {
  const tamil = renderToStaticMarkup(h(T, { k: 'startPractice', showEnglish: true }));
  assert.equal(
    tamil,
    '<span class="ui"><span class="ui-ta" lang="ta">பயிற்சி ஆரம்பிக்கலாம்</span><small class="gloss" lang="en">Start practice</small></span>',
  );
  assert.equal(
    renderToStaticMarkup(h(T, { k: 'startPractice', showEnglish: false })),
    '<span class="ui"><span class="ui-ta" lang="ta">பயிற்சி ஆரம்பிக்கலாம்</span></span>',
  );
  const english = renderToStaticMarkup(
    h(LangContext.Provider, { value: 'en' }, h(T, { k: 'startPractice', showEnglish: false })),
  );
  assert.equal(
    english,
    '<span class="ui"><span class="ui-ta" lang="en">Start practice</span><small class="gloss" lang="ta">பயிற்சி ஆரம்பிக்கலாம்</small></span>',
  );
});

test('T uses enMain in English mode only', () => {
  const ta = renderToStaticMarkup(h(T, { k: 'obConsentSay', showEnglish: true }));
  assert.match(ta, /Say &quot;சரி&quot; \(yes\), or tap ✓\./);
  const en = renderToStaticMarkup(h(LangContext.Provider, { value: 'en' }, h(T, { k: 'obConsentSay' })));
  assert.match(en, /lang="en">Say &quot;yes&quot;, or tap ✓\./);
});

test('Pair: positional classes, and as={null} renders no wrapper', () => {
  const html = renderToStaticMarkup(
    h(LangContext.Provider, { value: 'en' }, h(Pair, { as: null, ta: 'அடுத்தது', en: 'Next', mainClass: 'cmd-ta', subAs: 'span', subClass: 'cmd-en' })),
  );
  assert.equal(html, '<span class="cmd-ta" lang="en">Next</span><span class="cmd-en" lang="ta">அடுத்தது</span>');
});

test('t, tc and label follow the app language', () => {
  assert.equal(t('startPractice'), 'பயிற்சி ஆரம்பிக்கலாம்');
  assert.equal(label('startPractice', true), 'பயிற்சி ஆரம்பிக்கலாம் (Start practice)');
  inLang('en', () => {
    assert.equal(t('startPractice'), 'Start practice');
    assert.equal(t('obConsentSay'), 'Say "yes", or tap ✓.');
    assert.equal(t('startPractice', 'ta'), 'பயிற்சி ஆரம்பிக்கலாம்');
    assert.equal(label('startPractice', false), 'Start practice');
    assert.equal(tc('levelAll'), 'All');
  });
  assert.equal(tc('levelAll'), 'எல்லாம்');
});

test('wordParts / wordLine: "பால் · paal · milk"; a renamed label drops the romanisation', () => {
  const paal = wordById('paal');
  assert.equal(wordLine(paal), 'பால் · paal · milk');
  assert.deepEqual(wordParts(paal, 'apple'), { label: 'apple', roman: '', en: 'milk', renamed: true });
  assert.equal(wordLine(wordById('aappil'), 'apple'), 'apple'); // meaning equals the label
  const sound = wordById('sound_maa');
  if (sound) assert.equal(wordLine(sound), `${sound.ta} · "maa" sound`); // the meaning already says it
  assert.equal(isTamil('பால்'), true);
  assert.equal(isTamil('apple'), false);
});

test('recognition language: ta-IN in Tamil mode, en-IN in English mode', () => {
  assert.equal(recognitionLang('ta'), 'ta-IN');
  assert.equal(recognitionLang('en'), 'en-IN');
  assert.equal(listenLang(), 'ta-IN');
  inLang('en', () => assert.equal(listenLang(), 'en-IN'));
  assert.equal(listenLang('en'), 'en-IN');
});

test('English commands match what the en-IN recogniser returns', () => {
  const SESSION = ['next', 'again', 'correct', 'pause'];
  assert.equal(matchCommand('Next.', SESSION), 'next');
  assert.equal(matchCommand('Again', SESSION), 'again');
  assert.equal(matchCommand('one more time', SESSION), 'again');
  assert.equal(matchCommand('repeat', SESSION), 'again');
  assert.equal(matchCommand("That's correct", SESSION), 'correct');
  assert.equal(matchCommand('Stop', SESSION), 'pause');
  assert.equal(matchCommand('pause', SESSION), 'pause');
  assert.equal(matchCommand('Yes.', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('Yeah', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('OK', ['yes', 'no']), 'yes');
  assert.equal(matchCommand('No', ['yes', 'no']), 'no');
  assert.equal(matchCommand('nope', ['yes', 'no']), 'no');
  assert.equal(matchCommand('Start', ['start']), 'start');
  assert.equal(matchCommand('yes no', ['yes', 'no']), null);
});

test('speak: clip URL and browser voice follow the language', () => {
  assert.equal(audioUrl('great'), '/audio/great.mp3');
  assert.equal(audioUrl('great', 'ta'), '/audio/great.mp3');
  assert.equal(audioUrl('great', 'en'), '/audio/en/great.mp3');
  const voices = [{ lang: 'en-US' }, { lang: 'ta-IN' }, { lang: 'en-IN' }, { lang: 'ta-LK' }];
  assert.equal(pickVoice(voices, 'ta').lang, 'ta-IN');
  assert.equal(pickVoice(voices, 'en').lang, 'en-IN');
  assert.equal(pickVoice([{ lang: 'en-GB' }], 'en').lang, 'en-GB');
  assert.equal(pickVoice([{ lang: 'en-GB' }], 'ta'), null);
  assert.equal(pickVoice([], 'en'), null);
  assert.equal(phraseText('great', 'en'), PHRASES.great.en);
  assert.equal(phraseText('great'), PHRASES.great.ta);
});

test('every phrase has a non-empty English mp3 in public/audio/en', () => {
  for (const id of Object.keys(PHRASES)) {
    const file = join(root, 'public', 'audio', 'en', `${id}.mp3`);
    assert.ok(existsSync(file), `missing ${file}`);
    const size = statSync(file).size;
    assert.ok(size > 1000 && size < 200000, `en/${id}.mp3 is ${size} bytes`);
  }
});
