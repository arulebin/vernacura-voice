// Everything a parent can record, in three categories:
//   sounds     single sounds and syllables, in the order children usually learn them
//   words      picture words
//   sentences  two-word little sentences a young child uses at home
// A therapist should approve or replace this list.
//
// `level` 1 = early sounds (vowels and lip sounds ம ப வ, plus the early
// consonants த ந க in the newer words); `level` 2 = harder sounds (ச ல ர ழ ள ற,
// tongue sounds in the first 20 words) or longer items. The first 20 words keep
// the levels they started with.
//
// Fields: id (stable, [a-z0-9_-], used in stored recordings and on the server),
// ta, roman, en, emoji, level, category; optional `glyph` (a big letter the tile
// shows instead of the emoji, for sounds), `hint` ({ ta, en } meaning hint, the
// way a parent would describe the thing to a child) and `alt` (other spoken or
// written forms of the same word). The parent may rename the label to their own
// family word; `id` never changes.

const word = (id, ta, roman, en, emoji, level, extra = {}) => ({
  id,
  ta,
  roman,
  en,
  emoji,
  level,
  category: 'words',
  ...extra,
});

const hint = (ta, en) => ({ hint: { ta, en } });

const PICTURE_WORDS = [
  // ---- the first 20 starter words (ids, labels and levels unchanged) ----
  word('amma', 'அம்மா', 'amma', 'mother', '👩', 1, hint('இவர் உன் தாய்', 'She is your mother')),
  word('appa', 'அப்பா', 'appa', 'father', '👨', 1, hint('இவர் உன் தந்தை', 'He is your father')),
  word('paal', 'பால்', 'paal', 'milk', '🥛', 1, hint('மாடு தரும் வெள்ளை பானம்', 'A white drink from the cow')),
  word('paappa', 'பாப்பா', 'paappaa', 'baby', '👶', 1, hint('சின்னக் குழந்தை', 'A very small child')),
  word('maamaa', 'மாமா', 'maamaa', 'uncle', '🧔', 1),
  word('poo', 'பூ', 'poo', 'flower', '🌸', 1, hint('நல்ல வாசனை வரும்', 'It smells nice')),
  word('pandhu', 'பந்து', 'pandhu', 'ball', '⚽', 1, hint('உதைத்து விளையாடுவோம்', 'We kick it and play')),
  word('meen', 'மீன்', 'meen', 'fish', '🐟', 1, hint('தண்ணீரில் நீந்தும்', 'It swims in water')),
  word('bus', 'பஸ்', 'bus', 'bus', '🚌', 1, {
    ...hint('நிறைய பேர் இதில் பயணிப்போம்', 'Many people travel in it'),
    alt: ['பேருந்து'],
  }),
  word('vaa', 'வா', 'vaa', 'come', '👋', 1),
  word('thanni', 'தண்ணி', 'thanni', 'water', '💧', 2, {
    ...hint('தாகம் எடுத்தால் குடிப்போம்', 'We drink it when thirsty'),
    alt: ['தண்ணீர்'],
  }),
  word('naai', 'நாய்', 'naai', 'dog', '🐶', 2, hint('லொள் லொள் என்று குரைக்கும்', 'It says woof woof')),
  word('poonai', 'பூனை', 'poonai', 'cat', '🐱', 2, hint('மியாவ் என்று கத்தும்', 'It says meow')),
  word('maadu', 'மாடு', 'maadu', 'cow', '🐄', 2, { ...hint('நமக்குப் பால் தரும்', 'It gives us milk'), alt: ['பசு'] }),
  word('thaathaa', 'தாத்தா', 'thaathaa', 'grandfather', '👴', 2, hint('அம்மா அல்லது அப்பாவின் அப்பா', "Amma's or Appa's father")),
  word('paatti', 'பாட்டி', 'paatti', 'grandmother', '👵', 2, hint('அம்மா அல்லது அப்பாவின் அம்மா', "Amma's or Appa's mother")),
  word('kaakkaa', 'காக்கா', 'kaakkaa', 'crow', '🐦', 2),
  word('kaar', 'கார்', 'kaar', 'car', '🚗', 2, hint('நான்கு சக்கரங்கள் உண்டு', 'It has four wheels')),
  word('aappil', 'ஆப்பிள்', 'aappil', 'apple', '🍎', 2),
  word('muttai', 'முட்டை', 'muttai', 'egg', '🥚', 2, hint('கோழி தரும்', 'The hen gives it')),

  // ---- animals ----
  word('yaanai', 'யானை', 'yaanai', 'elephant', '🐘', 1, hint('நீண்ட தும்பிக்கை உள்ள பெரிய விலங்கு', 'A big animal with a long trunk')),
  word('aadu', 'ஆடு', 'aadu', 'goat', '🐐', 1, hint('மே மே என்று கத்தும்', 'It says baa')),
  word('aamai', 'ஆமை', 'aamai', 'tortoise', '🐢', 1, hint('மிக மெதுவாக நடக்கும்', 'It walks very slowly')),
  word('vaathu', 'வாத்து', 'vaaththu', 'duck', '🦆', 1, hint('குவாக் குவாக் என்று கத்தும்', 'It says quack quack')),
  word('paambu', 'பாம்பு', 'paambu', 'snake', '🐍', 1, hint('இதற்குக் கால்கள் இல்லை', 'It has no legs')),
  word('nandu', 'நண்டு', 'nandu', 'crab', '🦀', 1, hint('பக்கவாட்டில் நடக்கும்', 'It walks sideways')),
  word('kurangu', 'குரங்கு', 'kurangu', 'monkey', '🐒', 2, hint('மரத்துக்கு மரம் தாவும்', 'It jumps from tree to tree')),
  word('singam', 'சிங்கம்', 'singam', 'lion', '🦁', 2, hint('காட்டின் ராஜா', 'The king of the forest')),
  word('muyal', 'முயல்', 'muyal', 'rabbit', '🐰', 2, hint('நீண்ட காதுகள் உண்டு', 'It has long ears')),
  word('kozhi', 'கோழி', 'kozhi', 'hen', '🐔', 2, hint('முட்டை இடும்', 'It lays eggs')),
  word('thavalai', 'தவளை', 'thavalai', 'frog', '🐸', 2, hint('குளத்தருகே தாவித் தாவிச் செல்லும்', 'It hops near the pond')),
  word('mayil', 'மயில்', 'mayil', 'peacock', '🦚', 2, hint('அழகான தோகை உள்ள பறவை', 'A bird with beautiful feathers')),
  word('erumbu', 'எறும்பு', 'erumbu', 'ant', '🐜', 2, hint('சின்னஞ்சிறு பூச்சி', 'A tiny insect')),
  word('pattaampoochi', 'பட்டாம்பூச்சி', 'pattaampoochi', 'butterfly', '🦋', 2, hint('வண்ண இறக்கைகள் உண்டு', 'It has colourful wings')),
  word('kudhirai', 'குதிரை', 'kudhirai', 'horse', '🐴', 2, hint('இதன் மேல் சவாரி செய்யலாம்', 'We can ride on it')),

  // ---- food ----
  word('thengaai', 'தேங்காய்', 'thengaai', 'coconut', '🥥', 1, hint('உயரமான மரத்தில் காய்க்கும்', 'It grows on a tall tree')),
  word('mittaai', 'மிட்டாய்', 'mittaai', 'sweet', '🍬', 1, hint('இனிப்பான தின்பண்டம்', 'A sweet treat')),
  word('maambazham', 'மாம்பழம்', 'maambazham', 'mango', '🥭', 2, hint('இனிப்பான மஞ்சள் பழம்', 'A sweet yellow fruit')),
  word('vaazhaippazham', 'வாழைப்பழம்', 'vaazhaippazham', 'banana', '🍌', 2, hint('நீளமான மஞ்சள் பழம்', 'A long yellow fruit')),
  word('thakkaali', 'தக்காளி', 'thakkaali', 'tomato', '🍅', 2, hint('சிவப்பு நிறக் காய்', 'A red vegetable')),
  word('saappaadu', 'சாப்பாடு', 'saappaadu', 'food', '🍛', 2, hint('பசித்தால் சாப்பிடுவோம்', 'We eat it when hungry')),
  word('icecream', 'ஐஸ்கிரீம்', 'aiskireem', 'ice cream', '🍦', 2, hint('குளிர்ந்த இனிப்பு', 'Cold and sweet')),

  // ---- things ----
  word('pattam', 'பட்டம்', 'pattam', 'kite', '🪁', 1, hint('காற்றில் பறக்கும்', 'It flies in the wind')),
  word('kudai', 'குடை', 'kudai', 'umbrella', '☂️', 1, hint('மழையில் நனையாமல் காக்கும்', 'It keeps us dry in the rain')),
  word('puththagam', 'புத்தகம்', 'puththagam', 'book', '📖', 1, hint('இதைப் படிப்போம்', 'We read it')),
  word('mani', 'மணி', 'mani', 'bell', '🔔', 1, hint('டிங் டாங் என்று ஒலிக்கும்', 'It goes ding dong')),
  word('thoppi', 'தொப்பி', 'thoppi', 'cap', '🧢', 1, hint('தலையில் அணிவோம்', 'We wear it on our head')),
  word('balloon', 'பலூன்', 'baloon', 'balloon', '🎈', 2, hint('காற்று ஊதி விளையாடுவோம்', 'We blow air into it')),
  word('sattai', 'சட்டை', 'sattai', 'shirt', '👕', 2, hint('தினமும் அணியும் உடை', 'We wear it every day')),

  // ---- vehicles ----
  word('vimaanam', 'விமானம்', 'vimaanam', 'aeroplane', '✈️', 1, hint('வானில் பறக்கும்', 'It flies in the sky')),
  word('padagu', 'படகு', 'padagu', 'boat', '⛵', 1, hint('தண்ணீரில் செல்லும்', 'It goes on water')),
  word('rayil', 'ரயில்', 'rayil', 'train', '🚆', 2, hint('தண்டவாளத்தில் ஓடும்', 'It runs on tracks')),
  word('mithivandi', 'மிதிவண்டி', 'mithivandi', 'bicycle', '🚲', 2, {
    ...hint('இரண்டு சக்கரம், மிதித்து ஓட்டுவோம்', 'Two wheels, we pedal it'),
    alt: ['சைக்கிள்'],
  }),

  // ---- body ----
  word('kai', 'கை', 'kai', 'hand', '✋', 1, hint('இதனால் பொருட்களைப் பிடிப்போம்', 'We hold things with it')),
  word('kann', 'கண்', 'kann', 'eye', '👁️', 1, hint('இதனால் பார்க்கிறோம்', 'We see with it')),
  word('kaal', 'கால்', 'kaal', 'foot', '🦶', 1, hint('இதனால் நடக்கிறோம்', 'We walk with it')),
  word('pal', 'பல்', 'pal', 'tooth', '🦷', 1, hint('தினமும் காலையில் துலக்குவோம்', 'We brush it every morning')),
  word('mookku', 'மூக்கு', 'mookku', 'nose', '👃', 1, hint('இதனால் மணம் அறிகிறோம்', 'We smell with it')),
  word('kaadhu', 'காது', 'kaadhu', 'ear', '👂', 1, hint('இதனால் கேட்கிறோம்', 'We hear with it')),

  // ---- nature ----
  word('maram', 'மரம்', 'maram', 'tree', '🌳', 1, hint('பறவைகள் இதில் அமரும்', 'Birds sit on it')),
  word('nilaa', 'நிலா', 'nilaa', 'moon', '🌙', 1, hint('இரவில் வானில் தெரியும்', 'We see it at night')),
  word('sooriyan', 'சூரியன்', 'sooriyan', 'sun', '☀️', 2, hint('பகலில் ஒளி தரும்', 'It shines in the day')),
  word('mazhai', 'மழை', 'mazhai', 'rain', '🌧️', 2, hint('வானில் இருந்து தண்ணீர் விழும்', 'Water falls from the sky')),
  word('ilai', 'இலை', 'ilai', 'leaf', '🍃', 2, hint('மரத்தில் வளரும் பச்சை', 'It is green and grows on a tree')),
  word('natchaththiram', 'நட்சத்திரம்', 'natchaththiram', 'star', '⭐', 2, hint('இரவில் மின்னும்', 'It twinkles at night')),
];

