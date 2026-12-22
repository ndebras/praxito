const FRENCH = /\b(jours?|semaines?|mois|ans?|ann[ée]es?|lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?|premiers?|derniers?|1er|janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre)(?![\wé])/i;

const ONE_WORD: Record<string, string> = {
  daily: "every day",
  weekly: "every week",
  monthly: "every month",
  yearly: "every year",
  annually: "every year",
  quotidien: "tous les jours",
  hebdomadaire: "toutes les semaines",
  mensuel: "tous les mois",
  annuel: "tous les ans",
};

/**
 * What a short answer to "Repeat" can mean, best first: "3 days" is "every 3 days",
 * "2 semaines" is "toutes les 2 semaines", "lundi" is "chaque lundi". The server says
 * which one is a recurrence.
 */
export function repeatPhrases(typed: string): string[] {
  const text = typed.trim().replace(/\s+/g, " ");
  const word = ONE_WORD[text.toLowerCase()];
  if (word) return [word];
  const bare = text.replace(/^(le|la|les|the|on)\s+/i, "");
  const french = /semaine|ann[ée]e/i.test(bare) ? [`toutes les ${bare}`] : [`tous les ${bare}`];
  // "chaque lundi", but "tous les lundis" and "tous les 3 jours".
  if (!/^\d/.test(bare) && !/^(jours|\w+dis|dimanches|ans|semaines|derniers|premiers)\b/i.test(bare)) french.unshift(`chaque ${bare}`);
  const english = `every ${bare}`;
  return [text, ...(FRENCH.test(bare) ? [...french, english] : [english, ...french])];
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** Choices for a task due on `day`; a number alone offers its units. */
export function repeatChoices(day: string, typed = ""): string[] {
  const n = Number(/^(?:every\s+)?(\d{1,3})$/i.exec(typed.trim())?.[1] ?? 0);
  if (n > 1) return ["days", "weeks", "months", "years"].map((unit) => `every ${n} ${unit}`);
  const date = new Date(`${day}T00:00:00Z`);
  const name = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(date);
  return [
    "every day",
    "every weekday",
    `every ${name({ weekday: "long" }).toLowerCase()}`,
    "every 2 weeks",
    `every month on the ${ordinal(date.getUTCDate())}`,
    "every last day of the month",
    `every year on ${name({ month: "long" })} ${date.getUTCDate()}`,
  ];
}
