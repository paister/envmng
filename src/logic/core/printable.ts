/**
 * Control characters (C0, DEL, C1), line and paragraph separators, and bidirectional
 * overrides. Printed as is, they could move the cursor, clear the screen, set the
 * clipboard, forge links or reorder text in a terminal.
 */
// eslint-disable-next-line no-control-regex -- finding control characters is the purpose
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Text from a file that is safe to print on one terminal line: every unsafe character
 * becomes a visible escape such as `\u001b`. Other text is unchanged.
 */
export const printable = (text: string): string =>
  text.replace(UNSAFE, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
