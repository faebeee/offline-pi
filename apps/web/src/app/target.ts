import { useEffect, useRef } from "react";

/**
 * A record a link points at (the overall search, a QR code): a ref for its
 * element that scrolls it into view once it is shown. Mark it with
 * `.is-target` (DESIGN.md 1.13).
 */
export function useScrollTarget<T extends HTMLElement>(isTarget: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (isTarget) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [isTarget]);
  return ref;
}
