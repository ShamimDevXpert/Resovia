import { Fragment } from "react";

/** Renders the `<b>…</b>` marks a dictionary string may carry; everything else is plain text. */
export function Rich({ text }: { text: string }) {
  return text
    .split(/<b>(.*?)<\/b>/)
    .map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>));
}