// Developmental order: vowels, then early consonants as syllables with ஆ (which
// young children say most easily), then the late sounds ச ல ர ழ ள ற.
const sound = (ta, roman, level) => ({
  id: `sound_${roman}`,
  ta,
  roman,
  en: `"${roman}" sound`,
  emoji: '🗣️', // shown where a screen has no room for the glyph
  glyph: ta,
  level,
  category: 'sounds',
});

const SOUNDS = [
  sound('அ', 'a', 1),
  sound('ஆ', 'aa', 1),
  sound('இ', 'i', 1),
  sound('உ', 'u', 1),
  sound('மா', 'maa', 1),
  sound('பா', 'paa', 1),
  sound('தா', 'thaa', 1),
  sound('நா', 'naa', 1),
  sound('கா', 'kaa', 1),
  sound('வா', 'vaa', 1),
  sound('சா', 'saa', 2),
  sound('லா', 'laa', 2),
  sound('ரா', 'raa', 2),
  sound('ழா', 'zhaa', 2),
  sound('ளா', 'llaa', 2),
  sound('றா', 'rraa', 2),
];

// Spoken Tamil first, the way a parent says it at home; `alt` keeps the written form.
const sentence = (id, ta, roman, en, emoji, level, alt) => ({
  id,
  ta,
  roman,
  en,
  emoji,
  level,
  category: 'sentences',
  ...(alt ? { alt } : {}),
});

