const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A ULID, as the server makes them: the objects added offline keep the id given here. */
export function newId(now = Date.now()): string {
  let time = "";
  for (let rest = now, i = 0; i < 10; i++, rest = Math.floor(rest / 32)) time = LETTERS[rest % 32] + time;
  return time + Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => LETTERS[byte % 32]).join("");
}
