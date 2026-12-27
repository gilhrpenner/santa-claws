import { useSyncExternalStore } from "react";
import { heat, type HeardFeed } from "./heard";
import "./heard.css";

/** Hidden from screen readers: reading a command aloud would play it into the open mic. */
export function HeardWords({ feed }: { feed: HeardFeed }) {
  const shouts = useSyncExternalStore(feed.subscribe, feed.get);
  return (
    <div className="heard" aria-hidden="true" translate="no">
      {shouts.map(({ key, text, word, level, leaving }) =>
        word ? (
          <b key={key} data-heat={heat(level)} data-leaving={leaving || undefined}>
            {text}
          </b>
        ) : (
          <s key={key} data-leaving={leaving || undefined}>
            {text}
          </s>
        ),
      )}
    </div>
  );
}
