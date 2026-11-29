// Starter picture words. Level 1 uses early sounds (lips and vowels: ம, ப, வ),
// level 2 adds tongue sounds (த, ட, ந, க). Hard sounds such as ழ, ற, ள are left
// out of the starter set. A therapist should approve or replace this list.
// `id` is stable; the parent may rename the label to their own family word.

export const WORDS = [
  { id: 'amma', ta: 'அம்மா', roman: 'amma', en: 'mother', emoji: '👩', level: 1 },
  { id: 'appa', ta: 'அப்பா', roman: 'appa', en: 'father', emoji: '👨', level: 1 },
  { id: 'paal', ta: 'பால்', roman: 'paal', en: 'milk', emoji: '🥛', level: 1 },
  { id: 'paappa', ta: 'பாப்பா', roman: 'paappaa', en: 'baby', emoji: '👶', level: 1 },
  { id: 'maamaa', ta: 'மாமா', roman: 'maamaa', en: 'uncle', emoji: '🧔', level: 1 },
  { id: 'poo', ta: 'பூ', roman: 'poo', en: 'flower', emoji: '🌸', level: 1 },
  { id: 'pandhu', ta: 'பந்து', roman: 'pandhu', en: 'ball', emoji: '⚽', level: 1 },
  { id: 'meen', ta: 'மீன்', roman: 'meen', en: 'fish', emoji: '🐟', level: 1 },
  { id: 'bus', ta: 'பஸ்', roman: 'bus', en: 'bus', emoji: '🚌', level: 1 },
  { id: 'vaa', ta: 'வா', roman: 'vaa', en: 'come', emoji: '👋', level: 1 },
  { id: 'thanni', ta: 'தண்ணி', roman: 'thanni', en: 'water', emoji: '💧', level: 2 },
  { id: 'naai', ta: 'நாய்', roman: 'naai', en: 'dog', emoji: '🐶', level: 2 },
  { id: 'poonai', ta: 'பூனை', roman: 'poonai', en: 'cat', emoji: '🐱', level: 2 },
  { id: 'maadu', ta: 'மாடு', roman: 'maadu', en: 'cow', emoji: '🐄', level: 2 },
  { id: 'thaathaa', ta: 'தாத்தா', roman: 'thaathaa', en: 'grandfather', emoji: '👴', level: 2 },
  { id: 'paatti', ta: 'பாட்டி', roman: 'paatti', en: 'grandmother', emoji: '👵', level: 2 },
  { id: 'kaakkaa', ta: 'காக்கா', roman: 'kaakkaa', en: 'crow', emoji: '🐦', level: 2 },
  { id: 'kaar', ta: 'கார்', roman: 'kaar', en: 'car', emoji: '🚗', level: 2 },
  { id: 'aappil', ta: 'ஆப்பிள்', roman: 'aappil', en: 'apple', emoji: '🍎', level: 2 },
  { id: 'muttai', ta: 'முட்டை', roman: 'muttai', en: 'egg', emoji: '🥚', level: 2 },
];

export const wordById = (id) => WORDS.find((w) => w.id === id);
