import { useLayoutEffect, useRef, useState } from "react";

/** Keeps a panel's feed at its newest text until the reader scrolls away from it. */
export function useFollow() {
  const [following, setFollowing] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && following) el.scrollTop = el.scrollHeight;
  });
  const onScroll = () => {
    const el = ref.current;
    if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
  };
  return { ref, following, setFollowing, onScroll };
}
