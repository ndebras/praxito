/** Offered in the project form, for keyboards without emoji. */
export const COMMON_EMOJI = ["🏠", "💼", "🛒", "💶", "🏥", "🏃", "✈️", "🚗", "📚", "🎓", "💻", "🔧", "🌱", "🎨", "🎵", "🎁", "👪", "⭐"];

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3/u;

/** The last emoji of a text, so that typing a new one replaces the one there; null without any. */
export function lastEmoji(text: string): string | null {
  const characters = Array.from(new Intl.Segmenter().segment(text), (s) => s.segment);
  return characters.filter((c) => EMOJI.test(c)).at(-1) ?? null;
}
