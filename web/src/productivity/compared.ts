/** "3 more than last week"; the week in progress is compared to the whole last one. */
export function compared(current: number, previous: number): string {
  if (current === previous) return "as many as last week";
  return current > previous ? `${current - previous} more than last week` : `${previous - current} to reach last week`;
}