const SENTENCES = [
  sentence('amma_vaa', 'அம்மா வா', 'amma vaa', 'Mummy, come', '👩👋', 1),
  sentence('appa_vaa', 'அப்பா வா', 'appa vaa', 'Daddy, come', '👨👋', 1),
  sentence('paal_kudi', 'பால் குடி', 'paal kudi', 'drink milk', '🥛😋', 1),
  sentence('pandhu_podu', 'பந்து போடு', 'pandhu podu', 'throw the ball', '⚽🙌', 1),
  sentence('thanni_venum', 'தண்ணி வேணும்', 'thanni venum', 'I want water', '💧🙏', 1, ['தண்ணீர் வேண்டும்']),
  sentence('poonai_thoongudhu', 'பூனை தூங்குது', 'poonai thoongudhu', 'the cat is sleeping', '🐱😴', 1, ['பூனை தூங்குகிறது']),
  sentence('naai_odudhu', 'நாய் ஓடுது', 'naai odudhu', 'the dog is running', '🐶🏃', 1, ['நாய் ஓடுகிறது']),
  sentence('enakku_pasikkudhu', 'எனக்கு பசிக்குது', 'enakku pasikkudhu', 'I am hungry', '🙋🍛', 2, ['எனக்குப் பசிக்கிறது']),
  sentence('naan_vilaiyaadanum', 'நான் விளையாடணும்', 'naan vilaiyaadanum', 'I want to play', '🧒⚽', 2, ['நான் விளையாட வேண்டும்']),
  sentence('periya_yaanai', 'பெரிய யானை', 'periya yaanai', 'big elephant', '🐘✨', 2),
  sentence('sivappu_pandhu', 'சிவப்பு பந்து', 'sivappu pandhu', 'red ball', '🔴⚽', 2),
];

