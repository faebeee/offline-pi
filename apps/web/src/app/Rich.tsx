import { Fragment } from "react";

/**
 * A translated sentence with a little markup, so it stays one message in
 * every language: `*bold*` and `` `mono` ``. Nothing else is parsed and the
 * text is never HTML.
 */
export function Rich({ text, code = "mono" }: { text: string; code?: "mono" | "code" }) {
  return (
    <>
      {text.split(/(\*[^*]+\*|`[^`]+`)/).map((part, i) => {
        if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) return <b key={i}>{part.slice(1, -1)}</b>;
        if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
          return code === "code" ? <code key={i}>{part.slice(1, -1)}</code> : <span key={i} className="mono">{part.slice(1, -1)}</span>;
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