// Picture words first: the first 20 keep their place, so older screens and
// tests that look for them see the same order.
export const WORDS = [...PICTURE_WORDS, ...SOUNDS, ...SENTENCES];

export const CATEGORIES = [
  { id: 'sounds', ta: 'ஒலிகள்', en: 'Sounds' },
  { id: 'words', ta: 'வார்த்தைகள்', en: 'Words' },
  { id: 'sentences', ta: 'சின்ன வாக்கியங்கள்', en: 'Little sentences' },
];

export const LEVELS = [1, 2];

/** The category of a word object; anything without one is a picture word. */
export const categoryOf = (w) => w?.category || 'words';

export const wordById = (id) => WORDS.find((w) => w.id === id);

/**
 * Words of one category, optionally of one level, in list order.
 * @param category 'sounds' | 'words' | 'sentences'
 * @param level 1 | 2, or omitted for all levels
 */
export function wordsBy(category, level) {
  return WORDS.filter((w) => categoryOf(w) === category && (level == null || (w.level ?? 1) === level));
}

/**
 * The same words with the therapist's suggestions first, each group in its
 * original order. Works on any objects with an `id` (the grid's word state).
 * @param suggested ids, or null / undefined for none
 */
export function suggestedFirst(words, suggested) {
  if (!suggested || !suggested.length) return [...words];
  const set = new Set(suggested);
  return [...words.filter((w) => set.has(w.id)), ...words.filter((w) => !set.has(w.id))];
}
